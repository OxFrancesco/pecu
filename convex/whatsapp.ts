import { v } from "convex/values"
import { COPY } from "../shared/copy"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { type ActionCtx, httpAction, internalAction, internalMutation, internalQuery } from "./_generated/server"
import { DAY } from "./lib"
import { limits } from "./limits"
import { MODEL_HOST } from "./model"
import { report } from "./report"

// Meta's own WhatsApp API, next to Photon, for what Photon can't do on a WhatsApp Business number: blue ticks, "typing...",
// emoji reactions, buttons, and the sound and pictures people send. Photon goes on carrying the conversation. Meta tells this
// webhook about the same messages, which is how Pecu knows Meta's names for them. Without the keys all of this stays off.

/** The three that new people are offered. */
export const IDEAS = COPY.site.ideas.slice(0, 3)

const GRAPH = process.env.WHATSAPP_GRAPH ?? "https://graph.facebook.com/v26.0"
/** Meta shows "typing..." for 25 seconds, or until something is sent. */
const TYPING_EVERY = 22_000
const LONGEST_BUILD = 8 * 60_000
/** Several minutes of talking, and any photo a phone sends. They are held in memory a few times over, so not more, and two of each. */
const MOST_BYTES = { voice: 1_500_000, picture: 3_000_000 }
const MOST_OF_EACH = 2
const MOST_WEBHOOK = 500_000

const keys = () => {
  const { WHATSAPP_CLOUD_TOKEN: token, WHATSAPP_APP_SECRET: secret, WHATSAPP_VERIFY_TOKEN: verify, WHATSAPP_PHONE_NUMBER_ID: number } = process.env
  return token && secret && verify && number ? { token, secret, verify, number } : null
}
export const enabled = () => keys() !== null

const digest = (text: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
/** Takes the same time wherever the two differ. */
const same = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = (await Promise.all([digest(a), digest(b)])).map((bytes) => new Uint8Array(bytes)) as [Uint8Array, Uint8Array]
  return x.reduce((off, byte, at) => off | (byte ^ y[at]!), 0) === 0
}
const signed = async (secret: string, body: string, header: string | null): Promise<boolean> => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const mark = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  return same(header ?? "", `sha256=${mark}`)
}

/** Meta checks the address once with a GET and then posts every message to it. */
export const webhook = httpAction(async (ctx, request) => {
  const own = keys()
  if (own === null) return new Response("Not found", { status: 404 })
  if (request.method === "GET") {
    const asked = new URL(request.url).searchParams
    return asked.get("hub.mode") === "subscribe" && await same(asked.get("hub.verify_token") ?? "", own.verify)
      ? new Response(asked.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } })
      : new Response("Forbidden", { status: 403 })
  }
  // A stranger's post is turned away before any of it is read.
  const mark = request.headers.get("x-hub-signature-256")
  if (!/^sha256=[0-9a-f]{64}$/.test(mark ?? "")) return new Response("Bad signature", { status: 401 })
  if (Number(request.headers.get("content-length") ?? 0) > MOST_WEBHOOK) return new Response("Too big", { status: 413 })
  const read = await readUpTo(request, MOST_WEBHOOK)
  if (read === null) return new Response("Too big", { status: 413 })
  const body = new TextDecoder().decode(read)
  if (!await signed(own.secret, body, mark)) return new Response("Bad signature", { status: 401 })
  for (const message of messagesIn(body, own.number)) await ctx.runMutation(internal.whatsapp.arrived, message)
  return new Response(null, { status: 200 })
})

interface Arrived {
  readonly handle: string
  readonly messageId: string
  readonly media?: { readonly id: string; readonly kind: "voice" | "picture" | "other" }
}

/** What someone says or shows. A reaction or a notice from WhatsApp is nothing to answer. */
const KINDS: Record<string, "words" | "voice" | "picture" | "other"> = {
  text: "words", interactive: "words", button: "words", location: "words", contacts: "words", audio: "voice", image: "picture",
  video: "other", document: "other", sticker: "other"
}

/** What people sent to this number. Reports about delivery, and anything of another shape, are left out. */
const messagesIn = (body: string, number: string): ReadonlyArray<Arrived> => {
  let sent: any
  try {
    sent = JSON.parse(body)
  } catch {
    return []
  }
  const changes = [sent?.entry].flat().flatMap((entry: any) => [entry?.changes].flat())
  return changes.flatMap((change: any) => change?.field === "messages" && change.value?.metadata?.phone_number_id === number ? [change.value.messages ?? []].flat() : [])
    .flatMap((message: any): ReadonlyArray<Arrived> => {
      if (typeof message?.from !== "string" || typeof message.id !== "string") return []
      const kind = KINDS[String(message.type)]
      if (kind === undefined) return []
      const id = message.audio?.id ?? message.image?.id
      return [{ handle: `+${message.from.replace(/^\+/, "")}`, messageId: message.id, ...(kind === "words" ? {} : { media: { id: typeof id === "string" ? id : "", kind } }) }]
    })
}

const mediaOf = v.object({ id: v.string(), kind: v.union(v.literal("voice"), v.literal("picture"), v.literal("other")) })

export const arrived = internalMutation({
  args: { handle: v.string(), messageId: v.string(), media: v.optional(mediaOf) },
  returns: v.null(),
  handler: async (ctx, message) => {
    // Meta sends a message again until it hears that it arrived.
    if (await ctx.db.query("heard").withIndex("by_message", (q) => q.eq("messageId", message.messageId)).first() !== null) return null
    if (!(await limits.limit(ctx, "heardPerPerson", { key: message.handle })).ok) return null
    // The conversation stays known, so an app that takes a while still finds its way back to them.
    const before = await ctx.db.query("heard").withIndex("by_handle", (q) => q.eq("handle", message.handle)).order("desc").first()
    const id = await ctx.db.insert("heard", { ...message, ...(before?.spaceId === undefined ? {} : { spaceId: before.spaceId }) })
    await ctx.scheduler.runAfter(0, internal.whatsapp.typing, { messageId: message.messageId })
    // After a day Pecu may not write to them any more, so there is nothing to keep their number for.
    await ctx.scheduler.runAfter(DAY, internal.whatsapp.forget, { id })
    return null
  }
})

export const forget = internalMutation({
  args: { id: v.id("heard") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id) !== null) await ctx.db.delete(id)
    return null
  }
})

/** Puts a conversation's name at Photon next to the newest thing that person sent. */
export const meet = internalMutation({
  args: { handle: v.string(), spaceId: v.string() },
  returns: v.union(v.null(), v.object({ messageId: v.string() })),
  handler: async (ctx, { handle, spaceId }) => {
    const newest = await ctx.db.query("heard").withIndex("by_handle", (q) => q.eq("handle", handle)).order("desc").first()
    if (newest === null) return null
    if (newest.spaceId !== spaceId) await ctx.db.patch(newest._id, { spaceId })
    return { messageId: newest.messageId }
  }
})

/** The sound and pictures of the last few minutes that no answer has used yet, oldest first. */
export const freshMedia = internalQuery({
  args: { handle: v.string() },
  returns: v.array(v.object({ row: v.id("heard"), media: mediaOf })),
  handler: async (ctx, { handle }) => {
    const recent = await ctx.db.query("heard").withIndex("by_handle", (q) => q.eq("handle", handle).gt("_creationTime", Date.now() - 180_000)).order("desc").take(12)
    return recent.reverse().flatMap((one) => one.media === undefined || one.used === true ? [] : [{ row: one._id, media: one.media }])
  }
})

/** Said once they are part of an answer. An answer that a newer message cut short leaves them for the next one. */
export const usedMedia = internalMutation({
  args: { rows: v.array(v.id("heard")) },
  returns: v.null(),
  handler: async (ctx, { rows }) => {
    for (const row of rows) if (await ctx.db.get(row) !== null) await ctx.db.patch(row, { used: true })
    return null
  }
})

/** Where to write to someone, while Meta still allows it. */
export const reach = internalQuery({
  args: { spaceId: v.string() },
  returns: v.union(v.null(), v.object({ handle: v.string(), messageId: v.string() })),
  handler: async (ctx, { spaceId }) => {
    const met = await ctx.db.query("heard").withIndex("by_space", (q) => q.eq("spaceId", spaceId)).order("desc").first()
    if (met === null) return null
    const newest = await ctx.db.query("heard").withIndex("by_handle", (q) => q.eq("handle", met.handle)).order("desc").first()
    return { handle: met.handle, messageId: (newest ?? met).messageId }
  }
})

/** True when Meta took it. It never throws: Photon can still say the same thing in plain words. */
const send = async (message: object): Promise<boolean> => {
  const own = keys()
  if (own === null) return false
  try {
    const answer = await fetch(`${GRAPH}/${own.number}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${own.token}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...message }),
      signal: AbortSignal.timeout(12_000)
    })
    if (answer.ok) return true
    const code = await answer.json().then((said: any) => String(said?.error?.code ?? "none"), () => "none")
    await report("WhatsAppRefused", { where: "whatsapp", status: String(answer.status), code })
  } catch (error) {
    await report("WhatsAppRefused", { where: "whatsapp", status: error instanceof Error ? error.name : "unknown" })
  }
  return false
}
const to = (handle: string) => ({ recipient_type: "individual", to: handle.replace(/^\+/, "") })
/** Meta counts UTF-16 units, and cutting inside an emoji would leave half of one. */
const cut = (text: string, most: number) => {
  if (text.length <= most) return text
  let short = ""
  for (const letter of text) {
    if (short.length + letter.length > most - 1) break
    short += letter
  }
  return `${short.trimEnd()}…`
}

/** Blue ticks, and "typing..." under them. */
export const typing = internalAction({
  args: { messageId: v.string() },
  returns: v.null(),
  handler: async (_ctx, { messageId }) => {
    await send({ status: "read", message_id: messageId, typing_indicator: { type: "text" } })
    return null
  }
})

/** Goes on typing for as long as the app is being made. */
export const typeWhileMaking = internalAction({
  args: { spaceId: v.string(), since: v.number() },
  returns: v.null(),
  handler: async (ctx, { spaceId, since }) => {
    if (keys() === null || Date.now() - since > LONGEST_BUILD) return null
    const [app, person] = await Promise.all([ctx.runQuery(internal.apps.latestInSpace, { spaceId }), ctx.runQuery(internal.whatsapp.reach, { spaceId })])
    if (app === null || !app.busy || person === null) return null
    if (!await send({ status: "read", message_id: person.messageId, typing_indicator: { type: "text" } })) return null
    await ctx.scheduler.runAfter(TYPING_EVERY, internal.whatsapp.typeWhileMaking, { spaceId, since })
    return null
  }
})

const ONE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v")

export const react = async (person: { readonly handle: string; readonly messageId: string }, emoji: string): Promise<void> => {
  // One emoji and nothing else: the model could send a word.
  if (!ONE_EMOJI.test(emoji)) return
  await send({ ...to(person.handle), type: "reaction", reaction: { message_id: person.messageId, emoji } })
}

/** Things to start from, as buttons. A tap comes back as a message with the button's own words. */
export const offerIdeas = internalAction({
  args: { spaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spaceId }) => {
    const [app, person] = await Promise.all([ctx.runQuery(internal.apps.latestInSpace, { spaceId }), ctx.runQuery(internal.whatsapp.reach, { spaceId })])
    // They may have asked for something in the meantime.
    if (app !== null || person === null) return null
    await send({
      ...to(person.handle),
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: COPY.text.ideas },
        action: { buttons: IDEAS.map(({ label }, at) => ({ type: "reply", reply: { id: `idea-${at}`, title: cut(label, 20) } })) }
      }
    })
    return null
  }
})

/** Gives Meta a picture to send, and answers its name for it. It would fetch a link only after saying yes to the message. */
const hand = async (picture: Blob): Promise<string | null> => {
  const own = keys()
  if (own === null) return null
  try {
    const form = new FormData()
    form.set("messaging_product", "whatsapp")
    form.set("type", "image/png")
    form.set("file", new Blob([await picture.arrayBuffer()], { type: "image/png" }), "app.png")
    const answer = await fetch(`${GRAPH}/${own.number}/media`, { method: "POST", headers: { authorization: `Bearer ${own.token}` }, body: form, signal: AbortSignal.timeout(15_000) })
    const { id } = await answer.json() as { id?: unknown }
    return answer.ok && typeof id === "string" ? id : null
  } catch {
    return null
  }
}

/** An app as its card, with a button that opens it. Without its picture when that can't be sent. */
export const sayWithCard = async (handle: string, card: { readonly text: string; readonly button: string; readonly link: string; readonly picture: Blob | null }): Promise<boolean> => {
  const picture = card.picture === null || !enabled() ? null : await hand(card.picture)
  return send({
    ...to(handle),
    type: "interactive",
    interactive: {
      type: "cta_url",
      ...(picture === null ? {} : { header: { type: "image", image: { id: picture } } }),
      body: { text: cut(card.text, 1024) },
      action: { name: "cta_url", parameters: { display_text: cut(card.button, 20), url: card.link } }
    }
  })
}

const isMeta = (url: URL) => (url.protocol === "https:" && /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(url.hostname)) || (process.env.WHATSAPP_GRAPH !== undefined && url.origin === new URL(GRAPH).origin)

/** Reads a file, but never more than `most` of it. Null when there is more. */
export const readUpTo = async (answer: Request | Response, most: number): Promise<Uint8Array | null> => {
  if (Number(answer.headers.get("content-length") ?? 0) > most || answer.body === null) return null
  const reader = answer.body.getReader()
  const parts: Array<Uint8Array> = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > most) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}

/** A file someone sent, from Meta. Null when it is gone, too big, or not what it should be. */
const download = async (id: string, most: number): Promise<{ readonly bytes: Uint8Array; readonly type: string } | null> => {
  const own = keys()
  if (own === null || !/^\d+$/.test(id)) return null
  const headers = { authorization: `Bearer ${own.token}` }
  const found = await fetch(`${GRAPH}/${id}?phone_number_id=${own.number}`, { headers, signal: AbortSignal.timeout(10_000) })
  if (!found.ok) return null
  const { url, mime_type: type, file_size: size } = await found.json() as { url?: string; mime_type?: string; file_size?: number }
  // The key only ever goes to Meta, and nobody can send it elsewhere from there.
  if (url === undefined || type === undefined || (size ?? 0) > most || !URL.canParse(url) || !isMeta(new URL(url))) return null
  const file = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(15_000) })
  if (file.status !== 200 || /^text\//.test(file.headers.get("content-type") ?? "")) return null
  const bytes = await readUpTo(file, most)
  return bytes === null || bytes.length === 0 ? null : { bytes, type: type.split(";")[0]! }
}

const base64 = (bytes: Uint8Array): string => {
  let text = ""
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

const SOUNDS: Record<string, string> = { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/wav": "wav" }

/** What a voice note says, or null. */
const listen = async (audio: { readonly bytes: Uint8Array; readonly type: string }): Promise<string | null> => {
  const format = SOUNDS[audio.type]
  if (format === undefined) return null
  const answer = await fetch(`${MODEL_HOST}/api/v1/audio/transcriptions`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: process.env.PECU_LISTENER ?? "microsoft/mai-transcribe-2.5",
      input_audio: { data: base64(audio.bytes), format },
      provider: { data_collection: "deny" }
    }),
    signal: AbortSignal.timeout(40_000)
  })
  if (!answer.ok) {
    await report("WhatsAppMedia", { where: "whatsapp", kind: "voice", status: String(answer.status) })
    return null
  }
  const { text } = await answer.json() as { text?: string }
  return text?.trim() || null
}

export interface Shown {
  readonly said: ReadonlyArray<string>
  readonly pictures: ReadonlyArray<string>
  /** Something came that couldn't be heard or seen. */
  readonly missed: boolean
  readonly rows: ReadonlyArray<Id<"heard">>
}

/** Hears the voice notes and fetches the pictures of a message. Meta may tell us about them a moment after Photon does. */
export const hearAndSee = async (ctx: ActionCtx, handle: string): Promise<Shown> => {
  if (keys() === null) return { said: [], pictures: [], missed: true, rows: [] }
  let fresh = await ctx.runQuery(internal.whatsapp.freshMedia, { handle })
  for (let tries = 0; fresh.length === 0 && tries < 6; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    fresh = await ctx.runQuery(internal.whatsapp.freshMedia, { handle })
  }
  // One after the other: together they could be more than fits in memory.
  const found: Array<{ readonly said?: string; readonly picture?: string } | null> = []
  const count = { voice: 0, picture: 0 }
  for (const { media: { id, kind } } of fresh) {
    if (kind === "other" || ++count[kind] > MOST_OF_EACH) {
      found.push(null)
      continue
    }
    try {
      const file = await download(id, MOST_BYTES[kind])
      if (file === null) found.push(null)
      else if (kind === "voice") {
        const said = await listen(file)
        found.push(said === null ? null : { said })
      } else found.push(/^image\/(jpeg|png|webp)$/.test(file.type) ? { picture: `data:${file.type};base64,${base64(file.bytes)}` } : null)
    } catch (error) {
      await report("WhatsAppMedia", { where: "whatsapp", kind, status: error instanceof Error ? error.name : "unknown" })
      found.push(null)
    }
  }
  return {
    said: found.flatMap((one) => one?.said ?? []),
    pictures: found.flatMap((one) => one?.picture ?? []),
    missed: found.length === 0 || found.includes(null),
    rows: fresh.map(({ row }) => row)
  }
}
