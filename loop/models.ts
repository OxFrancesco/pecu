import type { AssistantMessage, AssistantMessageEventStream, Model, ProviderStreams } from "@earendil-works/pi-ai"
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream"
import { stream, streamSimple } from "@earendil-works/pi-ai/api/openai-completions"
import { createModels, createProvider, type Models } from "@earendil-works/pi-ai/models"
import { MODEL, MODEL_HOST } from "../convex/model"
import type { Job } from "../shared/loop"
import { PLAY_TOKENS, WRITE_TOKENS } from "../shared/making"
import { NAME, NAME_TOKENS } from "../shared/naming"
import { TURN, VERDICT } from "../shared/playtest"

/** Who asks. To Pi each is a model of its own, because that is what sets how long a reply may be and what shape it has. */
const ROLES = {
  writer: { maxTokens: WRITE_TOKENS, schema: null },
  player: { maxTokens: PLAY_TOKENS, schema: TURN },
  judge: { maxTokens: PLAY_TOKENS, schema: VERDICT },
  namer: { maxTokens: NAME_TOKENS, schema: NAME }
} as const
export type Role = keyof typeof ROLES

const PROVIDER = "openrouter"
export const modelOf = (role: Role) => ({ provider: PROVIDER, modelId: role })

/** One reply may take this long. */
const REPLY_MS = 150_000

/** Pi tries again when it reads this. What comes after it is ours, never the reply: that can quote what people typed. */
const AGAIN = "network error: "
export const reasonOf = (detail: unknown): string => typeof detail === "string" ? detail.replace(AGAIN, "") : "unknown"

const ONLY_THOUGHT = "only thinking, up to the limit"
/** What is wrong with a reply, in our own words, or null when it can be used. */
const wrongWith = (message: AssistantMessage, role: Role, status: number | null, late: boolean): string | null => {
  if (late) return "No reply in 150 seconds"
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    if (status === null) return `${AGAIN}no connection`
    return status === 200 ? `${AGAIN}stopped half way` : `${status === 429 || status >= 500 ? AGAIN : ""}status ${status}`
  }
  const text = message.content.map((part) => part.type === "text" ? part.text : "").join("")
  if (text.trim() === "") return AGAIN + (message.rawStopReason === "length" ? ONLY_THOUGHT : "empty reply")
  if (ROLES[role].schema === null) return null
  try {
    JSON.parse(text)
    return null
  } catch {
    return AGAIN + (message.rawStopReason === "length" ? "JSON cut off at the limit" : message.rawStopReason === undefined ? "JSON broke off" : "not JSON")
  }
}

interface RawChunk {
  readonly usage?: { readonly cost?: number } | null
  readonly choices?: ReadonlyArray<{ finish_reason?: string | null; native_finish_reason?: unknown }>
}

/** Pi's client for OpenRouter, made to send exactly what convex/model.ts sends and to judge a reply as that does. */
const ask = (heard: Hearing, isNew: boolean): ProviderStreams["streamSimple"] => {
  /**
   * What was answered with thoughts alone. Thinking counts towards the limit too, and even a low effort can use up all of it before
   * the first word, so the next try is without. An object that starts again finds that out once more.
   */
  const thoughtOnly = new Set<string>()
  return (model, context, options) => {
    const role = model.id as Role
    const question = `${role} ${context.messages.length}`
    const call = crypto.randomUUID()
    /** It counts up, so only the last one says what the whole reply cost, also when that breaks off. */
    let cost = 0
    const { schema } = ROLES[role]
    const out: AssistantMessageEventStream = createAssistantMessageEventStream()
    const stop = new AbortController()
    let late = false
    const timer = setTimeout(() => {
      late = true
      stop.abort()
    }, REPLY_MS)
    let status: number | null = null
    const reply = streamSimple(model as Model<"openai-completions">, context, {
      ...options,
      signal: options?.signal === undefined ? stop.signal : AbortSignal.any([options.signal, stop.signal]),
      onPayload: (payload) => {
        const { reasoning, ...body } = payload as { reasoning?: unknown }
        return {
          ...body,
          model: MODEL,
          reasoning: thoughtOnly.has(question) ? { enabled: false } : reasoning ?? { enabled: false },
          usage: { include: true },
          ...(schema === null ? {} : { response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } })
        }
      },
      onResponse: (response) => { status = response.status },
      onProviderStreamEvent: (event) => {
        const chunk = event as RawChunk
        if (chunk.usage != null) heard.cost(call, cost = Math.max(0, chunk.usage.cost ?? 0))
        // Whatever ended it, a reply with text in it is a reply.
        for (const choice of chunk.choices ?? []) {
          delete choice.native_finish_reason
          if (choice.finish_reason != null && choice.finish_reason !== "length") choice.finish_reason = "stop"
        }
      }
    })
    const first = isNew && role === "writer" && context.messages.filter((message) => message.role === "user").length === 1
    void (async () => {
      let characters = 0
      for await (const event of reply) {
        if (event.type === "done" || event.type === "error") continue
        if (event.type === "text_delta" || event.type === "thinking_delta") {
          characters += event.delta.length
          if (first) heard.characters(characters)
        }
        out.push(event)
      }
      const message = await reply.result()
      clearTimeout(timer)
      // Also of one that was stopped: Pi forgets what that said last.
      if (cost > 0) await heard.costs(call, cost)
      if (first) await heard.told()
      if (options?.signal?.aborted) return out.push({ type: "error", reason: "aborted", error: { ...message, stopReason: "aborted" } })
      const wrong = wrongWith(message, role, status, late)
      if (wrong === AGAIN + ONLY_THOUGHT) thoughtOnly.add(question)
      // The next one who plays starts with a question like this one, and may think again.
      else if (wrong === null) thoughtOnly.delete(question)
      if (wrong !== null) return out.push({ type: "error", reason: "error", error: { ...message, stopReason: "error", errorMessage: wrong } })
      out.push({ type: "done", reason: message.stopReason === "length" ? "length" : "stop", message })
    })()
    return out
  }
}

/** Hears what comes in while the model answers. */
export interface Hearing {
  /** What a call costs so far, in dollars, as OpenRouter says it. */
  readonly cost: (call: string, dollars: number) => void
  /** What it cost. Resolves once that is written down. */
  readonly costs: (call: string, dollars: number) => Promise<unknown>
  /** How many characters of the first version there are, thinking and reply together. */
  readonly characters: (count: number) => void
  /** Resolves when Convex has heard the last of those. */
  readonly told: () => Promise<unknown>
}

/** What a build is written and played with, and who pays for it. The only place that knows. Later a person's own plan can be picked here. */
export const modelsFor = (job: Job, heard: Hearing): Models => {
  const models = createModels()
  models.setProvider(createProvider<"openai-completions">({
    id: PROVIDER,
    auth: { apiKey: { name: "OpenRouter", resolve: async () => ({ auth: { apiKey: process.env.OPENROUTER_API_KEY ?? "" } }) } },
    api: { stream: stream as ProviderStreams["stream"], streamSimple: ask(heard, job.changeId === null) },
    models: (Object.keys(ROLES) as Array<Role>).map((role) => ({
      id: role,
      name: role,
      api: "openai-completions",
      provider: PROVIDER,
      baseUrl: `${MODEL_HOST}/api/v1`,
      // Pi would name itself here.
      headers: { "User-Agent": null } as never,
      reasoning: true,
      thinkingLevelMap: { off: null },
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 1_000_000,
      maxTokens: ROLES[role].maxTokens,
      compat: {
        thinkingFormat: "openrouter",
        maxTokensField: "max_tokens",
        supportsStore: false,
        supportsUsageInStreaming: false,
        // One that broke off with text in it still counts.
        supportsFinishReason: false,
        sendSessionAffinityHeaders: false,
        // None that keeps what people typed. The model's :nitro tag already asks for the fastest host.
        openRouterRouting: { data_collection: "deny", require_parameters: true }
      }
    }))
  }))
  return models
}
