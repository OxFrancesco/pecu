// The way from the prompt to the card: SITE=... bun e2e/flight.ts. Every app it makes only has to be asked for, not built.
import { mkdir } from "node:fs/promises"
import type { Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"
import { browser, check, finish, log, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/flight"
await mkdir(out, { recursive: true })
const ASK = "Who brings what to our picnic on Sunday, with a list everyone can tick"
const field = (page: Page) => page.getByLabel(COPY.site.ask, { exact: true })
const flown = (page: Page) => page.evaluate(() => document.documentElement.dataset.flew ?? null)
const left = (page: Page) => page.evaluate(() => document.querySelectorAll(".flight").length + document.querySelectorAll("[data-waiting]").length + (document.documentElement.dataset.flight === undefined ? 0 : 1))
const write = async (page: Page, at = "dashboard") => {
  await page.goto(`${site}/${at}`)
  await field(page).waitFor()
  await field(page).pressSequentially(ASK, { delay: 10 })
  await page.waitForTimeout(900)
}
const make = (page: Page) => page.getByRole("button", { name: COPY.site.make }).tap()
const arrived = (page: Page) => page.waitForURL(/\/a\/[a-z0-9]{10}$/, { timeout: 12_000 }).then(() => page.locator(".pass").waitFor())
/** Another person each time, as nobody makes this many apps in an hour. */
const someone = async (name: string) => (await phone(name, { passkeys: false })).page

const cases: Record<string, () => Promise<void>> = {
  /** Android makes the page shorter while its keyboard is open. The card must not come out smaller for it, or jump. */
  keyboard: async () => {
    const page = await someone("keyboard")
    const cdp = await page.context().newCDPSession(page)
    const high = (height: number) => cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height, deviceScaleFactor: 2, mobile: true })
    await page.goto(`${site}/dashboard`)
    await field(page).waitFor()
    await high(430)
    await field(page).pressSequentially(ASK, { delay: 10 })
    await page.waitForTimeout(900)
    await page.evaluate(() => {
      const seen: Array<string> = (globalThis as any).seen = []
      const look = () => {
        const pass = document.querySelector(".pass")
        if (pass !== null) { const { x, y, width, height } = pass.getBoundingClientRect(); const now = [x, y, width, height].map(Math.round).join(); if (seen.at(-1) !== now) seen.push(now) }
        requestAnimationFrame(look)
      }
      look()
    })
    await make(page)
    for (const height of [520, 640, 740, 780]) { await page.waitForTimeout(50); await high(height) }
    await arrived(page)
    await page.waitForTimeout(1800)
    const seen = await page.evaluate(() => (globalThis as any).seen as Array<string>)
    check("with a keyboard the card has one place and one size", seen.length === 1 && Number(seen[0]!.split(",")[2]) > 250, seen.join(" / "))
    check("and the dots flew there", await flown(page) !== null, String(await flown(page)))
    check("nothing is left of the flight", await left(page) === 0)
  },
  /** The page is busy from the press on: the flight goes on without it. */
  busy: async () => {
    const page = await someone("busy")
    await write(page)
    await page.evaluate(() => new MutationObserver((_, watch) => {
      if (document.documentElement.dataset.flight === undefined) return
      watch.disconnect()
      const until = performance.now() + 900
      while (performance.now() < until) { /* Nothing else gets a turn. */ }
    }).observe(document.documentElement, { attributeFilter: ["data-flight"] }))
    await make(page)
    await arrived(page)
    await page.waitForTimeout(1800)
    const said = await flown(page) ?? ""
    const [frames = 0, longest = 999] = [...said.matchAll(/\d+/g)].map(Number)
    // Where the processor plays the graphics chip, what it draws goes through the page after all. On a real one (25 December 2026, an
    // Apple M1) it was 163 pictures, and never more than 19 ms for one.
    const chip = await page.evaluate(() => { const gl = document.createElement("canvas").getContext("webgl2"); const info = gl?.getExtension("WEBGL_debug_renderer_info"); return String(info === null || info === undefined ? "none" : gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) })
    if (/swiftshader|llvmpipe|none/i.test(chip)) log(`no graphics chip here, so the dots wait for the page (${said})`)
    else check("a page that is stuck for a second doesn't stop the dots", frames > 20 && longest < 60, said)
    check("and the card takes over", await left(page) === 0 && await page.locator(".pass").isVisible())
  },
  /** Someone goes away again while the dots are in the air: before the app's page is there, and after. */
  back: async () => {
    const page = await someone("back")
    for (const [when, at] of [["as soon as the app's page opens", 0], ["with the card already there", 450]] as const) {
      await write(page)
      await make(page)
      await page.waitForURL(/\/a\/[a-z0-9]{10}$/, { timeout: 12_000 })
      await page.waitForTimeout(at)
      const flying = await left(page)
      await page.goBack()
      await page.waitForTimeout(700)
      check(`back ${when}: the page is there and nothing lies on it`, flying > 0 && await left(page) === 0 && await page.locator(".home > main").evaluate((one) => getComputedStyle(one).opacity) === "1", `${flying} in the air, then ${await left(page)}`)
    }
    await write(page)
    await make(page)
    await arrived(page)
    await page.waitForTimeout(1500)
    check("and the next one flies", await flown(page) !== null && await left(page) === 0)
  },
  /** What is made ahead goes when nothing comes of it, and when the phone is turned in the middle. */
  tidy: async () => {
    const page = await someone("tidy")
    await write(page)
    check("one is made ahead while someone writes", await left(page) === 1)
    await page.evaluate(() => { history.pushState(null, "", "/plan"); dispatchEvent(new PopStateEvent("popstate")) })
    await page.waitForTimeout(600)
    check("it goes with the page", new URL(page.url()).pathname === "/plan" && await left(page) === 0)
    // Away before what the first letter asked for has begun.
    await page.goto(`${site}/dashboard`)
    await field(page).waitFor()
    await page.evaluate(() => { globalThis.requestIdleCallback = (work) => setTimeout(work, 900) as unknown as number; globalThis.cancelIdleCallback = (id) => clearTimeout(id) })
    await field(page).pressSequentially("Wh", { delay: 5 })
    await page.evaluate(() => { history.pushState(null, "", "/plan"); dispatchEvent(new PopStateEvent("popstate")) })
    await page.waitForTimeout(1500)
    check("nothing is made ahead for a page that was left", await left(page) === 0)
    await write(page)
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); delete (document as any).hidden })
    check("and when nobody looks", await left(page) === 0)
    await field(page).pressSequentially(" off", { delay: 10 })
    await page.waitForTimeout(700)
    check("the next letter brings it back", await left(page) === 1)
    await make(page)
    await page.waitForTimeout(250)
    await page.setViewportSize({ width: 780, height: 390 })
    await arrived(page)
    await page.waitForTimeout(1500)
    const { bottom, high } = await page.locator(".pass").evaluate((one) => ({ bottom: one.getBoundingClientRect().bottom, high: innerHeight }))
    check("turned in the air, the card is just there", await left(page) === 0 && await page.locator(".pass").isVisible(), `${Math.round(bottom)} of ${high}`)
  },
  refused: async () => {
    const page = await someone("refused")
    await page.goto(`${site}/dashboard`)
    await field(page).fill("ab")
    await page.waitForTimeout(500)
    await make(page)
    await page.locator("form [role=alert]").first().waitFor({ timeout: 8000 })
    await page.waitForTimeout(500)
    check("a request that is refused brings the words back", await field(page).isVisible() && await field(page).inputValue() === "ab" && await left(page) === 0)
    check("and the page with them", await page.locator(".home > main").evaluate((one) => getComputedStyle(one).opacity) === "1")
    await field(page).fill(ASK)
    await page.waitForTimeout(700)
    await make(page)
    await arrived(page)
    await page.waitForTimeout(1500)
    check("the next one flies again", await flown(page) !== null && await left(page) === 0)
  },
  /** A browser without any of it, and someone who wants nothing to move. */
  without: async () => {
    for (const [name, script, motion] of [["a browser without a second thread for it", "delete HTMLCanvasElement.prototype.transferControlToOffscreen", "no-preference"], ["a chip that can't", "OffscreenCanvas.prototype.getContext = () => null; const make = Worker; globalThis.Worker = class extends make { constructor() { super(URL.createObjectURL(new Blob(['onmessage = () => postMessage({ kind: \"off\" })']))) } }", "no-preference"], ["someone who wants less motion", "", "reduce"]] as const) {
      const page = await someone(name)
      if (script !== "") await page.addInitScript(script)
      await page.emulateMedia({ reducedMotion: motion })
      await write(page)
      await make(page)
      await arrived(page)
      await page.waitForTimeout(1200)
      check(`${name}: the card is there`, await page.locator(".pass").isVisible() && await left(page) === 0 && await flown(page) === null)
    }
  },
  landing: async () => {
    const page = await someone("landing")
    await page.emulateMedia({ colorScheme: "dark" })
    await write(page, "")
    await make(page)
    await page.waitForTimeout(500)
    await picture(page, `${out}/landing-half.png`)
    await arrived(page)
    await page.waitForTimeout(1500)
    check("from the landing page too", await flown(page) !== null && await left(page) === 0, String(await flown(page)))
  }
}
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cases)
for (const name of names) await cases[name]!().catch((error) => { problems.push(`${name}: ${String(error).slice(0, 300)}`) })
void browser
await finish()
