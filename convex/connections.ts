import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, type ActionCtx, internalAction, internalMutation, internalQuery, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { Failed, forget, type Holder, inWords, isActive, linkFor, Lost } from "./composio"
import { liveApp, memberOf, newSlug, sorry, whoIs } from "./lib"
import { limits } from "./limits"
import { accountApp } from "./schema"

// Someone's own accounts, connected once and used from any app they are in. A connection belongs to a person, never to an app: what an
// app wants done, the person it is about agrees to on a panel of Pecu's own (src/parts/AskSheet.ts).

/** Its types want what a query has. It only reads who asks. */
const userOf = async (ctx: ActionCtx) => await getAuthUserId(ctx as never) as Id<"users"> | null

const siteUrl = () => process.env.SITE_URL ?? "http://localhost:5180"

const signedIn = async (ctx: ActionCtx): Promise<Id<"users">> => {
  const user = await userOf(ctx)
  if (user === null) throw sorry("Sign in first.")
  return user
}

const allOf = (ctx: QueryCtx | MutationCtx, user: Id<"users">) => ctx.db.query("connections").withIndex("by_user", (q) => q.eq("userId", user)).take(50)

/** What someone has connected. */
export const mine = query({
  args: {},
  returns: v.array(accountApp),
  handler: async (ctx) => {
    const user = await getAuthUserId(ctx) as Id<"users"> | null
    return user === null ? [] : (await allOf(ctx, user)).filter((one) => one.on).map((one) => one.app)
  }
})

/** The page where someone signs in to one of the apps. It sends them back to /connected. */
export const start = action({
  args: { app: accountApp, slug: v.union(v.string(), v.null()) },
  returns: v.string(),
  handler: async (ctx, { app, slug }): Promise<string> => {
    const user = await signedIn(ctx)
    await ctx.runMutation(internal.connections.mayConnect, { user })
    const back = new URL("/connected", siteUrl())
    if (slug !== null && /^[a-z0-9]{10}$/.test(slug)) back.searchParams.set("app", slug)
    // Only the way back carries it, so nobody can say they are back before they are.
    const secret = `${newSlug()}${newSlug()}`
    back.searchParams.set("key", secret)
    const { account, url } = await inWords(() => linkFor(app, user, back.href))
    await ctx.runMutation(internal.connections.begun, { user, app, account, secret })
    return url
  }
})

/**
 * Someone is back from Google or Splitwise. It counts only in the browser of the person who began it: a link like that can be sent to
 * somebody else, whose account would then be connected for whoever sent it.
 */
export const finish = action({
  args: { account: v.string(), secret: v.string() },
  returns: accountApp,
  handler: async (ctx, { account, secret }): Promise<Doc<"connections">["app"]> => {
    const user = await userOf(ctx)
    const row: Doc<"connections"> | null = await ctx.runQuery(internal.connections.byAccount, { account })
    if (row === null || row.secret !== secret) throw sorry(COPY.connect.failed)
    if (user === null || row.userId !== user) {
      // Whoever said yes at Google isn't who began it. Nobody keeps the key to their account, whatever became of it by now.
      await ctx.runMutation(internal.connections.drop, { id: row._id })
      throw sorry(COPY.connect.otherBrowser)
    }
    if (row.on) return row.app
    await ctx.runMutation(internal.connections.mayConnect, { user })
    if (!await inWords(() => isActive(account, user))) throw sorry(COPY.connect.failed)
    await ctx.runMutation(internal.connections.done, { id: row._id })
    return row.app
  }
})

/** Takes a connection away, here and at Composio. */
export const remove = action({
  args: { app: accountApp },
  returns: v.null(),
  handler: async (ctx, { app }): Promise<null> => {
    const user = await signedIn(ctx)
    await ctx.runMutation(internal.connections.taken, { user, app, account: null })
    return null
  }
})

// What the actions use.

export const mayConnect = internalMutation({
  args: { user: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { user }) => {
    if (!(await limits.limit(ctx, "connect", { key: user })).ok) throw sorry("Slow down a little.")
    return null
  }
})

export const begun = internalMutation({
  args: { user: v.id("users"), app: accountApp, account: v.string(), secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { user, app, account, secret }) => {
    const id = await ctx.db.insert("connections", { userId: user, app, account, secret, on: false })
    // Composio's page works for ten minutes. What nobody finished in an hour is nothing.
    await ctx.scheduler.runAfter(60 * 60_000, internal.connections.abandon, { id })
    return null
  }
})

export const abandon = internalMutation({
  args: { id: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (row === null || row.on) return null
    await ctx.db.delete(id)
    // They may have said yes at Google and closed the tab before they were back.
    await letGo(ctx, row.account)
    return null
  }
})

/** Has Composio forget a key, and tries again for a day if it can't right now. */
const letGo = (ctx: MutationCtx, account: string, revoke = false, user: Id<"users"> | null = null) => ctx.scheduler.runAfter(0, internal.connections.forgetLater, { account, revoke, user, tries: 0 })

export const forgetLater = internalAction({
  args: { account: v.string(), revoke: v.boolean(), user: v.union(v.id("users"), v.null()), tries: v.number() },
  returns: v.null(),
  handler: async (ctx, { account, revoke, user, tries }) => {
    // Connected again since: ending everything at Google would end that too.
    const mayRevoke = revoke && !(user !== null && await ctx.runQuery(internal.connections.usesGoogle, { user }))
    if (!await forget(account, mayRevoke) && tries < 8) await ctx.scheduler.runAfter(60_000 * 3 ** Math.min(tries, 5), internal.connections.forgetLater, { account, revoke, user, tries: tries + 1 })
    return null
  }
})

export const usesGoogle = internalQuery({
  args: { user: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, { user }) => (await allOf(ctx, user)).some((one) => one.on && one.app.startsWith("google"))
})

export const byAccount = internalQuery({
  args: { account: v.string() },
  returns: v.any(),
  handler: (ctx, { account }) => ctx.db.query("connections").withIndex("by_account", (q) => q.eq("account", account)).unique()
})

export const drop = internalMutation({
  args: { id: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (row === null) return null
    await ctx.db.delete(id)
    await letGo(ctx, row.account)
    return null
  }
})

/** This one counts from now on, and takes the place of the one before. */
export const done = internalMutation({
  args: { id: v.id("connections") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (row === null) throw sorry(COPY.connect.failed)
    for (const one of (await allOf(ctx, row.userId)).filter((one) => one.app === row.app && one.on && one._id !== id)) {
      await ctx.db.delete(one._id)
      await letGo(ctx, one.account)
    }
    await ctx.db.patch(id, { on: true })
    return null
  }
})

/** Takes someone's connection to an app away, or only the one with this name: they may have made a new one in the meantime. */
export const taken = internalMutation({
  args: { user: v.id("users"), app: accountApp, account: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { user, app, account }) => {
    const all = await allOf(ctx, user)
    const rows = all.filter((one) => one.app === app && (account === null || one.account === account))
    if (rows.length === 0) return null
    // Google hears of it only when nothing else of theirs goes through it.
    const alone = !all.some((one) => one.app !== app && one.on && one.app.startsWith("google") && app.startsWith("google"))
    for (const one of rows) {
      await ctx.db.delete(one._id)
      await letGo(ctx, one.account, account === null && one.on && alone, user)
    }
    if (all.some((one) => one.app === app && one.on && !rows.includes(one))) return null
    // Sheets that were filled through it stay in their Drive as they are.
    if (app === "googledrive") {
      for (const sheet of await ctx.db.query("sheets").withIndex("by_user", (q) => q.eq("userId", user)).take(200)) if (!sheet.stopped) await ctx.db.patch(sheet._id, { stopped: true })
    }
    return null
  }
})

const spend = async (ctx: MutationCtx, user: Id<"users">, calls: number) => {
  if (!(await limits.limit(ctx, "accountPerPerson", { key: user, count: calls })).ok) throw sorry("Slow down a little.")
  if (!(await limits.limit(ctx, "accountDayPerPerson", { key: user, count: calls })).ok) throw sorry(COPY.connect.tooMuch)
  if (!(await limits.limit(ctx, "accountEveryone", { count: calls })).ok) throw sorry(COPY.connect.tooMuch)
}
/** Counts more calls, once it is known how many there will be. */
export const count = internalMutation({
  args: { user: v.id("users"), calls: v.number() },
  returns: v.null(),
  handler: async (ctx, { user, calls }) => {
    await spend(ctx, user, calls)
    return null
  }
})

/** Who asks, in the app they ask from, with their connection. Counts `calls` against the limits. */
export const forAsk = internalMutation({
  args: { slug: v.string(), key: v.string(), app: accountApp, calls: v.number() },
  returns: v.object({ appId: v.id("apps"), title: v.string(), member: v.id("members"), user: v.id("users"), account: v.string() }),
  handler: async (ctx, { slug, key, app: wanted, calls }) => {
    const app = await liveApp(ctx, slug)
    const who = await whoIs(ctx, key)
    const me = app === null ? null : await memberOf(ctx, app, who)
    if (app === null || me === null) throw sorry("Join first.")
    if (who.user === null) throw sorry("Sign in first.")
    const connection = (await allOf(ctx, who.user)).find((one) => one.app === wanted && one.on)
    if (connection === undefined) throw sorry(COPY.connect.lost)
    await spend(ctx, who.user, calls)
    return { appId: app._id, title: app.title, member: me._id, user: who.user, account: connection.account }
  }
})

/** Does something with a connection. One that no longer opens anything is taken away, so the next try asks them to connect again. */
export const using = async <A>(ctx: ActionCtx, app: Doc<"connections">["app"], holder: Holder, work: () => Promise<A>): Promise<A> => {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Failed) throw sorry(COPY.connect.failed)
    if (!(error instanceof Lost)) throw error
    await ctx.runMutation(internal.connections.taken, { user: holder.user as Id<"users">, app, account: holder.account })
    throw sorry(COPY.connect.lost)
  }
}
