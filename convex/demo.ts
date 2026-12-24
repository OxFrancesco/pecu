import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalMutation, mutation, query } from "./_generated/server"
import { HOUR, sorry } from "./lib"
import { limits } from "./limits"
import { side } from "./schema"

// The two screens on the landing page. Each visitor has a bill of their own, and what the second screen shows comes from here
// and from nowhere else.

const ITEMS = 3
/** More taps than anyone makes in one visit. Counted on the bill, so nothing about a visitor stays when it is deleted. */
const MOST = 2000
const isKey = (key: string) => /^[0-9a-f]{32}$/.test(key)

const bill = v.object({
  picked: v.array(v.boolean()),
  last: v.object({ side, item: v.number(), on: v.boolean() }),
  /** The number of the last tap that got here from each screen. */
  done: v.object({ mine: v.number(), theirs: v.number() })
})

export const open = query({
  args: { key: v.string() },
  returns: v.union(v.null(), bill),
  handler: async (ctx, { key }) => {
    const found = await ctx.db.query("demos").withIndex("by_key", (q) => q.eq("key", key)).unique()
    return found === null ? null : { picked: found.picked, last: found.last, done: found.done }
  }
})

export const tick = mutation({
  args: { key: v.string(), side, item: v.number(), on: v.boolean(), tap: v.number() },
  returns: v.null(),
  handler: async (ctx, { key, side, item, on, tap }) => {
    if (!isKey(key) || !Number.isInteger(item) || item < 0 || item >= ITEMS || !Number.isSafeInteger(tap) || tap < 1) throw sorry("Reload the page and try again.")
    // `tap` counts for both screens together.
    if (tap > MOST) throw sorry("Slow down a little.")
    const found = await ctx.db.query("demos").withIndex("by_key", (q) => q.eq("key", key)).unique()
    if (found !== null && found.done[side] >= tap) return null
    if (!(await limits.limit(ctx, "demoEveryone")).ok) throw sorry("Slow down a little.")
    const picked = Array.from({ length: ITEMS }, (_, at) => at === item ? on : found?.picked[at] ?? false)
    const done = { mine: 0, theirs: 0, ...found?.done, [side]: tap }
    if (found === null) {
      const id = await ctx.db.insert("demos", { key, picked, last: { side, item, on }, done })
      await ctx.scheduler.runAfter(HOUR, internal.demo.clear, { id })
    } else await ctx.db.patch(found._id, { picked, last: { side, item, on }, done })
    return null
  }
})

export const clear = internalMutation({
  args: { id: v.id("demos") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id) !== null) await ctx.db.delete(id)
    return null
  }
})
