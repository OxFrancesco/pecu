import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { calm } from "./dots.ts"

/**
 * What fingers do to cards. While a finger is down the card is the finger: its place is written as it comes, without easing.
 * Once it lifts, a spring takes over at the speed the finger had, and can be caught again on its way.
 */

/** Held this long, a card comes off the page. Before that a move is a scroll, and letting go is a tap. */
const LIFT = 280
/** Held still this long, its settings open. */
const OPEN = 520
/** Fingers never lie quite still. */
const SLOP = 9
const MOUSE_SLOP = 5
/** The click that belongs to a press comes right after it. Later ones are new. */
const CLICK = 350

interface Point {
  readonly x: number
  readonly y: number
}

export const buzz = (ms: number) => {
  try {
    navigator.vibrate?.(ms)
  } catch {
    // Not every browser lets a page do this.
  }
}

/** The finger's speed over its last moments, in pixels a second. */
const makeTrail = () => {
  let trail: Array<{ x: number; y: number; at: number }> = []
  return {
    start: () => { trail = [] },
    add: (x: number, y: number) => {
      const at = performance.now()
      trail = [...trail.filter((one) => at - one.at < 90), { x, y, at }]
    },
    speed: (): Point => {
      const [first, last] = [trail[0], trail.at(-1)]
      // A finger that stopped before it lifted throws nothing.
      if (first === undefined || last === undefined || last.at - first.at < 12 || performance.now() - last.at > 60) return { x: 0, y: 0 }
      const seconds = (last.at - first.at) / 1000
      const most = (value: number) => Math.max(-3000, Math.min(3000, value))
      return { x: most((last.x - first.x) / seconds), y: most((last.y - first.y) / seconds) }
    }
  }
}

// A spring of half a second with a bounce of 0.2.
const STIFFNESS = (2 * Math.PI / 0.5) ** 2
const DAMPING = 4 * Math.PI * (1 - 0.2) / 0.5

/** Brings something from where it is to where it belongs. Returns a way to catch it, or null when it is there already. */
const spring = (from: Point, to: Point, speed: Point, write: (at: Point) => void, done: () => void): (() => Point) | null => {
  let { x, y } = from
  if (calm()) {
    write(to)
    done()
    return null
  }
  let [vx, vy] = [speed.x, speed.y]
  let last = performance.now()
  let frame = 0
  const step = (now: number) => {
    let left = Math.min(0.064, Math.max(0, now - last) / 1000)
    last = now
    for (; left > 0; left -= 1 / 240) {
      const dt = Math.min(left, 1 / 240)
      vx += (-STIFFNESS * (x - to.x) - DAMPING * vx) * dt
      vy += (-STIFFNESS * (y - to.y) - DAMPING * vy) * dt
      x += vx * dt
      y += vy * dt
    }
    if (Math.hypot(x - to.x, y - to.y) < 0.4 && Math.hypot(vx, vy) < 12) {
      write(to)
      done()
      return
    }
    write({ x, y })
    frame = requestAnimationFrame(step)
  }
  frame = requestAnimationFrame(step)
  return () => {
    cancelAnimationFrame(frame)
    return { x, y }
  }
}

export type Held =
  /** Held still, right-clicked, or asked for with the keyboard. */
  | { readonly kind: "open"; readonly slug: string; readonly how: "touch" | "mouse" | "keyboard" }
  /** It moved after all, so its settings go away again. */
  | { readonly kind: "close" }
  | { readonly kind: "arranged"; readonly slugs: ReadonlyArray<string>; readonly slug: string }

/**
 * A grid of cards that can be held: still for the settings, moving to put one somewhere else. A quick swipe still scrolls and
 * a tap still opens. With a mouse a card moves at once, and a right click opens the settings.
 */
const holdCards = (list: HTMLElement, tell: (held: Held) => void) => {
  const stop = new AbortController()
  const trail = makeTrail()
  let phase: "idle" | "waiting" | "lifted" | "open" | "dragging" | "settling" = "idle"
  let card: HTMLElement | null = null
  let pointer = -1
  /** What the last press was made with. A long press asks for a menu too, and not every browser says with what. */
  let kind = ""
  let pressedAt = -Infinity
  let start: Point = { x: 0, y: 0 }
  let finger: Point = { x: 0, y: 0 }
  let moved: Point = { x: 0, y: 0 }
  let scrolled = 0
  let timers: Array<ReturnType<typeof setTimeout>> = []
  let slots: ReadonlyArray<Point> = []
  let from = 0
  let to = 0
  let frame = 0
  /** Until when a click is the end of a hold and not a tap. */
  let swallow = 0
  let release: (() => Point) | null = null
  /** What had the focus in here, and until when it should get it back. */
  let focused: { readonly node: HTMLElement; readonly until: number } | null = null
  let keyed = -Infinity
  /** The order the keyboard asked for last. The page may not show it yet when the next key comes. */
  let asked: ReadonlyArray<string> = []

  const items = () => [...list.children].filter((one): one is HTMLElement => one instanceof HTMLElement && one.dataset.slug !== undefined)
  const wait = (ms: number, work: () => void) => void timers.push(setTimeout(work, ms))
  const forget = () => {
    for (const timer of timers) clearTimeout(timer)
    timers = []
  }
  const put = (item: HTMLElement, at: Point) => { item.style.translate = at.x === 0 && at.y === 0 ? "" : `${at.x}px ${at.y}px` }

  /** Everything lies where the page has it. */
  const rest = () => {
    forget()
    cancelAnimationFrame(frame)
    release?.()
    release = null
    delete list.dataset.sorting
    for (const item of [...items(), ...(card === null ? [] : [card])]) {
      item.style.translate = ""
      delete item.dataset.lifted
      delete item.dataset.moving
    }
    card = null
    phase = "idle"
  }

  const lift = () => {
    if (card === null || !card.isConnected) return rest()
    phase = "lifted"
    swallow = Infinity
    card.dataset.lifted = ""
  }
  const open = (how: "touch" | "mouse" | "keyboard") => {
    if (card === null || !card.isConnected) return rest()
    forget()
    phase = "open"
    tell({ kind: "open", slug: card.dataset.slug!, how })
    // The page may have reasons not to open them. Then the card doesn't wait for them to close.
    wait(700, () => { if (phase === "open" && list.dataset.open === undefined) rest() })
  }

  /** Where each of the others goes when the held card is at `to`. */
  const makeRoom = () => {
    const all = items()
    const order = all.map((_, at) => at)
    order.splice(to, 0, ...order.splice(from, 1))
    order.forEach((item, slot) => {
      if (item !== from) put(all[item]!, { x: slots[slot]!.x - slots[item]!.x, y: slots[slot]!.y - slots[item]!.y })
    })
  }
  const track = () => {
    if (card === null) return
    moved = { x: finger.x - start.x, y: finger.y - start.y + (scrollY - scrolled) }
    put(card, moved)
    const at = { x: slots[from]!.x + moved.x, y: slots[from]!.y + moved.y }
    const far = (slot: Point) => Math.hypot(slot.x - at.x, slot.y - at.y)
    let nearest = to
    // The place it has now is a little closer than it is, so a card between two doesn't flicker.
    slots.forEach((slot, index) => { if (far(slot) < far(slots[nearest]!) - (nearest === to ? 14 : 0)) nearest = index })
    if (nearest !== to) {
      to = nearest
      makeRoom()
    }
  }
  /** Near the top or the bottom of the screen the page comes along. */
  const follow = () => {
    if (phase !== "dragging") return
    const edge = 72
    const low = innerHeight - edge
    const past = finger.y < edge ? finger.y - edge : finger.y > low ? finger.y - low : 0
    if (past !== 0) {
      const before = scrollY
      scrollBy(0, Math.max(-14, Math.min(14, past / 5)))
      if (scrollY !== before) track()
    }
    frame = requestAnimationFrame(follow)
  }
  const drag = () => {
    if (card === null) return
    forget()
    if (phase === "open") tell({ kind: "close" })
    const all = items()
    from = to = all.indexOf(card)
    if (from < 0) return rest()
    slots = all.map((item) => ({ x: item.offsetLeft, y: item.offsetTop }))
    // From here on, so it doesn't jump by what it took to tell a drag from a hold.
    start = finger
    scrolled = scrollY
    phase = "dragging"
    list.dataset.sorting = ""
    card.dataset.moving = ""
    trail.start()
    frame = requestAnimationFrame(follow)
  }
  const settle = () => {
    if (card === null) return
    cancelAnimationFrame(frame)
    phase = "settling"
    delete card.dataset.lifted
    const held = card
    const home = { x: slots[to]!.x - slots[from]!.x, y: slots[to]!.y - slots[from]!.y }
    release = spring(moved, home, trail.speed(), (at) => {
      moved = at
      put(held, at)
    }, commit)
  }
  const commit = () => {
    release = null
    if (to === from || card === null) return rest()
    const slug = card.dataset.slug!
    const slugs = items().map((item) => item.dataset.slug!)
    slugs.splice(to, 0, ...slugs.splice(from, 1))
    tell({ kind: "arranged", slugs, slug })
    // The page puts the cards in their new order, and `changed` sees that. If it never does, they go back.
    wait(700, () => { if (phase === "settling") rest() })
  }

  // Cards came, went or changed places. After a drop that is the new order, and in the same moment nothing is out of place any
  // more. In the middle of a hold it is another device, and the places the drag was measured by are gone.
  /** Where the cards are, for the ones that close a gap. */
  let places = new Map<HTMLElement, Point>()
  const learn = () => { places = new Map(items().map((item) => [item, { x: item.offsetLeft, y: item.offsetTop }])) }
  /** A card that went leaves a gap, and one that came needs one: the others slide there. */
  const closeUp = () => {
    const before = places
    learn()
    if (phase !== "idle" && phase !== "open" || calm()) return
    // After a drag the finger and the others brought them there already.
    if (before.size === places.size) return
    for (const [item, at] of places) {
      const was = before.get(item)
      if (was === undefined || (was.x === at.x && was.y === at.y)) continue
      item.animate({ translate: [`${was.x - at.x}px ${was.y - at.y}px`, "0 0"] }, { duration: 260, easing: "cubic-bezier(0.77, 0, 0.175, 1)" })
    }
  }
  const changed = new MutationObserver(() => {
    closeUp()
    // The page shows it now. From here on what it shows counts, whoever changes it.
    if (asked.length > 0 && items().every((item, at) => item.dataset.slug === asked[at])) asked = []
    // Moving an element takes the focus off it.
    if (document.activeElement === document.body && focused !== null && focused.node.isConnected && performance.now() < focused.until) {
      focused.node.focus({ preventScroll: performance.now() - keyed > 1000 })
    }
    if (phase === "idle") return
    const gone = card?.isConnected !== true
    if ((phase === "waiting" || phase === "open" || phase === "lifted") && !gone) return
    if (phase === "open") tell({ kind: "close" })
    pointer = -1
    if (swallow === Infinity) swallow = performance.now() + CLICK
    rest()
  })
  changed.observe(list, { childList: true })
  learn()
  const sizes = new ResizeObserver(learn)
  sizes.observe(list)

  const on = <K extends keyof GlobalEventHandlersEventMap>(target: EventTarget, name: K, work: (event: GlobalEventHandlersEventMap[K]) => void, options: AddEventListenerOptions = {}) =>
    target.addEventListener(name, work as EventListener, { signal: stop.signal, ...options })
  const cardOf = (event: Event) => {
    const target = event.target as Element | null
    return target?.closest?.("[data-settings]") != null ? null : target?.closest?.<HTMLElement>("[data-slug]") ?? null
  }

  // The tap that closes the settings does only that. Without this it would also press, or start typing in, what lies under it.
  let closing = 0
  on(document, "pointerdown", (event) => {
    kind = event.pointerType
    pressedAt = performance.now()
    list.dataset.pointed = ""
    // Two fingers zoom. They never hold a card.
    if (!event.isPrimary) {
      if (phase === "waiting" || phase === "lifted") rest()
      return
    }
    closing = phase === "open" && event.button === 0 && event.pointerId !== pointer && (event.target as Element | null)?.closest?.(".card-settings") == null ? Infinity : 0
  }, { capture: true })
  const only = (event: Event) => {
    if (performance.now() > closing) return
    if (event.cancelable) event.preventDefault()
    event.stopPropagation()
  }
  on(document, "touchend", only, { capture: true, passive: false })
  on(document, "mousedown", only, { capture: true })
  on(document, "click", only, { capture: true })

  on(list, "pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return
    swallow = 0
    const item = cardOf(event)
    if (item === null || phase === "open") return
    finger = start = { x: event.clientX, y: event.clientY }
    pointer = event.pointerId
    if (phase === "settling") {
      if (release !== null && item === card) {
        // Caught on its way.
        moved = release()
        release = null
        start = { x: finger.x - moved.x, y: finger.y - moved.y }
        scrolled = scrollY
        phase = "dragging"
        swallow = Infinity
        item.dataset.lifted = ""
        trail.start()
        frame = requestAnimationFrame(follow)
        return
      }
      if (release !== null) {
        release()
        commit()
      }
      return
    }
    if (phase !== "idle") return
    card = item
    phase = "waiting"
    if (event.pointerType !== "mouse") {
      wait(LIFT, () => {
        lift()
        buzz(10)
      })
      wait(OPEN, () => open("touch"))
    }
  })
  const up = () => {
    pointer = -1
    if (swallow === Infinity) swallow = performance.now() + CLICK
    if (closing === Infinity) closing = performance.now() + CLICK
    if (phase === "waiting") rest()
    else if (phase === "lifted") open("touch")
    else if (phase === "dragging") settle()
  }
  on(window, "pointermove", (event) => {
    if (closing === Infinity && event.pointerType === "mouse" && event.buttons === 0) closing = 0
    if (event.pointerId !== pointer || phase === "idle" || phase === "settling") return
    // The button came up outside the window, where nobody hears it.
    if (event.pointerType === "mouse" && event.buttons === 0) return up()
    finger = { x: event.clientX, y: event.clientY }
    if (phase === "dragging") {
      trail.add(finger.x, finger.y)
      return track()
    }
    const far = Math.hypot(finger.x - start.x, finger.y - start.y)
    if (phase === "waiting") {
      if (far <= (event.pointerType === "mouse" ? MOUSE_SLOP : SLOP)) return
      if (event.pointerType !== "mouse") return rest()
      lift()
      drag()
    } else if (far > SLOP) drag()
  }, { passive: true })
  on(window, "pointerup", (event) => {
    if (closing === Infinity) closing = performance.now() + CLICK
    if (event.pointerId === pointer) up()
  })
  on(window, "pointercancel", (event) => {
    if (closing === Infinity) closing = performance.now() + CLICK
    if (event.pointerId !== pointer) return
    pointer = -1
    if (swallow === Infinity) swallow = performance.now() + CLICK
    if (phase === "dragging") settle()
    else if (phase !== "open" && phase !== "settling") rest()
  })
  on(window, "blur", () => {
    if (closing === Infinity) closing = 0
    if (kind === "mouse" && pointer !== -1) up()
  })
  // The page may scroll under a finger that swipes, but not under one that holds a card.
  on(list, "touchmove", (event) => {
    if ((phase === "lifted" || phase === "open" || phase === "dragging") && event.cancelable) event.preventDefault()
  }, { passive: false })
  on(list, "contextmenu", (event) => {
    const item = cardOf(event)
    if (item === null) return
    event.preventDefault()
    const pressed = performance.now() - pressedAt < 2000
    // A finger that is held asks for this too, and its own settings are on their way.
    if ((pressed && kind !== "mouse") || (phase !== "idle" && phase !== "waiting")) return
    card = item
    lift()
    swallow = 0
    open(pressed ? "mouse" : "keyboard")
  })
  on(list, "dragstart", (event) => event.preventDefault())
  on(list, "click", (event) => {
    if (performance.now() > swallow) return
    swallow = 0
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true })
  on(list, "keydown", (event) => {
    const item = cardOf(event)
    if (!event.altKey || item === null || phase !== "idle") return
    const all = items()
    const shown = all.map((one) => one.dataset.slug!)
    const slugs = performance.now() - keyed < 700 && asked.length === shown.length && shown.every((slug) => asked.includes(slug)) ? [...asked] : shown
    const at = slugs.indexOf(item.dataset.slug!)
    const wide = Math.max(1, all.filter((one) => one.offsetTop === all[0]!.offsetTop).length)
    const right = getComputedStyle(list).direction === "rtl" ? -1 : 1
    const by = { ArrowLeft: -right, ArrowRight: right, ArrowUp: -wide, ArrowDown: wide }[event.key]
    if (by === undefined) return
    event.preventDefault()
    const next = Math.max(0, Math.min(all.length - 1, at + by))
    if (next === at) return
    slugs.splice(next, 0, ...slugs.splice(at, 1))
    keyed = performance.now()
    asked = slugs
    tell({ kind: "arranged", slugs, slug: item.dataset.slug! })
  })
  // A card gets the focus back when its settings close. The ring around it is for someone at a keyboard.
  on(document, "keydown", () => { delete list.dataset.pointed }, { capture: true })
  on(list, "focusin", (event) => { focused = { node: event.target as HTMLElement, until: Infinity } })
  on(list, "focusout", () => { if (focused !== null) focused = { ...focused, until: performance.now() + 50 } })

  return {
    /** Whose settings are open now, whoever opened them. */
    show: (slug: string | null) => {
      if (slug === null) {
        if (phase === "open") rest()
        return
      }
      if (phase !== "idle") return
      card = items().find((item) => item.dataset.slug === slug) ?? null
      if (card === null) return
      card.dataset.lifted = ""
      phase = "open"
    },
    stop: () => {
      stop.abort()
      changed.disconnect()
      sizes.disconnect()
      rest()
    }
  }
}

/** `open`: whose settings are showing. */
export const HoldCards = Mount.makeStream(
  "HoldCards",
  { args: { open: Schema.NullOr(Schema.String) } },
  (node: HTMLElement, _first, changes) => Stream.callback<Held>((queue) =>
    Effect.gen(function*() {
      const cards = yield* Effect.acquireRelease(
        Effect.sync(() => holdCards(node, (held) => void Queue.offerUnsafe(queue, held))),
        (made) => Effect.sync(made.stop)
      )
      yield* changes.pipe(Stream.runForEach(({ open }) => Effect.sync(() => cards.show(open))))
    })
  )
)

/** Like pulling on rubber: the further, the less it gives. */
const GIVE = 260
const stretch = (by: number) => Math.sign(by) * (1 - 1 / ((Math.abs(by) * 0.62) / GIVE + 1)) * GIVE
/** How far a finger went to pull it there. */
const unstretch = (at: number) => Math.sign(at) * (GIVE / 0.62) * (Math.abs(at) / Math.max(1, GIVE - Math.abs(at)))

/** The one big card. It gives when it is pulled and comes back, and a flick to the side turns it to its QR code or its picture. */
const tossCard = (node: HTMLElement, turn: () => void) => {
  const stop = new AbortController()
  const trail = makeTrail()
  let pointer = -1
  let kind = ""
  let start: Point = { x: 0, y: 0 }
  let touched: Point = { x: 0, y: 0 }
  let at: Point = { x: 0, y: 0 }
  /** How far the finger went since it came down. The card itself goes less far. */
  let pulled: Point = { x: 0, y: 0 }
  let phase: "idle" | "waiting" | "side" | "free" = "idle"
  let timer: ReturnType<typeof setTimeout> | undefined
  let release: (() => Point) | null = null
  const write = (next: Point) => {
    at = next
    node.style.translate = next.x === 0 && next.y === 0 ? "" : `${next.x}px ${next.y}px`
    node.style.rotate = next.x === 0 ? "" : `${next.x / 34}deg`
  }
  const on = <K extends keyof GlobalEventHandlersEventMap>(target: EventTarget, name: K, work: (event: GlobalEventHandlersEventMap[K]) => void, options: AddEventListenerOptions = {}) =>
    target.addEventListener(name, work as EventListener, { signal: stop.signal, ...options })
  const end = (cancelled: boolean) => {
    pointer = -1
    clearTimeout(timer)
    const was = phase
    phase = "idle"
    delete node.dataset.lifted
    if (was === "idle" || was === "waiting") return
    const speed = trail.speed()
    const sideways = Math.abs(pulled.x) > Math.abs(pulled.y) * 1.4
    if (!cancelled && sideways && (Math.abs(pulled.x) > 90 || (Math.abs(speed.x) > 400 && Math.sign(speed.x) === Math.sign(pulled.x)))) turn()
    release = spring(at, { x: 0, y: 0 }, speed, write, () => { release = null })
  }
  // Two fingers zoom, also when the second one comes down beside the card.
  on(document, "pointerdown", (event) => { if (!event.isPrimary && pointer !== -1) end(true) }, { capture: true })
  on(node, "pointerdown", (event) => {
    kind = event.pointerType
    if (!event.isPrimary || event.button !== 0) return
    pointer = event.pointerId
    const caught = release?.() ?? { x: 0, y: 0 }
    release = null
    pulled = { x: 0, y: 0 }
    touched = { x: event.clientX, y: event.clientY }
    start = { x: event.clientX - unstretch(caught.x), y: event.clientY - unstretch(caught.y) }
    trail.start()
    phase = caught.x === 0 && caught.y === 0 ? "waiting" : "free"
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (phase !== "waiting") return
      phase = "free"
      node.dataset.lifted = ""
      buzz(10)
    }, LIFT)
  })
  on(window, "pointermove", (event) => {
    if (event.pointerId !== pointer || phase === "idle") return
    if (event.pointerType === "mouse" && event.buttons === 0) return end(false)
    const by = { x: event.clientX - start.x, y: event.clientY - start.y }
    if (phase === "waiting") {
      if (Math.hypot(by.x, by.y) < SLOP) return
      clearTimeout(timer)
      if (event.pointerType !== "mouse" && Math.abs(by.y) > Math.abs(by.x)) {
        // That is the page's to scroll.
        phase = "idle"
        return
      }
      phase = event.pointerType === "mouse" ? "free" : "side"
    }
    trail.add(event.clientX, event.clientY)
    pulled = { x: event.clientX - touched.x, y: event.clientY - touched.y }
    write({ x: stretch(by.x), y: phase === "free" ? stretch(by.y) : 0 })
  }, { passive: true })
  on(window, "pointerup", (event) => { if (event.pointerId === pointer) end(false) })
  on(window, "pointercancel", (event) => { if (event.pointerId === pointer) end(true) })
  on(window, "blur", () => { if (kind === "mouse" && pointer !== -1) end(true) })
  on(node, "touchmove", (event) => {
    if ((phase === "free" || phase === "side") && event.cancelable) event.preventDefault()
  }, { passive: false })
  on(node, "contextmenu", (event) => { if (kind !== "mouse") event.preventDefault() })
  on(node, "dragstart", (event) => event.preventDefault())
  return () => {
    stop.abort()
    clearTimeout(timer)
    release?.()
    write({ x: 0, y: 0 })
  }
}

export const TossCard = Mount.makeStream(
  "TossCard",
  { args: {} },
  (node: HTMLElement) => Stream.callback<"turned">((queue) =>
    Effect.gen(function*() {
      yield* Effect.acquireRelease(Effect.sync(() => tossCard(node, () => void Queue.offerUnsafe(queue, "turned"))), (stop) => Effect.sync(stop))
      return yield* Effect.never
    })
  )
)
