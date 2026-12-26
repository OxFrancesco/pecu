import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, Section } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { forgetDevice, hasSession, keptFace, rememberedName } from "../device.ts"
import { Face, randomFace } from "../face.ts"
import { PageBar } from "../parts.ts"
import { ClaimApps, lastAccount, MyAccount } from "../parts/account.ts"
import { Connections } from "../parts/connections.ts"
import { SignIn } from "../parts/SignIn.ts"

const SettingsMessage = UiSchema.TaggedEnum({
  PickedFace: { face: Schema.Number },
  ClickedOthers: {},
  DrewFaces: { faces: Schema.Array(Schema.Number) },
  SavedFace: { save: Schema.Number, reason: Schema.String },
  ClickedSignOut: {},
  LeftAccount: {},
  StartedSignIn: {},
  SignedInHere: {},
  StoppedSignIn: {}
})

class SaveFace extends Command.Service<SaveFace>()("settings/SaveFace", { args: { face: Schema.Number, save: Schema.Number }, success: SettingsMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ face, save }) => backend.mutate(api.users.setFace, { face }).pipe(Effect.match({ onSuccess: () => SettingsMessage.SavedFace({ save, reason: "" }), onFailure: ({ reason }) => SettingsMessage.SavedFace({ save, reason }) }))
  }))
}

class LeaveAccount extends Command.Service<LeaveAccount>()("settings/LeaveAccount", { args: {}, success: SettingsMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () =>
      backend.signOut.pipe(
        Effect.andThen(Effect.sync(() => {
          forgetDevice()
          globalThis.location.assign("/dashboard")
        })),
        Effect.as(SettingsMessage.LeftAccount())
      )
  }))
}

/** Seven, next to the one they have. */
const others = () => Array.from({ length: 7 }, randomFace)
const DrawFaces = Command.make("DrawFaces", {}, () => Effect.sync(() => SettingsMessage.DrewFaces({ faces: others() })))

/** Everything about someone that isn't money. */
export const SettingsPage = Html.component({
  name: "SettingsPage",
  model: Schema.Struct({
    /** The one they came with stays in its place, so they can go back to it. */
    first: Schema.NullOr(Schema.Number),
    faces: Schema.Array(Schema.Number),
    /** Shown at once. The account follows. */
    picked: Schema.NullOr(Schema.Number),
    /** Counts the taps on a face, so only the answer to the last one ends it. */
    saves: Schema.Number,
    busy: Schema.Boolean,
    signing: Schema.Boolean,
    error: Schema.String
  }),
  message: SettingsMessage,
  queries: { account: { query: MyAccount, args: () => ({}) } },
  restore: false
}).make({
  init: () => ({ first: null, faces: others(), picked: null, saves: 0, busy: false, signing: false, error: "" }),
  update: {
    PickedFace: ($, { face }) => {
      const now = $.model.picked ?? (AsyncResult.isSuccess($.queries.account) ? $.queries.account.value?.face : null) ?? keptFace()
      return $.evolve({ first: $.model.first ?? now, picked: () => face, saves: $.model.saves + 1, error: "" }).run(SaveFace.make({ face, save: $.model.saves + 1 }))
    },
    ClickedOthers: ($) => $.evolve({ first: () => null }).run(DrawFaces.make()),
    DrewFaces: ($, { faces }) => $.evolve({ faces }),
    // An answer about an earlier tap says nothing about the last one.
    SavedFace: ($, { save, reason }) => save === $.model.saves ? $.evolve({ error: reason, picked: () => null }) : $.model,
    ClickedSignOut: ($) => $.evolve({ busy: true }).run(LeaveAccount.make({})),
    LeftAccount: ($) => $.model,
    StartedSignIn: ($) => $.evolve({ signing: true }),
    SignedInHere: ($) => $.evolve({ signing: false }).run(ClaimApps.make({}).pipe(Command.asNoop)),
    StoppedSignIn: ($) => $.evolve({ signing: false })
  },
  view: (h, model) => {
    // Nobody has to wait for the server to hear that they are a stranger here.
    const loaded = AsyncResult.isSuccess(h.queries.account) || !hasSession()
    const account = AsyncResult.isSuccess(h.queries.account) ? h.queries.account.value : lastAccount()
    const now = model.picked ?? account?.face ?? keptFace()
    const faces = [model.first ?? now, ...model.faces]
    return h.div.class("home mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4").children(
      PageBar(h, { title: COPY.plan.settings }),
      h.main.class("flex flex-col gap-8 pt-4 pb-12").children(
        (account !== null || !loaded) && !model.signing && h.div.key("face").class("rise").children(Section(h, {
          title: COPY.plan.facesTitle,
          children: [
            h.div.class("faces").children(faces.map((face, at) =>
              h.button.key(String(face)).attrs({ type: "button", "aria-label": COPY.plan.faceLabel(at + 1, faces.length), disabled: loaded ? undefined : "", "aria-pressed": face === now ? "true" : "false" })
                .on("click", SettingsMessage.PickedFace({ face })).class("press").children(Face(h, { face, size: 72 })))),
            model.error !== "" && h.p.attr("role", "alert").class("text-sm text-destructive-text").children(model.error),
            Button(h, { variant: "secondary", disabled: !loaded, onPress: SettingsMessage.ClickedOthers() }).children(COPY.plan.otherFaces)
          ]
        })),
        account !== null && loaded && !model.signing && Connections(h, { key: "connections" }),
        (account !== null || !loaded) && !model.signing && h.div.key("leave").class("flex flex-col border-t pt-6").children(
          Button(h, { variant: "ghost", disabled: model.busy || !loaded, onPress: SettingsMessage.ClickedSignOut(), className: "-ml-4 self-start" }).children(COPY.plan.signOut)
        ),
        ((loaded && account === null) || model.signing) && SignIn(h, {
          key: "sign-in",
          props: { name: rememberedName(), needsName: false, label: COPY.signIn.withPasskey, place: "/settings" },
          onEmit: { Started: () => SettingsMessage.StartedSignIn(), SignedIn: () => SettingsMessage.SignedInHere(), Stopped: () => SettingsMessage.StoppedSignIn() }
        })
      )
    )
  }
}).pipe(Component.provide([MyAccount.layer, SaveFace.layer, LeaveAccount.layer, ClaimApps.layer]))
