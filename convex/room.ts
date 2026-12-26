import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, type MutationCtx, query, type QueryCtx } from "./_generated/server"
import { jsonBytes } from "../shared/plain"
import { deviceMember, isOwner, isPass, liveApp, MAX_MEMBERS, MAX_ROW_BYTES, MAX_ROWS, memberOf, NEVER, passOf, sorry, userHash, whoIs } from "./lib"
import { claimDevice } from "./apps"
import { limits } from "./limits"
import { missPhotos } from "./photos"
import { touch } from "./sheets"

const person = v.object({ id: v.string(), name: v.string() })

const countsOf = async (ctx: MutationCtx, appId: Id<"apps">) => {
  const counts = await ctx.db.query("counts").withIndex("by_app", (q) => q.eq("appId", appId)).unique()
  if (counts === null) throw sorry("This one is gone.")
  return counts
}

/** The app itself: everything but its code and what people put in it. */
export const open = query({
  // `apart`: this page asks for the code with `code`. One that was opened before that existed still gets it here.
  args: { slug: v.string(), key: v.string(), apart: v.optional(v.boolean()) },
  returns: v.union(
    v.null(),
    v.object({
      title: v.string(),
      status: v.union(v.literal("building"), v.literal("ready"), v.literal("failed")),
      step: v.union(v.literal("writing"), v.literal("testing"), v.literal("fixing"), v.null()),
      version: v.number(),
      /** Which code it runs now. `code` has it. */
      current: v.union(v.id("versions"), v.null()),
      js: v.optional(v.string()),
      css: v.optional(v.string()),
      /** Null for an app with no end date. */
      expiresAt: v.union(v.number(), v.null()),
      art: v.union(v.string(), v.null()),
      guarded: v.boolean(),
      signedIn: v.boolean(),
      /** Made on this device, but it belongs to an account that isn't signed in here. */
      signedOut: v.boolean(),
      /** The first few who joined, and how many there are. */
      people: v.object({ names: v.array(v.string()), count: v.number() }),
      owner: v.boolean(),
      request: v.union(v.string(), v.null()),
      me: v.union(v.null(), person),
      /** For `shared`. Only someone who is in gets it. */
      pass: v.optional(v.union(v.string(), v.null())),
      changes: v.array(v.object({ id: v.string(), text: v.string(), status: v.string() }))
    })
  ),
  handler: async (ctx, { slug, key, apart }) => {
    const app = await liveApp(ctx, slug)
    if (app === null) return null
    const who = await whoIs(ctx, key)
    const owner = isOwner(app, who)
    const version = apart === true || app.current === null ? null : await ctx.db.get(app.current)
    const me = await memberOf(ctx, app, who)
    const first = await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", app._id)).take(3)
    // Only the card says how many there are, before someone goes in. The counter changes with every row, so for the people inside
    // it stays unread: reading it would run this again for each of them whenever anyone adds something.
    const counts = me !== null ? null : await ctx.db.query("counts").withIndex("by_app", (q) => q.eq("appId", app._id)).unique()
    const changes = owner ? await ctx.db.query("changes").withIndex("by_app", (q) => q.eq("appId", app._id)).order("desc").take(20) : []
    return {
      title: app.title,
      status: app.status,
      step: app.step,
      version: app.version,
      current: app.current,
      ...(apart === true ? {} : { js: version?.js ?? "", css: version?.css ?? "" }),
      expiresAt: app.expiresAt === NEVER ? null : app.expiresAt,
      art: app.art ?? null,
      guarded: app.guarded === true,
      signedIn: who.user !== null,
      signedOut: who.user === null && app.ownerId !== undefined && app.ownerHash === who.device,
      people: { names: first.map((member) => member.name), count: counts?.members ?? first.length },
      owner,
      request: owner ? app.request : null,
      me: me === null ? null : { id: me._id, name: me.name },
      ...(apart === true ? { pass: me === null ? null : await passOf(app) } : {}),
      changes: changes.reverse().map((change) => ({ id: change._id, text: change.text, status: change.status }))
    }
  }
})

/**
 * The code of one version. It never changes and is the same for everyone, so Convex reads it once and answers the next phones from
 * memory. Inside `open` it was read again for each person at every change.
 */
export const code = query({
  args: { version: v.id("versions") },
  returns: v.union(v.null(), v.object({ js: v.string(), css: v.string() })),
  handler: async (ctx, { version }) => {
    const found = await ctx.db.get(version)
    return found === null ? null : { js: found.js, css: found.css }
  }
})

/** How far a new app is written, from 0 to 1. */
export const progress = query({
  args: { slug: v.string() },
  returns: v.number(),
  handler: async (ctx, { slug }) => {
    const app = await liveApp(ctx, slug)
    if (app === null) return 0
    return (await ctx.db.query("drafts").withIndex("by_app", (q) => q.eq("appId", app._id)).unique())?.written ?? 0
  }
})

const inside = v.object({
  people: v.array(person),
  rows: v.array(v.object({ id: v.string(), table: v.string(), data: v.any(), by: v.string(), byName: v.string(), at: v.number() }))
})
/** Everyone in the app and everything they put in it. The same for every member: nothing in here is about who asks. */
const insideOf = async (ctx: QueryCtx, app: Doc<"apps">) => {
  const members = await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", app._id)).take(MAX_MEMBERS)
  const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", app._id)).take(MAX_ROWS)
  return {
    people: members.map((member) => ({ id: member._id, name: member.name })),
    rows: rows.map((row) => ({ id: row.rid, table: row.table, data: row.data, by: row.by, byName: row.byName, at: row.at }))
  }
}

/**
 * What is in the app, for someone who shows the pass that `open` gave them as a member. It never asks who that is, so it is one
 * question however many are in: Convex reads the rows once after each change and answers the others from memory.
 */
export const shared = query({
  args: { slug: v.string(), pass: v.string() },
  returns: v.union(v.null(), inside),
  handler: async (ctx, { slug, pass }) => {
    const app = await liveApp(ctx, slug)
    const real = app === null ? null : await passOf(app)
    return app === null || real === null || !isPass(pass, real) ? null : await insideOf(ctx, app)
  }
})

/** The same by who asks, read again for each of them: for pages from before `shared`, and where there is no pass. */
export const state = query({
  args: { slug: v.string(), key: v.string() },
  returns: v.union(v.null(), inside),
  handler: async (ctx, { slug, key }) => {
    const app = await liveApp(ctx, slug)
    return app === null || await memberOf(ctx, app, await whoIs(ctx, key)) === null ? null : await insideOf(ctx, app)
  }
})

export const join = mutation({
  args: { slug: v.string(), key: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key, name: typed }) => {
    const app = await liveApp(ctx, slug)
    if (app === null) throw sorry("This one is gone.")
    const name = typed.trim().slice(0, 40)
    if (name === "") throw sorry("Type your name first.")
    const who = await whoIs(ctx, key)
    if (app.guarded === true && who.user === null) throw sorry("Sign in to join this one.")
    const guestHash = who.user === null ? who.device : userHash(who.user)
    // The maker's apps go to their account the first time they come in signed in.
    if (who.user !== null && app.ownerId === undefined && app.ownerHash === who.device) await claimDevice(ctx, { device: who.device, user: who.user })
    // Someone who joined with only a name and signs in now stays the same person here, with everything they added. Another
    // name on the same device is another person.
    const before = await deviceMember(ctx, app, who)
    const same = before !== null && before.name.toLowerCase() === name.toLowerCase()
    const me = await memberOf(ctx, app, who) ?? (same ? before : null)
    if (me !== null) {
      await ctx.db.patch(me._id, { name, guestHash })
      return null
    }
    if (!(await limits.limit(ctx, "join", { key: app._id })).ok) throw sorry("Lots of people are joining. Try again in a moment.")
    const counts = await countsOf(ctx, app._id)
    if (counts.members >= MAX_MEMBERS) throw sorry("This one is full.")
    await ctx.db.insert("members", { appId: app._id, guestHash, name })
    await ctx.db.patch(counts._id, { members: counts.members + 1 })
    return null
  }
})

/** Opens the live line between the phones in an app, for what moves too fast to be saved. pecu.app's front checks it. */
export const liveTicket = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.union(v.null(), v.object({ url: v.string() })),
  handler: async (ctx, { slug, key }) => {
    const app = await liveApp(ctx, slug)
    const me = app === null ? null : await memberOf(ctx, app, await whoIs(ctx, key))
    const secret = process.env.PECU_EDGE_SECRET
    if (app === null || me === null || secret === undefined) return null
    if (!(await limits.limit(ctx, "live", { key: me._id })).ok) return null
    // The app's own id is only used by one deployment, so a test never meets the real thing.
    const body = btoa(JSON.stringify({ room: app._id, id: me._id, until: Date.now() + 60_000 }))
    const text = new TextEncoder()
    const signer = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    const mark = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", signer, text.encode(`live:${body}`))), (byte) => byte.toString(16).padStart(2, "0")).join("")
    const site = (process.env.PECU_EDGE_URL ?? "https://pecu.app").replace(/^http/, "ws")
    return { url: `${site}/_live?ticket=${encodeURIComponent(`${body}.${mark}`)}` }
  }
})

export const write = mutation({
  args: {
    slug: v.string(),
    key: v.string(),
    op: v.union(
      v.object({ kind: v.literal("set"), table: v.string(), id: v.string(), data: v.any() }),
      v.object({ kind: v.literal("patch"), table: v.string(), id: v.string(), data: v.any() }),
      v.object({ kind: v.literal("remove"), table: v.string(), id: v.string() })
    )
  },
  returns: v.null(),
  handler: async (ctx, { slug, key, op }) => {
    const app = await liveApp(ctx, slug)
    const me = app === null ? null : await memberOf(ctx, app, await whoIs(ctx, key))
    if (app === null || me === null) throw sorry("Join first.")
    if (!(await limits.limit(ctx, "write", { key: me._id })).ok) throw sorry("Slow down a little.")
    if (op.id.length > 200 || op.table.length > 60) throw sorry("That couldn't be saved.")
    await touch(ctx, app._id)
    const row = await ctx.db.query("rows").withIndex("by_app_rid", (q) => q.eq("appId", app._id).eq("rid", op.id)).unique()
    if (op.kind === "remove") {
      if (row !== null) {
        const counts = await countsOf(ctx, app._id)
        await missPhotos(ctx, row.data, null)
        await ctx.db.delete(row._id)
        await ctx.db.patch(counts._id, { rows: Math.max(0, counts.rows - 1) })
      }
      return null
    }
    if (typeof op.data !== "object" || op.data === null || Array.isArray(op.data) || jsonBytes(op.data) === null) throw sorry("That couldn't be saved.")
    const data = op.kind === "patch" && row !== null ? { ...row.data, ...op.data } : op.data
    if ((jsonBytes(data) ?? Infinity) > MAX_ROW_BYTES) throw sorry("That's too long to save.")
    if (row !== null) {
      await missPhotos(ctx, row.data, data)
      await ctx.db.patch(row._id, { data })
      return null
    }
    if (op.kind === "patch") return null
    const counts = await countsOf(ctx, app._id)
    if (counts.rows >= MAX_ROWS) throw sorry("This one is full. Remove something first.")
    await ctx.db.patch(counts._id, { rows: counts.rows + 1 })
    await ctx.db.insert("rows", { appId: app._id, rid: op.id, table: op.table, data, by: me._id, byName: me.name, at: Date.now() })
    return null
  }
})
