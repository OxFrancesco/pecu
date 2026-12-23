import { makeScene, type Scene, threshold } from "../shared/scene.ts"
import { calm, cardCells, CELL, clock, lightness, makeBoard, makeSwarm, packed } from "./dots.ts"
import { loadAssets } from "./RunApp.ts"

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The words in a field, as the cells they cover on a board over the whole window. */
const wordCells = (field: HTMLTextAreaElement, width: number, height: number): Array<number> => {
  const style = getComputedStyle(field)
  const box = field.getBoundingClientRect()
  // The same text in a plain box wraps the same way, and unlike a field it says where each word is.
  const copy = document.createElement("div")
  copy.textContent = field.value
  copy.style.cssText = `position:fixed;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;box-sizing:border-box;left:${box.left}px;top:${box.top - field.scrollTop}px;width:${box.width}px;padding:${style.padding};font:${style.font};letter-spacing:${style.letterSpacing};line-height:${style.lineHeight}`
  document.body.append(copy)
  const canvas = Object.assign(document.createElement("canvas"), { width, height })
  const context = canvas.getContext("2d", { willReadFrequently: true })!
  context.scale(1 / CELL, 1 / CELL)
  context.font = `600 ${style.fontSize} ${style.fontFamily}`
  context.textBaseline = "middle"
  const text = copy.firstChild
  if (text !== null) {
    for (const word of field.value.matchAll(/\S+/g)) {
      const range = document.createRange()
      range.setStart(text, word.index)
      range.setEnd(text, word.index + word[0].length)
      const place = range.getClientRects()[0]
      if (place !== undefined && place.top >= box.top - 4 && place.bottom <= box.bottom + 4) context.fillText(word[0], place.left, place.top + place.height / 2)
    }
  }
  copy.remove()
  const { data } = context.getImageData(0, 0, width, height)
  const cells: Array<number> = []
  for (let at = 0; at < width * height; at++) if (data[at * 4 + 3]! > 105) cells.push(at % width, Math.floor(at / width))
  return cells
}

/** Where the card will stand: the page that comes next puts it there. */
export const cardPlace = (): Box => {
  const { width, height } = cardCells()
  return { left: Math.round((innerWidth - width * CELL) / 2 / CELL) * CELL, top: 72, width: width * CELL, height: height * CELL }
}

const TRAVEL = 0.72
const SPREAD = 0.3

/** The scene the dots fly to, made while someone types: a browser runs new code slowly, and the first frame can't wait. */
let ready: { readonly scene: Scene; readonly width: number; readonly height: number } | null = null
const sceneFor = (width: number, height: number): Scene => {
  if (ready?.width !== width || ready.height !== height) ready = { scene: makeScene(width, height, { words: true }), width, height }
  return ready.scene
}
let warm = false
/** Runs everything the flight needs a few times, in spare moments, and fetches what comes after it. */
export const warmUp = (): void => {
  if (warm || calm()) return
  warm = true
  const { width, height } = cardCells()
  const tones = new Float32Array(width * height)
  const dots = (count: number) => Array.from({ length: count * 2 }, (_, at) => (at * 37) % 160)
  const jobs: Array<() => void> = [
    () => void loadAssets().catch(() => undefined),
    ...Array.from({ length: 6 }, (_, at) => () => sceneFor(width, height).tones(tones, { time: at, dark: true, formed: 0, printed: 0, sinceReady: null, slip: 0, taps: [] })),
    ...Array.from({ length: 3 }, (_, at) => () => void makeSwarm(dots(900), dots(2600), { travel: 0.7, spread: 0.3, bend: 26 }).draw(at * 0.3, () => undefined))
  ]
  const spare = (work: () => void) => typeof requestIdleCallback === "function" ? requestIdleCallback(work, { timeout: 1500 }) : setTimeout(work, 60)
  const next = () => {
    jobs.shift()?.()
    if (jobs.length > 0) spare(next)
  }
  spare(next)
}

interface Flight {
  /** The card is on the page, at this place. Resolves when the dots are on it. */
  readonly land: (place: Box) => Promise<void>
  /** It didn't go through: the words come back. */
  readonly cancel: () => void
}
let flying: Flight | null = null

/** What was asked for lifts off the page as dots, and the field it was written in becomes the card. */
export const takeOff = (field: HTMLTextAreaElement, frame: HTMLElement): void => {
  if (calm() || flying !== null) return
  const width = Math.ceil(innerWidth / CELL)
  const height = Math.ceil(innerHeight / CELL)
  const words = wordCells(field, width, height)
  if (words.length === 0) return
  const board = makeBoard(width, height)
  board.canvas.classList.add("flight")
  board.canvas.style.width = `${width * CELL}px`
  board.canvas.style.height = `${height * CELL}px`

  const style = getComputedStyle(document.documentElement)
  const probe = document.createElement("div")
  probe.className = "pass"
  document.body.append(probe)
  const passStyle = getComputedStyle(probe)
  const cardInk = packed(passStyle.color)
  const cardPaper = packed(passStyle.backgroundColor)
  const cardLine = packed(passStyle.borderTopColor)
  probe.remove()
  const pageInk = packed(style.getPropertyValue("--foreground"))
  const pagePaper = packed(style.getPropertyValue("--card"))
  const pageLine = packed(style.getPropertyValue("--input"))
  const dark = lightness(cardInk) > lightness(cardPaper)

  let start = clock()
  const cells = cardCells()
  const scene = sceneFor(cells.width, cells.height)
  const tones = new Float32Array(cells.width * cells.height)
  const cloud = (time: number, plot: (x: number, y: number) => void) => {
    scene.tones(tones, { time, dark, formed: 0, printed: 0, sinceReady: null, slip: 0, taps: [] })
    for (let y = 0, i = 0; y < cells.height; y++) for (let x = 0; x < cells.width; x++, i++) if (tones[i]! > threshold(x, y)) plot(x, y)
  }
  const from = frame.getBoundingClientRect()
  let to = cardPlace()
  const target: Array<number> = []
  cloud(start + TRAVEL + SPREAD, (x, y) => target.push(x + to.left / CELL, y + to.top / CELL))
  const swarm = makeSwarm(words, target, { travel: TRAVEL, spread: SPREAD, bend: 26 })

  document.body.append(board.canvas)
  document.documentElement.dataset.flight = ""
  // Getting here took a moment. The flight begins now, so nothing is skipped.
  start = clock()
  const landed: Array<() => void> = []
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    flying = null
    delete document.documentElement.dataset.flight
    board.canvas.remove()
    for (const tell of landed) tell()
  }

  const paint = () => {
    if (ended) return
    const now = clock()
    const elapsed = now - start
    // The field turns into the card while the words are in the air.
    const t = Math.min(1, elapsed / 0.62)
    const p = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
    const between = (a: number, b: number) => Math.round((a + (b - a) * p) / CELL)
    const box = { left: between(from.left, to.left), top: between(from.top, to.top), width: between(from.width, to.width), height: between(from.height, to.height) }
    const { pixels } = board
    pixels.fill(0)
    // The new colour spreads from the middle, so a white field becomes a black card without a blink.
    const reach = Math.max(0, p * 1.5 - 0.35) * Math.hypot(box.width, box.height) * 0.6
    const midX = box.left + box.width / 2
    const midY = box.top + box.height / 2
    const changed = (x: number, y: number) => Math.hypot(x - midX, y - midY) < reach
    const corner = 7
    for (let y = 0; y < box.height; y++) {
      const edge = Math.min(y, box.height - 1 - y)
      const inset = edge < corner ? Math.round(corner - Math.sqrt(corner * corner - (corner - edge - 0.5) ** 2)) : 0
      const py = box.top + y
      if (py < 0 || py >= height) continue
      for (let x = inset; x < box.width - inset; x++) {
        const px = box.left + x
        if (px < 0 || px >= width) continue
        const line = edge === 0 || x === inset || x === box.width - 1 - inset
        const isNew = changed(px, py)
        pixels[py * width + px] = line ? (isNew ? cardLine : pageLine) : isNew ? cardPaper : pagePaper
      }
    }
    const plot = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return
      const inside = x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height
      pixels[y * width + x] = inside && changed(x, y) ? cardInk : pageInk
    }
    const there = elapsed >= swarm.seconds
    if (there) cloud(now, (x, y) => plot(x + to.left / CELL, y + to.top / CELL))
    else swarm.draw(elapsed, plot)
    board.show()
    if (there && landed.length > 0) end()
    else if (elapsed > 12) end()
    else requestAnimationFrame(paint)
  }
  paint()

  flying = {
    land: (place) =>
      new Promise((resolve) => {
        // A DOMRect has no fields of its own to spread.
        to = { left: Math.round(place.left / CELL) * CELL, top: Math.round(place.top / CELL) * CELL, width: place.width, height: place.height }
        landed.push(resolve)
      }),
    cancel: end
  }
}

export const cancelFlight = () => flying?.cancel()
/** Resolves once nothing is in the air. False when nothing was. */
export const landFlight = async (node: HTMLElement): Promise<boolean> => {
  if (flying === null) return false
  await flying.land(node.getBoundingClientRect())
  return true
}
