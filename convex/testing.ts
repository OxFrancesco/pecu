// Only the e2e tests call these, with the deployment's own key. Nothing here is public.
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalMutation, internalQuery } from "./_generated/server"
import { LIFE, newSlug } from "./lib"

export const plant = internalMutation({
  args: { title: v.string(), js: v.string(), css: v.string() },
  returns: v.object({ slug: v.string() }),
  handler: async (ctx, { title, js, css }) => {
    const slug = newSlug()
    const appId = await ctx.db.insert("apps", {
      slug, title, request: title, ownerHash: "e2e", status: "ready", step: null, current: null, version: 1, expiresAt: Date.now() + LIFE
    })
    const current = await ctx.db.insert("versions", { appId, number: 1, source: "", js, css, screenshot: null })
    await ctx.db.patch(appId, { current })
    await ctx.db.insert("counts", { appId, rows: 0, members: 0 })
    return { slug }
  }
})

/** Puts out other code as the app's new version. */
export const replace = internalMutation({
  args: { slug: v.string(), js: v.string(), css: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, js, css }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null || app.current === null) return null
    await ctx.db.patch(app.current, { js, css })
    await ctx.db.patch(app._id, { version: app.version + 1 })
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

export const expireNow = internalMutation({
  args: { slug: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug }) => {
    const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
    if (app === null) return null
    await ctx.db.patch(app._id, { expiresAt: 0 })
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
    }
    return left
  }
})
