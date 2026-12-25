// Held to delete, and brought back: SITE=... VITE_CONVEX_URL=... bun e2e/bin.ts [case ...]      leaves test-output/bin/*.png
// On the local backend, as it uses the deployment's own helpers.
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import type { Page } from "playwright-core"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { finger, holdDelete, middleOf, orderOf } from "./hands.ts"
import { appOf, check, finish, joinWithPasskey, phone, picture, problems, run, sees, site } from "./lib.ts"

const out = "test-output/bin"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const CARDS = [["Dinner", "pizza"], ["Padel", "tennis"], ["Lisbon", "airplane"], ["Quiz", "graduation cap"]] as const

/** Someone's own page with four apps on it, the last one first. */
const maker = async (name: string, dark = false) => {
  const { page } = await phone(name)
  if (dark) await page.emulateMedia({ colorScheme: "dark" })
  await page.goto(`${site}/dashboard`)
  const key = await page.evaluate(() => localStorage.getItem("pecu.key")!)
  const slugs: Record<string, string> = {}
  for (const [title, art] of CARDS) slugs[title] = (await run("testing:plant", { title, art, ...compiled, key })).slug
  await page.getByText("Quiz").first().waitFor()
  await page.waitForTimeout(700)
  return { page, key, slugs }
}
const popup = (page: Page) => page.locator(".card-settings")
const row = (page: Page) => popup(page).getByRole("button", { name: COPY.site.delete, exact: true })
const alert = (page: Page) => page.locator(".notice")
const open = async (page: Page, title: string) => {
  await page.locator(".cards > li", { hasText: title }).evaluate((one) => one.scrollIntoView({ block: "center" }))
  await page.waitForTimeout(150)
  const at = await middleOf(page, title)
  const hand = await finger(page)
  await hand.down(at.x, at.y)
  await page.waitForTimeout(700)
  await hand.up()
  await page.waitForTimeout(350)
}
const papers = (page: Page) => page.evaluate(() => document.querySelectorAll(".held-paper").length + document.querySelectorAll("[data-folding]").length)
const order = async (page: Page) => (await orderOf(page)).join()
const middleOfRow = async (page: Page) => { const box = (await row(page).boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 } }

const cases: Record<string, () => Promise<void>> = {
  /** With a finger: let go too early, then to the end, then brought back from the message and from the sheet. */
  finger: async () => {
    const { page, slugs } = await maker("finger", true)
    await open(page, "Padel")
    await picture(page, `${out}/1-menu.png`)
    const hand = await finger(page)
    let at = await middleOfRow(page)
    await hand.down(at.x, at.y)
    for (const n of [1, 2, 3]) { await page.waitForTimeout(230); await picture(page, `${out}/2-held-${n}.png`) }
    check("the card is paper while it is held", await papers(page) === 2)
    await hand.up()
    await page.waitForTimeout(600)
    check("let go, and it lies there again", await papers(page) === 0 && await order(page) === "Quiz,Lisbon,Padel,Dinner" && await popup(page).isVisible())
    await picture(page, `${out}/3-let-go.png`)

    at = await middleOfRow(page)
    await hand.down(at.x, at.y)
    await page.waitForTimeout(1250)
    for (const n of [1, 2, 3, 4]) { await picture(page, `${out}/4-toss-${n}.png`); await page.waitForTimeout(60) }
    await hand.up()
    await page.waitForTimeout(1200)
    check("held to the end it is gone, and so are its settings", await order(page) === "Quiz,Lisbon,Dinner" && await popup(page).count() === 0 && await papers(page) === 0, await order(page))
    await sees("and it says for how long it can come back", page, COPY.site.deleted48("Padel"))
    await picture(page, `${out}/5-deleted.png`)
    const { page: guest } = await phone("guest")
    await guest.goto(`${site}/a/${slugs.Padel}`)
    await sees("nobody can open it now", guest, COPY.site.gone)
    await alert(page).getByRole("button", { name: COPY.site.putBack }).tap()
    await page.waitForTimeout(900)
    check("one tap brings it back to its place", await order(page) === "Quiz,Lisbon,Padel,Dinner", await order(page))
    await guest.getByLabel(COPY.site.yourName).waitFor({ timeout: 5000 }).then(() => check("and its link works again", true), () => check("and its link works again", false))
    check("nothing is left to bring back", await page.getByRole("button", { name: COPY.site.bin, exact: true }).count() === 0)

    for (const title of ["Quiz", "Dinner"]) { await open(page, title); await holdDelete(page, popup(page)); await page.waitForTimeout(500) }
    await page.getByRole("button", { name: COPY.site.bin, exact: true }).tap()
    await page.waitForTimeout(600)
    await picture(page, `${out}/6-sheet.png`)
    check("with the time that is left", await page.getByText(COPY.site.binLeft(48)).count() === 2)
    check("the sheet has both, the last one first", (await page.getByRole("button", { name: /^Bring back ./ }).evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")))).join() === "Bring back Dinner,Bring back Quiz")
    await page.reload()
    await page.getByRole("button", { name: COPY.site.bin, exact: true }).tap()
    await page.getByRole("button", { name: COPY.site.putBackOf("Dinner") }).tap()
    await page.waitForTimeout(800)
    check("one comes back, and the sheet stays for the other", await page.getByRole("button", { name: COPY.site.putBackOf("Quiz") }).isVisible() && (await order(page)).includes("Dinner"))
    await page.getByRole("button", { name: COPY.site.putBackOf("Quiz") }).tap()
    await page.waitForTimeout(1000)
    check("with the last one the sheet goes", await order(page) === "Quiz,Lisbon,Padel,Dinner" && await page.getByText(COPY.site.binTitle).count() === 0, await order(page))
  },
  /** Without a finger: a keyboard, a screen reader, a mouse, and someone who wants nothing to move. */
  others: async () => {
    const { page } = await maker("others")
    const at = async (title: string) => { await page.locator(".cards > li", { hasText: title }).locator("a").focus(); await page.keyboard.press("ContextMenu"); await page.waitForTimeout(400) }
    if (await popup(page).count() === 0) { await page.locator(".cards > li", { hasText: "Quiz" }).click({ button: "right" }); await page.waitForTimeout(400) }
    await row(page).focus()
    await page.keyboard.press("Enter")
    await page.waitForTimeout(500)
    check("a short press on a key does nothing", await order(page) === "Quiz,Lisbon,Padel,Dinner" && await popup(page).isVisible() && await papers(page) === 0)
    await page.keyboard.down("Enter")
    await page.waitForTimeout(1150)
    await page.keyboard.press("Escape")
    await page.waitForTimeout(100)
    await page.keyboard.up("Enter")
    await page.waitForTimeout(1200)
    check("a key held to the end deletes it, also when Escape comes after", await order(page) === "Lisbon,Padel,Dinner", await order(page))
    void at

    await page.locator(".cards > li", { hasText: "Lisbon" }).click({ button: "right" })
    await page.waitForTimeout(400)
    await popup(page).locator(".hold").evaluate((one) => (one as HTMLElement).click())
    await page.waitForTimeout(400)
    check("a screen reader is asked once more", await popup(page).getByRole("button", { name: COPY.site.deleteAgain }).isVisible() && await popup(page).getByRole("status").innerText() === COPY.site.deleteAgain && await order(page) === "Lisbon,Padel,Dinner")
    await popup(page).locator(".hold").evaluate((one) => (one as HTMLElement).click())
    await page.waitForTimeout(1500)
    check("and then it is deleted", await order(page) === "Padel,Dinner", await order(page))

    await page.locator(".cards > li", { hasText: "Padel" }).click({ button: "right" })
    await page.waitForTimeout(400)
    const spot = await middleOfRow(page)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.waitForTimeout(500)
    await page.mouse.move(spot.x, spot.y - 200)
    await page.waitForTimeout(900)
    check("a mouse that leaves the button lets go", await order(page) === "Padel,Dinner" && await papers(page) === 0)
    await page.mouse.up()
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.waitForTimeout(200)
    if (await popup(page).count() === 0) { await page.locator(".cards > li", { hasText: "Padel" }).click({ button: "right" }); await page.waitForTimeout(400) }
    const again = await middleOfRow(page)
    await page.mouse.move(again.x, again.y)
    await page.mouse.down()
    await page.waitForTimeout(600)
    check("with less motion no paper folds", await papers(page) === 0)
    await page.waitForTimeout(800)
    await page.mouse.up()
    await page.waitForTimeout(700)
    check("and it is deleted all the same", await order(page) === "Dinner", await order(page))
  },
  /** One right after the other, two fingers, and another tab. */
  quick: async () => {
    const { page, key, slugs } = await maker("quick")
    const rights = async (title: string) => { await page.locator(".cards > li", { hasText: title }).click({ button: "right" }); await page.waitForTimeout(300) }
    const hold = async (ms: number) => { const at = await middleOfRow(page); await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up() }
    await rights("Quiz")
    await hold(1200)
    // The settings close, and open for the next one while they do. A right click would wait for them, so this presses at once.
    await page.waitForFunction(() => document.querySelector(".cards")?.hasAttribute("data-open") === false)
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > li")].find((one) => one.innerText.includes("Lisbon"))!.querySelector<HTMLElement>("[data-settings]")!.click())
    await page.waitForTimeout(400)
    check("the next one starts empty", await page.locator(".hold").getAttribute("data-done") === null && await page.locator(".hold-over").evaluate((one) => one.style.clipPath.includes("100%") || one.style.clipPath === ""))
    await hold(1200)
    await page.waitForTimeout(1500)
    check("two in a row are gone", await order(page) === "Padel,Dinner" && await papers(page) === 0, await order(page))
    await client.mutation(api.apps.putBack, { slug: slugs.Lisbon!, key })
    await page.waitForTimeout(700)
    check("brought back in another tab, its card can be seen here", await page.locator(".cards > li", { hasText: "Lisbon" }).evaluate((one) => getComputedStyle(one).opacity) === "1" && await papers(page) === 0)

    await rights("Padel")
    const at = await middleOfRow(page)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 0 }] })
    await page.waitForTimeout(400)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 0 }, { x: 200, y: 60, id: 1 }] })
    await page.waitForTimeout(1300)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await page.waitForTimeout(500)
    check("a second finger lets go", (await order(page)).includes("Padel") && await papers(page) === 0, await order(page))
    if (await popup(page).count() === 0) await rights("Padel")
    // Another tab deletes it while the paper is in the air.
    const spot = await middleOfRow(page)
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.waitForTimeout(1150)
    await client.mutation(api.apps.remove, { slug: slugs.Padel!, key })
    await page.waitForTimeout(400)
    await page.mouse.up()
    await page.waitForTimeout(2200)
    await rights("Dinner")
    await page.keyboard.press("Escape")
    await page.waitForTimeout(500)
    check("deleted elsewhere in that moment, nothing gets stuck", await popup(page).count() === 0 && await papers(page) === 0 && !(await order(page)).includes("Padel"), await order(page))
  },
  /** A throw that is held up for longer than the settings wait, and the settings of another app in the meantime. */
  paused: async () => {
    const { page } = await maker("paused")
    await page.evaluate(() => {
      const before = Element.prototype.animate
      Element.prototype.animate = function(...args) { const one = before.apply(this, args as never); if ((this as Element).className === "held-paper") { one.pause(); (globalThis as any).toss = one } return one }
    })
    await page.locator(".cards > li", { hasText: "Quiz" }).click({ button: "right" })
    await page.waitForTimeout(300)
    const at = await middleOfRow(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.waitForTimeout(1300)
    await page.mouse.up()
    await page.waitForFunction(() => document.querySelector(".cards")?.hasAttribute("data-open") === false, undefined, { timeout: 5000 })
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".cards > li")].find((one) => one.innerText.includes("Lisbon"))!.querySelector<HTMLElement>("[data-settings]")!.click())
    await page.evaluate(() => (globalThis as any).toss.finish())
    await page.waitForTimeout(1500)
    check("a throw that was held up deletes nothing, least of all another app", await order(page) === "Quiz,Lisbon,Padel,Dinner" && await papers(page) === 0, await order(page))
  },
  /** Deleted without an account and brought back with one: that is no way to more than three. */
  account: async () => {
    const { page, key, slugs } = await maker("account")
    await run("apps:giveFree", {})
    await client.mutation(api.apps.remove, { slug: slugs.Dinner!, key })
    await page.waitForTimeout(400)
    await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
    await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
    await page.getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
    await page.waitForTimeout(800)
    const owner = await run("testing:owner", { slug: slugs.Dinner! })
    check("signing in takes what was deleted along", owner !== null)
    await run("testing:fill", { slug: slugs.Quiz!, count: 1 })
    // Other cases that run now may give this account's apps their places too.
    const full = await run("billing:keptCount", { user: owner._id })
    await page.goto(`${site}/dashboard`)
    await page.getByRole("button", { name: COPY.site.bin, exact: true }).tap()
    await page.getByRole("button", { name: COPY.site.putBackOf("Dinner") }).tap()
    await page.waitForTimeout(1200)
    check("with the places taken it comes back for a week", full >= 3 && await run("billing:keptCount", { user: owner._id }) === full && await page.locator(".cards > li", { hasText: "Dinner" }).innerText().then((text) => text.includes("7 days left")), await page.locator(".cards > li", { hasText: "Dinner" }).innerText())
  },
  /** From inside the app, where there is no card. */
  room: async () => {
    const { page, slugs } = await maker("room")
    await page.goto(`${site}/a/${slugs.Quiz}`)
    await joinWithPasskey(page, "Marta")
    await appOf(page).locator("main").waitFor({ timeout: 12_000 })
    await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
    await page.waitForTimeout(600)
    await picture(page, `${out}/7-room.png`)
    await holdDelete(page)
    await sees("deleted from inside, the page says so", page, COPY.site.gone)
    await page.goto(`${site}/dashboard`)
    await page.getByRole("button", { name: COPY.site.bin, exact: true }).tap()
    await page.getByRole("button", { name: COPY.site.putBackOf("Quiz") }).tap()
    await page.waitForTimeout(900)
    await page.goto(`${site}/a/${slugs.Quiz}`)
    await appOf(page).locator("main").waitFor({ timeout: 12_000 }).then(() => check("brought back, they are still in it", true), () => check("brought back, they are still in it", false))
  },
  /** What the server allows. */
  server: async () => {
    const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")
    const [key, other] = [newKey(), newKey()]
    const plant = async (title: string) => (await run("testing:plant", { title, art: "receipt", ...compiled, key })).slug as string
    const refused = (work: Promise<unknown>) => work.then(() => null, (error) => String(error.data ?? error))
    const kept = async () => (await client.query(api.apps.mine, { key })).map((app) => `${app.title}${app.kept ? " stays" : ""}`).join()
    const [one, two, three] = [await plant("One"), await plant("Two"), await plant("Three")]
    await run("apps:giveFree", {})
    check("three stay", await kept() === "Three stays,Two stays,One stays", await kept())
    await client.mutation(api.apps.remove, { slug: one, key })
    check("a deleted one is on nobody's list", await kept() === "Three stays,Two stays" && (await client.query(api.apps.deleted, { key: other })).length === 0)
    const [gone] = await client.query(api.apps.deleted, { key })
    const hours = ((gone?.until ?? 0) - Date.now()) / 3_600_000
    check("its maker sees it for 48 hours", gone?.slug === one && hours > 47.9 && hours <= 48.01, `${hours.toFixed(2)} hours`)
    check("nobody else can bring it back", await refused(client.mutation(api.apps.putBack, { slug: one, key: other })) !== null && await refused(client.mutation(api.apps.remove, { slug: one, key })) !== null)
    await run("apps:expire", { appId: (await run("testing:idOf", { slug: one })) })
    check("nothing takes it away before that", (await client.query(api.apps.deleted, { key })).length === 1)
    await client.mutation(api.apps.putBack, { slug: one, key })
    await client.mutation(api.apps.putBack, { slug: one, key })
    check("it gets its place back", await kept() === "Three stays,Two stays,One stays", await kept())
    await client.mutation(api.apps.remove, { slug: one, key })
    await plant("Four")
    await run("apps:giveFree", {})
    check("another one takes the free place", await kept() === "Four stays,Three stays,Two stays", await kept())
    await client.mutation(api.apps.putBack, { slug: one, key })
    check("so it comes back for a week, and nothing costs anything", await kept() === "Four stays,Three stays,Two stays,One", await kept())
    await client.mutation(api.apps.remove, { slug: two, key })
    await run("testing:twoDaysOn", { slug: two })
    await Bun.sleep(1200)
    check("after 48 hours everything in it is gone", await run("testing:leftovers", { slugs: [two] }) === 0 && (await client.query(api.apps.deleted, { key })).length === 0)
    check("and it says so", await refused(client.mutation(api.apps.putBack, { slug: two, key })) === COPY.site.tooLate, String(await refused(client.mutation(api.apps.putBack, { slug: two, key }))))
    // One that is still being made.
    const slug = await client.mutation(api.apps.make, { request: "A list for our picnic", key: other })
    await client.mutation(api.apps.remove, { slug, key: other })
    await client.mutation(api.apps.putBack, { slug, key: other })
    check("one that was being made goes on being made", ["building", "failed"].includes((await client.query(api.apps.mine, { key: other }))[0]?.status ?? ""), (await client.query(api.apps.mine, { key: other }))[0]?.status)
    void three
  }
}
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cases)
await Promise.all(names.map((name) => cases[name]!().catch((error) => { problems.push(`${name}: ${String(error).slice(0, 300)}`) })))
await finish()
