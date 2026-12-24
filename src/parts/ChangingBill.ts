import { Mount, Subscription, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import { Icon } from "../../runtime/icons.ts"
import { COPY } from "../../shared/copy.ts"
import { calm } from "../dots.ts"
import { SmallPass } from "../parts.ts"

const SAY = COPY.landing
const STEPS = SAY.change.steps

/** Says whenever it comes into view or leaves it. */
const InView = Mount.makeStream(
  "InView",
  { args: {} },
  (node: HTMLElement) => Stream.callback<boolean>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        let near = false
        const say = () => { Queue.offerUnsafe(queue, near && !document.hidden) }
        const watching = new IntersectionObserver((entries) => {
          near = entries.at(-1)!.isIntersecting
          say()
        }, { threshold: 0.4 })
        watching.observe(node)
        document.addEventListener("visibilitychange", say)
        return () => {
          watching.disconnect()
          document.removeEventListener("visibilitychange", say)
        }
      }),
      (stop) => Effect.sync(stop)
    ).pipe(Effect.andThen(Effect.never), Effect.scoped))
)

const Phase = Schema.Literals(["typing", "folding", "folded", "open"])
const LoopMessage = UiSchema.TaggedEnum({ Moved: { seen: Schema.Boolean }, Passed: {} })

/** Milliseconds each letter takes, and each part of a round. */
const LETTER = 34
const long = (phase: typeof Phase.Type, step: number): number =>
  phase === "typing" ? STEPS[step]!.request.length * LETTER + 800 : phase === "folding" ? 700 : phase === "folded" ? 1500 : 3400

/**
 * One request after another: it is typed, the bill folds up while its card becomes the mascot, and it opens again with the
 * change in it. The last request leads back to the bill it started with, so it goes round for as long as someone looks.
 */
export const ChangingBill = Html.component({
  name: "ChangingBill",
  model: Schema.Struct({ seen: Schema.Boolean, step: Schema.Number, phase: Phase }),
  message: LoopMessage,
  restore: false
}).make({
  // Without motion it shows the first change, done.
  init: () => ({ seen: false, step: 0, phase: calm() ? "open" as const : "typing" as const }),
  update: {
    Moved: ($, { seen }) => $.evolve({ seen }),
    Passed: ($) => {
      const { phase, step } = $.model
      if (phase === "open") return $.evolve({ phase: () => "typing" as const, step: () => (step + 1) % STEPS.length })
      return $.evolve({ phase: () => phase === "typing" ? "folding" as const : phase === "folding" ? "folded" as const : "open" as const })
    }
  },
  subscriptions: ({ model }) => [
    model.seen && !calm() && Subscription.make("pass", `${model.step} ${model.phase}`, () => Stream.fromEffect(Effect.as(Effect.sleep(`${long(model.phase, model.step)} millis`), LoopMessage.Passed())))
  ],
  view: (h, model) => {
    const { step, phase } = model
    const now = STEPS[step]!
    const changed = phase === "folded" || phase === "open"
    const before = STEPS[(step + STEPS.length - 1) % STEPS.length]!.rows
    const rows = changed ? now.rows : before
    const isNew = (at: number) => changed && !before.some(([name, value]) => name === rows[at]![0] && value === rows[at]![1])
    /** Each row hangs from the one above it, as in a strip of paper. */
    const strip = (at: number): View.Children<typeof LoopMessage.Type, never> => {
      const row = rows[at]
      if (row === undefined) return []
      const [name, value] = row
      const ticked = name === SAY.change.ticked
      return [h.div.key("fold").class("fold").attr("data-way", at === 0 ? undefined : at % 2 === 1 ? "in" : "out").children(
        h.div.class("bill-item").attrs({ "data-picked": ticked ? "" : undefined, "data-new": isNew(at) ? "" : undefined }).children(
          h.span.children(name),
          h.span.class("bill-value").children(value, ticked && h.span.class("bill-check").children(Icon(h, { name: "check" })))
        ),
        strip(at + 1)
      )]
    }
    return h.div.attrs({ role: "img", "aria-label": calm() ? SAY.change.showsOne : SAY.change.shows, "data-state": phase }).class("one-bill")
      .onMount(InView({}).pipe(Mount.map((seen) => LoopMessage.Moved({ seen })))).children(
        h.p.key("request").class("bill-request").attr("data-typing", phase === "typing" ? "" : undefined).children(
          h.span.key(String(step)).children(
            // Words stay whole at the end of a line, so nothing moves while it is typed.
            now.request.split(/(?<= )/).map((word, at, words) => {
              const from = words.slice(0, at).join("").length
              return h.span.key(String(at)).class("typed-word").children(
                [...word].map((letter, n) => h.span.key(String(n)).class(model.seen || phase !== "typing" ? "typed" : "untyped").style({ animationDelay: `${(from + n) * LETTER + 250}ms` }).children(letter === " " ? "\u00a0" : letter))
              )
            })
          )
        ),
        h.div.key("bill").class("bill folding-bill").attr("data-shut", phase === "folding" || phase === "folded" ? "" : undefined).children(
          h.div.key("top").class("bill-top").children(
            SmallPass(h, { art: "receipt", phase: "ready", changing: phase === "folding" || phase === "folded" }),
            h.span.class("bill-title").children(SAY.bill.title)
          ),
          h.div.key("strip").class("bill-strip").children(strip(0))
        )
      )
  }
})
