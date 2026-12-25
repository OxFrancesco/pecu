import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { api } from "../../convex/_generated/api"
import { COPY } from "../../shared/copy.ts"
import { takeChosen, takePayment } from "../arrival.ts"
import { Backend } from "../Backend.ts"
import { PageBar } from "../parts.ts"
import { PlanSheet } from "../parts/PlanSheet.ts"

const PageMessage = UiSchema.TaggedEnum({ ConfirmedPayment: { reason: Schema.String }, Ignored: {} })

class ConfirmPayment extends Command.Service<ConfirmPayment>()("planPage/ConfirmPayment", { args: { session: Schema.String }, success: PageMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ session }) =>
      backend.act(api.billing.confirm, { session }).pipe(
        Effect.match({ onSuccess: () => PageMessage.ConfirmedPayment({ reason: "" }), onFailure: ({ reason }) => PageMessage.ConfirmedPayment({ reason }) })
      )
  }))
}

/** What someone has, what else there is, and the bill. Stripe's pages come back here. */
export const PlanPage = Html.component({
  name: "PlanPage",
  model: Schema.Struct({
    /** The plan they had chosen before they signed in by email. */
    chosen: Schema.NullOr(Schema.Literals(["each", "three", "seven"])),
    error: Schema.String
  }),
  message: PageMessage,
  restore: false
}).make({
  init: ($) => {
    const start = $.set({ chosen: takeChosen(), error: "" })
    const paid = takePayment()
    return paid === null ? start : start.run(ConfirmPayment.make({ session: paid }))
  },
  update: { ConfirmedPayment: ($, { reason }) => $.evolve({ error: reason }), Ignored: ($) => $.model },
  view: (h, model) =>
    h.div.class("home mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      PageBar(h, { title: COPY.plan.title }),
      h.main.class("flex flex-col gap-6 pt-4 pb-12").children(
        model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
        PlanSheet(h, { key: "plan", props: { open: true, slug: null, chosen: model.chosen }, onEmit: { RequestedClose: () => PageMessage.Ignored() } })
      )
    )
}).pipe(Component.provide([ConfirmPayment.layer]))
