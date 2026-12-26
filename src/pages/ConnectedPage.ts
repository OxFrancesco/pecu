import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass } from "../../runtime/kit.ts"
import { ACCOUNT_NAMES } from "../../shared/ask.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend, Refused } from "../Backend.ts"
import { Pass } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const Message = UiSchema.TaggedEnum({
  Connected: { title: Schema.String },
  FoundReminder: { text: Schema.String, when: Schema.String, set: Schema.Boolean },
  ClickedConfirm: {},
  Confirmed: {},
  Failed: { reason: Schema.String }
})
const failing = <E extends { readonly reason: string }>(work: Effect.Effect<typeof Message.Type, E>) => work.pipe(Effect.catch(({ reason }) => Effect.succeed(Message.Failed({ reason }))))

class Finish extends Command.Service<Finish>()("connected/Finish", { args: { account: Schema.String, secret: Schema.String }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ account, secret }) => failing(account === ""
      ? Effect.fail(new Refused({ reason: COPY.connect.notDone }))
      : backend.act(api.connections.finish, { account, secret }).pipe(Effect.map((app) => Message.Connected({ title: COPY.connect.isOn(ACCOUNT_NAMES[app]) }))))
  }))
}
/** The link in an email only shows what it is about. Mail scanners open links too, and whoever typed the address may be someone else. */
class LookUp extends Command.Service<LookUp>()("connected/LookUp", { args: { secret: Schema.String }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ secret }) => failing(backend.once(api.reminders.about, { secret }).pipe(Effect.map((found) => found === null ? Message.Failed({ reason: COPY.remind.lapsed }) : Message.FoundReminder(found))))
  }))
}
class Confirm extends Command.Service<Confirm>()("connected/Confirm", { args: { secret: Schema.String }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ secret }) => failing(backend.mutate(api.reminders.confirm, { secret }).pipe(Effect.as(Message.Confirmed())))
  }))
}

/** Long enough to read. A tab that a page opened may close itself, and any other stays. */
const Leave = Command.make("Leave", {}, () => Effect.sleep("1600 millis").pipe(Effect.andThen(Effect.sync(() => globalThis.close()))))

/** Where someone lands after signing in to an account of theirs elsewhere. The app they came from is still open in the other tab. */
export const ConnectedPage = Html.component({
  name: "ConnectedPage",
  model: Schema.Struct({
    slug: Schema.NullOr(Schema.String), secret: Schema.String, title: Schema.String, error: Schema.String, busy: Schema.Boolean,
    reminder: Schema.NullOr(Schema.Struct({ text: Schema.String, when: Schema.String, set: Schema.Boolean }))
  }),
  message: Message,
  restore: false
}).make({
  init: ($) => {
    const asked = new URL(globalThis.location.href).searchParams
    const slug = /^[a-z0-9]{10}$/.exec(asked.get("app") ?? "")?.[0] ?? null
    const account = asked.get("status") === "success" ? asked.get("connected_account_id") ?? "" : ""
    const remind = asked.get("remind")
    // Each works once, and none of it belongs in the browser's history.
    history.replaceState(history.state, "", "/connected")
    const start = $.set({ slug, secret: remind ?? "", title: "", error: "", busy: false, reminder: null })
    return remind !== null ? start.run(LookUp.make({ secret: remind })) : start.run(Finish.make({ account, secret: asked.get("key") ?? "" }))
  },
  update: {
    Connected: ($, { title }) => $.evolve({ title }).run(Leave.make().pipe(Command.asNoop)),
    FoundReminder: ($, reminder) => $.evolve({ reminder: () => ({ text: reminder.text, when: reminder.when, set: reminder.set }) }),
    ClickedConfirm: ($) => $.model.busy ? $.model : $.evolve({ busy: true }).run(Confirm.make({ secret: $.model.secret })),
    Confirmed: ($) => $.evolve({ busy: false, reminder: (reminder) => reminder === null ? null : { ...reminder, set: true } }),
    Failed: ($, { reason }) => $.evolve({ busy: false, error: reason })
  },
  view: (h, model) => {
    const { reminder } = model
    const phase = model.error !== "" ? "failed" as const : model.title === "" && reminder === null ? "testing" as const : "ready" as const
    const words = (title: string, detail: string) => h.div.key(title).attr("role", "status").class("rise flex flex-col gap-1").children(
      h.p.class("text-lg font-medium text-balance").children(title),
      h.p.class("text-sm text-balance text-muted-foreground").children(detail)
    )
    return h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
      Pass(h, { art: reminder === null ? "key" : "alarm clock", phase, written: 1, code: null, title: "", detail: "" }),
      phase === "testing" ? h.p.attr("role", "status").class("text-lg font-medium").children(COPY.connect.finishing)
        : phase === "failed" ? h.p.attr("role", "alert").class("rise text-lg font-medium text-balance").children(model.error)
        : reminder === null ? words(model.title, COPY.connect.closeTab)
        : reminder.set ? words(COPY.remind.isSet, `${reminder.text}. ${COPY.remind.when(reminder.when)}`)
        : h.div.key("ask").class("flex flex-col items-center gap-6").children(
          words(reminder.text, COPY.remind.when(reminder.when)),
          Button(h, { disabled: model.busy, onPress: Message.ClickedConfirm() }).children(COPY.remind.confirm)
        ),
      model.slug !== null && phase !== "testing" && h.a.attr("href", AppRoute.Room.href({ params: { slug: model.slug } })).class(buttonClass({ variant: "secondary" })).children(COPY.connect.backToApp)
    )
  }
}).pipe(Component.provide([Finish.layer, LookUp.layer, Confirm.layer]))
