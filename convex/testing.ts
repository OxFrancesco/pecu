// Only the e2e tests call these, with the deployment's own key. Nothing here is public.
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, internalMutation, internalQuery } from "./_generated/server"
import { hash, LIFE, NEVER, newSlug, TRASH } from "./lib"
import { limits } from "./limits"
import { markOf } from "./loop"

export const plant = internalMutation({
  args: { title: v.string(), js: v.string(), css: v.string(), art: v.optional(v.string()), key: v.optional(v.string()), source: v.optional(v.string()), request: v.optional(v.string()) },
  returns: v.object({ slug: v.string() }),
  handler: async (ctx, { title, js, css, art, key, source, request }) => {
    const slug = newSlug()
    // With a device's key it is that device's app, guarded as every new one is.
    const appId = await ctx.db.insert("apps", {
      slug, title, request: request ?? title, ownerHash: key === undefined ? "e2e" : await hash(key), status: "ready", step: null, current: null, version: 1,
      expiresAt: Date.now() + LIFE, ...(key === undefined ? {} : { guarded: true }), ...(art === undefined ? {} : { art })
    })
    const current = await ctx.db.insert("versions", { appId, number: 1, source: source ?? "", js, css, screenshot: null })
    await ctx.db.patch(appId, { current })
    await ctx.db.insert("counts", { appId, rows: 0, members: 0 })
    return { slug }
  }
})

/** The link in the last sign-in email to an address, as the mail job got it. */
export const lastLink = internalQuery({
  args: { to: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { to }) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").order("desc").take(60)
    const mail = jobs.map((job) => job.args[0] as { to?: string; link?: string } | undefined).find((args) => args?.to === to && args.link !== undefined)
    return mail?.link ?? null
  }
})

export const owner = internalQuery({
  args: { slug: v.string() },
  returns: v.any(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    return app?.ownerId === undefined ? null : { ...await ctx.db.get(app.ownerId), appExpiresAt: app.expiresAt }
  }
})

/** Gives the maker of an app more apps with no end date. */
export const fill = internalMutation({
  args: { slug: v.string(), count: v.number() },
  returns: v.null(),
  handler: async (ctx, { slug, count }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app?.ownerId === undefined) throw new Error("Nobody owns that one")
    for (let at = 0; at < count; at++) {
      await ctx.db.insert("apps", {
        slug: newSlug(), title: `Kept ${at + 1}`, request: "test", ownerHash: "e2e", ownerId: app.ownerId, status: "ready", step: null, current: null,
        version: 0, expiresAt: NEVER, kept: true
      })
    }
    return null
  }
})

/** The maker of an app keeps none of theirs any more. */
export const dropKept = internalMutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const owner = (await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique())?.ownerId
    if (owner === undefined) throw new Error("Nobody owns that one")
    for (const app of await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", owner).eq("kept", true)).take(100)) {
      await ctx.db.patch(app._id, { kept: false, expiresAt: Date.now() + LIFE })
    }
    return null
  }
})

/** Puts out other code as the app's new version. */
export const replace = internalMutation({
  args: { slug: v.string(), js: v.string(), css: v.string(), source: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { slug, js, css, source }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null || app.current === null) return null
    await ctx.db.patch(app.current, { js, css, ...(source === undefined ? {} : { source }) })
    await ctx.db.patch(app._id, { version: app.version + 1 })
    return null
  }
})

/** What happens to the bills on the landing page an hour after their first tap. */
export const dropDemos = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const { _id } of await ctx.db.query("demos").take(100)) await ctx.db.delete(_id)
    return null
  }
})

export const row = internalQuery({
  args: { slug: v.string(), rid: v.string() },
  returns: v.any(),
  handler: async (ctx, { slug, rid }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return null
    const found = await ctx.db.query("rows").withIndex("by_app_rid", (q) => q.eq("appId", app._id).eq("rid", rid)).unique()
    return found?.data ?? null
  }
})

export const members = internalQuery({
  args: { slug: v.string() },
  returns: v.number(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    return app === null ? 0 : (await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", app._id)).take(50)).length
  }
})

/** Puts out the same app again as a new version. */
export const bump = internalMutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app !== null) await ctx.db.patch(app._id, { version: app.version + 1 })
    return null
  }
})

export const idOf = internalQuery({
  args: { slug: v.string() },
  returns: v.union(v.id("apps"), v.null()),
  handler: async (ctx, { slug }) => (await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique())?._id ?? null
})

/** Two days go by for a deleted app. */
export const twoDaysOn = internalMutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app?.trashed === undefined) throw new Error("That one isn't deleted")
    await ctx.db.patch(app._id, { trashed: { ...app.trashed, at: app.trashed.at - TRASH } })
    await ctx.scheduler.runAfter(0, internal.apps.expire, { appId: app._id })
    return null
  }
})

export const expireNow = internalMutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return null
    await ctx.db.patch(app._id, { expiresAt: 0, trashed: undefined })
    await ctx.scheduler.runAfter(0, internal.apps.expire, { appId: app._id })
    return null
  }
})

export const leftovers = internalQuery({
  args: { slugs: v.array(v.string()) },
  returns: v.number(),
  handler: async (ctx, { slugs }) => {
    let left = 0
    for (const slug of slugs) {
      const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
      if (app === null) continue
      left += 1 + (await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", app._id)).take(10)).length
      for (const table of ["photos", "reminders", "sheets"] as const) left += (await ctx.db.query(table).withIndex("by_app", (q) => q.eq("appId", app._id)).take(10)).length
    }
    return left
  }
})

/** A day of tests uses up the day's apps. This starts the day again. */
export const newDay = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await limits.reset(ctx, "buildEveryone")
    return null
  }
})

/** Everything the database has of an app that could be about someone, and where it came from. */
export const insideOf = internalQuery({
  args: { slug: v.string() },
  returns: v.any(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return null
    const all = async (table: "members" | "changes" | "photos" | "versions") => await ctx.db.query(table).withIndex("by_app", (q) => q.eq("appId", app._id)).take(50)
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", app._id)).take(50)
    return { app, rows, members: await all("members"), changes: await all("changes"), photos: await all("photos"), versions: await all("versions") }
  }
})

/** Every template there is, with its code. */
export const templates = internalQuery({
  args: {},
  returns: v.any(),
  handler: async (ctx) => Promise.all((await ctx.db.query("templates").take(100)).map(async (one) => ({ ...one, code: await ctx.db.get(one.code) })))
})

/** The app as it was written, and the picture its tester took. */
export const source = internalQuery({
  args: { slug: v.string() },
  returns: v.union(v.null(), v.object({ title: v.string(), source: v.string(), picture: v.union(v.string(), v.null()) })),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    const version = app?.current == null ? null : await ctx.db.get(app.current)
    if (app === null || version === null) return null
    return { title: app.title, source: version.source, picture: version.screenshot === null ? null : await ctx.storage.getUrl(version.screenshot) }
  }
})

/** What a device used was used a month ago. */
export const lastMonth = internalMutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    const who = await hash(key)
    const found = await ctx.db.query("credits").withIndex("by_who", (q) => q.eq("who", who)).unique()
    if (found !== null) await ctx.db.patch(found._id, { month: "2020-01" })
    return null
  }
})

/** What the last email that proves an inbox carries. */
export const lastProof = internalQuery({
  args: { email: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { email }) => (await ctx.db.query("reminders").order("desc").take(30)).find((one) => one.email === email)?.secret ?? null
})

/** How many photos and reminders there are at all, also of apps that are gone. */
export const kept = internalQuery({
  args: {},
  returns: v.object({ photos: v.number(), reminders: v.number(), connections: v.array(v.object({ account: v.string(), on: v.boolean() })) }),
  handler: async (ctx) => ({
    photos: (await ctx.db.query("photos").take(200)).length, reminders: (await ctx.db.query("reminders").take(200)).length,
    connections: (await ctx.db.query("connections").take(200)).map(({ account, on }) => ({ account, on }))
  })
})

/** Sends a reminder now. */
export const remindNow = internalMutation({
  args: { code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code }) => {
    const reminder = await ctx.db.query("reminders").withIndex("by_code", (q) => q.eq("code", code)).unique()
    if (reminder !== null) await ctx.scheduler.runAfter(0, internal.reminders.send, { id: reminder._id })
    return null
  }
})

export const rowsOf = internalQuery({
  args: { slug: v.string() },
  returns: v.array(v.object({ table: v.string(), data: v.any() })),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    return app === null ? [] : (await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", app._id)).take(200)).map(({ data, table }) => ({ table, data }))
  }
})

/** An hour goes by for the photos in an app. Answers how many are left. */
export const sweepNow = internalMutation({
  args: { slug: v.string() },
  returns: v.number(),
  handler: async (ctx, { slug }): Promise<number> => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return 0
    const photos = () => ctx.db.query("photos").withIndex("by_app", (q) => q.eq("appId", app._id)).take(200)
    for (const { _id } of await photos()) await ctx.runMutation(internal.photos.sweep, { id: _id })
    return (await photos()).length
  }
})

/** The worker's last word came in, and everything stopped right after its picture was stored. */
export const halfway = internalAction({
  args: { appId: v.string(), build: v.number(), picture: v.string() },
  returns: v.null(),
  handler: async (ctx, { appId, build, picture }) => {
    const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0))
    await ctx.runMutation(internal.loop.arriving, { appId, build, picture: await markOf(bytes) })
    await ctx.storage.store(new Blob([bytes], { type: "image/jpeg" }))
    return null
  }
})

/** How many screenshots are stored that no version uses. */
export const loosePictures = internalQuery({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const photos = new Set((await ctx.db.query("photos").take(500)).map(({ file }) => file))
    let loose = 0
    for (const { _id, contentType } of await ctx.db.system.query("_storage").order("desc").take(500)) {
      if (contentType !== "image/jpeg" || photos.has(_id)) continue
      if (await ctx.db.query("versions").withIndex("by_screenshot", (q) => q.eq("screenshot", _id)).first() === null) loose++
    }
    return loose
  }
})

/** The last few jobs of one kind that still wait for their moment, the newest first. */
export const planned = internalQuery({
  args: { name: v.string() },
  returns: v.array(v.object({ at: v.number(), args: v.any() })),
  handler: async (ctx, { name }) =>
    (await ctx.db.system.query("_scheduled_functions").order("desc").take(400)).filter((job) => job.state.kind === "pending" && job.name.endsWith(name)).slice(0, 40)
      .map((job) => ({ at: job.scheduledTime, args: job.args[0] }))
})

/** What came of the last thing a device asked of an app, for scripts/compare.ts. It reads the same whatever made the app. */
export const measured = internalQuery({
  args: { slug: v.string(), key: v.string() },
  returns: v.union(v.null(), v.object({
    /** From asking to the new version, or null while there is none. */
    seconds: v.union(v.number(), v.null()),
    /** In dollars, everything this device has used. */
    cost: v.number(),
    /** The cost of the last build is in. */
    charged: v.boolean(),
    title: v.string(), source: v.string(), picture: v.union(v.string(), v.null())
  })),
  handler: async (ctx, { slug, key }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return null
    const who = await hash(key)
    const used = await ctx.db.query("credits").withIndex("by_who", (q) => q.eq("who", who)).unique()
    const change = await ctx.db.query("changes").withIndex("by_app", (q) => q.eq("appId", app._id)).order("desc").first()
    const version = app.current === null ? null : await ctx.db.get(app.current)
    const took = version === null ? -1 : version._creationTime - (change ?? app)._creationTime
    return {
      seconds: took > 0 ? took / 1000 : null, cost: (used?.used ?? 0) / 100, charged: used !== null && used.running.length === 0,
      title: app.title, source: version?.source ?? "", picture: version === null || version.screenshot === null ? null : await ctx.storage.getUrl(version.screenshot)
    }
  }
})
