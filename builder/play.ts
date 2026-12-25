import type { CDPSession } from "playwright-core"
import type { RawRow } from "../runtime/bridge.ts"
import type { Compiled } from "./compile.ts"
import { dropBrowser, type Guest, type House, openHouse, pause, PHONE, WIDE } from "./house.ts"

/** What someone who tries an app out can do. Places are pixels on a phone of 390 by 780. */
export type Action =
  | { readonly do: "tap"; readonly control: number }
  | { readonly do: "tapAt"; readonly x: number; readonly y: number; readonly seconds?: number }
  | { readonly do: "type"; readonly control: number; readonly text: string }
  | { readonly do: "drag"; readonly x: number; readonly y: number; readonly toX: number; readonly toY: number; readonly seconds: number }
  | { readonly do: "wait"; readonly seconds: number }
  | { readonly do: "scroll"; readonly by: number }

export interface Seen {
  /** Each a JPEG in base64, with what it shows. */
  readonly pictures: ReadonlyArray<{ readonly of: string; readonly jpeg: string }>
  /** The controls on the phone that acts, numbered for the next actions. */
  readonly controls: ReadonlyArray<string>
  readonly text: string
  readonly notes: ReadonlyArray<string>
  readonly errors: ReadonlyArray<string>
}

interface Session {
  readonly house: House
  readonly touch: Map<string, CDPSession>
  until: number
  busy: boolean
  /** When it was last given something to do. */
  since: number
}

const sessions = new Map<string, Session>()
/** Each has two phones that draw, and a game needs them to keep up. */
const MOST = Math.max(1, Math.min(4, navigator.hardwareConcurrency))
/** A model that thinks about pictures may take a while. */
const IDLE = 180_000
/** Longer than anything takes that still works. */
const STUCK = 100_000

const sweep = setInterval(() => {
  for (const [id, one] of sessions) {
    if (one.busy ? Date.now() - one.since < STUCK : one.until > Date.now()) continue
    sessions.delete(id)
    void one.house.close()
  }
}, 5000)
sweep.unref?.()

const CONTROLS = "button, input, select, textarea, [role=button], a[href], canvas"
/**
 * What can be used right now. With a sheet open that is only what is in it, as for a person: a covered "Add a dish" was taken for the
 * sheet's own "Add", which was missing here until something was typed, and apps that worked were sent back (25 December 2026). So what
 * can't be pressed yet is named too, and keeps its number. Pictures that only decorate are no courts.
 */
const controlsOf = (guest: Guest) => guest.frame.evaluate((selector) => {
  // The one on top: a sheet under another one is inert as a whole, and one an app drew itself may stay in the page when it is closed.
  const sheet = [...document.querySelectorAll<HTMLElement>("[role=dialog], [role=alertdialog]")].filter((one) => {
    const box = one.getBoundingClientRect()
    const style = getComputedStyle(one)
    return box.width > 0 && box.height > 0 && (one.hasAttribute("data-starting-style") || (box.bottom > 0 && box.top < innerHeight)) &&
      style.visibility !== "hidden" && style.opacity !== "0" && style.pointerEvents !== "none" && one.closest("[aria-hidden=true], [inert]") === null
  }).at(-1)
  const all = [...(sheet ?? document).querySelectorAll<HTMLElement>(selector)].filter((one) => {
    const box = one.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && getComputedStyle(one).visibility !== "hidden" && one.closest("[aria-hidden=true], [inert]") === null
  }).slice(0, 80)
  ;(globalThis as any).__controls = all
  return all.map((one, at) => {
    const box = one.getBoundingClientRect()
    const label = one.getAttribute("aria-label") ?? (one as HTMLInputElement).labels?.[0]?.textContent ?? one.textContent ?? ""
    const kind = one.tagName === "CANVAS" ? "court of a game" : one.tagName === "INPUT" && (one as HTMLInputElement).type === "checkbox" ? ((one as HTMLInputElement).checked ? "ticked box" : "box to tick") : one.tagName === "INPUT" || one.tagName === "TEXTAREA" ? ((one as HTMLInputElement).value === "" && (one as HTMLInputElement).placeholder !== "" ? `empty field, with the grey example "${(one as HTMLInputElement).placeholder.slice(0, 60)}",` : `field, has "${(one as HTMLInputElement).value}"`) : one.tagName === "SELECT" ? `list, has "${(one as HTMLSelectElement).value}"` : "button"
    const where = one.tagName === "CANVAS" ? ` from ${Math.round(box.left)},${Math.round(box.top)} to ${Math.round(box.right)},${Math.round(box.bottom)}` : box.top > innerHeight || box.bottom < 0 ? " (off screen, scroll to it)" : ""
    const waits = (one as HTMLButtonElement).disabled ? " (can't be used yet)" : ""
    return `${at}: ${kind} "${label.trim().replace(/\s+/g, " ").slice(0, 60)}"${where}${waits}`
  })
}, CONTROLS).catch(() => [] as Array<string>)

const limited = async <A>(seconds: number, work: Promise<A>): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  work.catch(() => undefined)
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("It took too long")), seconds * 1000) })])
    .finally(() => clearTimeout(timer))
}

const NAMES = ["Ada", "Grace"] as const

const look = async (session: Session, acting: string, extra: ReadonlyArray<{ readonly of: string; readonly jpeg: string }>, notes: ReadonlyArray<string>): Promise<Seen> => {
  const { house } = session
  // What moves waits from here until the next actions, however long the player thinks.
  await house.freeze(true)
  const guest = house.guest(acting)!
  const pictures = [...extra]
  for (const name of NAMES) {
    const jpeg = await house.picture(name, 60)
    if (jpeg !== null) pictures.push({ of: `${name}'s phone now`, jpeg })
  }
  const [controls, text] = await Promise.all([
    controlsOf(guest),
    guest.frame.evaluate(() => document.body.innerText.replace(/\n{2,}/g, "\n").slice(0, 1800)).catch(() => "")
  ])
  return { pictures, controls, text, notes, errors: [...new Set(house.errors)].slice(0, 6) }
}

const film = async (session: Session, name: string, seconds: number, work: () => Promise<unknown>) => {
  const frames: Array<{ of: string; jpeg: string }> = []
  let over = false
  const began = performance.now()
  const doing = work().catch(() => undefined).finally(() => { over = true })
  // Up to four pictures of what happens while time passes, for things that move.
  const every = Math.max(450, (seconds * 1000) / 4)
  while (!over && frames.length < 4 && seconds >= 1) {
    await Promise.race([pause(every), doing])
    if (over) break
    const jpeg = await session.house.picture(name, 45)
    if (jpeg !== null) frames.push({ of: `${name}'s phone after ${((performance.now() - began) / 1000).toFixed(1)} s of that`, jpeg })
  }
  await doing
  return frames
}

const number = (value: unknown, low: number, high: number) => Math.min(high, Math.max(low, Number.isFinite(Number(value)) ? Number(value) : low))

const perform = async (session: Session, guest: Guest, action: Action, notes: Array<string>): Promise<ReadonlyArray<{ of: string; jpeg: string }>> => {
  const { page, frame } = guest
  const touch = session.touch.get(guest.name) ?? await page.context().newCDPSession(page)
  session.touch.set(guest.name, touch)
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: at === undefined ? [] : [at] }).catch(() => undefined)
  if (action.do === "wait") {
    const seconds = number(action.seconds, 0.2, 6)
    return film(session, guest.name, seconds, () => pause(seconds * 1000))
  }
  if (action.do === "tapAt") {
    const at = { x: number(action.x, 0, PHONE.width - 1), y: number(action.y, 0, PHONE.height - 1) }
    const once = async () => {
      await finger("touchStart", at)
      await pause(60)
      await finger("touchEnd")
    }
    const seconds = number(action.seconds ?? 0, 0, 6)
    if (seconds < 0.5) await once()
    else {
      return film(session, guest.name, seconds, async () => {
        for (const until = Date.now() + seconds * 1000; Date.now() < until; await pause(320)) await once()
      })
    }
  } else if (action.do === "drag") {
    const [x, y, toX, toY] = [number(action.x, 0, 389), number(action.y, 0, 779), number(action.toX, 0, 389), number(action.toY, 0, 779)]
    const seconds = number(action.seconds, 0.15, 5)
    return film(session, guest.name, seconds, async () => {
      await finger("touchStart", { x, y })
      const steps = Math.max(4, Math.round(seconds * 25))
      for (let at = 1; at <= steps; at++) {
        await finger("touchMove", { x: x + ((toX - x) * at) / steps, y: y + ((toY - y) * at) / steps })
        await pause((seconds * 1000) / steps)
      }
      await finger("touchEnd")
    })
  } else if (action.do === "scroll") {
    await frame.evaluate((by) => {
      const sheet = document.querySelector("[role=dialog] .overflow-y-auto")
      ;(sheet ?? document.scrollingElement!).scrollBy(0, by)
    }, number(action.by, -3000, 3000)).catch(() => undefined)
  } else {
    const target = await frame.evaluateHandle((at) => (globalThis as any).__controls?.[at] ?? null, number(action.control, 0, 80)).then((one) => one.asElement(), () => null)
    if (target === null) notes.push(`There is no control ${action.control}.`)
    else if (action.do === "tap") await target.tap({ timeout: 1200 }).catch(() => notes.push(`Control ${action.control} could not be pressed: something covers it, it can't be used yet, or it is gone.`))
    else {
      const picks = await target.evaluate((one) => one.tagName === "SELECT").catch(() => false)
      await (picks ? target.selectOption({ label: String(action.text) }, { timeout: 1200 }) : target.fill(String(action.text).slice(0, 200), { timeout: 1200 }))
        .catch(() => notes.push(`Nothing could be typed in control ${action.control}.`))
    }
  }
  await pause(180)
  return []
}

/** Waits for a place. Null when none came free in time. */
const place = async (left: () => boolean): Promise<string | null> => {
  const id = crypto.randomUUID()
  for (let at = 0; at < 180 && !left(); at++) {
    if (sessions.size + opening.size < MOST) {
      opening.add(id)
      return id
    }
    await pause(500)
  }
  return null
}
const opening = new Set<string>()

/** Two people open the app for someone to play them. Null when the machine is too busy for it. */
export const openPlay = async (compiled: Compiled, seed: ReadonlyArray<RawRow>, left: () => boolean = () => false): Promise<{ readonly session: string; readonly seen: Seen } | null> => {
  const id = await place(left)
  if (id === null) return null
  try {
    const house = await limited(30, openHouse(compiled, seed, "play"))
    const session: Session = { house, touch: new Map(), until: Date.now() + IDLE, busy: true, since: Date.now() }
    sessions.set(id, session)
    opening.delete(id)
    const seen = await limited(40, (async () => {
      for (const name of NAMES) await house.open(name)
      await house.guest("Ada")!.page.bringToFront()
      await pause(300)
      return look(session, "Ada", [], [])
    })())
    session.busy = false
    session.until = Date.now() + IDLE
    // Whoever asked has gone in the meantime, and nobody else knows this session.
    if (left()) {
      await closePlay(id)
      return null
    }
    return { session: id, seen }
  } catch (error) {
    await closePlay(id)
    throw error
  } finally {
    opening.delete(id)
  }
}

/** Does something with a session, one thing at a time. One that hangs is closed. */
const using = async <A>(id: string, seconds: number, work: (session: Session) => Promise<A>): Promise<A | null> => {
  const session = sessions.get(id)
  if (session === undefined || session.busy) return null
  session.busy = true
  session.since = Date.now()
  try {
    return await limited(seconds, work(session))
  } catch (error) {
    await closePlay(id)
    throw error
  } finally {
    session.busy = false
    session.until = Date.now() + IDLE
  }
}
/** All the actions of one turn together. */
const TURN_MS = 24_000

export const actPlay = (id: string, who: string, actions: ReadonlyArray<Action>): Promise<Seen | null> =>
  using(id, 50, async (session) => {
    const name = who === "Grace" ? "Grace" : "Ada"
    const guest = session.house.guest(name)
    if (guest === undefined) return null
    await guest.page.bringToFront()
    await controlsOf(guest)
    await session.house.freeze(false)
    const notes: Array<string> = []
    const pictures: Array<{ of: string; jpeg: string }> = []
    const began = performance.now()
    for (const [at, action] of actions.slice(0, 8).entries()) {
      if (performance.now() - began > TURN_MS) {
        notes.push(`Time was up after ${at} actions.`)
        break
      }
      pictures.push(...await perform(session, guest, action, notes))
    }
    return look(session, name, pictures.slice(-6), notes)
  })

/** One last look: the same moment on a phone that folds open, in the dark. */
export const widePlay = (id: string): Promise<string | null> =>
  using(id, 20, async (session) => {
    const ada = session.house.guest("Ada")
    if (ada === undefined) return null
    await ada.page.bringToFront()
    await session.house.dark("Ada", true)
    await ada.page.setViewportSize(WIDE).catch(() => undefined)
    await pause(300)
    const jpeg = await session.house.picture("Ada", 55)
    await ada.page.setViewportSize(PHONE).catch(() => undefined)
    await session.house.dark("Ada", false)
    return jpeg
  })

export const closePlay = async (id: string): Promise<void> => {
  const session = sessions.get(id)
  sessions.delete(id)
  // Not waited for long: a page that hangs may never close.
  if (session === undefined) return
  const done = await Promise.race([session.house.close().then(() => true), pause(5000).then(() => false)])
  // A browser that can't even close a page is of no use to anyone.
  if (!done) dropBrowser("play")
}
