import { chance, threshold } from "../shared/scene.ts"
import { CELL } from "./dots.ts"
import { bareAt, cornerAt, cyclesAt, dotAt, type Dots, EYES, glowAt, ground, hopAt, INKS, opened, type Scene, shapesAt, type Shot, TONES, type Turn } from "./walk.ts"

// Draws src/walk.ts on a plain canvas, for browsers without a GPU to use and until the GPU is ready. src/paint-gpu.ts draws the
// same picture, so nobody sees one take over from the other.

export interface Colours { readonly ink: string; readonly paper: string }
export interface HeroPainter {
  readonly canvas: HTMLCanvasElement
  readonly dots: (dots: Dots) => void
  readonly draw: (shot: Shot) => void
  readonly stop: () => void
}
export interface WalkerPainter {
  readonly canvas: HTMLCanvasElement
  readonly draw: (turn: Turn) => void
  readonly stop: () => void
}

/** The canvas has a pixel for each of the screen's. */
export const makeCanvas = (width: number, height: number): HTMLCanvasElement => {
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(width * devicePixelRatio), height: Math.round(height * devicePixelRatio) })
  canvas.className = "stage"
  canvas.setAttribute("aria-hidden", "true")
  return canvas
}

const trace = (shapes: ArrayLike<number>, which: ReadonlyArray<number>): Path2D => {
  const path = new Path2D()
  for (const n of which) {
    if (shapes[n * 8]! < -800) continue
    // One shape inside another has to go round the same way, or it would cut a hole.
    const one = new Path2D()
    one.moveTo(shapes[n * 8]!, shapes[n * 8 + 1]!)
    for (let at = 2; at < 8; at += 2) one.lineTo(shapes[n * 8 + at]!, shapes[n * 8 + at + 1]!)
    one.closePath()
    path.addPath(one)
  }
  return path
}

/** Every other dot, for the lighter parts. */
const weave = (pen: CanvasRenderingContext2D, ink: string): CanvasPattern | null => {
  const tile = Object.assign(document.createElement("canvas"), { width: 2, height: 2 })
  const its = tile.getContext("2d")!
  its.fillStyle = ink
  its.fillRect(0, 0, 1, 1)
  its.fillRect(1, 1, 1, 1)
  return pen.createPattern(tile, "repeat")
}

export const heroOnCanvas = (scene: Scene, colours: Colours): HeroPainter => {
  const canvas = makeCanvas(scene.width * CELL, scene.height * CELL)
  const pen = canvas.getContext("2d")!
  const scale = CELL * devicePixelRatio
  const unit = scene.size / 64
  const tone = weave(pen, colours.ink)
  let dots: Dots = new Float32Array(0)
  const shapes = shapesAt({ cycle: 0, up: 1, turn: 1 })
  // The light doesn't move, so it is a picture of its own with one pixel for each cell.
  const sky = Object.assign(document.createElement("canvas"), { width: scene.width, height: scene.height })
  const light = sky.getContext("2d")!
  const glow = new Float32Array(scene.width * scene.height)
  for (let y = 0; y < scene.line; y++) for (let x = 0; x < scene.width; x++) glow[y * scene.width + x] = glowAt(scene, x, y)
  let skyLit = -1
  const drawSky = (lit: number) => {
    if (lit === skyLit) return
    skyLit = lit
    light.clearRect(0, 0, scene.width, scene.height)
    light.fillStyle = colours.ink
    light.beginPath()
    for (let y = 0; y < scene.line; y++) {
      let from = -1
      for (let x = 0; x <= scene.width; x++) {
        const on = x < scene.width && glow[y * scene.width + x]! * opened(scene, x, y, lit) > threshold(x, y)
        if (on && from < 0) from = x
        else if (!on && from >= 0) {
          light.rect(from, y, x - from, 1)
          from = -1
        }
      }
    }
    light.fill()
  }
  return {
    canvas,
    dots: (list) => { dots = list },
    draw: (shot) => {
      const { place, lit, since } = shot
      drawSky(lit)
      pen.setTransform(scale, 0, 0, scale, 0, 0)
      pen.fillStyle = colours.paper
      pen.fillRect(0, 0, scene.width, scene.height)
      pen.imageSmoothingEnabled = false
      pen.drawImage(sky, 0, 0)
      pen.fillStyle = colours.ink
      pen.beginPath()
      ground(scene, place, lit, (x, y) => pen.rect(x, y, 1, 1))
      pen.fill()
      const back = (1 - lit) * 30
      const hop = hopAt(place)
      const bare = bareAt(shot)
      if (bare > 0) {
        pen.fillStyle = colours.paper
        for (let n = 0; n < dots.length / 4; n++) {
          const [x, y] = dotAt(scene, dots, n, since, place, hop)
          pen.fillRect(x - back - bare, y - bare, 1 + bare * 2, 1 + bare * 2)
        }
        pen.fillStyle = colours.ink
      }
      pen.beginPath()
      for (let n = 0; n < dots.length / 4; n++) {
        const [x, y, size] = dotAt(scene, dots, n, since, place, hop)
        if (size > 0 && chance(n * 2) < lit) pen.rect(x - back + (1 - size) / 2, y + (1 - size) / 2, size, size)
      }
      pen.fill()
      const corner = cornerAt(scene, lit)
      shapesAt({ cycle: cyclesAt(place), up: 1, turn: 1 }, shapes)
      pen.setTransform(scale * unit, 0, 0, scale * unit, corner.x * scale, corner.y * scale)
      const all = trace(shapes, [...TONES, ...INKS])
      pen.fillStyle = pen.strokeStyle = colours.paper
      pen.lineWidth = 6 / unit
      pen.lineJoin = "round"
      pen.stroke(all)
      pen.fill(all)
      for (const n of TONES) {
        const from = n === 6 ? 4 : 0
        tone?.setTransform(new DOMMatrix([1 / unit, 0, 0, 1 / unit, shapes[n * 8 + from]!, shapes[n * 8 + from + 1]!]))
        pen.fillStyle = tone ?? colours.ink
        pen.fill(trace(shapes, [n]))
      }
      pen.fillStyle = colours.ink
      pen.fill(trace(shapes, INKS))
      pen.fillStyle = colours.paper
      pen.fill(trace(shapes, EYES))
    },
    stop: () => canvas.remove()
  }
}

/** `unit` is how many CSS pixels one of the mascot's own is, and its feet are on the canvas's lower edge. */
export const walkerOnCanvas = (width: number, height: number, unit: number, colours: Colours): WalkerPainter => {
  const canvas = makeCanvas(width, height)
  const pen = canvas.getContext("2d")!
  const scale = unit * devicePixelRatio
  const shapes = shapesAt({ cycle: 0, up: 1, turn: 1 })
  return {
    canvas,
    draw: ({ x, pose, off = 0 }) => {
      shapesAt(pose, shapes)
      pen.setTransform(1, 0, 0, 1, 0, 0)
      pen.clearRect(0, 0, canvas.width, canvas.height)
      pen.setTransform(scale, 0, 0, scale, x * devicePixelRatio - 36 * scale, canvas.height - 60 * scale - off * devicePixelRatio)
      pen.fillStyle = colours.ink
      pen.globalAlpha = 0.55
      for (const n of TONES) pen.fill(trace(shapes, [n]))
      pen.globalAlpha = 1
      pen.fill(trace(shapes, INKS))
      pen.fillStyle = colours.paper
      pen.fill(trace(shapes, EYES))
    },
    stop: () => canvas.remove()
  }
}
