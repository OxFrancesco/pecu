import { Data, Effect, Schedule, Schema } from "effect"
import { Heard, type News } from "../shared/loop"

// The two places outside that this worker talks to: Convex, and the machine that builds and plays apps.

export class BuilderFailed extends Data.TaggedError("BuilderFailed")<{ readonly reason: string }> {}
class NotHeard extends Data.TaggedError("NotHeard")<{}> {}

const post = async (url: string, secret: string | undefined, body: unknown, signal: AbortSignal): Promise<unknown> => {
  const response = await fetch(url, {
    method: "POST",
    signal,
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new BuilderFailed({ reason: `status ${response.status}` })
  }
  return await response.json()
}

/** Asks the machine for something once. A paused machine wakes on the first request. */
export const machine = (path: string, body: unknown, ms: number, late = `No answer to ${path}`) =>
  Effect.tryPromise({
    try: (signal) => post(`${process.env.INSTABOX_BUILDER_URL}${path}`, process.env.PECU_BUILDER_SECRET, body, signal),
    catch: (error) => error instanceof BuilderFailed ? error : new BuilderFailed({ reason: error instanceof Error ? error.name : "unknown" })
  }).pipe(Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.fail(new BuilderFailed({ reason: late })) }))

export type Built =
  | { readonly ok: true; readonly js: string; readonly css: string; readonly screenshot: string | null; readonly facts?: ReadonlyArray<string> }
  | { readonly ok: false; readonly stage: string; readonly errors: ReadonlyArray<string> }

/** Compiles the app and tries it out as two people. Null when the time for the whole build is up first. */
export const tryOut = (source: string, rows: ReadonlyArray<unknown>, ms: number): Promise<Built | BuilderFailed | null> =>
  Effect.runPromise(machine("/build", { source, rows }, 90_000, "No answer in 90 seconds").pipe(
    Effect.map((built) => built as Built),
    Effect.retry({ schedule: Schedule.exponential("2 seconds"), times: 3 }),
    Effect.catch((error) => Effect.succeed(error)),
    Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.succeed(null) })
  ))

/** Tells Convex, and hears whether anyone still waits. Null when it could not be reached that often. */
export const tell = (news: News, times: number): Promise<boolean | null> =>
  Effect.runPromise(Effect.tryPromise({
    try: (signal) => post(`${process.env.CONVEX_SITE}/api/loop`, process.env.PECU_LOOP_SECRET, news, signal),
    catch: () => new NotHeard()
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Heard)),
    Effect.timeoutOrElse({ duration: "20 seconds", orElse: () => Effect.fail(new NotHeard()) }),
    Effect.retry({ schedule: Schedule.exponential("500 millis"), times: times - 1 }),
    Effect.map(({ wanted }): boolean | null => wanted),
    Effect.catch(() => Effect.succeed(null))
  ))
