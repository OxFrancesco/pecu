import { Command, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { COPY } from "../shared/copy.ts"
import { arrivedAt } from "./flight.ts"
import { BrandKitPage } from "./pages/BrandKitPage.ts"
import { ConnectedPage } from "./pages/ConnectedPage.ts"
import { DashboardPage } from "./pages/DashboardPage.ts"
import { LandingPage } from "./pages/LandingPage.ts"
import { LinkPage } from "./pages/LinkPage.ts"
import { Nothing } from "./parts.ts"
import { PlanPage } from "./pages/PlanPage.ts"
import { RoomPage } from "./pages/RoomPage.ts"
import { SettingsPage } from "./pages/SettingsPage.ts"
import { TemplatePage } from "./pages/TemplatePage.ts"
import { TemplatesPage } from "./pages/TemplatesPage.ts"
import { AppRoute } from "./routes.ts"

const Arrive = Command.make("Arrive", { args: { page: Schema.Literals(["app", "other"]) } }, ({ page }) => Effect.sync(() => arrivedAt(page)))

const AppMessage = UiSchema.TaggedEnum({ ChangedRoute: { route: AppRoute } })

export const App = Html.component({
  name: "App",
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route }),
  update: { ChangedRoute: ($, { route }) => $.evolve({ route: () => route }).run(Arrive.make({ page: route._tag === "Room" ? "app" : "other" }).pipe(Command.asNoop)) },
  subscriptions: ({ model }) => [Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route }))],
  view: (h, { route }) =>
    AppRoute.match(route, {
      Home: () => LandingPage(h, { key: "landing" }),
      Dashboard: () => DashboardPage(h, { key: "dashboard" }),
      Plan: () => PlanPage(h, { key: "plan" }),
      Settings: () => SettingsPage(h, { key: "settings" }),
      Room: ({ params }) => RoomPage(h, { key: params.slug, props: { slug: params.slug } }),
      Templates: () => TemplatesPage(h, { key: "templates" }),
      Template: ({ params }) => TemplatePage(h, { key: `t/${params.slug}`, props: { slug: params.slug } }),
      BrandKit: () => BrandKitPage(h, { key: "brandkit" }),
      Connected: () => ConnectedPage(h, { key: "connected" }),
      Link: () => LinkPage(h, { key: "link" }),
      NotFound: () => Nothing(h, { text: COPY.site.notFound, action: COPY.site.makeNew })
    })
})
