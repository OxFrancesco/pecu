import type { Colours } from "./paint-canvas.ts"
import type { Gpu } from "./paint-gpu.ts"

type Painters = typeof import("./paint-gpu.ts")
interface Studio { readonly gpu: Gpu; readonly painters: Painters; readonly lost: Promise<unknown> }

let studio: Promise<Studio | null> | null = null
/** One GPU for the whole page, or null where the browser has none. One that the processor plays is slower than a canvas. */
const openStudio = (): Promise<Studio | null> =>
  studio ??= (async () => {
    const maker = (navigator as { gpu?: { requestAdapter: () => Promise<{ info?: { isFallbackAdapter?: boolean } } | null> } }).gpu
    const adapter = await maker?.requestAdapter()
    if (adapter == null || adapter.info?.isFallbackAdapter === true) return null
    const painters = await import("./paint-gpu.ts")
    const gpu = await painters.start()
    const lost = gpu.lost.then(() => {
      studio = Promise.resolve(null)
      gpu.dispose()
    })
    return { gpu, painters, lost }
  })().catch(() => null)

interface Painter<Shot> {
  readonly canvas: HTMLCanvasElement
  readonly draw: (shot: Shot) => void
  readonly stop: () => void
}
/** What moves in one place on the page. */
export interface Play<Shot, P extends Painter<Shot>> {
  readonly onCanvas: (colours: Colours) => P
  readonly onGpu: (painters: Painters, gpu: Gpu, colours: Colours) => Promise<P>
  readonly shot: () => Shot
}

/**
 * Draws a play in `node` for as long as someone can see it, at the screen's own pace. It starts on a canvas at once and moves
 * to the GPU when that is ready, in the middle of a step if need be: both draw the same moment the same way.
 */
export const perform = <Shot, P extends Painter<Shot>>(node: HTMLElement, make: () => Play<Shot, P>, still: boolean) => {
  let stopped = false
  let frame = 0
  let seen = true
  /** Goes up with every new size or theme, so that a painter that comes late for the old one is not used. */
  let round = 0
  let play: Play<Shot, P>
  let painter: P | null = null

  const show = (fresh: P, by: "canvas" | "gpu") => {
    fresh.draw(play.shot())
    node.prepend(fresh.canvas)
    painter?.stop()
    painter = fresh
    node.dataset.stage = by
  }
  const draw = () => {
    frame = 0
    if (stopped) return
    try {
      painter?.draw(play.shot())
    } catch {
      // The GPU went away in the middle of a frame. The canvas takes over as soon as that is known, below.
    }
    run()
  }
  const run = () => { if (frame === 0 && !stopped && !still && seen && !document.hidden) frame = requestAnimationFrame(draw) }
  const begin = () => {
    const mine = ++round
    play = make()
    const colours = { ink: getComputedStyle(node).color, paper: getComputedStyle(document.body).backgroundColor }
    show(play.onCanvas(colours), "canvas")
    run()
    if (still) return
    void openStudio().then(async (open) => {
      if (open === null || stopped || mine !== round) return
      const fresh = await play.onGpu(open.painters, open.gpu, colours)
      if (stopped || mine !== round) return fresh.stop()
      show(fresh, "gpu")
      void open.lost.then(() => { if (!stopped && mine === round) begin() })
    }).catch(() => undefined)
  }
  begin()

  let [wide, high, dense] = [node.clientWidth, node.clientHeight, devicePixelRatio]
  const sized = new ResizeObserver(() => {
    if (Math.abs(node.clientWidth - wide) < 1 && Math.abs(node.clientHeight - high) < 1 && dense === devicePixelRatio) return
    ;[wide, high, dense] = [node.clientWidth, node.clientHeight, devicePixelRatio]
    begin()
  })
  sized.observe(node)
  const watching = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? true
    run()
  })
  watching.observe(node)
  document.addEventListener("visibilitychange", run)
  const themes = new MutationObserver(begin)
  themes.observe(document.documentElement, { attributeFilter: ["class"] })
  return {
    painter: () => painter!,
    redraw: () => { if (still) painter?.draw(play.shot()) },
    stop: () => {
      stopped = true
      cancelAnimationFrame(frame)
      sized.disconnect()
      watching.disconnect()
      themes.disconnect()
      document.removeEventListener("visibilitychange", run)
      painter?.stop()
      delete node.dataset.stage
    }
  }
}
