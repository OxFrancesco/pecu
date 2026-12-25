import { calm, cardCells, CELL, fullHeight, packed } from "./dots.ts"
import { type Box, type Colours, type FromFlight, type ToFlight } from "./flight-plan.ts"
import { loadAssets } from "./RunApp.ts"

/** The words in a field, as the cells of the window they cover. */
const wordCells = (field: HTMLTextAreaElement): Array<number> => {
  const style = getComputedStyle(field)
  const box = field.getBoundingClientRect()
  // The same text in a plain box wraps the same way, and unlike a field it says where each word is.
  const copy = document.createElement("div")
  copy.textContent = field.value
  copy.style.cssText = `position:fixed;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;box-sizing:border-box;left:${box.left}px;top:${box.top - field.scrollTop}px;width:${box.width}px;padding:${style.padding};font:${style.font};letter-spacing:${style.letterSpacing};line-height:${style.lineHeight}`
  document.body.append(copy)
  const [left, top] = [Math.floor(box.left / CELL), Math.floor(box.top / CELL)]
  const [width, height] = [Math.max(1, Math.ceil(box.width / CELL) + 1), Math.max(1, Math.ceil(box.height / CELL) + 1)]
  const context = Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true })!
  context.setTransform(1 / CELL, 0, 0, 1 / CELL, -left, -top)
  // Bolder, or thin strokes get lost between the dots. Each word still takes the room it has.
  context.font = `550 ${style.fontSize} ${style.fontFamily}`
  context.textBaseline = "middle"
  const text = copy.firstChild
  if (text !== null) {
    const range = document.createRange()
    for (const word of field.value.matchAll(/\S+/g)) {
      range.setStart(text, word.index)
      range.setEnd(text, word.index + word[0].length)
      const place = range.getClientRects()[0]
      if (place !== undefined && place.top >= box.top - 4 && place.bottom <= box.bottom + 4) context.fillText(word[0], place.left, place.top + place.height / 2, place.width)
    }
  }
  copy.remove()
  const { data } = context.getImageData(0, 0, width, height)
  const cells: Array<number> = []
  for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) if (data[i]! > 88) cells.push(left + x, top + y)
  return cells
}

/** Where the card will stand: the page that comes next puts it there. */
export const cardPlace = (): Box => {
  const { width, height } = cardCells()
  return { left: Math.round((innerWidth - width * CELL) / 2 / CELL) * CELL, top: 72, width: width * CELL, height: height * CELL }
}

const four = (pixel: number) => [(pixel & 255) / 255, ((pixel >> 8) & 255) / 255, ((pixel >> 16) & 255) / 255, 1] as const
const coloursNow = (): Colours => {
  const page = getComputedStyle(document.documentElement)
  const probe = Object.assign(document.createElement("div"), { className: "pass" })
  document.body.append(probe)
  const card = getComputedStyle(probe)
  const of = (colour: string) => four(packed(colour))
  const colours = {
    pageInk: of(page.getPropertyValue("--foreground")), pagePaper: of(page.getPropertyValue("--card")), pageLine: of(page.getPropertyValue("--input")),
    cardInk: of(card.color), cardPaper: of(card.backgroundColor), cardLine: of(card.borderTopColor)
  }
  probe.remove()
  return colours
}

/** The whole window, as high as it is without a keyboard. A phone turned with its keyboard open doesn't know that yet: the card fits at least. */
const sky = () => {
  const { top, height } = cardPlace()
  return { width: innerWidth, height: Math.max(fullHeight(), top + height + 2) }
}
const cover = (canvas: HTMLCanvasElement, { width, height } = sky()) => Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` })

interface Stage {
  readonly canvas: HTMLCanvasElement
  readonly tell: (message: ToFlight, give?: Array<Transferable>) => void
  hear: (message: FromFlight) => void
  readonly close: () => void
}
let stage: Stage | null = null
/** How often in a row it couldn't. A browser that never can isn't asked at every letter. */
let refusals = 0
/** The thread that draws the flight. With time to `rehearse`, everything it needs is made ahead. */
const openStage = (rehearse: boolean): Stage | null => {
  if (stage !== null) return stage
  if (refusals > 2) return null
  const canvas = document.createElement("canvas")
  if (typeof Worker === "undefined" || !("transferControlToOffscreen" in canvas)) return null
  canvas.className = "flight"
  canvas.setAttribute("aria-hidden", "true")
  let worker: Worker
  try {
    worker = new Worker(new URL("./flight.worker.ts", import.meta.url), { type: "module" })
  } catch {
    return null
  }
  const made: Stage = {
    canvas,
    tell: (message, give = []) => worker.postMessage(message, give),
    hear: () => undefined,
    close: () => {
      worker.terminate()
      canvas.remove()
      if (stage === made) stage = null
    }
  }
  const say = (message: FromFlight) => {
    refusals = message.kind === "off" ? refusals + 1 : 0
    if (message.kind === "off") made.close()
    made.hear(message)
  }
  worker.onmessage = ({ data }: MessageEvent<FromFlight>) => say(data)
  worker.onerror = () => say({ kind: "off" })
  const offscreen = canvas.transferControlToOffscreen()
  // On the page before it is needed, empty: a browser only shows what the other thread draws once the page has taken it up, and the
  // page is busiest right after the press.
  cover(canvas)
  document.body.append(canvas)
  const { width, height } = cardCells()
  made.tell({ kind: "warm", canvas: offscreen, cells: [width, height], rehearse }, [offscreen])
  return stage = made
}

let dropWarmUp: (() => void) | null = null
/** Gets everything for the flight ready while someone types, and fetches what comes after it. */
export const warmUp = (): void => {
  if (stage !== null || dropWarmUp !== null || calm()) return
  const work = () => {
    dropWarmUp = null
    if (!document.hidden) openStage(true)
    void loadAssets().catch(() => undefined)
  }
  if (typeof requestIdleCallback === "function") {
    const asked = requestIdleCallback(work, { timeout: 1500 })
    dropWarmUp = () => cancelIdleCallback(asked)
  } else {
    const asked = setTimeout(work, 60)
    dropWarmUp = () => clearTimeout(asked)
  }
}
/** One that hasn't begun must not make a stage on a page that has no use for it any more. */
const notNow = () => {
  dropWarmUp?.()
  dropWarmUp = null
}

interface Flight {
  /** The card is on the page, at this place. Resolves when the dots are on it. False when they never will be. */
  readonly land: (place: Box) => Promise<boolean>
  readonly end: () => void
}
let flying: Flight | null = null

/** What was asked for lifts off the page as dots, and the field it was written in becomes the card. */
export const takeOff = (field: HTMLTextAreaElement, frame: HTMLElement): void => {
  if (calm() || flying !== null) return
  notNow()
  const words = wordCells(field)
  const open = words.length === 0 ? null : openStage(false)
  if (open === null) return
  const { left, top, width, height } = frame.getBoundingClientRect()
  const cells = cardCells()
  const to = cardPlace()
  const over = sky()
  cover(open.canvas, over)

  let down: "waiting" | "yes" | "no" = "waiting"
  const waiting: Array<(landed: boolean) => void> = []
  const settle = (how: "yes" | "no") => {
    if (down !== "waiting") return
    down = how
    delete document.documentElement.dataset.flight
    for (const tell of waiting.splice(0)) tell(how === "yes")
  }
  const end = () => {
    clearTimeout(late)
    removeEventListener("resize", turned)
    settle("no")
    open.close()
    if (flying === flight) flying = null
  }
  // The card has another place and size in another window. A phone's keyboard that goes away leaves both as they are.
  const turned = () => {
    const now = cardPlace()
    if (innerWidth !== over.width || now.left !== to.left || now.width !== to.width) end()
  }
  addEventListener("resize", turned, { passive: true })
  // A page that is still here a moment later goes on without it.
  const late = setTimeout(end, 700)
  open.hear = (message) => {
    if (message.kind === "off") return end()
    if (message.kind === "down") {
      document.documentElement.dataset.flew = `${message.frames} pictures, longest wait ${message.longest} ms`
      return settle("yes")
    }
    clearTimeout(late)
    // The field goes only once its picture is there.
    if (down === "waiting") document.documentElement.dataset.flight = ""
  }
  const flight: Flight = {
    land: (place) => {
      open.tell({ kind: "land", box: { left: place.left, top: place.top, width: place.width, height: place.height } })
      return down === "waiting" ? new Promise((resolve) => { waiting.push(resolve) }) : Promise.resolve(down === "yes")
    },
    end
  }
  flying = flight
  open.tell({
    kind: "go", words, from: { left, top, width, height }, to, cells: [cells.width, cells.height], ...over,
    // More than two and a half dots to a pixel can't be seen, and costs the chip a lot.
    dense: Math.min(devicePixelRatio || 1, 2.625), colours: coloursNow(), origin: performance.timeOrigin
  })
}

export const cancelFlight = () => flying?.end()
/** The site shows another page. Only an app's page has a card to fly to, and what was made ahead for a flight that never came can go. */
export const arrivedAt = (page: "app" | "other"): void => {
  if (flying !== null && page === "app") return
  notNow()
  flying?.end()
  stage?.close()
}
// A phone may take the drawing away from a page nobody looks at.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { 
  if (!document.hidden || flying !== null) return
  notNow()
  stage?.close()
})
/** Whether something is in the air. */
export const inFlight = () => flying !== null
/** Resolves once nothing is in the air, with the way to take the flight's own picture off the card. Null when nothing came. */
export const landFlight = async (node: HTMLElement): Promise<(() => void) | null> => {
  const flight = flying
  if (flight === null || !await flight.land(node.getBoundingClientRect())) return null
  return flight.end
}
