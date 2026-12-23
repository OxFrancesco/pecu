import { v } from "convex/values"
import { Data, Effect, Schedule } from "effect"
import { applyReply } from "../shared/edits"
import { EXAMPLE } from "../shared/example.gen"
import { CHANGE_FORMAT, GUIDE, NEW_APP_FORMAT } from "../shared/guide"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { internalAction } from "./_generated/server"
import { ask, type ChatMessage } from "./model"
import { report } from "./report"

class BuilderFailed extends Data.TaggedError("BuilderFailed")<{ readonly reason: string }> {}
class NoLongerWanted extends Data.TaggedError("NoLongerWanted")<{}> {}
class NeverWorked extends Data.TaggedError("NeverWorked")<{ readonly problems: ReadonlyArray<string> }> {}

type Built =
  | { readonly ok: true; readonly js: string; readonly css: string; readonly screenshot: string | null }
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
        headers: { authorization: `Bearer ${process.env.POOF_BUILDER_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify({ source, rows })
      })
      const built = await response.json() as Built
      if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(built).slice(0, 300)}`)
      return built
    },
    catch: (error) => new BuilderFailed({ reason: String(error) })
  }).pipe(
    Effect.timeoutOrElse({ duration: "90 seconds", orElse: () => Effect.fail(new BuilderFailed({ reason: "No answer in 90 seconds" })) }),
    Effect.retry({ schedule: Schedule.exponential("2 seconds"), times: 3 })
  )

const ATTEMPTS = 4

export const run = internalAction({
  args: { appId: v.id("apps"), changeId: v.union(v.id("changes"), v.null()), build: v.number() },
  returns: v.null(),
  handler: async (ctx, { appId, changeId, build }) => {
    const job = await ctx.runQuery(internal.apps.forBuild, { appId, changeId }) as Job | null
    if (job === null) return null

    const step = (name: "writing" | "testing" | "fixing", title: string | null) =>
      Effect.promise(() => ctx.runMutation(internal.apps.setStep, { appId, build, step: name, title })).pipe(
        Effect.flatMap((wanted) => wanted ? Effect.void : Effect.fail(new NoLongerWanted()))
      )

    const program = Effect.gen(function*() {
      const messages: Array<ChatMessage> = [
        { role: "system", content: GUIDE(EXAMPLE) },
        {
          role: "user",
          content: job.source === null || job.change === null
            ? `${job.app.request}\n\n${NEW_APP_FORMAT}`
            : `This app is in use. It was made for: ${job.app.request}\n\nThe current file:\n\n\`\`\`ts\n${job.source}\`\`\`\n\nChange this: ${job.change}\n\n${CHANGE_FORMAT}`
        }
      ]
      let source = job.source
      let title: string | null = null
      let problems: ReadonlyArray<string> = []
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const reply = yield* ask(messages, { maxTokens: 30000 })
        messages.push({ role: "assistant", content: reply })
        const applied = applyReply(reply, source)
        if (applied.ok) {
          source = applied.source
          title = applied.title ?? title
          yield* step("testing", title)
          const built = yield* tryOut(source, job.rows)
          if (built.ok) return { source, title, js: built.js, css: built.css, screenshot: built.screenshot }
          problems = built.errors
        } else problems = [applied.error]
        yield* step("fixing", title)
        messages.push({ role: "user", content: `That did not work:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n${CHANGE_FORMAT}` })
      }
      return yield* new NeverWorked({ problems })
    })

    try {
      const { screenshot, ...built } = await Effect.runPromise(program)
      const stored = screenshot === null
        ? null
        : await ctx.storage.store(new Blob([Uint8Array.from(atob(screenshot), (char) => char.charCodeAt(0))], { type: "image/jpeg" }))
      await ctx.runMutation(internal.apps.publish, { appId, changeId, build, ...built, screenshot: stored })
    } catch (error) {
      if (error instanceof NoLongerWanted) return null
      const detail = error instanceof NeverWorked ? new Error(`The app never worked: ${error.problems.join(" | ").slice(0, 1500)}`) : error
      await report(detail, { where: "build", kind: changeId === null ? "new" : "change" })
      await ctx.runMutation(internal.apps.giveUp, { appId, changeId, build })
    }
    return null
  }
})
