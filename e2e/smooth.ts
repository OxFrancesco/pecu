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

// What the browser did on the page's own thread. Drawing happens elsewhere, so this holds on a machine without a graphics chip too.
const root = await browser.newBrowserCDPSession()
const work = async () => {
  const events: Array<any> = []
  const take = (part: any) => void events.push(...part.value)
  root.on("Tracing.dataCollected", take)
  const over = new Promise<void>((done) => root.once("Tracing.tracingComplete", () => done()))
  await root.send("Tracing.end")
  await over
  root.off("Tracing.dataCollected", take)
  // The page's thread is the busiest of those that call themselves the main one.
  const mains = new Map<string, Array<number>>(events.filter((e) => e.name === "thread_name" && e.args.name === "CrRendererMain").map((e) => [`${e.pid}/${e.tid}`, []]))
  for (const e of events) if (e.name === "RunTask" && e.cat.includes("devtools.timeline")) mains.get(`${e.pid}/${e.tid}`)?.push((e.dur ?? 0) / 1000)
  const sum = (all: Array<number>) => all.reduce((a, b) => a + b, 0)
  const tasks = [...mains.values()].sort((a, b) => sum(b) - sum(a))[0] ?? []
  return { busy: sum(tasks), long: tasks.filter((one) => one > 16.7).length, longest: Math.max(0, ...tasks) }
}

/** Starts timing frames, does something, and says how it went after `ms`. */
const during = async (name: string, ms: number, act: () => Promise<unknown>) => {
  await root.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["disabled-by-default-devtools.timeline", "toplevel", "__metadata"] } } as any)
  await page.evaluate(() => {
    const times: Array<number> = []
    Object.assign(globalThis, { times, timing: true, liftOff: null })
    new MutationObserver((_, watch) => {
      if (document.documentElement.dataset.flight === undefined) return
      watch.disconnect()
      ;(globalThis as any).liftOff = performance.now()
    }).observe(document.documentElement, { attributes: true })
    const tick = (at: number) => {
      times.push(at)
      if ((globalThis as any).timing) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await act()
  await page.waitForTimeout(ms)
  const { gaps, liftOff } = await page.evaluate(() => {
    ;(globalThis as any).timing = false
    const { times, liftOff } = globalThis as unknown as { times: Array<number>; liftOff: number | null }
    return { gaps: times.slice(1).map((at, n) => at - times[n]!), liftOff: liftOff === null ? null : Math.round(liftOff - times[0]!) }
  })
  const { busy, long, longest } = await work()
  const sorted = [...gaps].sort((a, b) => a - b)
  const usual = sorted[Math.floor(sorted.length / 2)] ?? 0
  let clock = 0
  const when = gaps.flatMap((gap) => {
    clock += gap
    return gap > Math.max(usual, 16) * 1.8 ? [`${Math.round(clock - gap)}`] : []
  })
  const span = gaps.reduce((a, b) => a + b, 0)
  console.log(`${name.padEnd(22)} ${String(gaps.length).padStart(4)} frames, usually ${usual.toFixed(1)} ms, ${when.length} late${when.length === 0 ? "" : ` (at ${when.join(", ")} ms)`}, longest ${(sorted.at(-1) ?? 0).toFixed(0)} ms | page busy ${Math.round(busy / span * 100)}%, ${long} tasks over a frame, longest ${longest.toFixed(0)} ms${liftOff === null ? "" : ` | lift-off at ${liftOff} ms`}`)
}
await page.goto(`${site}/dashboard`)
await page.getByLabel(COPY.site.ask).waitFor()
await page.waitForTimeout(1500)
// LOOK='.walker { ... }' tries other styles on the live page, to hold one against the other.
if (process.env.LOOK !== undefined) await page.addStyleTag({ content: process.env.LOOK })
// What this machine manages with next to nothing to do, to hold the rest against.
await during("one plain box moving", 1200, () => page.evaluate(() => {
  const box = Object.assign(document.createElement("div"), { style: "position:fixed;left:0;top:40%;width:120px;height:120px;background:#000;z-index:9" })
  document.body.append(box)
  box.animate([{ transform: "none" }, { transform: "translateX(200px)" }], { duration: 1100 }).onfinish = () => box.remove()
}))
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
  await page.goto(`${site}/dashboard`)
}
process.exit(0)
