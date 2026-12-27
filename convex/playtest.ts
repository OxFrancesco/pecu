import { Data, Effect } from "effect"
import { firstLooks, type Look, nextLooks, readTurn, RULES, type Seen, type ToPlay, TURN, turnsOf, VERDICT, type Verdict, verdictOf } from "../shared/playtest"
import { ask, type AskOptions, type ChatMessage, type Part } from "./model"
import { report } from "./report"

class PlayFailed extends Data.TaggedError("PlayFailed")<{ readonly reason: string }> {}

const partsOf = (looks: ReadonlyArray<Look>): ReadonlyArray<Part> =>
  looks.map((look) => typeof look === "string" ? { type: "text", text: look } : { type: "image_url", image_url: { url: `data:image/jpeg;base64,${look.jpeg}` } })

const call = (path: string, body: unknown, seconds = 45) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${process.env.INSTABOX_BUILDER_URL}${path}`, {
        method: "POST",
        signal,
        headers: { authorization: `Bearer ${process.env.PECU_BUILDER_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify(body)
      })
      if (!response.ok) throw new Error(`status ${response.status}`)
      return await response.json() as unknown
    },
    catch: (error) => new PlayFailed({ reason: error instanceof Error ? error.message : "unknown" })
  }).pipe(Effect.timeoutOrElse({ duration: `${seconds} seconds`, orElse: () => Effect.fail(new PlayFailed({ reason: `No answer to ${path}` })) }))

/**
 * A model uses the app as two people and says what is wrong with it. Null when that could not be done: a busy machine or a
 * model that doesn't answer never stops an app from coming out.
 */
export const playtest = (options: ToPlay & {
  readonly js: string
  readonly css: string
  readonly onTurn?: (turn: unknown) => void
  readonly onUsage?: AskOptions["onUsage"]
}): Effect.Effect<Verdict | null> =>
  Effect.gen(function*() {
    const opened = yield* call("/play/open", { js: options.js, css: options.css, rows: options.rows }, 110)
    if (opened === null) return yield* new PlayFailed({ reason: "The machine is busy" })
    const { session, seen: first } = opened as { session: string; seen: Seen }
    return yield* Effect.gen(function*() {
      const messages: Array<ChatMessage> = [{ role: "system", content: RULES }, { role: "user", content: partsOf(firstLooks(options, first)) }]
      const turns = turnsOf(options)
      for (let at = 1; at <= turns; at++) {
        const reply = yield* ask(messages, { maxTokens: 6000, schema: at === turns ? VERDICT : TURN, ...(options.onUsage === undefined ? {} : { onUsage: options.onUsage }) })
        const turn = yield* Effect.try({ try: () => readTurn(reply), catch: () => new PlayFailed({ reason: "not JSON" }) })
        options.onTurn?.({ at, ...turn, actions: turn.actions?.map((one) => one.do) })
        if (turn.done === true || at === turns) return verdictOf(turn)
        messages.push({ role: "assistant", content: reply })
        const seen = yield* call("/play/act", { session, who: turn.who ?? "Ada", actions: turn.actions ?? [] }, 60)
        if (seen === null) return yield* new PlayFailed({ reason: "The phones are gone" })
        // Only the newest pictures stay in the conversation: the old ones cost time and say nothing new.
        for (const [index, message] of messages.entries()) {
          if (message.role === "user" && typeof message.content !== "string") messages[index] = { role: "user", content: message.content.filter((part) => part.type === "text") }
        }
        const last = at === turns - 1
        const wide = last ? yield* call("/play/wide", { session }) : null
        messages.push({ role: "user", content: partsOf(nextLooks(seen as Seen, turn.who ?? "Ada", typeof wide === "string" ? wide : null, last)) })
      }
      return null
    }).pipe(Effect.ensuring(call("/play/close", { session }).pipe(Effect.ignore)))
  }).pipe(Effect.catch((error) =>
    Effect.promise(async () => {
      options.onTurn?.({ failed: error.reason })
      await report("PlaytestFailed", { where: "build", reason: error.reason })
      return null
    })))
