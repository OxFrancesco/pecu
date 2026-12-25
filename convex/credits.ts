import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { creditsOf, FREE } from "../shared/plan"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { sorry, userHash, whoIs } from "./lib"

// What making and changing apps costs at the model, for each person and month. A credit is a cent of it. The plan says how many
// there are, so another plan counts at once. Sending texts and dictation have limits of their own (convex/limits.ts).

/** Whoever pays for an app: its maker's account, or the device or chat it was made from. */
interface Maker {
  readonly user: Id<"users"> | null
  readonly ownerHash: string
}
export const makerOf = (app: Pick<Doc<"apps">, "ownerId" | "ownerHash">): Maker => ({ user: app.ownerId ?? null, ownerHash: app.ownerHash })
const keyOf = ({ user, ownerHash }: Maker) => user === null ? ownerHash : userHash(user)

/** Set aside for an app that is being made, because what it costs is known only at the end. */
const USUAL = 5

const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7)
/** The first moment of the next month, in UTC. */
const nextMonth = (at: number) => {
  const now = new Date(at)
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
}

type Month = Pick<Doc<"credits">, "used" | "moved" | "running">
const EMPTY: Month = { used: 0, moved: 0, running: [] }
const find = (ctx: QueryCtx, who: string) => ctx.db.query("credits").withIndex("by_who", (q) => q.eq("who", who)).unique()
/** This month so far. What runs past the end of a month counts for the next one. */
const read = async (ctx: QueryCtx, who: string): Promise<Month> => {
  const found = await find(ctx, who)
  if (found === null) return EMPTY
  const running = found.running.filter((one) => one.until > Date.now())
  return found.month === monthOf(Date.now()) ? { used: found.used, moved: found.moved, running } : { ...EMPTY, running }
}
const write = async (ctx: MutationCtx, who: string, month: Month) => {
  const found = await find(ctx, who)
  const next = { month: monthOf(Date.now()), used: month.used, moved: month.moved, running: month.running }
  if (found === null) await ctx.db.insert("credits", { who, ...next })
  else await ctx.db.patch(found._id, next)
}

const totalFor = async (ctx: QueryCtx, user: Id<"users"> | null): Promise<number> => {
  const known = user === null ? null : await ctx.db.get(user)
  if (known?.paying !== true) return creditsOf(null, FREE)
  const kept = await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", known._id).eq("kept", true)).take(500)
  return creditsOf(known.plan ?? "seven", kept.length)
}

const balance = async (ctx: QueryCtx, maker: Maker) => {
  const [total, month] = [await totalFor(ctx, maker.user), await read(ctx, keyOf(maker))]
  // Less than one whole credit is none.
  return { left: Math.max(0, Math.floor(total - month.used)), total, running: month.running.length }
}

/** Why this maker can't have anything made right now, or null when they can. */
export const refusal = async (ctx: QueryCtx, maker: Maker): Promise<string | null> => {
  const { left, running } = await balance(ctx, maker)
  if (left < 1) return COPY.credits.out(nextMonth(Date.now()))
  return left <= running * USUAL ? COPY.credits.last : null
}

/** From here until `charge`, or until this moment, the app counts as being made. */
export const begin = async (ctx: MutationCtx, app: Doc<"apps">, build: number, until: number) => {
  const who = keyOf(makerOf(app))
  const month = await read(ctx, who)
  await write(ctx, who, { ...month, running: [...month.running, { appId: app._id, build, until }] })
}

/** What one build came to, in dollars, also when nothing came out of it. */
export const charge = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), cost: v.number() },
  returns: v.null(),
  handler: async (ctx, { appId, build, cost }) => {
    const app = await ctx.db.get(appId)
    if (app === null) return null
    const who = keyOf(makerOf(app))
    const month = await read(ctx, who)
    await write(ctx, who, { ...month, used: month.used + cost * 100, running: month.running.filter((one) => one.appId !== appId || one.build !== build) })
    return null
  }
})

/**
 * What was used on a device goes along to the account its maker signs in to, once. The device remembers it too, so signing out
 * there doesn't start the month again.
 */
export const bringAlong = async (ctx: MutationCtx, who: { readonly device: string; readonly user: Id<"users"> }) => {
  const device = await read(ctx, who.device)
  if (device.used <= device.moved && device.running.length === 0) return
  const account = await read(ctx, userHash(who.user))
  await write(ctx, userHash(who.user), { ...account, used: account.used + device.used - device.moved, running: [...account.running, ...device.running] })
  await write(ctx, who.device, { used: device.used, moved: device.used, running: [] })
}

/** What whoever asks has left this month. */
export const mine = query({
  args: { key: v.string() },
  returns: v.object({ left: v.number(), total: v.number(), resets: v.number() }),
  handler: async (ctx, { key }) => {
    const { device, user } = await whoIs(ctx, key)
    const { left, total } = await balance(ctx, { user, ownerHash: device })
    return { left, total, resets: nextMonth(Date.now()) }
  }
})
