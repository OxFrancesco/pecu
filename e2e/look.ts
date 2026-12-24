// Walks through a new app once, for looking at: SITE=... bun e2e/look.ts "<request>" [light|dark] [phone|desktop]
// Leaves test-output/look/*.png, a strip of the flight from the prompt to the card, and a video.
import { mkdir, rename, rm } from "node:fs/promises"
import { chromium, type Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"

const site = process.env.SITE!
const request = process.argv[2] ?? "We are 5 at a cabin, we need a list of who cooks which night"
const scheme = process.argv[3] === "dark" ? "dark" as const : "light" as const
const phone = process.argv[4] !== "desktop"
const out = `test-output/look-${scheme}-${phone ? "phone" : "desktop"}`
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
const started = performance.now()
const log = (text: string) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${text}`)

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
const viewport = phone ? { width: 390, height: 780 } : { width: 1280, height: 860 }
const context = await browser.newContext({ viewport, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: scheme, recordVideo: { dir: out, size: viewport } })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send("WebAuthn.enable")
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
page.on("pageerror", (error) => log(`page error: ${error.message.slice(0, 300)}`))
page.on("console", (message) => { if (message.type() === "error") log(`console: ${message.text().slice(0, 240)}`) })
const shot = (name: string, target: Page = page) => target.screenshot({ path: `${out}/${name}.png` })
try {
  await page.goto(`${site}/dashboard`)
  await page.getByLabel(COPY.site.ask).waitFor()
  await page.waitForTimeout(900)
  await shot("01-home")
  await page.getByLabel(COPY.site.ask).fill(request)
  await page.waitForTimeout(250)
  await shot("02-typed")
  // The browser itself hands over every frame it paints, with its time.
  const frames: Array<{ at: number; data: string }> = []
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp ?? 0, data })
    void cdp.send("Page.screencastFrameAck", { sessionId })
  })
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 })
  await page.getByRole("button", { name: COPY.site.make }).click()
  await page.waitForTimeout(1900)
  await cdp.send("Page.stopScreencast")
  log(`${frames.length} frames of the flight`)
  const first = frames[0]?.at ?? 0
  const picked = Array.from({ length: 16 }, (_, at) => frames.reduce((best, frame) => Math.abs(frame.at - first - at * 0.11) < Math.abs(best.at - first - at * 0.11) ? frame : best, frames[0]!))
  for (const [at, frame] of picked.entries()) await Bun.write(`${out}/flight-${String(at).padStart(2, "0")}.jpg`, Buffer.from(frame.data, "base64"))
  await page.waitForURL(/\/a\//)
  log(`at ${page.url()}`)
  await page.waitForTimeout(700)
  for (let at = 0; at < 6; at++) {
    await shot(`walk-${at}`)
    await page.waitForTimeout(260)
  }
  await shot("03-writing")
  await page.getByText(COPY.site.steps.testing).waitFor({ timeout: 120_000 }).then(async () => {
    log("testing")
    await page.waitForTimeout(1200)
    await shot("04-testing")
  }, () => log("never saw testing"))
  await page.getByLabel(COPY.site.yourName).waitFor({ timeout: 120_000 })
  log("ready")
  await shot("05-ready-duck")
  await page.waitForTimeout(350)
  await shot("05-ready-shine")
  await page.waitForTimeout(1200)
  await shot("06-ready")
  await page.getByRole("button", { name: COPY.site.showCode }).click()
  await page.waitForTimeout(350)
  await shot("07-code-half")
  await page.waitForTimeout(900)
  await shot("08-code")
  await page.getByRole("button", { name: COPY.site.showCard }).click()
  await page.waitForTimeout(1000)
  await page.getByLabel(COPY.site.yourName).fill("Marta")
  await page.getByRole("button", { name: COPY.signIn.join }).click()
  for (let at = 0; at < 40; at++) {
    if (await page.locator(".wipe").count() > 0) {
      await page.waitForTimeout(140)
      await shot("09-opening")
      break
    }
    await page.waitForTimeout(60)
  }
  await page.frameLocator("iframe:not([data-waiting])").locator("main").waitFor({ timeout: 15_000 })
  log("in the app")
  await page.waitForTimeout(1600)
  await shot("10-app")
  await page.getByRole("button", { name: COPY.site.share, exact: true }).click()
  await page.waitForTimeout(1300)
  await shot("11-share")
  await page.getByRole("button", { name: "Close" }).click()
  await page.waitForTimeout(400)
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).click()
  await page.waitForTimeout(700)
  await shot("12-change")
  await page.getByRole("button", { name: COPY.site.keep, exact: true }).click()
  await page.waitForTimeout(700)
  await shot("13-plan")
  await page.getByRole("button", { name: "Close" }).last().click()
  await page.waitForTimeout(400)
  await page.goto(`${site}/dashboard`)
  await page.waitForTimeout(1500)
  await shot("14-home-with-apps")
} catch (error) {
  log(`stopped: ${String(error).slice(0, 500)}`)
  await shot("stopped").catch(() => undefined)
}
const video = await page.video()?.path()
await context.close()
if (video !== undefined) await rename(video, `${out}/video.webm`)
await browser.close()
const run = (args: Array<string>) => Bun.spawn(["ffmpeg", "-v", "error", "-y", ...args]).exited
await run(["-i", `${out}/flight-%02d.jpg`, "-vf", `scale=${phone ? 240 : 420}:-1,tile=8x2:padding=6:color=gray`, "-frames:v", "1", `${out}/flight.png`])
process.exit(0)
