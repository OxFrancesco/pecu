// The game over the real line: two people on the real site, through pecu.app's front, each on a phone of their own.
//   SITE=... bun e2e/live.ts [seconds]
import { compile } from "../builder/compile.ts"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, run, site } from "./lib.ts"
import type { Page } from "playwright-core"

const built = await compile(await Bun.file("runtime/samples/pong.ts").text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const ada = await phone("Ada")
await ada.page.goto(`${site}/dashboard`)
const key = await ada.page.evaluate(() => localStorage.getItem("pecu.key"))
const { slug } = await run("testing:plant", { title: "Pong", art: "ping pong", js: built.value.js, css: built.value.css, key })
const grace = await phone("Grace")
const enter = async (page: Page, name: string) => {
  await page.goto(`${site}/a/${slug}`)
  await joinWithPasskey(page, name)
  await appOf(page).locator("[data-game]").waitFor({ timeout: 15_000 })
}
await Promise.all([enter(ada.page, "Ada"), enter(grace.page, "Grace")])
log("both have it open")
/** Deletes the app the way its maker does. */
const clean = async () => {
  await ada.page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await ada.page.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
  await ada.page.getByRole("button", { name: COPY.site.deleteSure }).tap()
  await ada.page.waitForTimeout(1500)
}
const inside = (page: Page) => page.frames().find((frame) => frame !== page.mainFrame())!
const now = (page: Page) => inside(page).evaluate(() => (globalThis as any).__game.now())
await ada.page.waitForTimeout(2500)
await appOf(ada.page).getByRole("button", { name: "Play", exact: true }).tap()
await appOf(grace.page).getByRole("button", { name: "Join", exact: true }).tap({ timeout: 6000 }).then(() => log("Grace joined"), () => check("Grace is offered to join", false))
await ada.page.waitForTimeout(3600)
const [a, g] = [await now(ada.page), await now(grace.page)]
check("one match, on both phones", a.phase === "on" && a.seats.join() === "Ada,Grace" && g.seats.join() === "Ada,Grace" && a.leads !== g.leads, `${a.seats.join()} and ${g.seats.join()}`)

const court = (await appOf(grace.page).locator("canvas").boundingBox())!
const touch = await grace.page.context().newCDPSession(grace.page)
await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: court.x + court.width * 0.5, y: court.y + court.height * 0.8 }] })
for (let at = 1; at <= 15; at++) {
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: court.x + court.width * (0.5 - 0.35 * (at / 15)), y: court.y + court.height * 0.8 }] })
  await grace.page.waitForTimeout(30)
}
const moved = Date.now()
let trip = -1
for (; Date.now() - moved < 3000;) {
  if (Math.abs((await now(ada.page)).state.paddles[1] - (await now(grace.page)).state.paddles[1]) < 1.5) {
    trip = Date.now() - moved
    break
  }
}
const [lead, follow] = [await now(ada.page), await now(grace.page)]
check("Grace's paddle is where her finger is, on Ada's phone too", trip >= 0 && Math.abs(follow.state.paddles[1] - 85) < 8, `${follow.state.paddles[1].toFixed(0)} and ${lead.state.paddles[1].toFixed(0)}, ${trip} ms after she stopped`)
let apart = 0
let looks = 0
for (let n = 0; n < 40; n++) {
  const [x, y] = await Promise.all([now(ada.page), now(grace.page)])
  if (Math.hypot(x.state.ball.vx - y.state.ball.vx, x.state.ball.vy - y.state.ball.vy) < 1) {
    looks++
    apart += Math.hypot(x.state.ball.x - y.state.ball.x, x.state.ball.y - y.state.ball.y)
  }
  await ada.page.waitForTimeout(80)
}
check("the ball is in the same place on both", looks > 15 && apart / looks < 6, `${(apart / Math.max(1, looks)).toFixed(1)} units of 165 apart, ${looks} looks`)
// Nothing of this stays behind.
await clean().catch(() => log("the test app could not be deleted"))
await finish()
