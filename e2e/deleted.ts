// A deleted app must never come back, not even for one frame after a reload: SITE and VITE_CONVEX_URL set.
import { ConvexHttpClient } from "convex/browser"
import { chromium } from "playwright-core"
import { api } from "../convex/_generated/api"

const site = process.env.SITE!
const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("")
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await context.addInitScript((mine) => {
  localStorage.setItem("pecu.key", mine)
  // Notes every app the page lists, from its very first frame.
  const seen: Array<string> = []
  Object.assign(globalThis, { seen })
  const look = () => {
    for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href^='/a/']")) {
      const at = `${Math.round(performance.now())} ms ${link.getAttribute("href")}`
      if (!seen.some((one) => one.endsWith(link.getAttribute("href")!))) seen.push(at)
    }
    requestAnimationFrame(look)
  }
  look()
}, key)
const page = await context.newPage()
const slug = await client.mutation(api.apps.make, { request: "A list of who brings what to dinner", key })
await page.goto(`${site}/dashboard`)
await page.locator(`a[href='/a/${slug}']`).waitFor({ timeout: 10_000 })
console.log("listed", slug)
let failed = false
// The way people do it: into the app by its link, deleted there, back with the browser's own button, and reload.
await page.locator(`a[href='/a/${slug}']`).click()
await page.waitForURL(`**/a/${slug}`)
await page.waitForTimeout(400)
await client.mutation(api.apps.remove, { slug, key })
await page.waitForTimeout(600)
await page.goBack()
await page.locator(`a[href='/a/${slug}']`).waitFor({ state: "detached", timeout: 10_000 }).then(() => console.log("ok   it is gone from the list after Back"), () => {
  failed = true
  console.log("FAIL it stays in the list")
})
for (const wait of [0, 1500]) {
  await page.waitForTimeout(wait)
  await page.reload()
  await page.waitForTimeout(2000)
  const seen = await page.evaluate(() => (globalThis as any).seen as Array<string>)
  if (seen.length > 0) failed = true
  console.log(seen.length === 0 ? `ok   nothing after a reload (${wait} ms later)` : `FAIL seen after a reload: ${seen.join(", ")}`)
}
// Coming back with the browser's own Back button is another way to see an old page.
await page.goto(`${site}/a/${slug}`)
await page.waitForTimeout(800)
await page.goBack()
await page.waitForTimeout(1500)
const back = await page.evaluate(() => (globalThis as any).seen as Array<string>)
if (back.length > 0) failed = true
console.log(back.length === 0 ? "ok   nothing after Back" : `FAIL seen after Back: ${back.join(", ")}`)
await browser.close()
console.log(failed ? "FAILED" : "PASSED")
process.exit(failed ? 1 : 0)
