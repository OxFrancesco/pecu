import { DurableObject } from "cloudflare:workers"

// pecu.app. The site and its data are on Convex; this sends each page request there.
// It also sends the sign-in emails, tells chats what an app's link looks like, and carries what moves in a game.
// A few older paths on the domain belong to another service and go on to it unchanged.

const isOlder = (path) =>
  path.startsWith("/stocks/api/") ||
  path === "/mcp" ||
  path === "/.well-known/oauth-protected-resource" ||
  path === "/.well-known/oauth-protected-resource/mcp"

const same = async (a, b) => {
  const [x, y] = await Promise.all([a, b].map((text) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))))
  return crypto.subtle.timingSafeEqual(x, y)
}

/** Convex asks for an email to be sent. Only Convex has the secret. */
const mail = async (request, env) => {
  if (!env.EDGE_SECRET || !(await same(request.headers.get("authorization") ?? "", `Bearer ${env.EDGE_SECRET}`))) return new Response("Not found", { status: 404 })
  const { to, subject, html, text } = await request.json()
  if (![to, subject, html, text].every((one) => typeof one === "string" && one !== "")) return new Response("Bad request", { status: 400 })
  try {
    await env.MAIL.send({ to, from: { email: "hello@pecu.app", name: "Pecu" }, subject, html, text })
    return new Response(null, { status: 204 })
  } catch (error) {
    console.error("mail", error?.code ?? error?.name)
    // An address that can't get mail won't be able to in a second either.
    const refused = /RECIPIENT|VALIDATION|SUPPRESS/i.test(String(error?.code ?? ""))
    return new Response("Not sent", { status: refused ? 422 : 503 })
  }
}

/** What Convex signed: which room, who, and until when it opens. Null for anything else. */
const readTicket = async (ticket, env) => {
  const parts = ticket.split(".")
  const [body = "", mark = ""] = parts
  if (!env.EDGE_SECRET || parts.length !== 2 || body.length > 600) return null
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.EDGE_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const real = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`live:${body}`)))].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  if (!(await same(mark, real))) return null
  try {
    const { room, id, until } = JSON.parse(atob(body))
    return typeof room === "string" && typeof id === "string" && typeof until === "number" && until > Date.now() ? { room, id } : null
  } catch {
    return null
  }
}

const MOST_PHONES = 60
/** Phones and tabs one person may have on it. The oldest makes room. */
const EACH = 4
/** After this long a phone has to ask again, so nobody stays on the line of an app that is gone or closed to them. */
const LONGEST = 2 * 60 * 60_000
const MESSAGE = 20_000
/** Messages a phone may send: this many at once, and this many a second after. A game sends about thirty. */
const RATE = { atOnce: 120, each: 60 }

/** The phones that have one app open. It passes on what one says to the others and keeps nothing. */
export class Live extends DurableObject {
  rates = new Map()

  async fetch(request) {
    const id = request.headers.get("x-person")
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + LONGEST / 4)
    // From here on nothing waits, so two who call at once are counted one after the other.
    const own = this.phones().filter((phone) => phone.id === id)
    for (const { socket } of own.slice(0, Math.max(0, own.length - EACH + 1))) socket.close(4001, "Open somewhere else")
    if (this.phones().length >= MOST_PHONES) return new Response("Full", { status: 503 })
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ connection: crypto.randomUUID().slice(0, 12), id, since: Date.now() })
    this.tellOnline()
    return new Response(null, { status: 101, webSocket: client })
  }

  /** The one who has been here longest comes first: that phone runs the game. */
  phones(without) {
    return this.ctx.getWebSockets().filter((socket) => socket !== without && socket.readyState === WebSocket.READY_STATE_OPEN)
      .map((socket) => ({ socket, ...socket.deserializeAttachment() }))
      .sort((a, b) => a.since - b.since || (a.connection < b.connection ? -1 : 1))
  }

  tellOnline(without) {
    const phones = this.phones(without)
    const list = phones.map(({ connection, id }) => ({ connection, id }))
    for (const { connection, socket } of phones) this.send(socket, JSON.stringify({ t: "online", list, self: connection }))
  }

  send(socket, text) {
    try {
      socket.send(text)
    } catch {
      // It left a moment ago.
    }
  }

  async alarm() {
    const now = Date.now()
    for (const { since, socket } of this.phones()) if (now - since > LONGEST) socket.close(4000, "Ask again")
    if (this.ctx.getWebSockets().length > 0) await this.ctx.storage.setAlarm(now + LONGEST / 4)
  }

  webSocketMessage(socket, message) {
    if (typeof message !== "string" || message.length > MESSAGE) return socket.close(1009, "Too big")
    const now = Date.now()
    const { connection } = socket.deserializeAttachment()
    const rate = this.rates.get(connection) ?? { left: RATE.atOnce, at: now }
    rate.left = Math.min(RATE.atOnce, rate.left + ((now - rate.at) / 1000) * RATE.each) - 1
    rate.at = now
    this.rates.set(connection, rate)
    if (rate.left < 0) {
      rate.left = 0
      return
    }
    let said
    try {
      said = JSON.parse(message)
    } catch {
      return
    }
    if (said?.t !== "cast") return
    const text = JSON.stringify({ t: "heard", from: connection, data: said.data })
    for (const phone of this.phones(socket)) if (said.to === undefined || said.to === phone.connection) this.send(phone.socket, text)
  }

  webSocketClose(socket) {
    this.rates.delete(socket.deserializeAttachment()?.connection)
    this.tellOnline(socket)
  }

  webSocketError(socket) {
    this.webSocketClose(socket)
  }
}

const live = async (request, url, env) => {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Not found", { status: 404 })
  const ticket = await readTicket(url.searchParams.get("ticket") ?? "", env)
  if (ticket === null) return new Response("Not found", { status: 404 })
  const headers = new Headers(request.headers)
  headers.set("x-person", ticket.id)
  return env.LIVE.get(env.LIVE.idFromName(ticket.room)).fetch(new Request("https://live/", { headers }))
}

/** An app, or a template to start one from. */
const APP = /^\/[at]\/([a-z0-9]{10})$/

/** The page, with the app's name and card for the chat that asked. */
const preview = async (page, slug, address, origin, env) => {
  const app = await fetch(`${env.CONVEX_SITE}/api/link?slug=${slug}`).then((answer) => answer.ok ? answer.json() : null).catch(() => null)
  if (app?.title == null) return page
  const title = app.title === "" ? "Pecu" : app.title
  const image = app.image ? `${origin}/card/${slug}.png` : null
  const set = (value) => ({ element: (element) => void element.setAttribute("content", value) })
  const drop = { element: (element) => void element.remove() }
  const rewriter = new HTMLRewriter().on('meta[property="og:title"]', set(title)).on('meta[property="og:url"]', set(address))
    // These are about Pecu itself, not about someone's app.
    .on('meta[name="description"]', drop).on('meta[property="og:description"]', drop)
  if (image === null) return rewriter.transform(page)
  return rewriter.on('meta[property="og:image"]', set(image)).on('meta[name="twitter:image"]', set(image)).on('meta[property="og:image:alt"]', drop).transform(page)
}

/**
 * How long a file may wait close to the people who ask, in seconds. Convex counts every file it hands out. Pictures never change,
 * and the site's own files and the runtime have another address when they do. A few small ones keep theirs: an hour is fine.
 */
const waits = (url) =>
  /^\/(art|mail|assets)\//.test(url.pathname) ? 604800
    : url.pathname.startsWith("/runtime/") && url.searchParams.has("v") ? 86400
    : /^\/(brandkit\/)?[\w-]+\.(png|svg|ico|zip)$/.test(url.pathname) ? 3600
    : 0

/** Such a file. Convex's address is on Cloudflare too and has nothing kept there, so it is put in the cache by hand, once in each place. */
const kept = async (request, url, env, ctx, seconds) => {
  // A version is another file: the runtime's, and the icons', whose names browsers hold on to. Nothing else in the address counts.
  const version = url.searchParams.get("v") ?? ""
  const icon = /^\/(favicon\.ico|icon\.svg|apple-touch-icon\.png)$/.test(url.pathname) && /^[1-9]\d?$/.test(version)
  const path = url.pathname + (url.pathname.startsWith("/runtime/") || icon ? `?v=${encodeURIComponent(version)}` : "")
  const headers = new Headers()
  for (const name of ["if-none-match", "range"]) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  const found = await caches.default.match(new Request(url.origin + path, { headers }))
  if (found !== undefined) return found
  // The whole file, whatever was asked for: only a whole one can be kept. Anything but a file is passed on and forgotten.
  const answer = await fetch(env.CONVEX_SITE + path, { redirect: "manual" })
  // A path that isn't there gets the page itself, with a 200.
  if (answer.status !== 200 || /^text\/html\b/i.test(answer.headers.get("content-type") ?? "")) return answer
  const file = new Response(answer.body, answer)
  file.headers.set("cache-control", `public, max-age=${seconds}`)
  file.headers.delete("expires")
  const wanted = request.method === "HEAD" ? new Response(null, file) : file.clone()
  ctx.waitUntil(caches.default.put(url.origin + path, file).catch(() => undefined))
  return wanted
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (isOlder(url.pathname)) return fetch(request)
    if (request.method === "POST" && url.pathname === "/_mail") return mail(request, env)
    if (url.pathname === "/_live") return live(request, url, env)
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Not found", { status: 404 })
    if (url.protocol === "http:") {
      url.protocol = "https:"
      return Response.redirect(url.toString(), 308)
    }
    const headers = new Headers()
    for (const name of ["accept", "accept-language", "if-none-match", "range"]) {
      const value = request.headers.get(name)
      if (value !== null) headers.set(name, value)
    }
    const card = /^\/card\/([a-z0-9]{10})\.png$/.exec(url.pathname)?.[1]
    const slug = APP.exec(url.pathname)?.[1]
    // A browser says it is opening a page. What reads a link for a chat doesn't.
    const forChat = slug !== undefined && !request.headers.has("sec-fetch-dest")
    if (forChat) headers.delete("if-none-match")
    // Convex answers GET only, so a HEAD asks for the page and drops it.
    const seconds = waits(url)
    const answer = seconds > 0
      ? await kept(request, url, env, ctx, seconds)
      : await fetch(env.CONVEX_SITE + (card === undefined ? url.pathname + url.search : `/api/card/${card}`), { headers, redirect: "manual" })
    const page = forChat && answer.ok ? await preview(answer, slug, url.origin + url.pathname, url.origin, env) : answer
    if (request.method === "HEAD") ctx.waitUntil(page.body?.cancel().catch(() => undefined) ?? Promise.resolve())
    const sent = new Response(request.method === "HEAD" ? null : page.body, page)
    sent.headers.set("x-content-type-options", "nosniff")
    sent.headers.set("referrer-policy", "no-referrer")
    // Nobody may put Pecu in a frame of their own.
    sent.headers.set("content-security-policy", "frame-ancestors 'none'")
    return sent
  }
}
