import { Command, Query, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Component } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Badge, Button, Section } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { Mark, timeLeft } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const Mine = Schema.Struct({ slug: Schema.String, title: Schema.String, status: Schema.String, expiresAt: Schema.Number })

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
  FailedMakeApp: { reason: Schema.String }
})

class MakeApp extends Command.Service<MakeApp>()("home/MakeApp", { args: { request: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ request }) =>
      backend.mutate(api.apps.make, { request, key: deviceKey }).pipe(Effect.match({
        onSuccess: (slug) => HomeMessage.SucceededMakeApp({ slug }),
        onFailure: ({ reason }) => HomeMessage.FailedMakeApp({ reason })
      }))
  }))
}

const Go = Router.navigable(AppRoute)

export const HomePage = Html.component({
  name: "HomePage",
  model: Schema.Struct({ request: Schema.String, sending: Schema.Boolean, error: Schema.String }),
  message: HomeMessage,
  queries: { mine: { query: MyApps, args: () => ({}) } }
}).make({
  init: () => ({ request: "", sending: false, error: "" }),
  update: {
    UpdatedRequest: ($, { value }) => $.evolve({ request: value, error: "" }),
    PickedIdea: ($, { value }) => $.evolve({ request: value, error: "" }),
    SubmittedRequest: ($) =>
      $.model.sending || $.model.request.trim() === ""
        ? $.model
        : $.evolve({ sending: true, error: "" }).run(MakeApp.make({ request: $.model.request })),
    SucceededMakeApp: ($, { slug }) => $.evolve({ sending: false }).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    FailedMakeApp: ($, { reason }) => $.evolve({ sending: false, error: reason })
  },
  view: (h, model) => {
    const mine = AsyncResult.isSuccess(h.queries.mine) ? h.queries.mine.value : []
    return h.div.class("mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      h.header.class("flex h-14 items-center gap-2 text-base font-semibold").children(Mark(h), "Poof"),
      h.main.class("flex flex-col gap-8 pt-[8dvh] pb-10").children(
        h.form.class("flex flex-col gap-3").on("submit", HomeMessage.SubmittedRequest()).children(
          h.label.attr("for", "request").class("text-2xl font-semibold tracking-tight").children(COPY.site.ask),
          h.div.class("flex flex-col rounded-box border border-input bg-card transition-colors duration-(--duration-fast) ease-out focus-within:border-ring").children(
            h.textarea.attrs({ id: "request", rows: "4", maxlength: "4000", placeholder: COPY.site.placeholder })
              .value(model.request)
              .on("input", ({ value }) => HomeMessage.UpdatedRequest({ value }))
              .on("keydown", ({ ctrl, key, meta }) => (ctrl || meta) && key === "Enter" ? HomeMessage.SubmittedRequest() : undefined, { preventDefault: true })
              .class("w-full resize-none bg-transparent px-4 pt-3.5 text-base outline-none placeholder:text-muted-foreground"),
            h.div.class("flex justify-end p-2.5").children(
              Button(h, { type: "submit", disabled: model.sending || model.request.trim() === "" }).children(COPY.site.make)
            )
          ),
          model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
          model.request === "" && h.div.class("flex flex-wrap gap-2").children(
            COPY.site.ideas.map(({ label, request }) =>
              Button(h, { variant: "secondary", size: "sm", onPress: HomeMessage.PickedIdea({ value: request }) }).key(label).children(label)
            )
          )
        ),
        mine.length > 0 && Section(h, {
          title: COPY.site.yours,
          children: [
            h.ul.class("divide-y overflow-hidden rounded-box border bg-card").children(
              mine.map((app) =>
                h.li.key(app.slug).children(
                  h.a.attr("href", AppRoute.Room.href({ params: { slug: app.slug } }))
                    .class("flex min-h-14 items-center gap-3 px-4 py-2.5 transition-colors duration-(--duration-fast) ease-out hover:bg-accent").children(
                      h.span.class("min-w-0 flex-1 truncate font-medium").children(app.title),
                      app.status === "failed"
                        ? Badge(h, { text: COPY.site.didNotWork, tone: "destructive" })
                        : h.span.class("text-xs text-muted-foreground").children(app.status === "building" ? COPY.site.beingMade : timeLeft(app.expiresAt, Date.now()))
                    )
                )
              )
            )
          ]
        })
      )
    )
  }
}).pipe(Component.provide([MyApps.layer, MakeApp.layer]))
