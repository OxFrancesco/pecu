import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, Sheet } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, forgetDevice, rememberedName } from "../device.ts"
import { SignIn } from "./SignIn.ts"

const Account = Schema.Struct({ paying: Schema.Boolean, endsAt: Schema.NullOr(Schema.Number), kept: Schema.Number, included: Schema.Number })

export class MyAccount extends Query.StreamService<MyAccount>()("plan/MyAccount", { success: Schema.NullOr(Account) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.users.me, {}) as Stream.Stream<typeof Account.Type | null>
  }))
}

const PlanMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  ClickedPay: {},
  ClickedKeep: { extra: Schema.Boolean },
  ClickedManage: {},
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
class OpenStripe extends Command.Service<OpenStripe>()("plan/OpenStripe", { args: { page: Schema.Literals(["pay", "manage"]), slug: Schema.NullOr(Schema.String) }, success: PlanMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ page, slug }) =>
      (page === "pay" ? backend.act(api.billing.checkout, { slug, key: deviceKey }) : backend.act(api.billing.manage, {})).pipe(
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

const day = (at: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" }).format(at)

/** Keeping an app past its week: sign in, the plan and its price, or one more app on it. From the home page, the plan itself. */
export const PlanSheet = Html.component({
  name: "PlanSheet",
  props: Schema.Struct({
    open: Schema.Boolean,
    /** The app to keep, or null for the account. */
    slug: Schema.NullOr(Schema.String),
    /** Someone asked about the plan itself, so its price comes before signing in. */
    offer: Schema.optionalKey(Schema.Boolean)
  }),
  model: Schema.Struct({ busy: Schema.Boolean, signing: Schema.Boolean, error: Schema.String }),
  message: PlanMessage,
  events: PlanEvents,
  queries: { account: { query: MyAccount, args: () => ({}) } },
  restore: false
}).make({
  init: () => ({ busy: false, signing: false, error: "" }),
  update: {
    ClickedClose: ($) => $.evolve({ error: "" }).emit(PlanEvents.RequestedClose()),
    ClickedPay: ($) => $.evolve({ busy: true, error: "" }).run(OpenStripe.make({ page: "pay", slug: $.props.slug })),
    ClickedKeep: ($, { extra }) => $.props.slug === null ? $.model : $.evolve({ busy: true, error: "" }).run(KeepApp.make({ slug: $.props.slug, extra })),
    ClickedManage: ($) => $.evolve({ busy: true, error: "" }).run(OpenStripe.make({ page: "manage", slug: null })),
    ClickedSignOut: ($) => $.evolve({ busy: true }).run(LeaveAccount.make({})),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => {
      const next = $.evolve({ signing: false, error: "" })
      return $.props.slug === null ? next.run(ClaimApps.make({})) : next
    },
    StoppedSignIn: ($) => $.evolve({ signing: false }),
    // Any other answer shows by itself: the account says whether there is a plan and how many apps it keeps.
    AnsweredKeep: ($, { answer }) => answer === "kept" ? $.evolve({ busy: false }).emit(PlanEvents.RequestedClose()) : $.evolve({ busy: false }),
    OpenedPage: ($) => $.evolve({ busy: false }),
    FailedPlan: ($, { reason }) => $.evolve({ busy: false, error: reason })
  },
  view: (h, model) => {
    const { open, slug } = h.props
    const offer = h.props.offer === true
    const account = AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value : null
    const full = account !== null && account.kept >= account.included
    const line = (text: string) => h.p.class("text-sm text-muted-foreground").children(text)
    const price = h.div.class("flex flex-col gap-1.5").children(
      h.p.class("flex items-baseline gap-1.5").children(
        h.span.class("font-mono text-3xl font-semibold tracking-tight tabular-nums").children(COPY.plan.price),
        h.span.class("text-sm text-muted-foreground").children(COPY.plan.each)
      ),
      line(COPY.plan.includes)
    )
    return Sheet(h, {
      key: "plan",
      open,
      title: slug !== null ? COPY.plan.keepTitle : account === null ? (offer ? COPY.landing.pricing : COPY.signIn.title) : COPY.plan.account,
      onClose: PlanMessage.ClickedClose(),
      children: [
        account !== null && account.paying && slug === null && h.div.class("flex flex-col gap-1.5").children(
          h.p.class("text-base font-medium").children(COPY.plan.keeping(account.kept, account.included)),
          account.endsAt !== null && line(COPY.plan.endsOn(day(account.endsAt)))
        ),
        account !== null && account.paying && slug !== null && line(full ? COPY.plan.oneMore(account.included) : COPY.plan.keeping(account.kept, account.included)),
        (account === null || !account.paying) && (slug !== null || account !== null || offer) && price,
        model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
        (account === null || model.signing) && SignIn(h, {
          key: "sign-in",
          props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: slug === null ? "/dashboard" : `/a/${slug}` },
          onEmit: { Started: () => PlanMessage.StartedSignIn(), SignedIn: () => PlanMessage.SignedInHere(), Stopped: () => PlanMessage.StoppedSignIn() }
        }),
        account !== null && !model.signing && h.div.class("flex flex-col gap-2").children(
          !account.paying && Button(h, { disabled: model.busy, onPress: PlanMessage.ClickedPay() }).children(COPY.plan.pay),
          account.paying && slug !== null && Button(h, { disabled: model.busy, onPress: PlanMessage.ClickedKeep({ extra: full }) }).children(full ? COPY.plan.keepExtra : COPY.plan.keep),
          account.paying && slug === null && Button(h, { variant: "secondary", disabled: model.busy, onPress: PlanMessage.ClickedManage() }).children(COPY.plan.manage),
          slug === null && Button(h, { variant: "ghost", disabled: model.busy, onPress: PlanMessage.ClickedSignOut() }).children(COPY.plan.signOut)
        )
      ]
    })
  }
}).pipe(Component.provide([MyAccount.layer, OpenStripe.layer, KeepApp.layer, ClaimApps.layer, LeaveAccount.layer]))
