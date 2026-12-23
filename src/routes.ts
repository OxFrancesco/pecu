import { Route } from "@effect/ui"
import { Schema } from "effect"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Room: Route.make("/a/:slug", { params: { slug: Schema.String } }),
  NotFound: Route.make("/*")
})
