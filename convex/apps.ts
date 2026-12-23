import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, mutation, type MutationCtx, query } from "./_generated/server"
import { jsonBytes } from "../shared/plain"
import { DAY, hash, LIFE, MAX_LIFE, newSlug, ownedApp, sorry } from "./lib"
import { limits } from "./limits"
import { buildStep } from "./schema"

/** How long a build may take before the app stops waiting for it. Convex ends an action after ten minutes. */
const BUILD_LIMIT = 11 * 60 * 1000

const changeOrNone = v.union(v.id("changes"), v.null())

const cleanRequest = (text: string): string => {
  const request = text.trim()
  if (request.length < 3) throw sorry("Say a bit more about what you need.")
  if (request.length > 4000) throw sorry("That's too long. Keep it under 4,000 characters.")
  return request
}

const spend = async (ctx: MutationCtx, who: string) => {
  const mine = await limits.limit(ctx, "buildPerPerson", { key: who })
  if (!mine.ok) throw sorry(`You've made a lot in the last hour. Try again in ${Math.ceil(mine.retryAfter / 60000)} minutes.`)
  const all = await limits.limit(ctx, "buildEveryone")
  if (!all.ok) throw sorry("Pecu has made all it can today. Come back tomorrow.")
}

const startBuild = async (ctx: MutationCtx, appId: Id<"apps">, changeId: Id<"changes"> | null) => {
  const app = await ctx.db.get(appId)
  const build = (app?.build ?? 0) + 1
  await ctx.db.patch(appId, { build, step: "writing" })
  await ctx.scheduler.runAfter(0, internal.build.run, { appId, changeId, build })
  await ctx.scheduler.runAfter(BUILD_LIMIT, internal.apps.giveUp, { appId, changeId, build })
}

/** Moves the moment an app disappears. Each app has one such job, never a pile of them. */
const expireAt = async (ctx: MutationCtx, app: Pick<Doc<"apps">, "_id" | "expireJob">, expiresAt: number) => {
  if (app.expireJob !== undefined) await ctx.scheduler.cancel(app.expireJob)
  const expireJob = await ctx.scheduler.runAt(Math.max(expiresAt, Date.now()), internal.apps.expire, { appId: app._id })
  await ctx.db.patch(app._id, { expiresAt, expireJob })
}

const create = async (ctx: MutationCtx, options: { request: string; ownerHash: string; spaceId?: string }) => {
  const request = cleanRequest(options.request)
  await spend(ctx, options.ownerHash)
  const slug = newSlug()
  const expiresAt = Date.now() + LIFE
  const appId = await ctx.db.insert("apps", {
    slug,
    title: "New app",
    request,
    ownerHash: options.ownerHash,
    status: "building",
    step: "writing",
    current: null,
    version: 0,
    expiresAt,
    ...(options.spaceId === undefined ? {} : { spaceId: options.spaceId })
  })
  await ctx.db.insert("counts", { appId, rows: 0, members: 0 })
  await startBuild(ctx, appId, null)
  await expireAt(ctx, { _id: appId }, expiresAt)
  return { appId, slug }
}

const change = async (ctx: MutationCtx, app: Doc<"apps">, text: string) => {
  const request = cleanRequest(text)
  if (app.step !== null) throw sorry("Wait for the last change to finish.")
  await spend(ctx, app.ownerHash)
  // An app that never worked starts again from the new words.
  if (app.current === null) {
    await ctx.db.patch(app._id, { request: `${app.request}\n\n${request}`.slice(0, 8000), status: "building" })
    await startBuild(ctx, app._id, null)
    return
  }
  const changeId = await ctx.db.insert("changes", { appId: app._id, text: request, status: "working" })
  await startBuild(ctx, app._id, changeId)
}

export const make = mutation({
  args: { request: v.string(), key: v.string() },
  returns: v.string(),
  handler: async (ctx, { request, key }) => (await create(ctx, { request, ownerHash: await hash(key) })).slug
})

export const askChange = mutation({
  args: { slug: v.string(), key: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key, text }) => {
    await change(ctx, await ownedApp(ctx, slug, key), text)
    return null
  }
})

export const mine = query({
  args: { key: v.string() },
  returns: v.array(v.object({ slug: v.string(), title: v.string(), status: v.string(), expiresAt: v.number() })),
  handler: async (ctx, { key }) => {
    const ownerHash = await hash(key)
    const apps = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", ownerHash)).order("desc").take(20)
    return apps.filter((app) => app.expiresAt > Date.now())
      .map(({ slug, title, status, expiresAt }) => ({ slug, title, status, expiresAt }))
  }
})

export const extend = mutation({
  args: { slug: v.string(), key: v.string(), days: v.union(v.literal(1), v.literal(7)) },
  returns: v.number(),
  handler: async (ctx, { slug, key, days }) => {
    const app = await ownedApp(ctx, slug, key)
    if (!(await limits.limit(ctx, "manage", { key: app._id })).ok) throw sorry("Slow down a little.")
    const expiresAt = Math.min(app.expiresAt + days * DAY, Date.now() + MAX_LIFE)
    // At the two-week limit already: nothing to move.
    if (expiresAt - app.expiresAt < 60_000) return app.expiresAt
    await expireAt(ctx, app, expiresAt)
    return expiresAt
  }
})

export const remove = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    await expireAt(ctx, await ownedApp(ctx, slug, key), 0)
    return null
  }
})

/** Deletes an expired app and everything people put in it, a batch at a time. */
export const expire = internalMutation({
  args: { appId: v.id("apps") },
  returns: v.null(),
  handler: async (ctx, { appId }) => {
    const app = await ctx.db.get(appId)
    if (app === null || app.expiresAt > Date.now()) return null
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", appId)).take(200)
    const members = await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", appId)).take(200)
    const changes = await ctx.db.query("changes").withIndex("by_app", (q) => q.eq("appId", appId)).take(100)
    const versions = await ctx.db.query("versions").withIndex("by_app", (q) => q.eq("appId", appId)).take(5)
    for (const version of versions) if (version.screenshot !== null) await ctx.storage.delete(version.screenshot)
    for (const { _id } of [...rows, ...members, ...changes, ...versions]) await ctx.db.delete(_id)
    if (rows.length === 200 || members.length === 200 || changes.length === 100 || versions.length === 5) {
      await ctx.scheduler.runAfter(0, internal.apps.expire, { appId })
      return null
    }
    const counts = await ctx.db.query("counts").withIndex("by_app", (q) => q.eq("appId", appId)).unique()
    if (counts !== null) await ctx.db.delete(counts._id)
    await ctx.db.delete(appId)
    return null
  }
})

// What the build and the texting side use.

export const makeFromText = internalMutation({
  args: { request: v.string(), spaceId: v.string() },
  returns: v.id("apps"),
  handler: async (ctx, { request, spaceId }): Promise<Id<"apps">> =>
    (await create(ctx, { request, spaceId, ownerHash: `space:${spaceId}` })).appId
})

export const changeFromText = internalMutation({
  args: { appId: v.id("apps"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { appId, text }) => {
    const app = await ctx.db.get(appId)
    if (app === null || app.expiresAt <= Date.now()) throw sorry("That one is already gone.")
    await change(ctx, app, text)
    return null
  }
})

/** Counts one text against the limits, before the model reads it. */
export const mayText = internalMutation({
  args: { spaceId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { spaceId }) =>
    (await limits.limit(ctx, "textPerSpace", { key: spaceId })).ok && (await limits.limit(ctx, "textEveryone")).ok
})

export const latestInSpace = internalQuery({
  args: { spaceId: v.string() },
  returns: v.union(v.null(), v.object({ appId: v.id("apps"), title: v.string(), request: v.string(), slug: v.string(), busy: v.boolean() })),
  handler: async (ctx, { spaceId }) => {
    const app = await ctx.db.query("apps").withIndex("by_space", (q) => q.eq("spaceId", spaceId)).order("desc").first()
    if (app === null || app.expiresAt <= Date.now()) return null
    return { appId: app._id, title: app.title, request: app.request, slug: app.slug, busy: app.step !== null }
  }
})

/** The most that goes to the tester with a change: enough to see the new version with real entries in it. */
const SAMPLE_ROWS = 60
const SAMPLE_BYTES = 200_000

export const forBuild = internalQuery({
  args: { appId: v.id("apps"), changeId: changeOrNone },
  returns: v.any(),
  handler: async (ctx, { appId, changeId }) => {
    const app = await ctx.db.get(appId)
    if (app === null) return null
    const current = app.current === null ? null : await ctx.db.get(app.current)
    const change = changeId === null ? null : await ctx.db.get(changeId)
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", appId)).take(SAMPLE_ROWS)
    let bytes = 0
    const sample = rows.filter((row) => (bytes += jsonBytes(row.data) ?? SAMPLE_BYTES) <= SAMPLE_BYTES)
    return {
      app,
      source: current?.source ?? null,
      change: change?.text ?? null,
      rows: sample.map((row) => ({ id: row.rid, table: row.table, data: row.data, by: row.by, byName: row.byName, at: row.at }))
    }
  }
})

/** False once the app is gone, has expired, or has moved on from this build. */
const isCurrent = (app: Doc<"apps"> | null, build: number): app is Doc<"apps"> =>
  app !== null && app.build === build && app.step !== null && app.expiresAt > Date.now()

/** Says whether anyone still waits for this build. */
export const setStep = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), step: buildStep, title: v.union(v.string(), v.null()) },
  returns: v.boolean(),
  handler: async (ctx, { appId, build, step, title }) => {
    const app = await ctx.db.get(appId)
    if (!isCurrent(app, build)) return false
    // A working app keeps its name until the change works.
    await ctx.db.patch(appId, { step, ...(title === null || app.current !== null ? {} : { title }) })
    return true
  }
})

export const publish = internalMutation({
  args: {
    appId: v.id("apps"),
    changeId: changeOrNone,
    build: v.number(),
    title: v.union(v.string(), v.null()),
    source: v.string(),
    js: v.string(),
    css: v.string(),
    screenshot: v.union(v.id("_storage"), v.null())
  },
  returns: v.null(),
  handler: async (ctx, { appId, changeId, build, title, ...built }) => {
    const app = await ctx.db.get(appId)
    if (!isCurrent(app, build)) {
      if (built.screenshot !== null) await ctx.storage.delete(built.screenshot)
      return null
    }
    const number = app.version + 1
    const current = await ctx.db.insert("versions", { appId, number, ...built })
    await ctx.db.patch(appId, { current, version: number, status: "ready", step: null, ...(title === null ? {} : { title }) })
    if (changeId !== null && await ctx.db.get(changeId) !== null) await ctx.db.patch(changeId, { status: "done" })
    if (app.spaceId !== undefined) await ctx.scheduler.runAfter(0, internal.texting.announce, { appId, first: number === 1 })
    return null
  }
})

export const giveUp = internalMutation({
  args: { appId: v.id("apps"), changeId: changeOrNone, build: v.number() },
  returns: v.null(),
  handler: async (ctx, { appId, changeId, build }) => {
    const app = await ctx.db.get(appId)
    if (!isCurrent(app, build)) return null
    await ctx.db.patch(appId, { step: null, status: app.current === null ? "failed" : "ready" })
    if (changeId !== null && await ctx.db.get(changeId) !== null) await ctx.db.patch(changeId, { status: "failed" })
    if (app.spaceId !== undefined) await ctx.scheduler.runAfter(0, internal.texting.apologize, { spaceId: app.spaceId })
    return null
  }
})

export const publicApp = internalQuery({
  args: { appId: v.id("apps") },
  returns: v.union(v.null(), v.object({ slug: v.string(), title: v.string(), spaceId: v.union(v.string(), v.null()) })),
  handler: async (ctx, { appId }) => {
    const app = await ctx.db.get(appId)
    return app === null || app.expiresAt <= Date.now() ? null : { slug: app.slug, title: app.title, spaceId: app.spaceId ?? null }
  }
})
