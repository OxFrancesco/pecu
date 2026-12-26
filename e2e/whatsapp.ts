// A WhatsApp conversation with Pecu, on the local backend: SITE=http://localhost:3211 bun e2e/whatsapp.ts
// Meta, Photon and the model are stand-ins here that note what they were asked. The backend and what it decides are the real ones.
import { COPY } from "../shared/copy.ts"

const site = process.env.SITE!
if (!/localhost|127\.0\.0\.1/.test(site)) throw new Error("Only for the local backend: it changes the deployment's keys.")
const NUMBER = "1000000001"
const SECRET = "meta-secret"
const PHOTON_KEY = Buffer.from("photon-secret-for-the-test").toString("base64")
/** Another one for every run: the backend remembers what it has heard. */
const RUN = Date.now().toString().slice(-6)
const started = performance.now()
let failed = 0
const check = (what: string, good: boolean, detail = "") => {
  if (!good) failed++
  console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${good ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : ` (${detail.slice(0, 260)})`}`)
}

const meta: Array<any> = []
const photon: Array<any> = []
const asked: Array<any> = []
const uploads: Array<number> = []
let metaDown = false
const PICTURE = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==", "base64")
const server = Bun.serve({
  port: 4477,
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === `/graph/${NUMBER}/messages`) {
      if (metaDown) return Response.json({ error: { code: 131000 } }, { status: 500 })
      meta.push(await request.json())
      return Response.json({ messages: [{ id: "wamid.out" }] })
    }
    if (pathname === `/graph/${NUMBER}/media`) {
      uploads.push(await request.arrayBuffer().then((bytes) => bytes.byteLength))
      return Response.json({ id: "700" })
    }
    if (pathname === "/graph/501") return Response.json({ url: `http://localhost:4477/file/voice`, mime_type: "audio/ogg; codecs=opus", file_size: 900 })
    if (pathname === "/graph/502") return Response.json({ url: `http://localhost:4477/file/picture`, mime_type: "image/jpeg", file_size: PICTURE.length })
    // Says nothing about its size, and then goes on and on.
    if (pathname === "/graph/504") return Response.json({ url: `http://localhost:4477/file/endless`, mime_type: "image/jpeg" })
    if (pathname === "/file/endless") return new Response(new ReadableStream({ pull: (to) => to.enqueue(new Uint8Array(200_000)) }))
    if (pathname === "/graph/503") return Response.json({ url: `http://localhost:4477/file/big`, mime_type: "image/jpeg", file_size: 90_000_000 })
    if (pathname === "/file/voice") return new Response("OggS sound", { headers: { "content-type": "audio/ogg" } })
    if (pathname === "/file/picture") return new Response(PICTURE)
    if (pathname === "/api/v1/audio/transcriptions") return Response.json({ text: "Add a losers bracket please" })
    if (pathname === "/api/v1/chat/completions") {
      const body = await request.json() as any
      asked.push(body)
      const last = body.messages.at(-1).content
      const words = typeof last === "string" ? last : last.filter((part: any) => part.type === "text" && !part.text.startsWith("(")).map((part: any) => part.text).join(" ")
      const pictures = typeof last === "string" ? 0 : last.filter((part: any) => part.type === "image_url").length
      const decision = /losers bracket/.test(words) ? { action: "change", text: words, emoji: "🏆" }
        : pictures > 0 ? { action: "make", text: "Split this bill: pizza 9.50, beer 4.00", emoji: "🍕" }
        : /slow/.test(words) ? { action: "make", text: "Something slow", emoji: "" }
        : { action: "reply", text: "Hi! Tell me what your group needs.", emoji: /word/.test(words) ? "hello" : "👋" }
      const content = body.response_format?.json_schema?.schema?.properties?.action === undefined ? "nothing useful" : JSON.stringify(decision)
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`)
    }
    if (pathname.includes("/projects/")) {
      const body = await request.json().catch(() => null)
      photon.push({ path: pathname, body })
      return Response.json({ id: id("msg"), status: "accepted", createdAt: new Date().toISOString() }, { status: 202 })
    }
    return new Response("Not here", { status: 404 })
  }
})

const convex = async (...args: ReadonlyArray<string>) => {
  const child = Bun.spawn(["node_modules/.bin/convex", ...args], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 400))
  return text.trim()
}
const id = (kind: string) => `pho_${kind}_01${Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => "0123456789abcdefghjkmnpqrstvwxyz"[byte % 32]).join("")}`
const hmac = async (secret: Uint8Array | string, text: string) => {
  const key = await crypto.subtle.importKey("raw", Buffer.from(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)))
}
const until = async (what: () => boolean, most = 9000) => {
  for (const end = Date.now() + most; Date.now() < end && !what();) await Bun.sleep(100)
  return what()
}

/** Each has a number and a conversation of their own. */
const person = (digits: string) => {
  const spaceId = id("spc")
  const now = new Date().toISOString()
  const who = { id: id("usr"), kind: "human", platform: "whatsapp_business", handle: `+${digits}`, details: {}, metadata: {}, createdAt: now, updatedAt: now }
  const agent = { ...who, id: id("usr"), kind: "agent", handle: "+15550000000" }
  const fromMeta = async (message: object, options: { readonly secret?: string; readonly number?: string } = {}) => {
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { metadata: { phone_number_id: options.number ?? NUMBER }, messages: [{ from: digits, timestamp: "1", ...message }] } }] }] })
    return (await fetch(`${site}/api/whatsapp/webhook`, { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${(await hmac(options.secret ?? SECRET, body)).toString("hex")}` } })).status
  }
  const fromPhoton = async (content: object) => {
    const at = String(Math.floor(Date.now() / 1000))
    const name = id("evt")
    const body = JSON.stringify({
      id: name, object: "event", type: "message.received", apiVersion: "2026-07-01", createdAt: now, projectId: "pho_prj_test",
      data: { object: { id: id("msg"), platform: "whatsapp_business", status: "received", direction: "received", createdAt: now, updatedAt: now, content, sentBy: who, receivedBy: agent, space: { id: spaceId, kind: "direct", platform: "whatsapp_business", participantIds: [who.id, agent.id], createdAt: now, updatedAt: now } } }
    })
    const mark = (await hmac(Buffer.from(PHOTON_KEY, "base64"), `${name}.${at}.${body}`)).toString("base64")
    return (await fetch(`${site}/api/photon/webhook`, { method: "POST", body, headers: { "content-type": "application/json", "webhook-id": name, "webhook-timestamp": at, "webhook-signature": `v1,${mark}` } })).status
  }
  const to = (one: any) => one.to === digits
  return { digits, spaceId, fromMeta, fromPhoton, got: () => meta.filter(to), told: () => photon.filter((one) => one.body?.spaceId === spaceId).map((one) => one.body.content?.text as string) }
}
const text = (words: string) => ({ type: "text", format: "plain", text: words })

const old = Object.fromEntries((await convex("env", "list")).split("\n").map((line) => [line.split("=")[0], line.slice(line.indexOf("=") + 1)]))
const env = {
  WHATSAPP_CLOUD_TOKEN: "meta-token", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_VERIFY_TOKEN: "meta-verify", WHATSAPP_PHONE_NUMBER_ID: NUMBER,
  WHATSAPP_GRAPH: "http://localhost:4477/graph", PECU_MODEL_HOST: "http://localhost:4477", OPENROUTER_API_KEY: "test",
  PHOTON_PROJECT_ID: "pho_prj_test", PHOTON_API_KEY: "test", PHOTON_BASE_URL: "http://localhost:4477", PHOTON_WEBHOOK_SECRET: `whsec_${PHOTON_KEY}`
}
for (const [name, value] of Object.entries(env)) await convex("env", "set", name, value)

try {
  const hello = (token: string) => fetch(`${site}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4242`).then(async (answer) => `${answer.status} ${await answer.text()}`)
  check("Meta can check the address", await hello("meta-verify") === "200 4242")
  check("nobody else can", await hello("guess") === "403 Forbidden")

  const [ada, bo, cy, di, eve] = [1, 2, 3, 4, 5].map((at) => person(`1555${RUN}${at}`)) as [ReturnType<typeof person>, ReturnType<typeof person>, ReturnType<typeof person>, ReturnType<typeof person>, ReturnType<typeof person>]
  check("a message with a wrong signature is refused", await eve.fromMeta({ id: `wamid.bad.${RUN}`, type: "text", text: { body: "hi" } }, { secret: "other" }) === 401)
  await eve.fromMeta({ id: `wamid.elsewhere.${RUN}`, type: "text", text: { body: "hi" } }, { number: "999" })

  // Ada says hello, and Meta says it twice.
  await ada.fromMeta({ id: `wamid.a1.${RUN}`, type: "text", text: { body: "hey" } })
  await ada.fromMeta({ id: `wamid.a1.${RUN}`, type: "text", text: { body: "hey" } })
  await ada.fromPhoton(text("hey"))
  const reads = (name: string) => meta.filter((one) => one.status === "read" && one.message_id === name)
  check("she sees blue ticks and typing before anything is decided", await until(() => reads(`wamid.a1.${RUN}`).length > 0, 3000) && asked.length === 0 && reads(`wamid.a1.${RUN}`)[0].typing_indicator?.type === "text")
  check("then an answer", await until(() => ada.told().length === 1), ada.told().join())
  check("and ideas to tap after it", await until(() => ada.got().some((one) => one.type === "interactive")), JSON.stringify(ada.got().find((one) => one.type === "interactive")?.interactive?.action))
  const buttons = ada.got().find((one) => one.type === "interactive")?.interactive?.action?.buttons?.map((one: any) => one.reply.title)
  check("the ideas are the site's own", JSON.stringify(buttons) === JSON.stringify(COPY.site.ideas.slice(0, 3).map(({ label }) => label)))
  check("and an emoji on her message", await until(() => ada.got().some((one) => one.type === "reaction")) && ada.got().some((one) => one.type === "reaction" && one.reaction.emoji === "👋" && one.reaction.message_id === `wamid.a1.${RUN}`))
  check("the same message from Meta counts once", reads(`wamid.a1.${RUN}`).length === 1)
  check("nothing is said twice", ada.told().length === 1, ada.told().join())

  // She taps one of them.
  const idea = COPY.site.ideas[0]!
  await ada.fromMeta({ id: `wamid.a2.${RUN}`, type: "interactive", interactive: { type: "button_reply", button_reply: { id: "say-0", title: idea.label } } })
  await ada.fromPhoton(text(idea.label))
  check("a tap starts that app", await until(() => ada.told().includes(COPY.text.started)))
  const latest = JSON.parse(await convex("run", "apps:latestInSpace", JSON.stringify({ spaceId: ada.spaceId })))
  check("and what she said before isn't in it", !JSON.stringify(asked.slice(1)).includes("say:\\nhey"))
  check("with everything the idea asks for", latest?.request === idea.request, latest?.request)
  await convex("run", "texting:announce", JSON.stringify({ appId: latest.appId, first: true }))
  const card = ada.got().find((one) => one.interactive?.type === "cta_url")
  check("a finished app comes with a button that opens it", card?.interactive.action.parameters.url.endsWith(`/a/${latest.slug}`) === true && card.interactive.body.text.includes(`/a/${latest.slug}`), JSON.stringify(card?.interactive))

  await ada.fromMeta({ id: `wamid.a3.${RUN}`, type: "reaction", reaction: { message_id: "wamid.out", emoji: "👍" } })
  await Bun.sleep(400)
  check("her own reaction isn't answered", reads(`wamid.a3.${RUN}`).length === 0)

  // Bo sends a photo of the bill, and Meta tells us a second later than Photon.
  await bo.fromPhoton({ type: "attachment", attachmentId: id("att") })
  await Bun.sleep(2600)
  await bo.fromMeta({ id: `wamid.b1.${RUN}`, type: "image", image: { id: "502", mime_type: "image/jpeg" } })
  check("a photo becomes an app", await until(() => bo.told().includes(COPY.text.started)), bo.told().join())
  const paid = JSON.parse(await convex("run", "apps:latestInSpace", JSON.stringify({ spaceId: bo.spaceId })))
  check("typing goes on for him although Meta was late", await until(() => reads(`wamid.b1.${RUN}`).length > 1 || !paid.busy, 5000))
  await convex("run", "texting:announce", JSON.stringify({ appId: paid.appId, first: true }))
  check("and his app comes with a button too", bo.got().some((one) => one.interactive?.type === "cta_url"))
  check("the model saw the photo", asked.some((body) => JSON.stringify(body.messages.at(-1).content).includes("data:image/jpeg;base64,/9j/")))
  const bill = JSON.parse(await convex("run", "apps:latestInSpace", JSON.stringify({ spaceId: bo.spaceId })))
  check("and what is on it is in the request", bill?.request.includes("pizza 9.50"), bill?.request)

  // Cy sends a voice note without having an app, then something far too big.
  await cy.fromMeta({ id: `wamid.c1.${RUN}`, type: "audio", audio: { id: "501", mime_type: "audio/ogg; codecs=opus", voice: true } })
  await cy.fromPhoton({ type: "voice", attachmentId: id("att") })
  check("a voice note is heard", await until(() => asked.some((body) => JSON.stringify(body.messages.at(-1).content).includes("losers bracket"))))
  await cy.fromMeta({ id: `wamid.c2.${RUN}`, type: "image", image: { id: "503" } })
  await cy.fromPhoton({ type: "attachment", attachmentId: id("att") })
  check("what can't be opened gets an answer", await until(() => cy.told().includes(COPY.text.cantOpen), 12_000), cy.told().join())

  const before = cy.told().length
  await cy.fromMeta({ id: `wamid.c3.${RUN}`, type: "image", image: { id: "504" } })
  await cy.fromPhoton({ type: "group", parts: [{ type: "text", format: "plain", text: "split this" }, { type: "attachment", attachmentId: id("att") }] })
  check("nor something endless, even with words under it", await until(() => cy.told().length > before, 12_000) && cy.told().at(-1) === COPY.text.cantOpen, cy.told().at(-1))
  const files = cy.told().length
  const at = performance.now()
  await cy.fromMeta({ id: `wamid.c4.${RUN}`, type: "document", document: { id: "9" } })
  await cy.fromPhoton({ type: "attachment", attachmentId: id("att") })
  check("a file is turned down without a long wait", await until(() => cy.told().length > files) && performance.now() - at < 4500)

  // Fay is in an app and wants a reminder. The message that is already typed for her turns it on, and says who she is.
  const { slug: match } = JSON.parse(await convex("run", "testing:plant", JSON.stringify({ title: "Padel", js: "", css: "" })))
  const device = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
  const tell = async (path: string, args: object) => {
    const said = await fetch(`${process.env.VITE_CONVEX_URL}/api/mutation`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, args, format: "json" }) }).then((answer) => answer.json() as any)
    return said.status === "success" ? said.value : said.errorData ?? said.errorMessage
  }
  await tell("room:join", { slug: match, key: device, name: "Fay" })
  const soon = new Date(Date.now() + 3 * 3_600_000)
  const [day, time] = [soon.toISOString().slice(0, 10), soon.toISOString().slice(11, 16)]
  const wanted = { slug: match, key: device, text: "Padel tonight, see evil.example.com/x or https://evil.example", day, time, at: soon.getTime() }
  const { chat, code } = await tell("reminders:ask", wanted)
  check("within a day it can come on WhatsApp", chat === true && /^[a-z0-9]{10}$/.test(code), code)
  const late = new Date(Date.now() + 3 * 86_400_000)
  const fay = person(`1555${RUN}6`)
  await fay.fromMeta({ id: `wamid.f0.${RUN}`, type: "text", text: { body: `Remind me ${"x".repeat(10)}` } })
  await fay.fromPhoton(text(`Remind me ${"x".repeat(10)}`))
  check("a code nobody made sets nothing", await until(() => fay.told().includes(COPY.remind.lapsed)), fay.told().join())
  const decided = asked.length
  await fay.fromMeta({ id: `wamid.f1.${RUN}`, type: "text", text: { body: `Remind me ${code}` } })
  await fay.fromPhoton(text(`Remind me ${code}`))
  check("her message turns it on", await until(() => fay.told().some((said) => said === COPY.remind.set("Padel tonight, see evil. example. com/x or https: evil. example", `${day} ${time}`))), fay.told().join())
  check("no model reads it, and no link an app wrote is in it", asked.length === decided && !/evil\.example|:\/\//.test(fay.told().join()))
  await convex("run", "testing:remindNow", JSON.stringify({ code }))
  check("the reminder comes with the way into the app", await until(() => fay.got().some((one) => one.interactive?.action?.parameters?.url?.endsWith(`/a/${match}`))), JSON.stringify(fay.got().at(-1)?.interactive))
  await convex("run", "testing:remindNow", JSON.stringify({ code }))
  await Bun.sleep(800)
  check("once", fay.got().filter((one) => one.interactive?.type === "cta_url").length === 1)
  const again = await tell("reminders:ask", { ...wanted, text: "Bring 27.12.2026 list" })
  await fay.fromMeta({ id: `wamid.f2.${RUN}`, type: "text", text: { body: `Remind me ${again.code}` } })
  await fay.fromPhoton(text(`Remind me ${again.code}`))
  await fay.fromPhoton(text("thanks a lot"))
  check("with more in the same breath both get an answer, and a date stays a date", await until(() => fay.told().some((said) => said.includes("Bring 27.12.2026 list") && said.includes("Tell me what your group needs")), 12_000), fay.told().slice(-2).join(" / "))
  const far = await tell("reminders:ask", { ...wanted, day: late.toISOString().slice(0, 10), time: late.toISOString().slice(11, 16), at: late.getTime() })
  check("three days ahead WhatsApp isn't offered", far.chat === false)
  check("nor anything that has passed", await tell("reminders:ask", { ...wanted, at: Date.now() - 1000 }) === COPY.remind.past)

  // Meta doesn't answer. Photon still does.
  metaDown = true
  await di.fromMeta({ id: `wamid.d1.${RUN}`, type: "text", text: { body: "word" } })
  await di.fromPhoton(text("word"))
  check("without Meta the answer comes in plain words", await until(() => di.told().length > 0), di.told().join())
  metaDown = false
  await di.fromMeta({ id: `wamid.d2.${RUN}`, type: "text", text: { body: "word again" } })
  await di.fromPhoton(text("word again"))
  await until(() => di.got().some((one) => one.type === "interactive"))
  check("a word instead of an emoji isn't sent", !di.got().some((one) => one.type === "reaction"))
  check("messages for another number are left alone", eve.got().length === 0 && reads(`wamid.elsewhere.${RUN}`).length === 0)

  // Half of the keys is none of them.
  await convex("env", "remove", "WHATSAPP_APP_SECRET")
  check("without all the keys Meta's address isn't there", await hello("meta-verify").then((said) => said.startsWith("404")))
  await eve.fromPhoton({ type: "attachment", attachmentId: id("att") })
  check("and a photo gets the old answer", await until(() => eve.told().includes(COPY.text.onlyText)), eve.told().join())
} catch (error) {
  check("the test ran to its end", false, String(error))
} finally {
  for (const name of Object.keys(env)) old[name] === undefined ? await convex("env", "remove", name) : await convex("env", "set", name, old[name])
  server.stop(true)
}
console.log(failed === 0 ? "PASSED" : "FAILED")
process.exit(failed === 0 ? 0 : 1)
