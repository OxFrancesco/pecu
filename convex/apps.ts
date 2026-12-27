import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { FREE, planOf } from "../shared/plan"
import { jsonBytes } from "../shared/plain"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { begin, bringAlong, keyOf, makerOf, refusal } from "./credits"
import { DAY, HOUR, isOwner, isPaused, LIFE, liveApp, NEVER, newSlug, ownedApp, sorry, TRASH, userHash, type Who, whoIs } from "./lib"
import { limits } from "./limits"
import { buildStep } from "./schema"

/** How long a build may take before the app stops waiting for it. Convex ends an action after ten minutes. */
const BUILD_LIMIT = 11 * 60 * 1000
/**
 * The same for one that the worker in loop/ makes. It stops 8 minutes after it began, up to 2 can go by before it has the job, and
 * the other 5 are for a restart in between and for handing over what it made.
 */
const LOOP_LIMIT = 15 * 60 * 1000
/** Convex starts an action once and never again, so one that is stopped before the worker has the job would lose it. */
const SEND_AGAIN = 3 * 60 * 1000

/** Deleted by its maker, who can still put it back. */
const inTrash = (app: Doc<"apps">): app is Doc<"apps"> & { trashed: NonNullable<Doc<"apps">["trashed"]> } => app.trashed !== undefined && app.trashed.at + TRASH > Date.now()

const changeOrNone = v.union(v.id("changes"), v.null())

const cleanRequest = (text: string): string => {
  const request = text.trim()
  if (request.length < 3) throw sorry("Say a bit more about what you need.")
  if (request.length > 4000) throw sorry("That's too long. Keep it under 4,000 characters.")
  return request
}

const isPaying = async (ctx: MutationCtx, user: Id<"users"> | null | undefined): Promise<boolean> =>
  user != null && (await ctx.db.get(user))?.paying === true

/** How many apps someone keeps before the next one costs something. */
const includedFor = async (ctx: QueryCtx | MutationCtx, user: Id<"users">): Promise<number> => {
  const known = await ctx.db.get(user)
  return known?.paying === true ? planOf(known.plan).included : FREE
}

const spend = async (ctx: MutationCtx, who: string, user: Id<"users"> | null | undefined) => {
  const refused = await refusal(ctx, { user: user ?? null, ownerHash: who })
  if (refused !== null) throw sorry(refused)
  const mine = await limits.limit(ctx, "buildPerPerson", { key: who })
  if (!mine.ok) throw sorry(`You've made a lot in the last hour. Try again in ${Math.ceil(mine.retryAfter / 60000)} minutes.`)
  // The daily cap is there for people who don't pay. Nobody else can use up what a paying one needs.
  if (await isPaying(ctx, user)) return
  const all = await limits.limit(ctx, "buildEveryone")
  if (!all.ok) throw sorry("Pecu has made all it can today. Come back tomorrow.")
}

const draftOf = (ctx: MutationCtx, appId: Id<"apps">) => ctx.db.query("drafts").withIndex("by_app", (q) => q.eq("appId", appId)).unique()

const startBuild = async (ctx: MutationCtx, appId: Id<"apps">, changeId: Id<"changes"> | null) => {
  const app = (await ctx.db.get(appId))!
  const build = (app.build ?? 0) + 1
  await ctx.db.patch(appId, { build, step: "writing" })
  const draft = await draftOf(ctx, appId)
  if (draft !== null) await ctx.db.patch(draft._id, { written: 0 })
  // Decided once, here. A build finishes the way it started, also when these are set or removed in the meantime.
  const { PECU_LOOP_SECRET: secret, PECU_LOOP_URL: loop } = process.env
  const until = Date.now() + (loop && secret ? LOOP_LIMIT : BUILD_LIMIT)
  if (loop && secret) {
    const job = await ctx.db.insert("jobs", { appId, changeId, build, who: keyOf(makerOf(app)) })
    await ctx.scheduler.runAfter(0, internal.loop.send, { appId, changeId, build, until, loop })
    await ctx.scheduler.runAfter(SEND_AGAIN, internal.loop.send, { appId, changeId, build, until, loop, again: true })
    await ctx.scheduler.runAt(until + DAY, internal.loop.forget, { job })
  } else await ctx.scheduler.runAfter(0, internal.build.run, { appId, changeId, build })
  await ctx.scheduler.runAt(until, internal.apps.giveUp, { appId, changeId, build })
  await begin(ctx, app, build, until)
}

/** Moves the moment an app disappears. Each app has one such job, never a pile of them, and one that stays has none. */
export const expireAt = async (ctx: MutationCtx, app: Pick<Doc<"apps">, "_id" | "expireJob">, expiresAt: number) => {
  if (app.expireJob !== undefined) await ctx.scheduler.cancel(app.expireJob)
  const expireJob = expiresAt === NEVER ? undefined : await ctx.scheduler.runAt(Math.max(expiresAt, Date.now()), internal.apps.expire, { appId: app._id })
  await ctx.db.patch(app._id, { expiresAt, expireJob, kept: expiresAt === NEVER })
}

export const keptBy = async (ctx: QueryCtx | MutationCtx, user: Id<"users">): Promise<number> =>
  (await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user).eq("kept", true)).take(500)).length

/** Whether one more app of this maker stays without costing anything. Someone who isn't signed in is known by their device or chat. */
export const hasRoom = async (ctx: QueryCtx | MutationCtx, maker: { readonly user: Id<"users"> | null; readonly ownerHash: string }): Promise<boolean> => {
  if (maker.user !== null) return await keptBy(ctx, maker.user) < await includedFor(ctx, maker.user)
  const apps = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", maker.ownerHash)).take(300)
  return apps.filter((app) => app.kept === true && app.ownerId === undefined).length < FREE
}

/** An app made without an account goes to the one its maker signed in to. It keeps its place there only while there is one. */
export const adopt = async (ctx: MutationCtx, app: Doc<"apps">, user: Id<"users">) => {
  await ctx.db.patch(app._id, { ownerId: user })
  if (app.kept === true && await keptBy(ctx, user) > await includedFor(ctx, user)) await expireAt(ctx, app, Date.now() + LIFE)
}

/**
 * Everything made on a device before its maker signed in goes to their account together, the oldest first: those are the ones
 * that keep their place. Taken one by one, the account would have room for others in between.
 */
export const claimDevice = async (ctx: MutationCtx, who: { readonly device: string; readonly user: Id<"users"> }) => {
  const apps = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", who.device)).take(300)
  for (const app of apps) if (app.ownerId === undefined && (app.expiresAt > Date.now() || inTrash(app))) await adopt(ctx, app, who.user)
  await bringAlong(ctx, who)
}

const create = async (ctx: MutationCtx, options: { request: string; ownerHash: string; user?: Id<"users"> | null; spaceId?: string }) => {
  if (isPaused()) throw sorry(options.spaceId === undefined ? COPY.site.paused : COPY.text.paused)
  const request = cleanRequest(options.request)
  await spend(ctx, options.ownerHash, options.user)
  const slug = newSlug()
  const user = options.user ?? null
  // The first apps stay by themselves. One that would cost something stays only when its maker says so.
  const stays = await hasRoom(ctx, { user, ownerHash: options.ownerHash })
  const expiresAt = stays ? NEVER : Date.now() + LIFE
  const appId = await ctx.db.insert("apps", {
    slug,
    title: "",
    request,
    ownerHash: options.ownerHash,
    ...(user === null ? {} : { ownerId: user }),
    status: "building",
    step: "writing",
    current: null,
    version: 0,
    expiresAt,
    guarded: true,
    ...(options.spaceId === undefined ? {} : { spaceId: options.spaceId })
  })
  await ctx.db.insert("counts", { appId, rows: 0, members: 0 })
  await ctx.db.insert("drafts", { appId, written: 0 })
  await startBuild(ctx, appId, null)
  await expireAt(ctx, { _id: appId }, expiresAt)
  return { appId, slug }
}

const change = async (ctx: MutationCtx, app: Doc<"apps">, text: string, byText = false) => {
  if (isPaused()) throw sorry(byText ? COPY.text.paused : COPY.site.pausedChange)
  const request = cleanRequest(text)
  if (app.step !== null) throw sorry("Wait for the last change to finish.")
  await spend(ctx, app.ownerHash, app.ownerId)
  // An app that never worked starts again from the new words.
  if (app.current === null) {
    await ctx.db.patch(app._id, { request: `${app.request}\n\n${request}`.slice(0, 8000), status: "building" })
    await startBuild(ctx, app._id, null)
    return
  }
  const changeId = await ctx.db.insert("changes", { appId: app._id, text: request, status: "working" })
  await startBuild(ctx, app._id, changeId)
}

export const paused = query({ args: {}, returns: v.boolean(), handler: async () => isPaused() })

export const make = mutation({
  args: { request: v.string(), key: v.string() },
  returns: v.string(),
  handler: async (ctx, { request, key }) => {
    const who = await whoIs(ctx, key)
    if (who.user !== null) await claimDevice(ctx, { device: who.device, user: who.user })
    return (await create(ctx, { request, ownerHash: who.device, user: who.user })).slug
  }
})

export const askChange = mutation({
  args: { slug: v.string(), key: v.string(), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key, text }) => {
    const app = await ownedApp(ctx, slug, key)
    const who = await whoIs(ctx, key)
    // It is their account that has it changed, so the app joins it first.
    if (who.user !== null && app.ownerId === undefined) await claimDevice(ctx, { device: who.device, user: who.user })
    await change(ctx, (await ctx.db.get(app._id))!, text)
    return null
  }
})

/** Everything someone made, the newest first, with what they deleted in the last two days. */
const allOf = async (ctx: QueryCtx, who: Who): Promise<ReadonlyArray<Doc<"apps">>> => {
  const byDevice = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", who.device)).order("desc").take(60)
  const byUser = who.user === null ? [] : await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", who.user!)).order("desc").take(100)
  const all = new Map([...byDevice.filter((app) => app.ownerId === undefined), ...byUser].map((app) => [app._id, app]))
  return [...all.values()].sort((a, b) => b._creationTime - a._creationTime)
}
const appsOf = async (ctx: QueryCtx, who: Who) => (await allOf(ctx, who)).filter((app) => app.expiresAt > Date.now())
const orderOf = (ctx: QueryCtx, owner: string) => ctx.db.query("orders").withIndex("by_owner", (q) => q.eq("owner", owner)).unique()

export const mine = query({
  args: { key: v.string() },
  returns: v.array(v.object({
    slug: v.string(), title: v.string(), status: v.string(), expiresAt: v.number(), art: v.union(v.string(), v.null()),
    /** It works, and a change to it is being made. */
    changing: v.boolean(),
    guarded: v.boolean(),
    kept: v.boolean()
  })),
  handler: async (ctx, { key }) => {
    const who = await whoIs(ctx, key)
    // Someone who just signed in still has the order they made before.
    const order = (who.user === null ? null : await orderOf(ctx, userHash(who.user))) ?? await orderOf(ctx, who.device)
    const place = new Map(order?.slugs.map((slug, at) => [slug, at]))
    // Newer ones come first, and the oldest of someone with many stay last.
    const placeOf = (app: Doc<"apps">) => place.get(app.slug) ?? (app._creationTime > (order?.at ?? 0) ? -1 : place.size)
    return [...await appsOf(ctx, who)].sort((a, b) => placeOf(a) - placeOf(b)).slice(0, 40)
      .map(({ slug, title, status, expiresAt, art, step, current, guarded }) => ({
        slug, title, status, expiresAt, art: art ?? null, changing: step !== null && current !== null, guarded: guarded === true, kept: expiresAt === NEVER
      }))
  }
})

/** Puts someone's apps in the order they dragged them into. */
export const arrange = mutation({
  args: { key: v.string(), slugs: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { key, slugs }) => {
    if (slugs.length > 40) throw sorry("That didn't work. Reload the page and try again.")
    const who = await whoIs(ctx, key)
    const own = new Set((await appsOf(ctx, who)).map((app) => app.slug))
    const order = [...new Set(slugs)].filter((slug) => own.has(slug))
    // Anyone can make up a device key, so one with no apps gets nothing written, not even a count of its tries.
    if (order.length === 0) throw sorry("Only the person who made this can do that.")
    const owner = who.user === null ? who.device : userHash(who.user)
    if (!(await limits.limit(ctx, "arrange", { key: owner })).ok) throw sorry("Slow down a little.")
    const before = await orderOf(ctx, owner)
    if (before === null) await ctx.db.insert("orders", { owner, slugs: order, at: Date.now() })
    else await ctx.db.patch(before._id, { slugs: order, at: Date.now() })
    return null
  }
})

/** Whether people sign in before they join. */
export const guard = mutation({
  args: { slug: v.string(), key: v.string(), guarded: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { slug, key, guarded }) => {
    const app = await ownedApp(ctx, slug, key)
    if (!(await limits.limit(ctx, "manage", { key: app._id })).ok) throw sorry("Slow down a little.")
    await ctx.db.patch(app._id, { guarded })
    return null
  }
})

export const remove = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    const app = await ownedApp(ctx, slug, key)
    const at = Date.now()
    if (app.expireJob !== undefined) await ctx.scheduler.cancel(app.expireJob)
    const expireJob = await ctx.scheduler.runAt(at + TRASH, internal.apps.expire, { appId: app._id })
    await ctx.db.patch(app._id, { expiresAt: at, expireJob, kept: false, trashed: { at, kept: app.kept === true, left: app.expiresAt === NEVER ? LIFE : app.expiresAt - at } })
    if (app.kept === true && app.ownerId !== undefined) await ctx.scheduler.runAfter(0, internal.billing.settle, { user: app.ownerId })
    return null
  }
})

/** What someone deleted and can still put back, the last one first. */
export const deleted = query({
  args: { key: v.string() },
  returns: v.array(v.object({ slug: v.string(), title: v.string(), art: v.union(v.string(), v.null()), until: v.number() })),
  handler: async (ctx, { key }) =>
    (await allOf(ctx, await whoIs(ctx, key))).filter(inTrash).sort((a, b) => b.trashed.at - a.trashed.at).slice(0, 40)
      .map(({ slug, title, art, trashed }) => ({ slug, title, art: art ?? null, until: trashed.at + TRASH }))
})

/** Takes a deleted app out of the bin, with everything people put in it. */
export const putBack = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    // Put back from another tab: it is there, which is what they want.
    if (app !== null && app.trashed === undefined && app.expiresAt > Date.now()) return null
    if (app === null || !inTrash(app)) throw sorry(COPY.site.tooLate)
    const who = await whoIs(ctx, key)
    if (!isOwner(app, who)) throw sorry("Only the person who made this can do that.")
    if (!(await limits.limit(ctx, "manage", { key: app._id })).ok) throw sorry("Slow down a little.")
    const { kept, left } = app.trashed
    // Everything made on this device before its maker signed in counts among the account's apps, before there is a place for this one.
    if (who.user !== null) await claimDevice(ctx, { device: who.device, user: who.user })
    // One that was being made starts again, if its maker may have one more made now.
    const again = !isPaused() && app.step !== null && app.current === null && await refusal(ctx, makerOf((await ctx.db.get(app._id))!)) === null && (await limits.limit(ctx, "buildPerPerson", { key: app.ownerHash })).ok &&
      (await isPaying(ctx, who.user) || (await limits.limit(ctx, "buildEveryone")).ok)
    // It has as long as it had. One without an end date gets its place back while there is one that costs nothing. What never worked
    // doesn't take one.
    const stays = kept && (app.current !== null || again) && await hasRoom(ctx, { user: who.user, ownerHash: app.ownerHash })
    await ctx.db.patch(app._id, { trashed: undefined })
    await expireAt(ctx, app, stays ? NEVER : Date.now() + Math.max(HOUR, left))
    if (app.step === null) return null
    // A change that was being made has to be asked for again.
    const asked = await ctx.db.query("changes").withIndex("by_app", (q) => q.eq("appId", app._id)).order("desc").first()
    if (asked?.status === "working") await ctx.db.patch(asked._id, { status: "failed" })
    if (again) await startBuild(ctx, app._id, null)
    // The next build has another number, so one that still runs can't touch it.
    else await ctx.db.patch(app._id, { build: (app.build ?? 0) + 1, step: null, status: app.current === null ? "failed" : "ready" })
    return null
  }
})

/** Deletes an expired app and everything people put in it, a batch at a time. */
export const expire = internalMutation({
  args: { appId: v.id("apps") },
  returns: v.null(),
  handler: async (ctx, { appId }) => {
    const app = await ctx.db.get(appId)
    if (app === null || app.expiresAt > Date.now() || inTrash(app)) return null
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", appId)).take(200)
    const members = await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", appId)).take(200)
    const changes = await ctx.db.query("changes").withIndex("by_app", (q) => q.eq("appId", appId)).take(100)
    const versions = await ctx.db.query("versions").withIndex("by_app", (q) => q.eq("appId", appId)).take(5)
    const photos = await ctx.db.query("photos").withIndex("by_app", (q) => q.eq("appId", appId)).take(50)
    const reminders = await ctx.db.query("reminders").withIndex("by_app", (q) => q.eq("appId", appId)).take(100)
    const sheets = await ctx.db.query("sheets").withIndex("by_app", (q) => q.eq("appId", appId)).take(10)
    for (const version of versions) if (version.screenshot !== null) await ctx.storage.delete(version.screenshot)
    for (const photo of photos) await ctx.storage.delete(photo.file)
    for (const { job } of reminders) if (job !== undefined) await ctx.scheduler.cancel(job)
    for (const { _id } of [...rows, ...members, ...changes, ...versions, ...photos, ...reminders, ...sheets]) await ctx.db.delete(_id)
    if (photos.length === 50 || reminders.length === 100 || rows.length === 200 || members.length === 200 || changes.length === 100 || versions.length === 5) {
      await ctx.scheduler.runAfter(0, internal.apps.expire, { appId })
      return null
    }
    const counts = await ctx.db.query("counts").withIndex("by_app", (q) => q.eq("appId", appId)).unique()
    if (counts !== null) await ctx.db.delete(counts._id)
    const draft = await draftOf(ctx, appId)
    if (draft !== null) await ctx.db.delete(draft._id)
    if (app.preview !== undefined) await ctx.storage.delete(app.preview)
    await ctx.db.delete(appId)
    return null
  }
})

// Keeping an app with no end date. Stripe is told by convex/billing.ts.

export const mayKeep = internalMutation({
  args: { slug: v.string(), key: v.string(), extra: v.boolean() },
  returns: v.union(
    v.object({ kind: v.literal("signIn") }),
    v.object({ kind: v.literal("plan") }),
    v.object({ kind: v.literal("extra") }),
    v.object({ kind: v.literal("free") }),
    v.object({ kind: v.literal("already"), user: v.id("users") }),
    v.object({ kind: v.literal("kept"), appId: v.id("apps"), user: v.id("users"), was: v.number(), keptAt: v.number() })
  ),
  handler: async (ctx, { slug, key, extra }) => {
    const found = await ownedApp(ctx, slug, key)
    const { device, user } = await whoIs(ctx, key)
    if (user === null) {
      if (found.kept === true) return { kind: "free" as const }
      if (!(await hasRoom(ctx, { user, ownerHash: found.ownerHash }))) return { kind: "signIn" as const }
      await expireAt(ctx, found, NEVER)
      return { kind: "free" as const }
    }
    if (found.ownerId === undefined) await claimDevice(ctx, { device, user })
    const app = (await ctx.db.get(found._id))!
    if (app.ownerId !== undefined && app.ownerId !== user) throw sorry("Sign in with the account that made this one.")
    if (app.kept === true) return { kind: "already" as const, user }
    if (!(await isPaying(ctx, user))) {
      if (!(await hasRoom(ctx, { user, ownerHash: app.ownerHash }))) return { kind: "plan" as const }
      await expireAt(ctx, app, NEVER)
      return { kind: "free" as const }
    }
    // Nothing that costs more happens before its maker has seen the price and said yes.
    if (await keptBy(ctx, user) >= await includedFor(ctx, user)) {
      if (!extra) return { kind: "extra" as const }
      if (isPaused()) throw sorry(COPY.plan.paused)
      if ((await ctx.db.get(user))?.late === true) throw sorry(COPY.plan.lateBlocked)
    }
    const keptAt = Math.max(Date.now(), (app.keptAt ?? 0) + 1)
    await ctx.db.patch(app._id, { ownerId: user, keptAt })
    await expireAt(ctx, app, NEVER)
    return { kind: "kept" as const, appId: app._id, user, was: app.expiresAt, keptAt }
  }
})

/** Whether whoever asks could keep one more app without paying for it. */
export const freePlace = query({
  args: { key: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { key }) => {
    const who = await whoIs(ctx, key)
    return hasRoom(ctx, { user: who.user, ownerHash: who.device })
  }
})

export const isKept = internalQuery({
  args: { slug: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { slug }) => (await liveApp(ctx, slug))?.kept === true
})

/** Someone signed in who made this app on this device takes it into their account, to pay for it. Anyone else changes nothing. */
export const claimOne = internalMutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.union(v.literal("theirs"), v.literal("gone"), v.literal("another's")),
  handler: async (ctx, { slug, key }) => {
    const app = await liveApp(ctx, slug)
    if (app === null) return "gone" as const
    const who = await whoIs(ctx, key)
    if (who.user === null || !isOwner(app, who)) return "another's" as const
    if (app.ownerId === undefined) await claimDevice(ctx, { device: who.device, user: who.user })
    // It may not run out while Stripe's page is open.
    if (app.expiresAt < Date.now() + HOUR) await expireAt(ctx, (await ctx.db.get(app._id))!, Date.now() + HOUR)
    return "theirs" as const
  }
})

/** The extra couldn't be added to the plan, so the app goes back to the end date it had. */
export const unkeep = internalMutation({
  args: { appId: v.id("apps"), was: v.number(), keptAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { appId, was, keptAt }) => {
    const app = await ctx.db.get(appId)
    // Deleted, let go or kept again in the meantime: that stands.
    if (app !== null && app.kept === true && app.keptAt === keptAt) await expireAt(ctx, app, was)
    return null
  }
})

/** Its maker no longer wants it kept: it stays one more week. */
export const letGo = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    const app = await ownedApp(ctx, slug, key)
    if (app.kept !== true) return null
    await expireAt(ctx, app, Date.now() + LIFE)
    if (app.ownerId !== undefined) await ctx.scheduler.runAfter(0, internal.billing.settle, { user: app.ownerId })
    return null
  }
})

/** Once, for the apps from before 25 December 2026, when the first three weren't free yet: each maker's oldest ones stay. */
export const giveFree = internalMutation({
  args: {},
  returns: v.object({ looked: v.number(), kept: v.number() }),
  handler: async (ctx) => {
    const apps = await ctx.db.query("apps").order("asc").take(2000)
    let kept = 0
    for (const app of apps) {
      if (app.kept === true || app.current === null || app.expiresAt <= Date.now()) continue
      if (!(await hasRoom(ctx, { user: app.ownerId ?? null, ownerHash: app.ownerHash }))) continue
      await expireAt(ctx, app, NEVER)
      kept++
    }
    return { looked: apps.length, kept }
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
    await change(ctx, app, text, true)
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
    const app = (await ctx.db.query("apps").withIndex("by_space", (q) => q.eq("spaceId", spaceId)).order("desc").take(20)).find((one) => one.expiresAt > Date.now())
    if (app === undefined) return null
    return { appId: app._id, title: app.title, request: app.request, slug: app.slug, busy: app.step !== null }
  }
})

/** The most that goes to the tester with a change: enough to see the new version with real entries in it. */
const SAMPLE_ROWS = 60
const SAMPLE_BYTES = 200_000

export const forBuild = internalQuery({
  args: { appId: v.id("apps"), changeId: changeOrNone, build: v.number() },
  returns: v.any(),
  handler: async (ctx, { appId, changeId, build }) => {
    const app = await ctx.db.get(appId)
    // Deleted before the work began: nothing is written for it.
    if (!isCurrent(app, build)) return null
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
export const isCurrent = (app: Doc<"apps"> | null, build: number): app is Doc<"apps"> =>
  app !== null && app.build === build && app.step !== null && app.expiresAt > Date.now()

// What a build does to its app, for the one in convex/build.ts and the one in loop/. The first three say whether anyone still waits
// for it.

interface Build {
  readonly appId: Id<"apps">
  readonly build: number
}

export const stepTo = async (ctx: MutationCtx, { appId, build }: Build, step: NonNullable<Doc<"apps">["step"]>, title: string | null): Promise<boolean> => {
  const app = await ctx.db.get(appId)
  if (!isCurrent(app, build)) return false
  // A working app keeps its name until the change works, and a new one keeps the name it got first.
  await ctx.db.patch(appId, { step, ...(title === null || app.current !== null || app.title !== "" ? {} : { title }) })
  return true
}

/** A new app gets its name and its picture within a second or two, long before it works. */
export const nameAs = async (ctx: MutationCtx, { appId, build }: Build, named: { readonly title: string; readonly art: string }): Promise<boolean> => {
  const app = await ctx.db.get(appId)
  if (!isCurrent(app, build)) return false
  // Told twice, its card is drawn once.
  if (app.title === named.title && app.art === named.art) return true
  await ctx.db.patch(appId, named)
  await ctx.scheduler.runAfter(0, internal.preview.draw, { appId })
  return true
}

export const writtenTo = async (ctx: MutationCtx, { appId, build }: Build, written: number): Promise<boolean> => {
  const [app, draft] = [await ctx.db.get(appId), await draftOf(ctx, appId)]
  if (!isCurrent(app, build)) return false
  if (draft !== null && written > draft.written) await ctx.db.patch(draft._id, { written })
  return true
}

/** A version that works. `screenshot` is deleted when nobody waits for it any more. */
export const publishIt = async (
  ctx: MutationCtx,
  { appId, changeId, build, title, ...built }: Build & { readonly changeId: Id<"changes"> | null; readonly title: string | null } & Pick<Doc<"versions">, "source" | "js" | "css" | "screenshot">
): Promise<void> => {
  const app = await ctx.db.get(appId)
  if (!isCurrent(app, build)) {
    if (built.screenshot !== null) await ctx.storage.delete(built.screenshot)
    return
  }
  const number = app.version + 1
  const current = await ctx.db.insert("versions", { appId, number, ...built })
  // Only a change may rename an app that has a name.
  const renamed = title !== null && title !== app.title && (changeId !== null || app.title === "")
  await ctx.db.patch(appId, {
    current, version: number, status: "ready", step: null, art: app.art ?? "package", ...(renamed ? { title } : app.title === "" ? { title: "New app" } : {})
  })
  // It failed before and gave its place back.
  if (number === 1 && app.kept !== true && await hasRoom(ctx, { user: app.ownerId ?? null, ownerHash: app.ownerHash })) await expireAt(ctx, app, NEVER)
  if (renamed || app.preview === undefined) await ctx.scheduler.runAfter(0, internal.preview.draw, { appId })
  if (changeId !== null && await ctx.db.get(changeId) !== null) await ctx.db.patch(changeId, { status: "done" })
  if (app.spaceId !== undefined) await ctx.scheduler.runAfter(0, internal.texting.announce, { appId, first: number === 1 })
}

/** False when nobody waited for it any more. */
export const giveUpOn = async (ctx: MutationCtx, { appId, changeId, build }: Build & { readonly changeId: Id<"changes"> | null }): Promise<boolean> => {
  const app = await ctx.db.get(appId)
  if (!isCurrent(app, build)) return false
  await ctx.db.patch(appId, { step: null, status: app.current === null ? "failed" : "ready" })
  // What never worked doesn't take a place.
  if (app.current === null && app.kept === true) {
    await expireAt(ctx, app, Date.now() + LIFE)
    if (app.ownerId !== undefined) await ctx.scheduler.runAfter(0, internal.billing.settle, { user: app.ownerId })
  }
  if (changeId !== null && await ctx.db.get(changeId) !== null) await ctx.db.patch(changeId, { status: "failed" })
  if (app.spaceId !== undefined) await ctx.scheduler.runAfter(0, internal.texting.apologize, { spaceId: app.spaceId })
  return true
}

export const setStep = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), step: buildStep, title: v.union(v.string(), v.null()) },
  returns: v.boolean(),
  handler: (ctx, { step, title, ...which }) => stepTo(ctx, which, step, title)
})

export const setName = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), title: v.string(), art: v.string() },
  returns: v.boolean(),
  handler: (ctx, { title, art, ...which }) => nameAs(ctx, which, { title, art })
})

export const setWritten = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), written: v.number() },
  returns: v.boolean(),
  handler: (ctx, { written, ...which }) => writtenTo(ctx, which, written)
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
  handler: async (ctx, made) => {
    await publishIt(ctx, made)
    return null
  }
})

export const giveUp = internalMutation({
  args: { appId: v.id("apps"), changeId: changeOrNone, build: v.number() },
  returns: v.null(),
  handler: async (ctx, which) => {
    await giveUpOn(ctx, which)
    return null
  }
})

export const publicApp = internalQuery({
  args: { appId: v.id("apps") },
  returns: v.union(v.null(), v.object({
    slug: v.string(), title: v.string(), art: v.union(v.string(), v.null()), spaceId: v.union(v.string(), v.null())
  })),
  handler: async (ctx, { appId }) => {
    const app = await ctx.db.get(appId)
    return app === null || app.expiresAt <= Date.now() ? null : { slug: app.slug, title: app.title, art: app.art ?? null, spaceId: app.spaceId ?? null }
  }
})

export const setPreview = internalMutation({
  args: { appId: v.id("apps"), preview: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { appId, preview }) => {
    const app = await ctx.db.get(appId)
    if (app === null) {
      await ctx.storage.delete(preview)
      return null
    }
    if (app.preview !== undefined) await ctx.storage.delete(app.preview)
    await ctx.db.patch(appId, { preview })
    return null
  }
})

/** What a chat shows for a link. Nothing here is more than the page itself shows to anyone with the link. */
export const forLink = internalQuery({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.object({ title: v.string(), preview: v.union(v.id("_storage"), v.null()) })),
  handler: async (ctx, { slug }) => {
    const app = await liveApp(ctx, slug)
    if (app !== null) return { title: app.title, preview: app.preview ?? null }
    // A template's address looks the same.
    const template = await ctx.db.query("templates").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    return template === null || template.hidden === true ? null : { title: template.title, preview: template.preview ?? null }
  }
})
