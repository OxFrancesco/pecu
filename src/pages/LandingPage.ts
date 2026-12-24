import { Command, Component, Mount, Router, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { Icon } from "../../runtime/icons.ts"
import { buttonClass } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { MASCOT } from "../../shared/logo.ts"
import { PLANS } from "../../shared/plan.ts"
import { SOURCE } from "../../shared/source.ts"
import { whatsappCode, whatsappLink } from "../../shared/whatsapp.ts"
import { Backend } from "../Backend.ts"
import { calm } from "../dots.ts"
import { warmUp } from "../flight.ts"
import { Seen, ShowHero } from "../hero.ts"
import { GitHub, Logo, Mark, Partners, SmallPass } from "../parts.ts"
import { MyAccount, PlanSheet } from "../parts/PlanSheet.ts"
import { makeApp, ownWords, PromptBox, WhatsAppSheet } from "../parts/PromptBox.ts"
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
  ClickedPlan: {},
  ClosedPlan: {},
  SawShare: {},
  SawChange: {},
  StartedChange: {},
  FinishedChange: {},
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

/** The app everyone has open in the pictures: the same dinner bill all the way down the page. */
const Bill = <M>(h: Html.H<M>, options: { readonly picked: boolean; readonly note: string; readonly folding?: boolean; readonly tip?: boolean }) =>
  h.div.class("bill").children(
    h.div.class("bill-top").children(
      SmallPass(h, { art: "receipt", phase: "ready", changing: options.folding === true }),
      h.span.class("bill-title").children(SAY.bill.title)
    ),
    h.div.class("bill-items").children(
      SAY.bill.items.map((item, at) =>
        h.div.key(item).class("bill-item").attr("data-picked", options.picked && at === 0 ? "" : undefined).children(h.span.children(item), h.span.class("bill-check").children(Icon(h, { name: "check" })))),
      options.tip === true && h.div.key("tip").class("bill-item bill-tip").children(h.span.children(SAY.bill.tip), h.span.class("tabular-nums").children(SAY.bill.tipIs))
    ),
    options.note !== "" && h.div.class("bill-note").attr("data-shown", options.picked ? "" : undefined).children(options.note)
  )

/** The mascot's body without its legs is a folded card. One of them gets up. */
const FoldedCard = <M>(h: Html.H<M>, options: { readonly walks: boolean }) =>
  h.svg.attrs({ viewBox: "20 4 32 32" }).class(options.walks ? "kept kept-walks" : "kept").children(
    options.walks && h.g.key("legs").class("kept-legs").children(h.path.attr("d", MASCOT.legs), h.path.attrs({ d: MASCOT.legsTone, "fill-opacity": "0.55" })),
    h.g.key("body").class("kept-body").children(
      h.path.attr("d", MASCOT.body.split("M36 16")[0]!),
      h.path.attrs({ d: MASCOT.bodyTone, "fill-opacity": "0.55" }),
      options.walks && h.path.key("eyes").class("kept-eyes").attr("d", "M36 16L40 16L40 24L36 24zM44 16L48 16L48 24L44 24z")
    )
  )

export const LandingPage = Html.component({
  name: "LandingPage",
  model: Schema.Struct({
    request: Schema.String,
    sending: Schema.Boolean,
    error: Schema.String,
    whatsapp: Schema.Boolean,
    code: Schema.NullOr(Schema.Struct({ size: Schema.Number, path: Schema.String })),
    plan: Schema.Boolean,
    shared: Schema.Boolean,
    /** The dinner bill as it was, being changed, and changed. */
    change: Schema.Literals(["before", "seen", "changing", "after"]),
    kept: Schema.Boolean
  }),
  message: LandingMessage,
  restore: false
}).make({
  init: () => {
    // Without motion every picture shows how it ends.
    const still = calm()
    return {
      request: "", sending: false, error: "", whatsapp: false, code: null, plan: false, shared: still,
      change: still ? "after" as const : "before" as const, kept: false
    }
  },
  update: {
    ClickedSkip: ($) => $.evolve({}).run(SkipToRequest.make().pipe(Command.asNoop)),
    UpdatedRequest: ($, { value }) => {
      const next = $.evolve({ request: value, error: "" })
      return $.model.request === "" ? next.run(GetReady.make().pipe(Command.asNoop)) : next
    },
    PickedIdea: ($, { value }) => $.evolve({ request: value, error: "" }).run(FocusRequest.make().pipe(Command.asNoop)).run(GetReady.make().pipe(Command.asNoop)),
    SubmittedRequest: ($) =>
      $.model.sending || $.model.request.trim() === "" ? $.model : $.evolve({ sending: true, error: "" }).run(MakeApp.make({ request: $.model.request })),
    SucceededMakeApp: ($, { slug }) => $.evolve({ sending: false }).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    FailedMakeApp: ($, { reason }) => $.evolve({ sending: false, error: reason }),
    ClickedWhatsApp: ($) => $.evolve({ whatsapp: true, code: () => whatsappCode($.model.request) }),
    ClosedWhatsApp: ($) => $.evolve({ whatsapp: false }),
    ClickedPlan: ($) => $.evolve({ plan: true }),
    ClosedPlan: ($) => $.evolve({ plan: false }),
    SawShare: ($) => $.evolve({ shared: true }),
    SawChange: ($) => $.model.change === "before" ? $.evolve({ change: () => "seen" as const }) : $.model,
    StartedChange: ($) => $.evolve({ change: () => "changing" as const }),
    FinishedChange: ($) => $.evolve({ change: () => "after" as const }),
    SawKeep: ($) => $.evolve({ kept: true })
  },
  subscriptions: ({ model }) => [
    // Long enough to read the request first, and then for one walk of the folded card.
    model.change === "seen" && Subscription.make("change", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("900 millis"), LandingMessage.StartedChange()))),
    model.change === "changing" && Subscription.make("changing", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("2400 millis"), LandingMessage.FinishedChange())))
  ],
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
              request: model.request, sending: model.sending, onInput: (value) => LandingMessage.UpdatedRequest({ value }),
              onSubmit: LandingMessage.SubmittedRequest(), onCode: LandingMessage.ClickedWhatsApp()
            }),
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
          h.div.attrs({ role: "img", "aria-label": SAY.share.shows, "data-seen": model.shared ? "" : undefined }).class("two-bills")
            .onMount(Seen({}).pipe(Mount.map(() => LandingMessage.SawShare()))).children(
              h.div.class("crosser").children(Mark(h)),
              Bill(h, { picked: model.shared, note: SAY.bill.mine }),
              Bill(h, { picked: model.shared, note: SAY.bill.theirs })
            )
        )
      ),
      h.section.class("landing-row landing-row-turned").children(
        h.div.class("landing-words").children(h.h2.children(SAY.change.title), h.p.children(SAY.change.text)),
        h.div.class("landing-picture").children(
          h.div.attrs({ role: "img", "aria-label": SAY.change.shows, "data-state": model.change }).class("one-bill")
            .onMount(Seen({}).pipe(Mount.map(() => LandingMessage.SawChange()))).children(
              h.p.class("bill-request").children(SAY.change.request),
              Bill(h, { picked: true, note: "", folding: model.change === "changing", tip: model.change === "after" })
            )
        )
      ),
      h.section.attrs({ id: "pricing", "aria-label": SAY.keep.label }).class("landing-keep").children(
        h.div.class("landing-words").children(h.h2.children(SAY.keep.title), h.p.children(SAY.keep.text), h.p.children(SAY.keep.paid)),
        h.div.class("landing-price").attr("data-seen", model.kept ? "" : undefined).onMount(Seen({}).pipe(Mount.map(() => LandingMessage.SawKeep()))).children(
          // As many folded cards as apps: that is the whole comparison.
          h.dl.children(
            PLANS.map(({ id, included, price }) =>
              h.div.key(id).class("price").children(
                h.div.class("kept-row").attr("aria-hidden", "true").children(
                  Array.from({ length: Math.max(1, included) }, (_, at) => h.span.key(String(at)).children(FoldedCard(h, { walks: id === "each" })))
                ),
                h.dt.children(COPY.plan.names[id]),
                h.dd.children(price, h.span.children(id === "each" ? COPY.plan.unitEach : COPY.plan.unit)),
                id === "each" && h.dd.class("price-note").children(COPY.plan.each)
              ))
          ),
          h.p.class("price-note").children(COPY.plan.extra),
          h.p.class("price-note").children(COPY.plan.switching),
          h.button.attrs({ type: "button", "aria-haspopup": "dialog" }).on("click", LandingMessage.ClickedPlan()).class(buttonClass({ variant: "secondary" }), "price-button").children(SAY.keep.view)
        )
      ),
      h.footer.class("landing-end").children(
        h.a.attrs({ href: AppRoute.Home.href(), "aria-label": SAY.home }).class("press landing-logo").children(Logo(h)),
        h.nav.attr("aria-label", SAY.links).children(
          h.a.attrs({ href: whatsappLink(""), target: "_blank", rel: "noreferrer" }).children(COPY.site.whatsapp),
          h.a.attrs({ href: SOURCE.link, target: "_blank", rel: "noreferrer" }).children(SAY.source)
        )
      ),
      WhatsAppSheet(h, { open: model.whatsapp, request: model.request, code: model.code, onClose: LandingMessage.ClosedWhatsApp() }),
      PlanSheet(h, { key: "plan", props: { open: model.plan, slug: null, offer: true }, onEmit: { RequestedClose: () => LandingMessage.ClosedPlan() } })
    )
  }
}).pipe(Component.provide([MyAccount.layer, MakeApp.layer]))
