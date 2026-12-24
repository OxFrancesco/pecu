/**
 * What people expect their fingers to do in any app on a phone, without the app knowing: a row that can be deleted goes with
 * a swipe towards its start, and a swipe across the page goes to the next tab. It presses the buttons that are there, so the
 * app hears the same as from a tap.
 */

const SLOP = 9
/** A swipe has to go this far across a row to mean it. A fast one may be shorter, but never short. */
const FAR = 0.42
const FAST = 0.75
const FAST_FAR = 0.24
const TAB = 56
const TAB_FAST = 0.55
/** The click that belongs to a press comes right after it. Later ones are new. */
const CLICK = 350

const STYLES = `
li[data-row]:has([data-swipe-delete]) { touch-action: pan-y pinch-zoom; }
main:has([data-tabs]) { touch-action: pan-y pinch-zoom; }
.swipe-delete { position: fixed; z-index: 1; display: flex; align-items: center; justify-content: flex-end; overflow: hidden; pointer-events: none;
  background: var(--destructive); color: var(--destructive-foreground); }
.swipe-delete[data-rtl] { justify-content: flex-start; }
.swipe-delete > svg { flex: none; width: 1.25rem; height: 1.25rem; margin-inline: 1.125rem; scale: 0.8; opacity: 0.7;
  transition: scale 160ms cubic-bezier(0.23, 1, 0.32, 1), opacity 160ms cubic-bezier(0.23, 1, 0.32, 1); }
.swipe-delete[data-sure] > svg { scale: 1.1; opacity: 1; }
@media (prefers-reduced-motion: reduce) { .swipe-delete > svg { transition: none; } }
`
const TRASH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M10 7V4.5h4V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5"/></svg>`

const buzz = (ms: number) => {
  try {
    navigator.vibrate?.(ms)
  } catch {
    // Not every browser lets a page do this.
  }
}

/** Something under the finger that moves sideways itself, or takes text. */
const keepsSideways = (target: Element): boolean => {
  if (target.closest("input, textarea, select, canvas, [data-no-swipe], [role=slider]") !== null) return true
  for (let at: Element | null = target; at !== null && at !== document.body; at = at.parentElement) {
    if (at.scrollWidth > at.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(at).overflowX)) return true
  }
  return false
}

/** Something people could press right now. */
const canPress = (button: HTMLButtonElement): boolean =>
  !button.disabled && button.getAttribute("aria-disabled") !== "true" && button.closest("[inert]") === null && button.offsetParent !== null &&
  getComputedStyle(button).visibility !== "hidden" && getComputedStyle(button).pointerEvents !== "none"

/** One row on its way out or back. Each has its own, so the next can be swiped while the last is still leaving. */
const takeRow = (item: HTMLElement, button: HTMLButtonElement, gone: () => void) => {
  const width = item.offsetWidth
  // Where people read from right to left the button is on the left, and the row goes the other way.
  const way = getComputedStyle(item).direction === "rtl" ? 1 : -1
  const red = Object.assign(document.createElement("div"), { className: "swipe-delete", innerHTML: TRASH })
  if (way === 1) red.dataset.rtl = ""
  document.body.append(red)
  // A new row slides in, and with that transition it would trail behind the finger.
  item.style.transition = "none"
  let by = 0
  /** Where it was when the finger took it. */
  let base = 0
  let moving = 0
  let leaving = false
  const place = (to: number) => {
    by = to
    item.style.translate = to === 0 ? "" : `${to}px`
    const box = item.getBoundingClientRect()
    const gap = Math.max(0, to * way)
    red.style.cssText = `top:${box.top}px;height:${box.height}px;width:${gap}px;left:${way === -1 ? box.right : box.left - gap}px`
    const sure = gap > width * FAR
    if (sure !== (red.dataset.sure === "")) {
      if (sure) {
        red.dataset.sure = ""
        buzz(8)
      } else delete red.dataset.sure
    }
  }
  const clean = () => {
    moving++
    item.style.translate = ""
    item.style.transition = ""
    red.remove()
    gone()
  }
  const slide = (to: number, ms: number, done: () => void) => {
    const mine = ++moving
    const [start, began] = [by, performance.now()]
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    const step = (now: number) => {
      if (mine !== moving) return
      if (!item.isConnected) return clean()
      const t = still ? 1 : Math.min(1, Math.max(0, now - began) / ms)
      place(start + (to - start) * (1 - (1 - t) ** 4))
      if (t < 1) requestAnimationFrame(step)
      else done()
    }
    requestAnimationFrame(step)
  }
  return {
    /** False once it is on its way out. On its way back it can be caught. */
    hold: (): boolean => {
      if (leaving) return false
      moving++
      base = by
      return true
    },
    /** The finger went this far. The wrong way there is nowhere to go, so it only gives a little. */
    pull: (dx: number) => {
      const to = base + dx
      place(to * way < 0 ? to * 0.12 : to)
    },
    back: () => slide(0, 260, clean),
    /** `speed` in pixels a millisecond, towards the right. */
    drop: (speed: number) => {
      const gap = by * way
      const flicked = speed * way > FAST && gap > Math.max(72, width * FAST_FAR)
      if (!item.isConnected || !(gap > width * FAR || flicked) || !canPress(button)) return slide(0, 260, clean)
      leaving = true
      slide(width * way, 200, () => {
        button.click()
        const pressed = performance.now()
        const watch = () => {
          if (!item.isConnected) return clean()
          if (performance.now() - pressed < 350) return void requestAnimationFrame(watch)
          // An app that asks first keeps the row, and then it comes back.
          leaving = false
          slide(0, 260, clean)
        }
        requestAnimationFrame(watch)
      })
    }
  }
}

export const listenToFingers = () => {
  document.head.append(Object.assign(document.createElement("style"), { textContent: STYLES }))
  let pointer = -1
  let from = { x: 0, y: 0 }
  let last = { x: 0, at: 0 }
  let speed = 0
  let row: { readonly item: HTMLElement; readonly button: HTMLButtonElement } | null = null
  let tabs: HTMLElement | null = null
  let phase: "idle" | "waiting" | "row" | "tabs" = "idle"
  let swiped: ReturnType<typeof takeRow> | null = null
  /** The rows that aren't in their place. */
  const away = new Map<HTMLElement, ReturnType<typeof takeRow>>()
  let swallow = 0

  document.addEventListener("pointerdown", (event) => {
    swallow = 0
    if (event.pointerType === "mouse" || !(event.target instanceof Element)) return
    if (!event.isPrimary) {
      // Two fingers zoom.
      swiped?.back()
      swiped = null
      phase = "idle"
      return
    }
    const target = event.target
    // A sheet has its own swipe, and it lies over everything else.
    if (document.querySelector("[role=dialog]") !== null || keepsSideways(target)) return
    const item = target.closest<HTMLElement>("li[data-row]")
    const button = item?.querySelector<HTMLButtonElement>("[data-swipe-delete]") ?? null
    row = item !== null && button !== null && canPress(button) ? { item, button } : null
    tabs = item === null || button === null ? document.querySelector<HTMLElement>("main [data-tabs]") : null
    if (tabs?.contains(target) === true) tabs = null
    if (row === null && tabs === null) return
    pointer = event.pointerId
    from = { x: event.clientX, y: event.clientY }
    last = { x: event.clientX, at: event.timeStamp }
    speed = 0
    phase = "waiting"
  }, { passive: true })

  document.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer || phase === "idle") return
    const [dx, dy] = [event.clientX - from.x, event.clientY - from.y]
    const since = event.timeStamp - last.at
    // After a pause what came before says nothing: the finger may only shake as it lifts.
    if (since > 0) speed = (since > 60 ? 0 : speed * 0.4) + ((event.clientX - last.x) / since) * 0.6
    last = { x: event.clientX, at: event.timeStamp }
    if (phase === "waiting") {
      if (Math.hypot(dx, dy) < SLOP) return
      if (Math.abs(dy) > Math.abs(dx) * 0.6) {
        phase = "idle"
        return
      }
      if (row !== null) {
        const start = getComputedStyle(row.item).direction === "rtl" ? 1 : -1
        if (dx * start < 0) {
          phase = "idle"
          return
        }
        const { button, item } = row
        const taken = away.get(item) ?? takeRow(item, button, () => away.delete(item))
        away.set(item, taken)
        if (!taken.hold()) {
          phase = "idle"
          return
        }
        phase = "row"
        swiped = taken
      } else phase = "tabs"
      from = { ...from, x: event.clientX }
      swallow = Infinity
      return
    }
    if (phase === "row") swiped?.pull(dx)
  }, { passive: true })

  const end = (event: PointerEvent, cancelled: boolean) => {
    if (event.pointerId !== pointer) return
    pointer = -1
    if (swallow === Infinity) swallow = performance.now() + CLICK
    const was = phase
    phase = "idle"
    // A finger that stopped before it lifted throws nothing.
    if (event.timeStamp - last.at > 60) speed = 0
    if (was === "tabs" && tabs !== null && !cancelled) {
      const way = getComputedStyle(tabs).direction === "rtl" ? -1 : 1
      const dx = (event.clientX - from.x) * way
      const fast = speed * way
      const buttons = [...tabs.querySelectorAll<HTMLButtonElement>("button")]
      const at = buttons.findIndex((one) => one.getAttribute("aria-pressed") === "true")
      const step = dx < -TAB || (fast < -TAB_FAST && dx < -24) ? 1 : dx > TAB || (fast > TAB_FAST && dx > 24) ? -1 : 0
      const next = step === 0 || at < 0 ? undefined : buttons[at + step]
      if (next !== undefined && canPress(next)) next.click()
      return
    }
    if (was !== "row" || swiped === null) return
    if (cancelled) swiped.back()
    else swiped.drop(speed)
    swiped = null
  }
  document.addEventListener("pointerup", (event) => end(event, false))
  document.addEventListener("pointercancel", (event) => end(event, true))
  document.addEventListener("click", (event) => {
    // The end of a swipe is no tap. What the swipe itself presses isn't trusted, and goes through.
    if (performance.now() > swallow || !event.isTrusted) return
    swallow = 0
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true })
}
