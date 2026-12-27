import { Command, Component, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, Section } from "../../runtime/kit.ts"
import { ACCOUNT_APPS, ACCOUNT_NAMES, type AccountApp } from "../../shared/ask.ts"
import { COPY } from "../../shared/copy.ts"
import { type MarkName, MARKS } from "../../shared/marks.ts"
import { Backend } from "../Backend.ts"

const App = Schema.Literals(ACCOUNT_APPS)

/** The accounts someone has connected. */
export class MyConnections extends Query.StreamService<MyConnections>()("connections/Mine", { success: Schema.Array(App) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.connections.mine, {}) as Stream.Stream<ReadonlyArray<AccountApp>>
  }))
}

/** The company's own mark, in its own colours. */
export const AppMark = <M>(h: Html.H<M>, options: { readonly app: MarkName; readonly className?: string }) => {
  const mark = MARKS[options.app]
  return h.svg.attrs({ viewBox: mark.box, "aria-hidden": "true" }).class(options.className ?? "size-5", "shrink-0").children(mark.parts.map(({ colour, path }) => h.path.attrs({ d: path, fill: colour })))
}

/**
 * Opens the page where someone signs in to an app, in a tab of its own: what they were doing stays as it is. A browser lets a page open
 * one only during the press itself, so the tab comes first and its address a moment later.
 */
export const openConnect = (backend: typeof Backend.Service, app: AccountApp, slug: string | null) =>
  Effect.suspend(() => {
    const tab = globalThis.open("", "_blank")
    if (tab !== null) {
      tab.document.title = COPY.connect.opening(ACCOUNT_NAMES[app])
      tab.document.documentElement.style.background = matchMedia("(prefers-color-scheme: dark)").matches ? "#000" : "#fcfcfc"
    }
    return backend.act(api.connections.start, { app, slug }).pipe(
      Effect.tap((url) => Effect.sync(() => {
        if (tab === null) return void globalThis.location.assign(url)
        // What opens there has no business with this page.
        tab.opener = null
        tab.location.replace(url)
      })),
      Effect.tapError(() => Effect.sync(() => tab?.close()))
    )
  })

const Message = UiSchema.TaggedEnum({ ClickedConnect: { app: App }, ClickedRemove: { app: App }, Finished: { reason: Schema.String } })
const finished = <E extends { readonly reason: string }>(work: Effect.Effect<unknown, E>) =>
  work.pipe(Effect.match({ onSuccess: () => Message.Finished({ reason: "" }), onFailure: ({ reason }) => Message.Finished({ reason }) }))

class Connect extends Command.Service<Connect>()("connections/Connect", { args: { app: App }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ app }) => finished(openConnect(backend, app, null))
  }))
}
class Remove extends Command.Service<Remove>()("connections/Remove", { args: { app: App }, success: Message }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ app }) => finished(backend.act(api.connections.remove, { app }))
  }))
}

/** Every account that can be connected, each with the way in or out. */
export const Connections = Html.component({
  name: "Connections",
  model: Schema.Struct({ busy: Schema.NullOr(App), error: Schema.String }),
  message: Message,
  queries: { mine: { query: MyConnections, args: () => ({}) } },
  restore: false
}).make({
  init: () => ({ busy: null, error: "" }),
  update: {
    ClickedConnect: ($, { app }) => $.evolve({ busy: () => app, error: "" }).run(Connect.make({ app })),
    ClickedRemove: ($, { app }) => $.evolve({ busy: () => app, error: "" }).run(Remove.make({ app })),
    Finished: ($, { reason }) => $.evolve({ busy: () => null, error: reason })
  },
  view: (h, model) => {
    const mine = AsyncResult.isSuccess(h.queries.mine) ? h.queries.mine.value : null
    return h.div.children(Section(h, {
      title: COPY.connect.title,
      children: [
        h.ul.attr("aria-label", COPY.connect.title).class("-mt-1 flex flex-col divide-y").children(ACCOUNT_APPS.map((app) =>
          h.li.key(app).class("flex min-h-16 items-center gap-3 py-2").children(
            AppMark(h, { app, className: "size-7" }),
            h.div.class("flex min-w-0 flex-1 flex-col").children(
              h.span.class("text-sm font-medium").children(ACCOUNT_NAMES[app]),
              h.span.class("text-xs text-muted-foreground").children(COPY.connect.may[app])
            ),
            mine !== null && (mine.includes(app)
              ? Button(h, { variant: "ghost", size: "sm", disabled: model.busy !== null, onPress: Message.ClickedRemove({ app }) }).attr("aria-label", COPY.connect.removeOf(ACCOUNT_NAMES[app])).children(COPY.connect.remove)
              : Button(h, { variant: "secondary", size: "sm", disabled: model.busy !== null, onPress: Message.ClickedConnect({ app }) }).attr("aria-label", COPY.connect.connect(ACCOUNT_NAMES[app])).children("Connect"))
          ))),
        model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error)
      ]
    }))
  }
}).pipe(Component.provide([MyConnections.layer, Connect.layer, Remove.layer]))
