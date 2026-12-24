// Fingers on the site: SITE=... bun e2e/touch.ts      leaves test-output/touch/*.png
import { mkdir, rm } from "node:fs/promises"
import type { Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"
import { finger, middleOf, orderOf, plant } from "./hands.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, picture, sees, site } from "./lib.ts"

const dir = "test-output/touch"
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
const { context, page } = await phone("Marta")
await page.goto(`${site}/dashboard`)
const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
const source = `import { Button, Html, IconButton, List, Page, Row, Schema, table, Tabs, UiSchema } from "pecu"
const Things = table("things", { name: Schema.String })
const Msg = UiSchema.TaggedEnum({ Picked: { value: Schema.String }, Added: {}, Removed: { id: Schema.String } })
export default Html.component({ name: "List", model: Schema.Struct({ tab: Schema.String }), message: Msg, queries: { things: Things.live } }).make({
  init: () => ({ tab: "one" }),
  update: {
    Picked: ($, { value }) => $.evolve({ tab: value }),
    Added: ($) => $.evolve({}).run(Things.add({ name: "Pizza" })).run(Things.add({ name: "Wine" })).run(Things.add({ name: "Cake" })),
    Removed: ($, { id }) => $.evolve({}).run(Things.remove(id))
  },
  view: (h, model) => Page(h, { children: [
    Tabs(h, { label: "Parts", value: model.tab, options: [{ value: "one", label: "One" }, { value: "two", label: "Two" }, { value: "three", label: "Three" }], onPick: (value) => Msg.Picked({ value }) }),
    h.p("This is " + model.tab),
    Button(h, { onPress: Msg.Added() }).children("Add three"),
    List(h, { label: "Things", children: Things.rows(h.queries.things).map((one) => Row(h, { key: one.id, title: one.name, trailing: [IconButton(h, { icon: "trash", label: "Remove " + one.name, variant: "destructive", onPress: Msg.Removed({ id: one.id }) })] })) }),
    h.div.class("h-96")
  ] })
})`
await plant(key!, source, [["Dinner", "pizza"], ["Padel", "tennis"], ["Lisbon", "airplane"], ["Quiz", "graduation cap"], ["Santa", "wrapped gift"]])
await page.reload()
await page.getByText("Santa").first().waitFor()
await page.waitForTimeout(900)

const order = (on: Page = page) => orderOf(on)
const hand = await finger(page)
const middle = (title: string) => middleOf(page, title)
const popup = page.locator(".card-settings")

check("new apps come first", (await order()).join() === "Santa,Quiz,Lisbon,Padel,Dinner", (await order()).join())
// A swipe scrolls, and does nothing to the card under it.
let at = await middle("Santa")
await hand.down(at.x, at.y)
await hand.to(at.x, at.y - 260, 160)
await hand.up()
await page.waitForTimeout(500)
check("a swipe over a card scrolls the page", await page.evaluate(() => scrollY) > 60 && await popup.count() === 0, `${await page.evaluate(() => scrollY)} px`)
await page.evaluate(() => scrollTo(0, 260))
await page.waitForTimeout(300)

// Held still: it lifts, then its settings open while the finger is still there.
at = await middle("Quiz")
await hand.down(at.x, at.y)
await page.waitForTimeout(380)
check("held for a moment the card lifts", await page.locator(".cards > li[data-lifted]").count() === 1 && await popup.count() === 0)
await page.waitForTimeout(450)
check("held still, its settings open", await popup.isVisible())
await hand.up()
await page.waitForTimeout(350)
check("and stay when the finger leaves", await popup.isVisible() && page.url().replace(/\/$/, "") === site.replace(/\/$/, ""))
await picture(page, `${dir}/1-settings.png`)
const blank = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > li")].filter((one) => {
  const canvas = one.querySelector<HTMLCanvasElement>("canvas.dots")
  if (canvas === null) return true
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height)
  const first = data[0]
  return data.every((value, at) => at % 4 !== 0 || value === first)
}).map((one) => one.innerText.split("\n")[0]))
const empty = await blank()
check("every card has its picture", empty.length === 0, empty.join())
const guard = popup.getByRole("switch")
const guarded = await guard.getAttribute("aria-checked")
await guard.tap()
await page.waitForTimeout(700)
check("the switch works from there", await guard.getAttribute("aria-checked") !== guarded, `${guarded} to ${await guard.getAttribute("aria-checked")}`)
// Right over the text field, which must not notice.
await page.evaluate(() => scrollTo(0, 60))
await page.waitForTimeout(200)
const field = (await page.locator("#request").boundingBox())!
await page.touchscreen.tap(field.x + 60, field.y + 30)
await page.waitForTimeout(350)
check("a tap beside it closes it", await popup.count() === 0 && await page.locator(".cards > li[data-lifted]").count() === 0)
check("and does nothing else", await page.evaluate(() => document.activeElement?.id !== "request"))
await page.locator("#request").tap()
check("the next tap works again", await page.evaluate(() => document.activeElement?.id === "request"))
await page.locator("#request").blur()
await page.evaluate(() => scrollTo(0, 260))
await page.waitForTimeout(300)

// Held and moved: Quiz goes to the end.
at = await middle("Quiz")
const end = await middle("Dinner")
await hand.down(at.x, at.y)
await page.waitForTimeout(340)
await hand.to(at.x + 30, at.y + 60, 200)
const box1 = (await page.locator(".cards > li", { hasText: "Quiz" }).boundingBox())!
await hand.to(at.x + 60, at.y + 90, 160)
const box2 = (await page.locator(".cards > li", { hasText: "Quiz" }).boundingBox())!
check("the card is exactly as far as the finger", Math.abs(box2.x - box1.x - 30) < 1.5 && Math.abs(box2.y - box1.y - 30) < 1.5, `${(box2.x - box1.x).toFixed(1)} and ${(box2.y - box1.y).toFixed(1)} of 30`)
await hand.to(end.x, end.y, 420)
await page.waitForTimeout(260)
await picture(page, `${dir}/2-dragging.png`)
check("no settings while it moves", await popup.count() === 0)
await hand.up()
await page.waitForTimeout(1300)
check("it lands in its new place", (await order()).join() === "Santa,Lisbon,Padel,Dinner,Quiz", (await order()).join())
check("and nothing is left out of place", await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > li")].every((one) => one.style.translate === "" && one.dataset.moving === undefined && one.dataset.lifted === undefined)))
await page.reload()
await page.getByText("Santa").first().waitFor()
await page.waitForTimeout(700)
check("the order is kept", (await order()).join() === "Santa,Lisbon,Padel,Dinner,Quiz", (await order()).join())
await page.evaluate(() => scrollTo(0, 260))
await page.waitForTimeout(300)

// The settings are open already, and then the finger moves after all.
at = await middle("Lisbon")
const first = await middle("Santa")
await hand.down(at.x, at.y)
await page.waitForTimeout(800)
const opened = await popup.isVisible()
await hand.to(first.x, first.y, 350)
await page.waitForTimeout(250)
check("moving on from the open settings drags the card", opened && await popup.count() === 0)
await hand.up()
// Caught on its way back, and put down again.
await page.waitForTimeout(1200)
check("and it lands too", (await order()).join() === "Lisbon,Santa,Padel,Dinner,Quiz", (await order()).join())

// Another device deletes an app while a card is in the air: the drag ends, and nothing stays out of place.
at = await middle("Padel")
await hand.down(at.x, at.y)
await page.waitForTimeout(340)
await hand.to(at.x + 40, at.y - 60, 160)
await plant(key!, source, [["Late", "package"]])
await page.getByText("Late").first().waitFor()
await hand.to(at.x + 60, at.y - 90, 100)
await hand.up()
await page.waitForTimeout(700)
check("a new app during a drag leaves everything in its place", (await order()).join() === "Late,Lisbon,Santa,Padel,Dinner,Quiz" && await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > li")].every((one) => one.style.translate === "" && one.dataset.moving === undefined && one.dataset.lifted === undefined)), (await order()).join())
at = await middle("Late")
await hand.down(at.x, at.y)
await page.waitForTimeout(650)
await hand.up()
await popup.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
await popup.getByRole("button", { name: COPY.site.deleteSure }).tap()
await page.waitForTimeout(900)

// Change, from outside the app.
at = await middle("Santa")
await hand.down(at.x, at.y)
await page.waitForTimeout(650)
await hand.up()
await popup.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
await sees("the wand asks what should change", page, COPY.site.whatChange)
await page.waitForTimeout(400)
await picture(page, `${dir}/3-change.png`)
await page.keyboard.press("Escape")
await page.waitForTimeout(500)
at = await middle("Quiz")
await page.locator(".cards > li", { hasText: "Quiz" }).scrollIntoViewIfNeeded()
at = await middle("Quiz")
await hand.down(at.x, at.y)
await page.waitForTimeout(650)
await hand.up()
await popup.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
await popup.getByRole("button", { name: COPY.site.deleteSure }).tap()
await page.waitForTimeout(1200)
check("delete asks once and then does it", (await order()).join() === "Lisbon,Santa,Padel,Dinner", (await order()).join())
// Without a finger: the keyboard moves a card and opens its settings.
await page.locator(".cards > li", { hasText: "Lisbon" }).locator("a").focus()
await page.keyboard.press("Alt+ArrowRight")
await page.waitForTimeout(900)
check("Alt and an arrow move a card", (await order()).join() === "Santa,Lisbon,Padel,Dinner", (await order()).join())

// With a mouse: a right click opens the settings, and a drag needs no hold.
const desk = await context.browser()!.newContext({ viewport: { width: 1100, height: 900 } })
const wide = await desk.newPage()
await wide.goto(`${site}/dashboard`)
await wide.evaluate((key) => localStorage.setItem("pecu.key", key!), key)
await wide.reload()
await wide.getByText("Santa").first().waitFor()
await wide.waitForTimeout(700)
const spot = async (title: string) => {
  const box = (await wide.locator(".cards > li", { hasText: title }).locator(".pass-small").boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
const [p, d] = [await spot("Santa"), await spot("Padel")]
await wide.mouse.click(p.x, p.y, { button: "right" })
await wide.waitForTimeout(400)
check("a right click opens the settings", await wide.locator(".card-settings").isVisible())
await wide.screenshot({ path: `${dir}/7-desktop.png` })
await wide.keyboard.press("Escape")
await wide.waitForTimeout(350)
await wide.mouse.move(p.x, p.y)
await wide.mouse.down()
await wide.mouse.move(d.x, d.y, { steps: 14 })
await wide.waitForTimeout(250)
await wide.mouse.up()
await wide.waitForTimeout(1300)
check("a mouse drags a card without waiting", (await order(wide)).join() === "Lisbon,Padel,Santa,Dinner" && wide.url().replace(/\/$/, "") === site.replace(/\/$/, ""), (await order(wide)).join())
await desk.close()
await page.waitForTimeout(600)

// A tap still opens the app.
await page.evaluate(() => scrollTo(0, 200))
await page.waitForTimeout(200)
at = await middle("Santa")
await page.touchscreen.tap(at.x, at.y)
await page.getByLabel(COPY.site.yourName).waitFor({ timeout: 10_000 }).then(() => check("a tap opens the app", true), () => check("a tap opens the app", false))
await page.waitForTimeout(1200)

// The big card: a flick turns it, a hold pulls it, and it comes back.
const big = page.locator(".toss").first()
const where = (await big.boundingBox())!
const [cx, cy] = [where.x + where.width / 2, where.y + where.height / 2]
await hand.down(cx, cy)
await hand.to(cx + 110, cy + 4, 90)
await hand.up()
await page.waitForTimeout(1300)
check("a flick to the side shows the QR code", await page.locator(".pass[data-code]").count() === 1)
await picture(page, `${dir}/4-code.png`)
await hand.down(cx, cy)
await page.waitForTimeout(340)
await hand.to(cx - 50, cy + 120, 260)
const pulled = (await big.boundingBox())!
await hand.up()
await page.waitForTimeout(1100)
const back = (await big.boundingBox())!
check("held, it gives when it is pulled", pulled.y - where.y > 25 && pulled.y - where.y < 118, `${(pulled.y - where.y).toFixed(0)} of 120`)
check("and comes back", Math.abs(back.x - where.x) < 1 && Math.abs(back.y - where.y) < 1 && await page.locator(".pass[data-code]").count() === 1)
await hand.down(cx, cy)
await hand.to(cx - 110, cy, 90)
await hand.up()
await page.waitForTimeout(1200)
check("a flick back shows the picture", await page.locator(".pass[data-code]").count() === 0)

// Inside an app.
await joinWithPasskey(page, "Marta")
const app = appOf(page)
await app.getByRole("button", { name: "Add three" }).waitFor({ timeout: 12_000 })
await page.waitForTimeout(900)
await app.getByRole("button", { name: "Add three" }).tap()
await app.getByText("Cake").waitFor()
await page.waitForTimeout(500)
const row = async (name: string) => (await app.locator("li", { hasText: name }).boundingBox())!
let line = await row("Wine")
await hand.down(line.x + line.width - 80, line.y + line.height / 2)
await hand.to(line.x + line.width - 160, line.y + line.height / 2 + 2, 260)
await picture(page, `${dir}/5-swipe.png`)
await page.waitForTimeout(150)
await hand.up()
await page.waitForTimeout(600)
check("a short, slow swipe on a row changes nothing", await app.locator("li").count() === 3)
line = await row("Wine")
await hand.down(line.x + line.width - 60, line.y + line.height / 2)
await hand.to(line.x + 60, line.y + line.height / 2 + 2, 320)
await picture(page, `${dir}/6-swipe-far.png`)
await hand.up()
await page.waitForTimeout(1000)
check("a swipe to the left deletes the row", await app.locator("li").count() === 2 && await app.getByText("Wine").count() === 0)
check("and leaves nothing behind", await page.frames()[1]!.evaluate(() => document.querySelectorAll(".swipe-delete").length) === 0)
const text = (await app.getByText("This is one").boundingBox())!
await hand.down(300, text.y + 260)
await hand.to(120, text.y + 264, 140)
await hand.up()
await sees("a swipe across the page goes to the next tab", page.frames()[1] as unknown as Page, "This is two")
await hand.down(100, text.y + 260)
await hand.to(290, text.y + 262, 140)
await hand.up()
await sees("and back", page.frames()[1] as unknown as Page, "This is one")
await hand.down(200, text.y + 300)
await hand.to(196, text.y + 60, 160)
await hand.up()
await page.waitForTimeout(400)
check("up and down is still a scroll", await app.getByText("This is one").count() === 1)

log("done")
await finish()
