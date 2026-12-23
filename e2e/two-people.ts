// Drives the real site as two people on two phones: SITE=https://... bun e2e/two-people.ts "<request>" "<change>"
// Leaves screenshots and a video of each phone in test-output/e2e.
import { mkdir, rename, rm } from "node:fs/promises"
import { type BrowserContext, chromium, type Page } from "playwright-core"

const site = process.env.SITE
if (site === undefined) throw new Error("Set SITE to the address to test")
const request = process.argv[2] ?? "Split our dinner bill. Everyone ticks what they had and sees what they owe."
const change = process.argv[3] ?? "Add a tip: a choice of 0, 10 or 15 percent, the same for everyone, shared by what each person had."
const out = "test-output/e2e"
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

const started = performance.now()
const log = (message: string) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${message}`)
const problems: Array<string> = []
const check = (what: string, passed: boolean) => {
  log(`${passed ? "ok  " : "FAIL"} ${what}`)
  if (!passed) problems.push(what)
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
const phone = async (name: string): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "light",
    recordVideo: { dir: out, size: { width: 390, height: 780 } }
  })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() === "error") log(`${name} console: ${message.text().slice(0, 200)}`)
  })
  return { context, page }
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${out}/${name}.png` })

const maker = await phone("Maker")
const guest = await phone("Guest")
try {
  await maker.page.goto(site)
  await maker.page.getByLabel("What do you need?").waitFor()
  await shot(maker.page, "1-home")
  await maker.page.getByLabel("What do you need?").fill(request)
  await maker.page.getByRole("button", { name: "Make it" }).tap()
  await maker.page.waitForURL(/\/a\//)
  const link = maker.page.url()
  log("asked for the app")
  await maker.page.getByRole("status").first().waitFor()
  await shot(maker.page, "2-building")
  await guest.page.goto(link)
  await guest.page.getByRole("status").first().waitFor()

  await maker.page.getByLabel("Your name").waitFor({ timeout: 240_000 })
  log(`ready: ${await maker.page.getByRole("heading", { level: 1 }).innerText()}`)
  await maker.page.getByLabel("Your name").fill("Marta")
  await maker.page.getByRole("button", { name: "Join" }).tap()
  await guest.page.getByLabel("Your name").fill("Luca")
  await guest.page.getByRole("button", { name: "Join" }).tap()
  const marta = maker.page.frameLocator("iframe:not([data-waiting])")
  const luca = guest.page.frameLocator("iframe:not([data-waiting])")
  await Promise.all([marta.locator("main").waitFor(), luca.locator("main").waitFor()])
  await shot(maker.page, "3-open")

  // Whatever the app is, Marta fills in its first form and Luca must see her words.
  const fill = async (word: string, amount: string) => {
    for (const input of await marta.locator("input:visible, textarea:visible").all()) {
      const mode = await input.getAttribute("inputmode")
      await input.fill(mode === "decimal" || mode === "numeric" ? amount : word)
    }
    await marta.locator("form button[type=submit]:visible:enabled").first().tap()
  }
  if (await marta.locator("form button[type=submit]:visible").count() === 0) {
    await marta.locator("main button:visible").filter({ hasText: /add|new|suggest|write|aggiungi/i }).first().tap()
  }
  await fill("Tiramisu", "8.50")
  await luca.getByText("Tiramisu").first().waitFor({ timeout: 5000 }).then(() => check("Luca sees what Marta added", true), () => check("Luca sees what Marta added", false))
  await shot(maker.page, "4-maker-added")
  await shot(guest.page, "4-guest-sees")

  await maker.page.getByRole("button", { name: "Change" }).tap()
  await maker.page.getByLabel("What should change?").fill(change)
  await maker.page.waitForTimeout(350)
  await shot(maker.page, "5-change")
  await maker.page.getByRole("button", { name: "Change it" }).tap()
  log("asked for a change")
  await maker.page.getByRole("status", { name: "Changing" }).waitFor({ timeout: 10_000 })
  await maker.page.getByRole("status", { name: "Changing" }).waitFor({ state: "detached", timeout: 240_000 })
  await guest.page.waitForTimeout(1500)
  log("changed")
  check("Luca is still in the app", await luca.locator("main").isVisible())
  check("What Marta added is still there", await luca.getByText("Tiramisu").first().isVisible().catch(() => false))
  await shot(maker.page, "6-maker-changed")
  await shot(guest.page, "6-guest-changed")

  await maker.page.getByRole("button", { name: "Share" }).tap()
  await maker.page.waitForTimeout(350)
  await shot(maker.page, "7-share")
  check("A guest can't change the app", await guest.page.getByRole("button", { name: "Change" }).count() === 0)

  if (process.env.KEEP !== "1") {
    await maker.page.getByRole("button", { name: "Close" }).tap()
    await maker.page.getByRole("button", { name: "Change" }).tap()
    await maker.page.getByRole("button", { name: "Delete" }).tap()
    await maker.page.getByRole("button", { name: "Delete for everyone" }).tap()
    await guest.page.getByText("This one went poof.").waitFor({ timeout: 8000 }).then(() => check("Deleting closes it for Luca too", true), () => check("Deleting closes it for Luca too", false))
    await shot(guest.page, "8-gone")
  } else log(`kept: ${link}`)
} catch (error) {
  problems.push(String(error).slice(0, 600))
  await shot(maker.page, "failed-maker").catch(() => undefined)
  await shot(guest.page, "failed-guest").catch(() => undefined)
}
const videos = [["maker", maker], ["guest", guest]] as const
for (const [name, { context, page }] of videos) {
  const path = await page.video()?.path()
  await context.close()
  if (path !== undefined) await rename(path, `${out}/${name}.webm`)
}
await browser.close()
console.log(problems.length === 0 ? "PASSED" : `FAILED\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
process.exit(problems.length === 0 ? 0 : 1)
