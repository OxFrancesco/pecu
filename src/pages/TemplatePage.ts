import { Command, Component, Head, Mount, Query, Router, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schedule, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { Icon } from "../../runtime/icons.ts"
import { Button, buttonClass, IconButton, Sheet, Toggle } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { Pass } from "../parts.ts"
import { AppRoute } from "../routes.ts"
import { RunApp } from "../RunApp.ts"
import { sendLink } from "../share.ts"

const SAY = COPY.templates

const Template = Schema.Struct({
  slug: Schema.String, title: Schema.String, art: Schema.String, about: Schema.String, maker: Schema.String, listed: Schema.Boolean, hidden: Schema.Boolean, mine: Schema.Boolean,
  base: Schema.NullOr(Schema.Struct({ slug: Schema.String, title: Schema.String })),
  js: Schema.String, css: Schema.String,
  /** Counts the codes this page has had, so a new one takes the place of the old. */
  version: Schema.Number
})
type Template = typeof Template.Type

class OpenTemplate extends Query.StreamService<OpenTemplate>()("template/Open", { args: { slug: Schema.String }, success: Schema.NullOr(Template) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => {
      let has: { readonly id: string; readonly js: string; readonly css: string; readonly version: number } = { id: "", js: "", css: "", version: 0 }
      return backend.watch(api.templates.open, { slug, key: deviceKey }).pipe(
        Stream.switchMap((template) => Stream.fromEffect(Effect.gen(function*() {
          if (template === null) return null
          const { code, ...rest } = template
          if (code !== has.id) {
            const found = yield* backend.once(api.templates.code, { code: code as Id<"templateCode"> }).pipe(
              Effect.retry(Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("5 seconds")])),
              Effect.orDie
            )
            // Replaced or removed a moment ago. The server says so next.
            if (found === null) return undefined
            has = { id: code, ...found, version: has.version + 1 }
          }
          return { ...rest, js: has.js, css: has.css, version: has.version }
        }))),
        Stream.filter((template) => template !== undefined)
      ) as Stream.Stream<Template | null>
    }
  }))
}

const Message = UiSchema.TaggedEnum({
  ClickedUse: {},
  Used: { slug: Schema.String },
  ClickedShare: {},
  CompletedShare: { copied: Schema.Boolean },
  ClickedMore: {},
  ClosedMore: {},
  ToggledListed: { checked: Schema.Boolean },
  ClickedRemove: {},
  Removed: {},
  ClickedReport: {},
  Reported: {},
  Done: {},
  Failed: { reason: Schema.String },
  Shown: {},
  Crashed: {},
  PassedNotice: {}
})

class Manage extends Command.Service<Manage>()("template/Manage", {
  args: { slug: Schema.String, what: Schema.Literals(["use", "list", "unlist", "remove", "report"]) }, success: Message
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, what }) => {
      const who = { slug, key: deviceKey }
      const work: Effect.Effect<typeof Message.Type, { readonly reason: string }> =
        what === "use" ? backend.mutate(api.templates.use, who).pipe(Effect.map((slug) => Message.Used({ slug })))
          : what === "remove" ? backend.mutate(api.templates.remove, who).pipe(Effect.as(Message.Removed()))
          : what === "report" ? backend.mutate(api.templates.report, who).pipe(Effect.as(Message.Reported()))
          : backend.act(api.templates.show, { ...who, listed: what === "list" }).pipe(Effect.as(Message.Done()))
      return work.pipe(Effect.catch(({ reason }) => Effect.succeed(Message.Failed({ reason }))))
    }
  }))
}

const SendLink = Command.make("SendLink", { args: { slug: Schema.String, title: Schema.String } }, ({ slug, title }) =>
  Effect.promise(() => sendLink(slug, title, "t")).pipe(Effect.map((copied) => Message.CompletedShare({ copied }))))

const Go = Router.navigable(AppRoute)
const templateIn = (result: AsyncResult.AsyncResult<Template | null, unknown>) => AsyncResult.isSuccess(result) ? result.value : null

/** A template, running, for one person to try. The button under it makes it an app of their own. */
export const TemplatePage = Html.component({
  name: "TemplatePage",
  props: Schema.Struct({ slug: Schema.String }),
  model: Schema.Struct({
    busy: Schema.Boolean,
    copied: Schema.Boolean,
    /** The sheet with what its maker can do to it, or with the way to report it. */
    more: Schema.Boolean,
    shown: Schema.Boolean,
    crashed: Schema.Boolean,
    /** It was removed here, so the page is on its way out. */
    left: Schema.Boolean,
    error: Schema.String,
    notice: Schema.String,
    noticed: Schema.Boolean
  }),
  message: Message,
  queries: { template: { query: OpenTemplate, args: ({ props }) => ({ slug: props.slug }) } },
  restore: false
}).make({
  init: () => ({ busy: false, copied: false, more: false, shown: false, crashed: false, left: false, error: "", notice: "", noticed: false }),
  update: {
    ClickedUse: ($) => $.model.busy ? $.model : $.evolve({ busy: true }).run(Manage.make({ slug: $.props.slug, what: "use" })),
    Used: ($, { slug }) => $.evolve({}).run(Go.Room.push({ params: { slug } }).pipe(Command.asNoop)),
    ClickedShare: ($) => $.evolve({ copied: false }).run(SendLink.make({ slug: $.props.slug, title: templateIn($.queries.template)?.title ?? "" })),
    CompletedShare: ($, { copied }) => $.evolve({ copied }),
    ClickedMore: ($) => $.evolve({ more: true, error: "" }),
    ClosedMore: ($) => $.evolve({ more: false }),
    ToggledListed: ($, { checked }) => $.model.busy ? $.model : $.evolve({ busy: true, error: "" }).run(Manage.make({ slug: $.props.slug, what: checked ? "list" : "unlist" })),
    ClickedRemove: ($) => $.evolve({ busy: true, left: true, error: "" }).run(Manage.make({ slug: $.props.slug, what: "remove" })),
    Removed: ($) => $.evolve({}).run(Go.Templates.replace().pipe(Command.asNoop)),
    ClickedReport: ($) => $.evolve({ busy: true, error: "" }).run(Manage.make({ slug: $.props.slug, what: "report" })),
    Reported: ($) => $.evolve({ busy: false, more: false, notice: SAY.reported, noticed: true }),
    Done: ($) => $.evolve({ busy: false }),
    // In the sheet when that is open: it lies over everything else.
    Failed: ($, { reason }) => $.model.more ? $.evolve({ busy: false, left: false, error: reason }) : $.evolve({ busy: false, left: false, notice: reason, noticed: true }),
    Shown: ($) => $.evolve({ shown: true }),
    Crashed: ($) => $.evolve({ shown: true, crashed: true }),
    PassedNotice: ($) => $.evolve({ noticed: false })
  },
  subscriptions: ({ model }) => [
    model.noticed && Subscription.make("notice", model.notice, () => Stream.fromEffect(Effect.as(Effect.sleep("5 seconds"), Message.PassedNotice()))),
    model.copied && Subscription.make("copied", 0, () => Stream.fromEffect(Effect.as(Effect.sleep("2 seconds"), Message.CompletedShare({ copied: false }))))
  ],
  head: ({ queries }) => [Head.title(`${templateIn(queries.template)?.title ?? SAY.title} · Pecu`)],
  view: (h, model) => {
    if (!AsyncResult.isSuccess(h.queries.template) || (model.left && h.queries.template.value === null)) return h.div.class("min-h-dvh")
    const template = h.queries.template.value
    if (template === null) {
      return h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
        Pass(h, { art: "ghost", phase: "gone", written: 1, code: null, title: "", detail: "" }),
        h.p.class("rise text-lg font-medium text-balance").children(SAY.gone),
        h.a.attr("href", AppRoute.Templates.href()).class(buttonClass({})).children(SAY.all)
      )
    }
    const { base, maker, mine } = template
    return h.div.class("flex h-dvh flex-col").children(
      h.header.class("mx-auto flex h-14 w-full max-w-xl shrink-0 items-center gap-1 px-2").children(
        h.a.attrs({ href: AppRoute.Templates.href(), "aria-label": SAY.all, title: SAY.all }).class(buttonClass({ variant: "ghost", size: "icon" })).children(Icon(h, { name: "back" })),
        h.h1.class("min-w-0 flex-1 truncate text-base font-semibold").children(template.title),
        !template.hidden && IconButton(h, { icon: model.copied ? "check" : "share", label: model.copied ? COPY.site.copied : COPY.site.share, onPress: Message.ClickedShare() }),
        IconButton(h, { icon: "more", label: mine ? SAY.settings : SAY.report, onPress: Message.ClickedMore() })
      ),
      h.main.key("stage").class("relative min-h-0 flex-1 border-y").children(
        h.div.key("app").class("app-frame absolute inset-0").onMount(
          RunApp({ slug: "", version: template.version, js: template.js, css: template.css, pass: null, me: { id: "you", name: SAY.you, host: true }, trial: true }).pipe(
            Mount.map((result) => result.kind === "crashed" ? Message.Crashed() : Message.Shown())
          )
        ),
        !model.shown && h.div.key("before").attr("id", "lobby").class("lobby absolute inset-0 grid place-items-center overflow-hidden bg-background").children(
          Pass(h, { art: template.art, phase: "ready", written: 1, code: null, title: template.title, detail: "" })
        )
      ),
      h.section.attr("aria-label", SAY.row).class("mx-auto flex w-full max-w-xl shrink-0 flex-col gap-3 px-4 pt-3").style({ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }).children(
        h.div.class("flex flex-col gap-0.5").children(
          h.p.class("text-sm text-pretty").children(template.about),
          (maker !== "" || base !== null || template.hidden || !template.listed) && h.p.class("text-xs text-muted-foreground").children(
            [template.hidden ? SAY.takenDown : template.listed ? "" : SAY.linkOnly, maker === "" ? "" : SAY.by(maker)].filter((one) => one !== "").join(" · "),
            base !== null && (maker !== "" || !template.listed) && " · ",
            base !== null && h.span.children(`${SAY.basedOn} `, h.a.attr("href", AppRoute.Template.href({ params: { slug: base.slug } })).class("underline underline-offset-4").children(base.title))
          )
        ),
        model.crashed && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(COPY.site.crashedGuest),
        !template.hidden && Button(h, { disabled: model.busy, onPress: Message.ClickedUse() }).children(SAY.use),
        !template.hidden && h.p.class("text-center text-xs text-muted-foreground").children(SAY.tryIt)
      ),
      h.p.attrs({ role: "alert", "data-shown": model.noticed ? "" : undefined })
        .class("notice fixed inset-x-4 top-16 z-10 mx-auto w-fit max-w-sm rounded-box border bg-popover px-4 py-3 text-center text-sm text-popover-foreground shadow-lg").children(model.notice),
      Sheet(h, {
        key: "more",
        open: model.more,
        title: mine ? SAY.settings : SAY.reportTitle,
        onClose: Message.ClosedMore(),
        children: [
          mine && !template.hidden && h.div.children(
            Toggle(h, { label: SAY.list, checked: template.listed, onToggle: ({ checked }) => Message.ToggledListed({ checked }) }),
            h.p.attr("role", "status").class("-mt-1 text-xs text-muted-foreground").children(model.busy && !model.left && !template.listed ? SAY.checking : SAY.listHint)
          ),
          !mine && h.p.class("text-sm text-pretty").children(SAY.reportText),
          mine && template.hidden && h.p.class("text-sm text-pretty").children(SAY.isHidden),
          model.error !== "" && h.p.attr("role", "alert").class("rise text-sm text-pretty text-destructive-text").children(model.error),
          mine && !template.hidden && h.div.class("flex items-center justify-between gap-3 border-t pt-4").children(
            h.p.class("min-w-0 flex-1 text-xs text-muted-foreground").children(SAY.removeNote),
            Button(h, { variant: "ghost", size: "sm", disabled: model.busy, onPress: Message.ClickedRemove(), className: "text-destructive-text! hover:text-destructive-text!" }).children(SAY.remove)
          ),
          !mine && Button(h, { disabled: model.busy, onPress: Message.ClickedReport() }).children(SAY.report)
        ]
      })
    )
  }
}).pipe(Component.provide([OpenTemplate.layer, Manage.layer]))
