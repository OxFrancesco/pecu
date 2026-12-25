import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, Section, Sheet } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { creditsOf, FREE, monthly, planOf, type PlanId, PLANS } from "../../shared/plan.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, hasSession, rememberChoice, rememberedName } from "../device.ts"
import { ClaimApps, lastAccount, MyAccount, TierCard, TierMark, tierOf } from "./account.ts"
import { creditsIn, MyCredits } from "./credits.ts"
import { isPaused, Paused, PausedLine } from "./paused.ts"
import { SignIn } from "./SignIn.ts"

const Plan = Schema.Literals(["each", "three", "seven"])

/** Whether one more app is free for whoever is here, with an account or without. Asked only where that matters. */
class FreePlace extends Query.StreamService<FreePlace>()("plan/FreePlace", { args: { wanted: Schema.Boolean }, success: Schema.Boolean }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ wanted }) => wanted ? backend.watch(api.apps.freePlace, { key: deviceKey }) as Stream.Stream<boolean> : Stream.succeed(false)
  }))
}

const PlanMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  ClickedPay: {},
  ClickedKeep: { extra: Schema.Boolean },
  ClickedManage: {},
  Picked: { plan: Plan },
  ClickedSwitch: { plan: Plan },
  Switched: {},
  StartedSignIn: {},
  SignedInHere: {},
  StoppedSignIn: {},
  AnsweredKeep: { answer: Schema.Literals(["kept", "signIn", "plan", "extra"]) },
  OpenedPage: {},
  FailedPlan: { reason: Schema.String }
})
const PlanEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

const failed = ({ reason }: { readonly reason: string }) => PlanMessage.FailedPlan({ reason })

/** Stripe's pages open in this tab and come back to it. */
class OpenStripe extends Command.Service<OpenStripe>()("plan/OpenStripe", { args: { page: Schema.Literals(["pay", "manage"]), slug: Schema.NullOr(Schema.String), plan: Plan }, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ page, slug, plan }) =>
      (page === "pay" ? backend.act(api.billing.checkout, { slug, key: deviceKey, plan }) : backend.act(api.billing.manage, {})).pipe(
        Effect.tap((url) => Effect.sync(() => globalThis.location.assign(url))),
        Effect.match({ onSuccess: () => PlanMessage.OpenedPage(), onFailure: failed })
      )
  }))
}

class KeepApp extends Command.Service<KeepApp>()("plan/KeepApp", { args: { slug: Schema.String, extra: Schema.Boolean }, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, extra }) =>
      backend.act(api.billing.keep, { slug, extra, key: deviceKey }).pipe(
        Effect.match({ onSuccess: (answer) => PlanMessage.AnsweredKeep({ answer }), onFailure: failed })
      )
  }))
}

class SwitchPlan extends Command.Service<SwitchPlan>()("plan/SwitchPlan", { args: { plan: Plan }, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ plan }) => backend.act(api.billing.change, { plan }).pipe(Effect.match({ onSuccess: () => PlanMessage.Switched(), onFailure: failed }))
  }))
}

/** One app is what someone came to keep. Without one, the smaller of the two that can start here. */
const firstPick = (slug: string | null): PlanId => slug === null ? "three" : "each"

/** What is chosen for someone without a plan. Paying by the app needs an app: a choice from when they still had a plan may say otherwise. */
const startPick = (slug: string | null, picked: PlanId | null): PlanId => picked === null || (picked === "each" && slug === null) ? firstPick(slug) : picked

const day = (at: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }).format(at)

/** Keeping an app past its week, in a sheet: which plan, signing in, and paying or one more app on it. Without an app it is what the plan's own page holds. */
export const PlanSheet = Html.component({
  name: "PlanSheet",
  props: Schema.Struct({
    open: Schema.Boolean,
    /** The app to keep, or null on the plan's own page. */
    slug: Schema.NullOr(Schema.String),
    title: Schema.optionalKey(Schema.String),
    chosen: Schema.optionalKey(Schema.NullOr(Plan))
  }),
  model: Schema.Struct({ busy: Schema.Boolean, signing: Schema.Boolean, error: Schema.String, /** It came from the button to Stripe's billing page. */ billing: Schema.Boolean, picked: Schema.NullOr(Plan) }),
  message: PlanMessage,
  events: PlanEvents,
  queries: { paused: { query: Paused, args: () => ({}) }, account: { query: MyAccount, args: () => ({}) }, place: { query: FreePlace, args: ({ props }) => ({ wanted: props.open && props.slug !== null }) }, credits: { query: MyCredits, args: ({ props }) => ({ wanted: props.slug === null }) } },
  restore: false
}).make({
  init: ($) => ({ busy: false, signing: false, error: "", billing: false, picked: $.props.chosen ?? null }),
  update: {
    ClickedClose: ($) => {
      rememberChoice(null)
      return $.evolve({ error: "", picked: () => null }).emit(PlanEvents.RequestedClose())
    },
    Picked: ($, { plan }) => $.evolve({ error: "", picked: () => plan }),
    ClickedPay: ($) => $.evolve({ busy: true, error: "", billing: false }).run(OpenStripe.make({ page: "pay", slug: $.props.slug, plan: startPick($.props.slug, $.model.picked) })),
    ClickedKeep: ($, { extra }) => $.props.slug === null ? $.model : $.evolve({ busy: true, error: "" }).run(KeepApp.make({ slug: $.props.slug, extra })),
    ClickedManage: ($) => $.evolve({ busy: true, error: "", billing: true }).run(OpenStripe.make({ page: "manage", slug: null, plan: "seven" })),
    ClickedSwitch: ($, { plan }) => $.evolve({ busy: true, error: "", billing: false }).run(SwitchPlan.make({ plan })),
    Switched: ($) => $.evolve({ busy: false, picked: () => null }),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => {
      rememberChoice(null)
      // The apps made here join the account together, also when it is one of them that brought someone here.
      return $.evolve({ signing: false, error: "" }).run(ClaimApps.make({}).pipe(Command.asNoop))
    },
    StoppedSignIn: ($) => $.evolve({ signing: false }),
    // Any other answer shows by itself: the account says whether there is a plan and how many apps it keeps.
    AnsweredKeep: ($, { answer }) => answer === "kept" ? $.evolve({ busy: false, error: "", picked: () => null }).emit(PlanEvents.RequestedClose()) : $.evolve({ busy: false }),
    OpenedPage: ($) => $.evolve({ busy: false }),
    // The account shows the plan there is, so a choice that turned out to be that one goes.
    FailedPlan: ($, { reason }) => $.evolve({ busy: false, error: reason, picked: (picked) => reason === COPY.plan.noPlan || reason.startsWith(COPY.plan.samePlan("").slice(0, -1)) ? null : picked })
  },
  view: (h, model) => {
    const { open, slug } = h.props
    /** Nobody pays for something that can't be made. What someone has already can be managed as always. */
    const paused = isPaused(h.queries.paused)
    const answered = AsyncResult.isSuccess(h.queries.account)
    const loaded = answered && AsyncResult.isSuccess(h.queries.place)
    /** On its own page everything is there at once, as it was last time. Its buttons wait for the server. */
    const waits = slug === null && !answered && hasSession()
    // On its own page the account waits until signing in has said how it went, or that part would be gone before it can.
    const account = slug === null && model.signing ? null : AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value : waits ? lastAccount() : null
    const paying = account !== null && account.paying
    const kept = account?.kept ?? 0
    // Paying by the app for no more than the free ones is no plan at all, and one that is ending or unpaid has to be put right first.
    const others = account === null || account.endsAt !== null || account.late ? [] : PLANS.map(({ id }) => id).filter((id) => id !== account.plan && !(id === "each" && kept <= FREE))
    const picked = paying ? others.find((id) => id === model.picked) ?? null : startPick(slug, model.picked)
    const line = (text: string) => h.p.class("text-sm text-muted-foreground").children(text)
    const rate = (id: PlanId, amount: string, unit: string) =>
      h.span.key(id).class("plan-rate").children(amount, h.span.class("text-sm text-muted-foreground").children(unit))
    /** How many apps a choice is for: what they keep, or for paying by the app the one they came to keep on top of the free ones. */
    const creditsFor = (id: PlanId) => paying ? kept : id === "each" ? FREE + 1 : 0
    /** One plan to choose. Someone who pays sees what it would cost them, with the apps they keep. */
    const option = (id: PlanId) => {
      // Paying by the app starts with an app, so on its own page there is nothing to pay for yet.
      const needsApp = id === "each" && slug === null && !paying
      const own = paying ? monthly(id, kept) : COPY.plan.prices[id]
      return h.label.key(id).class("plan-option").attr("data-waits", needsApp ? "" : undefined).children(
        h.input.attrs({ type: "radio", disabled: needsApp || waits ? "" : undefined, name: `plan-${slug ?? "account"}`, value: id, "aria-label": `${COPY.plan.names[id]}, ${paying ? COPY.plan.projected(own, kept) : `${own}${id === "each" ? COPY.plan.unitEach : COPY.plan.unit}`}${needsApp ? `. ${COPY.plan.eachNote}` : `, ${COPY.credits.month(creditsOf(id, creditsFor(id)))}`}` })
          .checked(picked === id).on("change", PlanMessage.Picked({ plan: id })),
        h.span.class("plan-dot").attr("aria-hidden", "true"),
        slug === null && TierMark(h, { tier: id, kept }),
        h.span.class("plan-name").children(COPY.plan.names[id], h.span.class("block text-xs font-normal text-muted-foreground").children(needsApp ? COPY.plan.eachNote : COPY.credits.month(creditsOf(id, creditsFor(id))))),
        needsApp
          ? h.span.class("plan-rate-stack").children(rate(id, own, COPY.plan.unit), h.span.class("text-xs text-muted-foreground").children(COPY.plan.unitEach.slice(COPY.plan.unit.length).trim()))
          : rate(id, own, id === "each" && !paying ? COPY.plan.unitEach : COPY.plan.unit)
      )
    }
    const choices = (ids: ReadonlyArray<PlanId>) => h.div.key("choices").attrs({ role: "radiogroup", "aria-label": COPY.plan.options }).class("plan-options").children(ids.map(option))
    const everyPlan = PLANS.map(({ id }) => id)
    const within = account !== null && kept < account.included
    const gift = account !== null && account.giftUntil !== null && account.giftUntil > Date.now()
    /** It stays without paying. */
    const free = !paying && slug !== null && AsyncResult.isSuccess(h.queries.place) && h.queries.place.value
    // One more app has to wait until the last bill is paid.
    const blocked = paying && account.late && !within
    const error = model.error !== "" && h.p.key("error").attr("role", "alert").class("text-sm text-destructive-text").children(model.error)
    // Someone the server hasn't answered yet may well be signed in.
    const signIn = (((slug === null ? !waits : loaded) && account === null && !free) || model.signing) && SignIn(h, {
      key: "sign-in",
      props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: slug === null ? "/plan" : `/a/${slug}`,
        // An email's link opens another page. The plan they were looking at is chosen there too, also when they left it as it was.
        plan: slug === null ? picked : null },
      onEmit: { Started: () => PlanMessage.StartedSignIn(), SignedIn: () => PlanMessage.SignedInHere(), Stopped: () => PlanMessage.StoppedSignIn() }
    })
    const manage = (variant: "default" | "secondary") => Button(h, { variant, disabled: model.busy || waits, onPress: PlanMessage.ClickedManage() }).children(COPY.plan.manage)
    if (slug === null) {
      const free = !paying
      return h.div.key("page").class("rise flex flex-col gap-6").children(
        h.div.key("now").class("flex flex-col gap-3").children(
          // A session that was never seen on this device could have any plan.
          !(waits && account === null) && TierCard(h, { tier: tierOf(account), kept, included: account?.included ?? FREE, credits: creditsIn(h.queries.credits) }),
          paying && h.div.key("summary").attrs({ role: "group", "aria-label": COPY.plan.summary }).class("flex flex-col gap-1").children(
            h.p.class("plan-total").children(COPY.plan.total(monthly(account.plan, kept, gift))),
            gift && account.endsAt === null && line(COPY.plan.gift(new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(account.giftUntil!), planOf(account.plan).price)),
            account.endsAt !== null && line(COPY.plan.endsOn(day(account.endsAt))),
            account.late && h.p.class("text-sm text-destructive-text").children(COPY.plan.late)
          )
        ),
        (free || others.length > 0) && h.div.key("plans").children(Section(h, {
          title: COPY.plan.plansTitle,
          children: [
            // The one that can't be picked here comes last.
            choices(free ? [...everyPlan.filter((id) => id !== "each"), "each"] : others),
            line(COPY.plan.extra),
            !(model.billing && paying) && error,
            (free || model.signing) && signIn,
            paused && PausedLine(h, { text: COPY.plan.paused }),
            free && (account !== null || waits) && !model.signing && Button(h, { disabled: paused || model.busy || waits, onPress: PlanMessage.ClickedPay() }).children(COPY.plan.pay),
            paying && picked !== null && Button(h, { disabled: paused || model.busy || waits, onPress: PlanMessage.ClickedSwitch({ plan: picked }) }).children(COPY.plan.switchTo(COPY.plan.names[picked])),
            // Under the button, which has to be on the first screen of a small phone.
            line(COPY.credits.about),
            line(COPY.plan.switching)
          ]
        })),
        paying && h.div.key("billing").children(Section(h, { title: COPY.plan.billingTitle, children: [(model.billing || others.length === 0) && error, manage(account.late ? "default" : "secondary")] }))
      )
    }
    return Sheet(h, {
      key: "plan",
      open,
      title: COPY.plan.keepTitle(h.props.title ?? ""),
      onClose: PlanMessage.ClickedClose(),
      children: [
        free && line(COPY.plan.free),
        paying && !blocked && line(within ? COPY.plan.included : COPY.plan.oneMore(monthly(account.plan, kept + 1, gift))),
        blocked && h.p.key("blocked").class("text-sm text-destructive-text").children(COPY.plan.lateBlocked),
        loaded && account !== null && !paying && !free && h.p.key("full").class("text-sm").children(COPY.plan.full),
        loaded && !paying && !free && h.div.key("prices").class("flex flex-col gap-3").children(choices(everyPlan), picked === "each" && line(COPY.plan.each), line(COPY.plan.extra)),
        paused && loaded && !free && !within && PausedLine(h, { text: COPY.plan.paused }),
        error,
        signIn,
        loaded && (account !== null || free) && !model.signing && h.div.key("actions").class("flex flex-col gap-2").children(
          !paying && !free && Button(h, { disabled: paused || model.busy, onPress: PlanMessage.ClickedPay() }).children(COPY.plan.pay),
          (paying || free) && !blocked && model.error !== COPY.plan.card && Button(h, { disabled: model.busy || (paused && !free && !within), onPress: PlanMessage.ClickedKeep({ extra: !free && !within }) }).children(free || within ? COPY.plan.keep : COPY.plan.keepExtra),
          paying && (blocked || model.error === COPY.plan.card) && manage("default")
        )
      ]
    })
  }
}).pipe(Component.provide([Paused.layer, MyAccount.layer, MyCredits.layer, FreePlace.layer, OpenStripe.layer, KeepApp.layer, SwitchPlan.layer, ClaimApps.layer]))
