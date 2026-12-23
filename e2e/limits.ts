// Calls the public backend directly, as someone with the link and no manners would: SITE and VITE_CONVEX_URL set.
import { ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"

const run = async (fn: string, args: object) => {
  const child = Bun.spawn(["bunx", "convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 400))
  return text.trim() === "" ? null : JSON.parse(text)
}
let failed = 0
const check = (what: string, passed: boolean) => {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}`)
  if (!passed) failed++
}
const refused = (work: Promise<unknown>) => work.then(() => false, () => true)
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const key = "e".repeat(64)
const other = "f".repeat(64)
const { slug } = await run("testing:plant", { title: "Limits", js: "", css: "" })
const write = (op: object, who = key) => client.mutation(api.room.write, { slug, key: who, op: op as never })
const set = (id: string, data: unknown) => ({ kind: "set", table: "t", id, data })

check("nobody writes before joining", await refused(write(set("a", { n: 1 }))))
await client.mutation(api.room.join, { slug, key, name: "Eve" })
await write(set("a", { n: 1 }))
check("bytes are refused", await refused(write(set("b", { b: new ArrayBuffer(500_000) }))))
check("big integers are refused", await refused(write(set("c", { n: 10n }))))
check("a long row is refused", await refused(write(set("d", { text: "x".repeat(4100) }))))
check("a long row in wide letters is refused", await refused(write(set("e", { text: "€".repeat(1500) }))))
check("a row can't grow past the limit by patching", await write(set("f", { a: "x".repeat(3000) })).then(() => refused(write({ kind: "patch", table: "t", id: "f", data: { b: "x".repeat(3000) } }))))
await Promise.all(Array.from({ length: 12 }, (_, at) => write(set(`many-${at}`, { at }))))
const state = await client.query(api.room.state, { slug, key })
check(`writes at the same moment all land (${state?.rows.length} rows)`, state?.rows.length === 14)
check("someone who hasn't joined reads nothing", await client.query(api.room.state, { slug, key: other }) === null)
check("a guest can't change, open up, keep or delete it", (await Promise.all([
  refused(client.mutation(api.apps.askChange, { slug, key, text: "make it red" })),
  refused(client.mutation(api.apps.guard, { slug, key, guarded: false })),
  refused(client.action(api.billing.keep, { slug, key, extra: false })),
  refused(client.mutation(api.apps.remove, { slug, key }))
])).every(Boolean))
await run("testing:expireNow", { slug })
await Bun.sleep(1200)
check("expiry leaves nothing", await run("testing:leftovers", { slugs: [slug] }) === 0)
console.log(failed === 0 ? "PASSED" : `FAILED ${failed}`)
process.exit(0)
