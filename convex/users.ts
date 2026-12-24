import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { FREE, planOf } from "../shared/plan"
import type { Id } from "./_generated/dataModel"
import { internalMutation, mutation, query } from "./_generated/server"
import { adopt } from "./apps"
import { hash, sorry } from "./lib"
import { planId } from "./schema"

export const createUser = internalMutation({
  args: {
    method: v.union(
      v.object({ name: v.literal("usernamePasskey"), profile: v.object({}) }),
      v.object({ name: v.literal("emailMagicLink"), profile: v.object({}) })
    )
  },
  returns: v.id("users"),
  handler: (ctx) => ctx.db.insert("users", {})
})

const isFace = (face: number) => Number.isInteger(face) && face >= 0 && face <= 0xffffffff

/** Someone who signs in on the home page takes the apps made on this device with them, to every device. */
export const claim = mutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    const user = await getAuthUserId(ctx) as Id<"users"> | null
    if (user === null) throw sorry("Sign in first.")
    const ownerHash = await hash(key)
    const apps = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", ownerHash)).order("desc").take(50)
    // The oldest first: those are the ones that keep their place.
    for (const app of apps.reverse()) if (app.ownerId === undefined) await adopt(ctx, app, user)
    return null
  }
})

/** A face for someone who never chose one: always the same for the same account. */
const faceOf = (id: string): number => {
  let sum = 2166136261
  for (let at = 0; at < id.length; at++) sum = Math.imul(sum ^ id.charCodeAt(at), 16777619)
  return sum >>> 0
}

/** An account this young was made on the device that shows it, which has a face to bring along. */
const NEW = 10 * 60_000

/** The face a device showed until its person made an account. An older account never takes one from whatever it signs in on. */
export const bringFace = mutation({
  args: { face: v.number() },
  returns: v.null(),
  handler: async (ctx, { face }) => {
    const id = await getAuthUserId(ctx) as Id<"users"> | null
    const user = id === null ? null : await ctx.db.get(id)
    if (user !== null && user.face === undefined && isFace(face) && Date.now() - user._creationTime < NEW) await ctx.db.patch(user._id, { face })
    return null
  }
})

/** Another paper face. The browser picks the number, so it can show it at once. */
export const setFace = mutation({
  args: { face: v.number() },
  returns: v.null(),
  handler: async (ctx, { face }) => {
    const user = await getAuthUserId(ctx) as Id<"users"> | null
    if (user === null) throw sorry("Sign in first.")
    if (!isFace(face)) throw sorry("Reload the page and try again.")
    await ctx.db.patch(user, { face })
    return null
  }
})

export const me = query({
  args: {},
  returns: v.union(v.null(), v.object({ paying: v.boolean(), plan: planId, endsAt: v.union(v.number(), v.null()), kept: v.number(), included: v.number(), giftUntil: v.union(v.number(), v.null()), late: v.boolean(), face: v.union(v.number(), v.null()) })),
  handler: async (ctx) => {
    const id = await getAuthUserId(ctx) as Id<"users"> | null
    const user = id === null ? null : await ctx.db.get(id)
    if (user === null) return null
    const kept = await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user._id).eq("kept", true)).take(200)
    const plan = planOf(user.plan)
    // None for the moment before the device brings its own.
    const face = user.face ?? (Date.now() - user._creationTime < NEW ? null : faceOf(user._id))
    return { paying: user.paying === true, plan: plan.id, endsAt: user.endsAt ?? null, kept: kept.length, included: user.paying === true ? plan.included : FREE, giftUntil: user.paying === true ? user.giftUntil ?? null : null, late: user.paying === true && user.late === true, face }
  }
})
