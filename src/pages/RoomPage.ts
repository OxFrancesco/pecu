import { Command, Component, Head, Mount, Query, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Fiber, Schedule, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { Button, Form, IconButton, Sheet, TextField, Toggle } from "../../runtime/kit.ts"
import { Ask } from "../../shared/ask.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { takeJoin, takePayment } from "../arrival.ts"
import { deviceKey, forgetApp, rememberedName, rememberName } from "../device.ts"
import { FoldingStrip, LiveMark, Logo, Nothing, Pass, timeLeft, Walker } from "../parts.ts"
import { answerAsk } from "../asks.ts"
import { AccountSheet } from "../parts/account.ts"
import { AskSheet } from "../parts/AskSheet.ts"
import { LiveSheet, SheetLine } from "../parts/sheets.ts"
import { HoldDelete } from "../parts/HoldDelete.ts"
import { isOut, MyCredits, OutLine } from "../parts/credits.ts"
import { isPaused, Paused, PausedLine } from "../parts/paused.ts"
import { MyTemplate, TemplateLine, TemplateSheet } from "../parts/TemplateSheet.ts"
import { PlanSheet } from "../parts/PlanSheet.ts"
import { SayBox } from "../parts/PromptBox.ts"
import { SignIn } from "../parts/SignIn.ts"
import { savePicture } from "../picture.ts"
import { AppRoute } from "../routes.ts"
import { linkTo, sendLink } from "../share.ts"
import { TossCard } from "../gestures.ts"
import { loadAssets, RunApp } from "../RunApp.ts"

const Person = Schema.Struct({ id: Schema.String, name: Schema.String })
const Room = Schema.Struct({
  title: Schema.String,
  status: Schema.Literals(["building", "ready", "failed"]),
  step: Schema.NullOr(Schema.Literals(["writing", "testing", "fixing"])),
  version: Schema.Number,
  js: Schema.String,
  css: Schema.String,
  expiresAt: Schema.NullOr(Schema.Number),
  art: Schema.NullOr(Schema.String),
  guarded: Schema.Boolean,
  signedIn: Schema.Boolean,
  signedOut: Schema.Boolean,
  people: Schema.Struct({ names: Schema.Array(Schema.String), count: Schema.Number }),
  owner: Schema.Boolean,
  request: Schema.NullOr(Schema.String),
  me: Schema.NullOr(Person),
  pass: Schema.NullOr(Schema.String),
  changes: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String, status: Schema.String }))
})
type Room = typeof Room.Type
type Code = Pick<Room, "js" | "css">

class OpenRoom extends Query.StreamService<OpenRoom>()("room/OpenRoom", {
  args: { slug: Schema.String },
  success: Schema.NullOr(Room)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => Stream.unwrap(Effect.gen(function*() {
      const scope = yield* Effect.scope
      let code: Code & { readonly version: number } = { version: 0, js: "", css: "" }
      let coming: { readonly version: number; readonly fiber: Fiber.Fiber<Code | null> } | null = null
      let crowd = 0
      const stopComing = Effect.suspend(() => {
        const old = coming
        coming = null
        return old === null ? Effect.void : Fiber.interrupt(old.fiber)
      })
      // The code is most of what an app is, so it comes once for each version and not with every change around it. While it is on
      // its way the room goes on changing: the newest state waits for the same code, and only a newer version asks again.
      return backend.watch(api.room.open, { slug, key: deviceKey, apart: true }).pipe(
        Stream.switchMap((room) =>
          Stream.fromEffect(Effect.gen(function*() {
            if (room === null) {
              forgetApp(slug)
              yield* stopComing
              return null
            }
            // Once someone is in, the server no longer counts the others for them.
            crowd = room.me === null ? room.people.count : Math.max(crowd, room.people.count)
            if (room.current !== null && room.version !== code.version) {
              if (coming?.version !== room.version) {
                yield* stopComing
                const fiber = yield* backend.once(api.room.code, { version: room.current }).pipe(
                  Effect.retry(Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("5 seconds")])),
                  Effect.orDie,
                  Effect.forkIn(scope)
                )
                coming = { version: room.version, fiber }
              }
              const found = yield* Fiber.join(coming.fiber)
              // Deleted a moment ago.
              if (found === null) return null
              code = { version: room.version, ...found }
            }
            return { ...room, pass: room.pass ?? null, people: { ...room.people, count: crowd }, js: code.js, css: code.css }
          }))
        )
      ) as Stream.Stream<Room | null>
    }))
  }))
}

class Progress extends Query.StreamService<Progress>()("room/Progress", { args: { slug: Schema.String }, success: Schema.Number }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => backend.watch(api.room.progress, { slug }) as Stream.Stream<number>
  }))
}

const RoomMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  SubmittedName: {},
  StartedSignIn: {},
  SignedInToJoin: {},
  StoppedSignIn: {},
  SignedInInside: {},
  ClickedShare: {},
  ClickedOpenShare: {},
  ToggledCode: {},
  ClickedSaveCard: {},
  ClickedEdit: {},
  ClosedSheet: {},
  CompletedShare: { copied: Schema.Boolean },
  UpdatedChange: { value: Schema.String },
  SubmittedChange: {},
  SucceededAskChange: {},
  PassedSheetExit: {},
  ToggledGuard: { checked: Schema.Boolean },
  ClickedKeep: {},
  ClickedSignIn: {},
  ClickedLetGo: {},
  RequestedClosePlan: {},
  HeldDelete: {},
  PassedBinning: {},
  BinnedApp: {},
  CompletedAction: {},
  FailedAction: { reason: Schema.String },
  RefusedWrite: { reason: Schema.String },
  ShownApp: {},
  CrashedApp: {},
  PassedNotice: {},
  /** The app wants something its person has to agree to. */
  Asked: { id: Schema.Number, ask: Ask },
  ClosedAsk: {},
  DidAsk: { said: Schema.String },
  JoinedInside: {},
  FailedInside: { reason: Schema.String },
  PassedJoin: {},
  ClickedSheet: {},
  ClickedStopSheet: {},
  ClickedTemplate: {},
  Ticked: { now: Schema.Number }
})

const act = <E extends { readonly reason: string }>(effect: Effect.Effect<unknown, E>, done: typeof RoomMessage.Type) =>
  effect.pipe(Effect.match({ onSuccess: () => done, onFailure: ({ reason }) => RoomMessage.FailedAction({ reason }) }))

class Join extends Command.Service<Join>()("room/Join", { args: { slug: Schema.String, name: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, name }) => {
      rememberName(name)
      return act(backend.mutate(api.room.join, { slug, name, key: deviceKey }), RoomMessage.CompletedAction())
    }
  }))
}

/** The same for someone who was in already with only a name, and has just signed in. */
class JoinAgain extends Command.Service<JoinAgain>()("room/JoinAgain", { args: { slug: Schema.String, name: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, name }) => backend.mutate(api.room.join, { slug, name, key: deviceKey }).pipe(Effect.match({ onSuccess: () => RoomMessage.JoinedInside(), onFailure: ({ reason }) => RoomMessage.FailedInside({ reason }) }))
  }))
}
const WaitForRoom = Command.make("WaitForRoom", {}, () => Effect.as(Effect.sleep("2 seconds"), RoomMessage.PassedJoin()))

class AskChange extends Command.Service<AskChange>()("room/AskChange", { args: { slug: Schema.String, text: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, text }) => act(backend.mutate(api.apps.askChange, { slug, text, key: deviceKey }), RoomMessage.SucceededAskChange())
  }))
}

/** What only the maker can do to the app itself. */
class Manage extends Command.Service<Manage>()("room/Manage", {
  args: { slug: Schema.String, what: Schema.Literals(["guard", "unguard", "letGo", "remove", "stopSheet"]) },
  success: RoomMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, what }) => {
      const who = { slug, key: deviceKey }
      return act(
        what === "remove" ? backend.mutate(api.apps.remove, who).pipe(Effect.tap(() => Effect.sync(() => forgetApp(who.slug))))
          : what === "letGo" ? backend.mutate(api.apps.letGo, who)
          : what === "stopSheet" ? backend.mutate(api.sheets.stop, who)
          : backend.mutate(api.apps.guard, { ...who, guarded: what === "guard" }),
        RoomMessage.CompletedAction()
      )
    }
  }))
}

/** Back from Stripe's page: its answer is in the address, once. */
class ConfirmPayment extends Command.Service<ConfirmPayment>()("room/ConfirmPayment", { args: { session: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ session }) => act(backend.act(api.billing.confirm, { session }), RoomMessage.CompletedAction())
  }))
}

/** Tells the app that nothing came of what it asked. */
const Decline = Command.make("Decline", { args: { id: Schema.Number } }, ({ id }) => Effect.sync(() => answerAsk(id, { ok: false, why: "" })))

const SendLink = Command.make("SendLink", { args: { slug: Schema.String, title: Schema.String } }, ({ slug, title }) =>
  Effect.promise(() => sendLink(slug, title)).pipe(Effect.map((copied) => RoomMessage.CompletedShare({ copied }))))

const SaveCard = Command.make("SaveCard", { args: { title: Schema.String, art: Schema.NullOr(Schema.String), slug: Schema.String } }, ({ art, slug, title }) =>
  Effect.promise(() => savePicture({ title, art, link: linkTo(slug) }).catch(() => undefined)).pipe(Effect.as(RoomMessage.CompletedAction())))

const changesOf = (result: AsyncResult.AsyncResult<Room | null, unknown>) => AsyncResult.isSuccess(result) ? result.value?.changes.length ?? 0 : 0
const roomOf = (result: AsyncResult.AsyncResult<Room | null, unknown>) => AsyncResult.isSuccess(result) ? result.value : null

const WaitForSheetExit = Command.make("WaitForSheetExit", {}, () => Effect.as(Effect.sleep("250 millis"), RoomMessage.PassedSheetExit()))

const Preload = Command.make("Preload", {}, () => Effect.sync(() => void loadAssets().catch(() => undefined)))

const RoomDef = Html.component({
  name: "RoomPage",
  props: Schema.Struct({ slug: Schema.String }),
  model: Schema.Struct({
    name: Schema.String,
    change: Schema.String,
    /** How many changes the sheet listed when it was last sent off. */
    listed: Schema.Number,
    sheet: Schema.NullOr(Schema.Literals(["share", "edit", "plan", "account", "template"])),
    /** The card shows its QR code. */
    code: Schema.Boolean,
    busy: Schema.Boolean,
    /** A sign-in is under way, so its part stays until it says how it went. */
    signing: Schema.Boolean,
    copied: Schema.Boolean,
    /** The delete button was held to the end, and its bin is shutting. */
    binning: Schema.Boolean,
    /** The app has drawn itself, so the card has opened. */
    shown: Schema.Boolean,
    crashed: Schema.Boolean,
    notice: Schema.String,
    /** Off a moment before the words go, so the message can leave. */
    noticed: Schema.Boolean,
    /** What was asked last. It stays here while its panel leaves. */
    asked: Schema.NullOr(Schema.Struct({ id: Schema.Number, ask: Ask })),
    asking: Schema.Boolean,
    /** Who they were here when a panel opened. Signing in on it, here or from an email, makes them a stranger for a moment, and the app stays open for them meanwhile. */
    held: Schema.NullOr(Person),
    now: Schema.Number
  }),
  message: RoomMessage,
  queries: {
    paused: { query: Paused, args: () => ({}) },
    room: { query: OpenRoom, args: ({ props }) => ({ slug: props.slug }) },
    // Only for its maker, who is the one to change it.
    credits: { query: MyCredits, args: ({ queries }) => ({ wanted: roomOf(queries.room)?.owner === true }) },
    sheet: { query: LiveSheet, args: ({ props, queries }) => ({ slug: props.slug, wanted: roomOf(queries.room)?.owner === true && roomOf(queries.room)?.me !== null }) },
    template: { query: MyTemplate, args: ({ props, queries }) => ({ slug: roomOf(queries.room)?.owner === true ? props.slug : "" }) },
    progress: { query: Progress, args: ({ props }) => ({ slug: props.slug }) }
  },
  // Never from the browser's history: that would open an app that is gone, with everything in it.
  restore: false
})

const topBar = RoomDef.fragment((h, room: Room, now: number) =>
  h.header.key("bar").attr("data-changing", room.step === null ? undefined : "").class("bar mx-auto flex h-14 w-full max-w-xl shrink-0 items-center gap-2 pr-2 pl-4").children(
    h.a.attrs({ href: AppRoute.Dashboard.href(), "aria-label": "Pecu" }).class("press rounded-box").children(LiveMark(h, { changing: room.step !== null })),
    h.div.class("bar-title flex min-w-0 flex-1 items-baseline gap-2 pl-1").children(
      h.h1.class("truncate text-base font-semibold").children(room.title),
      h.span.key(room.step === null ? "left" : "working").class("swap shrink-0 text-xs text-muted-foreground").children(room.step === null ? timeLeft(room.expiresAt, now) : COPY.site.changeStatus.working)
    ),
    room.signedOut && IconButton(h, { icon: "user", label: COPY.signIn.title, onPress: RoomMessage.ClickedSignIn() }),
    IconButton(h, { icon: "share", label: COPY.site.share, onPress: RoomMessage.ClickedOpenShare() }),
    room.owner && room.status === "ready" && IconButton(h, { icon: "wand", label: COPY.site.edit, onPress: RoomMessage.ClickedEdit() })
  )
)

/** The bar over the card. Once it's ready, sharing moves up here and joining takes its place under the card. */
const lobbyBar = RoomDef.fragment((h, room: Room, code: boolean, copied: boolean) =>
  // Over the lobby. Clear while the mascot walks behind it, solid once there is something to scroll.
  h.header.key("before").class("relative z-10 mx-auto flex h-14 w-full max-w-xl shrink-0 items-center gap-1 pr-2 pl-4", room.version === 0 && room.status === "building" ? "" : "bg-background").children(
    h.a.attrs({ href: AppRoute.Dashboard.href(), "aria-label": "Pecu" }).class("press mr-auto rounded-box").children(Logo(h)),
    room.signedOut && !(room.guarded && room.version > 0) && IconButton(h, { icon: "user", label: COPY.signIn.title, onPress: RoomMessage.ClickedSignIn() }),
    room.version > 0 && room.me === null && h.div.class("rise flex items-center gap-1").children(
      IconButton(h, { icon: "save", label: COPY.site.saveCard, onPress: RoomMessage.ClickedSaveCard() }),
      IconButton(h, { icon: code ? "close" : "code", label: code ? COPY.site.showCard : COPY.site.showCode, onPress: RoomMessage.ToggledCode() }),
      Button(h, { variant: "secondary", size: "sm", onPress: RoomMessage.ClickedShare(), className: "ml-1" })
        .children(Icon(h, { name: copied ? "check" : "share", className: "size-4" }), copied ? COPY.site.copied : COPY.site.share)
    )
  )
)

const shareButtons = RoomDef.fragment((h, room: Room, code: boolean, copied: boolean, main: boolean) =>
  h.div.class("flex gap-2").children(
    Button(h, { variant: main ? "default" : "secondary", onPress: RoomMessage.ClickedShare(), className: "flex-1" })
      .children(Icon(h, { name: copied ? "check" : "share", className: "size-4.5" }), copied ? COPY.site.copied : COPY.site.share),
    Button(h, { variant: "secondary", onPress: RoomMessage.ToggledCode(), className: "w-9 px-0 pointer-coarse:w-11" })
      .attrs({ "aria-label": code ? COPY.site.showCard : COPY.site.showCode, title: code ? COPY.site.showCard : COPY.site.showCode, "aria-pressed": code ? "true" : "false" })
      .children(Icon(h, { name: code ? "close" : "code" })),
    room.art !== null && room.title !== "" && Button(h, { variant: "secondary", onPress: RoomMessage.ClickedSaveCard(), className: "w-9 px-0 pointer-coarse:w-11" })
      .attrs({ "aria-label": COPY.site.saveCard, title: COPY.site.saveCard }).children(Icon(h, { name: "save" }))
  )
)

interface Lobby {
  readonly name: string
  readonly change: string
  readonly code: boolean
  readonly copied: boolean
  readonly busy: boolean
  readonly signing: boolean
  readonly now: number
}

const phaseOf = (room: Room) => room.version > 0 ? "ready" as const : room.status === "failed" ? "failed" as const : room.step ?? "writing" as const

/** The app before it opens: one card, from the moment it is asked for until someone joins. */
const lobby = RoomDef.fragment((h, room: Room, written: number, model: Lobby) => {
  const phase = phaseOf(room)
  const joining = phase === "ready" && room.me === null
  const signIn = room.guarded && (!room.signedIn || model.signing)
  // Coming in from the shine, the form waits for the light to pass.
  const under = "under flex w-full max-w-sm flex-col gap-4 px-6"
  return h.main.key("lobby").attr("id", "lobby").class("lobby absolute inset-x-0 -top-14 bottom-0 flex flex-col items-center gap-6 overflow-x-hidden overflow-y-auto bg-background pt-18 pb-10").children(
    h.div.class("toss relative z-0").onMount(TossCard({}).pipe(Mount.map(() => RoomMessage.ToggledCode()))).children(
      Walker(h, { out: phase === "writing" || phase === "testing" || phase === "fixing" }),
      Pass(h, {
        art: room.art,
        phase,
        written,
        code: model.code ? linkTo(h.props.slug) : null,
        title: room.title,
        detail: phase !== "ready" ? "" : COPY.site.people(room.people.names, room.people.count) || timeLeft(room.expiresAt, model.now)
      })
    ),
    (phase === "writing" || phase === "testing" || phase === "fixing") && h.div.key("waiting").class(under).children(
      h.div.class("flex flex-col gap-1 text-center").children(
        h.p.attr("role", "status").class("grid text-base font-medium").children(
          h.span.key(phase).class("swap").children(COPY.site.steps[phase])
        ),
        h.p.class("text-sm text-balance text-muted-foreground").children(room.owner ? COPY.site.waiting : COPY.site.waitingGuest)
      ),
      shareButtons(h, room, model.code, model.copied, false)
    ),
    phase === "failed" && h.div.key("failed").class(under).children(
      h.p.class("text-base font-medium text-center text-balance").children(room.owner ? COPY.site.failed : COPY.site.failedGuest),
      room.owner && Form(h, {
        onSubmit: RoomMessage.SubmittedChange(),
        children: [
          SayBox(h, { label: COPY.site.sayItAgain, value: model.change, onInput: ({ value }) => RoomMessage.UpdatedChange({ value }) }),
          isPaused(h.queries.paused) ? PausedLine(h, { text: COPY.site.paused }) : OutLine(h, { result: h.queries.credits }),
          Button(h, { type: "submit", disabled: isPaused(h.queries.paused) || isOut(h.queries.credits) || model.busy || model.change.trim() === "" }).children(COPY.site.tryAgain)
        ]
      })
    ),
    joining && h.div.key("joining").attr("data-late", "").class(under).children(
      h.p.attr("role", "status").class("text-center text-lg font-semibold tracking-tight").children(room.owner ? COPY.site.ready : COPY.site.readyGuest),
      Form(h, {
        onSubmit: RoomMessage.SubmittedName(),
        children: [
          TextField(h, { label: COPY.site.yourName, value: model.name, onInput: ({ value }) => RoomMessage.UpdatedName({ value }) }),
          !signIn && Button(h, { type: "submit", disabled: model.busy || model.name.trim() === "" }).children(COPY.site.join)
        ]
      }),
      signIn && SignIn(h, {
        key: "sign-in",
        props: { name: model.name, needsName: true, label: COPY.signIn.join, place: `/a/${h.props.slug}` },
        onEmit: { Started: () => RoomMessage.StartedSignIn(), SignedIn: () => RoomMessage.SignedInToJoin(), Stopped: () => RoomMessage.StoppedSignIn() }
      })
    )
  )
})

const shareSheet = RoomDef.fragment((h, open: boolean, room: Room, model: Lobby) =>
  Sheet(h, {
    key: "share",
    open,
    title: COPY.site.share,
    onClose: RoomMessage.ClosedSheet(),
    children: [
      h.div.class("toss mx-auto w-fit pt-1 pb-2").attr("data-swipe-ignore", "").onMount(TossCard({}).pipe(Mount.map(() => RoomMessage.ToggledCode()))).children(
        Pass(h, {
          art: room.art, phase: "ready", written: 1, code: model.code ? linkTo(h.props.slug) : null, title: room.title, detail: timeLeft(room.expiresAt, model.now)
        })
      ),
      shareButtons(h, room, model.code, model.copied, true)
    ]
  })
)

interface Editing {
  readonly change: string
  readonly listed: number
  readonly busy: boolean
  readonly now: number
}

const editSheet = RoomDef.fragment((h, open: boolean, room: Room, model: Editing) =>
  Sheet(h, {
    key: "edit",
    open,
    title: COPY.site.whatChange,
    onClose: RoomMessage.ClosedSheet(),
    children: [
      (open ? room.changes.length : model.listed) > 0 && h.ul.class("flex max-h-40 flex-col gap-2 overflow-y-auto").children(
        room.changes.slice(0, open ? undefined : model.listed).map((change) =>
          h.li.key(change.id).class("flex items-start gap-3 text-sm").children(
            h.span.class("min-w-0 flex-1").children(change.text),
            h.span.class("shrink-0 text-xs", change.status === "failed" ? "text-destructive-text" : "text-muted-foreground")
              .children(COPY.site.changeStatus[change.status as "working" | "done" | "failed"])
          )
        )
      ),
      Form(h, {
        onSubmit: RoomMessage.SubmittedChange(),
        children: [
          SayBox(h, {
            label: COPY.site.whatChange,
            value: model.change,
            placeholder: COPY.site.changePlaceholder,
            onInput: ({ value }) => RoomMessage.UpdatedChange({ value })
          }),
          isPaused(h.queries.paused) ? PausedLine(h, { text: COPY.site.pausedChange }) : OutLine(h, { result: h.queries.credits }),
          Button(h, { type: "submit", disabled: isPaused(h.queries.paused) || isOut(h.queries.credits) || model.busy || room.step !== null || model.change.trim() === "" }).children(COPY.site.changeIt)
        ]
      }),
      h.div.class("flex flex-col divide-y border-t").children(
        h.div.class("py-3").children(
          Toggle(h, { label: COPY.site.guard, checked: room.guarded, onToggle: ({ checked }) => RoomMessage.ToggledGuard({ checked }) }),
          h.p.class("-mt-1 text-xs text-muted-foreground").children(COPY.site.guardHint)
        ),
        SheetLine(h, { sheet: h.queries.sheet, busy: model.busy, onStart: RoomMessage.ClickedSheet(), onStop: RoomMessage.ClickedStopSheet() }),
        room.status === "ready" && TemplateLine(h, { template: h.queries.template, onStart: RoomMessage.ClickedTemplate() }),
        h.div.class("flex min-h-14 items-center justify-between gap-3").children(
          h.span.class("text-sm").children(timeLeft(room.expiresAt, model.now) || COPY.site.keptForGood),
          room.expiresAt === null
            ? Button(h, { variant: "ghost", size: "sm", disabled: model.busy, onPress: RoomMessage.ClickedLetGo() }).children(COPY.site.letGo)
            : Button(h, { variant: "secondary", size: "sm", onPress: RoomMessage.ClickedKeep() }).children(COPY.site.keep)
        ),
        h.div.class("flex justify-end pt-3").children(
          HoldDelete(h, { card: null, open, className: "-mr-3 h-8 gap-2 text-sm font-medium pointer-coarse:h-11", onHeld: RoomMessage.HeldDelete(), onBinned: RoomMessage.BinnedApp() })
        )
      )
    ]
  })
)

export const RoomPage = RoomDef.make({
  init: ($) => {
    const start = $.set({
      name: rememberedName(),
      change: "",
      listed: 0,
      sheet: null,
      code: false,
      busy: false,
      signing: false,
      copied: false,
      binning: false,
      shown: false,
      crashed: false,
      notice: "",
      noticed: false,
      asked: null,
      asking: false,
      held: null,
      now: Date.now()
    }).run(Preload.make().pipe(Command.asNoop))
    const paid = takePayment()
    const named = paid === null ? start : start.run(ConfirmPayment.make({ session: paid }))
    // Someone who came through the link in their email said who they are before they left.
    return takeJoin($.props.slug) && rememberedName() !== "" ? named.run(Join.make({ slug: $.props.slug, name: rememberedName() })) : named
  },
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedName: ($) => {
      const room = roomOf($.queries.room)
      // Enter in the name field does nothing where a passkey comes first: its own button asks for that.
      if ($.model.name.trim() === "" || $.model.busy || room === null || (room.guarded && !room.signedIn)) return $.model
      return $.evolve({ busy: true, shown: false }).run(Join.make({ slug: $.props.slug, name: $.model.name.trim() }))
    },
    StartedSignIn: ($) => $.evolve({ signing: true }),
    StoppedSignIn: ($) => $.evolve({ signing: false }),
    // With a passkey from another device they may not have typed a name yet.
    SignedInToJoin: ($) =>
      $.model.name.trim() === ""
        ? $.evolve({ signing: false })
        : $.evolve({ signing: false, busy: true, shown: false }).run(Join.make({ slug: $.props.slug, name: $.model.name.trim() })),
    // They are in the app already, and go on under the same name.
    SignedInInside: ($) => $.evolve({ busy: true }).run(JoinAgain.make({ slug: $.props.slug, name: $.model.held?.name ?? $.model.name.trim() })),
    ClickedShare: ($) => $.evolve({ copied: false }).run(SendLink.make({ slug: $.props.slug, title: roomOf($.queries.room)?.title ?? "" })),
    ClickedOpenShare: ($) => $.evolve({ sheet: "share", copied: false, code: false }),
    ToggledCode: ($) => $.evolve({ code: (code) => !code }),
    ClickedSaveCard: ($) => {
      const room = roomOf($.queries.room)
      return room === null ? $.model : $.evolve({}).run(SaveCard.make({ slug: $.props.slug, title: room.title, art: room.art }))
    },
    ClickedEdit: ($) => $.evolve({ sheet: "edit", binning: false }),
    ClosedSheet: ($) => $.model.binning ? $.model : $.evolve({ sheet: null, listed: changesOf($.queries.room) }),
    CompletedShare: ($, { copied }) => $.evolve({ copied }),
    UpdatedChange: ($, { value }) => $.evolve({ change: value }),
    SubmittedChange: ($) =>
      isPaused($.queries.paused) || isOut($.queries.credits) || $.model.change.trim() === ""
        ? $.model
        : $.evolve({ busy: true, sheet: null, listed: changesOf($.queries.room) }).run(AskChange.make({ slug: $.props.slug, text: $.model.change })),
    SucceededAskChange: ($) => $.evolve({ busy: false, crashed: false }).run(WaitForSheetExit.make()),
    PassedSheetExit: ($) => $.evolve({ change: "" }),
    ToggledGuard: ($, { checked }) => $.evolve({ busy: true }).run(Manage.make({ slug: $.props.slug, what: checked ? "guard" : "unguard" })),
    ClickedSignIn: ($) => $.evolve({ sheet: "account" }),
    ClickedKeep: ($) => $.evolve({ sheet: "plan", listed: changesOf($.queries.room) }),
    ClickedLetGo: ($) => $.evolve({ busy: true }).run(Manage.make({ slug: $.props.slug, what: "letGo" })),
    RequestedClosePlan: ($) => $.evolve({ sheet: null }),
    // Nothing closes the sheet while the bin shuts.
    HeldDelete: ($) => $.evolve({ binning: true }),
    PassedBinning: ($) => $.evolve({ binning: false, sheet: null }),
    BinnedApp: ($) => $.evolve({ binning: false, busy: true, sheet: null }).run(Manage.make({ slug: $.props.slug, what: "remove" })),
    CompletedAction: ($) => $.evolve({ busy: false }),
    FailedAction: ($, { reason }) => $.evolve({ busy: false, notice: reason, noticed: true }),
    RefusedWrite: ($, { reason }) => $.evolve({ notice: reason, noticed: true }),
    ShownApp: ($) => $.evolve({ shown: true, code: false }),
    CrashedApp: ($) => $.evolve({ crashed: true, shown: true }),
    PassedNotice: ($) => $.evolve({ noticed: false }),
    // One at a time: whatever an app asks while a panel is open is not for now.
    Asked: ($, { ask, id }) => $.model.asking || $.model.sheet !== null ? $.evolve({}).run(Decline.make({ id }).pipe(Command.asNoop)) : $.evolve({ asked: () => ({ id, ask }), asking: true, held: () => roomOf($.queries.room)?.me ?? null }),
    ClosedAsk: ($) => $.evolve({ asking: false, held: () => null }),
    DidAsk: ($, { said }) => $.evolve({ asking: false, held: () => null, notice: said, noticed: true }),
    // The room says so itself a moment later.
    JoinedInside: ($) => $.evolve({ busy: false }).run(WaitForRoom.make()),
    FailedInside: ($, { reason }) => $.evolve({ busy: false, asking: false, held: () => null, notice: reason, noticed: true }),
    PassedJoin: ($) => $.evolve({ held: () => null }),
    ClickedSheet: ($) => $.evolve({ sheet: null, listed: changesOf($.queries.room), asked: () => ({ id: -Date.now(), ask: { _tag: "sheet" as const } }), asking: true, held: () => roomOf($.queries.room)?.me ?? null }),
    ClickedStopSheet: ($) => $.evolve({ busy: true }).run(Manage.make({ slug: $.props.slug, what: "stopSheet" })),
    ClickedTemplate: ($) => $.evolve({ sheet: "template", listed: changesOf($.queries.room) }),
    Ticked: ($, { now }) => $.evolve({ now })
  },
  subscriptions: ({ model }) => [
    Subscription.make("clock", 0, () => Stream.tick("30 seconds").pipe(Stream.map(() => RoomMessage.Ticked({ now: Date.now() })))),
    model.binning && Subscription.make("binning", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), RoomMessage.PassedBinning()))),
    model.noticed &&
    Subscription.make("notice", model.notice, () => Stream.fromEffect(Effect.as(Effect.sleep("5 seconds"), RoomMessage.PassedNotice()))),
    model.copied && Subscription.make("copied", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), RoomMessage.CompletedShare({ copied: false }))))
  ],
  head: ({ queries }) => {
    const title = roomOf(queries.room)?.title ?? ""
    return [Head.title(title === "" ? "Pecu" : `${title} · Pecu`)]
  },
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.room)) return h.div.class("min-h-dvh")
    const room = h.queries.room.value
    if (room === null) return Nothing(h, { text: COPY.site.gone, action: COPY.site.makeNew, gone: true })
    const written = AsyncResult.isSuccess(h.queries.progress) ? h.queries.progress.value : 0
    const me = room.me ?? model.held
    const joined = room.version > 0 && me !== null
    const open = joined && model.shown
    return h.div.class("flex h-dvh flex-col").children(
      open ? topBar(h, room, model.now) : lobbyBar(h, room, model.code, model.copied),
      // Keyed: an app that moves on the page starts over.
      h.div.key("stage").class("relative min-h-0 flex-1").children(
        open && room.step !== null && FoldingStrip(h, { label: COPY.site.changing }),
        joined && h.div.key("app").class("app-frame absolute inset-0").onMount(
          RunApp({ slug: h.props.slug, version: room.version, js: room.js, css: room.css, pass: room.pass, me: { ...me, host: room.owner } }).pipe(
            Mount.map((result) =>
              result.kind === "reading" ? RoomMessage.RefusedWrite({ reason: COPY.connect.reading(result.site) }) : result.kind === "asked" ? RoomMessage.Asked({ id: result.id, ask: result.ask }) : result.kind === "shown" ? RoomMessage.ShownApp() : result.kind === "crashed" ? RoomMessage.CrashedApp() : RoomMessage.RefusedWrite({ reason: result.reason }))
          )
        ),
        !open && lobby(h, room, written, model)
      ),
      model.crashed && h.div.attr("role", "alert").class("rise mx-auto flex w-full max-w-xl shrink-0 items-center gap-3 border-t bg-background px-4 py-3").children(
        h.p.class("min-w-0 flex-1 text-sm").children(room.owner ? COPY.site.crashedOwner : COPY.site.crashedGuest),
        room.owner && Button(h, { variant: "secondary", size: "sm", onPress: RoomMessage.ClickedEdit() }).children(COPY.site.edit)
      ),
      h.p.attrs({ role: "alert", "data-shown": model.noticed ? "" : undefined })
        .class("notice fixed inset-x-4 top-16 z-10 mx-auto w-fit max-w-sm rounded-box border bg-popover px-4 py-3 text-center text-sm text-popover-foreground shadow-lg")
        .children(model.notice),
      open && shareSheet(h, model.sheet === "share", room, model),
      open && room.owner && editSheet(h, model.sheet === "edit", room, model),
      me !== null && model.asked !== null && AskSheet(h, {
        key: `ask ${model.asked.id}`, props: { open: model.asking, id: model.asked.id, ask: model.asked.ask, slug: h.props.slug, me },
        onEmit: { RequestedClose: () => RoomMessage.ClosedAsk(), Did: ({ said }) => RoomMessage.DidAsk({ said }), SignedIn: () => RoomMessage.SignedInInside() }
      }),
      (room.signedOut || model.sheet === "account") && AccountSheet(h, {
        key: "account", props: { open: model.sheet === "account" }, onEmit: { RequestedClose: () => RoomMessage.RequestedClosePlan() }
      }),
      room.owner && TemplateSheet(h, { key: "template", props: { open: model.sheet === "template", slug: h.props.slug }, onEmit: { RequestedClose: () => RoomMessage.RequestedClosePlan() } }),
      room.owner && PlanSheet(h, { key: "plan", props: { open: model.sheet === "plan", slug: h.props.slug, title: room.title }, onEmit: { RequestedClose: () => RoomMessage.RequestedClosePlan() } })
    )
  }
}).pipe(Component.provide([Paused.layer, MyCredits.layer, LiveSheet.layer, MyTemplate.layer, OpenRoom.layer, Progress.layer, Join.layer, JoinAgain.layer, AskChange.layer, Manage.layer, ConfirmPayment.layer]))
