import { ConvexError } from "convex/values"
import { COPY } from "../shared/copy"
import type { AccountApp } from "../shared/ask"
import { sorry } from "./lib"
import { report } from "./report"

// Composio holds the keys to people's Google and Splitwise accounts and passes our requests on with them. Pecu never sees a key: it
// knows only Composio's name for a connection. Each connection may do as little as possible: events in a calendar, and only the
// files Pecu itself made in a Drive.

const HOST = process.env.COMPOSIO_HOST ?? "https://backend.composio.dev"
const API = `${HOST}/api/v3.1`

const headers = () => {
  const key = process.env.COMPOSIO_API_KEY
  if (!key) throw sorry(COPY.connect.off)
  return { "x-api-key": key, "content-type": "application/json" }
}

/** Composio's name for how people sign in to each, made once with `scripts/composio-setup.ts`. */
const setups = (): Record<AccountApp, string | undefined> => ({
  googlecalendar: process.env.COMPOSIO_CALENDAR,
  googledrive: process.env.COMPOSIO_DRIVE,
  splitwise: process.env.COMPOSIO_SPLITWISE
})

/**
 * It didn't work. `status` is what was answered, or 0 when nothing was: then it may still have been done. `theirs`: Google or
 * Splitwise said it, and not Composio.
 */
export class Failed extends Error {
  constructor(readonly status: number, readonly theirs = false) {
    super(`Composio ${status}`)
  }
}
/** For Sentry only where and which status: never what was sent, which is what people typed. */
const failed = async (where: string, status: number, theirs = false) => {
  await report("ComposioFailed", { where, status: String(status) })
  return new Failed(status, theirs)
}
/** Says a failure in words for the person who is waiting. */
export const inWords = async <A>(work: () => Promise<A>): Promise<A> => {
  try {
    return await work()
  } catch (error) {
    throw error instanceof Failed ? sorry(COPY.connect.failed) : error
  }
}

const ask = async (where: string, method: string, path: string, body?: unknown): Promise<{ readonly status: number; readonly data: any }> => {
  const answer = await fetch(`${API}${path}`, {
    method, headers: headers(), ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(40_000)
  }).catch((error: unknown) => error instanceof ConvexError ? Promise.reject(error) : null)
  if (answer === null) throw await failed(where, 0)
  return { status: answer.status, data: await answer.json().catch(() => null) }
}

/** Where someone signs in to one of the apps, and Composio's name for the connection that comes of it. */
export const linkFor = async (app: AccountApp, user: string, back: string): Promise<{ readonly url: string; readonly account: string }> => {
  const setup = setups()[app]
  if (!setup) throw sorry(COPY.connect.off)
  const { data, status } = await ask("connect", "POST", "/connected_accounts/link", { auth_config_id: setup, user_id: user, callback_url: back })
  if (typeof data?.redirect_url !== "string" || typeof data.connected_account_id !== "string" || !URL.canParse(data.redirect_url)) throw await failed("connect", status)
  return { url: data.redirect_url, account: data.connected_account_id }
}

/** Whether a connection works, and is this person's. */
export const isActive = async (account: string, user: string): Promise<boolean> => {
  const { data } = await ask("check", "GET", `/connected_accounts/${encodeURIComponent(account)}`)
  return data?.status === "ACTIVE" && data.user_id === user
}

/**
 * Composio forgets the key. `revoke` tells the other company too, but at Google that ends everything someone gave Composio's app at
 * once: with their calendar would go their Drive, and with an old connection the new one. False when it has to be tried again.
 */
export const forget = async (account: string, revoke: boolean): Promise<boolean> => {
  const path = `/connected_accounts/${encodeURIComponent(account)}`
  try {
    if (revoke) await ask("forget", "POST", `${path}/revoke`, {})
    const { status } = await ask("forget", "DELETE", path)
    return status < 400 || status === 404 || status === 410
  } catch {
    return false
  }
}

export interface Holder {
  readonly account: string
  readonly user: string
}

/** The connection no longer opens anything: they took it back at Google or Splitwise. */
export class Lost extends Error {}

/** One request to someone's own account. */
export const request = async (
  holder: Holder,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  endpoint: string,
  body?: { readonly json: unknown } | { readonly file: string; readonly type: string }
): Promise<{ readonly status: number; readonly data: any }> => {
  const { data, status } = await ask("request", "POST", "/tools/execute/proxy", {
    user_id: holder.user, connected_account_id: holder.account, endpoint, method,
    ...(body === undefined ? {} : "json" in body ? { body: body.json } : { binary_body: { url: body.file, content_type: body.type } })
  })
  if (status >= 400) {
    // Composio itself says no: the connection is gone or was switched off. A 401 is about Pecu's own key, and no fault of theirs.
    if (status === 404 || status === 410 || (status === 400 && /connected.?account|expired|revoked/i.test(JSON.stringify(data?.error ?? "")))) throw new Lost()
    throw await failed("request", status)
  }
  const own = Number(data?.status ?? 0)
  if (own === 401) throw new Lost()
  return { status: own, data: data?.data ?? null }
}

/** The same, for when only one answer will do. */
export const must = async (...args: Parameters<typeof request>): Promise<any> => {
  const { data, status } = await request(...args)
  if (status < 200 || status >= 300) throw await failed(new URL(args[2]).hostname, status, true)
  return data
}

/** Places on Google Maps. Composio asks with a key of its own and takes it off Pecu's balance, about 3 cents each time. */
export const searchPlaces = async (text: string): Promise<ReadonlyArray<{ readonly id: string; readonly name: string; readonly address: string }>> => {
  const { data, status } = await ask("places", "POST", "/tools/execute/GOOGLE_MAPS_TEXT_SEARCH", {
    connected_account_id: "instant_account", user_id: "pecu",
    arguments: { textQuery: text, maxResultCount: 8, fieldMask: "displayName,formattedAddress,id,businessStatus" }
  }).catch((error: unknown) => {
    throw error instanceof Failed ? sorry(COPY.connect.noPlaces) : error
  })
  if (status >= 400 || data?.successful !== true) {
    await report("ComposioFailed", { where: "places", status: String(status) })
    throw sorry(COPY.connect.noPlaces)
  }
  return [data.data?.places ?? []].flat().flatMap((place: any) =>
    typeof place?.id === "string" && typeof place.displayName?.text === "string" && place.businessStatus !== "CLOSED_PERMANENTLY"
      ? [{ id: place.id, name: place.displayName.text.slice(0, 120), address: String(place.formattedAddress ?? "").slice(0, 200) }] : [])
}
