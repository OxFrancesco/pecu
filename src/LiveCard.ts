import { Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
import { type CardLook, liveCard } from "./card.ts"
import { cardCells, CELL } from "./dots.ts"
import { landFlight } from "./flight.ts"

const Phase = Schema.Literals(["writing", "testing", "fixing", "ready", "failed", "gone"])

const args = {
  art: Schema.NullOr(Schema.String),
  phase: Phase,
  written: Schema.Number,
  code: Schema.NullOr(Schema.String),
  /** `lobby`: the big one people wait with and share. `small`: one of many on a page. */
  size: Schema.Literals(["lobby", "small"])
}

const run = (node: HTMLElement, first: CardLook & { readonly size: "lobby" | "small" }, changes: Stream.Stream<CardLook>) =>
  Effect.gen(function*() {
    const big = first.size === "lobby"
    const cells = big ? cardCells() : { width: Math.max(40, Math.floor(node.clientWidth / CELL)), height: Math.max(40, Math.floor(node.clientHeight / CELL)) }
    // What was asked for may still be in the air as dots. The card waits for them, unseen, in the place they fly to.
    if (big) node.dataset.waiting = ""
    let look: CardLook = first
    const flown = big ? yield* Effect.promise(() => landFlight(node)) : false
    const card = yield* Effect.acquireRelease(
      Effect.sync(() => liveCard(node, { ...cells, look, words: big, still: !big, enter: big && !flown && first.art !== null })),
      (live) => Effect.sync(() => live.stop())
    )
    delete node.dataset.waiting
    node.dataset.landed = flown ? "flown" : "here"
    yield* changes.pipe(Stream.runForEach((next) => Effect.sync(() => {
      look = next
      card.set(next)
    })))
  }).pipe(Effect.scoped)

/** Draws an app's card inside `node`, and moves it from one state to the next. */
export const DrawCard = Mount.makeStream(
  "DrawCard",
  { args },
  (node: HTMLElement, first, changes) => Stream.callback<never>(() => run(node, first, changes))
)
