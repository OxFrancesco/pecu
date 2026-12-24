// Films the whole way on the real site: asks for a game, plays it, changes it with the wand, and watches both animations.
//   SITE=... bun e2e/film.ts        leaves test-output/film.mp4
import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import type { CDPSession, Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, site } from "./lib.ts"

const dir = "test-output/film"
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
interface Scene {
  readonly name: string
  /** How many times faster it is shown. */
  readonly speed: number
  readonly frames: Array<{ readonly file: string; readonly at: number }>
}
const scenes: Array<Scene> = []
let count = 0
/** Everything the page draws from here until `stop`. */
const roll = async (page: Page, name: string, speed = 1) => {
  const cdp: CDPSession = await page.context().newCDPSession(page)
  const scene: Scene = { name, speed, frames: [] }
  scenes.push(scene)
  const writes: Array<Promise<unknown>> = []
  cdp.on("Page.screencastFrame", (frame) => {
    const file = `${dir}/${String(count++).padStart(5, "0")}.jpg`
    scene.frames.push({ file, at: frame.metadata.timestamp ?? Date.now() / 1000 })
    writes.push(Bun.write(file, Buffer.from(frame.data, "base64")))
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined)
  })
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 780, maxHeight: 1560, everyNthFrame: speed > 3 ? 4 : 1 })
  return async () => {
    await cdp.send("Page.stopScreencast").catch(() => undefined)
    await Promise.all(writes)
  }
}

const { context, page } = await phone("Fran")
await page.goto(`${site}/dashboard`)
await page.waitForTimeout(1200)
let stop = await roll(page, "ask")
await page.getByLabel(COPY.site.ask).pressSequentially("A pong game", { delay: 90 })
await page.waitForTimeout(500)
await page.getByRole("button", { name: COPY.site.make }).tap()
await page.waitForTimeout(4500)
await stop()
stop = await roll(page, "wait", 10)
const began = Date.now()
await page.getByLabel(COPY.site.yourName).waitFor({ timeout: 400_000 })
log(`ready after ${((Date.now() - began) / 1000 + 4.5).toFixed(0)} s`)
await stop()
stop = await roll(page, "join")
await page.waitForTimeout(1800)
await joinWithPasskey(page, "Fran")
await appOf(page).locator("[data-game]").waitFor({ timeout: 15_000 })
await page.waitForTimeout(1200)
await appOf(page).getByRole("button", { name: "Play", exact: true }).tap()
await page.waitForTimeout(1700)
const game = page.frames().find((frame) => frame !== page.mainFrame())!
const court = (await appOf(page).locator("canvas").boundingBox())!
const touch = await context.newCDPSession(page)
const put = (type: "touchStart" | "touchMove" | "touchEnd", x = 0) =>
  touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: court.x + court.width * Math.min(0.97, Math.max(0.03, x)), y: court.y + court.height * 0.93 }] })
/** Follows the ball like a person would: a little late, a little off. */
const play = async (seconds: number) => {
  let at = 0.5
  await put("touchStart", at)
  for (const until = Date.now() + seconds * 1000; Date.now() < until;) {
    const state = await game.evaluate(() => (globalThis as any).__game?.now().state).catch(() => null)
    const ball = state?.ball ?? state?.b
    if (typeof ball?.x === "number") at += Math.max(-0.05, Math.min(0.05, ball.x / 100 + Math.sin(Date.now() / 500) * 0.05 - at))
    await put("touchMove", at)
    await page.waitForTimeout(22)
  }
  await put("touchEnd")
}
await play(13)
await page.waitForTimeout(300)
await stop()
const seen = await game.evaluate(() => (globalThis as any).__game?.now())
check("the game runs", seen !== undefined && seen.tick > 400, `${seen?.phase}, tick ${seen?.tick}, score ${seen?.scores?.join(" to ")}`)

stop = await roll(page, "change")
await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
await page.waitForTimeout(900)
await page.getByPlaceholder(COPY.site.changePlaceholder).pressSequentially("Two balls at once", { delay: 60 })
await page.waitForTimeout(300)
await page.getByRole("button", { name: COPY.site.changeIt }).tap()
await page.waitForTimeout(800)
await play(6)
await stop()
const home = await context.newPage()
await home.goto(`${site}/dashboard`)
await home.locator(".pass-small").first().waitFor()
await home.bringToFront()
await home.waitForTimeout(600)
stop = await roll(home, "card")
await home.waitForTimeout(7500)
await stop()
stop = await roll(home, "card-wait", 12)
await home.getByText("7 days left").first().waitFor({ timeout: 400_000 }).then(() => log("the change is in"), () => check("the change comes in", false))
await stop()
stop = await roll(home, "card-done")
await home.waitForTimeout(2500)
await stop()
await home.close()
await page.bringToFront()
await page.waitForTimeout(1500)
stop = await roll(page, "again")
await appOf(page).getByRole("button", { name: /^Play/ }).first().tap({ timeout: 5000 }).catch(() => undefined)
await page.waitForTimeout(1800)
await play(7)
await stop()

// One list for ffmpeg: each picture for as long as it was on screen.
const lines: Array<string> = []
for (const { frames, speed } of scenes) {
  frames.forEach(({ at, file }, n) => {
    const until = frames[n + 1]?.at ?? at + 0.4
    lines.push(`file '${file.replace("test-output/film/", "")}'`, `duration ${Math.min(1.5, Math.max(0.001, (until - at) / speed)).toFixed(4)}`)
  })
}
await Bun.write(`${dir}/list.txt`, lines.join("\n"))
await $`ffmpeg -v error -y -f concat -safe 0 -i ${dir}/list.txt -vf fps=30,scale=780:-2,format=yuv420p -c:v libx264 -crf 20 -movflags +faststart test-output/film.mp4`.quiet()
for (const { frames, name } of scenes) log(`${name}: ${frames.length} pictures`)

await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
await page.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
await page.getByRole("button", { name: COPY.site.deleteSure }).tap()
await page.waitForTimeout(1500)
await finish()
