// The order of someone's apps, without a browser: bun e2e/order.ts
import { ConvexHttpClient } from "convex/browser"
import { api, internal } from "../convex/_generated/api"
import { check, finish } from "./lib.ts"

const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
// The deployment's own key also reaches the test helpers, and much faster than the command does.
const helper = new ConvexHttpClient(process.env.VITE_CONVEX_URL!) as ConvexHttpClient & { setAdminAuth: (key: string) => void }
helper.setAdminAuth(process.env.CONVEX_DEPLOY_KEY!)
const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
const [key, other] = [newKey(), newKey()]
const plant = async (title: string, key: string): Promise<string> => (await helper.mutation(internal.testing.plant as any, { title, js: "", css: "", key })).slug
const mine = async (key: string) => (await client.query(api.apps.mine, { key })).map((app) => app.title)
const refused = (work: Promise<unknown>) => work.then(() => false, () => true)

// A device lists its last 30, so the ones before that are there but not in what the page shows.
const slugs: Array<string> = []
for (let n = 1; n <= 34; n++) slugs.push(await plant(`App ${n}`, key))
const before = await client.query(api.apps.mine, { key })
check("the newest come first", before[0]?.title === "App 34" && before.length === 30, `${before[0]?.title}, ${before.length} listed`)
const few = before.slice(0, 20).map((app) => app.slug).reverse()
await client.mutation(api.apps.arrange, { key, slugs: [...few, ...few.slice(0, 9), "nothere123"] })
const after = await mine(key)
check("the order is what was asked for", after.slice(0, 20).join() === before.slice(0, 20).map((app) => app.title).reverse().join(), after.slice(0, 3).join())
check("older ones that weren't in it stay behind it", after.slice(20).join() === before.slice(20).map((app) => app.title).join(), after.slice(20, 23).join())
await plant("New", key)
check("a new one comes first", (await mine(key))[0] === "New")
check("a made-up key can't store an order", await refused(client.mutation(api.apps.arrange, { key: other, slugs: few })))
const theirs = await plant("Theirs", other)
await client.mutation(api.apps.arrange, { key: other, slugs: [slugs[3]!, theirs] })
check("nobody moves someone else's apps", (await mine(other)).join() === "Theirs" && (await mine(key)).slice(1, 21).join() === after.slice(0, 20).join())
let stopped = 0
for (let n = 0; n < 45; n++) if (await refused(client.mutation(api.apps.arrange, { key, slugs: few }))) stopped++
check("and there is a limit to how often", stopped > 5, `${stopped} of 45 refused`)
for (const slug of await client.query(api.apps.mine, { key }).then((all) => all.map((app) => app.slug))) await helper.mutation(internal.testing.expireNow as any, { slug })
for (const slug of [...slugs, theirs]) await helper.mutation(internal.testing.expireNow as any, { slug })
await finish()
