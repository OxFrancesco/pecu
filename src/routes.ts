import { Route } from "@effect/ui"
import { Schema } from "effect"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Room: Route.make("/a/:slug", { params: { slug: Schema.String } }),
  /** Where the link in a sign-in email goes. */
  Link: Route.make("/in"),
  NotFound: Route.make("/*")
})
