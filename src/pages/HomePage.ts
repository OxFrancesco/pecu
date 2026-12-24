import { Command, Component, Mount, Query, Router, Subscription, UiSchema } from "@effect/ui"
import { Popover } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon, type IconName } from "../../runtime/icons.ts"
import { Button, buttonClass, Form, IconButton, Section, Sheet, TextArea, Toggle } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { whatsappCode, whatsappLink } from "../../shared/whatsapp.ts"
import { takePayment } from "../arrival.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, forgetApp, keptApps, rememberApps } from "../device.ts"
import { cancelFlight, takeOff, warmUp } from "../flight.ts"
import { HoldCards } from "../gestures.ts"
import { Logo, Partners, SmallPass, timeLeft, WhatsApp } from "../parts.ts"
import { MyAccount, PlanSheet } from "../parts/PlanSheet.ts"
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

/** With what someone opened a card's settings. */
const How = Schema.Literals(["touch", "mouse", "keyboard"])

const HomeMessage = UiSchema.TaggedEnum({
  UpdatedRequest: { value: Schema.String },
  PickedIdea: { value: Schema.String },
  SubmittedRequest: {},
  SucceededMakeApp: { slug: Schema.String },
  FailedMakeApp: { reason: Schema.String },
  ClickedPlan: {},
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
  UpdatedChange: { value: Schema.String },
  SubmittedChange: {},
  ToggledGuard: { checked: Schema.Boolean },
  ClickedKeep: {},
  ClickedLetGo: {},
  ClickedDelete: {},
  ClickedConfirmDelete: {},
  CompletedAction: {},
  Deleted: { title: Schema.String },
  FailedAction: { reason: Schema.String },
  PassedNotice: {}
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
  args: { slug: Schema.String, title: Schema.String, what: Schema.Literals(["guard", "unguard", "letGo", "remove"]) },
  success: HomeMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, title, what }) => {
      const who = { slug, key: deviceKey }
      return act(
        what === "remove" ? backend.mutate(api.apps.remove, who).pipe(Effect.tap(() => Effect.sync(() => forgetApp(slug))))
          : what === "letGo" ? backend.mutate(api.apps.letGo, who)
          : backend.mutate(api.apps.guard, { ...who, guarded: what === "guard" }),
        what === "remove" ? HomeMessage.Deleted({ title }) : HomeMessage.CompletedAction()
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

interface Settings {
  readonly how: typeof How.Type
  readonly held: boolean
  readonly copied: boolean
  readonly deleting: boolean
}

/** What a card opens when it is held: everything its maker can do to it without going in. */
const cardSettings = (h: Html.H<typeof HomeMessage.Type>, app: Mine | undefined, model: Settings, place: { readonly first: boolean; readonly last: boolean }) => {
  const line = (icon: IconName, label: string, message: typeof HomeMessage.Type, options: { readonly red?: boolean; readonly disabled?: boolean; readonly byKey?: boolean } = {}) =>
    h.button.key(icon).attrs({ type: "button", disabled: options.disabled === true ? "" : undefined }).on("click", message)
      .class("press flex h-11 w-full items-center gap-3 rounded-box px-3 text-left text-sm font-medium hover:bg-accent disabled:opacity-50", options.red === true ? "text-destructive-text" : "", options.byKey === true ? "by-key" : "")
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
              app.status === "ready" && (app.kept
                ? line("calendar", COPY.site.letGo, HomeMessage.ClickedLetGo())
                : line("pin", COPY.site.keep, HomeMessage.ClickedKeep())),
              app.status !== "failed" && h.div.class("flex h-11 items-center gap-3 px-3 font-medium").children(
                Icon(h, { name: "lock" }),
                h.div.class("min-w-0 flex-1").children(Toggle(h, { label: COPY.site.guard, checked: app.guarded, onToggle: ({ checked }) => HomeMessage.ToggledGuard({ checked }) }))
              ),
              !place.first && line("back", COPY.site.moveEarlier(nameOf(app)), HomeMessage.ClickedMove({ by: -1 }), { byKey: true }),
              !place.last && line("forward", COPY.site.moveLater(nameOf(app)), HomeMessage.ClickedMove({ by: 1 }), { byKey: true }),
              model.deleting
                ? line("trash", COPY.site.deleteSure, HomeMessage.ClickedConfirmDelete(), { red: true })
                : line("trash", COPY.site.delete, HomeMessage.ClickedDelete(), { red: true })
            )
          )
        )
      )
  })
}

export const HomePage = Html.component({
  name: "HomePage",
  model: Schema.Struct({
    request: Schema.String,
    sending: Schema.Boolean,
    error: Schema.String,
    plan: Schema.Boolean,
    whatsapp: Schema.Boolean,
    /** The QR code to the chat. Made when its sheet opens, and there until the next time, so the sheet never empties on its way out. */
    code: Schema.NullOr(Schema.Struct({ size: Schema.Number, path: Schema.String })),
    /** The app the plan is opened to keep, or null for the account. */
    keeping: Schema.NullOr(Schema.String),
    /** The apps this device last saw, for the time before the server answers. */
    before: Schema.NullOr(Schema.Array(Mine)),
    /** Whose settings are open. The card stays when they close, because they still show it on their way out. */
    card: Schema.String,
    held: Schema.Boolean,
    how: How,
    copied: Schema.Boolean,
    deleting: Schema.Boolean,
    /** The order they were just dragged into, until the server has it too. */
    order: Schema.Array(Schema.String),
    /** Counts those, so only the answer to the last one ends it. */
    moves: Schema.Number,
    changing: Schema.Boolean,
    change: Schema.String,
    notice: Schema.String,
    noticed: Schema.Boolean,
    /** What a screen reader says after a card moved or went. */
    said: Schema.String
  }),
  message: HomeMessage,
  queries: { mine: { query: MyApps, args: () => ({}) }, account: { query: MyAccount, args: () => ({}) } },
  // Never from the browser's history: it would show a list from before, with apps that are gone.
  restore: false
}).make({
  init: ($) => {
    const start = $.set({
      request: "", sending: false, error: "", plan: false, whatsapp: false, code: null, before: lastSeen(), keeping: null, card: "", held: false, how: "touch", copied: false, deleting: false, order: [], moves: 0,
      changing: false, change: "", notice: "", noticed: false, said: ""
    })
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
    ClickedWhatsApp: ($) => $.evolve({ whatsapp: true, code: () => whatsappCode($.model.request) }),
    ClosedWhatsApp: ($) => $.evolve({ whatsapp: false }),
    ClickedPlan: ($) => $.evolve({ plan: true, keeping: null }),
    RequestedClosePlan: ($) =>
      $.model.keeping === null ? $.evolve({ plan: false }) : $.evolve({ plan: false }).run(FocusCard.make({ slug: $.model.keeping }).pipe(Command.asNoop)),
    HeldCard: ($, { slug, how }) => $.evolve({ card: slug, held: true, how, copied: false, deleting: false }),
    ClosedCard: ($) => $.model.held ? $.evolve({ held: false }).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)) : $.model,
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
    UpdatedChange: ($, { value }) => $.evolve({ change: value }),
    SubmittedChange: ($) =>
      $.model.change.trim() === "" ? $.model : $.evolve({ changing: false }).run(AskChange.make({ slug: $.model.card, text: $.model.change })).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    ToggledGuard: ($, { checked }) => $.evolve({ copied: false }).run(Manage.make({ slug: $.model.card, title: "", what: checked ? "guard" : "unguard" })),
    ClickedKeep: ($) => $.evolve({ held: false, plan: true, keeping: $.model.card }),
    ClickedLetGo: ($) => $.evolve({ held: false }).run(Manage.make({ slug: $.model.card, title: "", what: "letGo" })).run(FocusCard.make({ slug: $.model.card }).pipe(Command.asNoop)),
    ClickedDelete: ($) => $.evolve({ deleting: true, copied: false }),
    ClickedConfirmDelete: ($) => {
      const mine = inOrder(mineOf($.queries.mine, $.model.before) ?? [], $.model.order)
      const at = mine.findIndex((app) => app.slug === $.model.card)
      return $.evolve({ held: false })
        .run(Manage.make({ slug: $.model.card, title: nameOf(mine[at]), what: "remove" }))
        .run(FocusCard.make({ slug: (mine[at + 1] ?? mine[at - 1])?.slug ?? null }).pipe(Command.asNoop))
    },
    CompletedAction: ($) => $.model,
    Deleted: ($, { title }) => $.evolve({ said: COPY.site.deleted(title) }),
    FailedAction: ($, { reason }) => $.evolve({ order: [], notice: reason, noticed: true }),
    PassedNotice: ($) => $.evolve({ noticed: false })
  },
  subscriptions: ({ model }) => [
    model.noticed && Subscription.make("notice", model.notice, () => Stream.fromEffect(Effect.as(Effect.sleep("5 seconds"), HomeMessage.PassedNotice()))),
    model.copied && Subscription.make("copied", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("1200 millis"), HomeMessage.ClosedCard())))
  ],
  view: (h, model) => {
    const listed = mineOf(h.queries.mine, model.before)
    const mine = listed === null ? null : inOrder(listed, model.order)
    const held = mine?.find((app) => app.slug === model.card)
    const signedIn = AsyncResult.isSuccess(h.queries.account) && h.queries.account.value !== null
    const { code } = model
    const ownWords = model.request.trim() !== "" && !COPY.site.ideas.some(({ request }) => request === model.request)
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
            h.div.class("flex items-center justify-between p-2.5").children(
              // On a phone the chat is right there. A computer shows a code for the phone.
              h.a.key("chat").attrs({ href: whatsappLink(model.request), target: "_blank", rel: "noreferrer", "aria-label": COPY.site.whatsapp, title: COPY.site.whatsapp })
                .class(buttonClass({ variant: "ghost", size: "icon" }), "by-touch").children(WhatsApp(h)),
              h.button.key("code").attrs({ type: "button", "aria-haspopup": "dialog", "aria-label": COPY.site.whatsapp, title: COPY.site.whatsapp }).on("click", HomeMessage.ClickedWhatsApp())
                .class(buttonClass({ variant: "ghost", size: "icon" }), "by-mouse").children(WhatsApp(h)),
              Button(h, { type: "submit", disabled: model.sending || model.request.trim() === "" }).children(COPY.site.make)
            )
          ),
          model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
          // Someone's own words are never replaced by a tap here.
          h.ul.attr("aria-label", COPY.site.ideasLabel).class("prompts").children(
            COPY.site.ideas.map(({ label, request }) =>
              h.li.key(label).children(
                h.button.attrs({ type: "button", disabled: ownWords ? "" : undefined, "aria-pressed": model.request === request ? "true" : "false" })
                  .on("click", HomeMessage.PickedIdea({ value: request })).class("prompt press").children(
                    h.span.class("truncate font-medium").children(label),
                    h.span.class("line-clamp-2 text-muted-foreground").children(request.startsWith(`${label}. `) ? request.slice(label.length + 2) : request)
                  )
              )
            )
          )
        ),
        // Nothing until the list is here, so an empty page never flashes past someone who has apps.
        mine !== null && mine.length > 0 && Section(h, {
          title: COPY.site.yours,
          children: [
            h.ul.class("cards grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3").attr("data-open", model.held && held !== undefined ? "" : undefined).onMount(
              HoldCards({ open: model.held && held !== undefined ? model.card : null }).pipe(Mount.map((did) =>
                did.kind === "open" ? HomeMessage.HeldCard({ slug: did.slug, how: did.how }) : did.kind === "close" ? HomeMessage.ClosedCard() : HomeMessage.Arranged({ slugs: did.slugs, slug: did.slug })))
            ).children(
              mine.map((app) =>
                h.li.key(app.slug).attrs({ id: `card-${app.slug}`, "data-slug": app.slug }).children(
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
      Partners(h),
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
              TextArea(h, {
                label: COPY.site.whatChange, hideLabel: true, value: model.change, placeholder: COPY.site.changePlaceholder,
                onInput: ({ value }) => HomeMessage.UpdatedChange({ value })
              }),
              Button(h, { type: "submit", disabled: model.change.trim() === "" }).children(COPY.site.changeIt)
            ]
          })
        ]
      }),
      h.p.attrs({ role: "alert", "data-shown": model.noticed ? "" : undefined })
        .class("notice fixed inset-x-4 top-16 z-10 mx-auto w-fit max-w-sm rounded-box border bg-popover px-4 py-3 text-center text-sm text-popover-foreground shadow-lg")
        .children(model.notice),
      Sheet(h, {
        key: "whatsapp",
        open: model.whatsapp,
        title: COPY.site.whatsapp,
        onClose: HomeMessage.ClosedWhatsApp(),
        children: [
          h.div.class("flex flex-col items-center gap-4").children(
            code !== null && h.svg.attrs({ viewBox: `0 0 ${code.size} ${code.size}`, "aria-hidden": "true", "shape-rendering": "crispEdges" })
              .class("chat-code size-64 rounded-box").children(h.path.attrs({ d: `M0 0h${code.size}v${code.size}H0z`, fill: "#fff" }), h.path.attrs({ d: code.path, fill: "#000" })),
            h.p.class("text-sm text-muted-foreground").children(COPY.site.whatsappScan),
            h.a.attrs({ href: whatsappLink(model.request), target: "_blank", rel: "noreferrer" }).class(buttonClass({ variant: "secondary" })).children(COPY.site.whatsappOpen)
          )
        ]
      }),
      PlanSheet(h, { key: "plan", props: { open: model.plan, slug: model.keeping }, onEmit: { RequestedClose: () => HomeMessage.RequestedClosePlan() } })
    )
  }
}).pipe(Component.provide([MyApps.layer, MyAccount.layer, MakeApp.layer, ConfirmPayment.layer, Arrange.layer, Manage.layer, AskChange.layer]))
