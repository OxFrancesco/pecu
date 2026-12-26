import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { api } from "../../convex/_generated/api"
import { buttonClass } from "../../runtime/kit.ts"
import { ACCOUNT_NAMES } from "../../shared/ask.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend, Refused } from "../Backend.ts"
import { Pass } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const Message = UiSchema.TaggedEnum({ Connected: { title: Schema.String, detail: Schema.String, leaves: Schema.Boolean }, Failed: { reason: Schema.String } })

class Finish extends Command.Service<Finish>()("connected/Finish", { args: { account: Schema.NullOr(Schema.String), remind: Schema.NullOr(Schema.String) }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ account, remind }) => {
      const work = remind !== null
        ? backend.mutate(api.reminders.confirm, { secret: remind }).pipe(Effect.map(({ text, when }) => Message.Connected({ title: COPY.remind.isSet, detail: `${text}. ${COPY.remind.when(when)}`, leaves: false })))
        : account === null ? Effect.fail(new Refused({ reason: COPY.connect.notDone }))
        : backend.act(api.connections.finish, { account }).pipe(Effect.map((app) => Message.Connected({ title: COPY.connect.isOn(ACCOUNT_NAMES[app]), detail: COPY.connect.closeTab, leaves: true })))
      return work.pipe(Effect.catch(({ reason }) => Effect.succeed(Message.Failed({ reason }))))
    }
  }))
}

/** Long enough to read. A tab that a page opened may close itself, and any other stays. */
const Leave = Command.make("Leave", {}, () => Effect.sleep("1600 millis").pipe(Effect.andThen(Effect.sync(() => globalThis.close()))))

/** Where someone lands after signing in to an account of theirs elsewhere. The app they came from is still open in the other tab. */
export const ConnectedPage = Html.component({
  name: "ConnectedPage",
  model: Schema.Struct({ slug: Schema.NullOr(Schema.String), title: Schema.String, detail: Schema.String, error: Schema.String }),
  message: Message,
  restore: false
}).make({
  init: ($) => {
    const url = new URL(globalThis.location.href)
    const slug = /^[a-z0-9]{10}$/.exec(url.searchParams.get("app") ?? "")?.[0] ?? null
    const account = url.searchParams.get("status") === "success" ? url.searchParams.get("connected_account_id") : null
    const remind = url.searchParams.get("remind")
    // Each works once, and none of it belongs in the browser's history.
    history.replaceState(history.state, "", "/connected")
    return $.set({ slug, title: "", detail: "", error: "" }).run(Finish.make({ account, remind }))
  },
  update: {
    Connected: ($, { detail, leaves, title }) => leaves ? $.evolve({ title, detail }).run(Leave.make().pipe(Command.asNoop)) : $.evolve({ title, detail }),
    Failed: ($, { reason }) => $.evolve({ error: reason })
  },
  view: (h, model) => {
    const phase = model.error !== "" ? "failed" as const : model.title === "" ? "testing" as const : "ready" as const
    return h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
      Pass(h, { art: "key", phase, written: 1, code: null, title: "", detail: "" }),
      phase === "testing" ? h.p.attr("role", "status").class("text-lg font-medium").children(COPY.connect.finishing)
        : phase === "failed" ? h.p.attr("role", "alert").class("rise text-lg font-medium text-balance").children(model.error)
        : h.div.attr("role", "status").class("rise flex flex-col gap-1").children(
          h.p.class("text-lg font-medium text-balance").children(model.title),
          h.p.class("text-sm text-balance text-muted-foreground").children(model.detail)
        ),
      model.slug !== null && phase !== "testing" && h.a.attr("href", AppRoute.Room.href({ params: { slug: model.slug } })).class(buttonClass({ variant: "secondary" })).children(COPY.connect.backToApp)
    )
  }
}).pipe(Component.provide([Finish.layer]))
