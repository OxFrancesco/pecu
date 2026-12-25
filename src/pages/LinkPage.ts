import { Command, Component, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { api } from "../../convex/_generated/api"
import { buttonClass } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { chooseNext, joinNext } from "../arrival.ts"
import { Backend } from "../Backend.ts"
import { deviceKey, takeChoice, takePlace } from "../device.ts"
import { Pass } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const LinkMessage = UiSchema.TaggedEnum({ SucceededOpenLink: { place: Schema.String }, FailedOpenLink: { reason: Schema.String } })

class OpenLink extends Command.Service<OpenLink>()("link/OpenLink", { args: { code: Schema.String }, success: LinkMessage }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ code }) =>
      backend.openLink(code).pipe(
        Effect.andThen(Effect.suspend(() => {
          const place = takePlace() ?? "/dashboard"
          const done = LinkMessage.SucceededOpenLink({ place })
          return !place.startsWith("/a/") ? backend.mutate(api.users.claim, { key: deviceKey }).pipe(Effect.as(done)) : Effect.succeed(done)
        })),
        Effect.catch(({ reason }) => Effect.succeed(LinkMessage.FailedOpenLink({ reason })))
      )
  }))
}

const Go = Router.navigable(AppRoute)

/** What the link in the email opens. It signs in and goes back to where the person was. */
export const LinkPage = Html.component({
  name: "LinkPage",
  model: Schema.Struct({ error: Schema.String }),
  message: LinkMessage,
  restore: false
}).make({
  init: ($) => {
    const url = new URL(globalThis.location.href)
    const code = url.searchParams.get("code") ?? ""
    // The code works once. It has no business in the browser's history.
    url.searchParams.delete("code")
    history.replaceState(history.state, "", url)
    return $.set({ error: "" }).run(OpenLink.make({ code }))
  },
  update: {
    SucceededOpenLink: ($, { place }) => {
      const slug = /^\/a\/([a-z0-9]{10})$/.exec(place)?.[1]
      const plan = takeChoice()
      if (place === "/plan") {
        chooseNext(plan)
        return $.evolve({}).run(Go.Plan.replace().pipe(Command.asNoop))
      }
      if (place === "/settings") return $.evolve({}).run(Go.Settings.replace().pipe(Command.asNoop))
      if (slug === undefined) return $.evolve({}).run(Go.Dashboard.replace().pipe(Command.asNoop))
      joinNext(slug)
      return $.evolve({}).run(Go.Room.replace({ params: { slug } }).pipe(Command.asNoop))
    },
    FailedOpenLink: ($, { reason }) => $.evolve({ error: reason })
  },
  view: (h, model) =>
    h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
      Pass(h, { art: "key", phase: model.error === "" ? "testing" : "failed", written: 1, code: null, title: "", detail: "" }),
      model.error === ""
        ? h.p.attr("role", "status").class("text-lg font-medium").children(COPY.signIn.opening)
        : h.p.attr("role", "alert").class("rise text-lg font-medium text-balance").children(model.error),
      model.error !== "" && h.a.attr("href", AppRoute.Dashboard.href()).class(buttonClass({})).children(COPY.site.makeNew)
    )
}).pipe(Component.provide([OpenLink.layer]))
