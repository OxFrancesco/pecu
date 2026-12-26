import { v } from "convex/values"
import { MOST_DAYS, MOST_PHOTOS, readAsk } from "../shared/ask"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { action, type ActionCtx, internalQuery } from "./_generated/server"
import { Failed, type Holder, must, request } from "./composio"
import { using } from "./connections"
import { sorry } from "./lib"

// What someone said yes to on Pecu's own panel, done in their own account.

const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
const DRIVE = "https://www.googleapis.com/drive/v3/files"
const SPLITWISE = "https://secure.splitwise.com/api/v3.0"

interface Seat extends Holder {
  readonly appId: Id<"apps">
  readonly title: string
}
const seat = async (ctx: ActionCtx, who: { readonly slug: string; readonly key: string }, app: Doc<"connections">["app"], calls: number): Promise<Seat> =>
  ctx.runMutation(internal.connections.forAsk, { slug: who.slug, key: who.key, app, calls })

const isZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone })
    return zone.length < 60
  } catch {
    return false
  }
}
const zoneOf = (zone: string) => isZone(zone) ? zone : "UTC"

/** So many minutes after a day and time, on the clock on the wall. */
const later = (day: string, time: string, minutes: number) => new Date(Date.parse(`${day}T${time}:00Z`) + minutes * 60_000).toISOString().slice(0, 19)
const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** Google lets us name an event, in letters it allows. The same thing from the same app has the same name, so a second yes makes no second event. */
const nameOf = async (parts: ReadonlyArray<string>) => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts))))
  return `pecu${Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("")}`.replaceAll(/[^a-v0-9]/g, "")
}

export const calendar = action({
  args: { slug: v.string(), key: v.string(), zone: v.string(), title: v.string(), day: v.string(), time: v.string(), minutes: v.number(), place: v.string(), notes: v.string() },
  returns: v.null(),
  handler: async (ctx, { slug, key, zone, ...event }): Promise<null> => {
    const ask = readAsk("calendar", event)
    if (ask?._tag !== "calendar") throw sorry(COPY.connect.failed)
    const holder = await seat(ctx, { slug, key }, "googlecalendar", 2)
    const timeZone = zoneOf(zone)
    const body = {
      summary: ask.title, status: "confirmed",
      ...(ask.place === "" ? {} : { location: ask.place }),
      description: [ask.notes, `${process.env.SITE_URL ?? "https://pecu.app"}/a/${slug}`].filter((line) => line !== "").join("\n\n"),
      ...(ask.time === ""
        ? { start: { date: ask.day }, end: { date: nextDay(ask.day) } }
        : { start: { dateTime: `${ask.day}T${ask.time}:00`, timeZone }, end: { dateTime: later(ask.day, ask.time, ask.minutes), timeZone } })
    }
    const id = await nameOf([holder.appId, holder.user, ask.title, ask.day, ask.time])
    await using(ctx, "googlecalendar", holder, async () => {
      const { status } = await request(holder, "POST", CALENDAR, { json: { id, ...body } })
      // It is there already, or was and they threw it away: now it is there as it should be.
      if (status === 409) await must(holder, "PATCH", `${CALENDAR}/${id}`, { json: body })
      else if (status < 200 || status >= 300) throw new Failed(status, true)
    })
    return null
  }
})

/** When they have something on, and never what it is: that is dropped here. */
export const busy = action({
  args: { slug: v.string(), key: v.string(), zone: v.string(), from: v.string(), to: v.string() },
  returns: v.array(v.object({ day: v.string(), from: v.string(), to: v.string() })),
  handler: async (ctx, { slug, key, zone, from, to }) => {
    const ask = readAsk("busy", { from, to })
    if (ask?._tag !== "busy") throw sorry(COPY.connect.failed)
    const holder = await seat(ctx, { slug, key }, "googlecalendar", 1)
    const timeZone = zoneOf(zone)
    // A day on either side, because Google wants a moment and the phone's midnight is somewhere else. What is too much falls out below.
    const search = new URLSearchParams({
      singleEvents: "true", orderBy: "startTime", maxResults: "400", timeZone, fields: "items(start,end,status,transparency,eventType)",
      timeMin: new Date(Date.parse(`${ask.from}T00:00:00Z`) - 86_400_000).toISOString(), timeMax: new Date(Date.parse(`${ask.to}T00:00:00Z`) + 2 * 86_400_000).toISOString()
    })
    const found: any = await using(ctx, "googlecalendar", holder, () => must(holder, "GET", `${CALENDAR}?${search}`))
    const blocks: Array<{ day: string; from: string; to: string }> = []
    for (const one of [found?.items ?? []].flat()) {
      if (one?.status === "cancelled" || one?.transparency === "transparent" || one?.eventType === "workingLocation") continue
      const start = String(one?.start?.dateTime ?? `${one?.start?.date ?? ""}T00:00`)
      const end = String(one?.end?.dateTime ?? `${one?.end?.date ?? ""}T00:00`)
      let day = start.slice(0, 10)
      const last = end.slice(0, 10)
      for (let days = 0; days <= MOST_DAYS + 3 && day <= last && /^\d{4}-\d\d-\d\d$/.test(day); days++, day = nextDay(day)) {
        const block = { day, from: day === start.slice(0, 10) ? start.slice(11, 16) : "00:00", to: day === last ? end.slice(11, 16) : "24:00" }
        if (block.from < block.to && day >= ask.from && day <= ask.to) blocks.push(block)
      }
    }
    return blocks.slice(0, 400)
  }
})

export const photoFiles = internalQuery({
  args: { appId: v.id("apps"), photos: v.array(v.string()) },
  returns: v.array(v.object({ url: v.string(), by: v.string(), at: v.number() })),
  handler: async (ctx, { appId, photos }) => {
    const files = []
    for (const photo of photos.slice(0, MOST_PHOTOS)) {
      const id = ctx.db.normalizeId("photos", photo)
      const row = id === null ? null : await ctx.db.get(id)
      // Another app's photo is nobody's business here.
      if (row === null || row.appId !== appId) continue
      const url = await ctx.storage.getUrl(row.file)
      if (url !== null) files.push({ url, by: (await ctx.db.get(row.by))?.name ?? "", at: row._creationTime })
    }
    return files
  }
})

/** Puts photos from an app in a new folder in someone's Drive. */
export const album = action({
  args: { slug: v.string(), key: v.string(), title: v.string(), photos: v.array(v.string()) },
  returns: v.object({ url: v.string(), saved: v.number(), missed: v.number() }),
  handler: async (ctx, { slug, key, title, photos }) => {
    const ask = readAsk("album", { title, photos })
    if (ask?._tag !== "album") throw sorry(COPY.connect.failed)
    const holder = await seat(ctx, { slug, key }, "googledrive", 1)
    const files: ReadonlyArray<{ url: string; by: string; at: number }> = await ctx.runQuery(internal.doing.photoFiles, { appId: holder.appId, photos: [...ask.photos] })
    if (files.length === 0) throw sorry(COPY.connect.noPhotos)
    await ctx.runMutation(internal.connections.count, { user: holder.user as Id<"users">, calls: files.length * 2 })
    return await using(ctx, "googledrive", holder, async () => {
      const folder = await must(holder, "POST", `${DRIVE}?fields=id,webViewLink`, { json: { name: ask.title, mimeType: "application/vnd.google-apps.folder" } })
      let saved = 0
      const left = files.map((file, at) => ({ ...file, name: `${String(at + 1).padStart(2, "0")}${file.by === "" ? "" : ` ${file.by.replaceAll(/[\\/:*?"<>|]/g, "")}`}.jpg` }))
      const work = async () => {
        for (let file = left.shift(); file !== undefined; file = left.shift()) {
          try {
            const made = await must(holder, "POST", `${DRIVE}?fields=id`, { json: { name: file.name, parents: [folder.id], mimeType: "image/jpeg", createdTime: new Date(file.at).toISOString() } })
            await must(holder, "PATCH", `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(made.id)}?uploadType=media&fields=id`, { file: file.url, type: "image/jpeg" })
            saved++
          } catch {
            // The others still go. How many didn't is said at the end.
          }
        }
      }
      await Promise.all(Array.from({ length: 4 }, work))
      if (saved === 0) throw sorry(COPY.connect.failed)
      return { url: String(folder.webViewLink ?? `https://drive.google.com/drive/folders/${folder.id}`), saved, missed: files.length - saved }
    })
  }
})

const nameIn = (person: any) => [person?.first_name, person?.last_name].filter((part) => typeof part === "string" && part !== "").join(" ").slice(0, 80)

/** Someone's groups at Splitwise with who is in them. */
export const groups = action({
  args: { slug: v.string(), key: v.string() },
  returns: v.object({ me: v.string(), groups: v.array(v.object({ id: v.string(), name: v.string(), people: v.array(v.object({ id: v.string(), name: v.string() })) })) }),
  handler: async (ctx, who) => {
    const holder = await seat(ctx, who, "splitwise", 2)
    const [me, found] = await using(ctx, "splitwise", holder, () => Promise.all([must(holder, "GET", `${SPLITWISE}/get_current_user`), must(holder, "GET", `${SPLITWISE}/get_groups`)]))
    return {
      me: String(me?.user?.id ?? ""),
      // Group 0 is what isn't in any group.
      groups: [found?.groups ?? []].flat().filter((group: any) => Number(group?.id) > 0 && [group.members ?? []].flat().length > 1).slice(0, 50).map((group: any) => ({
        id: String(group.id), name: String(group.name ?? "").slice(0, 80),
        people: [group.members].flat().slice(0, 60).map((person: any) => ({ id: String(person.id), name: nameIn(person) }))
      }))
    }
  }
})

const money = (cents: number) => (cents / 100).toFixed(2)

export const splitwise = action({
  args: {
    slug: v.string(), key: v.string(), group: v.string(), title: v.string(), currency: v.string(), paidBy: v.string(),
    /** By their ids at Splitwise. */
    shares: v.array(v.object({ person: v.string(), cents: v.number() }))
  },
  returns: v.null(),
  handler: async (ctx, { slug, key, group, title, currency, paidBy, shares }): Promise<null> => {
    const ask = readAsk("splitwise", { title, currency, paidBy, shares: shares.map((share) => ({ ...share, name: "x" })) })
    if (ask?._tag !== "splitwise" || ![group, paidBy, ...shares.map(({ person }) => person)].every((id) => /^\d{1,20}$/.test(id))) throw sorry(COPY.connect.failed)
    const holder = await seat(ctx, { slug, key }, "splitwise", 1)
    // Two people here can be one there.
    const owed = new Map<string, number>([[paidBy, 0]])
    for (const { person, cents } of ask.shares) owed.set(person, (owed.get(person) ?? 0) + cents)
    const cost = [...owed.values()].reduce((sum, cents) => sum + cents, 0)
    const body: Record<string, unknown> = { cost: money(cost), description: ask.title, currency_code: ask.currency, group_id: Number(group), split_equally: false }
    ;[...owed].forEach(([person, cents], at) => {
      body[`users__${at}__user_id`] = Number(person)
      body[`users__${at}__paid_share`] = money(person === paidBy ? cost : 0)
      body[`users__${at}__owed_share`] = money(cents)
    })
    const answer = await using(ctx, "splitwise", holder, () => must(holder, "POST", `${SPLITWISE}/create_expense`, { json: body }).catch((error: unknown) => {
      // It may be there all the same, and a second try would make a second bill.
      throw error instanceof Failed && (error.status === 0 || error.status >= 500) ? sorry(COPY.connect.splitwise.unsure) : error
    }))
    // Splitwise says 200 and then what was wrong.
    if (Object.keys(answer?.errors ?? {}).length > 0) throw sorry(COPY.connect.failed)
    return null
  }
})
