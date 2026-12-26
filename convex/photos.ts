import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { action, internalMutation, type MutationCtx, query } from "./_generated/server"
import { liveApp, MAX_ROWS, memberOf, sorry, whoIs } from "./lib"
import { limits } from "./limits"

// Photos people put in an app. The phone makes them small first (runtime/photos.ts), which also leaves behind where they were taken.
// They live as long as the app does.

const MOST = 200
const MOST_BYTES = 1_000_000

const isFull = async (ctx: MutationCtx, appId: Id<"apps">) => (await ctx.db.query("photos").withIndex("by_app", (q) => q.eq("appId", appId)).take(MOST)).length >= MOST

/** Before anything is stored. */
export const mayAdd = internalMutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.object({ appId: v.id("apps"), by: v.id("members") }),
  handler: async (ctx, { slug, key }) => {
    const app = await liveApp(ctx, slug)
    const me = app === null ? null : await memberOf(ctx, app, await whoIs(ctx, key))
    if (app === null || me === null) throw sorry("Join first.")
    if (!(await limits.limit(ctx, "photo", { key: me._id })).ok) throw sorry("Slow down a little.")
    if (await isFull(ctx, app._id)) throw sorry(COPY.connect.manyPhotos)
    return { appId: app._id, by: me._id }
  }
})

export const add = action({
  args: { slug: v.string(), key: v.string(), bytes: v.bytes() },
  returns: v.string(),
  handler: async (ctx, { slug, key, bytes }): Promise<string> => {
    const [first, second, third] = new Uint8Array(bytes)
    // A photo and nothing else: anything is what a browser would run or show as a page.
    if (first !== 0xff || second !== 0xd8 || third !== 0xff) throw sorry(COPY.connect.badPhoto)
    if (bytes.byteLength > MOST_BYTES) throw sorry(COPY.connect.badPhoto)
    const who: { appId: Id<"apps">; by: Id<"members"> } = await ctx.runMutation(internal.photos.mayAdd, { slug, key })
    const file = await ctx.storage.store(new Blob([bytes], { type: "image/jpeg" }))
    try {
      return await ctx.runMutation(internal.photos.keep, { ...who, file })
    } catch (error) {
      await ctx.storage.delete(file)
      throw error
    }
  }
})

export const keep = internalMutation({
  args: { appId: v.id("apps"), by: v.id("members"), file: v.id("_storage") },
  returns: v.id("photos"),
  handler: async (ctx, { appId, by, file }) => {
    if (await ctx.db.get(appId) === null) throw sorry("This one is gone.")
    if (await isFull(ctx, appId)) throw sorry(COPY.connect.manyPhotos)
    const id = await ctx.db.insert("photos", { appId, by, file })
    await ctx.scheduler.runAfter(PATIENCE, internal.photos.sweep, { id })
    return id
  }
})

/** How long a photo may be in no row: long enough to be moved to another one, or put back. */
const PATIENCE = 60 * 60_000

/** Called when a row goes or changes: looks an hour later at the photos it no longer shows. */
export const missPhotos = async (ctx: MutationCtx, before: unknown, after: unknown) => {
  const now = JSON.stringify(after ?? null)
  const ids = new Set(JSON.stringify(before ?? null).match(/\b[a-z0-9]{31,37}\b/g) ?? [])
  for (const one of [...ids].filter((id) => !now.includes(id)).slice(0, 20)) {
    const id = ctx.db.normalizeId("photos", one)
    if (id !== null) await ctx.scheduler.runAfter(PATIENCE, internal.photos.sweep, { id })
  }
}

/** Throws a photo away that no row in its app shows any more, or never did. */
export const sweep = internalMutation({
  args: { id: v.id("photos") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const photo = await ctx.db.get(id)
    if (photo === null) return null
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", photo.appId)).take(MAX_ROWS)
    if (rows.some((row) => JSON.stringify(row.data).includes(id))) return null
    await ctx.storage.delete(photo.file)
    await ctx.db.delete(id)
    return null
  }
})

/** Where a photo is, for someone who is in the app it belongs to. */
export const url = query({
  args: { slug: v.string(), key: v.string(), photo: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { slug, key, photo }) => {
    const app = await liveApp(ctx, slug)
    if (app === null || await memberOf(ctx, app, await whoIs(ctx, key)) === null) return null
    const id = ctx.db.normalizeId("photos", photo)
    const row = id === null ? null : await ctx.db.get(id)
    return row === null || row.appId !== app._id ? null : await ctx.storage.getUrl(row.file)
  }
})
