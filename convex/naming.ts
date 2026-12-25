import { Effect } from "effect"
import { ART_NAMES, artOf } from "../shared/art"
import { ask, type AskOptions } from "./model"

const NAME = {
  type: "object",
  additionalProperties: false,
  required: ["title", "picture"],
  properties: { title: { type: "string" }, picture: { type: "string" } }
}

/**
 * A new app's name and picture. A call of its own, without thinking: it answers in about a second, while the app itself
 * is still being written, so people see what they are waiting for almost at once.
 */
export const nameIt = (request: string, onUsage: NonNullable<AskOptions["onUsage"]>) =>
  ask([
    {
      role: "system",
      content: `Someone wants a small app for their group. Give it a name and a picture.
"title": one to four words in sentence case, in the language of the request. Name the thing itself, such as "Friday padel" or "Cabin packing list". No "app", no "tracker", no exclamation marks.
"picture": the one from this list that fits best, copied exactly: ${ART_NAMES.join(", ")}.
Answer as JSON.`
    },
    { role: "user", content: request.slice(0, 2000) }
  ], { maxTokens: 120, thinking: "none", schema: NAME, onUsage }).pipe(
    Effect.flatMap((text) =>
      Effect.try(() => {
        const answer = JSON.parse(text) as { title?: unknown; picture?: unknown }
        const title = String(answer.title ?? "").trim().replace(/[.!]+$/, "").slice(0, 60)
        return title === "" ? null : { title, art: artOf(String(answer.picture ?? "")) ?? "package" }
      })
    ),
    Effect.timeoutOrElse({ duration: "12 seconds", orElse: () => Effect.succeed(null) }),
    // Without a name of its own the app takes the one that comes with its code.
    Effect.catch(() => Effect.succeed(null))
  )
