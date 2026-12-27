import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { creditsOf, FREE, planOf } from "../shared/plan"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { userHash, whoIs } from "./lib"
import { planId } from "./schema"

// What making and changing apps costs at the model, for each person and month. A credit is a cent of it. The plan says how many
// there are, so another plan counts at once. Sending texts and dictation have limits of their own (convex/limits.ts).

/** Whoever pays for an app: its maker's account, or the device or chat it was made from. */
interface Maker {
  readonly user: Id<"users"> | null
  readonly ownerHash: string
}
export const makerOf = (app: Pick<Doc<"apps">, "ownerId" | "ownerHash">): Maker => ({ user: app.ownerId ?? null, ownerHash: app.ownerHash })
export const keyOf = ({ user, ownerHash }: Maker) => user === null ? ownerHash : userHash(user)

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

const keptOf = async (ctx: QueryCtx, user: Id<"users">) =>
  (await ctx.db.query("apps").withIndex("by_owner_user", (q) => q.eq("ownerId", user).eq("kept", true)).take(500)).length
/** How many there are each month, and whether a larger plan would have more. A plan that isn't paid for has no more than none. */
const monthly = async (ctx: QueryCtx, user: Id<"users"> | null): Promise<{ readonly total: number; readonly larger: boolean }> => {
  const known = user === null ? null : await ctx.db.get(user)
  if (known?.paying !== true || known.late === true) return { total: creditsOf(null, FREE), larger: true }
  const plan = planOf(known.plan).id
  return { total: creditsOf(plan, await keptOf(ctx, known._id)), larger: plan !== "seven" }
}

const balance = async (ctx: QueryCtx, maker: Maker) => {
  const [{ larger, total }, month] = [await monthly(ctx, maker.user), await read(ctx, keyOf(maker))]
  // Less than one whole credit is none.
  return { left: Math.max(0, Math.floor(total - month.used)), total, larger, running: month.running.length }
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

/**
 * What one build came to, in dollars, also when nothing came out of it. `who` is for an app that ran out in the meantime. It adds the
 * cost each time, so whoever may hear of the same build twice has to know that itself.
 */
export const chargeFor = async (ctx: MutationCtx, { appId, build, cost, ...given }: { readonly appId: Id<"apps">; readonly build: number; readonly cost: number; readonly who?: string }) => {
  const app = await ctx.db.get(appId)
  const who = app === null ? given.who : keyOf(makerOf(app))
  if (who === undefined) return
  const month = await read(ctx, who)
  const running = month.running.filter((one) => one.appId !== appId || one.build !== build)
  const spent = Number.isFinite(cost) && cost > 0 ? cost * 100 : 0
  if (spent > 0 || running.length < month.running.length) await write(ctx, who, { ...month, used: month.used + spent, running })
}

export const charge = internalMutation({
  args: { appId: v.id("apps"), build: v.number(), cost: v.number(), who: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, spent) => {
    await chargeFor(ctx, spent)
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

/**
 * When someone may go down to a plan, or null for now. Stripe gives back the days they don't use, so what the larger one had more
 * of can't be used up first.
 */
export const waitsFor = internalQuery({
  args: { user: v.id("users"), plan: planId },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { user, plan }) => {
    const kept = await keptOf(ctx, user)
    const { total } = await monthly(ctx, user)
    const next = creditsOf(plan, kept)
    const { running, used } = await read(ctx, userHash(user))
    return next < total && used + running.length * USUAL > next ? nextMonth(Date.now()) : null
  }
})

/** What whoever asks has left this month. */
export const mine = query({
  args: { key: v.string() },
  returns: v.object({ left: v.number(), total: v.number(), resets: v.number(), larger: v.boolean() }),
  handler: async (ctx, { key }) => {
    const { device, user } = await whoIs(ctx, key)
    const { larger, left, total } = await balance(ctx, { user, ownerHash: device })
    return { left, total, larger, resets: nextMonth(Date.now()) }
  }
})
