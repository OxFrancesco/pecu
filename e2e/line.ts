// The live line on pecu.app, used the way it shouldn't be: VITE_CONVEX_URL=... bun e2e/line.ts
import { ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"

const failed: Array<string> = []
const check = (what: string, passed: boolean, detail = "") => {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : ` (${detail})`}`)
  if (!passed) failed.push(what)
}
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const plant = async () => {
  const key = newKey()
  const child = Bun.spawn(["node_modules/.bin/convex", "run", "testing:plant", JSON.stringify({ title: "Line", art: "package", ...compiled, key })], { stdout: "pipe", stderr: "ignore" })
  const { slug } = JSON.parse(await new Response(child.stdout).text()) as { slug: string }
  await client.mutation(api.apps.guard, { slug, key, guarded: false })
  return { slug, key }
}
interface Phone {
  readonly socket: WebSocket
  readonly heard: Array<any>
  readonly closed: () => number | null
}
const call = (url: string) => new Promise<Phone | null>((resolve) => {
  const socket = new WebSocket(url)
  const heard: Array<any> = []
  let code: number | null = null
  socket.addEventListener("message", (event) => void heard.push(JSON.parse(String(event.data))))
  socket.addEventListener("close", (event) => {
    code = event.code
    resolve(null)
  })
  socket.addEventListener("error", () => resolve(null))
  socket.addEventListener("open", () => resolve({ socket, heard, closed: () => code }))
})
const room = await plant()
const other = await plant()
const [ada, grace, eve] = [newKey(), newKey(), newKey()]
await client.mutation(api.room.join, { slug: room.slug, key: ada, name: "Ada" })
await client.mutation(api.room.join, { slug: room.slug, key: grace, name: "Grace" })
await client.mutation(api.room.join, { slug: other.slug, key: eve, name: "Eve" })
check("someone who hasn't joined gets no ticket", await client.mutation(api.room.liveTicket, { slug: room.slug, key: eve }) === null)
const ticket = async (slug: string, key: string) => (await client.mutation(api.room.liveTicket, { slug, key }))!.url
const adas = await ticket(room.slug, ada)
const a = (await call(adas))!
const g = (await call(await ticket(room.slug, grace)))!
const e = (await call(await ticket(other.slug, eve)))!
check("two people get on it, and one in another app", a !== null && g !== null && e !== null)
await Bun.sleep(400)
const online = g.heard.filter((one) => one.t === "online").at(-1)
check("both see who is there, the first one first", online?.list.length === 2 && online.list[1].connection === online.self)
a.socket.send(JSON.stringify({ t: "cast", data: { hello: 1 }, from: "someone else" }))
await Bun.sleep(400)
const said = g.heard.find((one) => one.t === "heard")
check("what Ada says reaches Grace under Ada's own name", said?.data.hello === 1 && said.from === online.list[0].connection)
check("and nobody in another app", !e.heard.some((one) => one.t === "heard"))

// Tickets that aren't.
const [head, body] = [adas.slice(0, adas.indexOf("ticket=") + 7), decodeURIComponent(adas.slice(adas.indexOf("ticket=") + 7))]
const [claims = "", mark = ""] = body.split(".")
const forged = btoa(JSON.stringify({ ...JSON.parse(atob(claims)), id: "someone-else" }))
for (const [name, bad] of [["a changed name", `${forged}.${mark}`], ["no mark", claims], ["a wrong mark", `${claims}.${"0".repeat(64)}`], ["nothing", ""], ["too many parts", `${claims}.${mark}.x`]] as const) {
  const got = await call(head + encodeURIComponent(bad))
  check(`a ticket with ${name} is refused`, got === null)
  got?.socket.close()
}

// One person with one ticket and many phones.
const many = await Promise.all(Array.from({ length: 9 }, () => call(adas)))
await Bun.sleep(700)
const open = [a, ...many].filter((one) => one !== null && one.closed() === null).length
const last = g.heard.filter((one) => one.t === "online").at(-1)
check("one person holds at most four places", open <= 4 && last.list.length <= 5, `${open} open, ${last.list.length} on the line`)
check("and Grace is still on it", g.closed() === null)

const loud = many.find((one) => one !== null && one.closed() === null)!
loud.socket.send("x".repeat(30_000))
await Bun.sleep(500)
check("a message that is too big ends the call", loud.closed() !== null, String(loud.closed()))
g.heard.length = 0
const talker = many.filter((one) => one !== null && one.closed() === null).at(-1)!
for (let n = 0; n < 600; n++) talker.socket.send(JSON.stringify({ t: "cast", data: n }))
await Bun.sleep(1500)
const through = g.heard.filter((one) => one.t === "heard").length
check("a flood is held back", through >= 100 && through < 330, `${through} of 600 came through`)
for (const one of [a, g, e, ...many]) one?.socket.close()
console.log(failed.length === 0 ? "PASSED" : "FAILED")
process.exit(failed.length === 0 ? 0 : 1)
