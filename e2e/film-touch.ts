// Films the gestures on the real site, with a dot where the finger is: SITE=... bun e2e/film-touch.ts
// Leaves test-output/film-touch.mp4. Its apps are planted for one device and deleted at the end.
import { $ } from "bun"
import { ConvexHttpClient } from "convex/browser"
import { mkdir, rm } from "node:fs/promises"
import { compile } from "../builder/compile.ts"
import { api } from "../convex/_generated/api"
import { appOf, check, finish, joinWithPasskey, log, phone, run, site } from "./lib.ts"

const dir = "test-output/film-touch"
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
const { context, page } = await phone("Fran")
await page.goto(`${site}/dashboard`)
const key = (await page.evaluate(() => localStorage.getItem("pecu.key")))!
const list = await compile(`import { Html, IconButton, List, Page, Row, Schema, table, Tabs, UiSchema, Button } from "pecu"
const Things = table("things", { name: Schema.String, day: Schema.String })
const Msg = UiSchema.TaggedEnum({ Picked: { value: Schema.String }, Added: {}, Removed: { id: Schema.String } })
const PLAN = [["Tram 28", "Friday"], ["Dinner in Alfama", "Friday"], ["Fado night", "Friday"], ["Belem", "Saturday"], ["Surf lesson", "Saturday"]] as const
export default Html.component({ name: "Trip", model: Schema.Struct({ day: Schema.String }), message: Msg, queries: { things: Things.live } }).make({
  init: () => ({ day: "Friday" }),
  update: {
    Picked: ($, { value }) => $.evolve({ day: value }),
    Added: ($) => PLAN.reduce((all, [name, day]) => all.run(Things.add({ name, day })), $.evolve({})),
    Removed: ($, { id }) => $.evolve({}).run(Things.remove(id))
  },
  view: (h, model) => {
    const all = Things.rows(h.queries.things)
    return Page(h, { children: [
      Tabs(h, { label: "Days", value: model.day, options: [{ value: "Friday", label: "Friday" }, { value: "Saturday", label: "Saturday" }], onPick: (value) => Msg.Picked({ value }) }),
      all.length === 0 && Button(h, { onPress: Msg.Added() }).children("Add the plan"),
      List(h, { label: "Plan", children: all.filter((one) => one.day === model.day).map((one) => Row(h, { key: one.id, title: one.name, detail: one.byName, trailing: [IconButton(h, { icon: "trash", label: "Remove " + one.name, variant: "destructive", onPress: Msg.Removed({ id: one.id }) })] })) }),
      h.div.class("h-80")
    ] })
  }
})`)
if (!list.ok) throw new Error(list.errors.join("\n"))
const slugs: Array<string> = []
for (const [title, art] of [["Split the dinner", "pizza"], ["Friday padel", "tennis"], ["Christmas quiz", "graduation cap"], ["Secret Santa", "wrapped gift"], ["Lisbon weekend", "airplane"]]) {
  slugs.push((await run("testing:plant", { title, art, ...list.value, key }) as { slug: string }).slug)
}
await page.reload()
await page.getByText("Lisbon weekend").first().waitFor()
await page.waitForTimeout(900)
await page.evaluate(() => {
  const dot = Object.assign(document.createElement("div"), { popover: "manual" })
  dot.style.cssText = "position:fixed;margin:0;inset:auto;left:0;top:0;width:44px;height:44px;border:2px solid #fff;border-radius:50%;background:rgb(120 120 120/.55);box-shadow:0 0 0 1px rgb(0 0 0/.4);pointer-events:none;opacity:0;transition:opacity 120ms;padding:0;overflow:visible"
  document.body.append(dot)
  Object.assign(globalThis, {
    dot: (x: number, y: number, on: boolean) => {
      // Above everything, also above a popover that just opened.
      if (dot.matches(":popover-open")) dot.hidePopover()
      dot.showPopover()
      dot.style.translate = `${x - 22}px ${y - 22}px`
      dot.style.opacity = on ? "1" : "0"
    }
  })
})
const cdp = await context.newCDPSession(page)
const frames: Array<{ file: string; at: number }> = []
const writes: Array<Promise<unknown>> = []
cdp.on("Page.screencastFrame", (frame) => {
  const file = `${String(frames.length).padStart(5, "0")}.jpg`
  frames.push({ file, at: frame.metadata.timestamp ?? Date.now() / 1000 })
  writes.push(Bun.write(`${dir}/${file}`, Buffer.from(frame.data, "base64")))
  void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined)
})
await page.evaluate(() => scrollTo(0, 240))
await page.waitForTimeout(400)
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 780, maxHeight: 1560 })
let at = { x: 0, y: 0 }
const show = (on: boolean) => page.evaluate(([x, y, on]) => (globalThis as any).dot?.(x, y, on), [at.x, at.y, on] as const).catch(() => undefined)
const send = (type: "touchStart" | "touchMove" | "touchEnd") => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [at] })
const down = async (x: number, y: number) => {
  at = { x, y }
  await Promise.all([send("touchStart"), show(true)])
}
const to = async (x: number, y: number, ms: number) => {
  const from = at
  const steps = Math.max(1, Math.round(ms / 20))
  for (let n = 1; n <= steps; n++) {
    const t = n / steps
    const p = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
    at = { x: from.x + (x - from.x) * p, y: from.y + (y - from.y) * p }
    await Promise.all([send("touchMove"), show(true)])
    await page.waitForTimeout(8)
  }
}
const up = () => Promise.all([send("touchEnd"), show(false)])
const middle = async (title: string) => {
  const box = (await page.locator(".cards > li", { hasText: title }).locator(".pass-small").boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
const rest = (ms: number) => page.waitForTimeout(ms)
await rest(500)

// Held still: the settings.
let p = await middle("Christmas quiz")
await down(p.x, p.y)
await rest(950)
await up()
await rest(1500)
await page.touchscreen.tap(200, 30)
await rest(700)
// Held and moved.
p = await middle("Lisbon weekend")
const end = await middle("Split the dinner")
await down(p.x, p.y)
await rest(330)
await to(p.x + 90, p.y + 130, 650)
await rest(250)
await to(end.x, end.y, 800)
await rest(350)
await up()
await rest(1300)
check("it was dragged", (await page.locator(".cards > li .font-medium").allInnerTexts()).at(-1) === "Lisbon weekend")
// Into the app, where the big card turns.
await page.evaluate(() => scrollTo(0, 200))
await rest(400)
p = await middle("Secret Santa")
await down(p.x, p.y)
await up()
await page.locator(".toss").first().waitFor()
await rest(1300)
const big = (await page.locator(".toss").first().boundingBox())!
const c = { x: big.x + big.width / 2, y: big.y + big.height / 2 }
await down(c.x - 30, c.y)
await to(c.x + 105, c.y + 6, 240)
await up()
await rest(1500)
await down(c.x + 30, c.y)
await to(c.x - 105, c.y + 6, 240)
await up()
await rest(1100)
await down(c.x, c.y)
await rest(330)
await to(c.x + 40, c.y + 150, 480)
await rest(150)
await up()
await rest(900)
await joinWithPasskey(page, "Fran")
const app = appOf(page)
await app.getByRole("button", { name: "Add the plan" }).waitFor({ timeout: 15_000 })
await rest(900)
await app.getByRole("button", { name: "Add the plan" }).tap()
await app.getByText("Fado night").waitFor()
await rest(900)
const row = (await app.locator("li", { hasText: "Dinner in Alfama" }).boundingBox())!
await down(row.x + row.width - 70, row.y + row.height / 2)
await to(row.x + row.width - 130, row.y + row.height / 2, 380)
await rest(260)
await to(row.x + 50, row.y + row.height / 2, 420)
await rest(180)
await up()
await rest(1200)
check("the row was swiped away", await app.getByText("Dinner in Alfama").count() === 0)
await down(300, 560)
await to(110, 566, 230)
await up()
await rest(1300)
await down(110, 560)
await to(300, 566, 230)
await up()
await rest(1100)
await cdp.send("Page.stopScreencast")
await Promise.all(writes)
const lines = frames.flatMap(({ at, file }, n) => [`file '${file}'`, `duration ${Math.min(1.6, Math.max(0.001, (frames[n + 1]?.at ?? at + 0.5) - at)).toFixed(4)}`])
await Bun.write(`${dir}/list.txt`, lines.join("\n"))
await $`ffmpeg -v error -y -f concat -safe 0 -i ${dir}/list.txt -vf fps=30,scale=780:-2,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart test-output/film-touch.mp4`.quiet()
await $`ffmpeg -v error -y -i test-output/film-touch.mp4 -vf fps=1.5,scale=150:-1,tile=12x4 -frames:v 1 test-output/film-touch-sheet.png`.quiet()
log(`${frames.length} pictures`)
// The apps belong to the account that was just made, so the signed-in page deletes them.
await page.goto(`${site}/dashboard`)
await page.locator(".cards > li").first().waitFor()
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
for (const slug of slugs) await client.mutation(api.apps.remove, { slug, key }).catch(() => undefined)
for (let left = await page.locator(".cards > li").count(); left > 0; left--) {
  await page.waitForTimeout(500)
  if (await page.locator(".cards > li").count() === 0) break
  await page.locator(".cards > li").first().click({ button: "right" })
  await page.locator(".card-settings").getByRole("button", { name: "Delete", exact: true }).tap()
  await page.locator(".card-settings").getByRole("button", { name: "Delete for everyone" }).tap()
  await page.waitForTimeout(900)
}
await page.waitForTimeout(600)
check("nothing stays behind", await page.locator(".cards > li").count() === 0)
await finish()
