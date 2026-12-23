// Uses each moving part of the kit in a browser and checks what it does, on time and with reduced motion.
import { type BrowserContextOptions, chromium } from "playwright-core"
import { compile } from "../builder/compile.ts"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"

const built = await compile(await Bun.file("runtime/samples/parts.ts").text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const html = frameDocument({ runtimeJs: await Bun.file("public/runtime/runtime.js").text(), runtimeCss: await Bun.file("public/runtime/runtime.css").text(), ...built.value, dark: false })
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" })
let failed = 0
const check = (what: string, passed: boolean) => {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}`)
  if (!passed) failed++
}
const open = async (options: BrowserContextOptions) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, ...options })).newPage()
  page.setDefaultTimeout(4000)
  page.on("pageerror", (error) => check(`no error: ${error.message}`, false))
  await page.setContent("<meta name=viewport content='width=device-width'><style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style>")
  await page.evaluate(({ srcdoc, sandbox }) => {
    const frame = document.createElement("iframe")
    frame.setAttribute("sandbox", sandbox)
    let rows: Array<any> = [1, 2].map((n) => ({ id: `things:${n}`, table: "things", data: { name: `Thing ${n}`, done: false }, by: "a", byName: "Ada", at: n }))
    const send = (written: Array<number>) => frame.contentWindow!.postMessage({ pecu: 1, type: "state", written, state: { me: { id: "a", name: "Ada", host: true }, people: [{ id: "a", name: "Ada" }], rows } }, "*")
    addEventListener("message", ({ data }) => {
      if (data.type === "crash") document.title = `crash: ${data.message}`
      if (data.type === "ready") send([])
      if (data.type !== "write") return
      const { op } = data
      const old = rows.find((row) => row.id === op.id)
      if (op.kind === "remove") rows = rows.filter((row) => row !== old)
      else if (old) rows = rows.map((row) => row === old ? { ...row, data: { ...row.data, ...op.data } } : row)
      else rows = [...rows, { id: op.id, table: op.table, data: op.data, by: "a", byName: "Ada", at: Date.now() }]
      send([data.id])
    })
    Object.assign(globalThis, { addRow: () => { rows = [...rows, { id: "things:far", table: "things", data: { name: "From Grace", done: false }, by: "g", byName: "Grace", at: Date.now() }]; send([]) } })
    frame.srcdoc = srcdoc
    document.body.append(frame)
  }, { srcdoc: html, sandbox: FRAME_SANDBOX })
  await page.waitForTimeout(500)
  return { page, frame: page.frames()[1]! }
}
const styleOf = (selector: string, property: string) => (element: Element) => getComputedStyle(element.querySelector(selector)!).getPropertyValue(property)
void styleOf

const normal = await open({})
const { frame, page } = normal
const first = await frame.locator("li").first().evaluate((row) => getComputedStyle(row).opacity)
check("rows that were there when it opened don't move", first === "1")
await page.waitForTimeout(700)
await page.evaluate(() => (globalThis as any).addRow())
await frame.getByText("From Grace").waitFor()
const arriving = await frame.locator("li").last().evaluate((row) => row.getAnimations().length)
check("a row from someone else settles in", arriving > 0)
await page.waitForTimeout(300)
await frame.getByLabel("Thing 1 is done").tap()
await page.waitForTimeout(250)
check("the tick box ticks and strikes the row through", await frame.getByLabel("Thing 1 is done").isChecked() && await frame.locator("li").first().locator(".line-through").count() === 1)

await frame.getByRole("button", { name: "Form" }).tap()
const slid = await frame.locator(".slide").first().evaluate((one) => one.getAnimations().map((animation) => animation.effect!.getComputedTiming().duration))
check(`the tab highlight slides in 200 ms (${slid.join()})`, slid.includes(200))
await page.waitForTimeout(300)
await frame.getByRole("button", { name: "Day: Pick a day" }).tap()
await page.waitForTimeout(450)
await page.screenshot({ path: "test-output/parts-calendar.png" })
await frame.getByRole("dialog").getByRole("button", { name: /\b15\b/ }).first().tap()
await page.waitForTimeout(400)
check("picking a day closes the calendar and shows the day", await frame.getByRole("dialog").count() === 0 && await frame.getByRole("button", { name: /^Day: .*\b15\b/ }).isVisible())
await page.screenshot({ path: "test-output/parts-form.png" })

await frame.getByRole("button", { name: "Open sheet" }).tap()
await page.waitForTimeout(400)
const sheet = frame.getByRole("dialog")
const box = (await sheet.boundingBox())!
check("the sheet sits on the bottom edge", Math.round(box.y + box.height) === 780)
await page.screenshot({ path: "test-output/parts-sheet.png" })
const cdp = await page.context().newCDPSession(page)
const touch = (type: string, y: number) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }] })
const grab = box.y + 10
await touch("touchStart", grab)
for (let step = 1; step <= 6; step++) {
  await touch("touchMove", grab + step * 10)
  await page.waitForTimeout(16)
}
const followed = (await sheet.boundingBox())!.y - box.y
check(`it follows the finger (${Math.round(followed)} of 60 px)`, followed > 35)
for (let step = 7; step <= 20; step++) {
  await touch("touchMove", grab + step * 12)
  await page.waitForTimeout(12)
}
await touch("touchEnd", 0)
await page.waitForTimeout(400)
check("a swipe down closes it", await frame.getByRole("dialog").count() === 0)
check("nothing crashed", !(await page.title()).startsWith("crash"))

const calm = await open({ reducedMotion: "reduce" })
await calm.frame.getByRole("button", { name: "Form" }).tap()
check("reduced motion: the highlight doesn't slide", await calm.frame.locator(".slide").first().evaluate((one) => one.getAnimations().length) === 0)
await calm.frame.getByRole("button", { name: "Open sheet" }).tap()
await calm.page.waitForTimeout(40)
const moving = await calm.frame.getByRole("dialog").evaluate((one) => ({ transform: getComputedStyle(one).transform, opacity: Number(getComputedStyle(one).opacity) }))
check(`reduced motion: the sheet fades and doesn't slide (${JSON.stringify(moving)})`, /none|matrix\(1, 0, 0, 1, 0, 0\)/.test(moving.transform) && moving.opacity < 1)
await browser.close()
console.log(failed === 0 ? "PASSED" : `FAILED ${failed}`)
process.exit(0)
