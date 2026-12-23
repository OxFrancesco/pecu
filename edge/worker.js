// pecu.app. The site and its data are on Convex; this sends each page request there.
// It also sends the sign-in emails, and tells chats what an app's link looks like.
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

const APP = /^\/a\/([a-z0-9]{10})$/

/** The page, with the app's name and card for the chat that asked. */
const preview = async (page, slug, origin, env) => {
  const app = await fetch(`${env.CONVEX_SITE}/api/link?slug=${slug}`).then((answer) => answer.ok ? answer.json() : null).catch(() => null)
  if (app?.title == null) return page
  const title = app.title === "" ? "Pecu" : app.title
  const image = app.image ? `${origin}/card/${slug}.png` : null
  const set = (value) => ({ element: (element) => void element.setAttribute("content", value) })
  const rewriter = new HTMLRewriter().on('meta[property="og:title"]', set(title)).on('meta[property="og:url"]', set(`${origin}/a/${slug}`))
  return (image === null ? rewriter : rewriter.on('meta[property="og:image"]', set(image)).on('meta[name="twitter:image"]', set(image))).transform(page)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (isOlder(url.pathname)) return fetch(request)
    if (request.method === "POST" && url.pathname === "/_mail") return mail(request, env)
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
    // Pictures never change, and the runtime's address does when it does: both can wait close to the people who ask.
    const lasting = url.pathname.startsWith("/art/") || url.pathname.startsWith("/mail/") || (url.pathname.startsWith("/runtime/") && url.searchParams.has("v"))
    const answer = await fetch(env.CONVEX_SITE + (card === undefined ? url.pathname + url.search : `/api/card/${card}`), {
      headers, redirect: "manual", ...(lasting ? { cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 604800, "400-599": 0 } } } : {})
    })
    const page = forChat && answer.ok ? await preview(answer, slug, url.origin, env) : answer
    const sent = new Response(request.method === "HEAD" ? null : page.body, page)
    sent.headers.set("x-content-type-options", "nosniff")
    sent.headers.set("referrer-policy", "no-referrer")
    // Nobody may put Pecu in a frame of their own.
    sent.headers.set("content-security-policy", "frame-ancestors 'none'")
    return sent
  }
}
