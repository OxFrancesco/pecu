import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Query } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { dayText } from "../../runtime/dates.ts"
import { Button, buttonClass, Form, SelectField, Sheet, TextField } from "../../runtime/kit.ts"
import { ACCOUNT_NAMES, accountFor, type AccountApp, Ask, type AskOf } from "../../shared/ask.ts"
import { COPY } from "../../shared/copy.ts"
import { reminderWords, whatsappLink } from "../../shared/whatsapp.ts"
import { answerAsk } from "../asks.ts"
import { Backend, Refused } from "../Backend.ts"
import { deviceKey, rememberedName } from "../device.ts"
import { SmallPass, WhatsApp } from "../parts.ts"
import { MyAccount } from "./account.ts"
import { AppMark, MyConnections, openConnect } from "./connections.ts"
import { SignIn } from "./SignIn.ts"

const Group = Schema.Struct({ id: Schema.String, name: Schema.String, people: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })) })
const Groups = Schema.Struct({ me: Schema.String, groups: Schema.Array(Group) })
type Groups = typeof Groups.Type

const AskMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  ClickedConnect: {},
  OpenedConnect: {},
  ClickedDo: {},
  Did: { said: Schema.String, link: Schema.String },
  Failed: { reason: Schema.String },
  WaitedLong: {},
  WantedGroups: {},
  FoundGroups: { found: Groups },
  PickedGroup: { value: Schema.String },
  PickedPerson: { person: Schema.String, value: Schema.String },
  WantedReminder: {},
  MadeReminder: { code: Schema.String, chat: Schema.Boolean },
  ClickedEmail: {},
  UpdatedEmail: { value: Schema.String },
  SubmittedEmail: {},
  SentProof: {},
  ReminderSet: {},
  StartedSignIn: {},
  SignedInHere: {},
  StoppedSignIn: {}
})
const AskEvents = UiSchema.TaggedEnum({ RequestedClose: {}, Did: { said: Schema.String }, SignedIn: {} })

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const failing = <E extends { readonly reason: string }>(work: Effect.Effect<typeof AskMessage.Type, E>) =>
  work.pipe(Effect.catch(({ reason }) => Effect.succeed(AskMessage.Failed({ reason }))))

class Connect extends Command.Service<Connect>()("ask/Connect", { args: { app: Schema.Literals(["googlecalendar", "googledrive", "splitwise"]), slug: Schema.String }, success: AskMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ app, slug }) => failing(openConnect(backend, app, slug).pipe(Effect.as(AskMessage.OpenedConnect())))
  }))
}

/** Does what the app asked, now that its person said yes, and tells the app. */
class Do extends Command.Service<Do>()("ask/Do", {
  args: { id: Schema.Number, ask: Ask, slug: Schema.String, group: Schema.String, who: Schema.Record(Schema.String, Schema.String) },
  success: AskMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ ask, group, id, slug, who }) => {
      const at = { slug, key: deviceKey }
      const words = COPY.connect
      const done = (said: string, link = "", value: unknown = null) => {
        answerAsk(id, { ok: true, value })
        return AskMessage.Did({ said, link })
      }
      const work = Effect.suspend(() => {
        switch (ask._tag) {
          case "calendar": {
            const { _tag, ...event } = ask
            return backend.act(api.doing.calendar, { ...at, ...event, zone: zone() }).pipe(Effect.map(() => done(words.calendar.done)))
          }
          case "busy": return backend.act(api.doing.busy, { ...at, from: ask.from, to: ask.to, zone: zone() }).pipe(Effect.map((blocks) => done(words.busy.done, "", blocks)))
          case "album": return backend.act(api.doing.album, { ...at, title: ask.title, photos: [...ask.photos] }).pipe(Effect.map(({ missed, saved, url }) => done(words.album.done(saved, missed), url)))
          case "splitwise": return backend.act(api.doing.splitwise, {
            ...at, group, title: ask.title, currency: ask.currency, paidBy: who[ask.paidBy] ?? "", shares: ask.shares.map((share) => ({ person: who[share.person] ?? "", cents: share.cents }))
          }).pipe(
            Effect.map(() => done(words.splitwise.done)),
            // This phone lost its line, and the bill may be there all the same.
            Effect.mapError((refused) => refused.reason === COPY.signIn.wentWrong ? new Refused({ reason: words.splitwise.unsure }) : refused)
          )
          case "sheet": return backend.act(api.sheets.start, { ...at, zone: zone() }).pipe(Effect.map((url) => done(words.sheet.done, url)))
          default: return Effect.succeed(done(""))
        }
      })
      return failing(work)
    }
  }))
}

class FindGroups extends Command.Service<FindGroups>()("ask/FindGroups", { args: { slug: Schema.String }, success: AskMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => failing(backend.act(api.doing.groups, { slug, key: deviceKey }).pipe(Effect.map((found) => AskMessage.FoundGroups({ found }))))
  }))
}

class MakeReminder extends Command.Service<MakeReminder>()("ask/MakeReminder", { args: { slug: Schema.String, text: Schema.String, day: Schema.String, time: Schema.String }, success: AskMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ day, slug, text, time }) =>
      failing(backend.mutate(api.reminders.ask, { slug, key: deviceKey, text, day, time, at: new Date(`${day}T${time}:00`).getTime() }).pipe(Effect.map((made) => AskMessage.MadeReminder(made))))
  }))
}

class SendProof extends Command.Service<SendProof>()("ask/SendProof", { args: { code: Schema.String, email: Schema.String }, success: AskMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return (args) => failing(backend.mutate(api.reminders.byEmail, args).pipe(Effect.as(AskMessage.SentProof())))
  }))
}

const Answer = Command.make("Answer", { args: { id: Schema.Number, ok: Schema.Boolean } }, ({ id, ok }) =>
  Effect.sync(() => answerAsk(id, ok ? { ok: true, value: null } : { ok: false, why: "" })))

/** Whether the message or the link that turns a reminder on has come. */
class ReminderOn extends Query.StreamService<ReminderOn>()("ask/ReminderOn", { args: { code: Schema.String }, success: Schema.Boolean }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ code }) => code === "" ? Stream.succeed(false) : backend.watch(api.reminders.isSet, { code }) as Stream.Stream<boolean>
  }))
}

const plain = (name: string) => name.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase().trim()
/** Who someone from the app is in a Splitwise group: by their whole name, or by their first when only one there has it. */
const sameAs = (name: string, people: ReadonlyArray<{ readonly id: string; readonly name: string }>): string => {
  const whole = people.filter((one) => plain(one.name) === plain(name))
  const first = people.filter((one) => plain(one.name).split(" ")[0] === plain(name).split(" ")[0])
  return whole.length === 1 ? whole[0]!.id : first.length === 1 ? first[0]!.id : ""
}

/** Everyone the bill names, whoever paid it too. */
const partsOf = (ask: AskOf<"splitwise">, me: { readonly id: string; readonly name: string }) => {
  const paid = ask.shares.some((share) => share.person === ask.paidBy) ? [] : [{ person: ask.paidBy, name: ask.paidBy === me.id ? me.name : COPY.connect.splitwise.paid, cents: 0 }]
  return [...paid, ...ask.shares]
}

const cash = (cents: number, currency: string) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100)
const lasts = (minutes: number) => minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 === 0 ? "" : ` ${minutes % 60} min`}`

/** What it is about, on a sheet of Pecu's black paper: the one thing to check before saying yes. */
const paperOf = (ask: Ask): { readonly art: string; readonly value: string; readonly label: string; readonly detail: string } => {
  switch (ask._tag) {
    case "calendar": return { art: "spiral calendar", value: ask.title, label: `${dayText(ask.day)}, ${ask.time === "" ? COPY.connect.calendar.allDay : `${ask.time} · ${lasts(ask.minutes)}`}`, detail: ask.place }
    case "busy": return { art: "hourglass not done", value: ask.from === ask.to ? dayText(ask.from) : `${dayText(ask.from)} to ${dayText(ask.to)}`, label: "", detail: "" }
    case "album": return { art: "framed picture", value: ask.title, label: COPY.connect.album.photos(ask.photos.length), detail: "" }
    case "splitwise": return { art: "receipt", value: ask.title, label: cash(ask.shares.reduce((sum, share) => sum + share.cents, 0), ask.currency), detail: "" }
    case "remind": return { art: "alarm clock", value: ask.text, label: `${dayText(ask.day)}, ${ask.time}`, detail: "" }
    case "place": return { art: "world map", value: ask.name, label: ask.address, detail: "" }
    case "sheet": return { art: "clipboard", value: "Google Sheet", label: COPY.connect.sheet.note, detail: "" }
  }
}

const TITLES: Record<Ask["_tag"], string> = {
  calendar: COPY.connect.calendar.title, busy: COPY.connect.busy.title, album: COPY.connect.album.title, splitwise: COPY.connect.splitwise.title,
  place: COPY.connect.place.title, sheet: COPY.connect.sheet.title, remind: COPY.remind.title
}

/**
 * What an app wants to do outside itself, on a panel that belongs to Pecu and not to the app. Nothing happens in anyone's account before
 * they press the button here, and what the button does is what the panel says, whatever the app wrote next to its own.
 */
const AskDef = Html.component({
  name: "AskSheet",
  props: Schema.Struct({ open: Schema.Boolean, id: Schema.Number, ask: Ask, slug: Schema.String, me: Schema.Struct({ id: Schema.String, name: Schema.String }) }),
  model: Schema.Struct({
    busy: Schema.Boolean,
    /** It is being done. Nothing closes the panel until it says how that went, or the app would hear no and offer it again. */
    doing: Schema.Boolean,
    signing: Schema.Boolean,
    error: Schema.String,
    done: Schema.NullOr(Schema.Struct({ said: Schema.String, link: Schema.String })),
    groups: Schema.NullOr(Groups),
    group: Schema.String,
    /** Someone's id in the app, and who they are at Splitwise. */
    who: Schema.Record(Schema.String, Schema.String),
    code: Schema.String,
    chat: Schema.Boolean,
    email: Schema.String,
    /** They want it by email although WhatsApp would do. */
    byEmail: Schema.Boolean,
    sent: Schema.Boolean
  }),
  message: AskMessage,
  events: AskEvents,
  queries: {
    account: { query: MyAccount, args: () => ({}) },
    mine: { query: MyConnections, args: () => ({}) },
    on: { query: ReminderOn, args: ({ model }) => ({ code: model.code }) }
  },
  restore: false
})

const has = (result: AsyncResult.AsyncResult<ReadonlyArray<AccountApp>, unknown>, app: AccountApp) => AsyncResult.isSuccess(result) && result.value.includes(app)

const matched = (ask: AskOf<"splitwise">, me: { readonly id: string; readonly name: string }, found: Groups, group: string): Record<string, string> => {
  const people = found.groups.find((one) => one.id === group)?.people ?? []
  return Object.fromEntries(partsOf(ask, me).map((part) => [part.person, part.person === me.id && people.some((one) => one.id === found.me) ? found.me : sameAs(part.name, people)]))
}

export const AskSheet = AskDef.make({
  init: () => ({ busy: false, doing: false, signing: false, error: "", done: null, groups: null, group: "", who: {}, code: "", chat: false, email: "", byEmail: false, sent: false }),
  update: {
    // Shut before it was done: the app is told that nothing came of it. After that this says nothing new.
    ClickedClose: ($) => $.model.doing ? $.model : $.evolve({}).run(Answer.make({ id: $.props.id, ok: $.props.ask._tag === "place" }).pipe(Command.asNoop)).emit(AskEvents.RequestedClose()),
    ClickedConnect: ($) => {
      const app = accountFor($.props.ask)
      return app === null || $.model.busy ? $.model : $.evolve({ busy: true, error: "" }).run(Connect.make({ app, slug: $.props.slug }))
    },
    OpenedConnect: ($) => $.evolve({ busy: false }),
    ClickedDo: ($) => $.model.busy ? $.model : $.evolve({ busy: true, doing: true, error: "" }).run(Do.make({ id: $.props.id, ask: $.props.ask, slug: $.props.slug, group: $.model.group, who: $.model.who })),
    // With something to open the panel stays for it. Otherwise it goes, and a line on the page says so.
    Did: ($, { link, said }) => link === "" ? $.evolve({ busy: false, doing: false }).emit(AskEvents.Did({ said })) : $.evolve({ busy: false, doing: false, done: () => ({ said, link }) }),
    Failed: ($, { reason }) => $.evolve({ busy: false, doing: false, error: reason }),
    WaitedLong: ($) => $.evolve({ doing: false }),
    WantedGroups: ($) => $.evolve({ busy: true, error: "" }).run(FindGroups.make({ slug: $.props.slug })),
    FoundGroups: ($, { found }) => {
      const group = found.groups[0]?.id ?? ""
      return $.evolve({ busy: false, groups: () => found, group, who: () => $.props.ask._tag === "splitwise" ? matched($.props.ask, $.props.me, found, group) : {} })
    },
    PickedGroup: ($, { value }) => $.model.groups === null || $.props.ask._tag !== "splitwise" ? $.model : $.evolve({ group: value, who: () => $.props.ask._tag === "splitwise" ? matched($.props.ask, $.props.me, $.model.groups!, value) : {} }),
    PickedPerson: ($, { person, value }) => $.evolve({ who: (who) => ({ ...who, [person]: value }) }),
    WantedReminder: ($) => $.props.ask._tag === "remind" ? $.evolve({ busy: true, error: "" }).run(MakeReminder.make({ slug: $.props.slug, text: $.props.ask.text, day: $.props.ask.day, time: $.props.ask.time })) : $.model,
    MadeReminder: ($, { chat, code }) => $.evolve({ busy: false, chat, code }),
    ClickedEmail: ($) => $.evolve({ byEmail: true, error: "" }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value, error: "" }),
    SubmittedEmail: ($) => $.model.busy || $.model.email.trim() === "" ? $.model : $.evolve({ busy: true, error: "" }).run(SendProof.make({ code: $.model.code, email: $.model.email.trim() })),
    SentProof: ($) => $.evolve({ busy: false, sent: true }),
    ReminderSet: ($) => $.evolve({}).run(Answer.make({ id: $.props.id, ok: true }).pipe(Command.asNoop)).emit(AskEvents.Did({ said: COPY.remind.isSet })),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => $.evolve({ signing: false }).emit(AskEvents.SignedIn()),
    StoppedSignIn: ($) => $.evolve({ signing: false })
  },
  subscriptions: ({ model, props, queries }) => [
    // A phone without a line would never hear how it went, and nobody should be held here for that.
    model.doing && Subscription.make("doing", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("45 seconds"), AskMessage.WaitedLong()))),
    // Each once, as soon as there is something to ask with.
    props.open && props.ask._tag === "splitwise" && model.groups === null && !model.busy && model.error === "" && has(queries.mine, "splitwise") &&
    Subscription.make("groups", 0, () => Stream.succeed(AskMessage.WantedGroups())),
    props.open && props.ask._tag === "remind" && model.code === "" && !model.busy && model.error === "" && Subscription.make("reminder", 0, () => Stream.succeed(AskMessage.WantedReminder())),
    props.open && AsyncResult.isSuccess(queries.on) && queries.on.value && Subscription.make("set", 0, () => Stream.succeed(AskMessage.ReminderSet()))
  ],
  view: (h, model) => {
    const { ask, me } = h.props
    const app = accountFor(ask)
    const signedIn = AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value !== null : true
    const known = app === null || AsyncResult.isSuccess(h.queries.mine)
    const connected = app === null || has(h.queries.mine, app)
    const paper = paperOf(ask)
    const quiet = (text: string) => h.p.class("text-sm text-balance text-muted-foreground").children(text)
    const main = (label: string, disabled = false) => Button(h, { onPress: AskMessage.ClickedDo(), disabled: model.busy || disabled }).children(model.busy ? COPY.site.changeStatus.working : label)
    const out = (href: string, label: string, first: boolean) => h.a.attrs({ href, target: "_blank", rel: "noreferrer" }).class(buttonClass({ variant: first ? "default" : "secondary" })).children(label)

    const splitwise = (bill: AskOf<"splitwise">) => {
      const words = COPY.connect.splitwise
      if (model.groups === null) return model.error === "" && quiet(words.loading)
      if (model.groups.groups.length === 0) return quiet(words.noGroups)
      const people = model.groups.groups.find((one) => one.id === model.group)?.people ?? []
      const parts = partsOf(bill, me)
      return h.div.key("bill").class("flex flex-col gap-4").children(
        SelectField(h, { label: words.group, value: model.group, options: model.groups.groups.map((one) => ({ value: one.id, label: one.name })), onPick: ({ value }) => AskMessage.PickedGroup({ value }) }),
        h.div.key(model.group).attrs({ role: "group", "aria-label": words.who }).class("flex flex-col gap-3").children(parts.map((part) =>
          h.div.key(part.person).children(SelectField(h, {
            label: part.cents === 0 ? part.name : `${part.name}, ${cash(part.cents, bill.currency)}`,
            value: model.who[part.person] ?? "",
            options: [...((model.who[part.person] ?? "") === "" ? [{ value: "", label: words.pick }] : []), ...people.map((one) => ({ value: one.id, label: one.name }))],
            onPick: ({ value }) => AskMessage.PickedPerson({ person: part.person, value })
          })))),
        main(words.button, parts.some((part) => (model.who[part.person] ?? "") === ""))
      )
    }
    const remind = () => {
      const words = COPY.remind
      if (model.code === "") return false
      if (model.sent) return h.p.key("sent").attr("role", "status").class("rise text-base font-medium text-balance").children(words.sent(model.email.trim()))
      if (model.chat && !model.byEmail) {
        return h.div.key("chat").class("flex flex-col gap-2").children(
          h.a.attrs({ href: whatsappLink(reminderWords(model.code)), target: "_blank", rel: "noreferrer" }).class(buttonClass({})).children(WhatsApp(h), words.chat),
          Button(h, { variant: "ghost", onPress: AskMessage.ClickedEmail() }).children(words.orEmail),
          h.p.class("text-center text-xs text-muted-foreground").children(words.chatNote)
        )
      }
      return h.div.key("email").children(Form(h, {
        onSubmit: AskMessage.SubmittedEmail(),
        children: [
          TextField(h, { label: words.email, kind: "email", value: model.email, onInput: ({ value }) => AskMessage.UpdatedEmail({ value }) }),
          Button(h, { type: "submit", disabled: model.busy || model.email.trim() === "" }).children(words.byEmail)
        ]
      }))
    }
    const body = () => {
      if (model.done !== null) {
        return h.div.key("done").class("rise flex flex-col gap-4").children(
          h.p.attr("role", "status").class("text-base font-medium").children(model.done.said),
          out(model.done.link, ask._tag === "album" ? COPY.connect.album.open : COPY.connect.sheet.openLong, true)
        )
      }
      if (app !== null && (!signedIn || model.signing)) {
        return SignIn(h, {
          key: "sign-in",
          props: { name: me.name || rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: `/a/${h.props.slug}` },
          onEmit: { Started: () => AskMessage.StartedSignIn(), SignedIn: () => AskMessage.SignedInHere(), Stopped: () => AskMessage.StoppedSignIn() }
        })
      }
      if (!known) return false
      if (app !== null && !connected) {
        return h.div.key("connect").class("flex flex-col gap-3").children(
          Button(h, { disabled: model.busy, onPress: AskMessage.ClickedConnect() }).children(COPY.connect.connect(ACCOUNT_NAMES[app])),
          h.div.class("flex items-start gap-3 pt-1").children(
            AppMark(h, { app, className: "size-7" }),
            h.p.class("text-xs text-muted-foreground").children(COPY.connect.may[app], " ", app === "splitwise" ? COPY.connect.throughOther : COPY.connect.through)
          )
        )
      }
      switch (ask._tag) {
        case "calendar": return main(COPY.connect.calendar.button)
        case "busy": return h.div.key("busy").class("flex flex-col gap-3").children(quiet(COPY.connect.busy.note), main(COPY.connect.busy.button))
        case "album": return main(COPY.connect.album.button)
        case "sheet": return main(COPY.connect.sheet.button)
        case "splitwise": return splitwise(ask)
        case "remind": return remind()
        case "place": {
          const where = encodeURIComponent([ask.name, ask.address].filter((part) => part !== "").join(", "))
          const id = ask.id === "" ? "" : encodeURIComponent(ask.id)
          return h.div.key("place").class("flex gap-2 *:flex-1").children(
            out(`https://www.google.com/maps/search/?api=1&query=${where}${id === "" ? "" : `&query_place_id=${id}`}`, COPY.connect.place.map, false),
            out(`https://www.google.com/maps/dir/?api=1&destination=${where}${id === "" ? "" : `&destination_place_id=${id}`}`, COPY.connect.place.way, true)
          )
        }
      }
    }
    return Sheet(h, {
      key: "ask",
      open: h.props.open,
      title: TITLES[ask._tag],
      onClose: AskMessage.ClickedClose(),
      children: [
        h.div.class("ask-paper turned").children(
          h.div.class("ask-art").children(SmallPass(h, { art: paper.art, phase: "ready" })),
          h.div.class("ask-words").children(
            h.p.class("ask-value").children(paper.value),
            paper.label !== "" && h.p.class("ask-label").children(paper.label),
            paper.detail !== "" && h.p.class("ask-label").children(paper.detail)
          )
        ),
        // An app wrote these too, and they would go along unseen.
        ask._tag === "calendar" && ask.notes !== "" && model.done === null && h.p.class("max-h-24 overflow-y-auto text-sm whitespace-pre-line text-muted-foreground").children(ask.notes),
        model.error !== "" && h.p.attr("role", "alert").class("rise text-sm text-destructive-text").children(model.error),
        body()
      ]
    })
  }
}).pipe(Component.provide([MyAccount.layer, MyConnections.layer, ReminderOn.layer, Connect.layer, Do.layer, FindGroups.layer, MakeReminder.layer, SendProof.layer]))
