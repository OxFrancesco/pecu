import { Route } from "@effect/ui"
import { Schema } from "effect"

export const AppRoute = Route.union({
  Home: Route.make("/"),
  /** Where apps are made, and where someone's own apps are. */
  Dashboard: Route.make("/dashboard"),
  /** What someone pays, and what their account shows. */
  Plan: Route.make("/plan"),
  Settings: Route.make("/settings"),
  Room: Route.make("/a/:slug", { params: { slug: Schema.String } }),
  /** Apps to start from, and one of them. */
  Templates: Route.make("/templates"),
  Template: Route.make("/t/:slug", { params: { slug: Schema.String } }),
  /** Logos, banners and words for whoever writes about Pecu. */
  BrandKit: Route.make("/brandkit"),
  /** Where people come back to from Google, and from the email about a reminder. */
  Connected: Route.make("/connected"),
  /** Where the link in a sign-in email goes. */
  Link: Route.make("/in"),
  NotFound: Route.make("/*")
})
