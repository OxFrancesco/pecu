import qrcode from "qrcode-generator"
import { ART_BYTES, artFile, type Picture, readArt } from "../shared/art.ts"
import { chance, clamp, type Look, makeScene, smooth, type Tap, threshold } from "../shared/scene.ts"
import { keptPicture, rememberPicture } from "./device.ts"
import { type Board, calm, CELL, clock, lightness, makeBoard, makeSwarm, packed, type Swarm } from "./dots.ts"

export type Phase = "writing" | "testing" | "fixing" | "ready" | "failed" | "gone"

export interface CardLook {
  readonly art: string | null
  readonly phase: Phase
  /** 0 to 1: how much of the app is written. */
  readonly written: number
  /** The address to show as a QR code, or null for the picture. */
  readonly code: string | null
}

const pictures = new Map<string, Promise<Picture | null>>()
/** The ones that are here already, so a card can be drawn with its picture from the first frame. */
const here = new Map<string, Picture>()
const pictureNow = (name: string): Picture | null => {
  const known = here.get(name)
  if (known !== undefined) return known
  const bytes = keptPicture(name)
  if (bytes?.length !== ART_BYTES) return null
  const picture = readArt(bytes)
  here.set(name, picture)
  return picture
}
export const loadPicture = (name: string): Promise<Picture | null> => {
  const known = pictures.get(name)
  if (known !== undefined) return known
  const now = pictureNow(name)
  const loading = now !== null ? Promise.resolve(now) : fetch(artFile(name)).then(async (response) => {
    if (!response.ok) return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    // An error page with a good status is no picture.
    if (bytes.length !== ART_BYTES) return null
    const picture = readArt(bytes)
    here.set(name, picture)
    rememberPicture(name, bytes)
    return picture
  }).catch(() => null)
  pictures.set(name, loading)
  // A picture that didn't come may come the next time.
  void loading.then((picture) => picture === null && pictures.delete(name))
  return loading
}

/** The dark modules of a QR code, as big as fits, in the middle of the board. */
const codeCells = (text: string, width: number, height: number): ReadonlyArray<number> => {
  const code = qrcode(0, "M")
  code.addData(text)
  code.make()
  const count = code.getModuleCount()
  const each = Math.max(1, Math.floor((width - 16) / count))
  const left = Math.round((width - each * count) / 2)
  const top = Math.round(height * 0.38 - (each * count) / 2)
  const cells: Array<number> = []
  for (let y = 0; y < each * count; y++) {
    for (let x = 0; x < each * count; x++) {
      if (code.isDark(Math.floor(y / each), Math.floor(x / each))) cells.push(left + x, Math.max(8, top) + y)
    }
  }
  return cells
}

// The two guests who try the app: a pointer drawn in dots. 1 is the line, 2 the inside.
const POINTER = ["1", "11", "121", "1221", "12221", "122221", "1222221", "12222221", "122222111", "1221221", "121 121", "11  121", "     11"]

interface Guest {
  from: { x: number; y: number }
  to: { x: number; y: number }
  left: number
  arrives: number
  tapped: boolean
  readonly seed: number
  turn: number
}

/**
 * A card that lives: a cloud, then the app's picture, printed as the app is written, tapped by two guests as it is tried,
 * lit once when it's ready, turned into its QR code and back. It draws only while it is on screen.
 */
export const liveCard = (node: HTMLElement, options: {
  readonly width: number
  readonly height: number
  readonly look: CardLook
  /** Small cards on a page of many hold still until something is happening to them. */
  readonly still?: boolean
  readonly words?: boolean
  /** Dots come from all over the card as it appears. */
  readonly enter?: boolean
  /** It is under something that shows its cloud, and stays that cloud until `release`. */
  readonly held?: boolean
}) => {
  const { width, height } = options
  const board: Board = makeBoard(width, height)
  const scene = makeScene(width, height, { words: options.words ?? true })
  const tones = new Float32Array(width * height)
  node.prepend(board.canvas)

  let look = options.look
  let picture: Picture | null = null
  let formed = 0
  let printed = look.phase === "ready" ? 1 : 0
  let readyAt: number | null = null
  let slip = look.phase === "failed" ? 0.8 : 0
  let taps: Array<Tap> = []
  let ink = 0
  let paper = 0
  let dark = false
  let stopped = false
  /** The picture didn't come. The card goes on without it. */
  let missing = false
  let seen = true
  let frame = 0
  let last = clock()
  let drawn = 0
  let held = options.held === true
  /** Until when it moves as smoothly as the flight that it takes over from. */
  let quick = 0
  /** Dots on their way from one shape to the next, and what is drawn once they land. */
  let swarm: { readonly dots: Swarm; readonly from: number; readonly then: "scene" | "code" | "nothing" } | null = null
  let face: "scene" | "code" | "nothing" = "scene"
  let code: ReadonlyArray<number> = []
  /** Where the card's colours turn light for the QR code: cameras read dark on light. */
  let flip = 0
  const still = calm()

  const colours = () => {
    const style = getComputedStyle(node)
    ink = packed(style.color)
    paper = packed(style.backgroundColor)
    dark = lightness(ink) > lightness(paper)
  }

  const guests: ReadonlyArray<Guest> = [0, 1].map((seed) => ({
    from: { x: seed === 0 ? -16 : width + 8, y: height * (0.3 + seed * 0.3) },
    to: { x: width * (0.35 + seed * 0.3), y: scene.center.y + (seed - 0.5) * 30 },
    left: 0,
    arrives: 0,
    tapped: true,
    seed,
    turn: 0
  }))
  const placeOf = (guest: Guest, now: number) => {
    const t = clamp((now - guest.left) / Math.max(0.01, guest.arrives - guest.left))
    const p = 1 - (1 - t) ** 3
    return { x: guest.from.x + (guest.to.x - guest.from.x) * p, y: guest.from.y + (guest.to.y - guest.from.y) * p }
  }
  const moveGuests = (now: number) => {
    for (const guest of guests) {
      if (now >= guest.arrives && !guest.tapped) {
        guest.tapped = true
        taps = [...taps.filter((tap) => now - tap.at < 2), { x: guest.to.x, y: guest.to.y, at: now }]
      }
      if (now > guest.arrives + 0.35 + chance(guest.turn * 7 + guest.seed) * 0.5) {
        const at = placeOf(guest, now)
        guest.turn++
        const angle = chance(guest.turn * 13 + guest.seed * 5) * 6.28
        const far = scene.size * (0.12 + chance(guest.turn * 29 + guest.seed) * 0.3)
        guest.from = at
        guest.to = { x: scene.center.x + Math.cos(angle) * far, y: scene.center.y + Math.sin(angle) * far }
        guest.left = now
        guest.arrives = now + 0.55 + chance(guest.turn + 3) * 0.35
        guest.tapped = false
      }
    }
  }

  const lookNow = (now: number): Look => ({
    time: now,
    dark,
    formed,
    printed,
    sinceReady: readyAt === null ? null : now - readyAt,
    slip,
    taps
  })

  const sceneCells = (now: number): Array<number> => {
    scene.tones(tones, lookNow(now))
    const cells: Array<number> = []
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (tones[i]! > threshold(x, y)) cells.push(x, y)
    return cells
  }
  const cellsNow = (now: number): ReadonlyArray<number> => face === "code" ? code : face === "nothing" ? [] : sceneCells(now)

  const send = (from: ReadonlyArray<number>, to: ReadonlyArray<number>, then: "scene" | "code" | "nothing", how: { travel: number; spread: number; bend: number }) => {
    swarm = { dots: makeSwarm(from, to, how), from: clock(), then }
    run()
  }

  /** As the app goes, its dots rise off the card like smoke. */
  const leaving = (cells: ReadonlyArray<number>): ReadonlyArray<number> =>
    cells.map((value, at) => at % 2 === 0
      ? value + Math.round((chance(at) - 0.3) * width * 0.9)
      : value - Math.round(height * (0.55 + chance(at) * 0.7)))

  const goUp = () => {
    const cells = cellsNow(clock())
    send(cells, leaving(cells), "nothing", { travel: 1.1, spread: 0.6, bend: 14 })
  }

  const draw = (now: number) => {
    const { pixels } = board
    const passed = Math.min(0.1, now - last)
    last = now
    const wanted = look.phase === "writing" ? 0.06 + clamp(look.written) * 0.86 : look.phase === "failed" ? Math.min(printed, 0.55) : 1
    // Never backwards, and never a jump: a late start catches up in about a second.
    if (picture !== null && !held) {
      formed = still ? 1 : Math.min(1, formed + passed / 0.9)
      printed = still ? wanted : printed + (Math.max(wanted, printed) - printed) * (1 - Math.exp(-passed * (look.phase === "writing" ? 1.6 : 4)))
      if (wanted === 1 && printed > 0.995) printed = 1
    }
    const slipTo = look.phase === "failed" ? 0.8 : look.phase === "fixing" ? 0.75 * smooth(0.55, 0.7, Math.sin(now * 2.1) * 0.5 + 0.5) : 0
    slip = still ? (look.phase === "failed" ? 0.8 : 0) : slip + (slipTo - slip) * (1 - Math.exp(-passed * 9))
    if (slip < 0.01) slip = 0

    const flipTo = look.code !== null && dark ? 1 : 0
    flip = still ? flipTo : clamp(flip + Math.sign(flipTo - flip) * passed / 0.55)
    if (Math.abs(flip - flipTo) < 0.02) flip = flipTo
    const reach = (flip * flip * (3 - 2 * flip)) * Math.hypot(width, height) * 0.62
    const middle = height * 0.38

    pixels.fill(paper)
    if (reach > 0) {
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (Math.hypot(x - width / 2, y - middle) < reach) pixels[i] = ink
    }
    const plot = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return
      const i = y * width + x
      pixels[i] = reach > 0 && Math.hypot(x - width / 2, y - middle) < reach ? paper : ink
    }

    if (swarm !== null) {
      if (swarm.dots.draw(now - swarm.from, plot)) {
        face = swarm.then
        swarm = null
      }
    }
    // Also in the picture the last dot lands in: nothing may be drawn after it.
    if (swarm !== null) {
      // They are drawn.
    } else if (face === "code") {
      for (let at = 0; at < code.length; at += 2) plot(code[at]!, code[at + 1]!)
    } else if (face === "scene" && !(options.still === true && look.art !== null && picture === null && !missing)) {
      if (look.phase === "testing" && !still) moveGuests(now)
      scene.tones(tones, lookNow(now))
      for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (tones[i]! > threshold(x, y)) pixels[i] = ink
      if (look.phase === "testing" && !still) {
        for (const guest of guests) {
          const at = placeOf(guest, now)
          const pressed = guest.tapped && now - guest.arrives < 0.14 ? 1 : 0
          POINTER.forEach((line, y) => {
            for (let x = 0; x < line.length; x++) {
              const px = Math.round(at.x) + x + pressed
              const py = Math.round(at.y) + y + pressed
              if (line[x] === " " || px < 0 || py < 0 || px >= width || py >= height) continue
              pixels[py * width + px] = (line[x] === "1") === (guest.seed === 0) ? paper : ink
            }
          })
        }
      }
    }
    board.show()
  }

  /** Nothing on the card changes by itself any more. */
  const settled = () =>
    swarm === null && (face === "code" ? flip === (look.code !== null && dark ? 1 : 0) : (still || options.still === true) && (picture === null ? look.art === null || missing : formed === 1 && (printed === 1 || look.phase === "failed")) &&
    (look.phase === "ready" || look.phase === "failed" || still))

  const step = () => {
    frame = 0
    if (stopped || !seen || document.hidden) return
    const now = clock()
    // Dots on the move get every frame, and thirty a second do for a slow drift. Only right after a flight it stays with the flight's pace.
    // Small ones, of which several may be in the making at once, are drawn twenty times.
    const due = swarm !== null || now < quick || now - drawn > (options.still === true ? 0.047 : 0.03)
    if (due) {
      drawn = now
      draw(now)
    }
    // A picture that came since the last drawing has to be drawn before the card may rest.
    if (!due || (!settled() && !(face === "nothing" && swarm === null))) frame = requestAnimationFrame(step)
  }
  const run = () => {
    if (frame === 0 && !stopped) frame = requestAnimationFrame(step)
  }

  const usePicture = (name: string | null) => {
    if (name === null) return
    void loadPicture(name).then((loaded) => {
      if (stopped || look.art !== name) return
      if (loaded === null) {
        missing = true
        if (face === "nothing" && look.phase !== "gone") face = "scene"
        run()
        return
      }
      picture = loaded
      scene.setPicture(loaded)
      if (still || options.still === true || (look.phase !== "writing" && options.enter === true)) {
        formed = 1
        printed = 1
      }
      if (options.enter === true && !still && face === "nothing") {
        const cells = sceneCells(clock() + 0.9)
        const scattered = cells.map((_, at) => at % 2 === 0 ? Math.round(chance(at) * width) : Math.round(chance(at) * height * 1.2 - height * 0.1))
        send(scattered, cells, "scene", { travel: 0.6, spread: 0.3, bend: 10 })
      }
      // An app that was gone before anyone looked: its card stands there for a moment, then goes the same way.
      if (look.phase === "gone" && !still) setTimeout(() => { if (!stopped && face !== "nothing") goUp() }, 1500)
      run()
    })
  }

  colours()
  if (options.enter === true && look.art !== null && !still) face = "nothing"
  if (look.code !== null) {
    code = codeCells(look.code, width, height)
    face = "code"
    flip = dark ? 1 : 0
  }
  const ready = options.still === true && look.art !== null ? pictureNow(look.art) : null
  if (ready !== null) {
    picture = ready
    scene.setPicture(ready)
    formed = 1
    printed = 1
  } else usePicture(look.art)
  draw(clock())
  run()

  const watching = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? true
    if (seen) run()
  })
  watching.observe(node)
  const themes = new MutationObserver(() => {
    colours()
    drawn = 0
    run()
  })
  themes.observe(document.documentElement, { attributeFilter: ["class"] })
  document.addEventListener("visibilitychange", run)

  return {
    canvas: board.canvas,
    cell: CELL,
    release: () => {
      if (held) quick = clock() + 2
      held = false
      run()
    },
    set: (next: CardLook) => {
      const before = look
      look = next
      if (next.art !== before.art) usePicture(next.art)
      if (next.phase === "ready" && before.phase !== "ready" && before.phase !== "failed") {
        readyAt = clock() + 0.12
        taps = []
      }
      if (next.phase === "gone" && before.phase !== "gone") {
        if (still) {
          face = "nothing"
          draw(clock())
        } else goUp()
      }
      if (next.code !== before.code) {
        if (next.code !== null) {
          const from = cellsNow(clock())
          code = codeCells(next.code, width, height)
          // Without anything on the card yet there are no dots to make it from.
          if (still || from.length === 0) {
            face = "code"
            swarm = null
          }
          else send(from, code, "code", { travel: 0.5, spread: 0.18, bend: 12 })
        } else if (still) face = "scene"
        else send(code, sceneCells(clock() + 0.68), "scene", { travel: 0.5, spread: 0.18, bend: 12 })
      }
      run()
    },
    stop: () => {
      stopped = true
      cancelAnimationFrame(frame)
      watching.disconnect()
      themes.disconnect()
      document.removeEventListener("visibilitychange", run)
      board.canvas.remove()
    }
  }
}
export type LiveCard = ReturnType<typeof liveCard>
