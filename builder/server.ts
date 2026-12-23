// Runs on the InstaBox machine `pecu-builder`. Generated code is only ever compiled and opened here, never on Convex.
import { timingSafeEqual } from "node:crypto"
import { drawCards } from "./card.ts"
import { compile } from "./compile.ts"
import { tryout } from "./tryout.ts"

const secret = process.env.PECU_BUILDER_SECRET
if (secret === undefined || secret.length < 32) throw new Error("PECU_BUILDER_SECRET is missing")
const expected = Buffer.from(`Bearer ${secret}`)

const allowed = (request: Request) => {
  const given = Buffer.from(request.headers.get("authorization") ?? "")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// Two at a time: each opens two pages, and the machine has two cores.
let running = 0
const waiting: Array<() => void> = []
const turn = async <A>(work: () => Promise<A>): Promise<A> => {
  if (running >= 2) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 8787),
  idleTimeout: 120,
  maxRequestBodySize: 4_000_000,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === "/health") return Response.json({ ok: true })
    if (!allowed(request)) return new Response("Not found", { status: 404 })
    if (request.method !== "POST") return new Response("Not found", { status: 404 })
    if (pathname === "/card") {
      const { art, title } = await request.json() as { art?: unknown; title?: unknown }
      if (typeof art !== "string" || typeof title !== "string") return new Response("Bad request", { status: 400 })
      return drawCards([{ art, title: title.slice(0, 80) }]).then(
        (image) => new Response(image, { headers: { "content-type": "image/png" } }),
        () => new Response("Not drawn", { status: 500 })
      )
    }
    if (pathname !== "/build") return new Response("Not found", { status: 404 })
    const body = await request.json() as { source?: unknown; rows?: unknown }
    if (typeof body.source !== "string") return Response.json({ ok: false, errors: ["No source"] }, { status: 400 })
    const source = body.source
    const started = performance.now()
    return turn(async () => {
      const compiled = await compile(source)
      const compileMs = Math.round(performance.now() - started)
      if (!compiled.ok) return Response.json({ ok: false, stage: "compile", errors: compiled.errors, compileMs })
      const tried = await tryout(compiled.value, Array.isArray(body.rows) ? body.rows : [])
      const ms = Math.round(performance.now() - started)
      return Response.json({ ...tried, stage: "tryout", ...(tried.ok ? compiled.value : {}), compileMs, ms })
    }).catch((error) => Response.json({ ok: false, stage: "machine", errors: [String(error)] }, { status: 500 }))
  }
})
console.log(`Building on port ${server.port}`)
