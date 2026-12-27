import { Effect } from "effect"
import { askName, NAME, NAME_SECONDS, NAME_TOKENS, NAMING, readName } from "../shared/naming"
import { ask, type AskOptions } from "./model"

/**
 * A new app's name and picture. A call of its own, without thinking: it answers in about a second, while the app itself
 * is still being written, so people see what they are waiting for almost at once.
 */
export const nameIt = (request: string, onUsage: NonNullable<AskOptions["onUsage"]>) =>
  ask([
    { role: "system", content: NAMING },
    { role: "user", content: askName(request) }
  ], { maxTokens: NAME_TOKENS, thinking: "none", schema: NAME, onUsage }).pipe(
    Effect.flatMap((text) => Effect.try(() => readName(text))),
    Effect.timeoutOrElse({ duration: `${NAME_SECONDS} seconds`, orElse: () => Effect.succeed(null) }),
    // Without a name of its own the app takes the one that comes with its code.
    Effect.catch(() => Effect.succeed(null))
  )
