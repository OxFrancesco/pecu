import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass, Sheet } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { FREE, monthly, planOf, type PlanId, PLANS } from "../../shared/plan.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, forgetDevice, keptFace, rememberChoice, rememberedName, rememberFace } from "../device.ts"
import { Face, randomFace } from "../face.ts"
import { SignIn } from "./SignIn.ts"

const Plan = Schema.Literals(["each", "three", "seven"])
const Account = Schema.Struct({ paying: Schema.Boolean, plan: Plan, late: Schema.Boolean, face: Schema.NullOr(Schema.Number), endsAt: Schema.NullOr(Schema.Number), kept: Schema.Number, included: Schema.Number, giftUntil: Schema.NullOr(Schema.Number) })

export class MyAccount extends Query.StreamService<MyAccount>()("plan/MyAccount", { success: Schema.NullOr(Account) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => (backend.watch(api.users.me, {}) as Stream.Stream<typeof Account.Type | null>).pipe(Stream.tap((account) => Effect.sync(() => { if (account !== null && account.face !== null) rememberFace(account.face) })))
  }))
}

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
  ClickedNewFace: {},
  ClickedSignOut: {},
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

/** Another face, on the account and here. */
class ChangeFace extends Command.Service<ChangeFace>()("plan/ChangeFace", { args: {}, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => Effect.suspend(() => backend.mutate(api.users.setFace, { face: randomFace() })).pipe(Effect.match({ onSuccess: () => PlanMessage.OpenedPage(), onFailure: failed }))
  }))
}

/** On the home page someone signs in for their apps, so the ones made here join the account. */
class ClaimApps extends Command.Service<ClaimApps>()("plan/ClaimApps", { args: {}, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.mutate(api.users.claim, { key: deviceKey }).pipe(Effect.match({ onSuccess: () => PlanMessage.OpenedPage(), onFailure: failed }))
  }))
}

class LeaveAccount extends Command.Service<LeaveAccount>()("plan/LeaveAccount", { args: {}, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () =>
      backend.signOut.pipe(
        Effect.andThen(Effect.sync(() => {
          forgetDevice()
          globalThis.location.assign("/dashboard")
        })),
        Effect.as(PlanMessage.OpenedPage())
      )
  }))
}

/** One app is what someone came to keep. Without one, the smaller of the two that can start here. */
const firstPick = (slug: string | null): PlanId => slug === null ? "three" : "each"

const day = (at: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }).format(at)

/** Keeping an app past its week: which plan, signing in, and paying or one more app on it. From the dashboard, the account itself. */
export const PlanSheet = Html.component({
  name: "PlanSheet",
  props: Schema.Struct({
    open: Schema.Boolean,
    /** The app to keep, or null for the account. */
    slug: Schema.NullOr(Schema.String),
    title: Schema.optionalKey(Schema.String),
    /** Someone asked about the plans themselves, so those come before signing in. With one of them chosen, or not yet. */
    offer: Schema.optionalKey(Schema.Boolean),
    chosen: Schema.optionalKey(Schema.NullOr(Plan))
  }),
  model: Schema.Struct({ busy: Schema.Boolean, signing: Schema.Boolean, error: Schema.String, picked: Schema.NullOr(Plan) }),
  message: PlanMessage,
  events: PlanEvents,
  queries: { account: { query: MyAccount, args: () => ({}) }, place: { query: FreePlace, args: ({ props }) => ({ wanted: props.open && props.slug !== null }) } },
  restore: false
}).make({
  init: ($) => ({ busy: false, signing: false, error: "", picked: $.props.chosen ?? null }),
  update: {
    ClickedClose: ($) => {
      rememberChoice(null)
      return $.evolve({ error: "", picked: () => null }).emit(PlanEvents.RequestedClose())
    },
    Picked: ($, { plan }) => $.evolve({ error: "", picked: () => plan }),
    ClickedPay: ($) => $.evolve({ busy: true, error: "" }).run(OpenStripe.make({ page: "pay", slug: $.props.slug, plan: $.model.picked === null || ($.model.picked === "each" && $.props.slug === null) ? firstPick($.props.slug) : $.model.picked })),
    ClickedKeep: ($, { extra }) => $.props.slug === null ? $.model : $.evolve({ busy: true, error: "" }).run(KeepApp.make({ slug: $.props.slug, extra })),
    ClickedManage: ($) => $.evolve({ busy: true, error: "" }).run(OpenStripe.make({ page: "manage", slug: null, plan: "seven" })),
    ClickedSwitch: ($, { plan }) => $.evolve({ busy: true, error: "" }).run(SwitchPlan.make({ plan })),
    Switched: ($) => $.evolve({ busy: false, picked: () => null }),
    ClickedNewFace: ($) => $.evolve({ error: "" }).run(ChangeFace.make({})),
    ClickedSignOut: ($) => $.evolve({ busy: true }).run(LeaveAccount.make({})),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => {
      rememberChoice(null)
      // The apps made here join the account together, also when it is one of them that brought someone here.
      return $.evolve({ signing: false, error: "" }).run(ClaimApps.make({}))
    },
    StoppedSignIn: ($) => $.evolve({ signing: false }),
    // Any other answer shows by itself: the account says whether there is a plan and how many apps it keeps.
    AnsweredKeep: ($, { answer }) => answer === "kept" ? $.evolve({ busy: false, error: "", picked: () => null }).emit(PlanEvents.RequestedClose()) : $.evolve({ busy: false }),
    OpenedPage: ($) => $.evolve({ busy: false }),
    // The account shows the plan there is, so a choice that turned out to be that one goes.
    FailedPlan: ($, { reason }) => $.evolve({ busy: false, error: reason, picked: (picked) => reason.startsWith(COPY.plan.samePlan("").slice(0, -1)) ? null : picked })
  },
  view: (h, model) => {
    const { open, slug } = h.props
    const offer = h.props.offer === true
    const loaded = AsyncResult.isSuccess(h.queries.account) && AsyncResult.isSuccess(h.queries.place)
    const account = AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value : null
    const paying = account !== null && account.paying
    const kept = account?.kept ?? 0
    // Paying by the app for no more than the free ones is no plan at all, and one that is ending or unpaid has to be put right first.
    const others = account === null || account.endsAt !== null || account.late ? [] : PLANS.map(({ id }) => id).filter((id) => id !== account.plan && !(id === "each" && kept <= FREE))
    const picked = paying ? others.find((id) => id === model.picked) ?? null : model.picked ?? firstPick(slug)
    const line = (text: string) => h.p.class("text-sm text-muted-foreground").children(text)
    const rate = (id: PlanId, amount: string, unit: string) =>
      h.span.key(id).class("plan-rate").children(amount, h.span.class("text-sm text-muted-foreground").children(unit))
    /** One plan to choose. Someone who pays sees what it would cost them, with the apps they keep. */
    const option = (id: PlanId) => {
      const own = paying ? monthly(id, kept) : COPY.plan.prices[id]
      return h.label.key(id).class("plan-option").children(
        h.input.attrs({ type: "radio", name: `plan-${slug ?? "account"}`, value: id, "aria-label": `${COPY.plan.names[id]}, ${paying ? COPY.plan.projected(own, kept) : `${own}${id === "each" ? COPY.plan.unitEach : COPY.plan.unit}`}` })
          .checked(picked === id).on("change", PlanMessage.Picked({ plan: id })),
        h.span.class("plan-dot").attr("aria-hidden", "true"),
        h.span.class("plan-name").children(COPY.plan.names[id]),
        rate(id, own, id === "each" && !paying ? COPY.plan.unitEach : COPY.plan.unit)
      )
    }
    const choices = (ids: ReadonlyArray<PlanId>) => h.div.key("choices").attrs({ role: "radiogroup", "aria-label": COPY.plan.options }).class("plan-options").children(ids.map(option))
    const everyPlan = PLANS.map(({ id }) => id)
    const prices = slug !== null
      ? h.div.key("prices").class("flex flex-col gap-3").children(choices(everyPlan), picked === "each" && line(COPY.plan.each), line(COPY.plan.extra))
      : h.div.key("prices").class("flex flex-col gap-3").children(
        choices(everyPlan.filter((id) => id !== "each")),
        h.div.class("flex flex-col gap-0.5").children(
          h.p.class("flex flex-wrap items-baseline justify-between gap-x-3 font-medium").children(COPY.plan.names.each, rate("each", COPY.plan.prices.each, COPY.plan.unitEach)),
          line(COPY.plan.eachNoApp)
        ),
        line(`${COPY.plan.extra} ${COPY.plan.switching}`)
      )
    const within = account !== null && kept < account.included
    const gift = account !== null && account.giftUntil !== null && account.giftUntil > Date.now()
    /** It stays without paying. */
    const free = !paying && slug !== null && AsyncResult.isSuccess(h.queries.place) && h.queries.place.value
    // One more app has to wait until the last bill is paid.
    const blocked = paying && account.late && !within
    return Sheet(h, {
      key: "plan",
      open,
      title: slug !== null ? COPY.plan.keepTitle(h.props.title ?? "") : account === null ? (offer ? COPY.plan.choose : COPY.signIn.title) : offer && !paying ? COPY.plan.choose : COPY.plan.account,
      onClose: PlanMessage.ClickedClose(),
      children: [
        slug === null && !(offer && !paying) && h.div.key("face").class("flex items-center gap-4").children(
          Face(h, { face: account?.face ?? keptFace(), size: 56 }),
          account !== null && h.button.attrs({ type: "button", "aria-label": COPY.plan.newFaceLabel }).on("click", PlanMessage.ClickedNewFace()).class(buttonClass({ variant: "ghost" })).children(COPY.plan.newFace)
        ),
        paying && slug === null && h.div.key("summary").attrs({ role: "group", "aria-label": COPY.plan.summary }).class("flex flex-col gap-1").children(
          h.p.class("text-base font-medium").children(COPY.plan.names[account.plan]),
          line(COPY.plan.kept(kept)),
          h.p.class("plan-total").children(COPY.plan.total(monthly(account.plan, kept, gift))),
          gift && account.endsAt === null && line(COPY.plan.gift(new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" }).format(account.giftUntil!), planOf(account.plan).price)),
          account.endsAt !== null && line(COPY.plan.endsOn(day(account.endsAt))),
          account.late && h.p.class("text-sm text-destructive-text").children(COPY.plan.late)
        ),
        paying && slug === null && others.length > 0 && choices(others),
        paying && slug === null && picked !== null && line(COPY.plan.switching),
        free && line(COPY.plan.free),
        account !== null && paying && slug !== null && !blocked && line(within ? COPY.plan.included : COPY.plan.oneMore(monthly(account.plan, kept + 1, gift))),
        blocked && slug !== null && h.p.key("blocked").class("text-sm text-destructive-text").children(COPY.plan.lateBlocked),
        loaded && account !== null && !paying && slug !== null && !free && h.p.key("full").class("text-sm").children(COPY.plan.full),
        loaded && !paying && !free && prices,
        model.error !== "" && h.p.key("error").attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
        ((account === null && !free) || model.signing) && SignIn(h, {
          key: "sign-in",
          props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: slug === null ? "/dashboard" : `/a/${slug}`,
            // An email's link opens another page. The plan they were looking at is chosen there too, also when they left it as it was.
            plan: slug !== null ? null : model.picked ?? (offer ? picked : null) },
          onEmit: { Started: () => PlanMessage.StartedSignIn(), SignedIn: () => PlanMessage.SignedInHere(), Stopped: () => PlanMessage.StoppedSignIn() }
        }),
        loaded && (account !== null || free) && !model.signing && h.div.key("actions").class("flex flex-col gap-2").children(
          !paying && !free && Button(h, { disabled: model.busy, onPress: PlanMessage.ClickedPay() }).children(COPY.plan.pay),
          (paying || free) && slug !== null && !blocked && model.error !== COPY.plan.card && Button(h, { disabled: model.busy, onPress: PlanMessage.ClickedKeep({ extra: !free && !within }) }).children(free || within ? COPY.plan.keep : COPY.plan.keepExtra),
          paying && slug === null && picked !== null && Button(h, { disabled: model.busy, onPress: PlanMessage.ClickedSwitch({ plan: picked }) }).children(COPY.plan.switchTo(COPY.plan.names[picked])),
          paying && (slug === null || blocked || model.error === COPY.plan.card) && Button(h, { variant: picked === null ? "default" : "secondary", disabled: model.busy, onPress: PlanMessage.ClickedManage() }).children(COPY.plan.manage),
          slug === null && !offer && Button(h, { variant: "ghost", disabled: model.busy, onPress: PlanMessage.ClickedSignOut() }).children(COPY.plan.signOut)
        )
      ]
    })
  }
}).pipe(Component.provide([MyAccount.layer, FreePlace.layer, OpenStripe.layer, KeepApp.layer, SwitchPlan.layer, ChangeFace.layer, ClaimApps.layer, LeaveAccount.layer]))
