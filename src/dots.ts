import { chance, clamp } from "../shared/scene.ts"

/** One dot is this many CSS pixels wide, everywhere on the site. */
export const CELL = 2

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches

/** The seconds every card and the flight share, so a cloud looks the same wherever it is drawn. */
export const clock = () => performance.now() / 1000

let tallest = { width: 0, height: 0 }
/**
 * The window's height without a keyboard. Android makes the page shorter while one is open, and the page someone goes to from there
 * is as tall as ever: whatever is planned with the keyboard open has to know that.
 */
export const fullHeight = (): number => {
  // A computer's window that got lower stays lower.
  if (innerWidth !== tallest.width || !matchMedia("(pointer: coarse)").matches) tallest = { width: innerWidth, height: innerHeight }
  else if (innerHeight > tallest.height) tallest = { width: innerWidth, height: innerHeight }
  return tallest.height
}
if (typeof window !== "undefined") {
  fullHeight()
  addEventListener("resize", fullHeight, { passive: true })
}

/** A card's size in cells: as big as fits with room for what is under it. */
export const cardCells = (): { readonly width: number; readonly height: number } => {
  const room = Math.min((fullHeight() * 0.5) / 1.4, innerWidth - 72, 300)
  const width = Math.max(96, Math.floor(room / CELL / 2) * 2)
  return { width, height: Math.round(width * 1.4) }
}

let probe: CanvasRenderingContext2D | null | undefined
/** Any CSS colour as one pixel of an ImageData, in memory order. */
export const packed = (color: string): number => {
  probe ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })
  if (!probe) return 0xff000000
  probe.fillStyle = "#000"
  probe.fillStyle = color
  probe.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
}
export const lightness = (pixel: number) => ((pixel & 255) * 0.3 + ((pixel >> 8) & 255) * 0.59 + ((pixel >> 16) & 255) * 0.11) / 255

export interface Board {
  readonly canvas: HTMLCanvasElement
  readonly width: number
  readonly height: number
  readonly pixels: Uint32Array
  readonly show: () => void
}
/** A canvas with one pixel for each cell, scaled up by CSS. */
export const makeBoard = (width: number, height: number): Board => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height })
  canvas.className = "dots"
  canvas.setAttribute("aria-hidden", "true")
  const context = canvas.getContext("2d")!
  const image = context.createImageData(width, height)
  return { canvas, width, height, pixels: new Uint32Array(image.data.buffer), show: () => context.putImageData(image, 0, 0) }
}

/** Cells as x, y pairs. */
export type Cells = ReadonlyArray<number>

export interface Swarm {
  /** Draws every dot where it is `elapsed` seconds after the start. True once all have landed. */
  readonly draw: (elapsed: number, plot: (x: number, y: number) => void) => boolean
  readonly seconds: number
}

const easeInOut = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

/**
 * Which dot of one shape goes to which place of another, when it leaves and on what bow. Neighbours leave and arrive together, so
 * it reads as one body and not as noise. When one shape has more dots, some of them split or meet on the way.
 */
export const pairDots = (from: Cells, to: Cells, options: { readonly travel: number; readonly spread: number; readonly bend: number }) => {
  const order = (cells: Cells, seed: number) =>
    Array.from({ length: cells.length / 2 }, (_, at) => at).map((at) => {
      const x = cells[at * 2]!
      const y = cells[at * 2 + 1]!
      return { x, y, rank: Math.floor((y + chance(at + seed) * 9) / 9) * 4096 + x + chance(at * 3 + seed) * 22 }
    }).sort((a, b) => a.rank - b.rank)
  const start = order(from, 11)
  const end = order(to, 77)
  const count = start.length === 0 || end.length === 0 ? 0 : Math.max(start.length, end.length)
  const fromX = new Float32Array(count)
  const fromY = new Float32Array(count)
  const toX = new Float32Array(count)
  const toY = new Float32Array(count)
  const wait = new Float32Array(count)
  const bendX = new Float32Array(count)
  const bendY = new Float32Array(count)
  for (let at = 0; at < count; at++) {
    const a = start[Math.floor((at * start.length) / count)]!
    const b = end[Math.floor((at * end.length) / count)]!
    fromX[at] = a.x
    fromY[at] = a.y
    toX[at] = b.x
    toY[at] = b.y
    const drift = Math.sin(a.x * 0.045 + a.y * 0.03) * 0.5 + 0.5
    wait[at] = (drift * 0.7 + chance(at) * 0.3) * options.spread
    const turn = Math.sin(a.x * 0.021 - a.y * 0.034 + 1) * 3.1 + chance(at + 5) * 0.9
    const reach = options.bend * (0.45 + chance(at + 9) * 0.75)
    bendX[at] = Math.cos(turn) * reach
    bendY[at] = Math.sin(turn) * reach
  }
  return { count, fromX, fromY, toX, toY, wait, bendX, bendY }
}

/** Moves the dots of one shape to the places of another. */
export const makeSwarm = (from: Cells, to: Cells, options: { readonly travel: number; readonly spread: number; readonly bend: number }): Swarm => {
  const { count, fromX, fromY, toX, toY, wait, bendX, bendY } = pairDots(from, to, options)
  const seconds = options.travel + options.spread
  return {
    seconds,
    draw: (elapsed, plot) => {
      for (let at = 0; at < count; at++) {
        const t = clamp((elapsed - wait[at]!) / options.travel)
        const p = easeInOut(t)
        const arc = Math.sin(Math.PI * p)
        plot(
          Math.round(fromX[at]! + (toX[at]! - fromX[at]!) * p + bendX[at]! * arc),
          Math.round(fromY[at]! + (toY[at]! - fromY[at]!) * p + bendY[at]! * arc)
        )
      }
      return elapsed >= seconds
    }
  }
}
