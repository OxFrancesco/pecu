import { Command, Component, Head, Mount, Query, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Icon } from "../../runtime/icons.ts"
import { Button, Form, IconButton, Sheet, TextArea, TextField } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, rememberedName, rememberName } from "../device.ts"
import { Mark, Nothing, Puff, QrCode, timeLeft } from "../parts.ts"
import { AppRoute } from "../routes.ts"
import { loadAssets, RunApp } from "../RunApp.ts"

const Person = Schema.Struct({ id: Schema.String, name: Schema.String })
const Room = Schema.Struct({
  title: Schema.String,
  status: Schema.Literals(["building", "ready", "failed"]),
  step: Schema.NullOr(Schema.Literals(["writing", "testing", "fixing"])),
  version: Schema.Number,
  js: Schema.String,
  css: Schema.String,
  expiresAt: Schema.Number,
  owner: Schema.Boolean,
  request: Schema.NullOr(Schema.String),
  me: Schema.NullOr(Person),
  changes: Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.String, status: Schema.String }))
})
type Room = typeof Room.Type

class OpenRoom extends Query.StreamService<OpenRoom>()("room/OpenRoom", {
  args: { slug: Schema.String },
  success: Schema.NullOr(Room)
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => backend.watch(api.room.open, { slug, key: deviceKey }) as Stream.Stream<Room | null>
  }))
}

const RoomMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  SubmittedName: {},
  ClickedShare: {},
  ClickedEdit: {},
  ClosedSheet: {},
  ClickedCopyLink: {},
  CompletedCopyLink: { copied: Schema.Boolean },
  UpdatedChange: { value: Schema.String },
  SubmittedChange: {},
  SucceededAskChange: {},
  PassedSheetExit: {},
  ClickedKeep: { days: Schema.Literals([1, 7]) },
  ClickedDelete: {},
  ClickedConfirmDelete: {},
  CompletedAction: {},
  FailedAction: { reason: Schema.String },
  RefusedWrite: { reason: Schema.String },
  CrashedApp: {},
  PassedNotice: {},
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

class AskChange extends Command.Service<AskChange>()("room/AskChange", { args: { slug: Schema.String, text: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, text }) => act(backend.mutate(api.apps.askChange, { slug, text, key: deviceKey }), RoomMessage.SucceededAskChange())
  }))
}

class Keep extends Command.Service<Keep>()("room/Keep", { args: { slug: Schema.String, days: Schema.Literals([1, 7]) }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, days }) => act(backend.mutate(api.apps.extend, { slug, days, key: deviceKey }), RoomMessage.CompletedAction())
  }))
}

class Delete extends Command.Service<Delete>()("room/Delete", { args: { slug: Schema.String }, success: RoomMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => act(backend.mutate(api.apps.remove, { slug, key: deviceKey }), RoomMessage.CompletedAction())
  }))
}

const linkTo = (slug: string) => `${globalThis.location.origin}/a/${slug}`

const CopyLink = Command.make("CopyLink", { args: { slug: Schema.String } }, ({ slug }) =>
  Effect.promise(() => navigator.clipboard.writeText(linkTo(slug)).then(() => true, () => false)).pipe(
    Effect.map((copied) => RoomMessage.CompletedCopyLink({ copied }))
  ))

const changesOf = (result: AsyncResult.AsyncResult<Room | null, unknown>) => AsyncResult.isSuccess(result) ? result.value?.changes.length ?? 0 : 0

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
    sheet: Schema.NullOr(Schema.Literals(["share", "edit"])),
    busy: Schema.Boolean,
    copied: Schema.Boolean,
    deleting: Schema.Boolean,
    crashed: Schema.Boolean,
    notice: Schema.String,
    /** Off a moment before the words go, so the message can leave. */
    noticed: Schema.Boolean,
    now: Schema.Number
  }),
  message: RoomMessage,
  queries: { room: { query: OpenRoom, args: ({ props }) => ({ slug: props.slug }) } }
})

const topBar = RoomDef.fragment((h, room: Room, now: number) =>
  h.header.class("mx-auto flex h-14 w-full max-w-xl shrink-0 items-center gap-2 pr-2 pl-4").children(
    h.a.attrs({ href: AppRoute.Home.href(), "aria-label": "Pecu" }).class("press rounded-box").children(Mark(h)),
    h.div.class("flex min-w-0 flex-1 items-baseline gap-2 pl-1").children(
      h.h1.class("truncate text-base font-semibold").children(room.title),
      h.span.class("shrink-0 text-xs text-muted-foreground").children(timeLeft(room.expiresAt, now))
    ),
    // While it is being made, the page has its own Share button.
    room.version > 0 && IconButton(h, { icon: "share", label: COPY.site.share, onPress: RoomMessage.ClickedShare() }),
    room.owner && room.status === "ready" && IconButton(h, { icon: "edit", label: COPY.site.edit, onPress: RoomMessage.ClickedEdit() })
  )
)

const STEPS = ["writing", "testing"] as const

const building = RoomDef.fragment((h, room: Room) => {
  const now = room.step === "fixing" ? "testing" : room.step ?? "writing"
  return h.main.class("rise mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 px-6 pb-20").children(
    Puff(h, { state: "working" }),
    room.request !== null && h.p.class("text-lg font-medium text-balance").children(room.request),
    h.ul.attr("role", "status").class("flex flex-col gap-2").children(
      STEPS.map((step) =>
        h.li.key(step).class("flex items-center gap-2 text-sm transition-colors duration-(--duration-ui) ease-out", step === now ? "font-medium text-foreground" : "text-muted-foreground").children(
          step === "testing" && room.step === "fixing" ? COPY.site.steps.fixing : COPY.site.steps[step],
          h.span.class("tick", step === "writing" && now === "testing" ? "scale-100 opacity-100" : "scale-90 opacity-0").children(Icon(h, { name: "check", className: "size-4" }))
        )
      )
    ),
    h.div.class("flex flex-col items-start gap-3").children(
      h.p.class("text-sm text-muted-foreground").children(COPY.site.shareEarly),
      Button(h, { variant: "secondary", onPress: RoomMessage.ClickedShare() }).children(COPY.site.share)
    )
  )
})

const joining = RoomDef.fragment((h, name: string, busy: boolean) =>
  h.main.class("rise mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-6 pb-24").children(
    Form(h, {
      onSubmit: RoomMessage.SubmittedName(),
      children: [
        TextField(h, { label: COPY.site.yourName, value: name, onInput: ({ value }) => RoomMessage.UpdatedName({ value }) }),
        Button(h, { type: "submit", disabled: busy || name.trim() === "" }).children(COPY.site.join)
      ]
    })
  )
)

const failed = RoomDef.fragment((h, room: Room, change: string, busy: boolean) =>
  h.main.class("rise mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-5 px-6 pb-20").children(
    h.p.class("text-lg font-medium text-balance").children(room.owner ? COPY.site.failed : COPY.site.failedGuest),
    room.owner && Form(h, {
      onSubmit: RoomMessage.SubmittedChange(),
      children: [
        TextArea(h, { label: COPY.site.sayItAgain, value: change, onInput: ({ value }) => RoomMessage.UpdatedChange({ value }) }),
        Button(h, { type: "submit", disabled: busy || change.trim() === "" }).children(COPY.site.tryAgain)
      ]
    })
  )
)

const shareSheet = RoomDef.fragment((h, open: boolean, copied: boolean) =>
  Sheet(h, {
    key: "share",
    open,
    title: COPY.site.share,
    onClose: RoomMessage.ClosedSheet(),
    children: [
      QrCode(h, { text: linkTo(h.props.slug), label: COPY.site.qr }),
      h.div.class("flex items-center gap-2").children(
        h.p.class("min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground select-all").children(linkTo(h.props.slug)),
        Button(h, { onPress: RoomMessage.ClickedCopyLink() }).children(copied ? COPY.site.copied : COPY.site.copy)
      )
    ]
  })
)

interface Editing {
  readonly change: string
  readonly listed: number
  readonly busy: boolean
  readonly deleting: boolean
  readonly now: number
}

const editSheet = RoomDef.fragment((h, open: boolean, room: Room, model: Editing) =>
  Sheet(h, {
    key: "edit",
    open,
    title: COPY.site.whatChange,
    onClose: RoomMessage.ClosedSheet(),
    children: [
      (open ? room.changes.length : model.listed) > 0 && h.ul.class("flex max-h-48 flex-col gap-2 overflow-y-auto").children(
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
          TextArea(h, {
            label: COPY.site.whatChange,
            hideLabel: true,
            value: model.change,
            placeholder: COPY.site.changePlaceholder,
            onInput: ({ value }) => RoomMessage.UpdatedChange({ value })
          }),
          Button(h, { type: "submit", disabled: model.busy || room.step !== null || model.change.trim() === "" }).children(COPY.site.changeIt)
        ]
      }),
      h.div.class("flex items-center gap-2 border-t pt-4").children(
        h.span.class("text-sm text-muted-foreground").children(timeLeft(room.expiresAt, model.now)),
        !model.deleting && Button(h, { variant: "secondary", size: "sm", disabled: model.busy, onPress: RoomMessage.ClickedKeep({ days: 1 }) }).children(COPY.site.keepDay),
        !model.deleting && Button(h, { variant: "secondary", size: "sm", disabled: model.busy, onPress: RoomMessage.ClickedKeep({ days: 7 }) }).children(COPY.site.keepWeek),
        model.deleting
          ? Button(h, { variant: "destructive", size: "sm", onPress: RoomMessage.ClickedConfirmDelete(), className: "ml-auto" }).children(COPY.site.deleteSure)
          : Button(h, { variant: "ghost", size: "sm", onPress: RoomMessage.ClickedDelete(), className: "ml-auto" }).children(COPY.site.delete)
      )
    ]
  })
)

export const RoomPage = RoomDef.make({
  init: ($) =>
    $.set({
      name: rememberedName(),
      change: "",
      listed: 0,
      sheet: null,
      busy: false,
      copied: false,
      deleting: false,
      crashed: false,
      notice: "",
      noticed: false,
      now: Date.now()
    }).run(Preload.make().pipe(Command.asNoop)),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    SubmittedName: ($) =>
      $.model.name.trim() === "" ? $.model : $.evolve({ busy: true }).run(Join.make({ slug: $.props.slug, name: $.model.name.trim() })),
    ClickedShare: ($) => $.evolve({ sheet: "share", copied: false }),
    ClickedEdit: ($) => $.evolve({ sheet: "edit", deleting: false }),
    ClosedSheet: ($) => $.evolve({ sheet: null, deleting: false, listed: changesOf($.queries.room) }),
    ClickedCopyLink: ($) => $.evolve({}).run(CopyLink.make({ slug: $.props.slug })),
    CompletedCopyLink: ($, { copied }) => $.evolve({ copied }),
    UpdatedChange: ($, { value }) => $.evolve({ change: value }),
    SubmittedChange: ($) =>
      $.model.change.trim() === ""
        ? $.model
        : $.evolve({ busy: true, sheet: null, listed: changesOf($.queries.room) }).run(AskChange.make({ slug: $.props.slug, text: $.model.change })),
    SucceededAskChange: ($) => $.evolve({ busy: false, crashed: false }).run(WaitForSheetExit.make()),
    PassedSheetExit: ($) => $.evolve({ change: "" }),
    ClickedKeep: ($, { days }) => $.evolve({ busy: true }).run(Keep.make({ slug: $.props.slug, days })),
    ClickedDelete: ($) => $.evolve({ deleting: true }),
    ClickedConfirmDelete: ($) => $.evolve({ busy: true, sheet: null }).run(Delete.make({ slug: $.props.slug })),
    CompletedAction: ($) => $.evolve({ busy: false }),
    FailedAction: ($, { reason }) => $.evolve({ busy: false, notice: reason, noticed: true }),
    RefusedWrite: ($, { reason }) => $.evolve({ notice: reason, noticed: true }),
    CrashedApp: ($) => $.evolve({ crashed: true }),
    PassedNotice: ($) => $.evolve({ noticed: false }),
    Ticked: ($, { now }) => $.evolve({ now })
  },
  subscriptions: ({ model }) => [
    Subscription.make("clock", 0, () => Stream.tick("30 seconds").pipe(Stream.map(() => RoomMessage.Ticked({ now: Date.now() })))),
    model.noticed &&
    Subscription.make("notice", model.notice, () => Stream.fromEffect(Effect.as(Effect.sleep("5 seconds"), RoomMessage.PassedNotice())))
  ],
  head: ({ queries }) => [
    Head.title(AsyncResult.isSuccess(queries.room) && queries.room.value !== null ? `${queries.room.value.title} · Pecu` : "Pecu")
  ],
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.room)) return h.div.class("min-h-dvh")
    const room = h.queries.room.value
    if (room === null) return Nothing(h, { text: COPY.site.gone, action: COPY.site.makeNew, puff: true })
    return h.div.class("flex h-dvh flex-col").children(
      topBar(h, room, model.now),
      room.version > 0 && room.step !== null && h.div.attrs({ role: "status", "aria-label": COPY.site.changing })
        .class("h-0.5 shrink-0 overflow-hidden bg-secondary").children(h.div.class("run h-full w-1/3 bg-primary")),
      room.version === 0 && (room.status === "failed" ? failed(h, room, model.change, model.busy) : building(h, room)),
      room.version > 0 && room.me === null && joining(h, model.name, model.busy),
      room.version > 0 && room.me !== null && h.div.key("app").class("app-frame min-h-0 flex-1").onMount(
        RunApp({ slug: h.props.slug, version: room.version, js: room.js, css: room.css, me: { ...room.me, host: room.owner } }).pipe(
          Mount.map((result) => result.kind === "crashed" ? RoomMessage.CrashedApp() : RoomMessage.RefusedWrite({ reason: result.reason }))
        )
      ),
      model.crashed && h.div.attr("role", "alert").class("rise mx-auto flex w-full max-w-xl shrink-0 items-center gap-3 border-t bg-background px-4 py-3").children(
        h.p.class("min-w-0 flex-1 text-sm").children(room.owner ? COPY.site.crashedOwner : COPY.site.crashedGuest),
        room.owner && Button(h, { variant: "secondary", size: "sm", onPress: RoomMessage.ClickedEdit() }).children(COPY.site.edit)
      ),
      h.p.attrs({ role: "alert", "data-shown": model.noticed ? "" : undefined })
        .class("notice fixed inset-x-4 top-16 z-10 mx-auto w-fit max-w-sm rounded-box border bg-popover px-4 py-3 text-center text-sm text-popover-foreground shadow-lg")
        .children(model.notice),
      shareSheet(h, model.sheet === "share", model.copied),
      room.owner && editSheet(h, model.sheet === "edit", room, model)
    )
  }
}).pipe(Component.provide([OpenRoom.layer, Join.layer, AskChange.layer, Keep.layer, Delete.layer]))
