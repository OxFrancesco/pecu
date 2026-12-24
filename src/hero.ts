import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import type { Picture } from "../shared/art.ts"
import { clamp, threshold } from "../shared/scene.ts"
import { loadPicture } from "./card.ts"
import { calm, CELL, clock, lightness, packed } from "./dots.ts"
import { heroOnCanvas, type HeroPainter, walkerOnCanvas, type WalkerPainter } from "./paint-canvas.ts"
import { perform } from "./stage.ts"
import { between, crossing, CROSSING, type Dots, LOOP, rising, RISING, type Scene, sceneOf, type Shot, SPREAD, TRAVEL, trailOnly, type Turn } from "./walk.ts"

const DAWN = 1.1

/** A picked idea's picture in dots, on the ground behind the mascot. */
const cellsOf = (picture: Picture, scene: Scene, dark: boolean): ReadonlyArray<number> => {
  const side = Math.round(scene.size * 0.86)
  const left = Math.max(4, Math.round(scene.cx - scene.size * 0.62 - side))
  const top = scene.line - side + Math.round(side * 0.04)
  const cells: Array<number> = []
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const from = Math.floor(y / side * picture.size) * picture.size + Math.floor(x / side * picture.size)
      if (picture.there[from]! < 0.5) continue
      const tone = clamp(dark ? picture.light[from]! * 1.15 : 1.08 - picture.light[from]!, 0.03, 0.97)
      if (tone > threshold(left + x, top + y)) cells.push(left + x, top + y)
    }
  }
  return cells
}

/**
 * The top of the landing page: the mascot walks in out of a light made of dots, and goes on walking. Behind it trail the dots it
 * is made of. When someone picks an idea they become that app's picture, and it takes that along. It rests while nobody sees it.
 */
const hero = (node: HTMLElement) => {
  const still = calm()
  const began = still ? -Infinity : clock()
  let art: string | null = null
  let picture: Picture | null = null
  let scene = sceneOf(40, 40)
  let dots: Dots = new Float32Array(0)
  /** Where the dots are, or are going: a picture's cells, or their trail. */
  let load: ReadonlyArray<number> | null = null
  let left = -Infinity
  // One moment of the walk where both feet are on the ground, for people who want nothing to move.
  const placeNow = () => still ? 0.004 : (clock() / LOOP) % 1

  const carry = () => picture === null ? null : cellsOf(picture, scene, lightness(packed(getComputedStyle(node).color)) > 0.5)
  const stage = perform<Shot, HeroPainter>(node, () => {
    // Everything again, for another size or another theme. Nothing walks in twice.
    scene = sceneOf(Math.max(40, Math.floor(node.clientWidth / CELL)), Math.max(40, Math.floor(node.clientHeight / CELL)))
    load = carry()
    dots = load === null ? trailOnly(scene) : between(scene, load, load, 0)
    left = -Infinity
    return {
      onCanvas: (colours) => {
        const made = heroOnCanvas(scene, colours)
        made.dots(dots)
        return made
      },
      onGpu: async (painters, gpu, colours) => {
        const made = await painters.heroOnGpu(gpu, scene, colours, dots)
        // Someone may have picked an idea while the shaders were made.
        made.dots(dots)
        return made
      },
      shot: () => ({ place: placeNow(), lit: 1 - (1 - clamp((clock() - began) / DAWN)) ** 3, since: Math.min(clock() - left, 60), carries: load !== null })
    }
  }, still)

  const go = (to: ReadonlyArray<number> | null) => {
    dots = to === null && load === null ? trailOnly(scene) : between(scene, load, to, (placeNow() + (TRAVEL + SPREAD) / LOOP) % 1)
    load = to
    left = still ? -Infinity : clock()
    stage.painter().dots(dots)
    stage.redraw()
  }
  const set = (name: string | null) => {
    if (name === art) return
    art = name
    picture = null
    if (name === null) return go(null)
    void loadPicture(name).then((loaded) => {
      if (art !== name) return
      picture = loaded
      go(carry())
    })
  }
  return {
    set,
    stop: () => {
      art = null
      stage.stop()
    }
  }
}

export const ShowHero = Mount.makeStream(
  "ShowHero",
  { args: { art: Schema.NullOr(Schema.String) } },
  (node: HTMLElement, first, changes) => Stream.callback<never>(() =>
    Effect.gen(function*() {
      const shown = yield* Effect.acquireRelease(Effect.sync(() => hero(node)), (made) => Effect.sync(made.stop))
      shown.set(first.art)
      yield* changes.pipe(Stream.runForEach(({ art }) => Effect.sync(() => shown.set(art))))
    }).pipe(Effect.scoped))
)

/** The small ones further down: one goes over to the second screen and back, the other is a folded card that gets up. */
const walker = (node: HTMLElement, does: "crosses" | "rises") => {
  const began = clock()
  let hopped = -Infinity
  /** Up and down again. The walk goes on underneath, so its loop stays whole. */
  const off = () => {
    const t = (clock() - hopped) / 0.38
    return t > 1 ? 0 : 4 * t * (1 - t) * 9
  }
  const stage = perform<Turn, WalkerPainter>(node, () => {
    const { clientWidth: width, clientHeight: height } = node
    // One unit of the mascot in CSS pixels. The card that gets up is as large as the ones beside it.
    const unit = Number.parseFloat(getComputedStyle(node).getPropertyValue("--unit"))
    const time = (loop: number) => Math.max(0, clock() - began) % loop
    return {
      onCanvas: (colours) => walkerOnCanvas(width, height, unit, colours),
      onGpu: (painters, gpu, colours) => painters.walkerOnGpu(gpu, width, height, unit, colours),
      shot: () => {
        if (does === "crosses") return { ...crossing(time(CROSSING), width, unit), off: off() }
        const turn = rising(time(RISING), unit)
        // The canvas starts this far to the left of the card, for the leg that comes out there.
        return { ...turn, x: turn.x + 24 }
      }
    }
  }, false)
  return { stop: stage.stop, hop: () => { if (clock() - hopped > 0.38) hopped = clock() } }
}
export const Walks = Mount.makeStream(
  "Walks",
  // It hops once whenever `hops` goes up.
  { args: { does: Schema.Literals(["crosses", "rises"]), hops: Schema.Number } },
  (node: HTMLElement, { does }, changes) => Stream.callback<never>(() =>
    Effect.gen(function*() {
      const made = yield* Effect.acquireRelease(Effect.sync(() => calm() ? null : walker(node, does)), (one) => Effect.sync(() => one?.stop()))
      yield* changes.pipe(Stream.runForEach(({ hops }) => Effect.sync(() => { if (hops > 0) made?.hop() })))
    }).pipe(Effect.andThen(Effect.never), Effect.scoped))
)

/** Says once that something came into view. */
export const Seen = Mount.makeStream(
  "Seen",
  { args: {} },
  (node: HTMLElement) => Stream.callback<true>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const watching = new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          watching.disconnect()
          Queue.offerUnsafe(queue, true)
        }, { threshold: 0.55 })
        watching.observe(node)
        return watching
      }),
      (watching) => Effect.sync(() => watching.disconnect())
    ).pipe(Effect.andThen(Effect.never), Effect.scoped))
)
