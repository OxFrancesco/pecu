import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Icon } from "../../runtime/icons.ts"
import { Button, Form, TextField } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { passkeyName, rememberChoice, rememberName, rememberPlace } from "../device.ts"

const SignInMessage = UiSchema.TaggedEnum({
  ClickedPasskey: {},
  ClickedOtherPasskey: {},
  ClickedUseEmail: {},
  ClickedUsePasskey: {},
  UpdatedEmail: { value: Schema.String },
  SubmittedEmail: {},
  SucceededSendLink: {},
  SucceededSignIn: {},
  FailedSignIn: { reason: Schema.String }
})
// The server knows about a sign-in before this part hears it worked. The page keeps this on screen from Started until one
// of the other two, or the answer would have nobody left to tell.
const SignInEvents = UiSchema.TaggedEnum({ Started: {}, SignedIn: {}, Stopped: {} })

const outcome = <E extends { readonly reason: string }>(work: Effect.Effect<void, E>, done: typeof SignInMessage.Type) =>
  work.pipe(Effect.match({ onSuccess: () => done, onFailure: ({ reason }) => SignInMessage.FailedSignIn({ reason }) }))

class UsePasskey extends Command.Service<UsePasskey>()("signIn/UsePasskey", { args: { name: Schema.String, other: Schema.Boolean }, success: SignInMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ name, other }) => outcome(other ? backend.otherPasskey : backend.passkey(name), SignInMessage.SucceededSignIn())
  }))
}

class SendLink extends Command.Service<SendLink>()("signIn/SendLink", { args: { email: Schema.String, name: Schema.String, place: Schema.String, plan: Schema.NullOr(Schema.String) }, success: SignInMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ email, name, place, plan }) => {
      // The link opens the site again, in another tab. This is how it finds its way back here.
      if (name !== "") rememberName(name)
      rememberPlace(place)
      rememberChoice(plan)
      return outcome(backend.sendLink(email), SignInMessage.SucceededSendLink())
    }
  }))
}

/** Signs someone in with a passkey, or with a link by email. The page around it says what for. */
export const SignIn = Html.component({
  name: "SignIn",
  props: Schema.Struct({
    /** What to call them. Empty holds the buttons until they have typed it. */
    name: Schema.String,
    needsName: Schema.Boolean,
    label: Schema.String,
    place: Schema.String,
    /** The plan they are signing in for. */
    plan: Schema.optionalKey(Schema.NullOr(Schema.String))
  }),
  model: Schema.Struct({
    way: Schema.Literals(["passkey", "email", "sent"]),
    email: Schema.String,
    busy: Schema.Boolean,
    error: Schema.String
  }),
  message: SignInMessage,
  events: SignInEvents,
  restore: false
}).make({
  init: () => ({ way: "passkey" as const, email: "", busy: false, error: "" }),
  update: {
    ClickedPasskey: ($) => $.evolve({ busy: true, error: "" }).emit(SignInEvents.Started()).run(UsePasskey.make({ name: $.props.name, other: false })),
    ClickedOtherPasskey: ($) => $.evolve({ busy: true, error: "" }).emit(SignInEvents.Started()).run(UsePasskey.make({ name: $.props.name, other: true })),
    ClickedUseEmail: ($) => $.evolve({ way: "email", error: "" }),
    ClickedUsePasskey: ($) => $.evolve({ way: "passkey", error: "" }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value, error: "" }),
    SubmittedEmail: ($) =>
      $.model.email.trim() === "" || $.model.busy
        ? $.model
        : $.evolve({ busy: true, error: "" }).run(SendLink.make({ email: $.model.email.trim(), name: $.props.name.trim(), place: $.props.place, plan: $.props.plan ?? null })),
    SucceededSendLink: ($) => $.evolve({ busy: false, way: "sent" }),
    SucceededSignIn: ($) => $.evolve({ busy: false }).emit(SignInEvents.SignedIn()),
    FailedSignIn: ($, { reason }) => $.evolve({ busy: false, error: reason }).emit(SignInEvents.Stopped())
  },
  view: (h, model) => {
    // Joining needs a name first. The other two ways can take it afterwards.
    const held = model.busy || (h.props.needsName && h.props.name.trim() === "")
    const error = model.error !== "" && h.p.attr("role", "alert").class("rise text-sm text-destructive-text").children(model.error)
    if (model.way === "sent") {
      return h.div.key("sent").attr("role", "status").class("rise flex flex-col items-start gap-3").children(
        h.p.class("text-base font-medium text-balance").children(COPY.signIn.sent(model.email)),
        h.p.class("text-sm text-muted-foreground").children(COPY.signIn.sameBrowser),
        Button(h, { variant: "ghost", size: "sm", onPress: SignInMessage.ClickedUseEmail(), className: "-ml-3" }).children(COPY.signIn.otherAddress)
      )
    }
    if (model.way === "email") {
      return h.div.key("email").class("rise flex flex-col gap-3").children(
        Form(h, {
          onSubmit: SignInMessage.SubmittedEmail(),
          children: [
            TextField(h, { label: COPY.signIn.email, kind: "email", value: model.email, onInput: ({ value }) => SignInMessage.UpdatedEmail({ value }) }),
            error,
            Button(h, { type: "submit", disabled: model.busy || model.email.trim() === "" }).children(COPY.signIn.send)
          ]
        }),
        Button(h, { variant: "ghost", onPress: SignInMessage.ClickedUsePasskey() }).children(COPY.signIn.usePasskey)
      )
    }
    return h.div.key("passkey").class("flex flex-col gap-2").children(
      error,
      Button(h, { disabled: held, onPress: SignInMessage.ClickedPasskey() }).children(Icon(h, { name: "key", className: "size-4.5" }), h.props.label),
      h.div.class("flex gap-2 *:flex-1").children(
        Button(h, { variant: "ghost", disabled: model.busy, onPress: SignInMessage.ClickedUseEmail() }).children(COPY.signIn.useEmail),
        // A device that has made a passkey here goes straight to it.
        passkeyName() === null && Button(h, { variant: "ghost", disabled: model.busy, onPress: SignInMessage.ClickedOtherPasskey() }).children(COPY.signIn.havePasskey)
      )
    )
  }
}).pipe(Component.provide([UsePasskey.layer, SendLink.layer]))
