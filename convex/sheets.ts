import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, internalAction, internalMutation, internalQuery, mutation, type MutationCtx, query } from "./_generated/server"
import { type Holder, Lost, must, request } from "./composio"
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

const sheetOf = (ctx: MutationCtx, appId: Id<"apps">) => ctx.db.query("sheets").withIndex("by_app", (q) => q.eq("appId", appId)).unique()

/** Called after each write in an app. Costs one small read where there is no sheet. */
export const touch = async (ctx: MutationCtx, appId: Id<"apps">) => {
  const sheet = await sheetOf(ctx, appId)
  if (sheet === null || sheet.stopped || sheet.coming) return
  await ctx.db.patch(sheet._id, { coming: true })
  await ctx.scheduler.runAfter(SOON, internal.sheets.fill, { id: sheet._id })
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
    return await ctx.db.insert("sheets", { appId, userId: user, ...sheet, tabs: [], stopped: false, coming: true })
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

/** Everything for one filling. From here on a new write asks for the next one. */
export const take = internalMutation({
  args: { id: v.id("sheets") },
  returns: v.any(),
  handler: async (ctx, { id }) => {
    const sheet = await ctx.db.get(id)
    const app = sheet === null ? null : await ctx.db.get(sheet.appId)
    if (sheet === null || app === null || sheet.stopped || app.expiresAt <= Date.now()) return null
    if (!(await limits.limit(ctx, "accountEveryone", { count: 2 })).ok) {
      // Later, not never.
      await ctx.scheduler.runAfter(30 * 60_000, internal.sheets.fill, { id })
      return null
    }
    // It is its maker's account, and only while it is their app.
    const connection = app.ownerId !== sheet.userId ? undefined
      : (await ctx.db.query("connections").withIndex("by_user", (q) => q.eq("userId", sheet.userId)).take(50)).find((one) => one.app === "googledrive" && one.on)
    if (connection === undefined) {
      await ctx.db.patch(id, { stopped: true, coming: false })
      return null
    }
    await ctx.db.patch(id, { coming: false })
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

export const fill = internalAction({
  args: { id: v.id("sheets") },
  returns: v.null(),
  handler: async (ctx, { id }): Promise<null> => {
    const job: { sheet: Doc<"sheets">; holder: Holder; rows: Parameters<typeof tablesOf>[0]; people: Parameters<typeof tablesOf>[1] } | null = await ctx.runMutation(internal.sheets.take, { id })
    if (job === null) return null
    const { holder, people, rows, sheet } = job
    try {
      const tables = tablesOf(rows, people, sheet.zone)
      const fresh = tables.map((table) => table.name).filter((name) => !sheet.tabs.includes(name))
      if (fresh.length > 0) {
        await must(holder, "POST", `${SHEETS}/${sheet.spreadsheet}:batchUpdate`, {
          // A new spreadsheet comes with one tab, which becomes the first table's.
          json: { requests: fresh.map((title, at) => at === 0 && sheet.tabs.length === 0
            ? { updateSheetProperties: { properties: { sheetId: 0, title, gridProperties: { frozenRowCount: 1 } }, fields: "title,gridProperties.frozenRowCount" } }
            : { addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }) }
        }).catch(async (error) => {
          // Two fillings at once can both want the same tab. It is there, which is what matters.
          const { data } = await request(holder, "GET", `${SHEETS}/${sheet.spreadsheet}?fields=sheets.properties.title`)
          const there = new Set([data?.sheets ?? []].flat().map((one: any) => one?.properties?.title))
          if (!fresh.every((name) => there.has(name))) throw error
        })
        await ctx.runMutation(internal.sheets.hasTabs, { id, tabs: [...sheet.tabs, ...fresh] })
      }
      const tabs = [...new Set([...sheet.tabs, ...fresh])]
      if (tabs.length > 0) {
        await must(holder, "POST", `${SHEETS}/${sheet.spreadsheet}/values:batchClear`, { json: { ranges: tabs.map(quoted) } })
        // RAW: what someone typed is never taken for a formula.
        if (tables.length > 0) await must(holder, "POST", `${SHEETS}/${sheet.spreadsheet}/values:batchUpdate`, { json: { valueInputOption: "RAW", data: tables.map((table) => ({ range: `${quoted(table.name)}!A1`, values: table.values })) } })
      }
    } catch (error) {
      // Deleted in Drive, or no longer allowed. The app goes on without it, and its maker sees that it stopped.
      await ctx.runMutation(internal.sheets.halt, { id })
      if (!(error instanceof Lost)) await report("SheetStopped", { where: "sheets" })
    }
    return null
  }
})

export const hasTabs = internalMutation({
  args: { id: v.id("sheets"), tabs: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { id, tabs }) => {
    if (await ctx.db.get(id) !== null) await ctx.db.patch(id, { tabs })
    return null
  }
})

export const halt = internalMutation({
  args: { id: v.id("sheets") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id) !== null) await ctx.db.patch(id, { stopped: true, coming: false })
    return null
  }
})
