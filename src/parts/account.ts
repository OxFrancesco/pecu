import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { Sheet } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, hasSession, keptAccount, keptFace, rememberAccount, rememberedName, rememberFace } from "../device.ts"
import { Face } from "../face.ts"
import { AppRoute } from "../routes.ts"
import { DrawTier, type Tier } from "../tier.ts"
import { creditsIn, MyCredits } from "./credits.ts"
import { SignIn } from "./SignIn.ts"

const Account = Schema.Struct({
  paying: Schema.Boolean, plan: Schema.Literals(["each", "three", "seven"]), late: Schema.Boolean, face: Schema.NullOr(Schema.Number), endsAt: Schema.NullOr(Schema.Number),
  kept: Schema.Number, included: Schema.Number, giftUntil: Schema.NullOr(Schema.Number)
})

/** The account someone is signed in to, or null. */
export class MyAccount extends Query.StreamService<MyAccount>()("plan/MyAccount", { success: Schema.NullOr(Account) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => (backend.watch(api.users.me, {}) as Stream.Stream<typeof Account.Type | null>).pipe(Stream.tap((account) => Effect.sync(() => {
      rememberAccount(account)
      if (account !== null && account.face !== null) rememberFace(account.face)
    })))
  }))
}

/** The account as this device last saw it, or null when it never did. Only to look at until the server has answered. */
export const lastAccount = (): typeof Account.Type | null => Option.getOrNull(Schema.decodeUnknownOption(Account)(keptAccount()))

/** Someone who signs in here does it for their apps, so the ones made on this device join the account. */
export class ClaimApps extends Command.Service<ClaimApps>()("account/ClaimApps", { args: {} }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.mutate(api.users.claim, { key: deviceKey }).pipe(Effect.ignore)
  }))
}

export const tierOf = (account: typeof Account.Type | null): Tier => account?.paying === true ? account.plan : "free"
const nameOf = (tier: Tier) => tier === "free" ? COPY.plan.freeName : COPY.plan.names[tier]

/** Someone's plan as a sheet of folded paper, with its name and how much of it they use. */
export const TierCard = <M>(h: Html.H<M>, options: { readonly tier: Tier; readonly kept: number; readonly included: number; readonly face?: number; readonly credits: { readonly left: number; readonly total: number } | null }) =>
  h.div.key("tier").class("tier").attr("data-tier", options.tier).children(
    h.div.class("tier-art").attr("aria-hidden", "true").onMount(DrawTier({ tier: options.tier, kept: options.kept, size: "card" })),
    options.face !== undefined && Face(h, { face: options.face, size: 52 }),
    h.div.class("tier-words").children(
      h.p.class("tier-name").children(nameOf(options.tier)),
      h.p.class("tier-used").children(options.tier === "each" ? COPY.plan.usedEach(options.kept) : COPY.plan.used(options.kept, options.included)),
      // Its line is there before the number is, so the words above it stay where they are.
      h.p.class("tier-used min-h-4.5").children(options.credits !== null && COPY.credits.left(options.credits.left, options.credits.total))
    )
  )

/** The same paper, small and still, next to a plan's name. */
export const TierMark = <M>(h: Html.H<M>, options: { readonly tier: Tier; readonly kept: number }) =>
  h.span.class("tier-mark").attrs({ "aria-hidden": "true", "data-tier": options.tier }).onMount(DrawTier({ tier: options.tier, kept: options.tier === "each" ? 4 : options.kept, size: "mark" }))

const AccountMessage = UiSchema.TaggedEnum({ ClickedClose: {}, StartedSignIn: {}, SignedInHere: {}, StoppedSignIn: {} })
const AccountEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

/** Who someone is here: their face on their plan, and the way to the two pages behind it. A stranger signs in. */
export const AccountSheet = Html.component({
  name: "AccountSheet",
  props: Schema.Struct({ open: Schema.Boolean }),
  model: Schema.Struct({ signing: Schema.Boolean }),
  message: AccountMessage,
  events: AccountEvents,
  queries: { account: { query: MyAccount, args: () => ({}) }, credits: { query: MyCredits, args: ({ props }) => ({ wanted: props.open }) } },
  restore: false
}).make({
  init: () => ({ signing: false }),
  update: {
    ClickedClose: ($) => $.evolve({}).emit(AccountEvents.RequestedClose()),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => $.evolve({ signing: false }).run(ClaimApps.make({}).pipe(Command.asNoop)),
    StoppedSignIn: ($) => $.evolve({ signing: false })
  },
  view: (h, model) => {
    // Nobody has to wait for the server to hear that they are a stranger here.
    const loaded = AsyncResult.isSuccess(h.queries.account) || !hasSession()
    const account = AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value : lastAccount()
    const row = (href: string, name: string, detail: string, late = false) =>
      h.a.key(name).attr("href", href).class("press flex min-h-14 items-center gap-3 text-sm font-medium").children(
        h.span.class("flex-1").children(name),
        detail !== "" && h.span.class(late ? "text-destructive-text" : "text-muted-foreground").children(detail),
        Icon(h, { name: "forward", className: "size-4 text-muted-foreground" })
      )
    return Sheet(h, {
      key: "account",
      open: h.props.open,
      title: loaded && account === null ? COPY.signIn.title : COPY.plan.account,
      onClose: AccountMessage.ClickedClose(),
      children: [
        (account !== null || !loaded) && !model.signing && h.div.key("in").class("flex flex-col gap-2").children(
          account !== null && TierCard(h, { tier: tierOf(account), kept: account.kept, included: account.included, face: account.face ?? keptFace(), credits: creditsIn(h.queries.credits) }),
          h.nav.attr("aria-label", COPY.plan.account).class("flex flex-col divide-y").children(
            row(AppRoute.Plan.href(), COPY.plan.title, account?.late === true ? COPY.plan.lateShort : "", account?.late),
            row(AppRoute.Settings.href(), COPY.plan.settings, "")
          )
        ),
        ((loaded && account === null) || model.signing) && SignIn(h, {
          key: "sign-in",
          props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: "/dashboard" },
          onEmit: { Started: () => AccountMessage.StartedSignIn(), SignedIn: () => AccountMessage.SignedInHere(), Stopped: () => AccountMessage.StoppedSignIn() }
        })
      ]
    })
  }
}).pipe(Component.provide([MyAccount.layer, MyCredits.layer, ClaimApps.layer]))
