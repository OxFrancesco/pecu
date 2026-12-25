import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { COPY } from "../shared/copy.ts"
import { clamp, threshold } from "../shared/scene.ts"
import { calm, CELL, packed } from "./dots.ts"
import { buzz } from "./gestures.ts"
import { foldingSheet, foldsAt } from "./origami.ts"

/**
 * Hold to delete. While the button is held it fills with dots and the app's card folds up like paper. Let go, and it opens again.
 * Held to the end, the paper flies into the bin on the button.
 */

/** Seconds until it counts. */
const HOLD = 1.1
/** Milliseconds the paper is in the air, and until the bin has shut on it. */
const TOSS = 560
const SHUT = 170
/** A finger may slide this far off the button. */
const SLOP = 24
/** How wide the edge of the dots is, in dots. */
const EDGE = 18

/** The card as paper, over the place where it is on the page. Null when there is none, or when it is folded already. */
const paperOf = (card: HTMLElement | null) => {
  const pass = card?.querySelector<HTMLElement>(".pass-small") ?? null
  const front = pass?.querySelector<HTMLCanvasElement>(".dots") ?? null
  if (pass === null || front === null || pass.dataset.folding !== undefined || calm()) return null
  const box = pass.getBoundingClientRect()
  if (box.width === 0) return null
  const quarter = box.width / 4
  const { canvas, draw } = foldingSheet(front, box.width)
  canvas.className = "held-paper"
  canvas.setAttribute("aria-hidden", "true")
  Object.assign(canvas.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.width}px`, transformOrigin: `${quarter}px ${quarter}px` })
  draw(0)
  document.body.append(canvas)
  // The settings are above everything on the page, and the paper has to fly in front of them.
  if ("showPopover" in canvas) {
    canvas.popover = "manual"
    canvas.showPopover()
  }
  pass.dataset.folding = ""
  return {
    fold: (at: number) => {
      draw(at)
      // It stays in the middle of its place while it gets smaller.
      const { over, up } = foldsAt(at)
      canvas.style.transform = `translate(${quarter * over}px, ${quarter * up}px)`
    },
    /** Through the air into `bin`. */
    toss: (bin: DOMRect): Promise<unknown> => {
      const from = { x: box.left + quarter * 2, y: box.top + quarter * 2 }
      const to = { x: bin.left + bin.width / 2 - from.x, y: bin.top + bin.height * 0.42 - from.y }
      const small = (bin.width * 0.5) / (quarter * 2)
      const steps = Array.from({ length: 25 }, (_, n) => n / 24)
      // Up first, and then it falls: the arc is what makes it a throw.
      const high = Math.max(70, 90 - Math.min(0, to.y) * 0.3)
      return canvas.animate(steps.map((t) => ({
        transform: `translate(${quarter + to.x * t}px, ${quarter + to.y * t - high * 4 * t * (1 - t)}px) rotate(${t * 200}deg) scale(${1 + (small - 1) * t ** 0.8})`,
        opacity: t > 0.96 ? 0 : 1
      })), { duration: TOSS, easing: "linear", fill: "forwards" }).finished.catch(() => undefined)
    },
    remove: () => canvas.remove(),
    /** The card lies there again. Not when it has begun to fold by itself, for a change to its app. */
    lay: () => {
      canvas.remove()
      if (pass.querySelector(".paper") === null) delete pass.dataset.folding
    }
  }
}

const holdButton = (node: HTMLElement, card: () => string | null, tell: (what: "held" | "binned") => void) => {
  const stop = new AbortController()
  const dots = node.querySelector<HTMLCanvasElement>(".hold-dots")!
  const over = node.querySelector<HTMLElement>(".hold-over")!
  const aloud = node.parentElement!.querySelector<HTMLElement>("[role=status]")!
  const context = dots.getContext("2d")!
  let image: ImageData | null = null
  let red = 0
  let held = 0
  let pressed = false
  let done = false
  let frame = 0
  let last = 0
  let ticks = 0
  let paper: ReturnType<typeof paperOf> = null
  let pointer = -1
  let keyed = 0
  let again: ReturnType<typeof setTimeout> | undefined

  const paint = () => {
    const { width, height } = node.getBoundingClientRect()
    if (image === null || dots.width !== Math.ceil(width / CELL)) {
      dots.width = Math.max(1, Math.ceil(width / CELL))
      dots.height = Math.max(1, Math.ceil(height / CELL))
      image = context.createImageData(dots.width, dots.height)
      red = packed(getComputedStyle(node).getPropertyValue("--destructive"))
    }
    const pixels = new Uint32Array(image.data.buffer)
    const edge = held * (dots.width + EDGE)
    for (let y = 0, i = 0; y < dots.height; y++) for (let x = 0; x < dots.width; x++, i++) pixels[i] = clamp((edge - x) / EDGE) > threshold(x, y) ? red : 0
    context.putImageData(image, 0, 0)
    over.style.clipPath = `inset(0 ${clamp(100 - ((edge - EDGE / 2) / dots.width) * 100, 0, 100)}% 0 0)`
    paper?.fold(held)
  }
  /** Counts the times it was made as new: what was under way before that has no say any more. */
  let life = 0
  const finish = async () => {
    const mine = life
    const gone = () => stop.signal.aborted || life !== mine
    done = true
    tell("held")
    buzz(18)
    node.dataset.done = ""
    node.dataset.open = ""
    const bin = over.querySelector("svg")!
    const thrown = paper
    if (thrown !== null) await thrown.toss(bin.getBoundingClientRect())
    else if (!calm()) await new Promise((resolve) => setTimeout(resolve, SHUT))
    // Whoever took the button away in the meantime also put the paper back, and nothing is deleted.
    if (gone()) return
    thrown?.remove()
    delete node.dataset.open
    if (!calm()) {
      bin.animate({ translate: ["0 0", "0 2px", "0 0"] }, { duration: SHUT, easing: "cubic-bezier(0.23, 1, 0.32, 1)" })
      await new Promise((resolve) => setTimeout(resolve, SHUT))
    }
    if (gone()) return
    paper = null
    tell("binned")
    // By then the page has faded what was left of the card. If the app couldn't be deleted, its card is there again.
    if (thrown !== null) setTimeout(thrown.lay, 500)
  }
  const step = (now: number) => {
    frame = 0
    const seconds = Math.min(0.05, (now - last) / 1000)
    last = now
    // Slow and even on the way there, and quick back.
    held = pressed ? Math.min(1, held + seconds / HOLD) : Math.max(0, held - seconds * (held * 9 + 0.7))
    paint()
    if (pressed && held >= 0.4 && ticks === 0) {
      ticks = 1
      buzz(6)
    }
    if (held === 1) return void finish()
    if (held === 0 && !pressed) {
      paper?.lay()
      paper = null
      return
    }
    frame = requestAnimationFrame(step)
  }
  const run = () => {
    if (frame !== 0 || done) return
    last = performance.now()
    frame = requestAnimationFrame(step)
  }
  const press = () => {
    if (pressed || done) return
    pressed = true
    ticks = held > 0.4 ? 1 : 0
    const name = card()
    paper ??= paperOf(name === null ? null : document.getElementById(name))
    buzz(6)
    run()
  }
  const letGo = () => {
    pressed = false
    pointer = -1
  }
  /** The words on the button, for someone who can't hold it. */
  const words = (text: string) => {
    for (const one of node.querySelectorAll(".hold-words")) (one.firstChild as Text).data = text
  }
  const disarm = () => {
    clearTimeout(again)
    if (again === undefined) return
    again = undefined
    words(COPY.site.delete)
    aloud.textContent = ""
  }
  /** As new, for another card or another time. */
  const reset = () => {
    life++
    cancelAnimationFrame(frame)
    frame = 0
    letGo()
    disarm()
    done = false
    held = 0
    delete node.dataset.done
    delete node.dataset.open
    paper?.lay()
    paper = null
    paint()
  }

  const on = <K extends keyof HTMLElementEventMap>(target: EventTarget, name: K, work: (event: HTMLElementEventMap[K]) => void) =>
    target.addEventListener(name, work as EventListener, { signal: stop.signal })
  on(node, "pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return
    node.setPointerCapture(event.pointerId)
    press()
    pointer = event.pointerId
  })
  // A second finger means something else.
  document.addEventListener("pointerdown", (event) => { if (!event.isPrimary) letGo() }, { signal: stop.signal, capture: true })
  addEventListener("blur", letGo, { signal: stop.signal })
  on(node, "pointermove", (event) => {
    if (event.pointerId !== pointer) return
    if (event.pointerType === "mouse" && event.buttons === 0) return letGo()
    const { bottom, left, right, top } = node.getBoundingClientRect()
    if (event.clientX < left - SLOP || event.clientX > right + SLOP || event.clientY < top - SLOP || event.clientY > bottom + SLOP) letGo()
  })
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"] as const) on(node, name, letGo)
  on(node, "blur", () => {
    letGo()
    disarm()
  })
  on(node, "contextmenu", (event) => event.preventDefault())
  on(node, "keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    if (!event.repeat) press()
  })
  on(node, "keyup", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    keyed = performance.now()
    letGo()
  })
  // A screen reader or a voice presses without a finger or a key, and can't hold. It is asked once more instead.
  on(node, "click", (event) => {
    if (event.detail !== 0 || done || performance.now() - keyed < 100) return
    if (again === undefined) {
      words(COPY.site.deleteAgain)
      aloud.textContent = COPY.site.deleteAgain
      again = setTimeout(disarm, 8000)
      return
    }
    disarm()
    cancelAnimationFrame(frame)
    held = 1
    paint()
    void finish()
  })
  // While the bin shuts no key does anything either. The page itself keeps presses away from what is around it.
  document.addEventListener("keydown", (event) => {
    if (node.dataset.done === undefined) return
    event.preventDefault()
    event.stopPropagation()
  }, { signal: stop.signal, capture: true })
  document.addEventListener("visibilitychange", letGo, { signal: stop.signal })
  // The paper is over the place the card had.
  addEventListener("resize", () => {
    if (done) return
    letGo()
    held = 0
    paint()
    paper?.lay()
    paper = null
  }, { signal: stop.signal })

  return {
    reset,
    stop: () => {
      stop.abort()
      clearTimeout(again)
      cancelAnimationFrame(frame)
      paper?.lay()
    }
  }
}

export const HoldToDelete = Mount.makeStream(
  "HoldToDelete",
  // `open`: what the button is in. It stays on the page for a moment after it was closed, and may be opened again in that moment.
  { args: { card: Schema.NullOr(Schema.String), open: Schema.Boolean } },
  (node: HTMLElement, first, changes) => Stream.callback<"held" | "binned">((queue) =>
    Effect.gen(function*() {
      let now: { readonly card: string | null; readonly open: boolean } = first
      const button = yield* Effect.acquireRelease(
        Effect.sync(() => holdButton(node, () => now.card, (what) => void Queue.offerUnsafe(queue, what))),
        (made) => Effect.sync(made.stop)
      )
      yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => {
        const fresh = next.card !== now.card || (next.open && !now.open)
        now = next
        if (fresh) button.reset()
      })))
    })
  )
)
