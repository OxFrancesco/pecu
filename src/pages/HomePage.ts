import { Command, Component, Query, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { Button, IconButton, Section } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { takePayment } from "../arrival.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { cancelFlight, takeOff, warmUp } from "../flight.ts"
import { Logo, SmallPass, timeLeft } from "../parts.ts"
import { MyAccount, PlanSheet } from "../parts/PlanSheet.ts"
import { AppRoute } from "../routes.ts"

const Mine = Schema.Struct({ slug: Schema.String, title: Schema.String, status: Schema.String, expiresAt: Schema.Number, art: Schema.NullOr(Schema.String), changing: Schema.Boolean })

class MyApps extends Query.StreamService<MyApps>()("home/MyApps", { success: Schema.Array(Mine) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.apps.mine, { key: deviceKey }) as Stream.Stream<ReadonlyArray<typeof Mine.Type>>
  }))
}

const HomeMessage = UiSchema.TaggedEnum({
  UpdatedRequest: { value: Schema.String },
  PickedIdea: { value: Schema.String },
  SubmittedRequest: {},
  SucceededMakeApp: { slug: Schema.String },
  FailedMakeApp: { reason: Schema.String },
  ClickedPlan: {},
  RequestedClosePlan: {}
})

class MakeApp extends Command.Service<MakeApp>()("home/MakeApp", { args: { request: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ request }) =>
      Effect.sync(() => {
        const field = document.querySelector<HTMLTextAreaElement>("#request")
        const frame = field?.closest<HTMLElement>("[data-frame]")
        // The keyboard goes first, or the card would fly to the middle of half a screen.
        field?.blur()
        if (field && frame) takeOff(field, frame)
      }).pipe(
        Effect.andThen(backend.mutate(api.apps.make, { request, key: deviceKey })),
        Effect.match({
          onSuccess: (slug) => HomeMessage.SucceededMakeApp({ slug }),
          onFailure: ({ reason }) => {
            cancelFlight()
            return HomeMessage.FailedMakeApp({ reason })
          }
        }),
        Effect.onInterrupt(() => Effect.sync(cancelFlight))
      )
  }))
}

class ConfirmPayment extends Command.Service<ConfirmPayment>()("home/ConfirmPayment", { args: { session: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ session }) =>
      backend.act(api.billing.confirm, { session }).pipe(
        Effect.match({ onSuccess: () => HomeMessage.ClickedPlan(), onFailure: ({ reason }) => HomeMessage.FailedMakeApp({ reason }) })
      )
  }))
}

const FocusRequest = Command.make("FocusRequest", {}, () => Effect.sync(() => document.getElementById("request")?.focus()))

const GetReady = Command.make("GetReady", {}, () => Effect.sync(warmUp))

const Go = Router.navigable(AppRoute)

export const HomePage = Html.component({
  name: "HomePage",
  model: Schema.Struct({ request: Schema.String, sending: Schema.Boolean, error: Schema.String, plan: Schema.Boolean }),
  message: HomeMessage,
  queries: { mine: { query: MyApps, args: () => ({}) }, account: { query: MyAccount, args: () => ({}) } },
  // Never from the browser's history: it would show a list from before, with apps that are gone.
  restore: false
}).make({
  init: ($) => {
    const start = $.set({ request: "", sending: false, error: "", plan: false })
    const paid = takePayment()
    // Back from paying, the plan opens to show that it worked.
    return paid === null ? start : start.run(ConfirmPayment.make({ session: paid }))
  },
  update: {
    UpdatedRequest: ($, { value }) => {
      const next = $.evolve({ request: value, error: "" })
      return $.model.request === "" ? next.run(GetReady.make().pipe(Command.asNoop)) : next
    },
    PickedIdea: ($, { value }) => $.evolve({ request: value, error: "" }).run(FocusRequest.make().pipe(Command.asNoop)).run(GetReady.make().pipe(Command.asNoop)),
    SubmittedRequest: ($) =>
      $.model.sending || $.model.request.trim() === ""
        ? $.model
        : $.evolve({ sending: true, error: "" }).run(MakeApp.make({ request: $.model.request })),
    SucceededMakeApp: ($, { slug }) => $.evolve({ sending: false }).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    FailedMakeApp: ($, { reason }) => $.evolve({ sending: false, error: reason }),
    ClickedPlan: ($) => $.evolve({ plan: true }),
    RequestedClosePlan: ($) => $.evolve({ plan: false })
  },
  view: (h, model) => {
    const mine = AsyncResult.isSuccess(h.queries.mine) ? h.queries.mine.value : null
    const signedIn = AsyncResult.isSuccess(h.queries.account) && h.queries.account.value !== null
    const card = "press group flex flex-col gap-2.5 rounded-box text-left"
    return h.div.class("home mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      h.header.class("flex h-14 items-center gap-2 text-base font-semibold").children(
        h.span.attrs({ role: "img", "aria-label": "Pecu" }).class("mr-auto").children(Logo(h)),
        AsyncResult.isSuccess(h.queries.account) && IconButton(h, { icon: "user", label: signedIn ? COPY.plan.account : COPY.signIn.title, onPress: HomeMessage.ClickedPlan() })
      ),
      h.main.class("flex flex-col gap-10 pt-[7dvh] pb-12").children(
        h.form.class("flex flex-col gap-3").on("submit", HomeMessage.SubmittedRequest()).children(
          h.label.attr("for", "request").class("text-2xl font-semibold tracking-tight").children(COPY.site.ask),
          h.div.attr("data-frame", "").class("flex flex-col rounded-box border border-input bg-card transition-colors duration-(--duration-fast) ease-out focus-within:border-ring").children(
            h.textarea.attrs({ id: "request", rows: "4", maxlength: "4000", placeholder: COPY.site.placeholder })
              .value(model.request)
              .on("input", ({ value }) => HomeMessage.UpdatedRequest({ value }))
              .on("keydown", ({ ctrl, key, meta }) => (ctrl || meta) && key === "Enter" ? HomeMessage.SubmittedRequest() : undefined, { preventDefault: true })
              .class("w-full resize-none bg-transparent px-4 pt-3.5 text-base outline-none placeholder:text-muted-foreground"),
            h.div.class("flex justify-end p-2.5").children(
              Button(h, { type: "submit", disabled: model.sending || model.request.trim() === "" }).children(COPY.site.make)
            )
          ),
          model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error)
        ),
        // Nothing until the list is here, so an empty page never flashes past someone who has apps.
        mine !== null && mine.length > 0 && Section(h, {
          title: COPY.site.yours,
          children: [
            h.ul.class("grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3").children(
              mine.map((app) =>
                h.li.key(app.slug).children(
                  h.a.attr("href", AppRoute.Room.href({ params: { slug: app.slug } })).class(card).children(
                    SmallPass(h, { art: app.art, phase: app.status === "ready" ? "ready" : app.status === "failed" ? "failed" : "writing", changing: app.changing }),
                    h.span.class("flex flex-col px-0.5").children(
                      h.span.class("truncate font-medium").children(app.title === "" ? COPY.site.beingMade : app.title),
                      h.span.class("text-xs", app.status === "failed" ? "text-destructive-text" : "text-muted-foreground").children(
                        app.status === "failed" ? COPY.site.didNotWork : app.status === "building" ? COPY.site.beingMade : app.changing ? COPY.site.changeStatus.working : timeLeft(app.expiresAt, Date.now()) || COPY.site.keptForGood
                      )
                    )
                  )
                )
              )
            )
          ]
        }),
        mine !== null && model.request === "" && h.ul.attr("aria-label", COPY.site.ideasLabel).class(mine.length === 0 ? "grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3" : "flex flex-wrap gap-2").children(
          COPY.site.ideas.map(({ art, label, request }) =>
            h.li.key(label).children(
              mine.length === 0
                ? h.button.attr("type", "button").on("click", HomeMessage.PickedIdea({ value: request })).class(card, "w-full").children(
                  SmallPass(h, { art, phase: "ready" }),
                  h.span.class("flex items-center gap-1.5 px-0.5 font-medium").children(h.span.class("min-w-0 flex-1 truncate").children(label), Icon(h, { name: "plus", className: "size-4 text-muted-foreground" }))
                )
                : Button(h, { variant: "secondary", size: "sm", onPress: HomeMessage.PickedIdea({ value: request }) }).children(label)
            )
          )
        )
      ),
      PlanSheet(h, { key: "plan", props: { open: model.plan, slug: null }, onEmit: { RequestedClose: () => HomeMessage.RequestedClosePlan() } })
    )
  }
}).pipe(Component.provide([MyApps.layer, MyAccount.layer, MakeApp.layer, ConfirmPayment.layer]))
