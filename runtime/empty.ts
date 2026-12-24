import { Mount } from "@effect/ui"
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { artOf, readArt } from "../shared/art.ts"
import { makeScene, threshold } from "../shared/scene.ts"
import * as Bridge from "./bridge.ts"

const CELL = 2
const CELLS = 96

/** The picture of an empty list, in dots. The page around the app has the file: the app itself has no network. */
const draw = (node: HTMLElement, name: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: CELLS, height: CELLS })
      canvas.style.cssText = `width:${CELLS * CELL}px;height:${CELLS * CELL}px;image-rendering:pixelated;display:block`
      node.append(canvas)
      const context = canvas.getContext("2d")!
      const image = context.createImageData(CELLS, CELLS)
      const scene = makeScene(CELLS, CELLS, { words: false })
      const tones = new Float32Array(CELLS * CELLS)
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches
      let stopped = false
      let shown = -1
      let since = 0
      let last = 0
      let seen = true
      let frame = 0
      let ready = false
      const paint = (at: number) => {
        frame = 0
        if (stopped || !seen || document.hidden) return
        // A slow drift behind a list nobody has started: a dozen frames a second is plenty.
        if (at - last > 80) {
          last = at
          const dark = document.documentElement.classList.contains("dark")
          const age = (at - since) / 1000
          scene.tones(tones, { time: still ? 3 : at / 1000, dark, formed: 1, printed: still ? 1 : Math.min(1, age / 0.9), sinceReady: null, slip: 0, taps: [] })
          for (let i = 0; i < tones.length; i++) {
            const on = tones[i]! > threshold(i % CELLS, Math.floor(i / CELLS))
            image.data[i * 4] = image.data[i * 4 + 1] = image.data[i * 4 + 2] = dark ? 255 : 0
            image.data[i * 4 + 3] = on ? 255 : 0
          }
          context.putImageData(image, 0, 0)
          shown++
        }
        if (!still || shown < 0) run()
      }
      const run = () => {
        if (ready && !stopped && frame === 0) frame = requestAnimationFrame(paint)
      }
      const watching = new IntersectionObserver((entries) => {
        seen = entries.at(-1)?.isIntersecting ?? true
        if (seen) run()
      })
      watching.observe(node)
      document.addEventListener("visibilitychange", run)
      void Bridge.picture(name).then((bytes) => {
        if (bytes === null || stopped) return
        scene.setPicture(readArt(bytes))
        since = performance.now()
        ready = true
        run()
      })
      return () => {
        stopped = true
        cancelAnimationFrame(frame)
        watching.disconnect()
        document.removeEventListener("visibilitychange", run)
        canvas.remove()
      }
    }),
    (stop) => Effect.sync(stop)
  )

const DrawPicture = Mount.makeStream(
  "DrawPicture",
  { args: { name: Schema.String } },
  (node: HTMLElement, first) => Stream.callback<never>(() => Effect.gen(function*() {
    yield* draw(node, first.name)
    return yield* Effect.never
  }))
)

/** What a list shows before anyone has added to it: a picture, what to do first, and the control that does it. */
export const Empty = <M, A extends View.Children<M> = readonly []>(h: Html.H<M>, options: {
  readonly art?: string | undefined
  readonly text: string
  readonly action?: A | undefined
  /** Apps made before there were pictures name an icon. */
  readonly icon?: string | undefined
}) => {
  const name = artOf(options.art ?? "") ?? "package"
  return h.div.class("flex flex-col items-center gap-4 px-6 pt-2 pb-6 text-center").children(
    h.div.key(name).attr("aria-hidden", "true").class("size-48").onMount(DrawPicture({ name })),
    h.p.class("-mt-3 max-w-64 text-base font-medium text-balance").children(options.text),
    options.action !== undefined && h.div.class("flex flex-wrap justify-center gap-2").children(options.action)
  )
}
