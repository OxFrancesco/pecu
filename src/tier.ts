import { Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
import { FREE, planOf } from "../shared/plan.ts"
import { clamp, threshold } from "../shared/scene.ts"
import { MASCOT } from "../shared/logo.ts"
import { calm, CELL } from "./dots.ts"

/**
 * What someone's plan looks like: a sheet of paper with a fold for each app it keeps. Free is a leaflet of three, the middle plan
 * an accordion that breathes, and the largest a rosette with ten points that turns in a light made of dots.
 */
export const Tier = Schema.Literals(["free", "each", "three", "seven"])
export type Tier = typeof Tier.Type

const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3
let mascot: Path2D | undefined
let mascotTone: Path2D | undefined

type Points = ReadonlyArray<readonly [x: number, y: number]>
const shape = (pen: CanvasRenderingContext2D, points: Points, colour: string) => {
  pen.fillStyle = colour
  pen.beginPath()
  points.forEach(([x, y], at) => at === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y))
  pen.closePath()
  pen.fill()
}
const grey = (tone: number) => `rgb(${Math.round(clamp(tone) * 255)} ${Math.round(clamp(tone) * 255)} ${Math.round(clamp(tone) * 255)})`

/** A strip in pleats around a point. `open` goes from folded shut to lying open. */
const pleats = (pen: CanvasRenderingContext2D, x: number, y: number, size: number, count: number, look: { readonly slant: number; readonly light: number; readonly dark: number }, time: number, open: number) => {
  const wide = Math.min(size * 0.92 / count, size * 0.17) * (0.25 + 0.75 * open)
  const left = x - wide * count / 2
  for (let at = 0; at < count; at++) {
    const high = size * Math.min(0.62, 0.42 + count * 0.035) * (1 + (time === 0 ? 0 : 0.07 * Math.sin(time * 1.5 + at * 0.75)))
    const slant = high * (look.slant + (1 - open) * 0.12) * (at % 2 === 0 ? -1 : 1)
    const from = left + at * wide
    // Half a pixel over the next one, so no line shows between them.
    const to = from + wide + (at === count - 1 ? 0 : 0.5)
    shape(pen, [[from, y - high / 2 - slant], [to, y - high / 2 + slant], [to, y + high / 2 + slant], [from, y + high / 2 - slant]], grey(at % 2 === 0 ? look.light : look.dark))
  }
}

const POINTS = planOf("seven").included
const rosette = (pen: CanvasRenderingContext2D, x: number, y: number, size: number, time: number, open: number) => {
  const reach = size * 0.44
  const heart = size * 0.17
  const turn = time * 0.12
  for (let at = 0; at < POINTS; at++) {
    const grown = easeOut(open * 1.8 - at / POINTS * 0.8)
    if (grown === 0) continue
    const place = (angle: number, far: number) => [x + Math.cos(angle) * far, y + Math.sin(angle) * far] as const
    const from = turn + at / POINTS * Math.PI * 2
    const middle = from + Math.PI / POINTS
    const tip = place(middle, heart + (reach - heart) * grown)
    // The light stays where it is while the paper turns under it.
    const lit = 0.5 + 0.5 * Math.cos(middle + 2.3)
    shape(pen, [[x, y], place(from, heart * 1.25), tip], grey(0.02 + lit * 0.26))
    shape(pen, [[x, y], tip, place(from + Math.PI * 2 / POINTS, heart * 1.25)], grey(0.46 + lit * 0.36))
  }
  shape(pen, Array.from({ length: POINTS }, (_, at) => [x + Math.cos(turn + at / POINTS * Math.PI * 2) * heart, y + Math.sin(turn + at / POINTS * Math.PI * 2) * heart] as const), "#fff")
  mascot ??= new Path2D(MASCOT.body + MASCOT.legs)
  const scale = heart * 1.18 / 56
  pen.save()
  pen.translate(x - 33 * scale, y - 32 * scale)
  pen.scale(scale, scale)
  pen.fillStyle = "#000"
  pen.fill(mascot, "evenodd")
  pen.fillStyle = grey(0.45)
  pen.fill(mascotTone ??= new Path2D(MASCOT.bodyTone + MASCOT.legsTone))
  pen.restore()
}

/** As wide as the longest line on its card, the credits left, with some room. */
const WORDS = 188
/** Dots around the rosette, thinner further out. They leave the lower left to the words. */
const halo = (pen: CanvasRenderingContext2D, width: number, height: number, x: number, y: number, time: number, open: number) => {
  pen.fillStyle = "#000"
  pen.beginPath()
  for (let row = 0; row * CELL < height; row++) {
    for (let column = 0; column * CELL < width; column++) {
      const far = Math.hypot(column * CELL - x, row * CELL - y) / height
      const words = row * CELL > height * 0.6 ? clamp((column * CELL - WORDS) / 36) : 1
      if (((0.95 - far * 1.3) * open + (time === 0 ? 0 : 0.05 * Math.sin(far * 14 - time * 2))) * words > threshold(column, row)) pen.rect(column * CELL, row * CELL, CELL, CELL)
    }
  }
  pen.fill()
}

const draw = (canvas: HTMLCanvasElement, look: { readonly tier: Tier; readonly kept: number; readonly size: "card" | "mark" }, time: number, open: number) => {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const dense = Math.min(devicePixelRatio || 1, 3)
  if (width === 0 || height === 0) return
  if (canvas.width !== Math.round(width * dense) || canvas.height !== Math.round(height * dense)) {
    canvas.width = Math.round(width * dense)
    canvas.height = Math.round(height * dense)
  }
  const pen = canvas.getContext("2d")!
  pen.setTransform(dense, 0, 0, dense, 0, 0)
  pen.clearRect(0, 0, width, height)
  const small = look.size === "mark"
  // On a narrow phone the paper is smaller and higher, out of the way of the words.
  const room = Math.min(height, width * 0.54)
  const [x, y, size] = small ? [width / 2, height / 2, height * 1.02] : [width - room * 0.58, height / 2 - (height - room) * 0.35, room]
  if (look.tier === "free") pleats(pen, x, y, size, FREE, { slant: 0.05, light: 0.72, dark: 0.36 }, 0, open)
  // One for each app, as far as there is room.
  else if (look.tier === "each") pleats(pen, x, y, size, Math.min(8, Math.max(FREE + 1, look.kept)), { slant: 0.08, light: 0.88, dark: 0.42 }, 0, open)
  else if (look.tier === "three") pleats(pen, x, y, size, planOf("three").included, { slant: 0.14, light: 1, dark: 0.45 }, time, open)
  else {
    if (!small) halo(pen, width, height, x, y, time, open)
    rosette(pen, x, y, size, time, open)
  }
}

/** Draws a plan inside `node`. It unfolds when it comes and when it changes, and the two larger ones go on moving while they are seen. */
export const DrawTier = Mount.makeStream(
  "DrawTier",
  { args: { tier: Tier, kept: Schema.Number, size: Schema.Literals(["card", "mark"]) } },
  (node: HTMLElement, first, changes) => Stream.callback<never>(() =>
    Effect.gen(function*() {
      const art = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const canvas = document.createElement("canvas")
          canvas.setAttribute("aria-hidden", "true")
          node.append(canvas)
          const still = calm() || first.size === "mark"
          let look: typeof first = first
          let began = performance.now()
          let seen = true
          let frame = 0
          const paint = () => {
            frame = 0
            const passed = (performance.now() - began) / 1000
            const open = still ? 1 : easeOut(passed / 0.7)
            draw(canvas, look, still ? 0 : passed, open)
            if (!still && (open < 1 || look.tier === "three" || look.tier === "seven")) again()
          }
          const again = () => { if (frame === 0 && seen && !document.hidden) frame = requestAnimationFrame(paint) }
          const sizes = new ResizeObserver(again)
          sizes.observe(node)
          const view = new IntersectionObserver((entries) => {
            seen = entries.at(-1)!.isIntersecting
            if (seen) return again()
            cancelAnimationFrame(frame)
            frame = 0
          })
          view.observe(node)
          document.addEventListener("visibilitychange", again)
          paint()
          return {
            set: (next: typeof first) => {
              if (next.tier !== look.tier) began = performance.now()
              look = next
              again()
            },
            stop: () => {
              cancelAnimationFrame(frame)
              sizes.disconnect()
              view.disconnect()
              document.removeEventListener("visibilitychange", again)
              canvas.remove()
            }
          }
        }),
        (made) => Effect.sync(made.stop)
      )
      yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => art.set(next))))
    }))
)
