// The worker that makes apps, for real under wrangler, with pretend ones of the model, the machine and Convex. Everything runs at
// once, and in the middle of it the worker is killed: once while it writes, checks, plays and thinks about what it played.
// bun run runtime && bun e2e/loop-durable.ts
import { Database } from "bun:sqlite"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EXAMPLE, GAME_EXAMPLE } from "../shared/example.gen.ts"
import { CHANGE_FORMAT, GUIDE } from "../shared/guide.ts"
import type { Job, News } from "../shared/loop.ts"
import { firstMessage } from "../shared/making.ts"
import { NAMING } from "../shared/naming.ts"
import { RULES, TURN, VERDICT } from "../shared/playtest.ts"

const SECRET = "only-for-this-test-0123456789abcdef"
const root = join(import.meta.dir, "..")
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const began = performance.now()
let failed = 0
const check = (name: string, good: boolean, detail: unknown = "") => {
  if (!good) failed++
  console.log(`${good ? "ok  " : "FAIL"} ${name}${good ? "" : `: ${typeof detail === "string" ? detail : JSON.stringify(detail)?.slice(0, 600)}`}`)
}

// What was said to the pretend ones, for each build. Its name is in the request, so in everything that comes from it.
interface Asked { readonly at: number; readonly role: string; readonly body: any; readonly headers: Record<string, string> }
interface Told { readonly asked: Array<Asked>; readonly news: Array<News & { at: number }>; readonly built: Array<any>; readonly acts: Array<any>; readonly paths: Array<string>; spent: number; endings: number }
const all = new Map<string, Told>()
const of = (name: string): Told => {
  if (!all.has(name)) all.set(name, { asked: [], news: [], built: [], acts: [], paths: [], spent: 0, endings: 0 })
  return all.get(name)!
}
const nameIn = (text: string): string => /\[([a-z-]+)\]/.exec(text)?.[1] ?? "?"
const count = (name: string, role: string) => of(name).asked.filter((one) => one.role === role).length

/** The builds that stand still at the moment the worker is killed. */
const held = new Set<string>()
const forever = () => new Promise<never>(() => {})
const file = (name: string, version: number) => `// [${name}] version ${version}\nexport default { version: ${version} }`
const whole = (name: string, version: number) => `TITLE: Title ${version}\n\`\`\`ts\n${file(name, version)}\n\`\`\``
const picture = (size = 40) => Buffer.from(crypto.getRandomValues(new Uint8Array(30))).toString("base64").repeat(size)
const seen = (size?: number) => ({ pictures: [{ of: "Ada's phone now", jpeg: picture(size) }, { of: "Grace's phone now", jpeg: picture(size) }], controls: ["1 button Add"], text: "Dinner", notes: [], errors: [] })

/** What the model says, or how it goes wrong. */
type Say = { readonly text: string; readonly cost: number; readonly slow?: boolean; readonly hold?: boolean; readonly breaks?: boolean; readonly thoughts?: boolean; readonly status?: number }
const turn = (extra: object) => JSON.stringify({ seen: "A list", who: "Ada", actions: [], done: true, problems: [], ...extra })
const say = (name: string, role: string, at: number, body: any): Say => {
  if (role === "namer") return { text: JSON.stringify({ title: `Name of ${name}`, picture: "pizza" }), cost: 0.0001 }
  if (role === "writer") {
    if (name === "broken" && at === 1) return { text: "TITLE: Ha", cost: 0.0007, breaks: true }
    if (name === "only-thinks" && at === 1) return { text: "", cost: 0.004, thoughts: true }
    if (name === "refused") return { text: "", cost: 0, status: 400 }
    if (name === "kill-write" && at === 1) return { text: "TITLE: Half", cost: 0.0009, hold: true }
    if (name === "change") return { text: `<<<<<<< FIND\nconst tip = 0\n=======\nconst tip = 10\n>>>>>>> END`, cost: 0.002 }
    if (name === "newer-store" || (name === "lost-phase" && at === 1)) return { text: "A long story", cost: 0.0005, hold: true }
    if (name === "out-of-time") return { text: "A long story", cost: 0.0005, hold: true }
    if (name === "unwanted-early") return { text: "A long story", cost: 0.0005, hold: true }
    return { text: whole(name, at), cost: 0.003, slow: name === "new" }
  }
  if (name === "sent-back" && body.messages.length === 2 && at === 1) return { text: turn({ done: false, actions: [{ do: "tap", control: 1 }] }), cost: 0.0004 }
  if (name === "sent-back" && at === 2) return { text: turn({ problems: [{ how_bad: "cannot be used", what: "Nothing happens.", fix: "Make Add work." }, { how_bad: "small", what: "Grey.", fix: "Blue." }] }), cost: 0.0004 }
  if (name === "all-turns" && role === "player") return { text: turn({ done: false, who: "Grace", actions: [{ do: "wait", seconds: 1 }] }), cost: 0.0002 }
  if (name === "bad-json" && at === 1) return { text: `{"seen":"cut`, cost: 0.0003 }
  if (name === "kill-play" && at === 1) return { text: turn({ done: false, actions: [{ do: "tap", control: 1 }] }), cost: 0.0004 }
  if (name === "in-time") return { text: `{"seen":"Half`, cost: 0.0006, hold: true }
  if (name === "kill-think" && at === 1) return { text: `{"seen":"Half`, cost: 0.0006, hold: true }
  return { text: turn({}), cost: 0.0004 }
}

const model = async (request: Request): Promise<Response> => {
  const body = await request.json() as any
  const text = JSON.stringify(body.messages.slice(1))
  const name = nameIn(text)
  const start = body.messages[0].content
  const role = start === NAMING ? "namer" : start !== RULES ? "writer" : "problems" in body.response_format.json_schema.schema.properties && "done" in body.response_format.json_schema.schema.properties ? "player" : "judge"
  of(name).asked.push({ at: performance.now(), role, body, headers: Object.fromEntries(request.headers) })
  const { breaks, cost, hold, slow, status, text: reply, thoughts } = say(name, role, count(name, role), body)
  // Its name is asked for at the same time and is paid too, so that has to be there first.
  if (status !== undefined) await pause(800)
  if (status !== undefined) return new Response(JSON.stringify({ error: { message: `No: ${text.slice(0, 200)}` } }), { status })
  const line = (chunk: object) => new TextEncoder().encode(`data: ${JSON.stringify({ id: "x", ...chunk })}\n\n`)
  return new Response(new ReadableStream({
    async start(out) {
      const send = (part: object) => { try { out.enqueue(line(part)) } catch { /* It was killed. */ } }
      out.enqueue(new TextEncoder().encode(": OPENROUTER PROCESSING\n\n"))
      send({ choices: [{ delta: { reasoning: "Let me think. ".repeat(20) } }] })
      if (slow) for (let n = 0; n < 12; n++) { send({ choices: [{ delta: { reasoning: "And think. ".repeat(100) } }] }); await pause(200) }
      const half = Math.ceil(reply.length / 2)
      // It counts up, so half of it is on the bill as soon as half of it is there.
      send({ choices: [{ delta: { content: reply.slice(0, half) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: cost / 2 } })
      if (hold || breaks) {
        of(name).spent += cost / 2
        if (hold) {
          // Enough goes by for more than one word on how far it is.
          for (let n = 0; n < 8; n++) { await pause(300); send({ choices: [{ delta: { reasoning: "More. " } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: cost / 2 } }) }
          held.add(name)
          return
        }
        send({ error: { message: "The host is gone", code: 502 }, choices: [] })
        return out.close()
      }
      of(name).spent += cost
      send({ choices: [{ delta: { content: reply.slice(half) }, finish_reason: thoughts ? "length" : "stop" }] })
      send({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 9, cost } })
      out.enqueue(new TextEncoder().encode("data: [DONE]\n\n"))
      out.close()
    }
  }), { headers: { "content-type": "text/event-stream" } })
}

const sessions = new Map<string, string>()
const machine = async (request: Request, path: string): Promise<Response> => {
  const body = await request.json() as any
  const name = body.session === undefined ? nameIn(body.source ?? body.js) : sessions.get(body.session) ?? "?"
  const told = of(name)
  told.paths.push(path)
  if (path === "/build") {
    told.built.push(body)
    if (name === "kill-check" && told.built.length === 1) { held.add(name); return forever() }
    if (name === "fixed" && told.built.length === 1) return Response.json({ ok: false, stage: "compile", errors: ["Line 2: no such thing as Lisst"] })
    return Response.json({ ok: true, js: `js of ${body.source}`, css: "css", screenshot: `shot${told.built.length}`, facts: [] })
  }
  if (path === "/play/open") {
    const session = `${name} ${told.paths.length}`
    sessions.set(session, name)
    return Response.json({ session, seen: seen(name === "new" ? 40_000 : undefined) })
  }
  if (path === "/play/act") {
    told.acts.push(body)
    if (name === "kill-play" && told.acts.length === 1) { held.add(name); return forever() }
    // Still busy with what it was told before.
    if (name === "kill-play" && told.acts.length === 2) return Response.json(null)
    return Response.json(seen())
  }
  return Response.json(path === "/play/wide" ? picture() : null)
}

const convex = async (request: Request): Promise<Response> => {
  const news = await request.json() as News
  const told = of(news.appId)
  told.news.push({ ...news, at: performance.now() })
  if (news.type === "end" && news.appId === "late-end" && told.endings++ < 2) return new Response("Away", { status: 503 })
  const wanted = !(news.appId === "unwanted" && news.type === "step" && news.step === "testing") && !(news.appId === "unwanted-early" && news.type === "written") && news.appId !== "gone"
  return Response.json({ wanted })
}

const outside = Bun.serve({
  port: 0, hostname: "127.0.0.1", idleTimeout: 120, maxRequestBodySize: 60_000_000,
  fetch: (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === "/api/v1/chat/completions") return model(request)
    if (request.headers.get("authorization") !== `Bearer ${SECRET}`) return new Response("Not found", { status: 404 })
    return pathname === "/api/loop" ? convex(request) : machine(request, pathname)
  }
})

const state = await mkdtemp(join(tmpdir(), "pecu-loop-"))
const free = Bun.serve({ port: 0, fetch: () => new Response() })
const port = free.port
await free.stop(true)
const site = `http://127.0.0.1:${port}`
let log = ""
let running: Bun.Subprocess<"ignore", "pipe", "pipe"> | null = null
const familyOf = async (pid: number): Promise<Array<number>> => {
  const own = (await Bun.file(`/proc/${pid}/task/${pid}/children`).text().catch(() => "")).split(" ").filter(Boolean).map(Number)
  return [pid, ...(await Promise.all(own.map(familyOf))).flat()]
}
/** Everything at once, with no chance to put anything away. */
const kill = async () => {
  if (running === null) return
  for (const pid of (await familyOf(running.pid)).reverse()) { try { process.kill(pid, "SIGKILL") } catch { /* It went by itself. */ } }
  await running.exited
  running = null
}
const start = async () => {
  const vars = { PECU_LOOP_SECRET: SECRET, PECU_BUILDER_SECRET: SECRET, OPENROUTER_API_KEY: "none", CONVEX_SITE: outside.url.origin, INSTABOX_BUILDER_URL: outside.url.origin, PECU_MODEL_HOST: outside.url.origin, PECU_ENV: "test" }
  running = Bun.spawn([
    "node", join(root, "node_modules/wrangler/bin/wrangler.js"), "dev", "--config", join(root, "loop/wrangler.jsonc"), "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0",
    "--persist-to", state, "--show-interactive-dev-session=false", ...Object.entries(vars).flatMap(([key, value]) => ["--var", `${key}:${value}`])
  ], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } })
  for (const stream of [running.stdout, running.stderr]) void (async () => { for await (const part of stream) log += new TextDecoder().decode(part) })()
  for (let n = 0; n < 200; n++) {
    if (await fetch(`${site}/health`).then((answer) => answer.ok, () => false)) return
    await pause(150)
  }
  throw new Error(`The worker didn't start:\n${log.slice(-2000)}`)
}

const folder = join(state, "v3/do/pecu-loop-Loop")
/** Changes what a build has stored while the worker is down. `table` finds one of Pi's tables by a column only that one has. */
const spoil = async (build: string, how: (database: Database, table: (column: string) => string) => void) => {
  for (const file of (await readdir(folder)).filter((one) => one.endsWith(".sqlite") && one !== "metadata.sqlite")) {
    const database = new Database(join(folder, file))
    const tables = (database.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(({ name }) => name)
    const mine = tables.includes("shelf") && (database.query("SELECT text FROM shelf WHERE key = 'job'").get() as { text: string } | null)?.text.includes(`[${build}]`) === true
    if (mine) how(database, (column) => tables.find((name) => database.query("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(name, column) !== null)!)
    database.close()
    if (mine) return
  }
  throw new Error(`Nothing is stored for ${build}`)
}

const jobOf = (name: string, extra: Partial<Job> = {}): Job => ({ appId: name, changeId: null, build: 1, request: `Split our dinner bill [${name}]`, title: "", source: null, change: null, rows: [], until: Date.now() + 600_000, ...extra })
const post = (job: unknown, secret = SECRET) => fetch(`${site}/build`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify(job) }).then((answer) => answer.status)
const until = async (what: string, good: () => boolean, seconds: number) => {
  for (const stop = performance.now() + seconds * 1000; performance.now() < stop; await pause(50)) if (good()) return
  check(`${what} within ${seconds} s`, false, log.slice(-1500))
}
const ends = (name: string) => of(name).news.filter((news) => news.type === "end")
const end = (name: string) => ends(name).at(-1) as (News & { type: "end" }) | undefined
const steps = (name: string) => of(name).news.flatMap((news) => news.type === "step" ? [news.step] : []).join(" ")
const paid = (name: string) => Math.abs((end(name)?.cost ?? -1) - of(name).spent) < 1e-9

try {
  await start()
  console.log(`     the worker runs after ${((performance.now() - began) / 1000).toFixed(1)} s`)
  const change: Partial<Job> = { changeId: "c1", title: "Dinner", source: "// [change]\nconst tip = 0\nexport default {}\n", change: "Add a tip of 10%", rows: [{ by: "marta", text: "x".repeat(2_600_000) }] }
  const jobs = [
    ...["new", "fixed", "sent-back", "all-turns", "bad-json", "broken", "only-thinks", "refused", "unwanted", "unwanted-early", "gone", "late-end", "kill-write", "kill-check", "kill-play", "kill-think", "lost-phase", "newer-store"].map((name) => jobOf(name)),
    jobOf("change", change),
    // Their time runs out while the worker is down or just after.
    ...["out-of-time", "in-time"].map((name) => jobOf(name, { until: Date.now() + 15_000 }))
  ]
  check("every job is taken", (await Promise.all(jobs.map((job) => post(job)))).every((status) => status === 202))
  check("the same job again is taken too", (await Promise.all([post(jobs[0]), post(jobs[0])])).every((status) => status === 202))
  check("a wrong secret, another path and half a job are nothing", (await Promise.all([
    post(jobs[0], "wrong"), post({ appId: "x" }), fetch(`${site}/build`).then((answer) => answer.status), fetch(`${site}/other`, { method: "POST" }).then((answer) => answer.status)
  ])).every((status) => status === 404))

  const killed = ["kill-write", "kill-check", "kill-play", "kill-think"]
  // Two that a later release can't go on with: the build has no such step any more, or Pi can't read what is stored.
  const still = [...killed, "out-of-time", "in-time", "lost-phase", "newer-store"]
  const ended = (name: string) => ends(name).length > (name === "late-end" ? 2 : 0)
  await until("the rest ends and these stand still", () => jobs.every(({ appId }) => still.includes(appId) ? held.has(appId) : ended(appId)), 30)
  // What is on the bill is written down within a second.
  await pause(1500)
  await kill()
  await spoil("lost-phase", (database, table) => database.run(`UPDATE "${table("abort_requested")}" SET record = replace(record, '"said"', '"sang"') WHERE kind = 'pecu.build'`))
  await spoil("newer-store", (database, table) => {
    database.run(`UPDATE "${table("version")}" SET version = 99`)
    database.run("UPDATE shelf SET text = ? WHERE key = 'until'", [String(Date.now() - 70 * 60_000 + 25_000)])
  })
  const down = performance.now()
  await start()
  // Nobody calls it: it has to wake up by itself.
  await until("everything ends", () => jobs.every(({ appId }) => ended(appId) || appId === "newer-store"), 45)
  // It can't be opened a few times first.
  await until("what can't be read any more goes", () => /BuildStuck/.test(log), 50)
  console.log(`     Convex hears of them again ${killed.map((name) => ((of(name).news.find((news) => news.at > down)!.at - down) / 1000).toFixed(1)).join(", ")} s after that`)
  console.log(`     killed, and everything done ${((performance.now() - down) / 1000).toFixed(1)} s later`)

  const first = of("new")
  const [writer] = first.asked.filter((one) => one.role === "writer")
  check("a new app comes out, with its title and picture", end("new")?.made?.title === "Title 1" && end("new")?.made?.source === `${file("new", 1)}\n` && end("new")?.made?.screenshot === "shot1", end("new"))
  check("it has a name while it is written", first.news.some((news) => news.type === "name" && news.title === "Name of new" && news.art === "pizza") && first.news.findIndex((news) => news.type === "name") < first.news.findIndex((news) => news.type === "step" && news.step === "testing"))
  check("the steps are told in order", steps("new") === "writing testing testing", steps("new"))
  const written = first.news.flatMap((news) => news.type === "written" ? [news] : [])
  check("how far it is goes up, at most twice a second", written.length >= 2 && written.every((news, n) => n === 0 || news.written > written[n - 1]!.written) && (written.at(-1)!.at - written[0]!.at) / (written.length - 1) > 450, written)
  check("posted three times it is made once", count("new", "writer") === 1 && ends("new").length === 1)
  check("the guide goes out unchanged", writer?.body.messages[0].role === "system" && writer.body.messages[0].content === GUIDE(EXAMPLE, GAME_EXAMPLE) && writer.body.messages[1].content === firstMessage(jobs[0]!) && writer.body.messages.length === 2)
  const { messages: _, ...settings } = writer?.body ?? {}
  check("the request has what it has today and nothing else", Bun.deepEquals(settings, {
    model: "~deepseek/deepseek-flash-latest:nitro", reasoning: { effort: "low" }, max_tokens: 30000, stream: true, usage: { include: true }, provider: { data_collection: "deny", require_parameters: true }
  }), settings)
  const namer = first.asked.find((one) => one.role === "namer")?.body
  check("the name is asked for without thinking", Bun.deepEquals(namer?.reasoning, { enabled: false }) && namer.max_tokens === 120 && namer.response_format.json_schema.name === "answer", namer)
  const headers = JSON.stringify([...all.values()].flatMap((told) => told.asked.map((one) => one.headers)))
  check("nothing says it is Pi", !/earendil|pi-durable|pi-ai|pi\.dev|http-referer|x-title|x-session-id/i.test(headers), Object.keys(writer?.headers ?? {}))
  const pictures = first.asked.find((one) => one.role === "player")?.body.messages[1].content
  check("pictures larger than a row arrive whole", pictures?.length === 3 && pictures[1].image_url.url.length > 1_500_000 && pictures[1].image_url.url.startsWith("data:image/jpeg;base64,"))

  const changed = of("change")
  check("a change comes out as an edit of the file", end("change")?.made?.source === "// [change]\nconst tip = 10\nexport default {}\n" && end("change")?.changeId === "c1", end("change")?.made?.source)
  check("a change is told nothing about a name or how far it is", !changed.news.some((news) => news.type === "name" || news.type === "written"))
  check("rows larger than a row arrive whole", changed.built[0]?.rows[0].text.length === 2_600_000)

  const fixes = of("fixed").asked.filter((one) => one.role === "writer")
  check("an error goes back to the writer and the next one comes out", end("fixed")?.made?.title === "Title 2" && steps("fixed") === "writing testing fixing testing testing", [steps("fixed"), end("fixed")?.made?.title])
  check("the writer sees its own reply without its thoughts, and the error", fixes.length === 2 && Bun.deepEquals(fixes[1]!.body.messages[2], { role: "assistant", content: whole("fixed", 1) }) && fixes[1]!.body.messages[3].content.startsWith("That did not work:\n- Line 2: no such thing as Lisst\n\n") && fixes[1]!.body.messages[3].content.endsWith(CHANGE_FORMAT), fixes[1]?.body.messages.slice(2))

  const back = of("sent-back").asked
  const second = back.filter((one) => one.role === "player")[1]?.body.messages
  check("a playtest that finds something sends it back", end("sent-back")?.made?.title === "Title 2" && back.filter((one) => one.role === "writer")[1]?.body.messages[3].content.startsWith("It works, but two people tried it and this has to be better:\n- Nothing happens. Make Add work.\n\n") === true, end("sent-back")?.made?.title)
  check("only the newest pictures go along", second?.[1].content.every((part: any) => part.type === "text") && second[3].content.filter((part: any) => part.type === "image_url").length === 2, second)
  check("the next one who plays knows what was wrong", JSON.stringify(back.filter((one) => one.role === "player")[2]?.body.messages[1]).includes("Last time you found these problems. Check that they are gone:\\n- Nothing happens. Make Add work."))
  const judge = of("all-turns").asked.filter((one) => one.role === "judge")
  check("after six turns only the verdict is left", count("all-turns", "player") === 6 && judge.length === 1 && judge[0]!.body.messages.at(-1).content.at(-1).text.startsWith("That was the last action.") && of("all-turns").paths.filter((path) => path === "/play/wide").length === 1, [count("all-turns", "player"), judge.length])
  check("every phone that was opened is closed", ["new", "sent-back", "all-turns", "change"].every((name) => of(name).paths.filter((path) => path === "/play/open").length === of(name).paths.filter((path) => path === "/play/close").length))

  check("a turn that isn't JSON is asked for again", count("bad-json", "player") === 2 && end("bad-json")?.made != null)
  check("a reply that breaks off is asked for again and both are paid", count("broken", "writer") === 2 && end("broken")?.made != null && paid("broken"), [end("broken")?.cost, of("broken").spent])
  const efforts = of("only-thinks").asked.filter((one) => one.role === "writer").map((one) => one.body.reasoning)
  check("a reply that was only thinking is asked for again without it", Bun.deepEquals(efforts, [{ effort: "low" }, { enabled: false }]) && end("only-thinks")?.made != null && paid("only-thinks"), efforts)
  const tries = of("broken").asked.filter((one) => one.role === "writer").map((one) => one.at)
  check("it is asked for again after a second, not at the next heartbeat", tries[1]! - tries[0]! < 5000, tries)
  check("a refused request ends it at once, with nothing", count("refused", "writer") === 1 && end("refused")?.made === null)
  check("an unwanted one stops before it is built, and says what it cost", of("unwanted").built.length === 0 && end("unwanted")?.made === null && paid("unwanted") && end("unwanted")!.cost > 0, end("unwanted"))
  check("one that is no longer wanted while it is written stops there", count("unwanted-early", "writer") === 1 && end("unwanted-early")?.made === null && paid("unwanted-early"), [end("unwanted-early"), of("unwanted-early").spent])
  check("one that was gone before it began asks nothing", of("gone").asked.length === 0 && end("gone")?.cost === 0)
  check("the end is told until Convex has it", ends("late-end").length === 3 && ends("late-end").every((news) => JSON.stringify({ ...news, at: 0 }) === JSON.stringify({ ...ends("late-end")[0], at: 0 })))

  check("killed while writing, it writes that once more", count("kill-write", "writer") === 2 && end("kill-write")?.made != null && paid("kill-write"), [count("kill-write", "writer"), end("kill-write")?.cost, of("kill-write").spent])
  check("killed while checking, it checks again and writes nothing again", count("kill-check", "writer") === 1 && of("kill-check").built.length === 2 && end("kill-check")?.made != null && paid("kill-check"), [count("kill-check", "writer"), of("kill-check").built.length])
  const acts = of("kill-play").acts.map((act) => act.actions.length)
  check("killed while playing, it goes on with the same phones and does nothing twice", count("kill-play", "writer") === 1 && count("kill-play", "player") === 2 && of("kill-play").built.length === 1 && Bun.deepEquals(acts, [1, 0, 0]) && of("kill-play").paths.filter((path) => path === "/play/open").length === 1 && paid("kill-play"), [count("kill-play", "player"), acts, of("kill-play").paths])
  check("killed while thinking about it, it thinks once more", count("kill-think", "writer") === 1 && count("kill-think", "player") === 2 && of("kill-think").paths.filter((path) => path === "/play/open").length === 1 && end("kill-think")?.made != null && paid("kill-think"), [count("kill-think", "player"), end("kill-think")?.cost, of("kill-think").spent])
  check("the name is asked for once, killed or not", [...all].every(([name, told]) => told.asked.filter((one) => one.role === "namer").length <= 1 || (check(`the name of ${name}`, false), false)))
  check("the time counts on while it is down: nothing works yet, so nothing comes out", end("out-of-time")?.made === null && end("out-of-time")!.cost > 0, end("out-of-time"))
  check("and what works by then comes out", end("in-time")?.made?.title === "Title 1" && of("in-time").built.length === 1, end("in-time"))
  check("one whose step is gone ends with nothing, and is paid", end("lost-phase")?.made === null && end("lost-phase")!.cost > 0 && count("lost-phase", "writer") === 2, end("lost-phase"))
  check("one that Pi can't read any more is thrown away in the end", ends("newer-store").length === 0 && /BuildStuck/.test(log))
  const settingsOf = (role: string) => {
    const { messages: _messages, ...rest } = of("all-turns").asked.find((one) => one.role === role)?.body ?? {}
    return rest
  }
  const playing = (schema: object) => ({
    model: "~deepseek/deepseek-flash-latest:nitro", reasoning: { effort: "low" }, max_tokens: 6000, stream: true, usage: { include: true }, provider: { data_collection: "deny", require_parameters: true },
    response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } }
  })
  check("the one who plays and the one who judges are asked as today", Bun.deepEquals(settingsOf("player"), playing(TURN)) && Bun.deepEquals(settingsOf("judge"), playing(VERDICT)), [settingsOf("player"), settingsOf("judge")])
  check("each one is paid what the model asked", jobs.every(({ appId }) => paid(appId) || appId === "newer-store"), jobs.filter(({ appId }) => !paid(appId)).map(({ appId }) => [appId, end(appId)?.cost, of(appId).spent]))

  await pause(1000)
  check("the log has nothing anyone typed or the model said", !/dinner|Title \d|Line 2|\[[a-z]+-?[a-z]*\] version/i.test(log.replaceAll(/\[wrangler[^\]]*\]/g, "")), log.match(/.*(dinner|Title \d|Line 2).*/i)?.[0])
  check("failures are told by their name", /ModelFailed/.test(log) && !/PlaytestFailed/.test(log) && [...log.matchAll(/BuildFailed\W[^}]*}/g)].every(([said]) => said.includes("task_faulted")), log.match(/.*(BuildFailed|PlaytestFailed)[\s\S]{0,300}/)?.[0])
  await kill()
  const files = (await readdir(folder)).filter((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite")
  const left = files.flatMap((name) => {
    const database = new Database(join(folder, name))
    const tables = database.query("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => (row as { name: string }).name).filter((table) => !/^(sqlite_|__miniflare)/.test(table))
    const rows = tables.filter((table) => (database.query(`SELECT count(*) AS n FROM "${table}"`).get() as { n: number }).n > 0)
    database.close()
    return rows
  })
  const alarms = new Database(join(folder, "metadata.sqlite"))
  const armed = alarms.query("SELECT name FROM sqlite_master WHERE type = 'table'").all().flatMap((row) => alarms.query(`SELECT * FROM "${(row as { name: string }).name}"`).all())
  alarms.close()
  check("no alarm is left either", armed.length === 0, armed)
  check("nothing is left of any of them", files.length >= jobs.length && left.length === 0, [files.length, left])
} finally {
  await kill()
  await outside.stop(true)
  if (failed > 0) await Bun.write(join(root, "test-output/loop-durable.log"), log)
  await rm(state, { recursive: true, force: true })
}
console.log(`${failed === 0 ? "PASSED" : `FAILED: ${failed}`} in ${((performance.now() - began) / 1000).toFixed(0)} s`)
process.exit(failed === 0 ? 0 : 1)
