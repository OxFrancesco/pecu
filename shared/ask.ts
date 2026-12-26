import { Option, Schema } from "effect"

// What a generated app may ask Pecu for. The app has no network, so the page around it does the work. Apps are written by a model, so
// nothing they ask is taken as it comes: whatever doesn't fit here is never done.

/** Someone's own account at another company, which they connect themselves. */
export const ACCOUNT_APPS = ["googlecalendar", "googledrive", "splitwise"] as const
export type AccountApp = typeof ACCOUNT_APPS[number]
export const ACCOUNT_NAMES: Record<AccountApp, string> = { googlecalendar: "Google Calendar", googledrive: "Google Drive", splitwise: "Splitwise" }

export const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

const text = (most: number) => Schema.String.check(Schema.isMaxLength(most))
const said = (most: number) => Schema.String.check(Schema.isMaxLength(most), Schema.isPattern(/\S/))
const day = Schema.String.check(Schema.isPattern(DAY))
const time = Schema.String.check(Schema.isPattern(TIME))
const orNone = Schema.Union([Schema.Literal(""), time])

/** Everyone who had a part in a bill, in cents. */
const Share = Schema.Struct({ person: text(80), name: said(60), cents: Schema.Number })

/** What someone has to agree to first, on a panel of Pecu's own. */
export const Ask = Schema.Union([
  /** `time` is "" for a whole day. */
  Schema.TaggedStruct("calendar", { title: said(120), day, time: orNone, minutes: Schema.Number, place: text(200), notes: text(500) }),
  Schema.TaggedStruct("busy", { from: day, to: day }),
  Schema.TaggedStruct("splitwise", { title: said(120), currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)), paidBy: text(80), shares: Schema.Array(Share) }),
  Schema.TaggedStruct("album", { title: said(120), photos: Schema.Array(text(80)) }),
  Schema.TaggedStruct("remind", { text: said(140), day, time }),
  Schema.TaggedStruct("place", { id: text(200), name: said(120), address: text(200) }),
  /** Not from an app: its maker sends what is in it to a sheet. */
  Schema.TaggedStruct("sheet", {})
])
export type Ask = typeof Ask.Type
export type AskOf<Kind extends Ask["_tag"]> = Extract<Ask, { readonly _tag: Kind }>

/** The account something needs, or null when it needs none. */
export const accountFor = (ask: Ask): AccountApp | null =>
  ask._tag === "calendar" || ask._tag === "busy" ? "googlecalendar" : ask._tag === "album" || ask._tag === "sheet" ? "googledrive" : ask._tag === "splitwise" ? "splitwise" : null

export const MOST_PHOTOS = 40
export const MOST_MINUTES = 14 * 24 * 60
/** How many days of someone's calendar one question covers. */
export const MOST_DAYS = 31

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
/** A day that is there: the 31st of April isn't. */
const isReal = (value: string) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

const decode = Schema.decodeUnknownOption(Ask)

/** What an app asks for, or null when it makes no sense. `sheet` is never an app's to ask. */
export const readAsk = (what: unknown, input: unknown): Ask | null => {
  if (typeof what !== "string" || what === "sheet" || typeof input !== "object" || input === null) return null
  const ask = Option.getOrNull(decode({ ...input, _tag: what }))
  if (ask === null) return null
  switch (ask._tag) {
    case "calendar": return isReal(ask.day) && Number.isInteger(ask.minutes) && ask.minutes > 0 && ask.minutes <= MOST_MINUTES ? ask : null
    case "busy": return isReal(ask.from) && isReal(ask.to) && ask.to >= ask.from && daysBetween(ask.from, ask.to) < MOST_DAYS ? ask : null
    case "remind": return isReal(ask.day) ? ask : null
    case "album": return ask.photos.length > 0 ? { ...ask, photos: [...new Set(ask.photos)].slice(0, MOST_PHOTOS) } : null
    case "splitwise": {
      const shares = ask.shares.filter((share) => share.cents > 0)
      return shares.length > 0 && shares.length <= 50 && shares.every((share) => Number.isSafeInteger(share.cents) && share.cents < 1e9) ? { ...ask, shares } : null
    }
    default: return ask
  }
}

/** What a page on the web says, as far as the app asked. */
export const LinkPage = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  /** Such as "giallozafferano.com". */
  site: Schema.String,
  about: Schema.String,
  /** What the app wanted found, one thing in each. */
  list: Schema.Array(Schema.String)
})
export type LinkPage = typeof LinkPage.Type

export const Place = Schema.Struct({ id: Schema.String, name: Schema.String, address: Schema.String })
export type Place = typeof Place.Type

/** When someone has something in their calendar, in the time of their phone. */
export const Busy = Schema.Struct({ day: Schema.String, from: Schema.String, to: Schema.String })
export type Busy = typeof Busy.Type

/** An address someone pasted, or null when there is none in it. What they copied often has words around it. */
export const addressIn = (typed: string): string | null => {
  const found = /https?:\/\/\S+/i.exec(typed)?.[0] ?? (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(typed.trim()) ? `https://${typed.trim()}` : null)
  if (found === null || found.length > 2000 || !URL.canParse(found)) return null
  const url = new URL(found)
  // Only what anyone could open: no machine by its number, and no names from inside someone's network.
  if (url.username !== "" || url.password !== "" || url.port !== "" || !/\.[a-z][a-z0-9-]*$/i.test(url.hostname) || /\.(local|internal|localhost|home|lan)$/i.test(url.hostname)) return null
  return url.href
}
