// Measures the loop that makes apps, whichever one that is: the same apps and changes, asked for through Pecu's own functions on the
// local backend, and judged afterwards by someone who took no part in making them.
//
//   OPENROUTER_API_KEY=... bun scripts/compare.ts <name> [--runs 2] [--budget 6]     makes, judges and shows what is missing for <name>
//   PECU_LOOP_URL=... PECU_LOOP_SECRET=... OPENROUTER_API_KEY=... bun scripts/compare.ts new     the same for the loop behind that address
//   ... --only-make     leaves the judging to another checkout. A branch with a new loop may have another judge too, and only one judge compares.
//   bun scripts/compare.ts --show old new     both next to each other, and which differences mean something
//   bun scripts/compare.ts <name> --judge-again     when the judge changed: judges the saved apps again, makes none
//
// On a machine without the key, PECU_MODEL_HOST is where scripts/model-proxy.ts can be reached, and any OPENROUTER_API_KEY will do.
//
// PECU_LOOP_START is a command that runs that loop on this machine. It starts with each batch and ends with it, and finds
// INSTABOX_BUILDER_URL, PECU_BUILDER_SECRET, PECU_LOOP_URL, PECU_LOOP_SECRET, CONVEX_SITE and OPENROUTER_API_KEY in its environment.
// scripts/compare-loop.sh is that for the worker in loop/.
//
// Everything is in compare/<name>/: a file with the numbers for each run, and each app's code and picture. What is in there is never
// made or judged again, so a run that stopped goes on where it was.
import { ConvexHttpClient } from "convex/browser"
import { Effect } from "effect"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { api } from "../convex/_generated/api"

interface New { readonly id: string; readonly request: string }
interface Change {
  readonly id: string
  readonly start: string
  readonly title: string
  readonly request: string
  readonly change: string
  /** What three people put in it before. `$0` is the first one's id. */
  readonly rows: ReadonlyArray<{ readonly by: 0 | 1 | 2; readonly table: string; readonly key: string; readonly data: Record<string, unknown> }>
  /** On the first screen before the change, so it has to be there after it too. */
  readonly keeps: ReadonlyArray<string>
}

const NEW: ReadonlyArray<New> = [
  { id: "costs", request: "We're five on a ski weekend. Everyone puts in what they paid, like petrol or groceries, and we see who owes whom at the end." },
  { id: "vote", request: "Vote on which film we watch on Saturday. Anyone can suggest one, everyone has one vote and can change it." },
  { id: "packing", request: "Packing list for a week in a cabin. Everyone can add things and take one on, so we see what nobody is bringing yet." },
  { id: "rota", request: "A cleaning rota for our flat of four: kitchen, bathroom, bins and floors. The jobs move on every week, and whoever did theirs ticks it off." },
  { id: "quiz", request: "A quiz about capital cities with 8 questions. Everyone answers on their own phone at the same time, and we see the scores at the end." },
  { id: "scores", request: "A score board for our darts evening. We add who won each round and see who is on top." },
  { id: "hockey", request: "Air hockey for two, each on their own phone. First to 5 goals wins." },
  { id: "spesa", request: "La lista della spesa di casa: ognuno aggiunge quello che manca, e chi va al supermercato spunta quello che ha preso." }
]
const CHANGES: ReadonlyArray<Change> = [
  {
    id: "bill+tip", start: "runtime/samples/bill.ts", title: "Dinner bill",
    request: "Split our dinner bill. Everyone ticks what they had and sees what they owe.",
    change: "Add a tip: a choice of 0, 10 or 15 percent, the same for everyone, shared by what each person had.",
    rows: [
      { by: 0, table: "items", key: "a", data: { name: "Carbonara", price: 12.5 } },
      { by: 0, table: "items", key: "b", data: { name: "Bottle of wine", price: 18 } },
      { by: 1, table: "items", key: "c", data: { name: "Tiramisu", price: 6 } },
      { by: 0, table: "shares", key: "items:a/$0", data: { itemId: "items:a", personId: "$0" } },
      { by: 0, table: "shares", key: "items:b/$0", data: { itemId: "items:b", personId: "$0" } },
      { by: 1, table: "shares", key: "items:b/$1", data: { itemId: "items:b", personId: "$1" } },
      { by: 2, table: "shares", key: "items:b/$2", data: { itemId: "items:b", personId: "$2" } },
      { by: 1, table: "shares", key: "items:c/$1", data: { itemId: "items:c", personId: "$1" } }
    ],
    keeps: ["Carbonara", "Bottle of wine", "Tiramisu", "Marta", "Luca", "Sofia"]
  },
  {
    id: "vote+three", start: "compare/start/vote.ts", title: "Friday dinner vote",
    request: "Vote on where we eat on Friday. Anyone can suggest a place and everyone has one vote.",
    change: "Let everyone vote for up to three places instead of one.",
    rows: [
      { by: 0, table: "places", key: "da enzo", data: { name: "Da Enzo", address: "", placeId: "" } },
      { by: 1, table: "places", key: "sushi yama", data: { name: "Sushi Yama", address: "", placeId: "" } },
      { by: 2, table: "places", key: "burger corner", data: { name: "Burger Corner", address: "", placeId: "" } },
      { by: 0, table: "votes", key: "$0", data: { placeKey: "da enzo" } },
      { by: 1, table: "votes", key: "$1", data: { placeKey: "sushi yama" } },
      { by: 2, table: "votes", key: "$2", data: { placeKey: "da enzo" } }
    ],
    keeps: ["Da Enzo", "Sushi Yama", "Burger Corner", "2 votes"]
  },
  {
    id: "packing+many", start: "compare/start/packing.ts", title: "Camping packing list",
    request: "A packing list for our camping weekend. Everyone can add things and say which ones they bring.",
    change: "Add how many of each thing we need, and let people say how many of it they bring.",
    rows: [
      { by: 0, table: "items", key: "a", data: { name: "Tent" } },
      { by: 0, table: "items", key: "b", data: { name: "Camping stove" } },
      { by: 1, table: "items", key: "c", data: { name: "Torches" } },
      { by: 2, table: "items", key: "d", data: { name: "First aid kit" } },
      { by: 0, table: "brings", key: "items:a/$0", data: { itemId: "items:a", personId: "$0" } },
      { by: 1, table: "brings", key: "items:c/$1", data: { itemId: "items:c", personId: "$1" } },
      { by: 2, table: "brings", key: "items:c/$2", data: { itemId: "items:c", personId: "$2" } }
    ],
    keeps: ["Tent", "Camping stove", "Torches", "First aid kit", "Marta", "Luca", "Sofia"]
  },
  {
    id: "scores+fix", start: "compare/start/scores.ts", title: "Table tennis scoreboard",
    request: "A score board for our table tennis evening. We add who played whom and the score, and see who is on top.",
    change: "Let us correct a result that was typed in wrong, and show everyone's points for and against in the standings.",
    rows: [
      { by: 0, table: "players", key: "marta", data: { name: "Marta" } },
      { by: 0, table: "players", key: "luca", data: { name: "Luca" } },
      { by: 0, table: "players", key: "sofia", data: { name: "Sofia" } },
      { by: 0, table: "matches", key: "a", data: { a: "Marta", b: "Luca", scoreA: 11, scoreB: 7 } },
      { by: 1, table: "matches", key: "b", data: { a: "Luca", b: "Sofia", scoreA: 11, scoreB: 9 } },
      { by: 2, table: "matches", key: "c", data: { a: "Marta", b: "Sofia", scoreA: 11, scoreB: 4 } }
    ],
    keeps: ["Marta", "Luca", "Sofia", "3 matches played", "Marta vs Sofia"]
  }
]
const SET = [...NEW.map((one) => ({ ...one, kind: "new" as const })), ...CHANGES.map((one) => ({ ...one, kind: "change" as const }))]

/** One problem as the judge wrote it. "small" is taste and doesn't count. */
interface Problem { readonly how_bad: string; readonly what: string; readonly fix: string }
interface Item {
  readonly id: string
  /** Null until it is ready or failed. */
  result: "ready" | "failed" | null
  /** On the local backend, while it is being made. */
  asked?: { readonly slug: string; readonly key: string } | undefined
  seconds?: number
  cost?: number
  /** Where it was made and with how many others at once. Seconds only compare when both are the same. */
  on?: string
  /** Seconds that one request with pictures needed to get to the model and back just before, without any work done there. An app needs about ten. */
  line?: number
  /** What builds cost that were cut off, by a stop of this script. They count as spent and in no average. */
  lost?: number
  title?: string
  why?: string
  /** Everything in the app after it was made, as the judge gets it. */
  rows?: ReadonlyArray<unknown>
  judged?: {
    readonly by: string
    /** The builder's own check, done again. Null is good. */
    check: ReadonlyArray<string> | null
    /** What was on the first screen before the change and isn't any more. */
    missing: ReadonlyArray<string>
    plays: Array<{ readonly bad: number; readonly problems: ReadonlyArray<Problem>; readonly cost: number }>
    /** Plays that broke off, for want of a machine or a model. */
    broken: number
  } | undefined
}
interface Run { readonly name: string; readonly run: number; readonly loop: string; readonly commit: string; model: string; items: Array<Item> }

const args = process.argv.slice(2)
const option = (name: string, otherwise: number) => args.includes(name) ? Number(args[args.indexOf(name) + 1]) : otherwise
const RUNS = option("--runs", 2)
const BUDGET = option("--budget", 6)
/** The backend's ports and the machine are shared, so others get their turn after this many. */
const QUEUE = Bun.which("heavy") !== null
const BATCH = option("--batch", QUEUE ? 4 : 100)
const AT_ONCE = option("--at-once", QUEUE ? 2 : 3)
const ON = `${QUEUE ? "laptop" : "machine"}, ${AT_ONCE} at once`
const MODEL_HOST = process.env.PECU_MODEL_HOST ?? "https://openrouter.ai"
/** The judge is random too, so each app is played this many times. */
const PLAYS = 2
/** Always this one, whatever the loop writes with. */
const JUDGE = "deepseek/deepseek-v4.1-flash-1214:nitro"
/** A build that takes longer is given up by Pecu itself, after eleven minutes. */
const LONGEST = 12 * 60_000

const run$ = (...command: ReadonlyArray<string>) => Bun.spawnSync(command as Array<string>).stdout.toString().trim()
/** What the judge is made of. Two loops can only be compared when this is the same. */
const judgeIs = () => {
  const files = ["convex/playtest.ts", "convex/model.ts", "builder/play.ts", "builder/tryout.ts", "builder/house.ts", "builder/compile.ts", "builder/answers.ts"]
  return new Bun.CryptoHasher("sha256").update(files.map((one) => readFileSync(one, "utf8")).join("\n") + JUDGE).digest("hex").slice(0, 10)
}

const fileOf = (name: string, run: number) => `compare/${name}/run-${run}.json`
const load = (name: string, run: number): Run =>
  existsSync(fileOf(name, run)) ? JSON.parse(readFileSync(fileOf(name, run), "utf8")) : {
    name, run, loop: process.env.PECU_LOOP_URL ?? "inside Convex", commit: run$("git", "rev-parse", "--short", "HEAD"), model: "", items: SET.map(({ id }) => ({ id, result: null }))
  }
const save = (one: Run) => {
  mkdirSync(`compare/${one.name}/run-${one.run}`, { recursive: true })
  writeFileSync(fileOf(one.name, one.run), `${JSON.stringify(one, null, 1)}\n`)
}
const sourceOf = (one: Run, item: Item) => `compare/${one.name}/run-${one.run}/${item.id}.ts`
const runsOf = (name: string) => Array.from({ length: 20 }, (_, at) => at + 1).filter((run) => existsSync(fileOf(name, run))).map((run) => load(name, run))
const spentOn = (item: Item) => (item.cost ?? 0) + (item.lost ?? 0) + (item.judged?.plays.reduce((sum, play) => sum + play.cost, 0) ?? 0)
const spent = (runs: ReadonlyArray<Run>) => runs.flatMap((one) => one.items).reduce((sum, item) => sum + spentOn(item), 0)
const isJudged = (item: Item) => item.result === "failed" || (item.judged !== undefined && item.judged.plays.length + Math.max(0, item.judged.broken - 2) >= PLAYS)
const began = performance.now()
const log = (text: string) => console.log(`${((performance.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`)

/** Does the work of a list a few at a time, and stops taking on more once the money is nearly gone. */
const each = async (runs: ReadonlyArray<Run>, todo: ReadonlyArray<readonly [Run, Item]>, work: (one: Run, item: Item) => Promise<void>) => {
  const left = [...todo]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      if (spent(runs) > BUDGET - 0.4) return log(`$${spent(runs).toFixed(2)} of $${BUDGET} is spent, so nothing new starts`)
      // One that goes wrong doesn't take the other one along: it is tried again in the next batch.
      await work(...next).catch((error: unknown) => log(`run ${next![0].run} ${next![1].id} broke off: ${String(error).slice(0, 400)}`))
    }
  }))
}

const builder = { url: `http://127.0.0.1:${process.env.PECU_BUILDER_PORT ?? 8799}`, secret: process.env.PECU_BUILDER_SECRET ?? `${crypto.randomUUID()}${crypto.randomUUID()}` }
/** The builder on this machine, with a secret of its own. Never the one people use. */
const withBuilder = async (work: () => Promise<void>) => {
  Object.assign(process.env, { INSTABOX_BUILDER_URL: builder.url, PECU_BUILDER_SECRET: builder.secret })
  const child = Bun.spawn(["bun", "builder/server.ts"], {
    env: { ...process.env, PORT: new URL(builder.url).port, CHROMIUM_ARGS: process.env.CHROMIUM_ARGS ?? "--disable-features=IsolateSandboxedIframes" }, stdout: "ignore", stderr: "inherit"
  })
  try {
    for (let at = 0; at < 60 && !(await fetch(`${builder.url}/health`).then((answer) => answer.ok, () => false)); at++) await Bun.sleep(250)
    if (child.exitCode !== null) throw new Error("The builder didn't start")
    await work()
  } finally {
    // Playwright closes its browsers on this signal and lets the server live on, so that ends a moment later.
    child.kill()
    await Promise.race([child.exited, Bun.sleep(3000)])
    child.kill("SIGKILL")
  }
}
const askBuilder = async (path: string, body: unknown): Promise<any> => {
  const answer = await fetch(`${builder.url}${path}`, { method: "POST", headers: { authorization: `Bearer ${builder.secret}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(150_000) })
  if (!answer.ok) throw new Error(`The builder said ${answer.status} to ${path}`)
  return answer.json()
}

// Making them. This part runs inside scripts/local.sh, next to the backend.

const convex = async (args: ReadonlyArray<string>, input?: string): Promise<string> => {
  const child = Bun.spawn(["node_modules/.bin/convex", ...args], { stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "pipe", stderr: "pipe" })
  const [text, wrong, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  // The first words only: what follows may repeat what it was given.
  if (code !== 0) throw new Error(`convex ${args.slice(0, 2).join(" ")}: ${wrong.replaceAll(/sk-or-[\w-]+/g, "KEY").slice(0, 300)}`)
  return text.trim()
}
const internal = async (fn: string, args: object) => JSON.parse(await convex(["run", fn, JSON.stringify(args)]) || "null")
interface Measured { readonly seconds: number | null; readonly cost: number; readonly charged: boolean; readonly title: string; readonly source: string; readonly picture: string | null }

/** Asks for a model that doesn't exist, with as much as a playtest sends along. The machine may only reach the model through another one. */
const PICTURES = Buffer.from(crypto.getRandomValues(new Uint8Array(50_000))).toString("base64")
const lineIs = async (): Promise<number> => {
  const from = performance.now()
  await fetch(`${MODEL_HOST}/api/v1/chat/completions`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model: "none/none", messages: [{ role: "user", content: PICTURES }] })
  }).then((answer) => answer.text(), () => undefined)
  return Math.round((performance.now() - from) / 100) / 10
}

const make = async (runs: ReadonlyArray<Run>) => {
  const site = process.env.VITE_CONVEX_URL ?? ""
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(site)) throw new Error("Only for the local backend")
  const client = () => new ConvexHttpClient(site)
  const newKey = () => `${crypto.randomUUID()}${crypto.randomUUID()}`

  /** Puts a finished app there, with three people in it and what they did, and asks for the change as its maker. */
  const askChange = async (one: Change, key: string): Promise<string> => {
    const { compile } = await import("../builder/compile.ts")
    const source = readFileSync(one.start, "utf8")
    const compiled = await compile(source)
    if (!compiled.ok) throw new Error(`${one.start}: ${compiled.errors.join(" ")}`)
    const { slug } = await internal("testing:plant", { title: one.title, request: one.request, source, key, ...compiled.value })
    const to = client()
    await to.mutation(api.apps.guard, { slug, key, guarded: false })
    const people = await Promise.all(["Marta", "Luca", "Sofia"].map(async (name, at) => {
      const own = at === 0 ? key : newKey()
      await client().mutation(api.room.join, { slug, key: own, name })
      return { key: own, id: (await to.query(api.room.open, { slug, key: own, apart: true }))!.me!.id }
    }))
    const named = (text: string) => text.replaceAll(/\$(\d)/g, (_, at) => people[Number(at)]!.id)
    for (const row of one.rows) {
      await to.mutation(api.room.write, { slug, key: people[row.by]!.key, op: { kind: "set", table: row.table, id: `${row.table}:${named(row.key)}`, data: JSON.parse(named(JSON.stringify(row.data))) } })
    }
    await to.mutation(api.apps.askChange, { slug, key, text: one.change })
    return slug
  }

  const measure = ({ key, slug }: { slug: string; key: string }) => internal("testing:measured", { slug, key }) as Promise<Measured | null>
  const keep = async (one: Run, item: Item, result: "ready" | "failed", seconds: number, last: Measured) => {
    const { key, slug } = item.asked!
    if (result === "ready") {
      await Bun.write(sourceOf(one, item), last.source)
      if (last.picture !== null) await Bun.write(sourceOf(one, item).replace(/ts$/, "jpg"), await (await fetch(last.picture)).arrayBuffer())
      if (CHANGES.some(({ id }) => id === item.id)) item.rows = (await client().query(api.room.state, { slug, key }))?.rows ?? []
    }
    Object.assign(item, { result, seconds: Math.round(seconds * 10) / 10, cost: last.cost, on: ON, title: last.title, asked: undefined })
    save(one)
    log(`run ${one.run} ${item.id}: ${result} after ${item.seconds} s, $${last.cost.toFixed(4)}${item.why === undefined ? "" : `, ${item.why}`}`)
  }

  const makeOne = async (one: Run, item: Item) => {
    const asked = SET.find(({ id }) => id === item.id)!
    if (item.asked !== undefined) {
      // This script was stopped while it waited. Either it was done by then, or what worked on it is gone too.
      const last = await measure(item.asked)
      if (last !== null && last.seconds !== null && last.charged) return keep(one, item, "ready", last.seconds, last)
      item.lost = (item.lost ?? 0) + (last?.cost ?? 0)
    }
    const key = newKey()
    item.line = await lineIs()
    const from = Date.now()
    const slug = asked.kind === "new" ? await client().mutation(api.apps.make, { request: asked.request, key }) : await askChange(asked, key)
    item.asked = { slug, key }
    save(one)
    const watching = client()
    let result: "ready" | "failed" | null = null
    while (result === null && Date.now() - from < LONGEST) {
      await Bun.sleep(1500)
      const now = await watching.query(api.room.open, { slug, key, apart: true })
      if (now === null) throw new Error(`${item.id} is gone`)
      if (now.step === null && now.status !== "building") result = asked.kind === "new" ? now.status as "ready" | "failed" : now.changes.at(-1)!.status === "done" ? "ready" : "failed"
    }
    const waited = (Date.now() - from) / 1000
    // What it cost comes a moment after the app.
    let last = await measure(item.asked)
    for (let at = 0; at < 10 && last?.charged !== true; at++) {
      await Bun.sleep(1000)
      last = await measure(item.asked)
    }
    if (last === null) throw new Error(`${item.id} is gone`)
    if (result !== "ready") item.why = whyOf(from)
    await keep(one, item, result ?? "failed", result === "ready" ? last.seconds ?? waited : waited, last)
  }
  /** The last thing the backend reported since then. With several at once it can be the other one's. */
  const whyOf = (from: number) => {
    const said = existsSync("test-output/local-backend.txt") ? readFileSync("test-output/local-backend.txt", "utf8") : ""
    const lines = said.split("\n").filter((line) => /NeverWorked|ModelFailed|BuilderFailed|BuildFailed/.test(line))
    return lines.at(-1)?.slice(0, 300) ?? `nothing was reported in ${Math.round((Date.now() - from) / 1000)} s`
  }

  await withBuilder(async () => {
    const loop = process.env.PECU_LOOP_URL
    if (loop !== undefined && (process.env.PECU_LOOP_SECRET ?? "") === "") throw new Error("PECU_LOOP_SECRET is missing")
    // Through its input, so that no key is among the arguments other programs can see.
    await convex(["env", "set", "--force"], Object.entries({
      OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY, INSTABOX_BUILDER_URL: builder.url, PECU_BUILDER_SECRET: builder.secret, PECU_LOG_PLAY: "1", PECU_MODEL_HOST: MODEL_HOST,
      ...(loop === undefined ? {} : { PECU_LOOP_URL: loop, PECU_LOOP_SECRET: process.env.PECU_LOOP_SECRET })
    }).map(([name, value]) => `${name}=${value}\n`).join(""))
    if (loop === undefined) for (const name of ["PECU_LOOP_URL", "PECU_LOOP_SECRET"]) await convex(["env", "remove", name]).catch(() => undefined)
    const start = process.env.PECU_LOOP_START
    const worker = start === undefined ? null : Bun.spawn(["bash", "-c", start], { detached: true, env: { ...process.env, CONVEX_SITE: "http://127.0.0.1:3211" }, stdout: Bun.file("test-output/compare-loop.txt"), stderr: "inherit" })
    try {
      if (worker !== null) for (let at = 0; at < 120 && !(await fetch(loop!).then(() => true, () => false)); at++) await Bun.sleep(500)
      const todo = runs.flatMap((one) => one.items.filter((item) => item.result === null).map((item) => [one, item] as const)).slice(0, BATCH)
      await each(runs, todo, makeOne)
    } finally {
      // With everything it started itself, or the next batch finds its port taken.
      for (const signal of ["SIGTERM", "SIGKILL"] as const) {
        if (worker === null) break
        try { process.kill(-worker.pid, signal) } catch { /* All of it is gone already. */ }
        await Bun.sleep(1500)
      }
      await convex(["env", "remove", "OPENROUTER_API_KEY"]).catch(() => undefined)
      const said = "test-output/local-backend.txt"
      if (existsSync(said)) await Bun.write(`test-output/compare-logs/${runs[0]!.name}-${Date.now()}.txt`, Bun.file(said))
    }
  })
}

// Judging them. No backend, and nothing the loop thought of them.

const judge = async (runs: ReadonlyArray<Run>) => {
  process.env.PECU_MODEL = JUDGE
  process.env.PECU_THINKING = "low"
  const { playtest } = await import("../convex/playtest.ts")
  const { compile } = await import("../builder/compile.ts")
  const by = judgeIs()
  const judgeOne = async (one: Run, item: Item) => {
    const asked = SET.find(({ id }) => id === item.id)!
    const source = readFileSync(sourceOf(one, item), "utf8")
    const rows = item.rows ?? []
    const built = await askBuilder("/build", { source, rows })
    // It is in use whatever the check says now, so it is played all the same.
    const code = built.ok === true ? { ok: true as const, value: { js: built.js as string, css: built.css as string } } : await compile(source)
    const check: ReadonlyArray<string> | null = built.ok === true ? null : built.errors
    const judged: NonNullable<Item["judged"]> = item.judged ?? { by, check, missing: [], plays: [], broken: 0 }
    judged.check = check
    if (asked.kind === "change" && code.ok) {
      const opened = await askBuilder("/play/open", { ...code.value, rows })
      const text = String(opened?.seen?.text ?? "").toLowerCase()
      judged.missing = asked.keeps.filter((word) => !text.includes(word.toLowerCase()))
      if (opened !== null) await askBuilder("/play/close", { session: opened.session })
    }
    item.judged = judged
    while (code.ok && !isJudged(item)) {
      let last: { problems?: ReadonlyArray<Problem> } = {}
      let cost = 0
      const verdict = await Effect.runPromise(playtest({
        request: asked.request, change: asked.kind === "change" ? asked.change : null, ...code.value, rows, facts: built.facts ?? [], before: [],
        onUsage: (usage) => { cost += usage.cost ?? 0 }, onTurn: (turn) => { last = turn as typeof last }
      }))
      if (verdict === null) judged.broken++
      else judged.plays.push({ bad: verdict.bad, problems: last.problems ?? [], cost })
      save(one)
    }
    save(one)
    log(`run ${one.run} ${item.id}: ${judged.check === null ? "" : "FAILS THE CHECK, "}problems ${judged.plays.map((play) => countOf(play)).join(" and ")}${judged.missing.length === 0 ? "" : `, not on the first screen any more: ${judged.missing.join(", ")}`}`)
  }
  await withBuilder(() => each(runs, runs.flatMap((one) => one.items.filter((item) => item.result === "ready" && !isJudged(item)).map((item) => [one, item] as const)).slice(0, BATCH * 2), judgeOne))
}

// Showing them.

const countOf = (play: { readonly problems: ReadonlyArray<Problem> }) => play.problems.filter((one) => one.how_bad !== "small").length
const uselessOf = (play: { readonly problems: ReadonlyArray<Problem> }) => play.problems.filter((one) => one.how_bad === "cannot be used").length
const mean = (list: ReadonlyArray<number>) => list.reduce((sum, one) => sum + one, 0) / Math.max(1, list.length)
const problemsOf = (item: Item) => item.judged === undefined || item.judged.plays.length === 0 ? null : mean(item.judged.plays.map(countOf))
/** Someone who tried it said it can't be used, or it no longer passes the check. */
const isUseless = (item: Item) => item.judged !== undefined && (item.judged.check !== null || item.judged.plays.some((play) => uselessOf(play) > 0))

const showRun = (one: Run) => {
  console.log(`\n${one.name}, run ${one.run}. Loop: ${one.loop}, commit ${one.commit}, ${one.model}`)
  console.log("| | result | made on | line | seconds | cost | check | problems | can't be used | not kept |\n|---|---|---|---|---|---|---|---|---|---|")
  for (const item of one.items) {
    const { judged } = item
    console.log(`| ${[
      item.id, item.result ?? "not made", item.on ?? "", item.line === undefined ? "" : `${item.line} s`, item.seconds?.toFixed(0) ?? "", item.cost === undefined ? "" : `$${item.cost.toFixed(3)}`,
      judged === undefined ? "" : judged.check === null ? "passes" : "fails", judged?.plays.map(countOf).join(", ") ?? "",
      judged === undefined ? "" : `${judged.plays.filter((play) => uselessOf(play) > 0).length} of ${judged.plays.length}`, judged?.missing.join(", ") ?? ""
    ].join(" | ")} |`)
  }
}

/** What the laptop needed says nothing about the machine, so those seconds stay out. */
const MEASURES = [
  { name: "seconds, on the machine", of: (item: Item) => item.result === "ready" && item.on?.startsWith("machine") === true ? item.seconds ?? null : null, show: (value: number) => value.toFixed(0) },
  { name: "cost in dollars", of: (item: Item) => item.result === null ? null : item.cost ?? null, show: (value: number) => value.toFixed(3) },
  { name: "problems per app", of: problemsOf, show: (value: number) => value.toFixed(2) }
] as const
/** For each thing asked for, the values it got in the runs. */
const valuesOf = (runs: ReadonlyArray<Run>, of: (item: Item) => number | null) =>
  SET.map(({ id }) => runs.flatMap((one) => one.items.filter((item) => item.id === id).map(of)).filter((value) => value !== null)).filter((list) => list.length > 0)
/** How far the same request is from itself, from one run to the next: the standard deviation of a single value, pooled over the set. */
const spreadOf = (lists: ReadonlyArray<ReadonlyArray<number>>) => {
  const free = lists.reduce((sum, list) => sum + list.length - 1, 0)
  return free === 0 ? null : Math.sqrt(lists.reduce((sum, list) => sum + list.reduce((all, one) => all + (one - mean(list)) ** 2, 0), 0) / free)
}
const choose = (n: number, k: number): number => k === 0 ? 1 : choose(n - 1, k - 1) * n / k
/** Fisher's exact test, both ways: how often chance alone makes counts this far apart. */
const chance = (a: number, n: number, b: number, m: number) => {
  const of = (x: number) => choose(n, x) * choose(m, a + b - x) / choose(n + m, a + b)
  const here = of(a)
  return Array.from({ length: a + b + 1 }, (_, x) => x).filter((x) => x <= n && a + b - x <= m).map(of).filter((p) => p <= here * 1.000001).reduce((sum, p) => sum + p, 0)
}

const show = (names: ReadonlyArray<string>) => {
  const all = names.map((name) => ({ name, runs: runsOf(name) }))
  for (const { runs } of all) runs.forEach(showRun)
  console.log(`\n| | ${all.map(({ name }) => name).join(" | ")} | a difference counts from |\n|---|${all.map(() => "---|").join("")}---|`)
  for (const { name, of, show: write } of MEASURES) {
    const lists = all.map(({ runs }) => valuesOf(runs, of))
    const spread = spreadOf(lists.flat())
    const runs = Math.min(...all.map((one) => one.runs.length))
    // Twice the standard error of the difference between two loops over this many requests and runs.
    const least = spread === null ? null : 2.1 * spread * Math.sqrt(2 / (SET.length * runs))
    console.log(`| ${name} | ${lists.map((list) => list.length === 0 ? "not known yet" : write(mean(list.map(mean)))).join(" | ")} | ${least === null ? "needs a second run" : `${write(least)}, with ${runs} runs each. ${write(least * Math.sqrt(runs))} with one`} |`)
  }
  const counts = (of: (item: Item) => boolean) => all.map(({ runs }) => {
    const items = runs.flatMap((one) => one.items).filter((item) => item.result !== null)
    return { yes: items.filter(of).length, of: items.length }
  })
  for (const [name, of] of [["failed", (item: Item) => item.result === "failed"], ["ready, but can't be used", isUseless]] as const) {
    const [first, second] = counts(of)
    let least = first!.yes
    while (least < first!.of && chance(first!.yes, first!.of, least, first!.of) > 0.05) least++
    console.log(`| ${name} | ${counts(of).map((one) => `${one.yes} of ${one.of}`).join(" | ")} | ${second === undefined ? `${least} of ${first!.of}` : `chance alone does this ${(100 * chance(first!.yes, first!.of, second.yes, second.of)).toFixed(0)}% of the time`} |`)
  }
  console.log(`\nSpent: ${all.map(({ name, runs }) => `${name} $${spent(runs).toFixed(2)}`).join(", ")}`)
  const judges = new Set(all.flatMap(({ runs }) => runs.flatMap((one) => one.items.flatMap((item) => item.judged === undefined ? [] : [item.judged.by]))))
  if (judges.size > 1) console.log("NOT THE SAME JUDGE: its code changed in between. Run each name with --judge-again first.")
}

/** One batch of its own process, in the laptop's queue where there is one. */
const batch = async (name: string, what: "--make" | "--judge") => {
  const self = ["bun", "scripts/compare.ts", name, what, "--runs", String(RUNS), "--budget", String(BUDGET), "--batch", String(BATCH), "--at-once", String(AT_ONCE)]
  const queue = QUEUE ? ["heavy", "pecu-compare"] : []
  const command = what === "--judge" ? [...queue, ...self] : [...queue, "flock", "/tmp/pecu-local-backend.lock", "bash", "scripts/local.sh", "--", ...self]
  const code = await Bun.spawn(command, { env: { ...process.env, TAIL_LOGS: "always" }, stdout: "inherit", stderr: "inherit" }).exited
  if (code !== 0) log(`that batch ended with ${code}`)
}

const [name = ""] = args
const wanted = () => Array.from({ length: RUNS }, (_, at) => load(name, at + 1))
if (name === "--show") show(args.slice(1))
else if (!/^[a-z][\w-]*$/.test(name)) throw new Error("Give it a name, such as old")
else if ((process.env.OPENROUTER_API_KEY ?? "") === "") throw new Error("OPENROUTER_API_KEY is missing")
else if (args.includes("--make")) await make(wanted())
else if (args.includes("--judge")) await judge(wanted())
else {
  if (args.includes("--judge-again")) for (const one of runsOf(name)) { for (const item of one.items) item.judged = undefined; save(one) }
  const answer = await fetch(`${MODEL_HOST}/api/v1/chat/completions`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.PECU_MODEL ?? "~deepseek/deepseek-flash-latest:nitro", max_tokens: 1, messages: [{ role: "user", content: "Hi" }] })
  }).then((one) => one.json()) as { model?: string }
  for (const one of wanted()) if (one.model === "") save({ ...one, model: answer.model ?? "unknown model" })
  for (const what of args.includes("--only-make") ? ["--make"] as const : ["--make", "--judge"] as const) {
    const left = () => wanted().flatMap((one) => one.items).filter((item) => what === "--make" ? item.result === null : item.result !== null && !isJudged(item)).length
    for (let before = left(), still = 0; before > 0 && still < 2;) {
      await batch(name, what)
      const now = left()
      // Nothing done twice in a row: the money is gone, or something is wrong that another try won't mend.
      still = now < before ? 0 : still + 1
      before = now
    }
  }
  show([name])
}
process.exit(0)
