import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import { artOf, readArt } from "../shared/art.ts"
import { clamp, threshold } from "../shared/scene.ts"
import * as Bridge from "./bridge.ts"

/**
 * Anything that moves. The app says how one sixtieth of a second goes and how it looks. Everything around that is here: who
 * plays, the start, the end, fingers and keys, and the same match on every phone. One phone runs the match and tells the
 * others twenty times a second. The others run it too, ahead by the time a message takes, so nobody waits for the network
 * to see their own move.
 */

/** What one player does right now, in the court's own units. */
export interface Finger {
  /** Where the finger or the mouse is, or was last. It starts in the middle. */
  x: number
  y: number
  /** False until the finger or the mouse has been on the court at all. Leave things where they are until then. */
  touched: boolean
  /** Touching right now. */
  down: boolean
  /** True for the one step in which a touch begins. */
  tapped: boolean
  /** Set for the one step in which a swipe or an arrow key happens. */
  swipe: "up" | "down" | "left" | "right" | null
}

/** What `step`, `bot` and `start` get. */
export interface Moment {
  /** Seconds in one step, always 1/60. */
  readonly dt: number
  /** Seconds since this match began. */
  readonly time: number
  /** How many play in this match. */
  readonly players: number
  /** One for each player, in the order of their seats. */
  readonly input: ReadonlyArray<Finger>
  /** 0 to 1. Use this and never Math.random, so every phone sees the same. */
  readonly random: () => number
}

export type Colour =
  | "foreground" | "background" | "card" | "muted" | "muted-foreground" | "secondary" | "border" | "destructive" | "success" | "warning"
  | "chart-1" | "chart-2" | "chart-3" | "chart-4" | "chart-5"
interface Paint {
  readonly color?: Colour | undefined
  readonly alpha?: number | undefined
}

/** Draws on the court, in its own units. x grows to the right and y grows down. */
export interface Draw {
  readonly width: number
  readonly height: number
  /** x and y are the top left corner. `round` is the corner's radius, `turn` is in radians around the middle. */
  readonly rect: (x: number, y: number, width: number, height: number, options?: Paint & { readonly round?: number; readonly turn?: number }) => void
  readonly circle: (x: number, y: number, radius: number, options?: Paint) => void
  readonly line: (x1: number, y1: number, x2: number, y2: number, options?: Paint & { readonly width?: number; readonly dash?: number }) => void
  /** A filled shape through points: [[0, 0], [10, 0], [5, 8]]. */
  readonly shape: (points: ReadonlyArray<readonly [number, number]>, options?: Paint) => void
  /** x and y are the middle of the text, unless `align` says otherwise. `size` is its height. */
  readonly text: (text: string | number, x: number, y: number, options?: Paint & { readonly size?: number; readonly align?: "left" | "center" | "right"; readonly bold?: boolean }) => void
  /** One of the pictures, in dots. x and y are its middle. */
  readonly picture: (name: string, x: number, y: number, size: number, options?: { readonly turn?: number; readonly flip?: boolean; readonly alpha?: number }) => void
}

export interface Look {
  /** This phone's seat, or null for someone who watches. */
  readonly seat: number | null
  readonly names: ReadonlyArray<string>
  readonly time: number
}

export interface GameResult {
  /** Names this match. `Wins.put(id, {...})` saves it once, also when two phones say how it ended. */
  readonly id: string
  /** The seat that won, or null for a draw or a game that is just over. */
  readonly winner: { readonly id: string; readonly name: string } | null
  /** Everyone who played, the computer with an empty id. */
  readonly players: ReadonlyArray<{ readonly id: string; readonly name: string; readonly score: number }>
}

const WORDS = {
  play: "Play", join: "Join", again: "Play again", computer: "Bot", draw: "Draw", over: "Game over",
  wins: (name: string) => `${name} wins`, next: "You play next"
}
export type GameWords = Partial<typeof WORDS>

export interface GameOptions<S> {
  /** Width and height of the court in units of your own, such as [100, 150]. */
  readonly size: readonly [number, number]
  /** How many can play at once. With `min` above 1 a `bot` takes the seats nobody has. */
  readonly players: { readonly min: number; readonly max: number }
  /** The match at its start: plain numbers, strings, booleans, lists and objects. */
  readonly start: (g: { readonly players: number; readonly random: () => number }) => S
  /** One sixtieth of a second. Changes `s` in place. */
  readonly step: (s: S, g: Moment) => void
  readonly draw: (d: Draw, s: S, look: Look) => void
  /** Null while it goes on. The winner's seat, "draw", or "over" for a game nobody wins. */
  readonly over?: ((s: S) => number | "draw" | "over" | null) | undefined
  /** Someone comes into a match that is going on: adds what they need to `s` for this new seat. Without it they wait for the next one. */
  readonly join?: ((s: S, seat: number, g: Moment) => void) | undefined
  /** How the computer plays a seat. */
  readonly bot?: ((s: S, seat: number, g: Moment) => Partial<Finger>) | undefined
  /** Shown big above the court, for each player. */
  readonly score?: ((s: S, seat: number) => number) | undefined
  /** For two players: each sees the court with their own side at the bottom. Seat 0 is at the bottom of the court. */
  readonly facing?: boolean | undefined
  /** How to play, in a few words. */
  readonly hint?: string | undefined
  /** The words on the court, for an app that isn't in English. */
  readonly words?: GameWords | undefined
}

interface Seat {
  /** A person, or null for the computer. */
  readonly id: string | null
  readonly name: string
}
interface Match<S> {
  readonly id: string
  phase: "idle" | "soon" | "on" | "over"
  seats: ReadonlyArray<Seat>
  /** People who asked to play while a match was full. */
  next: ReadonlyArray<Seat>
  state: S
  fingers: Array<Finger>
  tick: number
  /** Steps until it begins. */
  wait: number
  dice: number
  ended: number | "draw" | "over" | null
}

const STEP = 1 / 60
const TELL_EVERY = 3
const clone = <A>(value: A): A => structuredClone(value)

const roll = (match: { dice: number }) => () => {
  match.dice = (match.dice + 0x6d2b79f5) | 0
  let t = Math.imul(match.dice ^ (match.dice >>> 15), 1 | match.dice)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const DEEPEST = 16
const WAYS: ReadonlyArray<unknown> = ["up", "down", "left", "right"]
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
/** Plain data that isn't nested without end. */
const plain = (value: unknown, left = DEEPEST): boolean =>
  typeof value !== "object" || value === null || (left > 0 && Object.values(value).every((one) => plain(one, left - 1)))

/** Between two states. Whole numbers are counts, and long jumps are jumps, so neither slides. */
const between = (a: unknown, b: unknown, t: number, far: number, deep = 0): unknown => {
  if (deep > DEEPEST) return b
  if (typeof a === "number" && typeof b === "number") {
    if ((Number.isInteger(a) && Number.isInteger(b)) || Math.abs(b - a) > far) return b
    return a + (b - a) * t
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length ? b.map((one, at) => between(a[at], one, t, far, deep + 1)) : b
  if (typeof a === "object" && typeof b === "object" && a !== null && b !== null && !Array.isArray(b)) {
    const from = a as Record<string, unknown>
    const mixed: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(b)) {
      if (key !== "__proto__") mixed[key] = Object.hasOwn(from, key) ? between(from[key], value, t, far, deep + 1) : value
    }
    return mixed
  }
  return b
}

const cx = (...tokens: ReadonlyArray<string>) => tokens.join(" ")
const BUTTON = "press inline-flex h-11 shrink-0 items-center justify-center rounded-box bg-primary px-6 text-sm font-medium text-primary-foreground"

const makeRules = <S>(options: GameOptions<S>) => {
  const [width, height] = options.size
  const finger = (): Finger => ({ x: width / 2, y: height / 2, touched: false, down: false, tapped: false, swipe: null })
  const moment = (match: Match<S>): Moment => ({ dt: STEP, time: match.tick * STEP, players: match.seats.length, input: match.fingers, random: roll(match) })
  const begin = (seats: ReadonlyArray<Seat>, dice: number, wait: number): Match<S> => {
    const match = { id: `${Date.now().toString(36)}-${(dice >>> 0).toString(36)}`, phase: wait > 0 ? "soon" : "on", seats, next: [], fingers: seats.map(finger), tick: 0, wait, dice, ended: null } as unknown as Match<S>
    match.state = options.start({ players: Math.max(1, seats.length), random: roll(match) })
    return match
  }
  /** One step. `play` gives a person's finger. */
  const advance = (match: Match<S>, play: (seat: number, last: Finger) => Finger): void => {
    if (match.phase === "soon") {
      match.fingers = match.fingers.map((last, seat) => match.seats[seat]!.id === null ? last : { ...play(seat, last), tapped: false, swipe: null })
      if (--match.wait <= 0) match.phase = "on"
      return
    }
    if (match.phase !== "on") return
    const g = moment(match)
    match.fingers = match.fingers.map((last, seat) =>
      match.seats[seat]!.id === null
        ? { ...last, touched: true, down: false, tapped: false, swipe: null, ...options.bot?.(match.state, seat, g) }
        : play(seat, last))
    options.step(match.state, { ...g, input: match.fingers })
    match.tick++
    const ended = options.over?.(match.state) ?? null
    if (ended !== null) {
      match.ended = ended
      match.phase = "over"
    }
  }
  return { width, height, finger, moment, begin, advance }
}

/** Where a phone's own finger and keys go until a step takes them. One tap and one swipe a step, so none gets lost. */
const makeHand = (width: number, height: number) => {
  const at = { x: width / 2, y: height / 2, touched: false, down: false, when: 0 }
  let taps = 0
  const swipes: Array<NonNullable<Finger["swipe"]>> = []
  return {
    at,
    reset: () => {
      at.touched = at.down
      taps = 0
      swipes.length = 0
    },
    tap: () => {
      at.when = performance.now()
      taps = Math.min(3, taps + 1)
    },
    swipe: (way: NonNullable<Finger["swipe"]>) => {
      at.when = performance.now()
      if (swipes.length < 3) swipes.push(way)
    },
    take: (): Finger => {
      const tapped = taps > 0
      if (tapped) taps--
      return { x: at.x, y: at.y, touched: at.touched, down: at.down, tapped, swipe: swipes.shift() ?? null }
    }
  }
}
type Hand = ReturnType<typeof makeHand>

const COLOURS: ReadonlyArray<Colour> = [
  "foreground", "background", "card", "muted", "muted-foreground", "secondary", "border", "destructive", "success", "warning", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"
]
const DOTS = 40
/** Below this many pixels a picture in dots can't be told from noise, so it is drawn smooth. */
const SMOOTH_BELOW = 84

const makePainter = (canvas: HTMLCanvasElement, width: number, height: number) => {
  const context = canvas.getContext("2d")!
  let colours = {} as Record<Colour, string>
  const learn = () => {
    const style = getComputedStyle(canvas)
    colours = Object.fromEntries(COLOURS.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])) as Record<Colour, string>
    sprites.clear()
  }
  const sprites = new Map<string, HTMLCanvasElement | null>()
  /** A picture as dots, white on black or black on white, like everywhere else. */
  const sprite = (name: string, fine: boolean): HTMLCanvasElement | null => {
    const key = `${name}${fine ? " fine" : ""}`
    const known = sprites.get(key)
    if (known !== undefined) return known
    sprites.set(key, null)
    const real = artOf(name)
    if (real !== null) {
      void Bridge.picture(real).then((bytes) => {
        if (bytes === null) return
        const art = readArt(bytes)
        const dark = document.documentElement.classList.contains("dark")
        if (fine) {
          const smooth = Object.assign(document.createElement("canvas"), { width: art.size, height: art.size })
          const context = smooth.getContext("2d")!
          const image = context.createImageData(art.size, art.size)
          for (let at = 0; at < art.light.length; at++) {
            image.data.fill(Math.round(255 * (dark ? 0.3 + art.light[at]! * 0.7 : art.light[at]! * 0.8)), at * 4, at * 4 + 3)
            image.data[at * 4 + 3] = art.there[at]! * 255
          }
          context.putImageData(image, 0, 0)
          sprites.set(key, smooth)
          return
        }
        const made = Object.assign(document.createElement("canvas"), { width: DOTS, height: DOTS })
        const pen = made.getContext("2d")!
        pen.fillStyle = colours.foreground
        for (let y = 0; y < DOTS; y++) {
          for (let x = 0; x < DOTS; x++) {
            const from = Math.floor(((y + 0.5) / DOTS) * art.size) * art.size + Math.floor(((x + 0.5) / DOTS) * art.size)
            if (art.there[from] === 0) continue
            const tone = dark ? 0.2 + art.light[from]! * 0.95 : 1.05 - art.light[from]! * 0.85
            if (tone > threshold(x, y)) pen.fillRect(x, y, 1, 1)
          }
        }
        sprites.set(key, made)
      })
    }
    return null
  }

  let turned = false
  const inked = (paint: Paint | undefined, work: () => void) => {
    const before = context.globalAlpha
    if (paint?.alpha !== undefined) context.globalAlpha = before * clamp(paint.alpha)
    context.fillStyle = context.strokeStyle = colours[paint?.color ?? "foreground"] ?? colours.foreground
    work()
    context.globalAlpha = before
  }
  /** Letters and pictures stay upright on a court that is turned around. */
  const upright = (x: number, y: number, turn: number, work: () => void) => {
    context.save()
    context.translate(x, y)
    context.rotate(turn + (turned ? Math.PI : 0))
    work()
    context.restore()
  }
  const draw: Draw = {
    width,
    height,
    rect: (x, y, w, h, o) => inked(o, () => {
      context.save()
      context.translate(x + w / 2, y + h / 2)
      if (o?.turn !== undefined) context.rotate(o.turn)
      context.beginPath()
      context.roundRect(-w / 2, -h / 2, w, h, Math.max(0, Math.min(o?.round ?? 0, Math.abs(w) / 2, Math.abs(h) / 2)))
      context.fill()
      context.restore()
    }),
    circle: (x, y, radius, o) => inked(o, () => {
      context.beginPath()
      context.arc(x, y, Math.max(0, radius), 0, Math.PI * 2)
      context.fill()
    }),
    line: (x1, y1, x2, y2, o) => inked(o, () => {
      context.lineWidth = o?.width ?? width / 100
      context.setLineDash(o?.dash === undefined ? [] : [o.dash, o.dash])
      context.lineCap = o?.dash === undefined ? "round" : "butt"
      context.beginPath()
      context.moveTo(x1, y1)
      context.lineTo(x2, y2)
      context.stroke()
    }),
    shape: (points, o) => inked(o, () => {
      context.beginPath()
      points.forEach(([x, y], at) => at === 0 ? context.moveTo(x, y) : context.lineTo(x, y))
      context.closePath()
      context.fill()
    }),
    text: (text, x, y, o) => inked(o, () => upright(x, y, 0, () => {
      const size = o?.size ?? width / 14
      // Small units make a browser round letters badly, so they are drawn at a size it likes and scaled.
      context.scale(size / 100, size / 100)
      context.font = `${o?.bold === false ? 400 : 600} 100px "Geist Variable", system-ui, sans-serif`
      context.textAlign = o?.align ?? "center"
      context.textBaseline = "middle"
      context.fillText(String(text), 0, 6)
    })),
    picture: (name, x, y, size, o) => {
      const fine = size * (canvas.clientWidth / width) < SMOOTH_BELOW
      const made = sprite(name, fine)
      if (made === null) return
      upright(x, y, o?.turn ?? 0, () => {
        const before = context.globalAlpha
        context.globalAlpha = before * clamp(o?.alpha ?? 1)
        if (o?.flip === true) context.scale(-1, 1)
        context.imageSmoothingEnabled = fine
        context.imageSmoothingQuality = "high"
        context.drawImage(made, -size / 2, -size / 2, size, size)
        context.globalAlpha = before
      })
    }
  }
  return {
    learn,
    frame: (facing: boolean, faint: number, work: (draw: Draw) => void) => {
      const scale = canvas.width / width
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.width, canvas.height)
      context.setTransform(scale, 0, 0, scale, 0, 0)
      turned = facing
      if (facing) {
        context.translate(width, height)
        context.rotate(Math.PI)
      }
      context.globalAlpha = faint
      context.save()
      work(draw)
      context.restore()
    }
  }
}

/** Fingers, the mouse and the arrow keys. */
const listen = (canvas: HTMLCanvasElement, hand: Hand, width: number, height: number, turned: () => boolean, playing: () => boolean) => {
  const stop = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(target: EventTarget, name: K, work: (event: HTMLElementEventMap[K]) => void, passive = true) =>
    target.addEventListener(name, work as EventListener, { signal: stop.signal, passive })
  let held: number | null = null
  let from = { x: 0, y: 0 }
  const move = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect()
    const x = clamp((event.clientX - box.left) / box.width) * width
    const y = clamp((event.clientY - box.top) / box.height) * height
    hand.at.touched = true
    hand.at.when = performance.now()
    hand.at.x = turned() ? width - x : x
    hand.at.y = turned() ? height - y : y
  }
  const swiped = (dx: number, dy: number) => {
    const [x, y] = turned() ? [-dx, -dy] : [dx, dy]
    hand.swipe(Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up")
  }
  on(canvas, "pointerdown", (event) => {
    held = event.pointerId
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      // The finger is up again already.
    }
    from = { x: event.clientX, y: event.clientY }
    move(event)
    hand.at.down = true
    hand.tap()
  })
  on(canvas, "pointermove", (event) => {
    if (held !== null && event.pointerId !== held) return
    if (held === null && event.pointerType !== "mouse") return
    move(event)
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y]
    if (held !== null && Math.hypot(dx, dy) > 22) {
      swiped(dx, dy)
      from = { x: event.clientX, y: event.clientY }
    }
  })
  const up = (event: PointerEvent) => {
    if (event.pointerId !== held) return
    held = null
    hand.at.down = false
  }
  on(canvas, "pointerup", up)
  on(canvas, "pointercancel", up)

  const ways: Record<string, readonly [number, number]> = {
    ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], KeyW: [0, -1], KeyS: [0, 1], KeyA: [-1, 0], KeyD: [1, 0]
  }
  const keys = new Set<string>()
  const typing = () => document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement
  on(document, "keydown", (event) => {
    if (!playing() || typing()) return
    const way = ways[event.code]
    if (way === undefined && event.code !== "Space") return
    event.preventDefault()
    if (event.repeat) return
    if (way === undefined) {
      hand.tap()
      hand.at.down = true
    } else {
      keys.add(event.code)
      swiped(way[0], way[1])
    }
  }, false)
  on(document, "keyup", (event) => {
    if (event.code === "Space") hand.at.down = false
    keys.delete(event.code)
  })
  // Keys that go up somewhere else are never heard of.
  globalThis.addEventListener("blur", () => {
    keys.clear()
    if (held === null) hand.at.down = false
  }, { signal: stop.signal })
  return {
    /** Held arrows move the finger, about the width of the court in a second. */
    hold: (seconds: number) => {
      for (const key of keys) {
        const [x, y] = ways[key]!
        const sign = turned() ? -1 : 1
        hand.at.touched = true
        hand.at.when = performance.now()
        hand.at.x = clamp((hand.at.x + sign * x * seconds * width * 1.1) / width) * width
        hand.at.y = clamp((hand.at.y + sign * y * seconds * width * 1.1) / height) * height
      }
    },
    stop: () => stop.abort()
  }
}

/** What the tester reads and tries. It costs an app nothing. */
interface Trial {
  readonly ended: number | null
  readonly scores: ReadonlyArray<ReadonlyArray<number>>
  readonly broken: string | null
  readonly slowest: number
  readonly bytes: number
  readonly state: string
}
const makeTrials = <S>(options: GameOptions<S>, rules: ReturnType<typeof makeRules<S>>) => ({
  /** A whole match without a screen. `how`: people who do nothing, people who try, or the computer in every seat. */
  trial: (how: "still" | "tries" | "bots", seconds: number, players: number, dice: number): Trial => {
    const seats = Array.from({ length: players }, (_, at): Seat => ({ id: how === "bots" ? null : String(at), name: `Player ${at + 1}` }))
    const match = rules.begin(seats, dice, 0)
    const scores: Array<ReadonlyArray<number>> = []
    let broken: string | null = null
    let slowest = 0
    const late = how === "tries" && options.join !== undefined && players < options.players.max ? 5 * 60 : -1
    const ways = ["up", "left", "down", "right"] as const
    for (let tick = 0; tick < seconds * 60 && match.phase === "on" && broken === null; tick++) {
      const began = performance.now()
      try {
        if (tick === late) {
          match.seats = [...match.seats, { id: "late", name: "Late" }]
          match.fingers = [...match.fingers, rules.finger()]
          options.join?.(match.state, match.seats.length - 1, rules.moment(match))
        }
        rules.advance(match, (seat, last) => how === "still" ? { ...last, tapped: false, swipe: null } : {
          x: rules.width * (0.5 + 0.46 * Math.sin(tick / 37 + seat * 2)),
          y: rules.height * (0.5 + 0.46 * Math.sin(tick / 23 + seat)),
          touched: true,
          down: tick % 50 < 25,
          tapped: tick % 50 === 0,
          swipe: tick % 40 === 20 ? ways[Math.floor(tick / 40 + seat) % 4]! : null
        })
      } catch (error) {
        broken = `step threw: ${error instanceof Error ? error.message : String(error)}`
      }
      if (tick > 60) slowest = Math.max(slowest, performance.now() - began)
      if (tick % 60 === 0 || match.phase !== "on") {
        const seen = JSON.stringify(match.state, (_, value) => typeof value === "number" && !Number.isFinite(value) ? "NOT A NUMBER" : value)
        if (seen.includes("NOT A NUMBER")) broken = `a number in the state became NaN or Infinity after ${Math.round(tick / 60)} seconds`
        if (options.score !== undefined) scores.push(match.seats.map((_, seat) => options.score!(match.state, seat)))
      }
    }
    const state = JSON.stringify(match.state)
    return { ended: match.phase === "over" ? match.tick * STEP : null, scores, broken, slowest, bytes: state.length, state }
  }
})

const run = <S>(node: HTMLElement, options: GameOptions<S>, tell: (result: GameResult) => void) => {
  const rules = makeRules(options)
  const { height, width } = rules
  const words = { ...WORDS, ...options.words }
  const me = () => Bridge.room()?.me ?? { id: "me", name: "", host: true }

  // The court and what lies on it.
  const make = (tag: string, className: string) => Object.assign(document.createElement(tag), { className })
  const board = make("div", "flex w-full items-end justify-between gap-6")
  const court = make("div", "relative overflow-hidden rounded-box border bg-card")
  const canvas = make("canvas", "absolute inset-0 size-full touch-none select-none") as HTMLCanvasElement
  canvas.setAttribute("role", "img")
  canvas.setAttribute("aria-label", options.hint ?? "Game")
  const cover = make("div", "pointer-events-none absolute inset-0 grid place-items-center p-6")
  const card = make("div", "flex max-w-full flex-col items-center gap-4 rounded-box bg-card/85 px-6 py-5 text-center")
  const count = make("p", "font-mono text-6xl font-semibold tabular-nums")
  const line = make("p", "text-2xl font-semibold tracking-tight text-balance")
  const hint = make("p", "max-w-64 text-sm text-balance text-muted-foreground")
  const button = Object.assign(make("button", cx(BUTTON, "pointer-events-auto")) as HTMLButtonElement, { type: "button" })
  card.append(count, line, hint)
  cover.append(card)
  court.append(canvas, cover)
  const below = make("div", "flex w-full flex-col items-center gap-2")
  const note = make("p", "text-sm text-muted-foreground")
  below.append(note, button)
  node.append(board, court, below)

  const painter = makePainter(canvas, width, height)
  painter.learn()
  const themes = new MutationObserver(painter.learn)
  themes.observe(document.documentElement, { attributeFilter: ["class"] })

  const fit = () => {
    const room = node.clientWidth
    const above = node.getBoundingClientRect().top + globalThis.scrollY + board.offsetHeight + (board.childElementCount > 0 ? 12 : 0)
    // The page keeps 32 px under everything. With that the court fits without scrolling.
    const tall = Math.max(260, document.documentElement.clientHeight - above - 36)
    const wide = Math.floor(Math.min(room, (tall * width) / height))
    if (wide <= 0) return
    court.style.width = `${wide}px`
    court.style.height = `${Math.round((wide * height) / width)}px`
    board.style.width = `${wide}px`
    const dense = Math.min(devicePixelRatio || 1, 2.5)
    canvas.width = Math.round(wide * dense)
    canvas.height = Math.round((wide * dense * height) / width)
  }
  const sizes = new ResizeObserver(() => void requestAnimationFrame(fit))
  sizes.observe(node)
  sizes.observe(document.documentElement)

  // The match, and which phone runs it.
  let match = rules.begin([], (Math.random() * 2 ** 31) | 0, 0)
  match.phase = "idle"
  let online: ReadonlyArray<Bridge.Online> | null = null
  let self = ""
  /** When the line went down while others were on it. Until it is back, or they are given up, nobody here runs the match. */
  let cut: number | null = null
  /** Phones that are on the line and say nothing: the app on them crashed, or shows something else. */
  const silent = new Set<string>()
  const first = (): string | undefined => online?.find((one) => one.connection === self || !silent.has(one.connection))?.connection
  const leads = () => cut === null && (online === null || online.length === 0 || first() === self)
  /** When this phone last heard from the one that runs the match, and last told the others. */
  let heardAt = performance.now()
  let toldAt = 0
  /** This match came from another phone, which may have sent anything. */
  let inherited = false
  const alone = () => online === null || new Set(online.map((one) => one.id)).size < 2
  const seatOf = (id: string) => {
    const at = match.seats.findIndex((seat) => seat.id === id)
    return at < 0 ? null : at
  }
  const turned = () => options.facing === true && match.seats.length === 2 && seatOf(me().id) === 1
  const hand = makeHand(width, height)
  const hands = listen(canvas, hand, width, height, turned, () => match.phase === "on" && seatOf(me().id) !== null)

  // Other people's fingers, on the phone that runs the match. One for each person, from the phone they used last.
  interface Theirs {
    finger: Finger
    readonly taps: Array<true>
    readonly swipes: Array<NonNullable<Finger["swipe"]>>
    sent: number
    heard: number
    connection: string
    active: number
  }
  const theirs = new Map<string, Theirs>()
  /** Where each phone's finger was, so one that lies still never takes over from one that moves. */
  const spots = new Map<string, string>()
  const gone = new Map<string, number>()

  const fill = (people: ReadonlyArray<Seat>): ReadonlyArray<Seat> => {
    const seats = people.slice(0, options.players.max)
    while (seats.length < options.players.min) seats.push({ id: null, name: words.computer })
    return seats
  }
  const restart = (people: ReadonlyArray<Seat>) => {
    const next = people.slice(options.players.max)
    match = { ...rules.begin(fill(people), (match.dice * 31 + match.tick + 7) | 0, alone() ? 80 : 170), next }
    prior = shown = ghost = null
    inherited = false
    theirs.clear()
    mine.length = 0
    hand.reset()
    tellAll(true)
  }
  /** Someone is away for good. The computer takes their seat if it can, and a match nobody plays stops. */
  const without = (id: string) => {
    if (match.phase !== "on" && match.phase !== "soon") return
    if (options.bot !== undefined) match = { ...match, seats: match.seats.map((seat) => seat.id === id ? { id: null, name: words.computer } : seat) }
    const here = (seat: Seat) => seat.id !== null && (online === null ? seat.id === me().id : gone.has(seat.id) || online.some((one) => one.id === seat.id))
    if (!match.seats.some(here)) match = { ...match, phase: "idle", next: [] }
    tellAll(true)
  }
  const wants = (person: Seat) => {
    const people = match.seats.filter((seat) => seat.id !== null)
    const has = people.some((seat) => seat.id === person.id)
    if (match.phase === "idle" || match.phase === "over") {
      const here = (seat: Seat) => online === null || online.some((one) => one.id === seat.id)
      const before = match.phase === "over" ? { played: people.filter(here), waited: match.next.filter(here) } : { played: [], waited: [] }
      // Whoever waited goes first when there isn't room for all.
      const all = [...before.played, ...before.waited, ...(has ? [] : [person])].filter((seat, at, list) => list.findIndex((other) => other.id === seat.id) === at)
      restart(all.length <= options.players.max ? all : [...before.waited, ...all.filter((seat) => !before.waited.some((other) => other.id === seat.id))])
    } else if (!has && match.phase === "on" && match.seats.some((seat) => seat.id === null)) {
      // The match goes on, and they play for the computer from here.
      const at = match.seats.findIndex((seat) => seat.id === null)
      match = { ...match, seats: match.seats.map((seat, index) => index === at ? person : seat) }
      tellAll(true)
    } else if (!has && people.length < options.players.max && match.phase === "soon") {
      restart([...people, person])
    } else if (!has && match.phase === "on" && options.join !== undefined && match.seats.length < options.players.max) {
      match = { ...match, seats: [...match.seats, person], fingers: [...match.fingers, rules.finger()] }
      options.join(match.state, match.seats.length - 1, rules.moment(match))
      tellAll(true)
    } else if (!has && !match.next.some((seat) => seat.id === person.id)) {
      match = { ...match, next: [...match.next, person] }
      tellAll(true)
    }
  }
  button.addEventListener("click", () => {
    button.blur()
    if (leads()) wants({ id: me().id, name: me().name })
    else Bridge.cast({ t: "wants" }, first())
  })

  // What goes between phones.
  let told = 0
  const tellAll = (now: boolean, to?: string) => {
    if (!leads() || online === null || online.length < 2) return
    if (!now && told++ % TELL_EVERY !== 0) return
    const at = performance.now()
    // An answer to one phone is no news for the others.
    if (to === undefined) toldAt = at
    Bridge.cast({ t: "match", match, heard: Object.fromEntries([...theirs.values()].map((one) => [one.connection, [one.sent, Math.round(at - one.heard)]])) }, to)
  }
  /** Steps a message takes to the phone that runs the match and back. */
  let lead = 6
  const mine: Array<Finger> = []
  let sentAt = 0
  let sentAs = ""
  const tellFinger = (finger: Finger) => {
    // A second phone of the same person that nobody touches says nothing.
    if (!finger.touched && !finger.tapped && finger.swipe === null) return
    if (finger.tapped || finger.swipe !== null) unsent.push(finger)
    const at = performance.now()
    const as = `${finger.x.toFixed(2)} ${finger.y.toFixed(2)} ${finger.down}`
    if (unsent.length === 0 && (at - sentAt < 33 || (as === sentAs && at - sentAt < 500))) return
    sentAt = at
    sentAs = as
    Bridge.cast({
      t: "finger", at, finger: { x: finger.x, y: finger.y, touched: finger.touched, down: finger.down },
      taps: unsent.filter((one) => one.tapped).length, swipes: unsent.flatMap((one) => one.swipe === null ? [] : [one.swipe])
    }, first())
    unsent.length = 0
  }
  const unsent: Array<Finger> = []

  const far = Math.max(width, height) * 0.14
  let prior: S | null = null
  let shown: S | null = null
  /** Where this phone thought things were before the last message, fading into where they are. */
  let ghost: S | null = null
  let fading = 1

  const person = (seat: number, last: Finger): Finger => {
    const id = match.seats[seat]?.id
    const other = id == null ? undefined : theirs.get(id)
    // The same person may play on another phone while this one runs the match.
    if (id === me().id && (other === undefined || !leads() || other.active < hand.at.when)) return mine.at(-1) ?? last
    if (other === undefined || !leads()) return { ...last, tapped: false, swipe: null }
    return { ...other.finger, tapped: other.taps.pop() !== undefined, swipe: other.swipes.shift() ?? null }
  }
  const isOver = () => match.phase === "over"
  const stepOnce = () => {
    const wasOn = match.phase === "on"
    if (match.phase === "on" || match.phase === "soon") {
      const seat = seatOf(me().id)
      if (seat !== null) {
        const finger = hand.take()
        mine.push(finger)
        if (mine.length > 40) mine.shift()
        if (!leads()) tellFinger(finger)
      }
      // Only the phone that runs the match may end it.
      if (leads() || options.over?.(match.state) == null) rules.advance(match, person)
      if (!leads() && isOver()) match.phase = "on"
    }
    prior = shown
    if (ghost !== null) {
      const { seats, fingers, tick, dice } = match
      const beside = { ...match, state: ghost, seats, fingers: clone(fingers), tick, dice } as Match<S>
      if (match.phase === "on") options.step(ghost, { dt: STEP, time: beside.tick * STEP, players: seats.length, input: beside.fingers, random: roll(beside) })
      fading = Math.min(1, fading + 1 / 7)
      shown = between(ghost, match.state, fading, far) as S
      if (fading >= 1) ghost = null
    } else shown = clone(match.state)
    if (leads()) {
      if (match.phase === "on" || match.phase === "soon") tellAll(false)
      if (wasOn && isOver()) {
        tellAll(true)
        const winner = typeof match.ended === "number" ? match.seats[match.ended] : undefined
        tell({
          id: match.id,
          winner: winner === undefined ? null : { id: winner.id ?? "", name: winner.name },
          players: match.seats.map((seat, at) => ({ id: seat.id ?? "", name: seat.name, score: options.score?.(match.state, at) ?? 0 }))
        })
      }
    }
  }

  const live = Bridge.live({
    online: (list, connection) => {
      const led = leads()
      const before = online
      cut = null
      online = list
      self = connection
      heardAt = performance.now()
      for (const id of theirs.keys()) if (!list.some((one) => one.id === id)) theirs.delete(id)
      for (const kept of [silent, spots]) for (const one of kept.keys()) if (!list.some((other) => other.connection === one)) kept.delete(one)
      if (!leads()) {
        if (before === null || led) Bridge.cast({ t: "hello" }, first())
        return
      }
      // Someone left a match. The computer takes their seat, if it can play.
      for (const seat of match.seats) if (seat.id !== null && !list.some((one) => one.id === seat.id) && !gone.has(seat.id)) gone.set(seat.id, performance.now())
      for (const one of list) gone.delete(one.id)
      tellAll(true)
    },
    offline: () => {
      if (online !== null && online.length > 1) cut = performance.now()
      online = null
    },
    heard: (data, from) => {
      if (!isRecord(data)) return
      // Who speaks is what the line says, never what the message says.
      const id = online?.find((one) => one.connection === from)?.id
      if (id === undefined) return
      if (data.t === "match") {
        // Only a match that can be played counts as a word from the one who runs it.
        const news = readMatch(data.match)
        if (news === null || !fits(news)) return
        silent.delete(from)
        if (!leads() && first() === from) follow(news, data.heard)
      } else if (!leads()) return
      else if (data.t === "finger") hear(id, from, data)
      else if (data.t === "hello") tellAll(true, from)
      else if (data.t === "wants") {
        const name = Bridge.room()?.people.find((one) => one.id === id)?.name
        if (name !== undefined) wants({ id, name })
      }
    }
  })

  /** A match from the phone that runs it, or null for anything that isn't one. */
  const readMatch = (value: unknown): Match<S> | null => {
    if (!isRecord(value) || !plain(value)) return null
    const { dice, ended, fingers, next, phase, seats, state, tick, wait } = value
    const isSeat = (one: unknown) => isRecord(one) && (one.id === null || typeof one.id === "string") && typeof one.name === "string"
    const isFinger = (one: unknown) => isRecord(one) && finite(one.x) && finite(one.y)
    if (typeof value.id !== "string" || (phase !== "idle" && Array.isArray(seats) && seats.length < options.players.min)) return null
    if (typeof phase !== "string" || !["idle", "soon", "on", "over"].includes(phase) || !isRecord(state)) return null
    if (!Array.isArray(seats) || !Array.isArray(fingers) || !Array.isArray(next)) return null
    if (seats.length > options.players.max || fingers.length !== seats.length || next.length > 200) return null
    if (!seats.every(isSeat) || !next.every(isSeat) || !fingers.every(isFinger) || !finite(tick) || !finite(wait) || !finite(dice)) return null
    if (ended !== null && !finite(ended) && ended !== "draw" && ended !== "over") return null
    return value as unknown as Match<S>
  }
  /** Whether this app can go on from there. Tried on a copy, before it takes the place of what works. */
  const fits = (news: Match<S>): boolean => {
    try {
      const copy = { ...news, state: clone(news.state), fingers: clone(news.fingers) }
      options.over?.(copy.state)
      copy.seats.forEach((_, seat) => options.score?.(copy.state, seat))
      // A match that is over is never stepped again, and its last state may not allow it.
      if (news.phase === "on" || news.phase === "soon") options.step(copy.state, rules.moment(copy))
      return true
    } catch {
      return false
    }
  }
  const follow = (news: Match<S>, trips: unknown) => {
    heardAt = performance.now()
    const heard = isRecord(trips) && Object.hasOwn(trips, self) ? trips[self] : undefined
    if (Array.isArray(heard) && finite(heard[0]) && finite(heard[1])) {
      const trip = performance.now() - heard[0] - heard[1]
      if (trip >= 0 && trip < 2000) lead = lead * 0.8 + clamp(trip / 1000 / STEP / 18) * 18 * 0.2
    }
    if (news.id !== match.id) {
      mine.length = 0
      hand.reset()
    }
    const same = news.phase === "on" && match.phase === "on" && news.seats.length === match.seats.length
    const before = match
    try {
      match = news
      inherited = true
      if (news.phase === "on") {
        const seat = seatOf(me().id)
        for (let back = Math.round(lead); back > 0 && (options.over?.(match.state) ?? null) === null; back--) {
          const then = mine[mine.length - back]
          rules.advance(match, (at, last) => at === seat && then !== undefined ? then : { ...last, tapped: false, swipe: null })
        }
        if (isOver()) match.phase = "on"
      }
      ghost = same && shown !== null ? shown : null
      fading = same ? 0 : 1
      if (!same) prior = shown = clone(match.state)
    } catch {
      // From another version of this app, or not from an app at all.
      match = before
    }
  }
  const hear = (id: string, from: string, data: Record<string, unknown>) => {
    if (seatOf(id) === null || !isRecord(data.finger)) return
    const { down, x, y } = data.finger
    if (!finite(x) || !finite(y)) return
    const now = performance.now()
    const one: Theirs = theirs.get(id) ?? { finger: rules.finger(), taps: [], swipes: [], sent: 0, heard: 0, connection: from, active: 0 }
    const taps = finite(data.taps) ? clamp(data.taps, 0, 3) : 0
    const swipes = Array.isArray(data.swipes) ? data.swipes.filter((way) => WAYS.includes(way)).slice(0, 3) as Array<NonNullable<Finger["swipe"]>> : []
    const spot = `${x} ${y} ${down === true}`
    const acts = taps > 0 || swipes.length > 0 || spots.get(from) !== spot
    spots.set(from, spot)
    if (one.connection !== from && (!acts || now - one.active < 700)) return
    one.connection = from
    if (acts) one.active = now
    one.finger = { x: clamp(x, 0, width), y: clamp(y, 0, height), touched: true, down: down === true, tapped: false, swipe: null }
    for (let at = 0; at < taps && one.taps.length < 6; at++) one.taps.push(true)
    for (const way of swipes) if (one.swipes.length < 6) one.swipes.push(way)
    one.sent = finite(data.at) ? data.at : 0
    one.heard = now
    theirs.set(id, one)
  }

  // What stands around the court.
  let written = ""
  const write = () => {
    const seat = seatOf(me().id)
    const waits = match.next.some((one) => one.id === me().id)
    const open = match.phase === "on" && seat === null && !waits
    const seconds = match.phase === "soon" ? String(Math.max(1, Math.ceil(match.wait / 60))) : ""
    const winner = typeof match.ended === "number" ? match.seats[match.ended] : undefined
    const says = match.phase === "over" ? (match.ended === "draw" ? words.draw : winner === undefined ? words.over : words.wins(winner.name)) : ""
    const label = match.phase === "over" ? words.again : match.phase === "idle" ? words.play : (match.phase === "soon" || open) && seat === null && !waits ? words.join : ""
    const scores = options.score === undefined || match.seats.length === 0 ? [] : match.seats.map((one, at) => ({ name: one.name, score: options.score!(match.state, at), me: one.id === me().id }))
    const now = JSON.stringify([match.phase, seconds, says, label, scores, open])
    if (now === written) return
    const first = written === ""
    written = now
    count.textContent = seconds
    line.textContent = waits && match.phase !== "over" ? "" : says
    note.textContent = waits && match.phase !== "over" ? words.next : ""
    hint.textContent = match.phase === "idle" || match.phase === "soon" ? options.hint ?? "" : ""
    button.textContent = label
    for (const part of [count, line, hint, note, button]) part.style.display = part.textContent === "" ? "none" : ""
    // Someone who only watches gets the button under the court, not over the match.
    const home = match.phase === "idle" || match.phase === "over" ? card : below
    if (button.parentElement !== home) home.append(button)
    below.style.marginTop = note.textContent !== "" || (home === below && label !== "") ? "12px" : "0"
    card.style.display = [...card.children].some((part) => part.textContent !== "") ? "" : "none"
    if (board.childElementCount !== scores.length) {
      board.replaceChildren(...scores.map(() => {
        const one = make("div", "flex min-w-0 flex-col")
        one.append(make("span", "font-mono text-3xl font-semibold tracking-tight tabular-nums"), make("span", "truncate text-xs text-muted-foreground"))
        return one
      }))
      board.style.marginBottom = scores.length > 0 ? "12px" : "0"
      if (!first) fit()
    }
    scores.forEach((one, at) => {
      const box = board.children[at] as HTMLElement
      box.children[0]!.textContent = String(one.score)
      box.children[1]!.textContent = one.name
      box.children[1]!.className = one.me ? "truncate text-xs font-semibold" : "truncate text-xs text-muted-foreground"
      box.style.textAlign = at > 0 && at === scores.length - 1 ? "right" : at > 0 ? "center" : "left"
    })
  }

  /** On a phone that follows, a match from another version of the app may not fit. The next one will. */
  const guarded = (work: () => void) => {
    try {
      work()
    } catch (error) {
      if (!leads()) return
      if (!inherited) throw error
      // What the last phone left behind can't be played. A new match can.
      match = { ...rules.begin([], (Math.random() * 2 ** 31) | 0, 0), phase: "idle" }
      prior = shown = ghost = null
      inherited = false
      tellAll(true)
    }
  }
  let frame = 0
  let last = 0
  let owed = 0
  /** The tester stops the clock while it thinks. */
  let frozen = false
  const loop = (at: number) => {
    frame = requestAnimationFrame(loop)
    // Drawn all the same: the court may have a new size or new colours.
    if (frozen) last = at
    const seconds = frozen ? 0 : Math.min(0.1, last === 0 ? STEP : (at - last) / 1000)
    last = at
    hands.hold(seconds)
    for (const [id, since] of gone) {
      if (performance.now() - since < 4000 || !leads()) continue
      gone.delete(id)
      without(id)
    }
    if (cut !== null && performance.now() - cut > 6000) {
      // The line stays down. This phone goes on alone.
      cut = null
      for (const seat of match.seats) if (seat.id !== null && seat.id !== me().id) without(seat.id)
    }
    if (frozen) heardAt = performance.now()
    else if (leads()) {
      // Nothing new to say, but still here.
      if (performance.now() - toldAt > 1500) tellAll(true)
    } else if (cut === null && performance.now() - heardAt > 4500) {
      const quiet = first()
      if (quiet !== undefined && quiet !== self) silent.add(quiet)
      heardAt = performance.now()
      if (leads()) tellAll(true)
      else Bridge.cast({ t: "hello" }, first())
    }
    owed += cut === null ? seconds : 0
    while (owed >= STEP) {
      owed -= STEP
      guarded(stepOnce)
    }
    const now = shown === null ? match.state : prior === null ? shown : between(prior, shown, owed / STEP, far) as S
    const faint = match.phase === "on" ? 1 : match.phase === "soon" ? 0.45 : 0.18
    guarded(() => painter.frame(turned(), faint, (draw) => options.draw(draw, now, { seat: seatOf(me().id), names: match.seats.map((seat) => seat.name), time: match.tick * STEP })))
    guarded(write)
  }
  fit()
  write()
  frame = requestAnimationFrame(loop)

  // The time a phone was put away doesn't count as time without a line: it calls again the moment it is picked up.
  const woken = () => {
    if (document.hidden) return
    if (cut !== null) cut = performance.now()
    heardAt = performance.now()
  }
  document.addEventListener("visibilitychange", woken)

  node.dataset.game = ""
  Object.assign(globalThis, {
    __game: {
      ...makeTrials(options, rules),
      now: () => ({ id: match.id, phase: match.phase, seats: match.seats.map((seat) => seat.name), tick: match.tick, state: match.state, leads: leads(), seat: seatOf(me().id), scores: match.seats.map((_, at) => options.score?.(match.state, at) ?? null) }),
      freeze: (on: boolean) => void (frozen = on),
      players: options.players, ends: options.over !== undefined, bot: options.bot !== undefined
    }
  })
  return () => {
    cancelAnimationFrame(frame)
    hands.stop()
    document.removeEventListener("visibilitychange", woken)
    live()
    themes.disconnect()
    sizes.disconnect()
    node.replaceChildren()
    delete (globalThis as { __game?: unknown }).__game
  }
}

/** A game that moves. Make it once, at the top of the file, and put `Pong.view(h)` where the court goes. */
export const game = <S>(options: GameOptions<S>) => {
  const { max, min } = options.players
  if (min > 1 && options.bot === undefined) throw new Error("A game with players.min above 1 needs a bot, so one person can play it alone.")
  if (max < min || min < 1) throw new Error("players.max is at least players.min, and players.min is at least 1.")
  if (options.facing === true && max !== 2) throw new Error("facing is for two players: players: { min: 2, max: 2 } with a bot.")
  const Play = Mount.makeStream("Game", { args: { tells: Schema.Boolean } }, (node: HTMLElement, first) =>
    Stream.callback<GameResult>((queue) =>
      Effect.gen(function*() {
        yield* Effect.acquireRelease(
          Effect.sync(() => run(node, options, (result) => { if (first.tells) Queue.offerUnsafe(queue, result) })),
          (stop) => Effect.sync(stop)
        )
        return yield* Effect.never
      })
    ))
  return {
    /** The scores, the court and its buttons. `onEnd` is sent once for each match, from one phone. */
    view: <M>(h: Html.H<M>, on: { readonly onEnd?: ((result: GameResult) => M) | undefined } = {}) =>
      h.div.key("game").class("flex w-full flex-col items-center").onMount(
        Play({ tells: on.onEnd !== undefined }).pipe(Mount.map((result: GameResult) => on.onEnd!(result)))
      )
  }
}
