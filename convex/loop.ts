import { v } from "convex/values"
import { Data, Effect, Option, Schedule, Schema } from "effect"
import { type Heard, type Job, News } from "../shared/loop"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { httpAction, internalAction, internalMutation, type MutationCtx } from "./_generated/server"
import { giveUpOn, isCurrent, nameAs, publishIt, stepTo, writtenTo } from "./apps"
import { chargeFor } from "./credits"
import { isPass } from "./lib"
import { report } from "./report"
import { buildStep } from "./schema"
import { readUpTo } from "./whatsapp"

// The worker in loop/ makes the apps while PECU_LOOP_URL and PECU_LOOP_SECRET are set. Without the first, new builds run in
// convex/build.ts. The secret has to stay until the worker's last builds are over, because their news comes in with it.

class LoopFailed extends Data.TaggedError("LoopFailed")<{ readonly reason: string; readonly again: boolean }> {}

/** Six tries in two minutes at the most. The worker knows a job by its app and build, so a second one starts nothing new. */
const handOver = (loop: string, job: Job) =>
  Effect.tryPromise({
    try: async (signal) => {
      const { status } = await fetch(`${loop.replace(/\/+$/, "")}/build`, {
        method: "POST",
        signal,
        headers: { authorization: `Bearer ${process.env.PECU_LOOP_SECRET}`, "content-type": "application/json" },
        body: JSON.stringify(job)
      })
      // Anything else, also another 200, doesn't say that the job is written down.
      if (status !== 202) throw new LoopFailed({ reason: `status ${status}`, again: status === 408 || status === 429 || status >= 500 })
    },
    catch: (error) => error instanceof LoopFailed ? error : new LoopFailed({ reason: error instanceof Error ? error.name : "unknown", again: true })
  }).pipe(
    Effect.timeoutOrElse({ duration: "15 seconds", orElse: () => Effect.fail(new LoopFailed({ reason: "No answer in 15 seconds", again: true })) }),
    Effect.retry({ schedule: Schedule.exponential("1 second"), times: 5, while: (error) => error.again })
  )

/**
 * Gives a build to the worker. `loop` is where it was when the build started. The second time, `again`, is only for a job that never
 * arrived: the worker may be busy with it, so that one ends nothing.
 */
export const send = internalAction({
  args: { appId: v.id("apps"), changeId: v.union(v.id("changes"), v.null()), build: v.number(), until: v.number(), loop: v.string(), again: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { again, loop, ...which }) => {
    const { appId, build } = which
    const found = await ctx.runQuery(internal.apps.forBuild, { appId, changeId: which.changeId, build }) as
      { readonly app: Doc<"apps">; readonly source: string | null; readonly change: string | null; readonly rows: ReadonlyArray<unknown> } | null
    const failed = found === null ? null : await Effect.runPromise(
      handOver(loop, { ...which, request: found.app.request, title: found.app.title, source: found.source, change: found.change, rows: found.rows }).pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(error.reason))
      )
    )
    if (again === true || (found !== null && failed === null)) return null
    // Deleted before the work began, or nobody took it: it is over, and it cost nothing.
    await ctx.runMutation(internal.loop.finish, { appId, build, cost: 0, made: null })
    if (failed !== null) await report("LoopUnreachable", { where: "loop", kind: which.changeId === null ? "new" : "change", reason: failed })
    return null
  }
})

/** The source and the code of one version have to fit in one document, which holds a mebibyte. */
const MOST_CODE = 1_000_000
/** That, written as JSON, with a picture of a phone's screen. */
const MOST_NEWS = 4_000_000

const decode = Schema.decodeUnknownOption(News)
/** Null for anything that isn't news. Half an emoji, from a name cut short, is a string Convex can't keep. */
const newsIn = (body: Uint8Array): News | null => {
  try {
    const sent: unknown = JSON.parse(new TextDecoder().decode(body), (_, value) => typeof value === "string" ? value.replace(/\p{Surrogate}/gu, "\ufffd") : value)
    return Option.getOrNull(decode(sent))
  } catch {
    return null
  }
}
const bytesOf = (picture: string): Uint8Array<ArrayBuffer> | null => {
  try {
    return Uint8Array.from(atob(picture), (char) => char.charCodeAt(0))
  } catch {
    return null
  }
}
const sizeOf = (text: string) => new TextEncoder().encode(text).byteLength
const answer = (wanted: boolean) => Response.json({ wanted } satisfies Heard)
const nonsense = () => new Response("Bad news", { status: 400 })

/** Where the worker says how far a build is, and hands it over. */
export const hear = httpAction(async (ctx, request) => {
  const secret = process.env.PECU_LOOP_SECRET
  if (!secret || !isPass(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response("Not found", { status: 404 })
  const body = await readUpTo(request, MOST_NEWS)
  if (body === null) return new Response("Too big", { status: 413 })
  const news = newsIn(body)
  if (news === null) return nonsense()
  const { appId, build } = news
  if (news.type !== "end") {
    const { type, changeId: _, ...told } = news
    const wanted = await ctx.runMutation(internal.loop.progress, told)
    return wanted === null ? nonsense() : answer(wanted)
  }

  const { cost, made } = news
  const bytes = made === null || made.screenshot === null ? null : bytesOf(made.screenshot)
  if (made !== null && made.screenshot !== null && bytes === null) return nonsense()
  const picture = bytes === null ? null : await markOf(bytes)
  const known = await ctx.runMutation(internal.loop.arriving, { appId, build, picture })
  if (known === null) return nonsense()
  if (!known.open) return answer(false)
  const fits = made !== null && sizeOf(made.source) + sizeOf(made.js) + sizeOf(made.css) + sizeOf(made.title ?? "") <= MOST_CODE
  const screenshot = bytes === null || !known.wanted || !fits ? null : await ctx.storage.store(new Blob([bytes], { type: "image/jpeg" }))
  // When this fails, the worker says it again. The picture of this time is swept up later.
  const failed = await ctx.runMutation(internal.loop.finish, { appId: known.appId, build, cost, made: fits ? { ...made, screenshot } : null })
  // The worker itself reports one that never worked.
  if (failed && made !== null) await report("TooBig", { where: "loop" })
  return answer(false)
})

/** Null when that can't be the name of an app. */
export const progress = internalMutation({
  args: {
    appId: v.string(), build: v.number(), step: v.optional(buildStep), title: v.optional(v.union(v.string(), v.null())), art: v.optional(v.string()), written: v.optional(v.number())
  },
  returns: v.union(v.boolean(), v.null()),
  handler: async (ctx, { build, step, title, art, written, ...given }) => {
    const appId = ctx.db.normalizeId("apps", given.appId)
    if (appId === null) return null
    if (step !== undefined) return stepTo(ctx, { appId, build }, step, title ?? null)
    if (written !== undefined) return writtenTo(ctx, { appId, build }, Math.min(1, written))
    return nameAs(ctx, { appId, build }, { title: title ?? "", art: art ?? "package" })
  }
})

const jobOf = (ctx: MutationCtx, appId: Id<"apps">, build: number) =>
  ctx.db.query("jobs").withIndex("by_app_build", (q) => q.eq("appId", appId).eq("build", build)).unique()

/** The SHA-256 of a file, written the way Convex keeps it. */
export const markOf = async (bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))))

/** Convex ends whatever answers a request after ten minutes, so by the time of the sweep nothing is on its way any more. */
const ON_ITS_WAY = 10 * 60_000
const SWEEP = ON_ITS_WAY + 60_000

/**
 * The last word on a build is here, and its picture is about to be stored. A stored file can't be part of what `finish` does in one
 * go, so before there is one, this makes sure that someone comes to look for it.
 */
export const arriving = internalMutation({
  args: { appId: v.string(), build: v.number(), picture: v.union(v.string(), v.null()) },
  returns: v.union(v.null(), v.object({ appId: v.id("apps"), open: v.boolean(), wanted: v.boolean() })),
  handler: async (ctx, { build, picture, ...given }) => {
    const appId = ctx.db.normalizeId("apps", given.appId)
    if (appId === null) return null
    const open = await jobOf(ctx, appId, build) !== null
    const wanted = open && isCurrent(await ctx.db.get(appId), build)
    if (wanted && picture !== null) await ctx.scheduler.runAfter(SWEEP, internal.loop.sweep, { picture, from: Date.now() })
    return { appId, open, wanted }
  }
})

/** Deletes the picture that a hand-over left behind when it stopped halfway. One that a version uses stays. */
export const sweep = internalMutation({
  args: { picture: v.string(), from: v.number() },
  returns: v.null(),
  handler: async (ctx, { picture, from }) => {
    const files = ctx.db.system.query("_storage").withIndex("by_creation_time", (q) => q.gte("_creationTime", from - 1000).lte("_creationTime", from + ON_ITS_WAY))
    for await (const { _id, sha256 } of files) {
      if (sha256 !== picture) continue
      if (await ctx.db.query("versions").withIndex("by_screenshot", (q) => q.eq("screenshot", _id)).first() === null) await ctx.storage.delete(_id)
    }
    return null
  }
})

/**
 * The end of a build, all in one go: the version goes out or the app gives up, the cost is charged, and the job is gone. Whoever comes
 * second finds no job, and changes nothing. Says whether someone was still waiting and got nothing.
 */
export const finish = internalMutation({
  args: {
    appId: v.id("apps"), build: v.number(), cost: v.number(),
    made: v.union(v.null(), v.object({
      title: v.union(v.string(), v.null()), source: v.string(), js: v.string(), css: v.string(), screenshot: v.union(v.id("_storage"), v.null())
    }))
  },
  returns: v.boolean(),
  handler: async (ctx, { appId, build, cost, made }) => {
    const job = await jobOf(ctx, appId, build)
    if (job === null) {
      if (made !== null && made.screenshot !== null) await ctx.storage.delete(made.screenshot)
      return false
    }
    await ctx.db.delete(job._id)
    const { changeId, who } = job
    let failed = false
    if (made === null) failed = await giveUpOn(ctx, { appId, changeId, build })
    else await publishIt(ctx, { appId, changeId, build, ...made })
    await chargeFor(ctx, { appId, build, cost, who })
    return failed
  }
})

/** A day after the limit nobody hears from the worker about this one any more. */
export const forget = internalMutation({
  args: { job: v.id("jobs") },
  returns: v.null(),
  handler: async (ctx, { job }) => {
    if (await ctx.db.get(job) !== null) await ctx.db.delete(job)
    return null
  }
})
