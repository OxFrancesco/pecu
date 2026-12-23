// Plays an app file with eight people for a few steps and prints what is on screen, to judge what the model writes.
import { chromium } from "playwright-core"
import { compile } from "../builder/compile.ts"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"

const [file, out, ...steps] = process.argv.slice(2)
const built = await compile(await Bun.file(file!).text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const html = frameDocument({ runtimeJs: await Bun.file("public/runtime/runtime.js").text(), runtimeCss: await Bun.file("public/runtime/runtime.css").text(), ...built.value, dark: false })
const names = ["Marta", "Luca", "Giulia", "Paolo", "Sara", "Dario", "Elena", "Tommaso"]
const people = names.map((name) => ({ id: name.toLowerCase(), name }))
let rows: Array<any> = []
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" })
const pages = await Promise.all(people.map(async (person) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage()
  page.on("pageerror", (error) => console.log(`${person.name} error: ${error.message}`))
  await page.setContent(`<meta name=viewport content="width=device-width"><style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style>`)
  return page
}))
const push = () => Promise.all(pages.map((page, at) => page.evaluate((state) => (globalThis as any).push?.(state), { me: { ...people[at], host: at === 0 }, people, rows })))
await Promise.all(pages.map(async (page, at) => {
  const person = people[at]!
  await page.exposeFunction("fromApp", async (message: any) => {
    if (message.type === "ready") await push()
    if (message.type === "crash") console.log(`${person.name} CRASH ${message.message}`)
    if (message.type !== "write") return
    const { op } = message
    const old = rows.find((row) => row.id === op.id)
    if (op.kind === "remove") rows = rows.filter((row) => row !== old)
    else if (old) rows = rows.map((row) => row === old ? { ...row, data: op.kind === "set" ? op.data : { ...row.data, ...op.data } } : row)
    else if (op.kind === "set") rows = [...rows, { id: op.id, table: op.table, data: op.data, by: person.id, byName: person.name, at: Date.now() }]
    await push()
    await page.evaluate((id) => (globalThis as any).written(id), message.id)
  })
  await page.evaluate(({ srcdoc, sandbox }) => {
    const frame = document.createElement("iframe")
    frame.setAttribute("sandbox", sandbox)
    const send = (message: object) => frame.contentWindow!.postMessage({ pecu: 1, ...message }, "*")
    Object.assign(globalThis, { push: (state: unknown) => send({ type: "state", state }), written: (id: number) => send({ type: "written", id }) })
    addEventListener("message", (event: MessageEvent) => (globalThis as any).fromApp(event.data))
    frame.srcdoc = srcdoc
    document.body.append(frame)
  }, { srcdoc: html, sandbox: FRAME_SANDBOX })
}))
await pages[0]!.waitForTimeout(900)
const frame = (at: number) => pages[at]!.frames()[1]!
let shot = 0
// Steps: "all:Join" taps a button on every phone, "0:Start" on Marta's, "0:#Label=3" fills a field, "shot" takes a picture.
for (const step of steps) {
  if (step === "shot") {
    await pages[0]!.screenshot({ path: `${out}-${++shot}.png` })
    console.log(`--- ${shot}\n${(await frame(0).locator("body").innerText()).replace(/\n+/g, " | ").slice(0, 700)}`)
    continue
  }
  const [who, what = ""] = [step.slice(0, step.indexOf(":")), step.slice(step.indexOf(":") + 1)]
  for (const at of who === "all" ? people.keys() : [Number(who)]) {
    await pages[at]!.bringToFront()
    if (what.startsWith("#")) {
      const [label, value] = what.slice(1).split("=") as [string, string]
      await frame(at).getByLabel(new RegExp(label, "i")).first().fill(value, { timeout: 1500 }).catch((error) => console.log(`${step}: ${error.message.split("\n")[0]}`))
    } else {
      await frame(at).getByRole("button", { name: new RegExp(what, "i") }).first().tap({ timeout: 1500 }).catch((error) => console.log(`${step}: ${error.message.split("\n")[0]}`))
    }
  }
  await pages[0]!.waitForTimeout(150)
}
const buttons = await frame(0).locator("button:visible, input:visible, select:visible").evaluateAll((all) => all.map((e) => `${e.tagName.toLowerCase()} ${e.getAttribute("aria-label") ?? (e as HTMLElement).innerText ?? ""}`.trim()))
console.log("controls:", buttons.join(" · ").slice(0, 900))
await browser.close()
