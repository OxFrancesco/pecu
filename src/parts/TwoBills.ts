import { Command, Component, Mount, Query, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { calm } from "../dots.ts"
import { Seen, Walks } from "../hero.ts"
import { Mark, SmallPass } from "../parts.ts"

const SAY = COPY.landing
const Side = Schema.Literals(["mine", "theirs"])
type Side = typeof Side.Type

const Tick = Schema.Struct({ side: Side, item: Schema.Number, on: Schema.Boolean })
const Bill = Schema.Struct({
  picked: Schema.Array(Schema.Boolean),
  last: Schema.NullOr(Tick),
  done: Schema.Struct({ mine: Schema.Number, theirs: Schema.Number }),
  /** When this browser heard of its last tap from Convex. */
  heard: Schema.Number,
  /** When the bill was deleted, an hour after it was made. Taps from before that are gone with it. */
  since: Schema.Number
})
const EMPTY: typeof Bill.Type = { picked: SAY.bill.items.map(() => false), last: null, done: { mine: 0, theirs: 0 }, heard: 0, since: 0 }

/** The bill as Convex has it. Nobody asks for it before the two screens come into view. */
class SharedBill extends Query.StreamService<SharedBill>()("landing/SharedBill", { args: { key: Schema.String, wanted: Schema.Boolean }, success: Bill }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ key, wanted }) => wanted
      ? Stream.suspend(() => {
        let known = EMPTY
        return (backend.watch(api.demo.open, { key }) as Stream.Stream<Omit<typeof Bill.Type, "heard" | "since"> | null>).pipe(Stream.map((bill) => {
          if (bill === null) return known = known.last === null ? known : { ...EMPTY, since: performance.now() }
          // Coming back from the background, Convex says the same again. That is no news.
          const news = bill.done.mine !== known.done.mine || bill.done.theirs !== known.done.theirs
          return known = { ...bill, heard: news ? performance.now() : known.heard, since: known.since }
        }))
      })
      : Stream.succeed(EMPTY)
  }))
}

const BillsMessage = UiSchema.TaggedEnum({
  Saw: {},
  /** Nobody has tapped yet, so the first tick comes by itself. It goes the same way as any other. */
  Began: {},
  Tapped: { side: Side, item: Schema.Number },
  Sent: {},
  /** Convex keeps trying without a connection, so nothing is refused. After a while it is said anyway. */
  Waited: { tap: Schema.Number },
  Refused: { tap: Schema.Number }
})

class SendTick extends Command.Service<SendTick>()("landing/SendTick", { args: { key: Schema.String, side: Side, item: Schema.Number, on: Schema.Boolean, tap: Schema.Number }, success: BillsMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return (tick) => backend.mutate(api.demo.tick, tick).pipe(Effect.match({ onSuccess: () => BillsMessage.Sent(), onFailure: () => BillsMessage.Refused({ tap: tick.tap }) }))
  }))
}

const Tap = Schema.Struct({ side: Side, item: Schema.Number, on: Schema.Boolean, tap: Schema.Number, at: Schema.Number })
interface Known { readonly bill: typeof Bill.Type; readonly taps: ReadonlyArray<typeof Tap.Type> }

const onItsWay = (bill: typeof Bill.Type, one: typeof Tap.Type) => one.tap > bill.done[one.side] && one.at > bill.since

/** What one screen shows: what Convex says, and on the screen that was tapped also what is still on its way there. */
const screen = ({ bill, taps }: Known, side: Side) => {
  const sent = taps.filter((one) => one.side === side && onItsWay(bill, one))
  const picked = bill.picked.map((on, item) => sent.findLast((one) => one.item === item)?.on ?? on)
  const own = sent.at(-1)
  const last = own ?? bill.last
  const from = last !== null && last.side !== side ? taps.find((one) => one.side === last.side && one.tap === bill.done[last.side]) : undefined
  return { picked, last, took: from === undefined ? null : Math.max(1, Math.round(bill.heard - from.at)) }
}

/** The same dinner bill on two screens. A tap on one goes to Convex, and the other hears it from there. */
export const TwoBills = Html.component({
  name: "TwoBills",
  model: Schema.Struct({ key: Schema.String, seen: Schema.Boolean, count: Schema.Number, taps: Schema.Array(Tap), refused: Schema.Boolean, late: Schema.Number, tapped: Schema.Boolean }),
  message: BillsMessage,
  queries: { bill: { query: SharedBill, args: ({ model }) => ({ key: model.key, wanted: model.seen }) } },
  restore: false
}).make({
  init: () => ({
    key: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    seen: false, count: 0, taps: [], refused: false, late: 0, tapped: false
  }),
  update: {
    Saw: ($) => $.evolve({ seen: true }),
    Began: ($) => {
      if ($.model.count > 0) return $.model
      const tick = { side: "mine" as const, item: 0, on: true, tap: 1 }
      return $.evolve({ count: 1, taps: () => [{ ...tick, at: performance.now() }] }).run(SendTick.make({ key: $.model.key, ...tick }))
    },
    Tapped: ($, { side, item }) => {
      const bill = AsyncResult.isSuccess($.queries.bill) ? $.queries.bill.value : EMPTY
      const tick = { side, item, on: !screen({ bill, taps: $.model.taps }, side).picked[item]!, tap: $.model.count + 1 }
      return $.evolve({
        // Someone who taps has seen it, however little of it is on their screen.
        seen: true, tapped: true, count: tick.tap, refused: false,
        // Whatever is still on its way stays, and the last one that arrived, for its time.
        taps: (taps) => [...taps.filter((one) => onItsWay(bill, one) || one.tap === bill.done[one.side]), { ...tick, at: performance.now() }]
      }).run(SendTick.make({ key: $.model.key, ...tick }))
    },
    Sent: ($) => $.evolve({ refused: false }),
    Waited: ($, { tap }) => $.evolve({ late: tap }),
    // It never got there, so it isn't on the screen that was tapped either.
    Refused: ($, { tap }) => $.evolve({ refused: true, taps: (taps) => taps.filter((one) => one.tap !== tap) })
  },
  subscriptions: ({ model }) => [
    model.seen && model.count === 0 && Subscription.make("begin", 0, () => Stream.fromEffect(Effect.as(Effect.sleep(calm() ? "100 millis" : "900 millis"), BillsMessage.Began()))),
    model.count > 0 && Subscription.make("wait", model.count, () => Stream.fromEffect(Effect.as(Effect.sleep("4 seconds"), BillsMessage.Waited({ tap: model.count }))))
  ],
  view: (h, model) => {
    const bill = AsyncResult.isSuccess(h.queries.bill) ? h.queries.bill.value : EMPTY
    const lost = model.refused || (model.late === model.count && model.taps.some((one) => one.tap === model.late && onItsWay(bill, one)))
    const one = (side: Side) => {
      const { picked, last, took } = screen({ bill, taps: model.taps }, side)
      const heard = last !== null && last.side !== side
      return h.div.key(side).attrs({ role: "group", "aria-label": SAY.share.screens[side], "data-side": side }).class("bill-side").children(
        h.div.class("bill").children(
        h.div.class("bill-top").children(SmallPass(h, { art: "receipt", phase: "ready" }), h.span.class("bill-title").children(SAY.bill.title)),
        h.div.class("bill-items").children(
          SAY.bill.items.map((name, item) =>
            h.button.key(name).attrs({ type: "button", "aria-pressed": picked[item] === true ? "true" : "false", "data-picked": picked[item] === true ? "" : undefined })
              .on("click", BillsMessage.Tapped({ side, item })).class("bill-item").children(
                // The row that Convex just changed on this screen.
                heard && last.item === item && h.span.key(`wave-${bill.done[last.side]}`).class("bill-wave").attr("aria-hidden", "true"),
                h.span.key("name").children(name),
                h.span.key("check").class("bill-check").children(Icon(h, { name: "check" }))
              ))
        ),
        h.div.class("bill-note").attrs({ "data-shown": last !== null || lost ? "" : undefined, "aria-atomic": "true", "aria-live": model.tapped ? "polite" : "off" }).children(
          lost && side === "mine"
            ? SAY.share.offline
            : last !== null && h.span.children(SAY.share.note(SAY.bill.items[last.item]!.toLowerCase(), last.on, heard, last.side))
        )
        ),
        // About the way there, so not part of the app.
        h.p.class("bill-took").children(heard && took !== null && !lost ? SAY.share.took(took) : "")
      )
    }
    return h.div.attr("data-seen", model.seen ? "" : undefined).class("two-bills").onMount(Seen({}).pipe(Mount.map(() => BillsMessage.Saw()))).children(
      h.div.attr("aria-hidden", "true").class("crosser").children(
        Mark(h),
        model.seen && h.div.class("crosser-way").onMount(Walks({ does: "crosses", hops: bill.done.mine + bill.done.theirs }))
      ),
      one("mine"),
      one("theirs")
    )
  }
}).pipe(Component.provide([SharedBill.layer, SendTick.layer]))
