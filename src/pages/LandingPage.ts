import { Command, Component, Mount, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Icon } from "../../runtime/icons.ts"
import { buttonClass } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { MASCOT } from "../../shared/logo.ts"
import { PLANS } from "../../shared/plan.ts"
import { SOURCE } from "../../shared/source.ts"
import { whatsappCode, whatsappLink } from "../../shared/whatsapp.ts"
import { Backend } from "../Backend.ts"
import { warmUp } from "../flight.ts"
import { Seen, ShowHero, Walks } from "../hero.ts"
import { GitHub, Logo, Partners } from "../parts.ts"
import { ChangingBill } from "../parts/ChangingBill.ts"
import { AppMark } from "../parts/connections.ts"
import { hasSession, keptApps } from "../device.ts"
import { isOut, MyCredits, OutLine } from "../parts/credits.ts"
import { isPaused, Paused, PausedLine } from "../parts/paused.ts"
import { makeApp, ownWords, PromptBox, WhatsAppSheet } from "../parts/PromptBox.ts"
import { TwoBills } from "../parts/TwoBills.ts"
import { AppRoute } from "../routes.ts"

const SAY = COPY.landing
const IDEAS = COPY.site.ideas.slice(0, 3)

const LandingMessage = UiSchema.TaggedEnum({
  ClickedSkip: {},
  UpdatedRequest: { value: Schema.String },
  PickedIdea: { value: Schema.String },
  SubmittedRequest: {},
  SucceededMakeApp: { slug: Schema.String },
  FailedMakeApp: { reason: Schema.String },
  ClickedWhatsApp: {},
  ClosedWhatsApp: {},
  SawKeep: {}
})

class MakeApp extends Command.Service<MakeApp>()("landing/MakeApp", { args: { request: Schema.String }, success: LandingMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ request }) =>
      makeApp(backend, request).pipe(Effect.match({
        onSuccess: (slug) => LandingMessage.SucceededMakeApp({ slug }),
        onFailure: ({ reason }) => LandingMessage.FailedMakeApp({ reason })
      }))
  }))
}

const FocusRequest = Command.make("FocusRequest", {}, () => Effect.sync(() => document.getElementById("request")?.focus({ preventScroll: true })))
const SkipToRequest = Command.make("SkipToRequest", {}, () => Effect.sync(() => {
  const field = document.getElementById("request")
  field?.focus({ preventScroll: true })
  field?.closest("[data-frame]")?.scrollIntoView({ block: "center" })
}))
const GetReady = Command.make("GetReady", {}, () => Effect.sync(warmUp))
const Go = Router.navigable(AppRoute)

/** The mascot's body without its legs is a folded card. */
const FoldedCard = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "20 4 32 32" }).class("kept").children(
    h.path.attr("d", MASCOT.body.split("M36 16")[0]!),
    h.path.attrs({ d: MASCOT.bodyTone, "fill-opacity": "0.55" })
  )

export const LandingPage = Html.component({
  name: "LandingPage",
  model: Schema.Struct({
    request: Schema.String,
    sending: Schema.Boolean,
    error: Schema.String,
    whatsapp: Schema.Boolean,
    code: Schema.NullOr(Schema.Struct({ size: Schema.Number, path: Schema.String })),
    kept: Schema.Boolean
  }),
  message: LandingMessage,
  // Most people here are new and have used none, so nobody asks for them.
  queries: { paused: { query: Paused, args: () => ({}) }, credits: { query: MyCredits, args: () => ({ wanted: hasSession() || keptApps() !== null }) } },
  restore: false
}).make({
  init: () => ({ request: "", sending: false, error: "", whatsapp: false, code: null, kept: false }),
  update: {
    ClickedSkip: ($) => $.evolve({}).run(SkipToRequest.make().pipe(Command.asNoop)),
    UpdatedRequest: ($, { value }) => $.evolve({ request: value, error: "" }).run(GetReady.make().pipe(Command.asNoop)),
    PickedIdea: ($, { value }) => $.evolve({ request: value, error: "" }).run(FocusRequest.make().pipe(Command.asNoop)).run(GetReady.make().pipe(Command.asNoop)),
    SubmittedRequest: ($) =>
      $.model.sending || isPaused($.queries.paused) || isOut($.queries.credits) || $.model.request.trim() === "" ? $.model : $.evolve({ sending: true, error: "" }).run(MakeApp.make({ request: $.model.request })),
    SucceededMakeApp: ($, { slug }) => $.evolve({ sending: false }).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    FailedMakeApp: ($, { reason }) => $.evolve({ sending: false, error: reason }),
    ClickedWhatsApp: ($) => $.evolve({ whatsapp: true, code: () => whatsappCode($.model.request) }),
    ClosedWhatsApp: ($) => $.evolve({ whatsapp: false }),
    SawKeep: ($) => $.evolve({ kept: true })
  },
  view: (h, model) => {
    const own = ownWords(model.request)
    const idea = COPY.site.ideas.find(({ request }) => request === model.request)
    return h.div.class("landing").children(
      h.a.attr("href", "#request").on("click", LandingMessage.ClickedSkip(), { preventDefault: true }).class("landing-skip").children(SAY.skip),
      h.div.class("landing-first").children(
        h.header.class("landing-bar").children(
          h.a.attrs({ href: AppRoute.Home.href(), "aria-label": SAY.home }).class("press landing-logo").children(Logo(h)),
          h.nav.attr("aria-label", SAY.main).class("landing-nav").children(
            h.a.attr("href", "#pricing").children(SAY.pricing),
            h.a.attr("href", AppRoute.Templates.href()).class("landing-templates").children(COPY.templates.title),
            h.a.attr("href", AppRoute.Dashboard.href()).class(buttonClass({ variant: "secondary", size: "sm" })).children(SAY.dashboard),
            h.a.attrs({ href: SOURCE.link, target: "_blank", rel: "noreferrer", "aria-label": SOURCE.name, title: SOURCE.name }).class("press landing-source").children(GitHub(h))
          )
        ),
        h.main.class("landing-hero").children(
          h.div.class("hero-dots").attr("aria-hidden", "true").onMount(ShowHero({ art: idea?.art ?? null })),
          h.h1.children(SAY.title),
          h.p.class("landing-lead").children(h.span.children(SAY.lead), " ", SAY.leadMore),
          h.form.class("landing-form").on("submit", LandingMessage.SubmittedRequest()).children(
            h.label.attr("for", "request").class("sr-only").children(COPY.site.ask),
            PromptBox(h, {
              request: model.request, sending: model.sending, paused: isPaused(h.queries.paused) || isOut(h.queries.credits), onInput: (value) => LandingMessage.UpdatedRequest({ value }),
              onSubmit: LandingMessage.SubmittedRequest(), onCode: LandingMessage.ClickedWhatsApp()
            }),
            isPaused(h.queries.paused) ? PausedLine(h, { text: COPY.site.paused, className: "mt-3 text-center" }) : OutLine(h, { result: h.queries.credits, className: "mt-3 text-center" }),
            model.error !== "" && h.p.attr("role", "alert").class("landing-error").children(model.error),
            h.ul.attr("aria-label", COPY.site.ideasLabel).class("landing-ideas").children(
              IDEAS.map(({ label, request }) =>
                h.li.key(label).children(
                  h.button.attrs({ type: "button", disabled: own ? "" : undefined, "aria-pressed": model.request === request ? "true" : "false" })
                    .on("click", LandingMessage.PickedIdea({ value: request })).class("press").children(label)
                ))
            )
          )
        ),
        Partners(h)
      ),
      h.section.class("landing-row").children(
        h.div.class("landing-words").children(h.h2.children(SAY.share.title), h.p.children(SAY.share.text)),
        h.div.class("landing-picture").children(
          TwoBills(h, { key: "two" })
        )
      ),
      h.section.class("landing-row landing-row-turned").children(
        h.div.class("landing-words").children(h.h2.children(SAY.change.title), h.p.children(SAY.change.text)),
        h.div.class("landing-picture").children(
          ChangingBill(h, { key: "one" })
        )
      ),
      h.section.class("landing-row").children(
        h.div.class("landing-words").children(h.h2.children(SAY.can.title), h.p.children(SAY.can.text)),
        h.ul.attr("aria-label", SAY.can.title).class("landing-can").children(
          SAY.can.list.map(({ does, mark, name }) =>
            h.li.key(name).children(
              h.span.class("can-card").attr("aria-hidden", "true").children(mark === null ? Icon(h, { name: "link" }) : AppMark(h, { app: mark, className: "" })),
              h.div.children(h.h3.children(name), h.p.children(does))
            ))
        )
      ),
      h.section.attrs({ id: "pricing", "aria-label": SAY.keep.label }).class("landing-keep").children(
        h.div.class("landing-words").children(h.h2.children(SAY.keep.title), h.p.children(SAY.keep.text), h.p.children(SAY.keep.paid)),
        h.div.class("landing-price").attr("data-seen", model.kept ? "" : undefined).onMount(Seen({}).pipe(Mount.map(() => LandingMessage.SawKeep()))).children(
          // As many folded cards as apps: that is the whole comparison.
          h.dl.children(
            PLANS.map(({ credits, id, included, price }) =>
              h.div.key(id).class("price").children(
                h.div.class("kept-row").attr("aria-hidden", "true").children(
                  Array.from({ length: id === "each" ? 1 : included }, (_, at) => h.span.key(String(at)).children(FoldedCard(h), id === "each" && model.kept && h.div.class("kept-walks").onMount(Walks({ does: "rises", hops: 0 }))))
                ),
                h.dt.children(COPY.plan.names[id]),
                h.dd.children(price, h.span.children(id === "each" ? COPY.plan.unitEach : COPY.plan.unit)),
                h.dd.class("price-note").children(id === "each" ? COPY.plan.each : COPY.credits.month(credits))
              ))
          ),
          h.p.class("price-note").children(COPY.plan.extra),
          h.p.class("price-note").children(COPY.credits.about),
          h.p.class("price-note").children(COPY.plan.switching),
          h.a.attr("href", AppRoute.Plan.href()).class(buttonClass({ variant: "secondary" }), "price-button").children(SAY.keep.view)
        )
      ),
      h.footer.class("landing-end").children(
        h.a.attrs({ href: AppRoute.Home.href(), "aria-label": SAY.home }).class("press landing-logo").children(Logo(h)),
        h.nav.attr("aria-label", SAY.links).children(
          h.a.attrs({ href: whatsappLink(""), target: "_blank", rel: "noreferrer" }).children(COPY.site.whatsapp),
          h.a.attr("href", AppRoute.Templates.href()).children(COPY.templates.title),
          h.a.attr("href", AppRoute.BrandKit.href()).children(COPY.brandkit.title),
          h.a.attrs({ href: SOURCE.link, target: "_blank", rel: "noreferrer" }).children(SAY.source)
        )
      ),
      WhatsAppSheet(h, { open: model.whatsapp, request: model.request, code: model.code, onClose: LandingMessage.ClosedWhatsApp() })
    )
  }
}).pipe(Component.provide([MakeApp.layer, Paused.layer, MyCredits.layer]))
