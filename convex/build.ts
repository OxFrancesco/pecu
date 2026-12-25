import { v } from "convex/values"
import { Data, Effect, Schedule } from "effect"
import { applyReply } from "../shared/edits"
import { EXAMPLE, GAME_EXAMPLE } from "../shared/example.gen"
import { CHANGE_FORMAT, CHANGE_RULES, FIX_RULES, GUIDE, NEW_APP_FORMAT } from "../shared/guide"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalAction } from "./_generated/server"
import { keyOf, makerOf } from "./credits"
import { ask, type ChatMessage, ModelFailed } from "./model"
import { nameIt } from "./naming"
import { playtest } from "./playtest"
import { report } from "./report"

class BuilderFailed extends Data.TaggedError("BuilderFailed")<{ readonly reason: string }> {}
class NoLongerWanted extends Data.TaggedError("NoLongerWanted")<{}> {}
/** Only how many problems and where: their text can quote what people typed. */
class NeverWorked extends Data.TaggedError("NeverWorked")<{ readonly problems: number; readonly stage: string }> {}

type Built =
  | { readonly ok: true; readonly js: string; readonly css: string; readonly screenshot: string | null; readonly facts?: ReadonlyArray<string> }
  | { readonly ok: false; readonly stage: string; readonly errors: ReadonlyArray<string> }

interface Job {
  readonly app: Doc<"apps">
  readonly source: string | null
  readonly change: string | null
  readonly rows: ReadonlyArray<unknown>
}

/** Compiles the app and tries it out as two people, on the InstaBox machine. A paused machine wakes on the first request. */
const tryOut = (source: string, rows: ReadonlyArray<unknown>) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${process.env.INSTABOX_BUILDER_URL}/build`, {
        method: "POST",
        signal,
        headers: { authorization: `Bearer ${process.env.PECU_BUILDER_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ source, rows })
      })
      if (!response.ok) throw new BuilderFailed({ reason: `status ${response.status}` })
      return await response.json() as Built
    },
    catch: (error) => error instanceof BuilderFailed ? error : new BuilderFailed({ reason: error instanceof Error ? error.name : "unknown" })
  }).pipe(
    Effect.timeoutOrElse({ duration: "90 seconds", orElse: () => Effect.fail(new BuilderFailed({ reason: "No answer in 90 seconds" })) }),
    Effect.retry({ schedule: Schedule.exponential("2 seconds"), times: 3 })
  )

const ATTEMPTS = 9
/** How often a model plays an app and sends it back. After that the best version goes out. */
const PLAYS = 4
/** A change to an app people are using: it was good before, and they are waiting. */
const CHANGE_PLAYS = 2
const POLISH_MS = 5 * 60_000

/** Thinking and code together come to about this many characters. */
const USUAL_LENGTH = 42_000

export const run = internalAction({
  args: { appId: v.id("apps"), changeId: v.union(v.id("changes"), v.null()), build: v.number() },
  returns: v.null(),
  handler: async (ctx, { appId, changeId, build }) => {
    const job = await ctx.runQuery(internal.apps.forBuild, { appId, changeId, build }) as Job | null
    if (job === null) {
      await ctx.runMutation(internal.credits.charge, { appId, build, cost: 0 })
      return null
    }

    const step = (name: "writing" | "testing" | "fixing", title: string | null) =>
      Effect.promise(() => ctx.runMutation(internal.apps.setStep, { appId, build, step: name, title })).pipe(
        Effect.flatMap((wanted) => wanted ? Effect.void : Effect.fail(new NoLongerWanted()))
      )

    // Tells the page how far it is, at most twice a second and one at a time, so it can't fall behind.
    let telling: Promise<unknown> = Promise.resolve()
    let told = 0
    const tell = (characters: number) => {
      if (Date.now() - told < 500) return
      told = Date.now()
      const written = 1 - Math.exp(-2.3 * characters / USUAL_LENGTH)
      telling = telling.then(() => ctx.runMutation(internal.apps.setWritten, { appId, build, written })).catch(() => undefined)
    }
    /** What all of this comes to at the model, in dollars. */
    let cost = 0
    const onUsage = (usage: { readonly cost?: number }) => { if (usage.cost !== undefined && usage.cost > 0) cost += usage.cost }
    const isNew = changeId === null
    const name = Effect.gen(function*() {
      const named = yield* nameIt(job.app.request, onUsage)
      if (named !== null) yield* Effect.promise(() => ctx.runMutation(internal.apps.setName, { appId, build, ...named }))
    })

    /** The best version that works so far. Only one that was played and found better takes its place. */
    let best: { source: string; title: string | null; js: string; css: string; screenshot: string | null } | null = null
    const program = Effect.gen(function*() {
      const messages: Array<ChatMessage> = [
        { role: "system", content: GUIDE(EXAMPLE, GAME_EXAMPLE) },
        {
          role: "user",
          content: job.source === null || job.change === null
            ? `${job.app.request}\n\n${NEW_APP_FORMAT}`
            : `This app is in use. It was made for: ${job.app.request}\n\nThe current file:\n\n\`\`\`ts\n${job.source}\`\`\`\n\nChange this: ${job.change}\n\n${CHANGE_RULES}\n\n${CHANGE_FORMAT}`
        }
      ]
      let source = job.source
      let title: string | null = null
      let problems: ReadonlyArray<string> = []
      let stage = "reply"
      let bad = Infinity
      let plays = 0
      /** What the last one who played it found, also while a fix for it doesn't compile yet. */
      let found: ReadonlyArray<string> = []
      const began = Date.now()
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        if (best !== null && Date.now() - began > POLISH_MS) break
        const written = ask(messages, { maxTokens: 30000, onUsage, ...(isNew && attempt === 0 ? { onProgress: tell } : {}) })
        const reply: string | null = yield* best === null ? written : written.pipe(Effect.catch(() => Effect.succeed(null)))
        yield* Effect.promise(() => telling)
        if (reply === null) break
        messages.push({ role: "assistant", content: reply })
        const applied = applyReply(reply, source)
        if (applied.ok) {
          source = applied.source
          title = applied.title ?? title
          yield* step("testing", title)
          const trying = tryOut(source, job.rows)
          const built: Built | null = yield* best === null ? trying : trying.pipe(Effect.catch(() => Effect.succeed(null)))
          if (built === null) break
          if (built.ok) {
            const version = { source, title, js: built.js, css: built.css, screenshot: built.screenshot }
            // It works, so from here on there is something to give them, whatever happens to the playing.
            best ??= version
            // Playing costs something too, so not for one that was deleted in the meantime.
            yield* step("testing", title)
            plays++
            const played = yield* playtest({
              request: job.app.request, change: job.change, js: built.js, css: built.css, rows: job.rows, facts: built.facts ?? [], before: found, onUsage,
              // On the test deployment, to read what it thought.
              ...(process.env.PECU_LOG_PLAY === "1" ? { onTurn: (turn) => console.log("play", job.app.slug, plays, JSON.stringify(turn)) } : {})
            })
            // One that couldn't be played never takes the place of one that was.
            if (played !== null && played.bad < bad) best = version
            bad = Math.min(bad, played?.bad ?? bad)
            if (played === null || played.bad === 0 || plays >= (isNew ? PLAYS : CHANGE_PLAYS)) break
            problems = found = played.problems
            stage = "play"
          } else {
            problems = built.errors
            stage = built.stage
          }
        } else {
          problems = [applied.error]
          stage = "reply"
        }
        yield* step("fixing", title)
        const rewrite = stage === "play" && plays === PLAYS - 1 && bad >= 10
        messages.push({ role: "user", content: `${stage === "play" ? (rewrite ? "Two people tried it and could not use it. Write the whole file again from the start, simpler, without these problems" : "It works, but two people tried it and this has to be better") : "That did not work"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n${rewrite ? "" : `${FIX_RULES}\n\n`}${CHANGE_FORMAT}` })
      }
      return best ?? (yield* new NeverWorked({ problems: problems.length, stage }))
    }).pipe(
      // Convex ends an action at ten minutes without a word, so stop before that and say so.
      Effect.timeoutOrElse({ duration: "8 minutes", orElse: () => best === null ? Effect.fail(new NeverWorked({ problems: 0, stage: "time" })) : Effect.succeed(best) })
    )

    let stored: Id<"_storage"> | null = null
    try {
      // An app that didn't work the first time keeps the name it has.
      const [{ screenshot, ...built }] = await Effect.runPromise(Effect.all([program, isNew && job.app.title === "" ? name : Effect.void], { concurrency: 2 }))
      if (screenshot !== null) {
        stored = await ctx.storage.store(new Blob([Uint8Array.from(atob(screenshot), (char) => char.charCodeAt(0))], { type: "image/jpeg" }))
      }
      await ctx.runMutation(internal.apps.publish, { appId, changeId, build, ...built, screenshot: stored })
    } catch (error) {
      if (error instanceof NoLongerWanted) return null
      await ctx.runMutation(internal.apps.giveUp, { appId, changeId, build })
      if (stored !== null) await ctx.storage.delete(stored).catch(() => undefined)
      const kind = changeId === null ? "new" : "change"
      if (error instanceof NeverWorked) await report("NeverWorked", { where: "build", kind, stage: error.stage, problems: String(error.problems) })
      else if (error instanceof ModelFailed || error instanceof BuilderFailed) await report(error._tag, { where: "build", kind, reason: error.reason })
      else await report("BuildFailed", { where: "build", kind, reason: error instanceof Error ? error.name : "unknown" })
    } finally {
      await ctx.runMutation(internal.credits.charge, { appId, build, cost, who: keyOf(makerOf(job.app)) })
    }
    return null
  }
})
