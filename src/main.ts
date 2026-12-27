import * as Sentry from "@sentry/browser"
import { Router } from "@effect/ui"
import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Cause, Effect, Layer } from "effect"
import { App } from "./App.ts"
import { Backend } from "./Backend.ts"
import { artOf } from "../shared/art.ts"
import { loadPicture } from "./card.ts"
import { deviceKey, keptApps } from "./device.ts"
import { AppRoute } from "./routes.ts"
import "./styles.css"

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN as string | undefined,
  environment: (import.meta.env.VITE_PECU_ENV as string | undefined) ?? "development",
  // Requests carry what people typed and this device's key. None of that goes to Sentry.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    stackFrameVariables: false,
    genAI: { inputs: false, outputs: false }
  },
  // An app's address is its key, and so is this device's. Neither goes to Sentry, nor what was clicked or typed on the way.
  beforeBreadcrumb: () => null,
  beforeSend: (event) => {
    const scrub = (text: string) => text.replace(/\/([at])\/[^/?#"'\s]+/g, "/$1/:slug").replace(/([?&](?:paid|code|remind|key|connected_account_id)=)[^&#"'\s]+/g, "$1:hidden").replaceAll(deviceKey, ":key").slice(0, 400)
    if (event.request?.url !== undefined) event.request.url = scrub(event.request.url)
    if (event.transaction !== undefined) event.transaction = scrub(event.transaction)
    for (const one of event.exception?.values ?? []) if (one.value !== undefined) one.value = scrub(one.value)
    return event
  }
})

// A payment that began when apps were still made at "/" comes back there.
if (globalThis.location.pathname === "/" && new URLSearchParams(globalThis.location.search).has("paid")) history.replaceState(history.state, "", `/dashboard${globalThis.location.search}`)

// Pictures this device doesn't have yet are asked for at once, not after everything else has asked its questions.
if (globalThis.location.pathname === "/dashboard") {
  for (const { art } of (keptApps() ?? []) as ReadonlyArray<{ readonly art?: string | null }>) if (typeof art === "string" && artOf(art) !== null) void loadPicture(art)
}

const Main = BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("root")!).pipe(
  Layer.provide([BrowserRouter.layer({ routes: AppRoute }), Backend.layer])
)

Layer.launch(Main).pipe(
  Effect.tapCause((cause) => Effect.sync(() => Sentry.captureException(new Error(`The page stopped: ${Cause.squash(cause) instanceof Error ? (Cause.squash(cause) as Error).name : "unknown"}`)))),
  Effect.runFork
)
