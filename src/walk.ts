import { MASCOT } from "../shared/logo.ts"
import { chance, clamp, smooth, threshold } from "../shared/scene.ts"

// How the mascot walks, and what goes by. Everything here depends only on the place in the loop, and the end of the loop is
// its start: each part goes round a whole number of times. src/paint-canvas.ts and src/paint-gpu.ts both draw this, and
// src/shaders has the same sums for the ground and the dots. A change here is a change there.

/** Seconds, and half steps in them. */
export const LOOP = 16
const STEPS = 20
/** What the standing foot moves back in half a step, in the mascot's own units. The ground does the same, so it never slips. */
export const REACH = 42
/** How often a dot of the trail falls and is gone in one loop. */
export const TRAILS = 9

/** The top of the landing page, measured in cells. */
export interface Scene {
  readonly width: number
  readonly height: number
  /** The mascot's size, and where it stands. */
  readonly size: number
  readonly line: number
  readonly cx: number
  readonly cy: number
  /** How far the light reaches. */
  readonly wide: number
  readonly tall: number
  /** What the ground passes in one loop. */
  readonly round: number
}
export const sceneOf = (width: number, height: number): Scene => {
  const size = width >= 440 && height >= 96 ? 72 : 48
  const line = height - (size > 60 ? 22 : 15)
  return {
    width, height, size, line, cx: Math.round(width / 2), cy: Math.round(line - size * (28 / 64)),
    wide: Math.min(size * 3.4, width * 0.6), tall: Math.min(size * 1.7, line * 0.86), round: STEPS * REACH * size / 64
  }
}

/** Whole walking cycles at a place in the loop. */
export const cyclesAt = (place: number) => place * STEPS / 2
/** How much it comes up between two steps, in its own units. */
export const liftAt = (cycle: number) => 0.7 * (1 - Math.cos(4 * Math.PI * cycle))

// The mascot as nine shapes of four corners: two feet, two shins, the body's two parts, its fold and two eyes.

type Shape = ReadonlyArray<number>
/** Which of the nine are ink, which are the lighter tone, and which are the paper that looks through. */
export const TONES = [0, 1, 6] as const
export const INKS = [2, 3, 4, 5] as const
export const EYES = [7, 8] as const
export const SHAPES = 9

// Where a foot is: set down in front, about to leave behind, folded back, folded forward. From the logo's own two halves.
const DOWN: Shape = [42, 50, 62, 50, 62, 60, 52, 60]
const LEAVING: Shape = [10, 50, 30, 50, 20, 60, 10, 60]
const BACK: Shape = [4, 38, 32, 38, 22, 48, 4, 48]
const FRONT: Shape = [40, 38, 68, 38, 68, 48, 50, 48]
/** The shin of each: its left side and its length. */
const SHIN: ReadonlyArray<Shape> = [[40, 10], [20, 10], [20, 0], [40, 0]]
const AT = [0.5, 0.62, 0.88, 1] as const

/** Along the ground for half a cycle, and through the air for the other half, without a corner in between. */
const along = (u: number, down: number, leaving: number, back: number, front: number): number => {
  const slope = (leaving - down) / 0.5
  if (u < 0.5) return down + slope * u
  const values = [leaving, back, front, down]
  const slopes = [slope, (front - leaving) / (AT[2] - AT[0]), (down - back) / (AT[3] - AT[1]), slope]
  const n = u < AT[1] ? 0 : u < AT[2] ? 1 : 2
  const long = AT[n + 1]! - AT[n]!
  const t = (u - AT[n]!) / long
  const [t2, t3] = [t * t, t * t * t]
  return (2 * t3 - 3 * t2 + 1) * values[n]! + (t3 - 2 * t2 + t) * long * slopes[n]! + (3 * t2 - 2 * t3) * values[n + 1]! + (t3 - t2) * long * slopes[n + 1]!
}

export interface Pose {
  readonly cycle: number
  /** 1 standing, 0 a folded card without legs. */
  readonly up: number
  /** 1 looks right, -1 left, and in between it turns like a page. */
  readonly turn: number
}
/** The corners of all nine, x and y after each other, in units of the logo's 64. A shape with nothing to show is far away. */
export const shapesAt = ({ cycle, up, turn }: Pose, out: Float32Array<ArrayBuffer> = new Float32Array(SHAPES * 8)): Float32Array<ArrayBuffer> => {
  const lift = liftAt(cycle)
  let at = 0
  const put = (corners: Shape, there: boolean) => {
    for (let n = 0; n < 8; n += 2) {
      const y = corners[n + 1]!
      // The body comes up all the way, a foot on the ground not at all. Sitting down, the legs fold away under it.
      const raised = y - lift * clamp((60 - y) / 22)
      out[at++] = there ? 36 + (corners[n]! - 36) * turn : -900
      out[at++] = there ? (raised <= 36 ? raised : 36 + (raised - 36) * up) + (1 - up) * 24 : -900
    }
  }
  const legs = [cycle, cycle + 0.5].map((one) => one - Math.floor(one))
  for (const u of legs) put(DOWN.map((down, n) => n % 2 === 0 ? along(u, down, LEAVING[n]!, BACK[n]!, FRONT[n]!) : Math.max(38, along(u, down, LEAVING[n]!, BACK[n]!, FRONT[n]!))), up > 0.04)
  for (const u of legs) {
    const [x, long] = [0, 1].map((n) => along(u, SHIN[0]![n]!, SHIN[1]![n]!, SHIN[2]![n]!, SHIN[3]![n]!)) as [number, number]
    const end = 38 + clamp(long, 0, 10)
    put([x, 38, x + 12, 38, x + 12, end, x, end], up > 0.04 && end > 38.3)
  }
  put([34, 4, 52, 4, 52, 36, 34, 36], true)
  put([20, 18, 35, 18, 35, 36, 20, 36], true)
  put([22, 16, 32, 6, 32, 16, 32, 16], true)
  for (const x of [36, 44]) put([x, 20 - 4 * up, x + 4, 20 - 4 * up, x + 4, 20 + 4 * up, x, 20 + 4 * up], up > 0.04)
  return out
}
if (!MASCOT.body.startsWith("M34 4L52 4L52 36L20 36L20 18")) throw new Error("The mascot has another shape than src/walk.ts folds")

// The light, the ground and the trail.

/** How bright the light is in one cell, once it is all there. */
export const glowAt = (scene: Scene, x: number, y: number): number => {
  if (y >= scene.line) return 0
  // It comes up behind the horizon: brightest low, gone before the top.
  const far = Math.hypot((x - scene.cx) / scene.wide, (scene.line - y) / scene.tall)
  return (Math.exp(-far * far * 2.6) * 0.8 + Math.exp(-far * 1.9) * 0.1 - 0.05) * smooth(0, 10, y) * smooth(0, 24, x) * smooth(0, 24, scene.width - x)
}
/** The light opens from the middle outwards. */
export const opened = (scene: Scene, x: number, y: number, lit: number): number =>
  clamp((lit * 1.3 - Math.hypot((x - scene.cx) / scene.width, (y - scene.cy) / scene.height / 1.6)) * 3)

/** What the light throws on the ground: broken lines that go by, the closer ones faster. Every dot keeps its place on them. */
export const ground = (scene: Scene, place: number, lit: number, dot: (x: number, y: number) => void) => {
  for (let y = scene.line + 3, row = 1; y < scene.height; y += 3, row++) {
    const down = (y - scene.line) / (scene.height - scene.line)
    const round = Math.round(scene.round * (1 + row * 0.12))
    const passed = place * round
    const piece = 7 + row * 2
    for (let n = Math.floor(passed); n < passed + scene.width; n++) {
      const x = n - passed
      const dx = (x + 0.5 - scene.cx) / scene.wide
      const bright = Math.exp(-dx * dx * (3 + down * 9)) * (1 - down) ** 1.2 * lit
      if (bright < 0.01) continue
      const mine = n % round
      if (chance(row * 131 + Math.floor(mine / piece) * 17) < bright * 1.15 && 0.55 + bright * 0.4 > threshold(mine, y)) dot(x, y)
    }
  }
}

/** How many dots fall behind it. */
export const trailCount = (scene: Scene) => scene.size * 12
/** One of them: they stay where they fell on the ground, thin out, and are gone before they fall again. */
export const trailAt = (scene: Scene, n: number, place: number): readonly [x: number, y: number, size: number] => {
  const long = scene.round / TRAILS
  const from = Math.floor(chance(n) * long) + place * scene.round
  const past = from - Math.floor(from / long) * long
  const far = past / long
  const x = Math.round(scene.cx - scene.size * 0.4) - past
  return [x, Math.round(scene.line - 2 - chance(n + 4000) ** 1.6 * scene.size * 0.3) - far * chance(n + 6000) * scene.size * 0.12,
    clamp(far * 30) * clamp((chance(n + 7000) - far) * 10) * (chance(n + 9000) <= smooth(0, 26, x) ? 1 : 0)]
}

// The dots of the trail and the ones of a picked idea's picture are the same dots, on their way or arrived.

/** Four numbers for each dot: from x, y and to x, y. A negative x is a dot of the trail, with its number in y. */
export type Dots = Float32Array
export const TRAVEL = 0.3
export const SPREAD = 0.12
const BEND = 12

export const trailOnly = (scene: Scene): Dots => {
  const dots = new Float32Array(trailCount(scene) * 4)
  for (let n = 0; n < dots.length / 4; n++) dots.set([-1, n, -1, n], n * 4)
  return dots
}
/** Neighbours travel together, so it reads as one body and not as noise. Null is the trail. */
export const between = (scene: Scene, from: ReadonlyArray<number> | null, to: ReadonlyArray<number> | null, place: number): Dots => {
  const order = (cells: ReadonlyArray<number> | null, seed: number) =>
    Array.from({ length: cells === null ? trailCount(scene) : cells.length / 2 }, (_, n) => {
      const [x, y] = cells === null ? trailAt(scene, n, place) : [cells[n * 2]!, cells[n * 2 + 1]!]
      return { x: cells === null ? -1 : x, y: cells === null ? n : y, rank: Math.floor((y + chance(n + seed) * 9) / 9) * 4096 + x + chance(n * 3 + seed) * 22 }
    }).sort((a, b) => a.rank - b.rank)
  const [start, end] = [order(from, 11), order(to, 77)]
  const count = Math.max(start.length, end.length)
  const dots = new Float32Array(count * 4)
  for (let n = 0; n < count; n++) {
    const a = start[Math.floor(n * start.length / count)]!
    const b = end[Math.floor(n * end.length / count)]!
    dots.set([a.x, a.y, b.x, b.y], n * 4)
  }
  return dots
}
/** Where one dot is, `since` seconds after they left. */
export const dotAt = (scene: Scene, dots: Dots, n: number, since: number, place: number, hop: number): readonly [x: number, y: number, size: number] => {
  const [ax, ay, bx, by] = [dots[n * 4]!, dots[n * 4 + 1]!, dots[n * 4 + 2]!, dots[n * 4 + 3]!]
  const spot = (x: number, y: number) => x < 0 ? trailAt(scene, y, place) : [x, y - hop, 1] as const
  if (since >= TRAVEL + SPREAD) return spot(bx, by)
  const [hx, hy] = ax < 0 ? [bx, by] : [ax, ay]
  const drift = Math.sin(hx * 0.045 + hy * 0.03) * 0.5 + 0.5
  const t = clamp((since - (drift * 0.7 + chance(n) * 0.3) * SPREAD) / TRAVEL)
  const gone = t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2
  const turn = Math.sin(hx * 0.021 - hy * 0.034 + 1) * 3.1 + chance(n + 5) * 0.9
  const bend = Math.sin(Math.PI * gone) * BEND * (0.45 + chance(n + 9) * 0.75)
  const [a, b] = [spot(ax, ay), spot(bx, by)]
  return [a[0] + (b[0] - a[0]) * gone + Math.cos(turn) * bend, a[1] + (b[1] - a[1]) * gone + Math.sin(turn) * bend, a[2] + (b[2] - a[2]) * gone]
}

/** Everything one drawing of the top of the page needs. */
export interface Shot {
  /** From 0 to 1 through the loop. */
  readonly place: number
  /** From 0 to 1 while it gets light, once. */
  readonly lit: number
  /** Seconds since the dots left for where they are going. */
  readonly since: number
  /** Whether they are going to a picture. */
  readonly carries: boolean
}
/** The picture it takes along comes up a moment after the steps do. */
export const hopAt = (place: number) => Math.max(0, Math.sin(4 * Math.PI * cyclesAt(place) - 0.8))
/** Bare ground around each dot of a picture that has arrived, in cells. */
export const bareAt = ({ carries, since }: Shot) => carries ? clamp((since - TRAVEL - SPREAD) / 0.1) * 2 : 0
/** Where the mascot's own 0, 0 is, in cells. It walks in from the left while it gets light. */
export const cornerAt = (scene: Scene, lit: number) => ({ x: scene.cx - Math.round(scene.size * 0.52) - (1 - lit) * 30, y: scene.line - scene.size * 60 / 64 })

// The small ones further down the page.

export interface Turn {
  /** Where its middle is, in CSS pixels. */
  readonly x: number
  readonly pose: Pose
  /** How far off the ground, in CSS pixels. */
  readonly off?: number
}
/** Away from one place and still again at the other, at an even pace in between. */
const stroll = (k: number) => {
  const soft = 0.14
  const t = clamp(k)
  const top = 1 / (1 - soft)
  return t < soft ? top * t * t / (2 * soft) : t > 1 - soft ? 1 - top * (1 - t) ** 2 / (2 * soft) : top * (t - soft / 2)
}
const facing = (k: number) => Math.cos(Math.PI * smooth(0, 1, k))
/** Whole cycles for a way of so many pixels, so that it stops the way it started. */
const cyclesFor = (way: number, unit: number) => Math.max(1, Math.round(way / (REACH * 2 * unit)))

/** Over to the second screen, a look around, and back. */
export const CROSSING = 10
export const crossing = (time: number, width: number, unit: number): Turn => {
  const [from, way] = [width * 0.25, width * 0.5]
  const cycles = cyclesFor(way, unit)
  const long = cycles * 0.6
  const over = stroll((time - 0.1) / long)
  const back = stroll((time - 5.1) / long)
  return {
    x: from + way * (over - back),
    pose: { cycle: cycles * (over + back), up: 1, turn: time < 5 ? facing((time - 4.7) / 0.3) : -facing((time - 9.7) / 0.3) }
  }
}
/** A folded card gets up, takes two steps, comes back and sits down again. */
export const RISING = 8
export const rising = (time: number, unit: number): Turn => {
  const out = stroll((time - 1.1) / 1.3)
  const back = stroll((time - 3.3) / 1.3)
  return {
    x: 16 * unit + REACH * 2 * unit * (out - back),
    pose: {
      cycle: out + back, up: smooth(0.4, 0.85, time) * (1 - smooth(5.2, 5.65, time)),
      turn: time < 3.2 ? facing((time - 2.8) / 0.3) : -facing((time - 4.75) / 0.3)
    }
  }
}
