// pecu.app. The site and its data are on Convex; this sends each page request there.
// A few older paths on the domain belong to another service and go on to it unchanged.
// Set in edge/wrangler.jsonc.

const isOlder = (path) =>
  path.startsWith("/stocks/api/") ||
  path === "/mcp" ||
  path === "/.well-known/oauth-protected-resource" ||
  path === "/.well-known/oauth-protected-resource/mcp"

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (isOlder(url.pathname)) return fetch(request)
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
    // Convex answers GET only, so a HEAD asks for the page and drops it.
    const answer = await fetch(env.CONVEX_SITE + url.pathname + url.search, { headers, redirect: "manual" })
    const sent = new Response(request.method === "HEAD" ? null : answer.body, answer)
    sent.headers.set("x-content-type-options", "nosniff")
    sent.headers.set("referrer-policy", "no-referrer")
    // Nobody may put Pecu in a frame of their own.
    sent.headers.set("content-security-policy", "frame-ancestors 'none'")
    return sent
  }
}
