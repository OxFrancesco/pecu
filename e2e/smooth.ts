// Times every frame of the card's animations: SITE=... bun e2e/smooth.ts [slowdown]
// With PHONE_CDP=http://127.0.0.1:9333 it drives Chrome on a real phone through a forwarded port, at the phone's own speed.
import { chromium, type Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"

const site = process.env.SITE!
const slower = Number(process.argv[2] ?? 4)
const real = process.env.PHONE_CDP
const browser = real === undefined ? await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" }) : await chromium.connectOverCDP(real)
const context = real === undefined ? await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }) : browser.contexts()[0]!
const page: Page = real === undefined ? await context.newPage() : context.pages().find((one) => one.url().startsWith(site)) ?? await context.newPage()
if (real === undefined) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slower })

/** Starts timing frames, does something, and says how it went after `ms`. */
const during = async (name: string, ms: number, act: () => Promise<unknown>) => {
  await page.evaluate(() => {
    const times: Array<number> = []
    Object.assign(globalThis, { times, timing: true })
    const tick = (at: number) => {
      times.push(at)
      if ((globalThis as any).timing) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await act()
  await page.waitForTimeout(ms)
  const gaps = await page.evaluate(() => {
    ;(globalThis as any).timing = false
    const times = (globalThis as any).times as Array<number>
    return times.slice(1).map((at, n) => at - times[n]!)
  })
  const sorted = [...gaps].sort((a, b) => a - b)
  const usual = sorted[Math.floor(sorted.length / 2)] ?? 0
  const late = gaps.filter((gap) => gap > Math.max(usual, 16) * 1.8).length
  console.log(`${name.padEnd(22)} ${String(gaps.length).padStart(4)} frames, usually ${usual.toFixed(1)} ms, ${late} late, longest ${(sorted.at(-1) ?? 0).toFixed(0)} ms`)
}
await page.goto(site)
await page.getByLabel(COPY.site.ask).waitFor()
await page.waitForTimeout(1500)
await page.getByLabel(COPY.site.ask).pressSequentially("Who brings what to our picnic on Sunday, with a list everyone can tick", { delay: 25 })
await during("words fly to the card", 1500, () => page.getByRole("button", { name: COPY.site.make }).click())
await during("waiting with the card", 2500, async () => undefined)
await page.getByLabel(COPY.site.yourName).waitFor({ timeout: 120_000 })
await during("it gets ready", 900, async () => undefined)
await during("card to QR code", 900, () => page.getByRole("button", { name: COPY.site.showCode }).click())
await during("QR code to card", 900, () => page.getByRole("button", { name: COPY.site.showCard }).click())
const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
console.log(`made ${page.url()}`)
if (real === undefined) await browser.close()
else {
  // Leaves the phone as it was: the test's app goes away again.
  const { ConvexHttpClient } = await import("convex/browser")
  const { api } = await import("../convex/_generated/api")
  await new ConvexHttpClient(process.env.VITE_CONVEX_URL!).mutation(api.apps.remove, { slug: page.url().split("/").at(-1)!, key: key! })
  await page.goto(site)
}
process.exit(0)
