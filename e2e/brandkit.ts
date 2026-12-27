// The brand kit, used the way people use it: SITE=... bun e2e/brandkit.ts
// It needs no backend. The pictures it leaves in test-output/brandkit are of the whole page, on each side and at each width.
import { mkdir } from "node:fs/promises"
import type { Page } from "playwright-core"
import { COLOURS, KIT_IMAGES, KIT_ZIP, kitFile, kitName, type Scheme } from "../shared/brandkit.ts"
import { COPY } from "../shared/copy.ts"
import { browser, check, finish, problems, site } from "./lib.ts"

const out = "test-output/brandkit"
await mkdir(out, { recursive: true })
const SAY = COPY.brandkit
const SCHEMES = ["light", "dark"] as const

const open = async (width: number, height: number, scheme: Scheme) => {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, acceptDownloads: true, hasTouch: width < 960, isMobile: width < 600 })
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: site })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`${width}: ${error.message.slice(0, 300)}`))
  await page.goto(`${site}/brandkit`)
  await page.getByRole("heading", { level: 1, name: SAY.title }).waitFor()
  return { context, page }
}
const isDark = (page: Page) => page.evaluate("document.documentElement.classList.contains('dark')") as Promise<boolean>
/** What is on the clipboard: words, or a picture's size. */
const clipboard = (page: Page) => page.evaluate(`(async () => {
  const [item] = await navigator.clipboard.read()
  if (!item.types.includes("image/png")) return navigator.clipboard.readText()
  const { width, height } = await createImageBitmap(await item.getType("image/png"))
  return width + "x" + height
})()`) as Promise<string>

const files = async () => {
  const wrong = await Promise.all(KIT_IMAGES.flatMap((one) => SCHEMES.map(async (scheme) => {
    const bytes = new DataView(await (await fetch(site + kitFile(one.id, scheme))).arrayBuffer())
    const right = bytes.byteLength > 100 && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(16) === one.width && bytes.getUint32(20) === one.height
    const drawn = one.vector !== true || (await (await fetch(site + kitFile(one.id, scheme, "svg"))).text()).startsWith("<svg")
    return right && drawn ? "" : kitName(one.id, scheme, "png")
  })))
  check("every file is there, in the size the page says", wrong.every((one) => one === ""), wrong.filter((one) => one !== "").join())
  const zip = new Uint8Array(await (await fetch(site + KIT_ZIP)).arrayBuffer())
  check("so is the zip", zip[0] === 0x50 && zip[1] === 0x4b && zip.length > 100_000)
}

const copying = async () => {
  const { context, page } = await open(1280, 860, "light")
  for (const scheme of SCHEMES) {
    await page.getByRole("button", { name: scheme === "dark" ? SAY.dark : SAY.light, exact: true }).click()
    check(`${scheme}: the page is on that side`, await isDark(page) === (scheme === "dark"))
    const shown = await page.locator(".kit-picture > img").evaluateAll((all) => all.map((one) => one.getAttribute("src") ?? ""))
    check(`${scheme}: and so is every picture`, shown.length === KIT_IMAGES.length && shown.every((one) => one.includes(`-${scheme}.`)))
    const wrong: Array<string> = []
    for (const one of KIT_IMAGES) {
      const item = page.locator(`.kit-item[data-id="${one.id}"]`)
      const [png, svg] = [item.locator(".kit-copy").first(), item.locator(".kit-copy").nth(1)]
      await png.click()
      await item.getByText(COPY.site.copied).waitFor({ timeout: 5000 }).catch(() => undefined)
      if (await clipboard(page) !== `${one.width}x${one.height}`) wrong.push(one.id)
      if (one.vector !== true) continue
      await svg.click()
      await item.locator(".kit-type").nth(1).getByText(COPY.site.copied).waitFor({ timeout: 5000 }).catch(() => undefined)
      if (!(await clipboard(page)).startsWith("<svg")) wrong.push(`${one.id} svg`)
    }
    check(`${scheme}: Copy puts each picture on the clipboard, whole`, wrong.length === 0, wrong.join())
    const { hex } = COLOURS[scheme][1]!
    await page.getByRole("button", { name: hex }).click()
    await page.locator(".kit-colours").getByText(COPY.site.copied).waitFor()
    check(`${scheme}: a colour copies its code`, await clipboard(page) === hex)
  }
  for (const { name, text } of SAY.texts) {
    const button = page.locator(".kit-texts > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) }).getByRole("button")
    await button.click()
    await button.getByText(COPY.site.copied).waitFor()
    check(`words: ${name}`, await clipboard(page) === text)
  }
  const [saved] = await Promise.all([page.waitForEvent("download"), page.locator('.kit-item[data-id="x-header"] a').click()])
  check("Download saves the file under its name", saved.suggestedFilename() === kitName("x-header", "dark", "png"), saved.suggestedFilename())
  const [all] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: SAY.all }).click()])
  check("Download all saves the zip", all.suggestedFilename() === "pecu-brandkit.zip", all.suggestedFilename())
  // A slow one, and the other side picked before it is there.
  await page.context().route("**/brandkit/pecu-story-dark.png", async (route) => { await Bun.sleep(700); await route.continue() })
  await page.locator('.kit-item[data-id="story"] .kit-copy').click()
  await page.getByRole("button", { name: SAY.light, exact: true }).click()
  await page.waitForTimeout(1200)
  check("a copy from the other side doesn't say Copied on this one", await page.locator('.kit-item[data-id="story"]').getByText(COPY.site.copied).count() === 0)
  check("the browser's bar has the picked side's colour", await page.locator('meta[name="theme-color"]').evaluateAll((all) => all.map((one) => one.getAttribute("content")).join()) === "#FCFCFC,#FCFCFC")
  await page.getByRole("button", { name: SAY.dark, exact: true }).click()
  await page.context().route("**/brandkit/pecu-square-dark.png", (route) => route.abort())
  await page.locator('.kit-item[data-id="square"] .kit-copy').click()
  check("a copy that fails says so", await page.locator('.kit-item[data-id="square"]').getByText(SAY.failed).waitFor({ timeout: 4000 }).then(() => true, () => false))
  await page.emulateMedia({ colorScheme: "dark" })
  await page.waitForTimeout(200)
  await page.emulateMedia({ colorScheme: "light" })
  await page.waitForTimeout(200)
  check("when the device changes sides, so does the page", !await isDark(page))
  await page.getByRole("button", { name: SAY.dark, exact: true }).click()
  await page.getByRole("link", { name: COPY.landing.home }).click()
  await page.getByRole("heading", { level: 1, name: COPY.landing.title }).waitFor()
  check("the rest of the site gets the device's side back", !await isDark(page) && await page.locator('meta[name="theme-color"]').evaluateAll((all) => all.map((one) => one.getAttribute("content")).join()) === "#fcfcfc,#000000")
  await page.getByRole("link", { name: SAY.title }).click()
  check("the landing page leads here", await page.getByRole("heading", { level: 1, name: SAY.title }).waitFor({ timeout: 4000 }).then(() => true, () => false))
  await context.close()
}

const looking = async (width: number, height: number, scheme: Scheme) => {
  const { context, page } = await open(width, height, scheme)
  check(`${width}, ${scheme}: opens on the device's side`, await isDark(page) === (scheme === "dark"))
  await page.locator(".kit-picture > img").evaluateAll((all) => Promise.all(all.map((one) => { const picture = one as unknown as { loading: string; decode: () => Promise<void> }; picture.loading = "eager"; return picture.decode().catch(() => undefined) })))
  const over = await page.evaluate(`[...document.querySelectorAll(".kit *")].filter((one) => !one.closest(".sr-only") && one.getBoundingClientRect().right > innerWidth + 0.5).map((one) => one.className || one.tagName).slice(0, 4).join() + (document.documentElement.scrollWidth > innerWidth ? " scrolls" : "")`) as string
  check(`${width}, ${scheme}: nothing goes past the edge`, over === "", over)
  check(`${width}, ${scheme}: no word is cut off`, await page.locator(".kit-top button, .kit-copy").evaluateAll((all) => all.every((one) => one.scrollWidth <= one.clientWidth)))
  await page.screenshot({ path: `${out}/${width}-${scheme}.png`, fullPage: true })
  await context.close()
}

const failed = (name: string) => (error: Error) => check(name, false, error.message.slice(0, 300))
await files().catch(failed("files"))
await copying().catch(failed("copying"))
for (const pair of [[[320, 640, "light"], [390, 780, "dark"]], [[744, 900, "light"], [1280, 860, "dark"]], [[1280, 860, "light"], [390, 780, "light"]]] as const) {
  await Promise.all(pair.map(([width, height, scheme]) => looking(width, height, scheme).catch(failed(`looking at ${width}`))))
}
await finish()
