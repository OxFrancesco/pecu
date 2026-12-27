import { Command, Component, Query, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass, Form, Sheet, TextArea, TextField, Toggle } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { ABOUT, MAKER } from "../../shared/templates.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, hasSession, rememberedName } from "../device.ts"
import { AppRoute } from "../routes.ts"
import { ClaimApps, MyAccount } from "./account.ts"
import { SignIn } from "./SignIn.ts"

const SAY = COPY.templates

const Template = Schema.NullOr(Schema.Struct({
  slug: Schema.String, about: Schema.String, maker: Schema.String, listed: Schema.Boolean, hidden: Schema.Boolean
}))
type Result = AsyncResult.AsyncResult<typeof Template.Type, unknown>
const templateIn = (result: Result) => AsyncResult.isSuccess(result) ? result.value : null

/** The template someone made of an app of theirs, or null. No app is "". */
export class MyTemplate extends Query.StreamService<MyTemplate>()("templates/Mine", { args: { slug: Schema.String }, success: Template }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug }) => slug === "" ? Stream.succeed(null) : backend.watch(api.templates.from, { slug, key: deviceKey }) as Stream.Stream<typeof Template.Type>
  }))
}

/** One line in an app's settings: make a template of it, look at that, or bring it up to date. */
export const TemplateLine = <M>(h: Html.H<M>, options: { readonly template: Result; readonly onStart: M }) => {
  const template = templateIn(options.template)
  return h.div.class("flex min-h-14 items-center justify-between gap-3").children(
    h.span.class("flex min-w-0 flex-col text-sm").children(
      SAY.row,
      template?.hidden === true && h.span.class("text-xs text-destructive-text").children(SAY.takenDown)
    ),
    template === null
      ? Button(h, { variant: "secondary", size: "sm", onPress: options.onStart }).children(SAY.start)
      : h.div.class("flex items-center gap-1").children(
        !template.hidden && Button(h, { variant: "ghost", size: "sm", onPress: options.onStart }).children(SAY.update),
        h.a.attr("href", AppRoute.Template.href({ params: { slug: template.slug } })).class(buttonClass({ variant: "secondary", size: "sm" })).children(SAY.open)
      )
  )
}

const SheetMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  UpdatedAbout: { value: Schema.String },
  UpdatedMaker: { value: Schema.String },
  ToggledListed: { checked: Schema.Boolean },
  Submitted: {},
  Made: { slug: Schema.String },
  Failed: { reason: Schema.String },
  StartedSignIn: {},
  SignedInHere: {},
  StoppedSignIn: {}
})
const SheetEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

class Publish extends Command.Service<Publish>()("templates/Publish", {
  args: { slug: Schema.String, about: Schema.String, maker: Schema.String, listed: Schema.Boolean }, success: SheetMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return (args) => backend.act(api.templates.publish, { ...args, key: deviceKey }).pipe(
      Effect.match({ onSuccess: (slug) => SheetMessage.Made({ slug }), onFailure: ({ reason }) => SheetMessage.Failed({ reason }) })
    )
  }))
}

const Go = Router.navigable(AppRoute)

/** Turns an app into a template, or brings the one it has up to date. Then it opens it, as everyone else will see it. */
export const TemplateSheet = Html.component({
  name: "TemplateSheet",
  props: Schema.Struct({ open: Schema.Boolean, slug: Schema.String }),
  model: Schema.Struct({
    /** Null until they type, so what the template says already stands there first. */
    about: Schema.NullOr(Schema.String),
    maker: Schema.NullOr(Schema.String),
    listed: Schema.NullOr(Schema.Boolean),
    busy: Schema.Boolean,
    signing: Schema.Boolean,
    error: Schema.String
  }),
  message: SheetMessage,
  events: SheetEvents,
  queries: { account: { query: MyAccount, args: () => ({}) }, template: { query: MyTemplate, args: ({ props }) => ({ slug: props.slug }) } },
  restore: false
}).make({
  init: () => ({ about: null, maker: null, listed: null, busy: false, signing: false, error: "" }),
  update: {
    ClickedClose: ($) => $.evolve({ error: "" }).emit(SheetEvents.RequestedClose()),
    UpdatedAbout: ($, { value }) => $.evolve({ about: () => value.slice(0, ABOUT.most), error: "" }),
    UpdatedMaker: ($, { value }) => $.evolve({ maker: () => value.slice(0, MAKER), error: "" }),
    ToggledListed: ($, { checked }) => $.evolve({ listed: () => checked, error: "" }),
    Submitted: ($) => {
      const said = valuesOf($.model, $.queries.template)
      return $.model.busy || said.about.trim().length < ABOUT.least ? $.model : $.evolve({ busy: true, error: "" }).run(Publish.make({ slug: $.props.slug, ...said }))
    },
    // Someone who closed the sheet meanwhile is doing something else.
    Made: ($, { slug }) => !$.props.open ? $.evolve({ busy: false }) : $.evolve({ busy: false }).emit(SheetEvents.RequestedClose()).run(Go.Template.push({ params: { slug } }).pipe(Command.asNoop)),
    Failed: ($, { reason }) => $.evolve({ busy: false, error: reason }),
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => $.evolve({ signing: false }).run(ClaimApps.make({}).pipe(Command.asNoop)),
    StoppedSignIn: ($) => $.evolve({ signing: false })
  },
  view: (h, model) => {
    const { listed, ...said } = valuesOf(model, h.queries.template)
    const loaded = AsyncResult.isSuccess(h.queries.account) && AsyncResult.isSuccess(h.queries.template)
    const stranger = !hasSession() || (AsyncResult.isSuccess(h.queries.account) && h.queries.account.value === null)
    const exists = templateIn(h.queries.template) !== null
    return Sheet(h, {
      key: "template",
      open: h.props.open,
      title: exists ? SAY.update : SAY.share,
      onClose: SheetMessage.ClickedClose(),
      children: [
        h.p.class("text-sm text-pretty text-muted-foreground").children(SAY.comesAlong),
        (stranger || model.signing) && SignIn(h, {
          key: "sign-in",
          props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: "/dashboard" },
          onEmit: { Started: () => SheetMessage.StartedSignIn(), SignedIn: () => SheetMessage.SignedInHere(), Stopped: () => SheetMessage.StoppedSignIn() }
        }),
        loaded && !stranger && !model.signing && Form(h, {
          onSubmit: SheetMessage.Submitted(),
          children: [
            TextArea(h, { label: SAY.about, value: said.about, placeholder: SAY.aboutPlaceholder, onInput: ({ value }) => SheetMessage.UpdatedAbout({ value }) }),
            TextField(h, { label: SAY.maker, value: said.maker, onInput: ({ value }) => SheetMessage.UpdatedMaker({ value }) }),
            h.div.children(
              Toggle(h, { label: SAY.list, checked: listed, onToggle: ({ checked }) => SheetMessage.ToggledListed({ checked }) }),
              h.p.class("-mt-1 text-xs text-muted-foreground").children(SAY.listHint)
            ),
            model.error !== "" && h.p.attr("role", "alert").class("rise text-sm text-pretty text-destructive-text").children(model.error),
            Button(h, { type: "submit", disabled: model.busy || said.about.trim().length < ABOUT.least }).children(model.busy ? listed ? SAY.checking : SAY.saving : exists ? SAY.updateIt : SAY.make)
          ]
        })
      ]
    })
  }
}).pipe(Component.provide([MyAccount.layer, MyTemplate.layer, Publish.layer, ClaimApps.layer]))

function valuesOf(model: { readonly about: string | null; readonly maker: string | null; readonly listed: boolean | null }, result: Result) {
  const template = templateIn(result)
  return { about: model.about ?? template?.about ?? "", maker: model.maker ?? template?.maker ?? rememberedName().slice(0, MAKER), listed: model.listed ?? template?.listed ?? true }
}
