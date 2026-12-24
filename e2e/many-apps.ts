// Asks the test deployment for real apps and keeps what comes out, to judge the guide and the tester:
//   VITE_CONVEX_URL=... bun e2e/many-apps.ts pong="A pong game" snake="Snake for all of us"
import { ConvexHttpClient } from "convex/browser"
import { mkdir } from "node:fs/promises"
import { api } from "../convex/_generated/api"

const out = "test-output/many"
await mkdir(out, { recursive: true })
const call = async (fn: string, args: object): Promise<any> => {
  const child = Bun.spawn(["node_modules/.bin/convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "ignore" })
  return JSON.parse(await new Response(child.stdout).text())
}
const make = async (one: string) => {
  const [name = "app", request = ""] = [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]
  const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
  const began = Date.now()
  const slug = await client.mutation(api.apps.make, { request, key })
  const steps: Array<string> = []
  let last = ""
  for (;;) {
    await Bun.sleep(700)
    const room = await client.query(api.room.open, { slug, key, apart: true }).catch(() => undefined)
    if (room == null) continue
    const now = room.status === "building" ? room.step ?? "" : room.status
    if (now !== last) steps.push(`${now} ${((Date.now() - began) / 1000).toFixed(0)}s`)
    last = now
    if (room.status !== "building" || Date.now() - began > 560_000) break
  }
  const made = await call("testing:source", { slug }).catch(() => null)
  if (made !== null) {
    await Bun.write(`${out}/${name}.ts`, made.source)
    if (made.picture !== null) await Bun.write(`${out}/${name}.jpg`, await (await fetch(made.picture)).arrayBuffer())
  }
  console.log(`${name} ${slug} "${made?.title ?? ""}": ${steps.join(", ")}${made === null ? "" : `, ${made.source.length} characters, game: ${/\bgame\(\{/.test(made.source)}`}`)
}
// Four at a time: the tester has room for three to play.
const line = process.argv.slice(2)
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let one = line.shift(); one !== undefined; one = line.shift()) await make(one)
}))
process.exit(0)
