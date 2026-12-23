import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { INCLUDED_APPS } from "../shared/plan"
import type { Id } from "./_generated/dataModel"
import { internalMutation, mutation, query } from "./_generated/server"
import { hash, sorry } from "./lib"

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

/** Someone who signs in on the home page takes the apps made on this device with them, to every device. */
export const claim = mutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    const user = await getAuthUserId(ctx) as Id<"users"> | null
    if (user === null) throw sorry("Sign in first.")
    const ownerHash = await hash(key)
    const apps = await ctx.db.query("apps").withIndex("by_owner", (q) => q.eq("ownerHash", ownerHash)).order("desc").take(50)
    for (const app of apps) if (app.ownerId === undefined) await ctx.db.patch(app._id, { ownerId: user })
    return null
  }
})

export const me = query({
  args: {},
  returns: v.union(v.null(), v.object({ paying: v.boolean(), endsAt: v.union(v.number(), v.null()), kept: v.number(), included: v.number() })),
  handler: async (ctx) => {
    const id = await getAuthUserId(ctx) as Id<"users"> | null
    const user = id === null ? null : await ctx.db.get(id)
    if (user === null) return null
    const kept = await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user._id).eq("kept", true)).take(200)
    return { paying: user.paying === true, endsAt: user.endsAt ?? null, kept: kept.length, included: INCLUDED_APPS }
  }
})
