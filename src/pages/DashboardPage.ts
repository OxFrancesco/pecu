import { Command, Component, Mount, Query, Router, Subscription, UiSchema } from "@effect/ui"
import { Popover } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon, type IconName } from "../../runtime/icons.ts"
import { Button, buttonClass, Form, Section, Sheet, Toggle } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { whatsappCode } from "../../shared/whatsapp.ts"
import { takePayment } from "../arrival.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, forgetApp, keptApps, keptFace, rememberApps } from "../device.ts"
import { Face } from "../face.ts"
import { warmUp } from "../flight.ts"
import { HoldCards } from "../gestures.ts"
import { Logo, SmallPass, timeLeft } from "../parts.ts"
import { AccountSheet, MyAccount } from "../parts/account.ts"
import { HoldDelete } from "../parts/HoldDelete.ts"
import { TemplateSheet } from "../parts/TemplateSheet.ts"
import { PlanSheet } from "../parts/PlanSheet.ts"
import { isOut, MyCredits, OutLine } from "../parts/credits.ts"
import { isPaused, Paused, PausedLine } from "../parts/paused.ts"
import { makeApp, ownWords, PromptBox, SayBox, WhatsAppSheet } from "../parts/PromptBox.ts"
import { AppRoute } from "../routes.ts"
import { sendLink } from "../share.ts"

const Mine = Schema.Struct({
  slug: Schema.String, title: Schema.String, status: Schema.String, expiresAt: Schema.Number, art: Schema.NullOr(Schema.String),
  changing: Schema.Boolean, guarded: Schema.Boolean, kept: Schema.Boolean
})
type Mine = typeof Mine.Type

class MyApps extends Query.StreamService<MyApps>()("home/MyApps", { success: Schema.Array(Mine) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () =>
      (backend.watch(api.apps.mine, { key: deviceKey }) as Stream.Stream<ReadonlyArray<Mine>>).pipe(Stream.map((apps) => {
        rememberApps(apps)
        return apps
      }))
  }))
}

const Deleted = Schema.Struct({ slug: Schema.String, title: Schema.String, art: Schema.NullOr(Schema.String), until: Schema.Number })
/** What they deleted in the last two days. */
class DeletedApps extends Query.StreamService<DeletedApps>()("home/DeletedApps", { success: Schema.Array(Deleted) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.apps.deleted, { key: deviceKey }) as Stream.Stream<ReadonlyArray<typeof Deleted.Type>>
  }))
}

/** With what someone opened a card's settings. */
const How = Schema.Literals(["touch", "mouse", "keyboard"])

const HomeMessage = UiSchema.TaggedEnum({
  UpdatedRequest: { value: Schema.String },
  PickedIdea: { value: Schema.String },
  SubmittedRequest: {},
  SucceededMakeApp: { slug: Schema.String },
  FailedMakeApp: { reason: Schema.String },
  ClickedAccount: {},
  ClosedAccount: {},
  ConfirmedPayment: {},
  ClickedWhatsApp: {},
  ClosedWhatsApp: {},
  RequestedClosePlan: {},
  HeldCard: { slug: Schema.String, how: How },
  ClosedCard: {},
  Arranged: { slugs: Schema.Array(Schema.String), slug: Schema.String },
  ClickedMove: { by: Schema.Number },
  CompletedArrange: { move: Schema.Number },
  ClickedShare: {},
  CompletedShare: { copied: Schema.Boolean },
  ClickedChange: {},
  ClosedChange: {},
  ClickedTemplate: {},
  ClosedTemplate: {},
  UpdatedChange: { value: Schema.String },
  SubmittedChange: {},
  ToggledGuard: { checked: Schema.Boolean },
  ClickedKeep: {},
  ClickedLetGo: {},
  HeldDelete: {},
  PassedBinning: {},
  BinnedApp: {},
  CompletedAction: {},
  Deleted: { title: Schema.String, slug: Schema.String },
  ClickedBin: {},
  ClosedBin: {},
  ClickedPutBack: { slug: Schema.String, title: Schema.String },
  PutBack: { title: Schema.String, slug: Schema.String },
  FailedAction: { reason: Schema.String },
  PassedNotice: {}
})

class MakeApp extends Command.Service<MakeApp>()("home/MakeApp", { args: { request: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ request }) =>
      makeApp(backend, request).pipe(Effect.match({
        onSuccess: (slug) => HomeMessage.SucceededMakeApp({ slug }),
        onFailure: ({ reason }) => HomeMessage.FailedMakeApp({ reason })
      }))
  }))
}

class ConfirmPayment extends Command.Service<ConfirmPayment>()("home/ConfirmPayment", { args: { session: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ session }) =>
      backend.act(api.billing.confirm, { session }).pipe(
        Effect.match({ onSuccess: () => HomeMessage.ConfirmedPayment(), onFailure: ({ reason }) => HomeMessage.FailedMakeApp({ reason }) })
      )
  }))
}

const act = <E extends { readonly reason: string }>(effect: Effect.Effect<unknown, E>, done: typeof HomeMessage.Type) =>
  effect.pipe(Effect.match({ onSuccess: () => done, onFailure: ({ reason }) => HomeMessage.FailedAction({ reason }) }))

class Arrange extends Command.Service<Arrange>()("home/Arrange", { args: { slugs: Schema.Array(Schema.String), move: Schema.Number }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slugs, move }) => act(backend.mutate(api.apps.arrange, { slugs: [...slugs], key: deviceKey }), HomeMessage.CompletedArrange({ move }))
  }))
}

/** What the settings of a card do to its app. */
class Manage extends Command.Service<Manage>()("home/Manage", {
  args: { slug: Schema.String, title: Schema.String, what: Schema.Literals(["guard", "unguard", "letGo", "remove", "putBack"]) },
  success: HomeMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, title, what }) => {
      const who = { slug, key: deviceKey }
      return act(
        what === "remove" ? backend.mutate(api.apps.remove, who).pipe(
          Effect.tap(() => Effect.sync(() => forgetApp(slug))),
          // The others close the gap first. By then the list is without it, so nothing has to hide its card any more.
          Effect.tap(() => Effect.sleep("350 millis"))
        )
          : what === "letGo" ? backend.mutate(api.apps.letGo, who)
          : what === "putBack" ? backend.mutate(api.apps.putBack, who)
          : backend.mutate(api.apps.guard, { ...who, guarded: what === "guard" }),
        what === "remove" ? HomeMessage.Deleted({ title, slug }) : what === "putBack" ? HomeMessage.PutBack({ title, slug }) : HomeMessage.CompletedAction()
      )
    }
  }))
}

class AskChange extends Command.Service<AskChange>()("home/AskChange", { args: { slug: Schema.String, text: Schema.String }, success: HomeMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, text }) => act(backend.mutate(api.apps.askChange, { slug, text, key: deviceKey }), HomeMessage.CompletedAction())
  }))
}

const Share = Command.make("Share", { args: { slug: Schema.String, title: Schema.String } }, ({ slug, title }) =>
  Effect.promise(() => sendLink(slug, title)).pipe(Effect.map((copied) => HomeMessage.CompletedShare({ copied }))))

const FocusRequest = Command.make("FocusRequest", {}, () => Effect.sync(() => document.getElementById("request")?.focus()))

/** Back to a card once its settings are gone, or to the text field when there is no card. */
const FocusCard = Command.make("FocusCard", { args: { slug: Schema.NullOr(Schema.String) } }, ({ slug }) =>
  Effect.callback<void>((resume) => {
    // The page first draws what just changed.
    const frame = requestAnimationFrame(() => {
      const to = slug === null ? document.getElementById("request") : document.getElementById(`card-${slug}`)?.querySelector("a")
      to?.focus({ preventScroll: true })
      resume(Effect.void)
    })
    return Effect.sync(() => cancelAnimationFrame(frame))
  }))

const GetReady = Command.make("GetReady", {}, () => Effect.sync(warmUp))

const Go = Router.navigable(AppRoute)

/** The apps as they are. Until the server says, as this device last saw them. */
const mineOf = (result: AsyncResult.AsyncResult<ReadonlyArray<Mine>, unknown>, before: ReadonlyArray<Mine> | null) => AsyncResult.isSuccess(result) ? result.value : before
const lastSeen = () => {
  const apps = Schema.decodeUnknownOption(Schema.Array(Mine))(keptApps())
  return Option.isSome(apps) && apps.value.length > 0 ? apps.value : null
}

/** What was just dragged is there at once. Anything newer than that order comes first. */
const inOrder = (listed: ReadonlyArray<Mine>, order: ReadonlyArray<string>): ReadonlyArray<Mine> =>
  order.length === 0 ? listed : [...listed].sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug))

const nameOf = (app: Mine | undefined) => app === undefined || app.title === "" ? COPY.site.beingMade : app.title

/** 0 for less than one. */
const hoursLeft = (until: number) => {
  const hours = (until - Date.now()) / 3_600_000
  return hours < 1 ? 0 : Math.round(hours)
}

interface Settings {
  readonly how: typeof How.Type
  readonly held: boolean
  readonly copied: boolean
}

/** What a card opens when it is held: everything its maker can do to it without going in. */
const cardSettings = (h: Html.H<typeof HomeMessage.Type>, app: Mine | undefined, model: Settings, place: { readonly first: boolean; readonly last: boolean }) => {
  const line = (icon: IconName, label: string, message: typeof HomeMessage.Type, options: { readonly disabled?: boolean; readonly byKey?: boolean } = {}) =>
    h.button.key(icon).attrs({ type: "button", disabled: options.disabled === true ? "" : undefined }).on("click", message)
      .class("press flex h-11 w-full items-center gap-3 rounded-box px-3 text-left text-sm font-medium hover:bg-accent disabled:opacity-50", options.byKey === true ? "by-key" : "")
      .children(Icon(h, { name: icon }), label)
  return Popover(h, {
    key: "card",
    props: {
      open: model.held && app !== undefined, anchor: `card-${app?.slug ?? ""}`, modal: "trap-focus", openMethod: model.how, finalFocus: false,
      side: "bottom", align: "start", sideOffset: 10, collisionPadding: 12, positionMethod: "fixed"
    },
    onEmit: { RequestedOpen: () => undefined, RequestedClose: () => HomeMessage.ClosedCard(), Settled: () => undefined },
    view: (popover) =>
      h.div.class("contents").children(
        app !== undefined && popover.portal(h.div)?.children(
          popover.backdrop(h.div.class("fixed inset-0 touch-none")),
          popover.positioner(h.div).children(
            popover.popup(h.div.class("card-settings w-72 rounded-box border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none").attr("aria-label", COPY.site.settingsOf(nameOf(app)))).children(
              app.status !== "failed" && line(model.copied ? "check" : "share", model.copied ? COPY.site.copied : COPY.site.share, HomeMessage.ClickedShare()),
              app.status === "ready" && line("wand", COPY.site.edit, HomeMessage.ClickedChange(), { disabled: app.changing }),
              app.status === "ready" && line("copy", COPY.templates.share, HomeMessage.ClickedTemplate()),
              app.status === "ready" && (app.kept
                ? line("calendar", COPY.site.letGo, HomeMessage.ClickedLetGo())
                : line("pin", COPY.site.keep, HomeMessage.ClickedKeep())),
              app.status !== "failed" && h.div.class("flex h-11 items-center gap-3 px-3 font-medium").children(
                Icon(h, { name: "lock" }),
                h.div.class("min-w-0 flex-1").children(Toggle(h, { label: COPY.site.guard, checked: app.guarded, onToggle: ({ checked }) => HomeMessage.ToggledGuard({ checked }) }))
              ),
              !place.first && line("back", COPY.site.moveEarlier(nameOf(app)), HomeMessage.ClickedMove({ by: -1 }), { byKey: true }),
              !place.last && line("forward", COPY.site.moveLater(nameOf(app)), HomeMessage.ClickedMove({ by: 1 }), { byKey: true }),
              HoldDelete(h, { card: `card-${app.slug}`, open: model.held, className: "h-11 w-full gap-3 text-left text-sm font-medium", onHeld: HomeMessage.HeldDelete(), onBinned: HomeMessage.BinnedApp() })
            )
          )
        )
      )
  })
}

export const DashboardPage = Html.component({
  name: "DashboardPage",
  model: Schema.Struct({
    request: Schema.String,
    sending: Schema.Boolean,
    error: Schema.String,
    plan: Schema.Boolean,
    whatsapp: Schema.Boolean,
    /** The QR code to the chat. Made when its sheet opens, and there until the next time, so the sheet never empties on its way out. */
    code: Schema.NullOr(Schema.Struct({ size: Schema.Number, path: Schema.String })),
    account: Schema.Boolean,
    /** The app the plan is opened to keep. */
    keeping: Schema.NullOr(Schema.String),
    /** The apps this device last saw, for the time before the server answers. */
    before: Schema.NullOr(Schema.Array(Mine)),
    /** Whose settings are open. The card stays when they close, because they still show it on their way out. */
    card: Schema.String,
    held: Schema.Boolean,
    how: How,
    copied: Schema.Boolean,
    /** The delete button was held to the end, and the card is on its way into the bin. */
    binning: Schema.Boolean,
    /** The apps that lie in it now, until the server has taken them off the list. */
    leaving: Schema.Array(Schema.String),
    /** The sheet with what was deleted. */
    bin: Schema.Boolean,
    /** What the message on the screen can bring back. */
    undo: Schema.NullOr(Schema.Struct({ slug: Schema.String, title: Schema.String })),
    /** The order they were just dragged into, until the server has it too. */
    order: Schema.Array(Schema.String),
    /** Counts those, so only the answer to the last one ends it. */
    moves: Schema.Number,
    changing: Schema.Boolean,
    change: Schema.String,
    /** The app that becomes a template. It stays while its sheet leaves. */
    template: Schema.String,
    templating: Schema.Boolean,
    notice: Schema.String,
    noticed: Schema.Boolean,
    /** What a screen reader says after a card moved or went. */
    said: Schema.String
  }),
  message: HomeMessage,
  queries: { paused: { query: Paused, args: () => ({}) }, credits: { query: MyCredits, args: () => ({ wanted: true }) }, mine: { query: MyApps, args: () => ({}) }, deleted: { query: DeletedApps, args: () => ({}) }, account: { query: MyAccount, args: () => ({}) } },
  // Never from the browser's history: it would show a list from before, with apps that are gone.
  restore: false
}).make({
  init: ($) => {
    const start = $.set({
      request: "", sending: false, error: "", plan: false, account: false, whatsapp: false, code: null, before: lastSeen(), keeping: null, card: "", held: false, how: "touch", copied: false, binning: false, leaving: [], bin: false, undo: null, order: [], moves: 0,
      changing: false, change: "", template: "", templating: false, notice: "", noticed: false, said: ""
    })
    const paid = takePayment()
    // From a payment page that was opened before the plan had its own.
    return paid === null ? start : start.run(ConfirmPayment.make({ session: paid }))
  },
  update: {
    UpdatedRequest: ($, { value }) => $.evolve({ request: value, error: "" }).run(GetReady.make().pipe(Command.asNoop)),
    PickedIdea: ($, { value }) => $.evolve({ request: value, error: "" }).run(FocusRequest.make().pipe(Command.asNoop)).run(GetReady.make().pipe(Command.asNoop)),
    SubmittedRequest: ($) =>
      $.model.sending || isPaused($.queries.paused) || isOut($.queries.credits) || $.model.request.trim() === ""
        ? $.model
        : $.evolve({ sending: true, error: "" }).run(MakeApp.make({ request: $.model.request })),
    SucceededMakeApp: ($, { slug }) => $.evolve({ sending: false }).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    FailedMakeApp: ($, { reason }) => $.evolve({ sending: false, error: reason }),
    ClickedWhatsApp: ($) => $.evolve({ whatsapp: true, code: () => whatsappCode($.model.request) }),
    ClosedWhatsApp: ($) => $.evolve({ whatsapp: false }),
    ClickedAccount: ($) => $.evolve({ account: true }),
    ClosedAccount: ($) => $.evolve({ account: false }),
    ConfirmedPayment: ($) => $.evolve({}).run(Go.Plan.push().pipe(Command.asNoop)),
    RequestedClosePlan: ($) =>
      $.evolve({ plan: false }).run(FocusCard.make({ slug: $.model.keeping }).pipe(Command.asNoop)),
    HeldCard: ($, { slug, how }) => $.evolve({ card: slug, held: true, how, copied: false, binning: false }),
    // Nothing closes them while the card flies into their bin.
    ClosedCard: ($) => $.model.binning ? $.model : $.model.held ? $.evolve({ held: false }).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)) : $.model,
    Arranged: ($, { slugs, slug }) =>
      $.evolve({ order: slugs, moves: $.model.moves + 1, said: COPY.site.moved(nameOf(mineOf($.queries.mine, $.model.before)?.find((app) => app.slug === slug)), slugs.indexOf(slug) + 1, slugs.length) })
        .run(Arrange.make({ slugs, move: $.model.moves + 1 })),
    ClickedMove: ($, { by }) => {
      const slugs = inOrder(mineOf($.queries.mine, $.model.before) ?? [], $.model.order).map((app) => app.slug)
      const slug = $.model.card
      const at = slugs.indexOf(slug)
      const to = at + by
      if (at < 0 || to < 0 || to >= slugs.length) return $.model
      slugs.splice(to, 0, ...slugs.splice(at, 1))
      return $.evolve({ held: false, order: slugs, moves: $.model.moves + 1, said: COPY.site.moved(nameOf(mineOf($.queries.mine, $.model.before)?.find((app) => app.slug === slug)), to + 1, slugs.length) })
        .run(Arrange.make({ slugs, move: $.model.moves + 1 })).run(FocusCard.make({ slug }).pipe(Command.asNoop))
    },
    // A newer order may already be on its way.
    CompletedArrange: ($, { move }) => move === $.model.moves ? $.evolve({ order: [] }) : $.model,
    ClickedShare: ($) => $.evolve({}).run(Share.make({ slug: $.model.card, title: mineOf($.queries.mine, $.model.before)?.find((app) => app.slug === $.model.card)?.title ?? "" })),
    CompletedShare: ($, { copied }) => copied ? $.evolve({ copied: true }) : $.evolve({ held: false }).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    ClickedChange: ($) => $.evolve({ held: false, changing: true, change: "" }),
    ClosedChange: ($) => $.evolve({ changing: false }).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    ClickedTemplate: ($) => $.evolve({ held: false, templating: true, template: $.model.card }),
    ClosedTemplate: ($) => $.evolve({ templating: false }).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    UpdatedChange: ($, { value }) => $.evolve({ change: value }),
    SubmittedChange: ($) =>
      isPaused($.queries.paused) || isOut($.queries.credits) || $.model.change.trim() === "" ? $.model : $.evolve({ changing: false }).run(AskChange.make({ slug: $.model.card, text: $.model.change })).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    ToggledGuard: ($, { checked }) => $.evolve({ copied: false }).run(Manage.make({ slug: $.model.card, title: "", what: checked ? "guard" : "unguard" })),
    ClickedKeep: ($) => $.evolve({ held: false, plan: true, keeping: $.model.card }),
    ClickedLetGo: ($) => $.evolve({ held: false }).run(Manage.make({ slug: $.model.card, title: "", what: "letGo" })).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    HeldDelete: ($) => $.evolve({ binning: true, copied: false }),
    // The card went away under it: from another tab, or with the page.
    PassedBinning: ($) => $.evolve({ binning: false, held: false }),
    BinnedApp: ($) => {
      const mine = inOrder(mineOf($.queries.mine, $.model.before) ?? [], $.model.order)
      const at = mine.findIndex((app) => app.slug === $.model.card)
      return $.evolve({ held: false, binning: false, leaving: [...$.model.leaving, $.model.card] })
        .run(Manage.make({ slug: $.model.card, title: nameOf(mine[at]), what: "remove" }))
        .run(FocusCard.make({ slug: (mine[at + 1] ?? mine[at - 1])?.slug ?? null }).pipe(Command.asNoop))
    },
    CompletedAction: ($) => $.model,
    Deleted: ($, { title, slug }) => $.evolve({ said: "", leaving: $.model.leaving.filter((one) => one !== slug), notice: COPY.site.deleted48(title), noticed: true, undo: { slug, title } }),
    ClickedBin: ($) => $.evolve({ bin: true, noticed: false }),
    ClosedBin: ($) => $.evolve({ bin: false }),
    ClickedPutBack: ($, { slug, title }) => $.evolve({ noticed: false }).run(Manage.make({ slug, title, what: "putBack" })),
    // The sheet goes with the last one in it.
    PutBack: ($, { title, slug }) => $.evolve({ said: COPY.site.isBack(title), bin: $.model.bin && (AsyncResult.isSuccess($.queries.deleted) ? $.queries.deleted.value.filter((app) => app.slug !== slug).length : 0) > 0 }),
    FailedAction: ($, { reason }) => $.evolve({ order: [], leaving: [], notice: reason, noticed: true, undo: null }),
    PassedNotice: ($) => $.evolve({ noticed: false })
  },
  subscriptions: ({ model }) => [
    model.binning && Subscription.make("binning", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), HomeMessage.PassedBinning()))),
    model.noticed && Subscription.make("notice", model.notice, () => Stream.fromEffect(Effect.as(Effect.sleep(model.undo === null ? "5 seconds" : "8 seconds"), HomeMessage.PassedNotice()))),
    model.copied && Subscription.make("copied", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("1200 millis"), HomeMessage.ClosedCard())))
  ],
  view: (h, model) => {
    const listed = mineOf(h.queries.mine, model.before)
    const mine = listed === null ? null : inOrder(listed, model.order)
    const held = mine?.find((app) => app.slug === model.card)
    const deleted = AsyncResult.isSuccess(h.queries.deleted) ? h.queries.deleted.value : []
    const own = ownWords(model.request)
    const card = "press group flex flex-col gap-2.5 rounded-box text-left"
    return h.div.class("home mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      h.header.class("flex h-14 items-center gap-2 text-base font-semibold").children(
        h.a.attrs({ href: AppRoute.Home.href(), "aria-label": COPY.landing.home }).class("press mr-auto rounded-box").children(Logo(h)),
        h.a.attr("href", AppRoute.Templates.href()).class(buttonClass({ variant: "ghost", size: "sm" })).children(COPY.templates.title),
        h.button.attrs({ type: "button", "aria-haspopup": "dialog", "aria-label": COPY.plan.openAccount, title: COPY.plan.openAccount }).on("click", HomeMessage.ClickedAccount()).class("press face-button").children(
          Face(h, { face: (AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value?.face : null) ?? keptFace(), size: 36 })
        )
      ),
      h.main.class("flex flex-col gap-10 pt-[7dvh] pb-12").children(
        h.form.class("flex flex-col gap-3").on("submit", HomeMessage.SubmittedRequest()).children(
          h.label.attr("for", "request").class("text-2xl font-semibold tracking-tight").children(COPY.site.ask),
          PromptBox(h, {
            request: model.request, sending: model.sending, paused: isPaused(h.queries.paused) || isOut(h.queries.credits), onInput: (value) => HomeMessage.UpdatedRequest({ value }),
            onSubmit: HomeMessage.SubmittedRequest(), onCode: HomeMessage.ClickedWhatsApp()
          }),
          isPaused(h.queries.paused) ? PausedLine(h, { text: COPY.site.paused }) : OutLine(h, { result: h.queries.credits }),
          model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
          // Someone's own words are never replaced by a tap here.
          h.ul.attr("aria-label", COPY.site.ideasLabel).class("prompts").children(
            COPY.site.ideas.map(({ label, request }) =>
              h.li.key(label).children(
                h.button.attrs({ type: "button", disabled: own ? "" : undefined, "aria-pressed": model.request === request ? "true" : "false" })
                  .on("click", HomeMessage.PickedIdea({ value: request })).class("prompt press").children(
                    h.span.class("truncate font-medium").children(label),
                    h.span.class("line-clamp-2 text-muted-foreground").children(request.startsWith(`${label}. `) ? request.slice(label.length + 2) : request)
                  )
              )
            )
          )
        ),
        // Nothing until the list is here, so an empty page never flashes past someone who has apps.
        mine !== null && (mine.length > 0 || deleted.length > 0) && Section(h, {
          title: COPY.site.yours,
          action: deleted.length > 0 ? [Button(h, { variant: "ghost", size: "sm", onPress: HomeMessage.ClickedBin(), className: "-mr-3" }).children(COPY.site.bin)] : undefined,
          children: [
            h.ul.class("cards grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3").attr("data-open", model.held && held !== undefined ? "" : undefined).onMount(
              HoldCards({ open: model.held && held !== undefined ? model.card : null }).pipe(Mount.map((did) =>
                did.kind === "open" ? HomeMessage.HeldCard({ slug: did.slug, how: did.how }) : did.kind === "close" ? HomeMessage.ClosedCard() : HomeMessage.Arranged({ slugs: did.slugs, slug: did.slug })))
            ).children(
              mine.map((app) =>
                h.li.key(app.slug).attrs({ id: `card-${app.slug}`, "data-slug": app.slug, "data-leaving": model.leaving.includes(app.slug) ? "" : undefined }).children(
                  h.a.attrs({ draggable: "false", "aria-keyshortcuts": "ContextMenu Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" }).attr("href", AppRoute.Room.href({ params: { slug: app.slug } })).class(card).children(
                    SmallPass(h, { art: app.art, phase: app.status === "ready" ? "ready" : app.status === "failed" ? "failed" : "writing", changing: app.changing }),
                    h.span.class("flex flex-col px-0.5").children(
                      h.span.class("truncate font-medium").children(nameOf(app)),
                      h.span.class("text-xs", app.status === "failed" ? "text-destructive-text" : "text-muted-foreground").children(
                        app.status === "failed" ? COPY.site.didNotWork : app.status === "building" ? COPY.site.beingMade : app.changing ? COPY.site.changeStatus.working : timeLeft(app.expiresAt, Date.now()) || COPY.site.keptForGood
                      )
                    )
                  ),
                  h.button.attrs({ type: "button", "data-settings": "", "aria-haspopup": "dialog", "aria-label": COPY.site.openSettings(nameOf(app)) })
                    .on("click", ({ pointerType }) => HomeMessage.HeldCard({ slug: app.slug, how: pointerType === "mouse" ? "mouse" : "keyboard" }))
                    .class("card-more grid size-8 place-items-center rounded-full bg-popover text-popover-foreground shadow-sm").children(Icon(h, { name: "more" }))
                )
              )
            )
          ]
        })
      ),
      cardSettings(h, held, model, { first: mine?.[0]?.slug === model.card, last: mine?.at(-1)?.slug === model.card }),
      h.p.attr("role", "status").class("sr-only").children(model.said),
      Sheet(h, {
        key: "change",
        open: model.changing,
        title: COPY.site.whatChange,
        onClose: HomeMessage.ClosedChange(),
        children: [
          Form(h, {
            onSubmit: HomeMessage.SubmittedChange(),
            children: [
              SayBox(h, {
                label: COPY.site.whatChange, value: model.change, placeholder: COPY.site.changePlaceholder,
                onInput: ({ value }) => HomeMessage.UpdatedChange({ value })
              }),
              isPaused(h.queries.paused) ? PausedLine(h, { text: COPY.site.pausedChange }) : OutLine(h, { result: h.queries.credits }),
              Button(h, { type: "submit", disabled: isPaused(h.queries.paused) || isOut(h.queries.credits) || model.change.trim() === "" }).children(COPY.site.changeIt)
            ]
          })
        ]
      }),
      h.p.attrs({ role: "alert", "data-shown": model.noticed ? "" : undefined })
        .class("notice fixed inset-x-4 top-16 z-10 mx-auto w-fit max-w-sm rounded-box border bg-popover text-sm text-popover-foreground shadow-lg", model.undo === null ? "px-4 py-3 text-center" : "flex items-center gap-2 py-1.5 pr-1.5 pl-4")
        .children(
          h.span.class("min-w-0 flex-1").children(model.notice),
          model.undo !== null && Button(h, { variant: "secondary", size: "sm", onPress: HomeMessage.ClickedPutBack(model.undo) }).children(COPY.site.putBack)
        ),
      Sheet(h, {
        key: "bin",
        open: model.bin,
        title: COPY.site.binTitle,
        onClose: HomeMessage.ClosedBin(),
        children: [
          h.ul.class("flex flex-col divide-y").children(deleted.map((app) =>
            h.li.key(app.slug).class("flex items-center gap-3 py-3 first:pt-0").children(
              h.div.class("w-16 shrink-0").children(SmallPass(h, { art: app.art, phase: "ready" })),
              h.div.class("flex min-w-0 flex-1 flex-col").children(
                h.span.class("truncate text-sm font-medium").children(app.title || COPY.site.beingMade),
                h.span.class("text-xs text-muted-foreground").children(COPY.site.binLeft(hoursLeft(app.until)))
              ),
              Button(h, { variant: "secondary", size: "sm", onPress: HomeMessage.ClickedPutBack({ slug: app.slug, title: app.title || COPY.site.beingMade }) }).attr("aria-label", COPY.site.putBackOf(app.title || COPY.site.beingMade)).children(COPY.site.putBack)
            )
          ))
        ]
      }),
      WhatsAppSheet(h, { open: model.whatsapp, request: model.request, code: model.code, onClose: HomeMessage.ClosedWhatsApp() }),
      AccountSheet(h, { key: "account", props: { open: model.account }, onEmit: { RequestedClose: () => HomeMessage.ClosedAccount() } }),
      model.template !== "" && TemplateSheet(h, { key: `template ${model.template}`, props: { open: model.templating, slug: model.template }, onEmit: { RequestedClose: () => HomeMessage.ClosedTemplate() } }),
      model.keeping !== null && PlanSheet(h, { key: "plan", props: { open: model.plan, slug: model.keeping, title: mine?.find((app) => app.slug === model.keeping)?.title ?? "" }, onEmit: { RequestedClose: () => HomeMessage.RequestedClosePlan() } })
    )
  }
}).pipe(Component.provide([Paused.layer, MyCredits.layer, MyApps.layer, DeletedApps.layer, MyAccount.layer, MakeApp.layer, ConfirmPayment.layer, Arrange.layer, Manage.layer, AskChange.layer]))
