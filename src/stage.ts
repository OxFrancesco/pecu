import type { Colours } from "./paint-canvas.ts"
import type { Gpu } from "./paint-gpu.ts"

type Painters = typeof import("./paint-gpu.ts")
/** `users` hear it when the GPU is gone. */
interface Studio { readonly gpu: Gpu; readonly painters: Painters; readonly users: Set<() => void> }

let studio: Promise<Studio | null> | null = null
/** One GPU for the whole page, or null where the browser has none. One that the processor plays is slower than a canvas. */
const openStudio = (): Promise<Studio | null> =>
  studio ??= (async () => {
    interface Adapter { readonly isFallbackAdapter?: boolean; readonly info?: { readonly isFallbackAdapter?: boolean } }
    const adapter = await (navigator as { gpu?: { requestAdapter: () => Promise<Adapter | null> } }).gpu?.requestAdapter()
    if (adapter == null || adapter.info?.isFallbackAdapter === true || adapter.isFallbackAdapter === true) return null
    const painters = await import("./paint-gpu.ts")
    const gpu = await painters.start()
    const open: Studio = { gpu, painters, users: new Set() }
    void gpu.lost.then(() => {
      studio = Promise.resolve(null)
      gpu.dispose()
      for (const goOn of [...open.users]) goOn()
    })
    return open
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
  let onGpu = false
  let waiting: ReturnType<typeof setTimeout> | undefined
  /** The studio it is a user of. */
  let mine: Studio | null = null
  let gpuFailed = false

  const show = (fresh: P, gpu: boolean) => {
    fresh.draw(play.shot())
    node.prepend(fresh.canvas)
    painter?.stop()
    painter = fresh
    onGpu = gpu
    node.dataset.stage = gpu ? "gpu" : "canvas"
  }
  const draw = () => {
    frame = 0
    if (stopped) return
    try {
      painter?.draw(play.shot())
    } catch (error) {
      if (!onGpu) throw error
      return goOn()
    }
    run()
  }
  const run = () => { if (frame === 0 && !stopped && !still && seen && !document.hidden) frame = requestAnimationFrame(draw) }
  /** The GPU is gone, or it can't do this. The canvas goes on from the same moment, for good. */
  const goOn = () => {
    if (stopped) return
    gpuFailed = true
    begin()
  }
  const moveToGpu = async (now: number, colours: Colours) => {
    const open = await openStudio()
    if (open === null || stopped || now !== round) return
    const fresh = await play.onGpu(open.painters, open.gpu, colours)
    if (stopped || now !== round) return fresh.stop()
    try {
      show(fresh, true)
    } catch {
      fresh.stop()
      return goOn()
    }
    mine = open
    open.users.add(goOn)
  }
  /** `after` is how long to wait for the GPU: while someone drags the window's edge, a new size comes with every frame. */
  const begin = (after = 0) => {
    const now = ++round
    clearTimeout(waiting)
    play = make()
    const colours = { ink: getComputedStyle(node).color, paper: getComputedStyle(document.body).backgroundColor }
    show(play.onCanvas(colours), false)
    run()
    if (!still && !gpuFailed) waiting = setTimeout(() => void moveToGpu(now, colours).catch(() => { gpuFailed = true }), after)
  }
  begin()

  let [wide, high] = [node.clientWidth, node.clientHeight]
  const sized = new ResizeObserver(() => {
    if (Math.abs(node.clientWidth - wide) < 1 && Math.abs(node.clientHeight - high) < 1) return
    ;[wide, high] = [node.clientWidth, node.clientHeight]
    begin(250)
  })
  sized.observe(node)
  // The window moved to a screen with finer or coarser pixels.
  let density: MediaQueryList
  const denser = () => {
    begin(250)
    watchDensity()
  }
  const watchDensity = () => {
    density = matchMedia(`(resolution: ${devicePixelRatio}dppx)`)
    density.addEventListener("change", denser, { once: true })
  }
  watchDensity()
  const watching = new IntersectionObserver((entries) => {
    seen = entries.at(-1)?.isIntersecting ?? true
    run()
  })
  watching.observe(node)
  document.addEventListener("visibilitychange", run)
  const themes = new MutationObserver(() => begin(250))
  themes.observe(document.documentElement, { attributeFilter: ["class"] })
  return {
    painter: () => painter!,
    redraw: () => { if (still) painter?.draw(play.shot()) },
    stop: () => {
      stopped = true
      cancelAnimationFrame(frame)
      clearTimeout(waiting)
      sized.disconnect()
      watching.disconnect()
      themes.disconnect()
      density.removeEventListener("change", denser)
      document.removeEventListener("visibilitychange", run)
      mine?.users.delete(goOn)
      painter?.stop()
      delete node.dataset.stage
    }
  }
}
