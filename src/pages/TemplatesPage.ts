import { Command, Component, Head, Query, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass, FIELD, HEIGHT, Section } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { PAGE } from "../../shared/templates.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { PageBar, SmallPass } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const SAY = COPY.templates

const Card = Schema.Struct({ slug: Schema.String, title: Schema.String, art: Schema.String, about: Schema.String })
type Card = typeof Card.Type
const Own = Schema.Struct({ ...Card.fields, listed: Schema.Boolean, hidden: Schema.Boolean })

class MyTemplates extends Query.StreamService<MyTemplates>()("templates/All", { success: Schema.Array(Own) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.templates.mine, { key: deviceKey }) as Stream.Stream<ReadonlyArray<typeof Own.Type>>
  }))
}

const Message = UiSchema.TaggedEnum({
  Typed: { value: Schema.String },
  /** They stopped typing for a moment. */
  Paused: {},
  ClickedMore: {},
  ClickedAgain: {},
  Found: { search: Schema.String, count: Schema.Number, found: Schema.Array(Card), more: Schema.Boolean },
  Failed: { search: Schema.String, count: Schema.Number, reason: Schema.String }
})

class Look extends Command.Service<Look>()("templates/Look", { args: { search: Schema.String, count: Schema.Number }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ count, search }) => backend.once(api.templates.list, { search, count }).pipe(
      Effect.match({ onSuccess: ({ found, more }) => Message.Found({ search, count, found, more }), onFailure: ({ reason }) => Message.Failed({ search, count, reason }) })
    )
  }))
}

const cards = <M>(h: Html.H<M>, label: string, all: ReadonlyArray<{ readonly card: Card; readonly note: string }>) =>
  h.ul.attr("aria-label", label).class("grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3").children(
    all.map(({ card, note }) =>
      h.li.key(card.slug).children(
        h.a.attr("href", AppRoute.Template.href({ params: { slug: card.slug } })).class("press group flex flex-col gap-2.5 rounded-box text-left").children(
          SmallPass(h, { art: card.art, phase: "ready" }),
          h.span.class("flex flex-col px-0.5").children(
            h.span.class("truncate font-medium").children(card.title),
            h.span.class("line-clamp-2 text-xs text-muted-foreground").children(note)
          )
        )
      )
    )
  )

/** Every template anyone can find, and above them one's own. */
export const TemplatesPage = Html.component({
  name: "TemplatesPage",
  model: Schema.Struct({
    typed: Schema.String,
    /** What the list below is for, or will be in a moment. */
    search: Schema.String,
    count: Schema.Number,
    /** The last answer stays until the next one is here. */
    found: Schema.NullOr(Schema.Array(Card)),
    more: Schema.Boolean,
    error: Schema.String
  }),
  message: Message,
  queries: { mine: { query: MyTemplates, args: () => ({}) } },
  restore: false
}).make({
  init: ($) => $.set({ typed: "", search: "", count: PAGE, found: null, more: false, error: "" }).run(Look.make({ search: "", count: PAGE })),
  update: {
    Typed: ($, { value }) => $.evolve({ typed: value }),
    Paused: ($) => $.evolve({ search: $.model.typed.trim(), count: PAGE, error: "" }).run(Look.make({ search: $.model.typed.trim(), count: PAGE })),
    ClickedMore: ($) => $.evolve({ count: $.model.count + PAGE, error: "" }).run(Look.make({ search: $.model.search, count: $.model.count + PAGE })),
    ClickedAgain: ($) => $.evolve({ error: "" }).run(Look.make({ search: $.model.search, count: $.model.count })),
    // An answer to something they have changed since is too late.
    Found: ($, { count, found, more, search }) => search === $.model.search && count === $.model.count ? $.evolve({ found: () => found, more }) : $.model,
    Failed: ($, { count, reason, search }) => search === $.model.search && count === $.model.count ? $.evolve({ error: reason }) : $.model
  },
  subscriptions: ({ model }) => [
    model.typed.trim() !== model.search && Subscription.make("typing", model.typed, () => Stream.fromEffect(Effect.as(Effect.sleep("200 millis"), Message.Paused())))
  ],
  head: () => [Head.title(`${SAY.title} · Pecu`)],
  view: (h, model) => {
    const mine = AsyncResult.isSuccess(h.queries.mine) ? h.queries.mine.value : []
    return h.div.class("home mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      PageBar(h, { title: SAY.title }),
      h.main.class("flex flex-col gap-8 pt-2 pb-12").children(
        h.input.attrs({ type: "search", "aria-label": SAY.search, placeholder: SAY.search, autocomplete: "off", maxlength: "100", enterkeyhint: "search" })
          .value(model.typed).on("input", ({ value }) => Message.Typed({ value })).class(`${FIELD} ${HEIGHT} [&::-webkit-search-cancel-button]:hidden`),
        // While they look for something, only what was found.
        mine.length > 0 && model.search === "" && Section(h, {
          title: COPY.site.yours,
          children: [cards(h, COPY.site.yours, mine.map((card) => ({ card, note: card.hidden ? SAY.takenDown : card.listed ? card.about : SAY.linkOnly })))]
        }),
        model.error !== "" && h.div.attr("role", "alert").class("flex flex-col items-start gap-3 text-sm").children(
          h.p.class("text-destructive-text").children(model.error),
          Button(h, { variant: "secondary", size: "sm", onPress: Message.ClickedAgain() }).children(COPY.site.tryAgain)
        ),
        model.found !== null && (model.found.length > 0
          ? h.section.attr("aria-label", SAY.title).class("flex flex-col gap-6").children(
            // A line between theirs and everyone's.
            mine.length > 0 && model.search === "" && h.h2.class("text-base font-semibold").children(SAY.everyone),
            cards(h, SAY.title, model.found.map((card) => ({ card, note: card.about }))),
            model.more && Button(h, { variant: "secondary", onPress: Message.ClickedMore(), className: "self-center" }).children(SAY.more)
          )
          : h.div.attr("role", "status").class("rise flex flex-col items-start gap-3").children(
            h.p.children(model.search === "" ? SAY.none : SAY.nothing),
            h.a.attr("href", AppRoute.Dashboard.href()).class(buttonClass({ variant: "secondary" })).children(SAY.makeOne)
          ))
      )
    )
  }
}).pipe(Component.provide([MyTemplates.layer, Look.layer]))
