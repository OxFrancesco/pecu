import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, internalAction, internalMutation, internalQuery, mutation, type MutationCtx, query } from "./_generated/server"
import { Failed, type Holder, Lost, must } from "./composio"
import { using } from "./connections"
import { isOwner, liveApp, MAX_MEMBERS, MAX_ROWS, NEVER, ownedApp, sorry, whoIs } from "./lib"
import { limits } from "./limits"
import { report } from "./report"
import { tablesOf } from "../shared/sheet"

// An app's data in a sheet in its maker's Drive, a tab for each table. It is written again a moment after something changes, whole:
// that is one request however much changed, and nothing can drift apart.

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets"
/** People tick several things in a row, and each of them would be a request. */
const SOON = Number(process.env.PECU_SHEET_WAIT ?? 12_000)

/** One filling takes seconds. One that broke off halfway is forgotten after this. */
const LONGEST = 5 * 60_000

const sheetOf = (ctx: MutationCtx, appId: Id<"apps">) => ctx.db.query("sheets").withIndex("by_app", (q) => q.eq("appId", appId)).unique()

/** The next filling, and never two at once: an older one that is slow would land on top of a newer one. */
const fillIn = async (ctx: MutationCtx, id: Id<"sheets">, wait: number) => {
  await ctx.db.patch(id, { busyUntil: Date.now() + wait + LONGEST, again: false })
  await ctx.scheduler.runAfter(wait, internal.sheets.fill, { id })
}

/** Called after each write in an app. Costs one small read where there is no sheet. */
export const touch = async (ctx: MutationCtx, appId: Id<"apps">) => {
  const sheet = await sheetOf(ctx, appId)
  if (sheet === null || sheet.stopped) return
  if (sheet.busyUntil < Date.now()) await fillIn(ctx, sheet._id, SOON)
  else if (!sheet.again) await ctx.db.patch(sheet._id, { again: true })
}

export const mine = query({
  args: { slug: v.string(), key: v.string() },
  returns: v.union(v.null(), v.object({ url: v.string(), stopped: v.boolean() })),
  handler: async (ctx, { slug, key }) => {
    const app = await liveApp(ctx, slug)
    if (app === null || !isOwner(app, await whoIs(ctx, key))) return null
    const sheet = await ctx.db.query("sheets").withIndex("by_app", (q) => q.eq("appId", app._id)).unique()
    return sheet === null ? null : { url: sheet.url, stopped: sheet.stopped }
  }
})

export const mayStart = internalQuery({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    await ownedApp(ctx, slug, key)
    return null
  }
})

export const start = action({
  args: { slug: v.string(), key: v.string(), zone: v.string() },
  returns: v.string(),
  handler: async (ctx, { slug, key, zone }): Promise<string> => {
    await ctx.runQuery(internal.sheets.mayStart, { slug, key })
    const seat: Holder & { appId: Id<"apps">; title: string } = await ctx.runMutation(internal.connections.forAsk, { slug, key, app: "googledrive", calls: 1 })
    const holder = { user: seat.user, account: seat.account }
    const made = await using(ctx, "googledrive", holder, () => must(holder, "POST", `${SHEETS}?fields=spreadsheetId,spreadsheetUrl`, { json: { properties: { title: seat.title || "Pecu" }, sheets: [{ properties: { sheetId: 0, title: "Data" } }] } }))
    const url = String(made.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${made.spreadsheetId}/edit`)
    const id = await ctx.runMutation(internal.sheets.begun, { appId: seat.appId, user: seat.user as Id<"users">, spreadsheet: String(made.spreadsheetId), url, zone: zone.slice(0, 60) })
    await ctx.runAction(internal.sheets.fill, { id })
    return url
  }
})

export const begun = internalMutation({
  args: { appId: v.id("apps"), user: v.id("users"), spreadsheet: v.string(), url: v.string(), zone: v.string() },
  returns: v.id("sheets"),
  handler: async (ctx, { appId, user, ...sheet }) => {
    const old = await sheetOf(ctx, appId)
    if (old !== null) await ctx.db.delete(old._id)
    return await ctx.db.insert("sheets", { appId, userId: user, ...sheet, tabs: [], stopped: false, busyUntil: Date.now() + LONGEST, again: false, tries: 0 })
  }
})

export const stop = mutation({
  args: { slug: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key }) => {
    const app = await ownedApp(ctx, slug, key)
    const sheet = await sheetOf(ctx, app._id)
    if (sheet !== null) await ctx.db.delete(sheet._id)
    return null
  }
})

/** Everything for one filling. */
export const take = internalMutation({
  args: { id: v.id("sheets") },
  returns: v.any(),
  handler: async (ctx, { id }) => {
    const sheet = await ctx.db.get(id)
    if (sheet === null || sheet.stopped) return null
    const app = await ctx.db.get(sheet.appId)
    if (app === null || app.expiresAt <= Date.now()) {
      // Deleted. When its maker puts it back, the next write fills it again.
      await ctx.db.patch(id, { busyUntil: 0, again: false })
      return null
    }
    const own = await limits.limit(ctx, "sheetFill", { key: sheet.appId })
    if (!own.ok || !(await limits.limit(ctx, "sheetDay", { key: sheet.userId })).ok || !(await limits.limit(ctx, "accountEveryone", { count: 1 })).ok) {
      // Later, not never.
      await fillIn(ctx, id, own.ok ? 30 * 60_000 : Math.max(SOON, own.retryAfter ?? 0))
      return null
    }
    // It is its maker's account, and only while it is their app.
    const connection = app.ownerId !== sheet.userId ? undefined
      : (await ctx.db.query("connections").withIndex("by_user", (q) => q.eq("userId", sheet.userId)).take(50)).find((one) => one.app === "googledrive" && one.on)
    if (connection === undefined) {
      await ctx.db.patch(id, { stopped: true })
      return null
    }
    // What is written from here on isn't in this one.
    await ctx.db.patch(id, { busyUntil: Date.now() + LONGEST, again: false })
    const rows = await ctx.db.query("rows").withIndex("by_app_at", (q) => q.eq("appId", app._id)).take(MAX_ROWS)
    const members = await ctx.db.query("members").withIndex("by_app", (q) => q.eq("appId", app._id)).take(MAX_MEMBERS)
    return {
      sheet, holder: { user: sheet.userId, account: connection.account },
      rows: rows.map((row) => ({ id: row.rid, table: row.table, data: row.data, byName: row.byName, at: row.at })),
      people: members.map((member) => ({ id: member._id, name: member.name }))
    }
  }
})

const quoted = (tab: string) => `'${tab.replaceAll("'", "''")}'`

type Tabs = Doc<"sheets">["tabs"]
interface Job {
  readonly sheet: Doc<"sheets">
  readonly holder: Holder
  readonly rows: Parameters<typeof tablesOf>[0]
  readonly people: Parameters<typeof tablesOf>[1]
}

/** Writes every table to its tab in one request, over what was there. Nothing is ever emptied first, so a failure leaves the sheet as it was. */
const write = async ({ holder, people, rows, sheet }: Job, known: Tabs): Promise<Tabs> => {
  const at = `${SHEETS}/${sheet.spreadsheet}`
  const tables = tablesOf(rows, people, sheet.zone)
  const fresh = tables.map((table) => table.name).filter((name) => !known.some((tab) => tab.name === name))
  if (fresh.length > 0) {
    await must(holder, "POST", `${at}:batchUpdate`, {
      // A new spreadsheet comes with one tab, which becomes the first table's.
      json: { requests: fresh.map((title, place) => place === 0 && sheet.tabs.length === 0
        ? { updateSheetProperties: { properties: { sheetId: 0, title, gridProperties: { frozenRowCount: 1 } }, fields: "title,gridProperties.frozenRowCount" } }
        : { addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }) }
    })
  }
  const all = [...known, ...fresh.map((name) => ({ name, rows: 0, columns: 0 }))].map((tab) => {
    const values = tables.find((table) => table.name === tab.name)?.values ?? []
    return { tab, values, rows: values.length, columns: values[0]?.length ?? 0 }
  })
  // As far as it was filled before, what isn't there any more is written over with nothing.
  const data = all.map(({ tab, values, rows, columns }) => ({
    range: `${quoted(tab.name)}!A1`,
    values: Array.from({ length: Math.max(rows, tab.rows) }, (_, row) => Array.from({ length: Math.max(columns, tab.columns) }, (_, column) => values[row]?.[column] ?? ""))
  })).filter((one) => one.values.length > 0)
  // RAW: what someone typed is never taken for a formula.
  if (data.length > 0) await must(holder, "POST", `${at}/values:batchUpdate`, { json: { valueInputOption: "RAW", data } })
  return all.map(({ tab, rows, columns }) => ({ name: tab.name, rows, columns }))
}

export const fill = internalAction({
  args: { id: v.id("sheets") },
  returns: v.null(),
  handler: async (ctx, { id }): Promise<null> => {
    const job: Job | null = await ctx.runMutation(internal.sheets.take, { id })
    if (job === null) return null
    const { holder, sheet } = job
    try {
      const tabs = await write(job, sheet.tabs).catch(async (error: unknown) => {
        if (!(error instanceof Failed) || !error.theirs || error.status !== 400) throw error
        // They renamed or removed a tab, or one was made and nobody heard. Only the ones that are there count.
        const found = await must(holder, "GET", `${SHEETS}/${sheet.spreadsheet}?fields=sheets.properties.title`)
        const there = [found?.sheets ?? []].flat().map((one: any) => String(one?.properties?.title ?? ""))
        const names = tablesOf(job.rows, job.people, sheet.zone).map((table) => table.name)
        const known = there.filter((name) => names.includes(name) || sheet.tabs.some((tab) => tab.name === name))
        return await write({ ...job, sheet: { ...sheet, tabs: [{ name: "", rows: 0, columns: 0 }] } }, known.map((name) => sheet.tabs.find((tab) => tab.name === name) ?? { name, rows: 0, columns: 0 }))
      })
      await ctx.runMutation(internal.sheets.filled, { id, tabs })
    } catch (error) {
      // Deleted in Drive, or no longer allowed. Anything else may be over in a minute.
      const gone = error instanceof Lost || (error instanceof Failed && error.theirs && [403, 404, 410].includes(error.status))
      if (await ctx.runMutation(internal.sheets.wentWrong, { id, gone })) await report("SheetStopped", { where: "sheets", gone: String(gone) })
    }
    return null
  }
})

export const filled = internalMutation({
  args: { id: v.id("sheets"), tabs: v.array(v.object({ name: v.string(), rows: v.number(), columns: v.number() })) },
  returns: v.null(),
  handler: async (ctx, { id, tabs }) => {
    const sheet = await ctx.db.get(id)
    if (sheet === null) return null
    await ctx.db.patch(id, { tabs, tries: 0, busyUntil: 0 })
    if (sheet.again) await fillIn(ctx, id, SOON)
    return null
  }
})

/** Tries again a few times over some hours, and then stops. True when it stopped: the app goes on without it, and its maker sees that. */
export const wentWrong = internalMutation({
  args: { id: v.id("sheets"), gone: v.boolean() },
  returns: v.boolean(),
  handler: async (ctx, { id, gone }) => {
    const sheet = await ctx.db.get(id)
    if (sheet === null || sheet.stopped) return false
    if (gone || sheet.tries >= 5) {
      await ctx.db.patch(id, { stopped: true, busyUntil: 0 })
      return true
    }
    await fillIn(ctx, id, 60_000 * 4 ** sheet.tries)
    await ctx.db.patch(id, { tries: sheet.tries + 1 })
    return false
  }
})
