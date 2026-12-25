import { getAuthUserId } from "@convex-dev/auth/server"
import { ConvexError } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"

export const HOUR = 60 * 60 * 1000
export const DAY = 24 * HOUR
/** How long an app stays when nobody pays for it. */
export const LIFE = 7 * DAY
/** How long a deleted app can be put back. */
export const TRASH = 2 * DAY
/** The end date of an app that has none: the last moment a date can hold. */
export const NEVER = 8.64e15
export const MAX_ROWS = 1000
/** A thousand rows of this size stay well under what one Convex query may read and return. */
export const MAX_ROW_BYTES = 4000
export const MAX_MEMBERS = 200

/** Set on the deployment while the machine that builds apps can't run: `PECU_PAUSED=1`. Nothing has to be released for it. */
export const isPaused = () => process.env.PECU_PAUSED === "1"

/** An error whose text is for the person using the site. */
export const sorry = (message: string) => new ConvexError(message)

export const hash = async (key: string): Promise<string> => {
  if (key.length < 32 || key.length > 200) throw sorry("Reload the page and try again.")
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Who is asking: the device they hold, and the account they signed in to. */
export interface Who {
  readonly device: string
  readonly user: Id<"users"> | null
}
export const whoIs = async (ctx: QueryCtx | MutationCtx, key: string): Promise<Who> => ({
  device: await hash(key),
  user: await getAuthUserId(ctx) as Id<"users"> | null
})

export const liveApp = async (ctx: QueryCtx, slug: string): Promise<Doc<"apps"> | null> => {
  const app = await ctx.db.query("apps").withIndex("by_slug", (q) => q.eq("slug", slug)).unique()
  return app === null || app.expiresAt <= Date.now() ? null : app
}

/** Once an app belongs to an account, the device it was made on no longer proves anything. */
export const isOwner = (app: Doc<"apps">, who: Who): boolean =>
  app.ownerId === undefined ? app.ownerHash === who.device : app.ownerId === who.user

export const ownedApp = async (ctx: QueryCtx, slug: string, key: string): Promise<Doc<"apps">> => {
  const app = await liveApp(ctx, slug)
  if (app === null || !isOwner(app, await whoIs(ctx, key))) throw sorry("Only the person who made this can do that.")
  return app
}

const memberNamed = (ctx: QueryCtx | MutationCtx, appId: Id<"apps">, guestHash: string) =>
  ctx.db.query("members").withIndex("by_app_guest", (q) => q.eq("appId", appId).eq("guestHash", guestHash)).unique()

export const userHash = (user: Id<"users">) => `user:${user}`
export const deviceMember = (ctx: QueryCtx | MutationCtx, app: Doc<"apps">, who: Who) => memberNamed(ctx, app._id, who.device)

/**
 * This person in an app. A device key alone is enough only where nobody has to sign in, and only while nobody has: once
 * someone is signed in, what a guest did here before belongs to them only if they join under the same name.
 */
export const memberOf = async (ctx: QueryCtx | MutationCtx, app: Doc<"apps">, who: Who): Promise<Doc<"members"> | null> => {
  const signedIn = who.user === null ? null : await memberNamed(ctx, app._id, userHash(who.user))
  return signedIn ?? (app.guarded === true || who.user !== null ? null : await deviceMember(ctx, app, who))
}

/**
 * What only the members of an app are given, so that one answer can be for all of them. It also says whether people have to sign
 * in: once the maker turns that on, what someone got without signing in opens nothing any more. Null where there is no secret.
 */
export const passOf = async (app: Doc<"apps">): Promise<string | null> => {
  const secret = process.env.PECU_EDGE_SECRET
  if (secret === undefined || secret === "") return null
  const text = new TextEncoder()
  const signer = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const mark = await crypto.subtle.sign("HMAC", signer, text.encode(`rows:${app._id}:${app.guarded === true ? "signed in" : "anyone"}`))
  return Array.from(new Uint8Array(mark), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Takes as long for a wrong one as for the right one. */
export const isPass = (given: string, real: string): boolean => {
  let wrong = given.length ^ real.length
  for (let at = 0; at < real.length; at++) wrong |= (given.charCodeAt(at) || 0) ^ real.charCodeAt(at)
  return wrong === 0
}

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"
/** Ten random characters: about 49 bits, so a link can't be guessed. */
export const newSlug = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => LETTERS[byte % LETTERS.length]).join("")
