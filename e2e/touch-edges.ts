// What goes wrong around gestures: SITE=... bun e2e/touch-edges.ts home|room      leaves test-output/touch-<part>/*.png
import { mkdir, rm } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { allAtRest, finger, middleOf, orderOf, plant } from "./hands.ts"
import { appOf, browser, check, finish, joinWithPasskey, log, phone, picture, run, site } from "./lib.ts"

const part = process.argv[2] ?? "home"
const dir = `test-output/touch-${part}`
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
const { page } = await phone("Marta")
await page.goto(`${site}/dashboard`)
const key = (await page.evaluate(() => localStorage.getItem("pecu.key")))!
const source = `import { Button, Html, IconButton, List, Page, Row, Schema, Sheet, table, UiSchema } from "pecu"
const Things = table("things", { name: Schema.String })
const Msg = UiSchema.TaggedEnum({ Added: {}, Removed: { id: Schema.String }, Opened: {}, Closed: {} })
export default Html.component({ name: "List", model: Schema.Struct({ open: Schema.Boolean }), message: Msg, queries: { things: Things.live } }).make({
  init: () => ({ open: false }),
  update: {
    Added: ($) => ["Pizza", "Wine", "Cake", "Soda", "Bread", "Olives"].reduce((next, name) => next.run(Things.add({ name })), $.evolve({})),
    Removed: ($, { id }) => $.evolve({}).run(Things.remove(id)),
    Opened: ($) => $.evolve({ open: true }),
    Closed: ($) => $.evolve({ open: false })
  },
  view: (h, model) => {
    const list = (label: string, icon: "trash" | "close") => List(h, { label, children: Things.rows(h.queries.things).map((one) => Row(h, { key: one.id, title: one.name, trailing: [IconButton(h, { icon, label: "Remove " + one.name, variant: "destructive", onPress: Msg.Removed({ id: one.id }) })] })) })
    return Page(h, { children: [
      Button(h, { onPress: Msg.Added() }).children("Add six"),
      Button(h, { onPress: Msg.Opened() }).children("Open"),
      list("Things", "trash"),
      h.div.attr("dir", "rtl").children(list("Mirrored", "trash")),
      list("Other", "close"),
      Sheet(h, { key: "sheet", open: model.open, title: "All of them", onClose: Msg.Closed(), children: [list("In the sheet", "trash")] })
    ] })
  }
})`
const hand = await finger(page)
const popup = page.locator(".card-settings")

const home = async () => {
  await plant(key, source, [["Dinner", "pizza"], ["Padel", "tennis"], ["Lisbon", "airplane"], ["Quiz", "graduation cap"], ["Santa", "wrapped gift"]])
  await page.reload()
  await page.getByText("Santa").first().waitFor()
  await page.waitForTimeout(900)
  const down = async () => {
    await page.evaluate(() => scrollTo(0, 260))
    await page.waitForTimeout(250)
  }
  const focused = () => page.evaluate(() => document.activeElement?.closest<HTMLElement>(".cards > li")?.innerText.split("\n")[0] ?? document.activeElement?.id ?? "")
  await down()

  // A finger that shakes a little still holds.
  let at = await middleOf(page, "Quiz")
  await hand.down(at.x, at.y)
  for (const [x, y] of [[3, 2], [-3, 4], [4, -3], [-2, -4], [3, 3], [0, 2], [-4, 1], [2, -2]] as const) {
    await hand.to(at.x + x, at.y + y, 16)
    await page.waitForTimeout(70)
  }
  check("a finger that shakes still opens the settings", await popup.isVisible())
  await hand.up()
  await page.waitForTimeout(300)
  check("the settings say whose they are", await popup.getAttribute("aria-label") === COPY.site.settingsOf("Quiz"), String(await popup.getAttribute("aria-label")))
  await page.touchscreen.tap(20, 30)
  await page.waitForTimeout(450)
  check("closed, the focus is on the card again", await popup.count() === 0 && await focused() === "Quiz", await focused())
  const ring = () => page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
  check("without a ring, because a finger did that", await ring() === "none", await ring())
  await page.keyboard.press("Enter")
  await page.waitForURL(/\/a\//, { timeout: 5000 }).then(() => check("and Enter opens it", true), () => check("and Enter opens it", false))
  await page.goBack()
  await page.getByText("Santa").first().waitFor()
  await page.waitForTimeout(800)

  // Two moves faster than the site answers, and no order from before in between.
  await page.evaluate(() => {
    const seen: Array<string> = (globalThis as any).seen = []
    const list = document.querySelector(".cards")!
    const read = () => [...list.children].map((one) => (one as HTMLElement).innerText.split("\n")[0]).join()
    seen.push(read())
    new MutationObserver(() => { if (seen.at(-1) !== read()) seen.push(read()) }).observe(list, { childList: true })
  })
  await page.locator(".cards > li", { hasText: "Santa" }).locator("a").focus()
  await page.keyboard.press("Alt+ArrowRight")
  await page.keyboard.press("Alt+ArrowRight")
  await page.waitForTimeout(1500)
  const seen = await page.evaluate(() => (globalThis as any).seen as Array<string>)
  check("two quick moves with the keyboard both count", (await orderOf(page)).join() === "Quiz,Lisbon,Santa,Padel,Dinner", (await orderOf(page)).join())
  // Both may be drawn at once, so the step in between doesn't have to show.
  const steps = ["Santa,Quiz,Lisbon,Padel,Dinner", "Quiz,Santa,Lisbon,Padel,Dinner", "Quiz,Lisbon,Santa,Padel,Dinner"]
  const went = seen.map((one) => steps.indexOf(one))
  check("and nothing jumps back in between", went[0] === 0 && went.at(-1) === 2 && went.every((step, at) => at === 0 || step > went[at - 1]!), seen.join(" / "))
  check("the focus went along, with its ring", await focused() === "Santa" && await ring() === "solid", `${await focused()}, ${await ring()}`)
  check("a screen reader hears where it is", (await page.locator("[role=status]").allInnerTexts()).includes(COPY.site.moved("Santa", 3, 5)), (await page.locator("[role=status]").allInnerTexts()).join())

  // Without holding anything: a button on the card, and the moves in the settings.
  await page.keyboard.press("Tab")
  await page.waitForTimeout(250)
  const button = page.getByRole("button", { name: COPY.site.openSettings("Santa") })
  check("the next stop is the card's settings button, and it shows", await button.evaluate((one) => one === document.activeElement && getComputedStyle(one).opacity === "1"))
  await picture(page, `${dir}/1-button.png`)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(350)
  check("Enter opens the settings, with the focus in them", await popup.isVisible() && await popup.evaluate((one) => one !== document.activeElement && one.contains(document.activeElement)))
  const later = popup.getByRole("button", { name: COPY.site.moveLater("Santa") })
  const hidden = (await later.boundingBox())!
  for (let n = 0; n < 8 && !await later.evaluate((one) => one === document.activeElement); n++) await page.keyboard.press("Tab")
  await page.waitForTimeout(250)
  const shown = (await later.boundingBox())!
  check("the moves show only when the keyboard gets there", hidden.width <= 2 && shown.width > 150 && shown.height > 40, `${hidden.width} and ${shown.width} by ${shown.height}`)
  await picture(page, `${dir}/2-move.png`)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(900)
  check("and they move the card", (await orderOf(page)).join() === "Quiz,Lisbon,Padel,Santa,Dinner" && await popup.count() === 0 && await focused() === "Santa", `${(await orderOf(page)).join()}, focus on ${await focused()}`)

  // An app goes away while a finger is on it: short presses, one right after the other, until it does. When it goes in the
  // moment between two of them, that says nothing, and another one goes.
  await down()
  await page.evaluate(() => {
    let pressed = false
    addEventListener("click", (event) => {
      if ((globalThis as any).quiet !== true) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }, true)
    addEventListener("pointerdown", () => { pressed = true }, true)
    addEventListener("pointerup", () => { pressed = false }, true)
    new MutationObserver((changes) => { if (changes.some((one) => one.removedNodes.length > 0)) (globalThis as any).goneWhile ??= pressed }).observe(document.querySelector(".cards")!, { childList: true })
  })
  const goneWhile = () => page.evaluate(() => (globalThis as any).goneWhile as boolean | undefined)
  const deleteUnder = async (title: string) => {
    await page.evaluate(() => Object.assign(globalThis, { goneWhile: undefined, quiet: true }))
    const spot = await middleOf(page, title)
    const removing = run("testing:expireNow", { slug: await page.locator(".cards > li", { hasText: title }).getAttribute("data-slug") })
    while (await goneWhile() === undefined) {
      await hand.down(spot.x, spot.y)
      for (let n = 0; n < 5 && await goneWhile() === undefined; n++) await page.waitForTimeout(40)
      await hand.up()
    }
    await removing
    await page.waitForTimeout(500)
    await page.evaluate(() => { (globalThis as any).quiet = false })
    return await goneWhile() === true
  }
  let under = await deleteUnder("Lisbon")
  for (let n = 0; n < 3 && !under; n++) {
    await plant(key, source, [["Spare", "package"]])
    await page.getByText("Spare").first().waitFor()
    await page.waitForTimeout(600)
    under = await deleteUnder("Spare")
  }
  check("an app was deleted under the finger", under && !(await orderOf(page)).includes("Lisbon"), (await orderOf(page)).join())
  check("and the page is still where it was", await allAtRest(page) && await popup.count() === 0 && new URL(page.url()).pathname === "/dashboard", page.url())
  at = await middleOf(page, "Padel")
  await hand.down(at.x, at.y)
  await page.waitForTimeout(700)
  await hand.up()
  await page.waitForTimeout(300)
  check("the next card can be held", await popup.isVisible())
  await popup.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
  await popup.getByRole("button", { name: COPY.site.deleteSure }).tap()
  await page.waitForTimeout(1000)
  check("after a delete the focus is on the card next to it", await focused() === "Santa" && (await orderOf(page)).join() === "Quiz,Santa,Dinner", `${await focused()} in ${(await orderOf(page)).join()}`)
  check("and that is said too", (await page.locator("[role=status]").allInnerTexts()).includes(COPY.site.deleted("Padel")))

  // For people who asked for less motion a drag ends at once, and is over then.
  await page.emulateMedia({ reducedMotion: "reduce" })
  await down()
  at = await middleOf(page, "Quiz")
  const end = await middleOf(page, "Dinner")
  await hand.down(at.x, at.y)
  await page.waitForTimeout(340)
  await hand.to(end.x, end.y, 300)
  await hand.up()
  await page.waitForTimeout(700)
  check("with less motion a drag lands", (await orderOf(page)).join() === "Santa,Dinner,Quiz" && await allAtRest(page), (await orderOf(page)).join())
  at = await middleOf(page, "Santa")
  await hand.down(at.x, at.y)
  await page.waitForTimeout(700)
  await hand.up()
  await page.waitForTimeout(200)
  check("and the next hold works", await popup.isVisible())
  await page.keyboard.press("Escape")
  await page.emulateMedia({ reducedMotion: null })
  await page.waitForTimeout(400)

  // A new app comes in while a card is in the air. After that the keyboard still opens one.
  at = await middleOf(page, "Santa")
  await hand.down(at.x, at.y)
  await page.waitForTimeout(340)
  await hand.to(at.x + 20, at.y + 40, 60)
  await plant(key, source, [["Last", "package"]])
  await page.getByText("Last").first().waitFor()
  await page.waitForTimeout(200)
  await hand.up()
  await page.waitForTimeout(500)
  await page.locator(".cards > li", { hasText: "Dinner" }).locator("a").focus()
  await page.keyboard.press("Enter")
  await page.waitForURL(/\/a\//, { timeout: 5000 }).then(() => check("after a drag that was cut short Enter still opens an app", true), () => check("after a drag that was cut short Enter still opens an app", false))

  // A mouse that lets go outside the window tells nobody.
  const desk = await browser.newContext({ viewport: { width: 1100, height: 900 } })
  const wide = await desk.newPage()
  await wide.goto(`${site}/dashboard`)
  await wide.evaluate((key) => localStorage.setItem("pecu.key", key), key)
  await wide.reload()
  await wide.getByText("Santa").first().waitFor()
  await wide.waitForTimeout(700)
  const [from, to] = [await middleOf(wide, "Santa"), await middleOf(wide, "Dinner")]
  await wide.mouse.move(from.x, from.y)
  await wide.waitForTimeout(250)
  await wide.screenshot({ path: `${dir}/3-hover.png` })
  await wide.getByRole("button", { name: COPY.site.openSettings("Santa") }).click()
  await wide.waitForTimeout(300)
  check("a click on the button opens the settings", await wide.locator(".card-settings").isVisible())
  // Pressed beside them, and let go in another window.
  await wide.mouse.move(40, 500)
  await wide.mouse.down()
  await wide.evaluate(() => window.dispatchEvent(new Event("blur")))
  await wide.waitForTimeout(500)
  await wide.keyboard.press("Escape")
  await wide.waitForTimeout(300)
  await wide.getByRole("button", { name: COPY.site.openSettings("Dinner") }).focus()
  await wide.keyboard.press("Enter")
  await wide.waitForTimeout(400)
  check("the keyboard still works after a press that ended elsewhere", await wide.locator(".card-settings").getAttribute("aria-label").catch(() => "") === COPY.site.settingsOf("Dinner"))
  await wide.keyboard.press("Escape")
  await wide.mouse.up()
  await wide.waitForTimeout(400)
  await wide.mouse.move(from.x, from.y)
  await wide.mouse.down()
  await wide.mouse.move(to.x, to.y, { steps: 10 })
  await wide.evaluate(({ x, y }) => window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 0, clientX: x, clientY: y })), to)
  await wide.waitForTimeout(1300)
  check("a mouse let go outside the window drops the card", await allAtRest(wide) && (await orderOf(wide)).join() === "Last,Dinner,Santa,Quiz", (await orderOf(wide)).join())
  await wide.mouse.up()
  await desk.close()
}

const room = async () => {
  const [slug] = await plant(key, source, [["Shopping", "receipt"]])
  await page.goto(`${site}/a/${slug}`)
  await page.getByLabel(COPY.site.yourName).waitFor()
  await page.waitForTimeout(1200)

  // The big card, caught on its way back, stays under the finger.
  const big = page.locator(".toss").first()
  const lies = (await big.boundingBox())!
  const [cx, cy] = [lies.x + lies.width / 2, lies.y + lies.height / 2]
  await hand.down(cx, cy)
  await page.waitForTimeout(340)
  await hand.to(cx + 20, cy + 190, 260)
  await page.waitForTimeout(90)
  const pulled = (await big.boundingBox())!
  await hand.up()
  await page.waitForTimeout(50)
  await hand.down(cx + 5, cy + 60)
  const caught = (await big.boundingBox())!
  await hand.to(cx + 5, cy + 61, 16)
  const after = (await big.boundingBox())!
  check("the big card can be caught and doesn't jump", caught.y > lies.y + 2 && caught.y < pulled.y + 1 && Math.abs(after.y - caught.y) < 3, `${(pulled.y - lies.y).toFixed(0)}, ${(caught.y - lies.y).toFixed(0)}, ${(after.y - lies.y).toFixed(0)}`)
  await hand.up()
  await page.waitForTimeout(1000)
  // On a phone of its own, which stays zoomed: one finger on the card, the other beside it.
  const { page: zoomed } = await phone("Zoe")
  await zoomed.goto(page.url())
  await zoomed.getByLabel(COPY.site.yourName).waitFor()
  await zoomed.waitForTimeout(1200)
  await (await finger(zoomed)).pinch([cx, cy], [lies.x + lies.width + 20, cy + 40], 110)
  await zoomed.waitForTimeout(200)
  const zoom = await zoomed.evaluate(() => visualViewport!.scale)
  check("two fingers zoom, with one of them on the card", zoom > 1.1 && await zoomed.locator(".pass[data-code]").count() === 0 && await zoomed.locator(".toss").first().evaluate((one) => (one as HTMLElement).style.translate === ""), `zoom ${zoom.toFixed(2)}`)
  await zoomed.close()
  // Flicked, and then caught far from its place: that is one turn, not two.
  await hand.down(cx, cy)
  await hand.to(cx + 150, cy, 100)
  await hand.up()
  await page.waitForTimeout(20)
  await hand.down(cx + 60, cy)
  const far = (await big.boundingBox())!.x - lies.x
  await hand.to(cx + 61, cy, 16)
  await page.waitForTimeout(120)
  await hand.up()
  await page.waitForTimeout(1300)
  check("caught after a flick, it doesn't turn again", far > 46 && await page.locator(".pass[data-code]").count() === 1, `caught ${far.toFixed(0)} px away`)

  await joinWithPasskey(page, "Marta")
  const app = appOf(page)
  await app.getByRole("button", { name: "Add six" }).waitFor({ timeout: 12_000 })
  await page.waitForTimeout(900)
  await app.getByRole("button", { name: "Add six" }).tap()
  const list = (label: string) => app.getByRole("list", { name: label })
  await list("Things").getByText("Olives").waitFor()
  await page.waitForTimeout(500)
  const names = async () => (await list("Things").locator("li").allInnerTexts()).map((text) => text.trim()).sort().join()
  const line = async (name: string, label = "Things") => {
    const item = list(label).locator("li", { hasText: name })
    await item.scrollIntoViewIfNeeded()
    const box = (await item.boundingBox())!
    return { left: box.x, right: box.x + box.width, y: box.y + box.height / 2 }
  }
  const all = await names()

  let at = await line("Pizza")
  await hand.down(at.right - 80, at.y)
  await hand.to(at.right - 180, at.y, 60)
  await page.waitForTimeout(140)
  await hand.up()
  await page.waitForTimeout(700)
  check("quick, then stopped before letting go: nothing is deleted", await names() === all, await names())
  await hand.down(at.right - 80, at.y)
  await hand.to(at.right - 190, at.y, 60)
  await page.waitForTimeout(700)
  await hand.to(at.right - 191, at.y, 16)
  await hand.up()
  await page.waitForTimeout(700)
  check("nor when the finger shakes as it lifts after a pause", await names() === all, await names())
  await hand.down(at.right - 80, at.y)
  await hand.to(at.right - 130, at.y, 32)
  await hand.up()
  await page.waitForTimeout(700)
  check("nor by a short flick", await names() === all, await names())
  // Caught while it slides back, it goes on from there.
  await hand.down(at.right - 80, at.y)
  await hand.to(at.right - 200, at.y, 200)
  await page.waitForTimeout(100)
  await hand.up()
  await page.waitForTimeout(30)
  await hand.down(at.right - 80, at.y)
  await hand.to(at.right - 200, at.y, 200)
  await page.waitForTimeout(100)
  const slid = await page.frames()[1]!.evaluate(() => [...document.querySelectorAll<HTMLElement>("li")].map((one) => parseFloat(one.style.translate) || 0).sort((a, b) => a - b)[0]!)
  await hand.to(at.right - 40, at.y, 200)
  await hand.up()
  await page.waitForTimeout(700)
  check("a row can be caught on its way back, and put back", slid < -118 && await names() === all && await page.frames()[1]!.evaluate(() => document.querySelectorAll(".swipe-delete").length) === 0, `${slid.toFixed(0)} px, ${await names()}`)

  // The red goes away in the same moment as its row, not on top of the next one.
  await page.frames()[1]!.evaluate(() => {
    const count = () => document.querySelectorAll("ul[aria-label=Things] > li").length
    const before = count()
    const look = () => {
      if (count() < before) requestAnimationFrame(() => { (globalThis as any).redLeft = document.querySelectorAll(".swipe-delete").length })
      else requestAnimationFrame(look)
    }
    look()
  })
  at = await line("Bread")
  await hand.down(at.right - 60, at.y)
  await hand.to(at.left + 60, at.y, 200)
  await hand.up()
  await page.waitForTimeout(900)
  check("the red leaves with its row", await page.frames()[1]!.evaluate(() => (globalThis as any).redLeft) === 0)

  // The next row, while the last is still on its way out.
  const [wine, cake] = [await line("Wine"), await line("Cake")]
  await hand.down(wine.right - 60, wine.y)
  await hand.to(wine.left + 60, wine.y, 160)
  await hand.up()
  await page.waitForTimeout(40)
  await hand.down(cake.right - 60, cake.y)
  await hand.to(cake.left + 60, cake.y, 160)
  await picture(page, `${dir}/1-two-rows.png`)
  await hand.up()
  await page.waitForTimeout(1300)
  check("two rows right after each other both go", await names() === "Olives,Pizza,Soda", await names())
  check("and leave nothing behind", await page.frames()[1]!.evaluate(() => document.querySelectorAll(".swipe-delete").length) === 0)

  at = await line("Soda", "Other")
  await hand.down(at.right - 60, at.y)
  await hand.to(at.left + 60, at.y, 200)
  await hand.up()
  await page.waitForTimeout(800)
  check("a red button that is no trash can is not for swiping", (await names()).includes("Soda"), await names())
  at = await line("Soda", "Mirrored")
  await hand.down(at.left + 60, at.y)
  await hand.to(at.right - 60, at.y, 240)
  await picture(page, `${dir}/2-mirrored.png`)
  await hand.up()
  await page.waitForTimeout(1000)
  check("where people read from the right, the swipe goes to the right", await names() === "Olives,Pizza", await names())

  await app.getByRole("button", { name: "Open" }).tap()
  await page.waitForTimeout(700)
  at = await line("Olives", "In the sheet")
  await hand.down(at.right - 60, at.y)
  await hand.to(at.left + 60, at.y, 200)
  await hand.up()
  await page.waitForTimeout(800)
  check("in a sheet a row stays", await names() === "Olives,Pizza", await names())
  await page.keyboard.press("Escape")
  await page.waitForTimeout(500)

  // The card in the share sheet is pulled without pulling the sheet.
  await page.getByRole("button", { name: COPY.site.share, exact: true }).first().tap()
  await page.waitForTimeout(800)
  const sheet = page.locator(".sheet-panel")
  const card = sheet.locator(".toss")
  const [panel, box] = [(await sheet.boundingBox())!, (await card.boundingBox())!]
  await hand.down(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(340)
  await hand.to(box.x + box.width / 2, box.y + box.height / 2 + 110, 260)
  await page.waitForTimeout(60)
  const [held, moved] = [(await sheet.boundingBox())!, (await card.boundingBox())!]
  await picture(page, `${dir}/3-share.png`)
  await hand.up()
  await page.waitForTimeout(900)
  check("pulling the card leaves the sheet alone", Math.abs(held.y - panel.y) < 1 && moved.y - box.y > 25 && await sheet.isVisible(), `sheet ${(held.y - panel.y).toFixed(0)}, card ${(moved.y - box.y).toFixed(0)}`)
}

await (part === "room" ? room() : home())
log("done")
await finish(() => picture(page, `${dir}/end.png`))
