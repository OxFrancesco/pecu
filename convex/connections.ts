import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, type ActionCtx, internalMutation, internalQuery, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { forget, type Holder, isActive, linkFor, Lost } from "./composio"
import { liveApp, memberOf, sorry, whoIs } from "./lib"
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
    const { account, url } = await linkFor(app, user, back.href)
    await ctx.runMutation(internal.connections.begun, { user, app, account })
    return url
  }
})

/**
 * Someone is back from Google or Splitwise. It counts only in the browser of the person who began it: a link like that can be sent to
 * somebody else, whose account would then be connected for whoever sent it.
 */
export const finish = action({
  args: { account: v.string() },
  returns: accountApp,
  handler: async (ctx, { account }): Promise<Doc<"connections">["app"]> => {
    const user = await userOf(ctx)
    const row: Doc<"connections"> | null = await ctx.runQuery(internal.connections.byAccount, { account })
    if (row === null) throw sorry(COPY.connect.failed)
    if (user === null || row.userId !== user) {
      // Nobody uses it, so nobody keeps the key to it. One that already works isn't touched by someone who only has its name.
      if (!row.on) {
        await forget(account)
        await ctx.runMutation(internal.connections.drop, { id: row._id })
      }
      throw sorry(COPY.connect.otherBrowser)
    }
    if (row.on) return row.app
    if (!await isActive(account, user)) throw sorry(COPY.connect.failed)
    const old: ReadonlyArray<string> = await ctx.runMutation(internal.connections.done, { id: row._id })
    for (const one of old) await forget(one)
    return row.app
  }
})

/** Takes a connection away, here and at Composio. */
export const remove = action({
  args: { app: accountApp },
  returns: v.null(),
  handler: async (ctx, { app }): Promise<null> => {
    const user = await signedIn(ctx)
    const accounts: ReadonlyArray<string> = await ctx.runMutation(internal.connections.taken, { user, app })
    for (const account of accounts) await forget(account)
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
  args: { user: v.id("users"), app: accountApp, account: v.string() },
  returns: v.null(),
  handler: async (ctx, { user, app, account }) => {
    const id = await ctx.db.insert("connections", { userId: user, app, account, on: false })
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
    if (row !== null && !row.on) await ctx.db.delete(id)
    return null
  }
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
    if (await ctx.db.get(id) !== null) await ctx.db.delete(id)
    return null
  }
})

/** This one counts from now on. Answers the ones it takes the place of. */
export const done = internalMutation({
  args: { id: v.id("connections") },
  returns: v.array(v.string()),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id)
    if (row === null) throw sorry(COPY.connect.failed)
    const old = (await allOf(ctx, row.userId)).filter((one) => one.app === row.app && one.on && one._id !== id)
    for (const one of old) await ctx.db.delete(one._id)
    await ctx.db.patch(id, { on: true })
    return old.map((one) => one.account)
  }
})

export const taken = internalMutation({
  args: { user: v.id("users"), app: accountApp },
  returns: v.array(v.string()),
  handler: async (ctx, { user, app }) => {
    const rows = (await allOf(ctx, user)).filter((one) => one.app === app)
    for (const one of rows) await ctx.db.delete(one._id)
    // Sheets that were filled through it stay in their Drive as they are.
    if (app === "googledrive") {
      for (const sheet of await ctx.db.query("sheets").withIndex("by_user", (q) => q.eq("userId", user)).take(200)) if (!sheet.stopped) await ctx.db.patch(sheet._id, { stopped: true })
    }
    return rows.map((one) => one.account)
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
    if (!(await limits.limit(ctx, "accountPerPerson", { key: who.user, count: calls })).ok) throw sorry("Slow down a little.")
    if (!(await limits.limit(ctx, "accountEveryone", { count: calls })).ok) throw sorry(COPY.connect.tooMuch)
    return { appId: app._id, title: app.title, member: me._id, user: who.user, account: connection.account }
  }
})

/** Does something with a connection. One that no longer opens anything is taken away, so the next try asks them to connect again. */
export const using = async <A>(ctx: ActionCtx, app: Doc<"connections">["app"], holder: Holder, work: () => Promise<A>): Promise<A> => {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof Lost)) throw error
    await ctx.runMutation(internal.connections.taken, { user: holder.user as Id<"users">, app })
    await forget(holder.account)
    throw sorry(COPY.connect.lost)
  }
}
