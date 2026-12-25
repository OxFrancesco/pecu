import { clamp } from "../shared/scene.ts"
import { calm } from "./dots.ts"

/**
 * Dictation, in paper. While someone talks a strip of paper comes out next to the button and folds up as they speak: flat while
 * it is quiet, in pleats as high as they are loud. While it is written down a fold runs along it. Then it is used up from its
 * left end: each piece flies to its place in the field, and the word that was folded in it opens there.
 */

const easeOut = (t: number) => 1 - (1 - clamp(t)) ** 3
const easeInOut = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

/** Pixels between two folds, and the paper's width. */
const PLEAT = 9
const PAPER = 9
/** Pixels of paper a second. */
const FEED = 62
/** Seconds: how far apart the first and the last word leave, how long each is in the air, and how long it takes to open. */
const SPREAD = 0.5
const AIR = 0.4
const OPEN = 0.26

export type StripPhase = "recording" | "writing" | "landing"

const fit = (canvas: HTMLCanvasElement) => {
  const dense = Math.min(devicePixelRatio || 1, 3)
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (canvas.width !== Math.round(width * dense) || canvas.height !== Math.round(height * dense)) {
    canvas.width = Math.round(width * dense)
    canvas.height = Math.round(height * dense)
  }
  const pen = canvas.getContext("2d")!
  pen.setTransform(dense, 0, 0, dense, 0, 0)
  pen.clearRect(0, 0, width, height)
  return { pen, width, height }
}

export const paperStrip = (node: HTMLElement, level: () => number) => {
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  node.append(canvas)
  const still = calm()
  /** How loud it was when each fold came out, the oldest first. The strip starts flat, all the way across. */
  let folds: Array<number> = []
  let fed = 0
  let loud = 0
  let phase: StripPhase = "recording"
  let began = performance.now()
  let last = began
  /** How far its pleats stand up, 0 to 1. They lie down while it is written down. */
  let stands = 1
  /** How much of it has flown off, 0 to 1. */
  let used = 0
  let frame = 0

  const draw = () => {
    const now = performance.now()
    const passed = Math.min(0.05, (now - last) / 1000)
    last = now
    const { height, pen, width } = fit(canvas)
    if (width === 0) return
    const many = Math.ceil(width / PLEAT) + 3
    if (folds.length === 0) folds = Array.from({ length: many }, () => 0)
    if (phase === "recording") {
      // A syllable dies away instead of going out.
      loud = Math.max(level(), loud * Math.exp(-passed / 0.12))
      if (!still) fed += passed * FEED
      while (fed >= PLEAT) {
        fed -= PLEAT
        folds.push(loud)
      }
      if (folds.length > many * 2) folds.splice(0, 2 * Math.floor((folds.length - many) / 2))
    }
    const since = (now - began) / 1000
    stands += ((phase === "writing" ? 0.3 : 1) - stands) * (1 - Math.exp(-passed / 0.09))
    const out = still ? 1 : phase === "recording" ? easeOut(since / 0.45) : 1
    const run = phase === "writing" && !still ? (since * 0.85) % 1.3 - 0.15 : -1
    pen.fillStyle = getComputedStyle(canvas).color
    const room = height / 2 - PAPER - 0.5
    const middle = height / 2
    const total = folds.length
    /** A fold's place, counted from the right end, where the paper comes out. */
    const at = (back: number) => {
      const x = width - back * PLEAT - fed + PLEAT
      const p = clamp(x / width)
      const said = still ? (phase === "recording" ? loud : 0.25) : folds[total - 1 - back] ?? 0
      // It comes out flat and folds in the next few pixels.
      const folded = said * clamp((width - x) / (PLEAT * 2.5))
      const wave = run > -0.2 ? Math.max(0, 1 - Math.abs(p - run) / 0.13) : 0
      const high = Math.max(folded * stands, wave * wave * (3 - 2 * wave) * 0.85)
      // Which way it goes is the fold's own, so it doesn't turn over as the paper moves on.
      return { x, thick: PAPER / 2 * (1 + high), y: middle + ((total - 1 - back) % 2 === 0 ? -1 : 1) * high * room }
    }
    const from = width * Math.max(1 - out, used)
    pen.save()
    pen.beginPath()
    pen.rect(from, 0, width - from, height)
    pen.clip()
    for (let back = 0; back < many; back++) {
      const right = at(back)
      const left = at(back + 1)
      if (right.x < from) break
      // The side that turns away is lighter, as in the logo. Flat paper has one side.
      const turned = (total - 1 - back) % 2 === 0
      const steep = clamp(Math.abs(right.y - left.y) / 9)
      pen.globalAlpha = turned ? 1 - 0.55 * steep : 1
      pen.beginPath()
      pen.moveTo(left.x, left.y - left.thick)
      pen.lineTo(right.x + 0.6, right.y - right.thick)
      pen.lineTo(right.x + 0.6, right.y + right.thick)
      pen.lineTo(left.x, left.y + left.thick)
      pen.fill()
    }
    pen.restore()
  }
  const loop = () => {
    draw()
    frame = requestAnimationFrame(loop)
  }
  loop()
  return {
    canvas,
    set: (next: StripPhase) => {
      if (next === phase) return
      phase = next
      began = performance.now()
    },
    use: (part: number) => { used = part },
    stop: () => {
      cancelAnimationFrame(frame)
      canvas.remove()
    }
  }
}

/** Puts text at the end of a field, and tells whoever listens to it, as typing does. */
const put = (field: HTMLTextAreaElement, value: string) => {
  field.value = value
  field.dispatchEvent(new Event("input", { bubbles: true }))
}

/** What a field's text and new words are together. */
export const joined = (before: string, words: string, most: number) =>
  (before.trim() === "" ? words : `${before.trimEnd()} ${words}`).slice(0, most)

/** What decides where a field's words are. */
const LAYOUT = [
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontFeatureSettings", "fontVariationSettings", "letterSpacing", "wordSpacing", "lineHeight", "textAlign",
  "textIndent", "tabSize", "wordBreak", "overflowWrap", "paddingTop", "paddingBottom", "paddingLeft", "direction"
] as const

/** The new text in words, each with what sticks to it. Not every language puts spaces between them. */
const wordsOf = (text: string): ReadonlyArray<string> => {
  const parts = "Segmenter" in Intl
    ? Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text), ({ isWordLike, segment }) => ({ text: segment, starts: isWordLike === true }))
    : text.split(/(\s+)/).map((part) => ({ text: part, starts: part.trim() !== "" }))
  const words: Array<string> = []
  let joins = false
  for (const { starts, text: part } of parts) {
    // An apostrophe or a hyphen keeps the next part on the same word.
    if (words.length === 0 || (starts && !joins)) words.push(part)
    else words[words.length - 1] += part
    joins = !starts && part.trim() !== "" && !/\s$/.test(part) && /[^\s.,!?;:。、，]$/.test(part)
  }
  return words
}

/** Writes `words` into the field, each one flying there from the strip. Gives a function that ends it at once. */
export const landWords = (field: HTMLTextAreaElement, strip: ReturnType<typeof paperStrip>, words: string, most: number, done: () => void): () => void => {
  const value = joined(field.value, words, most)
  const kept = field.value.trim() === "" ? 0 : Math.min(value.length, field.value.trimEnd().length + 1)
  const frame = field.closest<HTMLElement>("[data-frame]")
  put(field, value)
  field.scrollTop = field.scrollHeight
  if (frame === null || calm() || kept >= value.length) {
    done()
    return () => undefined
  }

  // The field's own text, laid out again so that its words can be found.
  const copy = document.createElement("div")
  const style = getComputedStyle(field)
  for (const name of LAYOUT) copy.style[name] = style[name]
  Object.assign(copy.style, {
    position: "absolute", visibility: "hidden", pointerEvents: "none", whiteSpace: "pre-wrap", overflowWrap: "break-word", left: `${field.offsetLeft + field.clientLeft}px`, top: `${field.offsetTop + field.clientTop}px`,
    // Without the scroll bar, where there is one.
    width: `${field.clientWidth}px`, paddingRight: style.paddingRight, boxSizing: "border-box"
  })
  copy.setAttribute("aria-hidden", "true")
  copy.append(value.slice(0, kept))
  const spans = wordsOf(value.slice(kept)).map((word) => {
    const span = document.createElement("span")
    span.textContent = word
    copy.append(span)
    return span
  })
  const canvas = document.createElement("canvas")
  canvas.setAttribute("aria-hidden", "true")
  canvas.className = "said-words"
  frame.append(copy, canvas)

  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ink = style.color
  const origin = canvas.getBoundingClientRect()
  const shown = field.getBoundingClientRect()
  const from = strip.canvas.getBoundingClientRect()
  const scrolled = field.scrollTop
  const places = spans.map((span, at) => {
    const place = span.getClientRects()[0] ?? span.getBoundingClientRect()
    return { text: span.textContent.trimEnd(), x: place.left - origin.left, y: place.top - origin.top - scrolled, high: place.height, wide: place.width, leaves: at / Math.max(1, spans.length - 1) * SPREAD }
  })
  const before = kept === 0 ? [] : linesOf(copy.firstChild as Text, origin, scrolled)
  copy.remove()
  field.dataset.landing = ""
  const began = performance.now()
  let running = 0
  const end = () => {
    cancelAnimationFrame(running)
    field.removeEventListener("input", finish)
    field.removeEventListener("scroll", scroll)
    removeEventListener("resize", finish)
    delete field.dataset.landing
    canvas.remove()
  }
  const finish = () => {
    end()
    done()
  }
  // The browser also tells about the scrolling that was done above.
  const scroll = () => { if (Math.abs(field.scrollTop - scrolled) >= 1) finish() }
  const draw = () => {
    const now = (performance.now() - began) / 1000
    const { pen } = fit(canvas)
    strip.use(easeInOut(clamp(now / (SPREAD + AIR * 0.4))))
    pen.font = font
    pen.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing
    pen.fontKerning = "normal"
    pen.textBaseline = "alphabetic"
    pen.fillStyle = ink
    const size = pen.measureText("x")
    const rise = (size.fontBoundingBoxAscent - size.fontBoundingBoxDescent) / 2
    pen.save()
    pen.beginPath()
    pen.rect(shown.left - origin.left, shown.top - origin.top, shown.width, shown.height)
    pen.clip()
    for (const line of before) pen.fillText(line.text, line.x, line.y + line.high / 2 + rise)
    for (const { high, leaves, text, wide, x, y } of places) {
      const open = (now - leaves - AIR * 0.86) / OPEN
      if (open <= 0) continue
      const middle = y + high / 2
      const half = (sign: -1 | 1, much: number) => {
        if (much <= 0) return
        pen.save()
        pen.beginPath()
        pen.rect(x - 3, sign < 0 ? middle - high : middle, wide + 6, high)
        pen.clip()
        pen.translate(0, middle)
        pen.scale(1, much)
        pen.globalAlpha = 0.4 + 0.6 * much
        pen.fillText(text, x, rise)
        pen.restore()
      }
      if (open >= 1) pen.fillText(text, x, middle + rise)
      else {
        // The upper half opens up, then the lower one down.
        half(-1, easeOut(open / 0.6))
        half(1, easeOut((open - 0.4) / 0.6))
      }
    }
    pen.restore()
    places.forEach(({ high, leaves, wide, x, y }, at) => {
      const t = (now - leaves) / AIR
      if (t <= 0 || t >= 1) return
      const p = easeInOut(t)
      const startX = from.left - origin.left + from.width * clamp(leaves / SPREAD * 0.94 + 0.03)
      const startY = from.top - origin.top + from.height / 2
      const px = startX + (x + wide / 2 - startX) * p
      // Each on a bow of its own.
      const py = startY + (y + high / 2 - startY) * p - Math.sin(Math.PI * p) * (10 + (at * 7) % 14)
      if (py < shown.top - origin.top - 4) return
      // Half a pleat turning over: a square of paper folded corner to corner, front and back.
      const turn = Math.cos((p * 2 + (at % 3) * 0.3) * Math.PI)
      const side = PAPER * (0.62 + 0.15 * (at % 2))
      pen.save()
      pen.translate(px, py)
      pen.rotate((at % 2 === 0 ? 1 : -1) * (0.5 + p * 1.8))
      pen.fillStyle = ink
      pen.globalAlpha = 1
      pen.beginPath()
      pen.moveTo(-side, -side)
      pen.lineTo(side, -side)
      pen.lineTo(-side, side)
      pen.fill()
      pen.globalAlpha = 0.45
      pen.beginPath()
      pen.moveTo(side, -side)
      pen.lineTo(side * turn, side * turn)
      pen.lineTo(-side, side)
      pen.fill()
      pen.restore()
    })
    if (now >= SPREAD + AIR + OPEN) return finish()
    running = requestAnimationFrame(draw)
  }
  draw()
  // Someone who types or scrolls has their field back at once.
  field.addEventListener("input", finish)
  field.addEventListener("scroll", scroll)
  addEventListener("resize", finish)
  return end
}

/** The lines a text is on, with where each begins. */
const linesOf = (text: Text, origin: DOMRect, scrolled: number) => {
  const lines: Array<{ text: string; readonly x: number; readonly y: number; readonly high: number }> = []
  const range = document.createRange()
  for (let at = 0; at < text.length; at++) {
    range.setStart(text, at)
    range.setEnd(text, at + 1)
    const place = range.getClientRects()[0]
    const letter = text.data[at]!
    if (place === undefined || letter === "\n") continue
    const y = place.top - origin.top - scrolled
    const line = lines.at(-1)
    if (line !== undefined && Math.abs(line.y - y) < 2) line.text += letter
    else lines.push({ text: letter, x: place.left - origin.left, y, high: place.height })
  }
  return lines
}
