// A finger for the tests, and a row of cards for it to hold.
import type { CDPSession, Locator, Page } from "playwright-core"
import { compile } from "../builder/compile.ts"
import { COPY } from "../shared/copy.ts"
import { run } from "./lib.ts"

/** One finger, in pixels. */
export const finger = async (on: Page) => {
  const cdp: CDPSession = await on.context().newCDPSession(on)
  let at = { x: 0, y: 0 }
  const send = (type: "touchStart" | "touchMove" | "touchEnd") => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [at] })
  return {
    down: async (x: number, y: number) => {
      at = { x, y }
      await send("touchStart")
    },
    /** Goes there in so many milliseconds. */
    to: async (x: number, y: number, ms: number) => {
      const from = at
      const steps = Math.max(1, Math.round(ms / 16))
      for (let n = 1; n <= steps; n++) {
        at = { x: from.x + ((x - from.x) * n) / steps, y: from.y + ((y - from.y) * n) / steps }
        await send("touchMove")
        await on.waitForTimeout(12)
      }
    },
    up: () => send("touchEnd"),
    /** Two fingers, each going its own way. */
    pinch: async (first: readonly [x: number, y: number], second: readonly [x: number, y: number], by: number) => {
      const both = (type: "touchStart" | "touchMove" | "touchEnd", apart: number) => cdp.send("Input.dispatchTouchEvent", {
        type, touchPoints: type === "touchEnd" ? [] : [{ x: first[0] - apart, y: first[1], id: 0 }, { x: second[0] + apart, y: second[1], id: 1 }]
      })
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: first[0], y: first[1], id: 0 }] })
      await on.waitForTimeout(30)
      await both("touchStart", 0)
      for (let n = 1; n <= 10; n++) {
        await both("touchMove", (by * n) / 10)
        await on.waitForTimeout(16)
      }
      await both("touchEnd", 0)
    }
  }
}

/** The last one planted comes first. Returns what they are at. */
export const plant = async (key: string, source: string, cards: ReadonlyArray<readonly [title: string, art: string]>): Promise<ReadonlyArray<string>> => {
  const built = await compile(source)
  if (!built.ok) throw new Error(built.errors.join("\n"))
  const slugs: Array<string> = []
  for (const [title, art] of cards) slugs.push((await run("testing:plant", { title, art, ...built.value, key })).slug)
  return slugs
}

export const orderOf = (on: Page) => on.locator(".cards > li .font-medium").allInnerTexts()
/** Holds a finger on something for so long. */
export const holdOn = async (page: Page, what: Locator, ms = 1300) => {
  const box = (await what.boundingBox())!
  const hand = await finger(page)
  await hand.down(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(ms)
  await hand.up()
}
/** Deletes an app the way its maker does: held until the bin shuts. */
export const holdDelete = async (page: Page, within: Page | Locator = page) => {
  await page.waitForTimeout(250)
  await holdOn(page, within.getByRole("button", { name: COPY.site.delete, exact: true }))
  await page.waitForTimeout(800)
}
export const middleOf = async (on: Page, title: string) => {
  const box = (await on.locator(".cards > li", { hasText: title }).locator(".pass-small").boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
/** Nothing is lifted, moving or out of its place. */
export const allAtRest = (on: Page) => on.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>(".cards > li")].every((one) => one.style.translate === "" && one.dataset.moving === undefined && one.dataset.lifted === undefined))
