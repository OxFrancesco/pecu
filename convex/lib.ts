import { ConvexError } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"

export const HOUR = 60 * 60 * 1000
export const DAY = 24 * HOUR
export const LIFE = DAY
/** The longest an app can still have ahead of it. */
export const MAX_LIFE = 14 * DAY
export const MAX_ROWS = 1000
/** A thousand rows of this size stay well under what one Convex query may read and return. */
export const MAX_ROW_BYTES = 4000
export const MAX_MEMBERS = 200

/** An error whose text is for the person using the site. */
export const sorry = (message: string) => new ConvexError(message)

export const hash = async (key: string): Promise<string> => {
  if (key.length < 32 || key.length > 200) throw sorry("Reload the page and try again.")
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const liveApp = async (ctx: QueryCtx, slug: string): Promise<Doc<"apps"> | null> => {
  const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
  return app === null || app.expiresAt <= Date.now() ? null : app
}

export const ownedApp = async (ctx: QueryCtx, slug: string, key: string): Promise<Doc<"apps">> => {
  const app = await liveApp(ctx, slug)
  if (app === null || app.ownerHash !== await hash(key)) throw sorry("Only the person who made this can do that.")
  return app
}

export const memberOf = (ctx: QueryCtx | MutationCtx, appId: Id<"apps">, guestHash: string) =>
  ctx.db.query("members").withIndex("by_app_guest", (q) => q.eq("appId", appId).eq("guestHash", guestHash)).unique()

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"
/** Ten random characters: about 49 bits, so a link can't be guessed. */
export const newSlug = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => LETTERS[byte % LETTERS.length]).join("")
