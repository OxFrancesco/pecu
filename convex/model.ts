import { Data, Effect, Schedule } from "effect"

export class ModelFailed extends Data.TaggedError("ModelFailed")<{ readonly reason: string; readonly again: boolean }> {}

export type Part =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } }

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant"
  readonly content: string | ReadonlyArray<Part>
}

export type Thinking = "none" | "low" | "medium" | "high"

/** Only a test sets another one. */
export const MODEL_HOST = process.env.PECU_MODEL_HOST ?? "https://openrouter.ai"

/** What writes the apps, through OpenRouter: DeepSeek's newest Flash, on its fastest host. PECU_MODEL and PECU_THINKING pick another. */
export const MODEL = process.env.PECU_MODEL ?? "~deepseek/deepseek-flash-latest:nitro"
const THINKING = (process.env.PECU_THINKING ?? "low") as Thinking

interface Chunk {
  readonly choices?: ReadonlyArray<{ readonly delta?: { readonly content?: string | null; readonly reasoning?: string | null }; readonly finish_reason?: string | null }>
  readonly error?: { readonly message?: string }
  readonly usage?: { readonly cost?: number; readonly completion_tokens?: number }
}

export interface AskOptions {
  readonly maxTokens: number
  readonly schema?: object
  readonly thinking?: Thinking
  /** Hears how many characters there are so far, thinking and reply together, as they come. Must not throw. */
  readonly onProgress?: (characters: number, replying: boolean) => void
  readonly onUsage?: (usage: NonNullable<Chunk["usage"]>) => void
}

/** Reads a reply sent as server-sent events, a line at a time, and why it ended: null when the line just went quiet. */
const read = async (body: ReadableStream<Uint8Array>, options: AskOptions): Promise<{ readonly text: string; readonly finish: string | null }> => {
  // It counts up, so only the last one says what the whole reply cost, also when that breaks off.
  let usage: Chunk["usage"]
  try {
    return await readAll(body, options, (seen) => { usage = seen })
  } finally {
    if (usage !== undefined) options.onUsage?.(usage)
  }
}
const readAll = async (body: ReadableStream<Uint8Array>, options: AskOptions, used: (usage: NonNullable<Chunk["usage"]>) => void): Promise<{ readonly text: string; readonly finish: string | null }> => {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let text = ""
  let finish: string | null = null
  let thought = 0
  let rest = ""
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = rest.split("\n")
    rest = done ? "" : lines.pop() ?? ""
    for (const line of lines) {
      if (!line.startsWith("data: ") || line.startsWith("data: [DONE]")) continue
      const chunk = JSON.parse(line.slice(6)) as Chunk
      if (chunk.usage != null) used(chunk.usage)
      if (chunk.error !== undefined) throw new ModelFailed({ reason: "stopped half way", again: true })
      const delta = chunk.choices?.[0]?.delta
      thought += delta?.reasoning?.length ?? 0
      text += delta?.content ?? ""
      finish = chunk.choices?.[0]?.finish_reason ?? finish
      options.onProgress?.(thought + text.length, text !== "")
    }
    if (done) return { text, finish }
  }
}

/** What is wrong with a reply that had to be JSON, or null. Never the reply itself: it can quote what people typed. */
const notJson = (text: string, finish: string | null): string | null => {
  try {
    JSON.parse(text)
    return null
  } catch {
    return finish === "length" ? "JSON cut off at the limit" : finish === null ? "JSON broke off" : "not JSON"
  }
}

/**
 * With a schema, a reply that isn't JSON counts as no reply and is asked for again. Thinking counts towards the limit too, and
 * even a low effort can use up all of it before the first word. After that it is asked without thinking.
 */
export const ask = (messages: ReadonlyArray<ChatMessage>, options: AskOptions) => {
  let thinking = options.thinking ?? THINKING
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${MODEL_HOST}/api/v1/chat/completions`, {
        method: "POST",
        signal,
        headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: MODEL,
          reasoning: thinking === "none" ? { enabled: false } : { effort: thinking },
          max_tokens: options.maxTokens,
          messages,
          stream: true,
          usage: { include: true },
          // None that keeps what people typed. The model's :nitro tag already asks for the fastest host.
          provider: { data_collection: "deny", require_parameters: true },
          ...(options.schema === undefined ? {} : {
            response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: options.schema } }
          })
        })
      })
      if (!response.ok || response.body === null) {
        throw new ModelFailed({ reason: `status ${response.status}`, again: response.status === 429 || response.status >= 500 })
      }
      const { text, finish } = await read(response.body, options)
      if (text.trim() === "") {
        if (finish !== "length") throw new ModelFailed({ reason: "empty reply", again: true })
        thinking = "none"
        throw new ModelFailed({ reason: "only thinking, up to the limit", again: true })
      }
      const wrong = options.schema === undefined ? null : notJson(text, finish)
      if (wrong !== null) throw new ModelFailed({ reason: wrong, again: true })
      return text
    },
    catch: (error) => error instanceof ModelFailed ? error : new ModelFailed({ reason: error instanceof Error ? error.name : "unknown", again: true })
  }).pipe(
    Effect.timeoutOrElse({ duration: "150 seconds", orElse: () => Effect.fail(new ModelFailed({ reason: "No reply in 150 seconds", again: false })) }),
    Effect.retry({ schedule: Schedule.exponential("1 second"), times: 2, while: (error) => error.again })
  )
}
