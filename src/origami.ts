import { Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
import { calm, CELL } from "./dots.ts"

/**
 * An app that is being changed: its card folds in half and in half again, turns a corner down, puts out its legs and is the
 * mascot, who walks a few steps and unfolds into the card. Everything is on the mascot's own grid of 64, so both ends lie
 * exactly on what stood there before.
 */

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value))
/** Things that turn over on the spot: slow at both ends. */
export const part = (at: number, from: number, to: number) => {
  const t = clamp((at - from) / (to - from))
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

/** Seconds from the flat card to the mascot. */
const FOLD = 1.95
const HOLD = 0.6
/** Three steps with each leg, at the pace it has on the card. */
const STRIDE = 0.56
const WALK = STRIDE * 3
const BACK = 1.25

type Points = ReadonlyArray<readonly [number, number]>
const FOOT: Points = [[42, 50], [62, 50], [62, 60], [52, 60]]
const LEFT: Points = [[32, 38], [22, 48], [4, 48], [4, 38]]

interface Paint {
  readonly ink: string
  readonly line: string
  /** What is on the front of the card, or null for plain paper. */
  readonly front: HTMLCanvasElement | null
  /** Corner of the flat card, in units. */
  readonly corner: number
  /** The side of the paper that is turned over: dots, or a lighter tone where dots would be too coarse. */
  readonly tone: CanvasPattern | null
}

/** Draws the paper `at` seconds into the fold. `walk` is how long the mascot has been walking. */
const drawPaper = (pen: CanvasRenderingContext2D, at: number, walk: number, paint: Paint) => {
  const polygon = (points: Points) => {
    pen.beginPath()
    points.forEach(([x, y], n) => n === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y))
    pen.closePath()
  }
  const fill = (points: Points, toned: boolean, lit = 1) => {
    const before = pen.globalAlpha
    pen.globalAlpha = before * lit * (toned && paint.tone === null ? 0.55 : 1)
    pen.fillStyle = toned && paint.tone !== null ? paint.tone : paint.ink
    polygon(points)
    pen.fill()
    pen.globalAlpha = before
  }
  const cut = (work: () => void) => {
    pen.globalCompositeOperation = "destination-out"
    pen.fillStyle = "#000"
    work()
    pen.globalCompositeOperation = "source-over"
  }
  const box = (x: number, y: number, w: number, h: number): Points => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  /** Half of the card's front: the picture with its round corners. */
  const face = (x: number, y: number, w: number, h: number) => {
    pen.save()
    pen.beginPath()
    pen.rect(x, y, w, h)
    pen.clip()
    pen.beginPath()
    pen.roundRect(0, 0, 64, 64, paint.corner)
    if (paint.front === null) {
      pen.fillStyle = paint.ink
      pen.fill()
    } else {
      pen.save()
      pen.clip()
      pen.imageSmoothingEnabled = false
      pen.drawImage(paint.front, 0, 0, 64, 64)
      pen.restore()
      pen.strokeStyle = paint.line
      pen.lineWidth = 1
      pen.stroke()
    }
    pen.restore()
  }

  // The right half over the left one.
  const over = Math.cos(Math.PI * part(at, 0, 0.5))
  if (over === 1) return face(0, 0, 64, 64)
  if (over > -1) {
    face(0, 0, 32, 64)
    const before = pen.globalAlpha
    pen.globalAlpha = before * (0.55 + 0.45 * Math.abs(over))
    if (over > 0) {
      pen.save()
      pen.translate(32, 0)
      pen.scale(over, 1)
      pen.translate(-32, 0)
      face(32, 0, 32, 64)
      pen.restore()
    } else {
      // Its back hides what is under it.
      pen.globalAlpha = 1
      cut(() => { polygon(box(32 + 32 * over, 0, -32 * over, 64)); pen.fill() })
      pen.globalAlpha = before
      fill(box(32 + 32 * over, 0, -32 * over, 64), true)
    }
    pen.globalAlpha = before
    if (over < 0.98) cut(() => { pen.fillRect(31.5, 0, 1, 64) })
    return
  }
  // The lower half over the upper one.
  const up = Math.cos(Math.PI * part(at, 0.5, 1))
  if (up > -1) {
    if (up === 1) return fill(box(0, 0, 32, 64), true)
    fill(box(0, 0, 32, 32), true)
    if (up > 0) fill(box(0, 32, 32, 32 * up), true, 0.5 + 0.5 * up)
    else {
      cut(() => { polygon(box(0, 32 + 32 * up, 32, -32 * up)); pen.fill() })
      fill(box(0, 32 + 32 * up, 32, -32 * up), false, 0.55 - 0.45 * up)
    }
    cut(() => { pen.fillRect(0, 31.5, 32, 1) })
    return
  }

  // A square of four layers goes to where the mascot's body is, and becomes it.
  const away = part(at, 0.95, 1.35)
  const [left, top] = [20 * away, 4 * away]
  const corner = Math.cos(Math.PI * part(at, 1.2, 1.55))
  const leg = part(at, 1.35, 1.65)
  const foot = part(at, 1.55, 1.8)
  const other = part(at, 1.65, 1.95)
  const step = Math.floor(walk / (STRIDE / 4)) % 4

  pen.save()
  if (step >= 2) {
    // The other leg in front.
    pen.translate(72, 0)
    pen.scale(-1, 1)
  }
  if (leg > 0) fill(box(40, 38, 12, 10 * leg), false)
  if (foot > 0) fill(FOOT.map(([x, y]) => [x, 50 + (y - 50) * foot] as const), true)
  if (other > 0) fill(LEFT.map(([x, y]) => [32 + (x - 32) * other, y] as const), true)
  pen.restore()

  pen.save()
  pen.translate(left, top - (walk > 0 && step % 2 === 1 ? 2 : 0))
  if (corner === 1) fill(box(0, 0, 32, 32), false)
  else fill([[14, 0], [32, 0], [32, 32], [0, 32], [0, 14]], false)
  // The corner swings over its fold: from the outside, over the edge, onto the body.
  const tip = 7 - 7 * corner
  if (corner > 0 && corner < 1) fill([[14, 0], [0, 14], [tip, tip]], false, 0.55 + 0.45 * corner)
  else if (corner <= 0) {
    cut(() => { polygon([[14, 0], [0, 14], [tip, tip]]); pen.fill() })
    const [a, b] = [2 * -corner, 2 * -corner]
    fill([[14 - a, b], [a, 14 - b], [tip - a, tip - b]], true)
  }
  const eyes = clamp((at - 1.7) / 0.15)
  if (eyes > 0) cut(() => { for (const x of [16, 24]) pen.fillRect(x, 16 - 4 * eyes, 4, 8 * eyes) })
  pen.restore()
}

/** The colours of a sheet drawn `wide` pixels wide. A small one has a lighter tone on its back instead of dots. */
const paintOf = (pen: CanvasRenderingContext2D, options: { readonly wide: number; readonly dense: number; readonly corner: number; readonly dots: boolean }): Omit<Paint, "front"> => {
  const root = getComputedStyle(document.documentElement)
  const ink = root.getPropertyValue("--foreground")
  let tone: CanvasPattern | null = null
  if (options.dots) {
    const cell = Math.round(CELL * options.dense)
    const dots = Object.assign(document.createElement("canvas"), { width: cell * 2, height: cell * 2 })
    const dot = dots.getContext("2d")!
    dot.fillStyle = ink
    dot.fillRect(0, 0, cell, cell)
    dot.fillRect(cell, cell, cell, cell)
    tone = pen.createPattern(dots, "repeat")
    tone?.setTransform(new DOMMatrix().scale(64 / options.wide))
  }
  return { ink, line: root.getPropertyValue("--pass-line"), corner: options.corner, tone }
}

/** How far the two folds in half are along, and the corner after them, `at` a moment of `foldingSheet`. */
export const foldsAt = (at: number) => ({ over: part(at, 0, 0.4), up: part(at, 0.4, 0.8), corner: part(at, 0.8, 1) })
/** How much of the small square's corner is turned over. */
const CORNER = 19
/** A card as a sheet of paper, `width` CSS pixels wide. At 0 it lies flat, at 1 it is folded twice into its upper left quarter, with a corner turned over. */
export const foldingSheet = (front: HTMLCanvasElement, width: number) => {
  const canvas = document.createElement("canvas")
  const dense = Math.min(devicePixelRatio || 1, 3)
  canvas.width = canvas.height = Math.round(width * dense)
  const pen = canvas.getContext("2d")!
  const paint = { ...paintOf(pen, { wide: canvas.width, dense, corner: (10 / width) * 64, dots: true }), front }
  const page = getComputedStyle(document.documentElement).getPropertyValue("--background")
  return {
    canvas,
    draw: (at: number) => {
      pen.setTransform(1, 0, 0, 1, 0, 0)
      pen.clearRect(0, 0, canvas.width, canvas.height)
      pen.setTransform(canvas.width / 64, 0, 0, canvas.width / 64, 0, 0)
      if (at < 0.8) return drawPaper(pen, at / 0.8, 0, paint)
      const { corner } = foldsAt(at)
      const shape = (points: Points, fill: string | CanvasPattern) => {
        pen.beginPath()
        points.forEach(([x, y], n) => n === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y))
        pen.closePath()
        pen.fillStyle = fill
        pen.fill()
      }
      shape(corner === 0 ? [[0, 0], [32, 0], [32, 32], [0, 32]] : [[CORNER, 0], [32, 0], [32, 32], [0, 32], [0, CORNER]], paint.ink)
      if (corner === 0) return
      const tip = CORNER * corner
      const flap: Points = [[CORNER, 0], [0, CORNER], [tip, tip]]
      if (corner > 0.5) {
        // It lies on the paper now, with its other side up and a gap around it.
        pen.globalCompositeOperation = "destination-out"
        shape(flap.map(([x, y]) => [x + 1, y + 1] as const), "#000")
        pen.globalCompositeOperation = "source-over"
      }
      if (corner > 0.5) shape(flap, page)
      shape(flap, corner > 0.5 ? paint.tone ?? paint.ink : paint.ink)
    }
  }
}

type Mode = "hold" | "fold" | "walk" | "unfold"

const origami = (node: HTMLElement, options: {
  /** What it is while nothing happens. */
  readonly rest: "card" | "mascot"
  readonly front: () => HTMLCanvasElement | null
}) => {
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  canvas.className = "paper"
  const pen = canvas.getContext("2d")!
  const small = options.rest === "mascot"
  let mode: Mode = small ? "walk" : "hold"
  let at = small ? FOLD : 0
  let passed = 0
  let wanted = false
  let running = false
  let frame = 0
  let last = 0
  /** In the bar it grows while it works and goes back to its size after. */
  let grown = 0
  let seen = true
  let paint: Omit<Paint, "front"> | null = null

  const measure = () => {
    const dense = Math.min(devicePixelRatio || 1, 3)
    const { height, width } = canvas.getBoundingClientRect()
    if (width === 0 || height === 0) return 0
    if (canvas.width !== Math.round(width * dense)) {
      canvas.width = Math.round(width * dense)
      canvas.height = Math.round(height * dense)
      paint = null
    }
    paint ??= paintOf(pen, { wide: canvas.width, dense, corner: small ? 6 : (10 / width) * 64, dots: !small })
    return dense
  }
  const draw = () => {
    const dense = measure()
    if (dense === 0) return
    pen.setTransform(1, 0, 0, 1, 0, 0)
    pen.clearRect(0, 0, canvas.width, canvas.height)
    if (small) {
      // Half a pixel to a unit is the size of the mark it takes the place of. It grows from its own left side.
      const unit = 0.5 + 0.3125 * grown
      pen.setTransform(unit * dense, 0, 0, unit * dense, (4 - 4 * unit) * dense, (28 - 32 * unit) * dense)
    } else pen.setTransform(canvas.width / 64, 0, 0, canvas.width / 64, 0, 0)
    drawPaper(pen, at, mode === "walk" ? passed : 0, { ...paint!, front: options.front() })
  }

  const end = () => {
    running = false
    delete node.dataset.folding
    canvas.remove()
  }
  const go = (next: Mode) => {
    mode = next
    passed = 0
  }
  const loop = (now: number) => {
    frame = 0
    if (!running || !seen || document.hidden) return
    const seconds = Math.min(0.05, last === 0 ? 0 : (now - last) / 1000)
    last = now
    passed += seconds
    // Once the change is in, it takes the short way home.
    const pace = wanted ? 1 : 1.5
    grown = clamp(grown + (wanted ? seconds : -seconds) / 0.35)
    if (mode === "fold") at = Math.min(FOLD, at + seconds * pace)
    else if (mode === "unfold") at = Math.max(0, at - seconds * BACK * pace)
    const home = small ? FOLD : 0
    if (!wanted) {
      if (at === home) {
        if (grown === 0 || !small) {
          draw()
          return end()
        }
        if (mode !== "walk") go("walk")
      } else go(small ? "fold" : "unfold")
    } else if (mode === "hold" && passed > HOLD) go("fold")
    else if (mode === "fold" && at === FOLD) go("walk")
    else if (mode === "walk" && passed > WALK) go("unfold")
    else if (mode === "unfold" && at === 0) go("hold")
    draw()
    frame = requestAnimationFrame(loop)
  }
  const run = () => {
    if (frame === 0 && running) {
      last = 0
      frame = requestAnimationFrame(loop)
    }
  }

  const watching = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? true
    if (seen) run()
  })
  watching.observe(node)
  const themes = new MutationObserver(() => {
    paint = null
    if (wanted && !running) draw()
  })
  themes.observe(document.documentElement, { attributeFilter: ["class"] })
  document.addEventListener("visibilitychange", run)

  return {
    set: (on: boolean) => {
      if (on === wanted) return
      wanted = on
      if (calm()) {
        // Nothing moves: the card is the mascot for as long as it takes.
        if (!on) return end()
        node.append(canvas)
        node.dataset.folding = ""
        at = FOLD
        grown = 1
        mode = "fold"
        draw()
        return
      }
      if (on && !running) {
        running = true
        node.append(canvas)
        node.dataset.folding = ""
        at = small ? FOLD : 0
        go(small ? "walk" : "fold")
        draw()
      }
      run()
    },
    stop: () => {
      running = false
      cancelAnimationFrame(frame)
      watching.disconnect()
      themes.disconnect()
      document.removeEventListener("visibilitychange", run)
      canvas.remove()
    }
  }
}

/** Folds the card drawn in `front` for as long as it is told to. */
export const foldCard = (node: HTMLElement, front: () => HTMLCanvasElement | null) => origami(node, { rest: "card", front })

/** The mascot in the bar of an app that is being changed: it opens into a sheet and folds up again. */
export const FoldMark = Mount.makeStream(
  "FoldMark",
  { args: { changing: Schema.Boolean } },
  (node: HTMLElement, first, changes) => Stream.callback<never>(() =>
    Effect.gen(function*() {
      const paper = yield* Effect.acquireRelease(
        Effect.sync(() => origami(node, { rest: "mascot", front: () => null })),
        (made) => Effect.sync(made.stop)
      )
      paper.set(first.changing)
      yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => paper.set(next.changing))))
    })
  )
)
