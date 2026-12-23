import * as Sentry from "@sentry/browser"
import { Router } from "@effect/ui"
import { BrowserHost, BrowserRouter } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App.ts"
import { Backend } from "./Backend.ts"
import { AppRoute } from "./routes.ts"
import "./styles.css"

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN as string | undefined,
  environment: import.meta.env.PROD ? "production" : "development",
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
  // An app's address is its key, so it never goes to Sentry.
  beforeSend: (event) => {
    if (event.request?.url !== undefined) event.request.url = event.request.url.replace(/\/a\/[^/?#]+/, "/a/:slug")
    return event
  },
  beforeBreadcrumb: (crumb) => crumb.category === "navigation" ? null : crumb
})

const Main = BrowserHost.mount(App, Router.props(AppRoute), document.getElementById("root")!).pipe(
  Layer.provide([BrowserRouter.layer({ routes: AppRoute }), Backend.layer])
)

Layer.launch(Main).pipe(
  Effect.tapCause((cause) => Effect.sync(() => Sentry.captureException(cause))),
  Effect.runFork
)
