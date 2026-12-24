import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { MASCOT } from "../shared/logo.ts"
import { chance, clamp, smooth, threshold } from "../shared/scene.ts"
import type { Picture } from "../shared/art.ts"
import { loadPicture } from "./card.ts"
import { calm, CELL, clock, lightness, makeBoard, makeSwarm, packed, type Swarm } from "./dots.ts"

/** Each step is a change of legs. It walks on the spot, and the ground and what trails behind it go by. */
const STEP = 0.24
/** Cells the ground passes in a second. */
const PACE = 15
const DAWN = 1.1
/** Drawings a second. It is paper, so it moves like it. */
const FRAMES = 1 / 24

/** The mascot in cells: 1 is ink, 2 is ink on every other dot, 3 is bare ground kept free around it. */
const mascotCells = (size: number, turned: boolean): Uint8Array => {
  const pad = 3
  const side = size + pad * 2
  const mask = (paths: ReadonlyArray<string>, flip: boolean) => {
    const sheet = Object.assign(document.createElement("canvas"), { width: side, height: side })
    const pen = sheet.getContext("2d", { willReadFrequently: true })
    if (pen === null) return new Uint8Array(side * side)
    pen.translate(pad, pad)
    pen.scale(size / 64, size / 64)
    if (flip) {
      pen.translate(72, 0)
      pen.scale(-1, 1)
    }
    for (const path of paths) pen.fill(new Path2D(path), "evenodd")
    const { data } = pen.getImageData(0, 0, side, side)
    return Uint8Array.from({ length: side * side }, (_, at) => data[at * 4 + 3]! > 127 ? 1 : 0)
  }
  const ink = [mask([MASCOT.body], false), mask([MASCOT.legs], turned)]
  // Without the eyes: what is behind it must not look through them.
  const solid = [mask([MASCOT.body.split("M36 16")[0]!, MASCOT.bodyTone], false), mask([MASCOT.legs, MASCOT.legsTone], turned)]
  const tone = [mask([MASCOT.bodyTone], false), mask([MASCOT.legsTone], turned)]
  const cells = new Uint8Array(side * side)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const at = y * side + x
      if (ink.some((one) => one[at] === 1)) cells[at] = 1
      else if (tone.some((one) => one[at] === 1)) cells[at] = (x + y) % 2 === 0 ? 2 : 3
      else {
        near: for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const px = x + dx
            const py = y + dy
            if (px >= 0 && py >= 0 && px < side && py < side && solid.some((one) => one[py * side + px] === 1)) {
              cells[at] = 3
              break near
            }
          }
        }
      }
    }
  }
  return cells
}

/**
 * The top of the landing page: the mascot walks in out of a light made of dots, and goes on walking. Behind it trail the dots it
 * is made of. When someone picks an idea they become that app's picture, and it takes that along. It rests while nobody sees it.
 */
const hero = (node: HTMLElement) => {
  let stopped = false
  let frame = 0
  let board = makeBoard(1, 1)
  let size = 0
  let poses: ReadonlyArray<Uint8Array> = []
  let glow = new Float32Array(0)
  /** The light, once it is all there: the same for every drawing. */
  let sky: Uint32Array | null = null
  /** The picture it takes along. Null: the dots of its trail. */
  let load: ReadonlyArray<number> | null = null
  let swarm: { readonly dots: Swarm; readonly from: number; readonly to: ReadonlyArray<number> | null } | null = null
  let ink = 0
  let began = calm() ? -Infinity : clock()
  let art: string | null = null
  let seen = true
  let drawn = 0
  const still = calm()

  /** The mascot's feet are on the horizon, and there is a little water or ground in front of it. */
  const ground = () => board.height - (size > 60 ? 22 : 15)
  const middle = () => ({ x: Math.round(board.width / 2), y: Math.round(ground() - size * (28 / 64)) })
  const make = () => {
    const width = Math.max(40, Math.floor(node.clientWidth / CELL))
    const height = Math.max(40, Math.floor(node.clientHeight / CELL))
    const before = board.canvas
    board = makeBoard(width, height)
    node.prepend(board.canvas)
    before.remove()
    size = width >= 440 && height >= 96 ? 72 : 48
    poses = [mascotCells(size, false), mascotCells(size, true)]
    const { x: cx, y: cy } = middle()
    glow = new Float32Array(width * height)
    const line = ground()
    const wide = Math.min(size * 3.4, width * 0.6)
    const tall = Math.min(size * 1.7, line * 0.86)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / wide
        const at = y * width + x
        const edge = smooth(0, 10, y) * smooth(0, 24, x) * smooth(width, width - 24, x)
        if (y < line) {
          // A light that comes up behind the horizon: brightest low, gone before the top.
          const dy = (line - y) / tall
          const far = Math.sqrt(dx * dx + dy * dy)
          glow[at] = (Math.exp(-far * far * 2.6) * 0.8 + Math.exp(-far * 1.9) * 0.1 - 0.05) * edge
        }
      }
    }
    sky = null
    load = null
    swarm = null
    ink = packed(getComputedStyle(node).color)
  }

  /** What the light throws on the ground: broken lines, shorter and fewer the closer they are, and they go by. */
  const drawGround = (time: number, lit: number, plot: (x: number, y: number) => void) => {
    const { width, height } = board
    const { x: cx } = middle()
    const line = ground()
    const wide = Math.min(size * 3.4, width * 0.6)
    for (let y = line + 3, row = 1; y < height; y += 3, row++) {
      const down = (y - line) / (height - line)
      const passed = Math.floor(time * PACE * (1 + row * 0.12)) + chance(row) * 40
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / wide
        const bright = Math.exp(-dx * dx * (3 + down * 9)) * (1 - down) ** 1.2 * lit
        const piece = chance(row * 131 + Math.floor((x + passed) / (7 + row * 2)) * 17)
        if (piece < bright * 1.15 && 0.55 + bright * 0.4 > threshold(x, y)) plot(x, y)
      }
    }
  }
  /** The dots behind its back foot. They stay where they fell, so they get further away, and thin out. */
  const trailAt = (time: number): Array<number> => {
    const { x: cx } = middle()
    const line = ground()
    const cells: Array<number> = []
    for (let n = 0; n < size * 12; n++) {
      const far = (chance(n) + time * PACE / (size * 1.5)) % 1
      if (chance(n + 7000) < far * 0.92) continue
      const x = Math.round(cx - size * (0.42 + far * 1.5))
      if (chance(n + 9000) > smooth(0, 26, x)) continue
      cells.push(x, Math.round(line - 2 - chance(n + 4000) ** 1.6 * size * (0.16 + far * 0.3)))
    }
    return cells
  }

  /** The picked idea's picture, once it is here. */
  let picture: Picture | null = null
  const cellsOf = (picture: Picture): ReadonlyArray<number> => {
    const side = Math.round(size * 0.86)
    const { x: cx, y: cy } = middle()
    const left = Math.max(4, Math.round(cx - size * 0.62 - side))
    const top = ground() - side + Math.round(side * 0.04)
    const dark = lightness(ink) > 0.5
    const cells: Array<number> = []
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const from = Math.floor(y / side * picture.size) * picture.size + Math.floor(x / side * picture.size)
        if (picture.there[from]! < 0.5) continue
        const tone = clamp(dark ? picture.light[from]! * 1.15 : 1.08 - picture.light[from]!, 0.03, 0.97)
        if (tone > threshold(left + x, top + y)) cells.push(left + x, top + y)
      }
    }
    return cells
  }

  const draw = () => {
    frame = 0
    if (stopped) return
    const now = clock()
    // Drawn about as often as a paper toy moves. Dots on the move get every frame.
    if (swarm === null && now - drawn < FRAMES && drawn !== 0) return run()
    drawn = now
    const time = still ? 0 : now
    const { width, height, pixels } = board
    const { x: cx, y: cy } = middle()
    const dawn = clamp((now - began) / DAWN)
    const lit = 1 - (1 - dawn) ** 3
    if (sky !== null) pixels.set(sky)
    else {
      pixels.fill(0)
      for (let y = 0, at = 0; y < height; y++) {
        for (let x = 0; x < width; x++, at++) {
          // It opens from the middle outwards.
          const reach = Math.hypot((x - cx) / width, (y - cy) / height / 1.6)
          if (glow[at]! * clamp((lit * 1.3 - reach) * 3) > threshold(x, y)) pixels[at] = ink
        }
      }
      if (dawn === 1) sky = pixels.slice()
    }
    const plot = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < width && y < height) pixels[y * width + x] = ink }
    drawGround(time, lit, plot)
    const step = Math.floor(time / STEP)
    const lift = still || time / STEP - step < 0.5 ? 0 : 1
    const back = Math.round((1 - lit) * 30)
    if (swarm !== null && swarm.dots.draw(now - swarm.from, plot)) {
      load = swarm.to
      swarm = null
    }
    if (swarm === null) {
      if (load === null) {
        const cells = trailAt(time)
        for (let at = 0; at < cells.length; at += 2) if (chance(at) < lit) plot(cells[at]! - back, cells[at + 1]!)
      } else {
        // It hops along a moment after the feet do.
        const hop = lift === 1 && step % 2 === 0 ? 1 : 0
        for (let at = 0; at < load.length; at += 2) {
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const x = load[at]! + dx
            const y = load[at + 1]! + dy - hop
            if (x >= 0 && y >= 0 && x < width && y < height) pixels[y * width + x] = 0
          }
        }
        for (let at = 0; at < load.length; at += 2) plot(load[at]!, load[at + 1]! - hop)
      }
    }
    const side = size + 6
    const pose = poses[step % 2]
    const left = Math.round(cx - size * 0.52) - 3 - back
    const top = Math.round(cy - size / 2) - 3 - lift
    if (pose !== undefined) {
      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const cell = pose[y * side + x]!
          const px = left + x
          const py = top + y
          if (cell === 0 || px < 0 || py < 0 || px >= width || py >= height) continue
          pixels[py * width + px] = cell === 3 ? 0 : ink
        }
      }
    }
    board.show()
    if (!still) run()
  }
  const run = () => { if (frame === 0 && !stopped && seen && !document.hidden) frame = requestAnimationFrame(draw) }

  const go = (to: ReadonlyArray<number> | null) => {
    if (still) {
      load = to
      return draw()
    }
    // The trail is somewhere else by the time they land.
    const from = load ?? trailAt(clock())
    swarm = { dots: makeSwarm(from, to ?? trailAt(clock() + 0.42), { travel: 0.3, spread: 0.12, bend: 12 }), from: clock(), to }
    run()
  }
  const set = (name: string | null) => {
    if (name === art) return
    art = name
    picture = null
    if (name === null) return go(null)
    void loadPicture(name).then((loaded) => {
      if (stopped || art !== name) return
      picture = loaded
      go(loaded === null ? null : cellsOf(loaded))
    })
  }

  /** Everything again, for another size or another theme. Nothing walks in twice. */
  const again = () => {
    make()
    began = -Infinity
    if (picture !== null) load = cellsOf(picture)
    // At once, so there is never an empty frame: a phone's keyboard changes the height too.
    cancelAnimationFrame(frame)
    drawn = 0
    draw()
  }
  make()
  draw()
  let wide = node.clientWidth
  let high = node.clientHeight
  const sized = new ResizeObserver(() => {
    if (Math.abs(node.clientWidth - wide) < 1 && Math.abs(node.clientHeight - high) < 1) return
    wide = node.clientWidth
    high = node.clientHeight
    again()
  })
  sized.observe(node)
  const watching = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? true
    run()
  })
  watching.observe(node)
  document.addEventListener("visibilitychange", run)
  const themes = new MutationObserver(again)
  themes.observe(document.documentElement, { attributeFilter: ["class"] })
  return {
    set,
    stop: () => {
      stopped = true
      cancelAnimationFrame(frame)
      sized.disconnect()
      themes.disconnect()
      watching.disconnect()
      document.removeEventListener("visibilitychange", run)
      board.canvas.remove()
    }
  }
}

export const ShowHero = Mount.makeStream(
  "ShowHero",
  { args: { art: Schema.NullOr(Schema.String) } },
  (node: HTMLElement, first, changes) => Stream.callback<never>(() =>
    Effect.gen(function*() {
      const shown = yield* Effect.acquireRelease(Effect.sync(() => hero(node)), (made) => Effect.sync(made.stop))
      shown.set(first.art)
      yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => shown.set(next.art))))
    }).pipe(Effect.scoped))
)

/** Says once that something came into view. */
export const Seen = Mount.makeStream(
  "Seen",
  { args: {} },
  (node: HTMLElement) => Stream.callback<true>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const watching = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          watching.disconnect()
          Queue.offerUnsafe(queue, true)
        }, { threshold: 0.55 })
        watching.observe(node)
        return watching
      }),
      (watching) => Effect.sync(() => watching.disconnect())
    ).pipe(Effect.andThen(Effect.never), Effect.scoped))
)
