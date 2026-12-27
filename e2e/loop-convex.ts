// What Convex does for the worker that makes apps (shared/loop.ts), on the local backend: SITE=http://localhost:3211 bun e2e/loop-convex.ts
// The worker, the model and the tester are stand-ins here. The backend, what it charges and the page are the real ones.
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import type { Job } from "../shared/loop.ts"
import { FREE_CREDITS } from "../shared/plan.ts"
import { check, finish, phone, picture, problems, run, sees, site } from "./lib.ts"

if (!/localhost|127\.0\.0\.1/.test(site)) throw new Error("Only for the local backend: it changes the deployment's keys.")
const out = "test-output/loop-convex"
await mkdir(out, { recursive: true })
const SECRET = "loop-secret-for-the-test"
const HERE = "http://localhost:4478"
const MINUTE = 60_000
const { css, js } = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2Q=="
/** A picture of its own for each build, so that one can't be taken for another. */
const shot = (name: string) => Buffer.concat([Buffer.from(JPEG, "base64"), Buffer.from(`${name} ${Date.now()}`)]).toString("base64")

/** Every job that was posted, and what this answered. What the job asks for decides how the worker is doing. */
const posts: Array<{ readonly job: Job; readonly pass: string | null; readonly at: number; readonly status: number }> = []
const postsFor = (request: string) => posts.filter(({ job }) => job.request.startsWith(request))
let modelAsked = 0
let letModelAnswer = () => {}
const modelMay = new Promise<void>((resolve) => { letModelAnswer = resolve })
const server = Bun.serve({
  port: 4478,
  idleTimeout: 120,
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === "/loop/build") {
      const job = await request.json() as Job
      const before = postsFor(job.request).length
      const status = job.request.startsWith("Nobody home") ? 503 : job.request.startsWith("Wrong key") ? 401 : job.request.startsWith("Slow start") && before < 2 ? 503 : 202
      posts.push({ job, pass: request.headers.get("authorization"), at: Date.now(), status })
      return new Response(null, { status })
    }
    // The model and the tester, for a build that Convex makes itself.
    if (pathname === "/api/v1/chat/completions") {
      const body = await request.json() as any
      modelAsked++
      await modelMay
      const named = body.response_format?.json_schema?.schema?.properties?.picture !== undefined
      const content = named ? JSON.stringify({ title: "Old way", picture: "pizza" }) : body.response_format === undefined ? "TITLE: Old way\n```ts\nexport default {}\n```" : "{}"
      return new Response([{ choices: [{ delta: { content }, finish_reason: "stop" }] }, { choices: [], usage: { cost: 0.02 } }].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n")
    }
    if (pathname === "/tester/build") return Response.json({ ok: true, js, css, screenshot: shot("old way"), facts: [] })
    if (pathname === "/tester/card") return new Response(Buffer.from(JPEG, "base64"), { headers: { "content-type": "image/png" } })
    return new Response("Not here", { status: 404 })
  }
})

const convex = async (...args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["node_modules/.bin/convex", ...args], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 400))
  return text.trim()
}
const until = async (what: () => boolean | Promise<boolean>, most = 10_000) => {
  for (const end = Date.now() + most; Date.now() < end;) {
    if (await what()) return true
    await Bun.sleep(150)
  }
  return await what()
}
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")
const left = async (key: string) => (await client.query(api.credits.mine, { key })).left

const post = (body: BodyInit, authorization: string | null = `Bearer ${SECRET}`) =>
  fetch(`${site}/api/loop`, { method: "POST", body, headers: authorization === null ? {} : { authorization } })
const tell = async (news: object): Promise<boolean | number> => {
  const answer = await post(JSON.stringify(news))
  return answer.status === 200 ? (await answer.json() as { wanted: boolean }).wanted : answer.status
}
const version = (name: string, more: object = {}) => ({ title: name, source: `// ${name}\nexport default {}\n`, js, css, screenshot: shot(name), ...more })

/** Someone asks for an app, and the worker has the job. */
const start = async (request: string, key = newKey()) => {
  const slug = await client.mutation(api.apps.make, { request, key })
  const room = async () => (await client.query(api.room.open, { slug, key, apart: true }))!
  const job = async (build: number): Promise<Job> => {
    await until(() => postsFor(request).some((one) => one.job.build === build && one.status === 202))
    const found = postsFor(request).find((one) => one.job.build === build && one.status === 202)?.job
    if (found === undefined) throw new Error(`The worker never got build ${build} of "${request}"`)
    return found
  }
  return { slug, key, room, job }
}
const about = ({ appId, build, changeId }: Job) => ({ appId, build, changeId })

const old = Object.fromEntries((await convex("env", "list", "--include-values")).split("\n").map((line) => [line.split("=")[0], line.slice(line.indexOf("=") + 1)]))
const env = {
  PECU_LOOP_SECRET: SECRET, PECU_LOOP_URL: `${HERE}/loop`, PECU_MODEL_HOST: HERE, OPENROUTER_API_KEY: "test", INSTABOX_BUILDER_URL: `${HERE}/tester`, PECU_BUILDER_SECRET: "tester-secret"
}
await Bun.write(`${out}/env.txt`, Object.entries(env).map(([name, value]) => `${name}=${value}\n`).join(""))
await convex("env", "set", "--force", "--from-file", `${out}/env.txt`)
// What goes to Sentry is written to the log too, and Sentry itself isn't here.
const logs = Bun.spawn(["node_modules/.bin/convex", "logs"], { stdout: "pipe", stderr: "pipe" })
let logged = ""
const listen = async (from: ReadableStream<Uint8Array>) => { for await (const part of from) logged += new TextDecoder().decode(part) }
void listen(logs.stdout)
void listen(logs.stderr)

try {
  await run("testing:newDay", {})
  const loose = await run("testing:loosePictures", {})
  // These take half a minute to give up, so they start first and are looked at later.
  const nobody = await start("Nobody home for a list")
  const wrongKey = await start("Wrong key for a list")
  const slow = await start("Slow start for a list")

  // The page, from the first word to the finished app.
  const { page } = await phone("Marta")
  await page.goto(`${site}/dashboard`)
  const marta = await start("Split the pizza bill", await page.evaluate(() => localStorage.getItem("pecu.key")!))
  const asked = Date.now()
  await page.goto(`${site}/a/${marta.slug}`)
  await sees("the page says that it is being written", page, COPY.site.steps.writing)
  const first = await marta.job(1)
  const pass = postsFor("Split the pizza bill")[0]!.pass
  check("the worker gets the job with the secret", pass === `Bearer ${SECRET}`)
  check("with what it needs for a new app", first.request === "Split the pizza bill" && first.title === "" && first.source === null && first.change === null && first.changeId === null && first.rows.length === 0, JSON.stringify(first).slice(0, 200))
  const minutes = (first.until - asked) / MINUTE
  check("and a quarter of an hour", minutes > 14.8 && minutes <= 15.01, minutes.toFixed(2))
  const backstop = async (job: Job) => (await run("testing:planned", { name: "giveUp" }) as Array<{ at: number; args: any }>).find(({ args }) => args.appId === job.appId && args.build === job.build)
  check("the app stops waiting at that same moment", Math.abs((await backstop(first))!.at - first.until) < 2, String((await backstop(first))!.at - first.until))

  // Convex never starts an action twice, so there is a second one for when the first was stopped.
  const spare = (await run("testing:planned", { name: "send" }) as Array<{ at: number; args: any }>).find(({ args }) => args.appId === first.appId)
  check("the job is sent again after three minutes", spare?.args.again === true && Math.abs(first.until - spare.at - 12 * MINUTE) < 2)
  await run("loop:send", spare!.args)
  const sent = postsFor("Split the pizza bill")
  check("as the same job, to the same place", sent.length === 2 && JSON.stringify(sent[0]!.job) === JSON.stringify(sent[1]!.job))
  await run("loop:send", { ...spare!.args, loop: `${HERE}/gone` })
  check("and when that one fails, the build goes on", (await marta.room()).step === "writing" && (await marta.room()).status === "building")

  // Who may say something, and what.
  const word = JSON.stringify({ ...about(first), type: "step", step: "testing", title: null })
  check("nobody gets in without the secret", (await post(word, null)).status === 404 && (await post(word, "Bearer guess")).status === 404 && (await post(word, SECRET)).status === 404)
  check("not even to have a large body read", (await post("x".repeat(5_000_000), "Bearer guess")).status === 404)
  // It answers before it has read everything, and then the local backend may break off first with a status of its own.
  const { status: tooMuch } = await post("x".repeat(5_000_000))
  check("with it, too much is refused", tooMuch >= 400, String(tooMuch))
  const nonsense = ["hello", "{}", "null", JSON.stringify({ ...about(first), type: "step", step: "dancing", title: null }), JSON.stringify({ ...about(first), type: "written", written: "half" }), JSON.stringify({ ...about(first), appId: "guess", type: "written", written: 0.5 }), JSON.stringify({ ...about(first), appId: "guess", type: "end", cost: 1, made: null }), JSON.stringify({ ...about(first), type: "end", cost: 1, made: version("Bad", { screenshot: "%%%" }) })]
  const said = await Promise.all(nonsense.map((one) => post(one).then(({ status }) => status)))
  check("nonsense is a 400", said.every((status) => status === 400), said.join())
  check("and none of it changed anything", (await marta.room()).step === "writing" && await left(marta.key) === FREE_CREDITS)

  await tell({ ...about(first), type: "written", written: 0.4 })
  check("how far it is written arrives", await tell({ ...about(first), type: "written", written: 0.3 }) === true && await client.query(api.room.progress, { slug: marta.slug }) === 0.4)
  check("so does its name", await tell({ ...about(first), type: "name", title: "Pizza bill", art: "pizza" }) === true)
  await sees("and the page shows it", page, "Pizza bill")
  await page.waitForTimeout(700)
  await picture(page, `${out}/writing.png`)
  check("the next step is wanted", await tell(JSON.parse(word)) === true)
  await sees("the page says that it is tested", page, COPY.site.steps.testing)
  await page.waitForTimeout(700)
  await picture(page, `${out}/testing.png`)
  await tell({ ...about(first), type: "step", step: "fixing", title: "Another name" })
  await sees("and that it is fixed", page, COPY.site.steps.fixing)

  // The last word, four times at once and once more later.
  const end = { ...about(first), type: "end", cost: 0.1, made: version("Third name") }
  const copies = await Promise.all([1, 2, 3, 4].map(() => tell(end)))
  check("the last word is heard, also four times at once", copies.every((one) => one === false), copies.join())
  await sees("the page says that it is ready", page, COPY.site.ready)
  await page.waitForTimeout(1200)
  await picture(page, `${out}/ready.png`)
  await tell(end)
  const ready = await marta.room()
  check("there is one version, with the name it got first", ready.version === 1 && ready.status === "ready" && ready.step === null && ready.title === "Pizza bill", `${ready.version} ${ready.status} ${ready.title}`)
  check("its cost counts once", await left(marta.key) === FREE_CREDITS - 10, String(await left(marta.key)))
  check("and only its own picture is kept", await run("testing:loosePictures", {}) === loose)
  check("nobody waits for that build any more", await tell(JSON.parse(word)) === false)

  // A change to it.
  await client.mutation(api.apps.askChange, { slug: marta.slug, key: marta.key, text: "Add a tip" })
  const second = await marta.job(2)
  check("a change comes with the file and the wish", second.source === end.made.source && second.change === "Add a tip" && second.changeId !== null && second.title === "Pizza bill", JSON.stringify(second).slice(0, 200))
  check("news of the build before doesn't touch it", await tell({ ...about(first), type: "name", title: "Old news", art: "tent" }) === false && await tell({ ...end, cost: 5 }) === false)
  const during = await marta.room()
  check("the app stays as it is meanwhile", during.version === 1 && during.title === "Pizza bill" && during.step === "writing" && await left(marta.key) === 90)
  await tell({ ...about(second), type: "end", cost: 0.05, made: version("Pizza and tip") })
  const changed = await marta.room()
  await run("loop:send", { ...spare!.args, build: 2, changeId: second.changeId })
  check("a build that is over is not sent again", postsFor("Split the pizza bill").length === 3)
  check("the change goes out under its new name", changed.version === 2 && changed.title === "Pizza and tip" && changed.changes[0]?.status === "done" && await left(marta.key) === 85, `${changed.version} ${changed.title} ${changed.changes[0]?.status}`)
  await client.mutation(api.apps.askChange, { slug: marta.slug, key: marta.key, text: "Make it fly" })
  const third = await marta.job(3)
  await tell({ ...about(third), type: "end", cost: 0.01, made: null })
  const kept = await marta.room()
  check("a change that fails leaves the app as it was", kept.version === 2 && kept.status === "ready" && kept.step === null && kept.changes[1]?.status === "failed" && await left(marta.key) === 84)

  // Everything stops after the picture is stored, and the worker says it again.
  const half = await start("Half way there")
  const halfJob = await half.job(1)
  const halfEnd = { ...about(halfJob), type: "end", cost: 0.02, made: version("Half") }
  await run("testing:halfway", { appId: halfJob.appId, build: 1, picture: halfEnd.made.screenshot })
  check("a first try that stopped changed nothing", (await half.room()).status === "building" && await left(half.key) === FREE_CREDITS && await run("testing:loosePictures", {}) === loose + 1)
  await tell(halfEnd)
  check("the second one finishes it", (await half.room()).version === 1 && await left(half.key) === FREE_CREDITS - 2)
  const sweeps = await run("testing:planned", { name: "sweep" }) as Array<{ at: number; args: { picture: string; from: number } }>
  const mark = Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(halfEnd.made.screenshot, "base64"))).toString("base64")
  const due = sweeps.find(({ args }) => args.picture === mark)
  check("someone comes to look for the first picture", due !== undefined && due.at - due.args.from > 10 * MINUTE)
  await run("loop:sweep", due!.args)
  const shown = (await run("testing:source", { slug: half.slug })).picture as string | null
  check("it is gone then, and the one in use stays", await run("testing:loosePictures", {}) === loose && shown !== null && (await fetch(shown)).status === 200)

  // The time limit gives up, and the worker comes back after all.
  const late = await start("Late to the party")
  const lateJob = await late.job(1)
  await run("apps:giveUp", (await backstop(lateJob))!.args)
  check("the time limit gives up", (await late.room()).status === "failed" && await left(late.key) === FREE_CREDITS)
  const lateEnd = { ...about(lateJob), type: "end", cost: 0.07, made: version("Late") }
  check("nobody waits for it then", await tell({ ...about(lateJob), type: "step", step: "fixing", title: null }) === false)
  await Promise.all([tell(lateEnd), tell(lateEnd)])
  check("what comes later is charged once and changes nothing else", (await late.room()).status === "failed" && (await late.room()).version === 0 && await left(late.key) === FREE_CREDITS - 7 && await run("testing:loosePictures", {}) === loose, String(await left(late.key)))
  await client.mutation(api.apps.askChange, { slug: late.slug, key: late.key, text: "Try once more" })
  check("asked again, it is another job", (await late.job(2)).build === 2 && await tell(lateEnd) === false && (await late.room()).status === "building")

  // Deleted, put back, and deleted for good.
  const gone = await start("Gone tomorrow")
  const goneJob = await gone.job(1)
  await client.mutation(api.apps.remove, { slug: gone.slug, key: gone.key })
  check("nobody waits for a deleted app", await tell({ ...about(goneJob), type: "step", step: "testing", title: null }) === false && await tell({ ...about(goneJob), type: "written", written: 0.9 }) === false && await tell({ ...about(goneJob), type: "name", title: "Ghost", art: "tent" }) === false)
  await client.mutation(api.apps.putBack, { slug: gone.slug, key: gone.key })
  const again = await gone.job(2)
  await tell({ ...about(goneJob), type: "end", cost: 0.03, made: version("Ghost") })
  check("put back, it is made anew, and the old build only costs", (await gone.room()).status === "building" && (await gone.room()).title === "" && await left(gone.key) === FREE_CREDITS - 3)
  await client.mutation(api.apps.remove, { slug: gone.slug, key: gone.key })
  await run("testing:expireNow", { slug: gone.slug })
  check("deleted for good, nothing of it is left", await until(async () => await run("testing:idOf", { slug: gone.slug }) === null))
  const goneEnd = { ...about(again), type: "end", cost: 0.04, made: version("Ghost") }
  await Promise.all([tell(goneEnd), tell(goneEnd)])
  check("its maker still pays for it, once, and nothing comes back", await left(gone.key) === FREE_CREDITS - 7 && await run("testing:idOf", { slug: gone.slug }) === null && await run("testing:loosePictures", {}) === loose, String(await left(gone.key)))

  // Large ones.
  const large = await start("Large as life")
  await tell({ ...about(await large.job(1)), type: "end", cost: 0.01, made: version("Large", { js: "é".repeat(400_000), screenshot: Buffer.concat([Buffer.from(JPEG, "base64"), Buffer.alloc(900_000, 7)]).toString("base64") }) })
  check("a large app with a large picture goes out", (await large.room()).version === 1)
  const huge = await start("Huge beyond reason")
  await tell({ ...about(await huge.job(1)), type: "end", cost: 0.01, made: version("Huge", { js: "x".repeat(1_100_000) }) })
  check("one that can't be kept fails, and is charged", (await huge.room()).status === "failed" && await left(huge.key) === FREE_CREDITS - 1 && await run("testing:loosePictures", {}) === loose)
  check("and Sentry hears of it", await until(() => /TooBig/.test(logged)))
  const broken = await start("Broken emoji")
  await tell({ ...about(await broken.job(1)), type: "end", cost: 0.01, made: version("Party \ud83c") })
  check("half an emoji doesn't stop one", (await broken.room()).version === 1 && (await broken.room()).title === "Party \ufffd")

  // The worker that wasn't there.
  check("a busy worker is asked again until it takes the job", await until(() => postsFor("Slow start").length === 3) && (await slow.room()).status === "building")
  check("one that says no isn't", postsFor("Wrong key").length === 1 && (await wrongKey.room()).status === "failed" && await left(wrongKey.key) === FREE_CREDITS)
  check("one that is never there is given up on", await until(async () => (await nobody.room()).status === "failed", 45_000) && postsFor("Nobody home").length === 6, `${postsFor("Nobody home").length} tries`)
  check("which costs nothing", await left(nobody.key) === FREE_CREDITS)
  const lost = postsFor("Nobody home")[0]!.job
  check("also when it turns out to have worked on it", await tell({ ...about(lost), type: "end", cost: 0.5, made: version("Lost") }) === false && await left(nobody.key) === FREE_CREDITS && (await nobody.room()).status === "failed")
  check("Sentry hears of it", await until(() => /LoopUnreachable[\s\S]*status 503/.test(logged) && /status 401/.test(logged)), logged.slice(-200))

  // Back to the old way and forth again, with a build under way each time.
  const before = await start("Before the switch")
  const beforeJob = await before.job(1)
  await convex("env", "remove", "PECU_LOOP_URL")
  const own = await start("The old way")
  check("without the address Convex makes it itself", await until(() => modelAsked > 0) && postsFor("The old way").length === 0)
  const ownId = await run("testing:idOf", { slug: own.slug })
  const ownLimit = (await run("testing:planned", { name: "giveUp" }) as Array<{ at: number; args: any }>).find(({ args }) => args.appId === ownId)!.at - Date.now()
  check("with the time limit it always had", ownLimit > 10 * MINUTE && ownLimit <= 11 * MINUTE, (ownLimit / MINUTE).toFixed(2))
  await tell({ ...about(beforeJob), type: "end", cost: 0.02, made: version("Before") })
  check("one that the worker has is finished by the worker", (await before.room()).version === 1 && await left(before.key) === FREE_CREDITS - 2)
  await convex("env", "set", "PECU_LOOP_URL", `${HERE}/loop`)
  letModelAnswer()
  check("and one that Convex has by Convex", await until(async () => (await own.room()).version === 1, 30_000) && postsFor("The old way").length === 0, (await own.room()).status)
  check("which charges what the model said", await until(async () => await left(own.key) < FREE_CREDITS), String(await left(own.key)))
  await convex("env", "remove", "PECU_LOOP_SECRET")
  check("without the secret there is no such address", (await post(word)).status === 404 && (await post(word, "Bearer undefined")).status === 404 && (await post(word, "Bearer ")).status === 404)
} catch (error) {
  problems.push(String(error).slice(0, 400))
} finally {
  logs.kill()
  for (const name of Object.keys(env)) await (old[name] === undefined ? convex("env", "remove", name) : convex("env", "set", name, old[name])).catch(() => undefined)
  server.stop(true)
}
await finish()
