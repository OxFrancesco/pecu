// The walking mascots: each one ends exactly where it began, no moment jumps, and the GPU draws what the canvas draws.
// The clock stands still for every picture. SITE=... bun e2e/loop.ts
import { mkdir } from "node:fs/promises"
import { type Browser, chromium, type Page } from "playwright-core"
import { PNG } from "pngjs"
import { check, finish, problems, site } from "./lib.ts"

const out = "test-output/loop"
await mkdir(out, { recursive: true })
const executablePath = process.env.CHROMIUM ?? "/usr/bin/chromium"
const plain = await chromium.launch({ executablePath })
// The processor plays the GPU here. The site leaves such a slow one alone, so the test hides what it is. Without a window
// Chromium can't show what a GPU drew: on a server, run Xvfb and set DISPLAY.
const withGpu = await chromium.launch({
  executablePath, headless: false, args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader", "--disable-vulkan-surface", "--hide-scrollbars"]
})

const open = async (browser: Browser, width: number, gpu: boolean): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: "light" })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(error.message.slice(0, 300)))
  page.on("console", (message) => { if (/vgpu|webgpu|wgsl/i.test(message.text())) problems.push(message.text().slice(0, 300)) })
  await page.addInitScript(() => {
    const real = performance.now.bind(performance)
    const now = globalThis as unknown as { still?: number }
    performance.now = () => now.still ?? real()
    const info = (globalThis as unknown as { GPUAdapterInfo?: { prototype: object } }).GPUAdapterInfo
    if (info !== undefined) Object.defineProperty(info.prototype, "isFallbackAdapter", { get: () => false })
    const maker = (globalThis as unknown as { GPUAdapter?: { prototype: { requestDevice: (...args: Array<unknown>) => Promise<unknown> } } }).GPUAdapter
    if (maker === undefined) return
    const ask = maker.prototype.requestDevice
    const note = globalThis as unknown as { device: unknown; buffers: number }
    note.buffers = 0
    maker.prototype.requestDevice = async function(...args) {
      const device = await ask.apply(this, args) as { createBuffer: (...args: Array<unknown>) => { destroy: () => void } }
      const make = device.createBuffer.bind(device)
      device.createBuffer = (...sizes) => {
        const buffer = make(...sizes)
        const destroy = buffer.destroy.bind(buffer)
        let there = true
        note.buffers++
        buffer.destroy = () => {
          if (there) note.buffers--
          there = false
          destroy()
        }
        return buffer
      }
      return note.device = device
    }
  })
  await page.goto(site)
  await page.locator(`.hero-dots[data-stage=${gpu ? "gpu" : "canvas"}]`).waitFor({ timeout: 20_000 }).catch(() => problems.push(`the top isn't drawn by the ${gpu ? "GPU" : "canvas"}`))
  return page
}
const at = async (page: Page, seconds: number, what: string) => {
  await page.evaluate(async (ms) => {
    ;(globalThis as unknown as { still: number }).still = ms
    for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame)
  }, seconds * 1000)
  return PNG.sync.read(await page.locator(what).first().screenshot())
}
/** How many pixels are clearly different, as a part of all of them. */
const apart = (a: PNG, b: PNG, by = 24): number => {
  if (a.width !== b.width || a.height !== b.height) return 1
  let count = 0
  for (let n = 0; n < a.data.length; n += 4) if (Math.abs(a.data[n]! - b.data[n]!) > by) count++
  return count / (a.data.length / 4)
}

const widths = [1280, 390]
await Promise.all(widths.map(async (width) => {
  const [canvas, gpu] = await Promise.all([open(plain, width, false), open(withGpu, width, true)])
  const top = ".hero-dots"
  const start = 2 * 16 + 5.37
  for (const [name, page] of [["canvas", canvas], ["gpu", gpu]] as const) {
    const [one, again, later] = [await at(page, start, top), await at(page, start + 16, top), await at(page, start + 0.4, top)]
    check(`${width} ${name}: after one loop every pixel is back`, apart(one, again, 0) === 0, String(apart(one, again, 0)))
    check(`${width} ${name}: and it did move`, apart(one, later) > 0.005, String(apart(one, later)))
    await Bun.write(`${out}/${width}-${name}.png`, PNG.sync.write(one))
    // Across the seam it moves as much as anywhere else.
    const steps: Array<number> = []
    let before = await at(page, 48 - 3 / 60, top)
    for (let n = -2; n <= 3; n++) {
      const now = await at(page, 48 + n / 60, top)
      steps.push(apart(before, now))
      before = now
    }
    check(`${width} ${name}: the seam moves like the rest`, Math.max(...steps) < Math.min(...steps) * 1.8, steps.map((step) => (step * 100).toFixed(2)).join(" "))
  }
  for (const seconds of [33.1, 37.9, 41.6, 46.3]) {
    const [a, b] = [await at(canvas, seconds, top), await at(gpu, seconds, top)]
    check(`${width}: the GPU draws what the canvas draws at ${seconds}`, apart(a, b, 90) < 0.004, `${(apart(a, b, 90) * 100).toFixed(2)}%`)
  }
  // The small ones begin when they come into view, so the clock runs until then.
  for (const [what, loop] of [[".two-bills", 10], [".landing-price .kept-row", 8]] as const) {
    for (const [name, page] of [["canvas", canvas], ["gpu", gpu]] as const) {
      await page.evaluate(() => { delete (globalThis as unknown as { still?: number }).still })
      await page.locator(what).first().evaluate((one) => one.scrollIntoView({ block: "center" }))
      await page.locator(`${what} [data-stage=${name}]`).first().waitFor({ timeout: 8000 }).catch(() => problems.push(`${what} isn't drawn by the ${name}`))
      await page.waitForTimeout(1500)
      const began = await page.evaluate(() => performance.now() / 1000)
      const moment = began + 1.93
      const [one, again] = [await at(page, moment, what), await at(page, moment + loop, what)]
      check(`${width} ${name}: ${what} is back after its loop`, apart(one, again, 0) === 0, String(apart(one, again, 0)))
      await Bun.write(`${out}/${width}-${name}${what.replaceAll(/[. ]+/g, "-")}.png`, PNG.sync.write(one))
    }
  }
  // New sizes leave nothing behind on the GPU, and the picture is the GPU's again after each.
  const buffers = () => gpu.evaluate(() => (globalThis as unknown as { buffers: number }).buffers)
  await gpu.evaluate(() => { delete (globalThis as unknown as { still?: number }).still })
  await gpu.evaluate(() => scrollTo(0, 0))
  const resize = async (to: number) => {
    await gpu.setViewportSize({ width: to, height: 900 })
    await gpu.waitForTimeout(700)
    await gpu.locator(".hero-dots[data-stage=gpu]").waitFor({ timeout: 8000 }).catch(() => problems.push(`${width}: not on the GPU after a new size`))
  }
  await resize(width - 40)
  await resize(width)
  const before = await buffers()
  for (let n = 0; n < 4; n++) {
    await resize(width - 40)
    await resize(width)
  }
  const after = await buffers()
  check(`${width}: eight new sizes leave no buffers behind`, after <= before + 2, `${before}, then ${after}`)

  // A driver that restarts takes the GPU away. The canvas goes on from the same moment.
  await gpu.evaluate(() => {
    scrollTo(0, 0)
    ;(globalThis as unknown as { device: { destroy: () => void } }).device.destroy()
  })
  await gpu.locator(".hero-dots[data-stage=canvas]").waitFor({ timeout: 5000 }).then(() => check(`${width}: without the GPU the canvas takes over`, true), () => check(`${width}: without the GPU the canvas takes over`, false))
  const [here, there] = [await at(gpu, 37.9, top), await at(gpu, 38.3, top)]
  check(`${width}: and it goes on walking`, apart(here, there) > 0.005 && apart(here, await at(canvas, 37.9, top)) < 0.004)
}))
await Promise.all([plain.close(), withGpu.close()])
await finish()
