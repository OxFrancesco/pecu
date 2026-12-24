import { Mount } from "@effect/ui"
import { Effect, Stream } from "effect"
import { chance, clamp, threshold } from "../shared/scene.ts"
import { calm, makeSwarm } from "./dots.ts"

/** Seconds a wave takes over one logo, and how long the colour stays after it. */
const WAVE = 0.7
const STAY = 1100
/** How wide the front of the wave is, and how far it lifts what it passes. In CSS pixels. */
const FRONT = 26
const LIFT = 3

interface Shape {
  readonly link: HTMLElement
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  /** The logo in one colour, as dense as the screen. */
  readonly quiet: HTMLCanvasElement
  readonly loud: HTMLCanvasElement
}

/**
 * The partners' logos at the bottom of the page. The first time they come into view, a line of dots breaks up and lands as the
 * logos. Then a wave goes through them, and each gets its own colours for a moment. After that only a pointer, a finger or the
 * keyboard starts the wave again. The canvas only shows while something moves: at rest these are plain pictures.
 */
const partners = (row: HTMLElement) => {
  const stop = new AbortController()
  const { signal } = stop
  const links = [...row.querySelectorAll<HTMLElement>("a")]
  /** The logos as plain pictures, with nothing moving. */
  const plain = () => {
    row.dataset.landed = ""
    row.dataset.settled = ""
  }
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")
  if (calm() || context === null) {
    plain()
    return () => stop.abort()
  }
  canvas.className = "partners-dots"
  canvas.setAttribute("aria-hidden", "true")
  row.append(canvas)
  const waits = new Set<ReturnType<typeof setTimeout>>()
  const waves = new Map<Shape, { readonly going: "in" | "out"; readonly began: number }>()
  let shapes: ReadonlyArray<Shape> = []
  let frame = 0
  let landed = false
  let dense = 1

  const after = (time: number, then: () => void) => {
    const id = setTimeout(() => {
      waits.delete(id)
      then()
    }, time)
    waits.add(id)
  }

  /** Whatever was moving is over, and the pictures are there. */
  const reset = () => {
    cancelAnimationFrame(frame)
    frame = 0
    for (const id of waits) clearTimeout(id)
    waits.clear()
    for (const link of links) delete link.dataset.waving
    waves.clear()
    wipe()
    landed = true
    plain()
  }

  /** Reads where everything is and in which colours, as late as possible: the theme or the width may have changed. False when it can't be drawn. */
  const measure = (): boolean => {
    const box = row.getBoundingClientRect()
    dense = Math.min(3, devicePixelRatio || 1)
    canvas.width = Math.round(box.width * dense)
    canvas.height = Math.round(box.height * dense)
    context.setTransform(dense, 0, 0, dense, 0, 0)
    try {
      shapes = links.map(shapeOf(box))
    } catch {
      shapes = []
    }
    return shapes.length > 0
  }
  const shapeOf = (box: DOMRect) => (link: HTMLElement): Shape => {
      const svg = link.querySelector("svg")!
      const at = svg.getBoundingClientRect()
      const [, , wide = 1] = svg.getAttribute("viewBox")!.split(" ").map(Number)
      if (at.width < 1 || at.height < 1) throw new Error("no size")
      const path = new Path2D(svg.querySelector("path")!.getAttribute("d")!)
      const paint = (fill: (pen: CanvasRenderingContext2D) => string | CanvasGradient) => {
        const sheet = Object.assign(document.createElement("canvas"), { width: Math.ceil(at.width * dense), height: Math.ceil(at.height * dense) })
        const pen = sheet.getContext("2d")
        if (pen === null) throw new Error("no canvas")
        pen.scale(at.width / wide * dense, at.width / wide * dense)
        pen.fillStyle = fill(pen)
        pen.fill(path)
        return sheet
      }
      const brand = getComputedStyle(link).getPropertyValue("--brand").split("|").map((part) => part.trim()).filter((part) => part !== "")
      return {
        link, left: at.left - box.left, top: at.top - box.top, width: at.width, height: at.height,
        quiet: paint(() => getComputedStyle(svg).color),
        loud: paint((pen) => {
          if (brand.length < 2) return brand[0] ?? getComputedStyle(row).color
          const sweep = pen.createLinearGradient(0, 0, wide, 0)
          brand.forEach((colour, step) => sweep.addColorStop(step / (brand.length - 1), colour))
          return sweep
        })
      }
  }

  const wipe = () => context.clearRect(0, 0, canvas.width / dense, canvas.height / dense)

  /** One logo while the wave is at `t`, from 0 to 1: the new colour behind the front, dots of both in it, and the old one ahead. */
  const drawWave = (shape: Shape, t: number, before: HTMLCanvasElement, behind: HTMLCanvasElement) => {
    const front = -FRONT + (shape.width + FRONT * 2) * t
    const step = 2
    for (let x = 0; x < shape.width; x += step) {
      const by = clamp((front - x) / FRONT + 0.5)
      const near = 1 - Math.min(1, Math.abs(front - x) / FRONT)
      const lift = LIFT * near * near * (3 - 2 * near)
      const wide = Math.min(step, shape.width - x)
      const slice = (sheet: HTMLCanvasElement, y: number, high: number) =>
        context.drawImage(sheet, x * dense, y * dense, wide * dense, high * dense, shape.left + x, shape.top + y - lift, wide, high)
      if (by <= 0 || by >= 1) slice(by <= 0 ? before : behind, 0, shape.height)
      else for (let y = 0; y < shape.height; y += step) slice(by > threshold(x / step, y / step) ? behind : before, y, Math.min(step, shape.height - y))
    }
  }

  const turn = () => {
    frame = 0
    const now = performance.now()
    let moving = false
    wipe()
    for (const [shape, { going, began }] of waves) {
      const t = clamp((now - began) / 1000 / WAVE)
      if (going === "out" && t === 1) {
        waves.delete(shape)
        delete shape.link.dataset.waving
        // Its picture is back in this same frame, and drawn under the canvas for one more.
        context.drawImage(shape.quiet, shape.left, shape.top, shape.width, shape.height)
        after(40, () => frame === 0 && turn())
        continue
      }
      if (t < 1) moving = true
      if (going === "in") drawWave(shape, t, shape.quiet, shape.loud)
      else drawWave(shape, t, shape.loud, shape.quiet)
    }
    if (moving) frame = requestAnimationFrame(turn)
  }
  const go = (shape: Shape, going: "in" | "out") => {
    waves.set(shape, { going, began: performance.now() })
    if (frame === 0) turn()
  }

  const wave = (link: HTMLElement) => {
    if (!landed) return
    if (waves.size === 0 && !measure()) return
    const shape = shapes.find((one) => one.link === link)
    if (shape === undefined || waves.has(shape)) return
    link.dataset.waving = ""
    go(shape, "in")
    rest(shape)
  }
  /** The colour goes once nobody points at it any more. After a tap a phone goes on saying `:hover`, so there it doesn't count. */
  const rest = (shape: Shape) =>
    after(WAVE * 1000 + STAY, () => {
      if (!waves.has(shape)) return
      const held = shape.link.matches(matchMedia("(hover: hover) and (pointer: fine)").matches ? ":hover, :focus-visible, :active" : ":focus-visible, :active")
      if (held) rest(shape)
      else go(shape, "out")
    })

  const land = () => {
    landed = true
    row.dataset.landed = ""
    links.forEach((link, at) => after(260 + at * 170, () => wave(link)))
    // The canvas goes only after the pictures under it are there.
    after(200, () => {
      row.dataset.settled = ""
      if (waves.size === 0) wipe()
    })
  }

  const enter = () => {
    if (landed) return
    if (!measure()) return reset()
    const from: Array<number> = []
    const to: Array<number> = []
    const wide = Math.floor(row.clientWidth)
    for (const shape of shapes) {
      const small = Object.assign(document.createElement("canvas"), { width: Math.ceil(shape.width), height: Math.ceil(shape.height) })
      const pen = small.getContext("2d", { willReadFrequently: true })
      if (pen === null) return reset()
      pen.drawImage(shape.quiet, 0, 0, shape.width, shape.height)
      const { data } = pen.getImageData(0, 0, small.width, small.height)
      for (let y = 0; y < small.height; y++) {
        for (let x = 0; x < small.width; x++) if (data[(y * small.width + x) * 4 + 3]! / 255 > threshold(x, y)) to.push(Math.round(shape.left) + x, Math.round(shape.top) + y)
      }
    }
    // The line they come from: thick with dots in the middle and thin at its ends.
    for (let x = 0; x < wide; x += 2) if (chance(x) < 1.15 - Math.abs(x / wide - 0.5) * 1.5) from.push(x, 0)
    const swarm = makeSwarm(from, to, { travel: 0.85, spread: 0.45, bend: 9 })
    const ink = getComputedStyle(links[0]!.querySelector("svg")!).color
    const began = performance.now()
    const draw = () => {
      wipe()
      context.fillStyle = ink
      const done = swarm.draw((performance.now() - began) / 1000, (x, y) => context.fillRect(x, y, 1, 1))
      if (done) land()
      else frame = requestAnimationFrame(draw)
      if (done) frame = 0
    }
    draw()
  }

  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    seen.disconnect()
    after(250, enter)
  }, { threshold: 0.9 })
  seen.observe(row)

  for (const link of links) {
    link.addEventListener("pointerenter", () => wave(link), { signal })
    link.addEventListener("pointerdown", () => wave(link), { signal })
    link.addEventListener("focus", () => link.matches(":focus-visible") && wave(link), { signal })
  }
  // A new width or size moves the logos under the canvas, and a new theme changes their colours.
  let wide = row.clientWidth
  const sized = new ResizeObserver(() => {
    if (Math.abs(wide - row.clientWidth) < 1) return
    wide = row.clientWidth
    if (shapes.length > 0) reset()
  })
  sized.observe(row)
  matchMedia("(min-width: 40rem)").addEventListener("change", () => shapes.length > 0 && reset(), { signal })
  const themes = new MutationObserver(() => shapes.length > 0 && reset())
  themes.observe(document.documentElement, { attributeFilter: ["class"] })

  return () => {
    stop.abort()
    seen.disconnect()
    sized.disconnect()
    themes.disconnect()
    cancelAnimationFrame(frame)
    for (const id of waits) clearTimeout(id)
    canvas.remove()
  }
}

export const ShowPartners = Mount.makeStream(
  "ShowPartners",
  { args: {} },
  (node: HTMLElement) => Stream.callback<never>(() =>
    Effect.acquireRelease(Effect.sync(() => partners(node)), (stop) => Effect.sync(stop)).pipe(Effect.andThen(Effect.never), Effect.scoped))
)
