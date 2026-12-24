// One answer for everyone in an app, and only for them, without a browser: bun e2e/members.ts
import { ConvexClient, ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"
import { check, finish, run } from "./lib.ts"

const url = process.env.VITE_CONVEX_URL!
const http = new ConvexHttpClient(url)
const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
const hashOf = async (key: string) => Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).toString("hex")
const open = (slug: string, key: string) => http.query(api.room.open, { slug, key, apart: true })
const shared = (slug: string, pass: string) => http.query(api.room.shared, { slug, pass })
const add = (slug: string, key: string, name: string) =>
  http.mutation(api.room.write, { slug, key, op: { kind: "set", table: "items", id: crypto.randomUUID(), data: { name } } })

const owner = newKey()
const { slug } = await run("testing:plant", { title: "Members", js: "", css: "", key: owner })
const other = (await run("testing:plant", { title: "Other", js: "", css: "" })).slug as string
await http.mutation(api.apps.guard, { slug, key: owner, guarded: false })

// Six people come in and all add things at the same moment, each listening the way the page does.
const people = await Promise.all(Array.from({ length: 6 }, async (_, n) => {
  const key = newKey()
  await http.mutation(api.room.join, { slug, key, name: `Guest ${n}` })
  const pass = (await open(slug, key))?.pass ?? null
  const client = new ConvexClient(url)
  const heard: { rows: ReadonlyArray<{ id: string; data: any }>; people: ReadonlyArray<unknown>; times: number } = { rows: [], people: [], times: 0 }
  if (pass !== null) client.onUpdate(api.room.shared, { slug, pass }, (state) => { if (state !== null) Object.assign(heard, state, { times: heard.times + 1 }) })
  return { client, heard, key, pass }
}))
check("everyone who joined gets the same pass", people[0]!.pass !== null && new Set(people.map((one) => one.pass)).size === 1)
const pass = people[0]!.pass ?? ""
await Promise.all(people.flatMap(({ key }, n) => Array.from({ length: 8 }, (_, at) => add(slug, key, `${n}-${at}`))))
await Bun.sleep(1500)
const lists = people.map(({ heard }) => heard.rows.map((row) => row.data.name).join())
check("48 things added at once are there for all six, in the same order", people.every(({ heard }) => heard.rows.length === 48 && heard.people.length === 6) && new Set(lists).size === 1, people.map(({ heard }) => heard.rows.length).join())
const own = await http.query(api.room.state, { slug, key: people[3]!.key })
const all = await shared(slug, pass)
check("it is exactly what a page from before gets for itself", JSON.stringify(own) === JSON.stringify(all))

// Nothing in it belongs to one person alone.
const text = JSON.stringify(all)
const secrets = [owner, ...people.map((one) => one.key)]
const hashes = await Promise.all(secrets.map(hashOf))
check("no key, no pass and no trace of a device is in it", ![...secrets, ...hashes, pass].some((secret) => text.includes(secret)))
check("and only the fields everyone may see", new Set(all!.people.flatMap(Object.keys)).size === 2 && [...new Set(all!.rows.flatMap(Object.keys))].sort().join() === "at,by,byName,data,id,table")

// Someone who isn't in.
const stranger = newKey()
const seen = await open(slug, stranger)
check("someone who hasn't joined gets no pass", seen !== null && seen.me === null && seen.pass === null && !JSON.stringify(seen).includes(pass))
check("nor does the maker, who hasn't either", (await open(slug, owner))?.pass === null)
check("a made-up pass opens nothing", await shared(slug, "0".repeat(64)) === null && await shared(slug, "") === null)
const elsewhere = newKey()
await http.mutation(api.room.join, { slug: other, key: elsewhere, name: "Elsewhere" })
const foreign = (await open(other, elsewhere))?.pass ?? ""
check("the pass of another app opens nothing here", foreign !== "" && foreign !== pass && await shared(slug, foreign) === null && await shared(other, foreign) !== null)
check("the old question still refuses strangers", await http.query(api.room.state, { slug, key: stranger }) === null)

// The maker turns signing in on: who came in without it is out at once, also with the pass they still have.
await http.mutation(api.apps.guard, { slug, key: owner, guarded: true })
const times = people[0]!.heard.times
check("once people have to sign in, the pass from before opens nothing", await shared(slug, pass) === null && (await open(slug, people[0]!.key))?.pass === null)
await http.mutation(api.apps.guard, { slug, key: owner, guarded: false })
check("and once they don't, everyone is in again", (await shared(slug, pass))?.rows.length === 48 && (await open(slug, people[0]!.key))?.pass === pass, `heard ${times} times before`)
await run("testing:expireNow", { slug })
check("an app that is gone opens for nobody", await shared(slug, pass) === null)
await run("testing:expireNow", { slug: other })
for (const { client } of people) await client.close()
await finish()
