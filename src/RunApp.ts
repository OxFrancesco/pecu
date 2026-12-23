import * as Sentry from "@sentry/browser"
import { Mount } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { api } from "../convex/_generated/api"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"
import { Backend } from "./Backend.ts"
import { deviceKey } from "./device.ts"

let assets: Promise<readonly [string, string]> | undefined
const text = async (path: string) => {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`${path} answered ${response.status}`)
  return response.text()
}
/** The script and fonts every app shares. Fetched once, and early, while the first app is still being written. */
export const loadAssets = () =>
  assets ??= Promise.all([text("/runtime/runtime.js"), text("/runtime/runtime.css")]).catch((error) => {
    assets = undefined
    throw error
  })

const Me = Schema.Struct({ id: Schema.String, name: Schema.String, host: Schema.Boolean })

export type RunResult =
  | { readonly kind: "notSaved"; readonly reason: string }
  | { readonly kind: "crashed"; readonly message: string }

/**
 * Runs a generated app in a sandboxed frame inside `node`. The frame has no network and no access to this page: rows go in
 * and writes come out as messages. A new version loads behind the old one and takes its place once it has drawn.
 */
export const RunApp = Mount.makeStream(
  "RunApp",
  { args: { slug: Schema.String, version: Schema.Number, js: Schema.String, css: Schema.String, me: Me } },
  (node: HTMLElement, first, changes) =>
    Stream.callback<RunResult, never, Backend>((queue) =>
      Effect.gen(function*() {
        const backend = yield* Backend
        const [runtimeJs, runtimeCss] = yield* Effect.promise(loadAssets)
        let args = first
        let shared: { readonly people: ReadonlyArray<unknown>; readonly rows: ReadonlyArray<unknown> } | null = null
        let current: HTMLIFrameElement | undefined
        let loaded = 0
        const dark = () => document.documentElement.classList.contains("dark")
        const send = (frame: HTMLIFrameElement, message: object) => frame.contentWindow?.postMessage({ poof: 1, ...message }, "*")
        const sendState = (frame: HTMLIFrameElement) => {
          if (shared !== null) send(frame, { type: "state", state: { me: args.me, ...shared } })
        }
        const frames = () => [...node.querySelectorAll("iframe")]

        const load = () => {
          loaded = args.version
          for (const waiting of frames()) if (waiting !== current) waiting.remove()
          const frame = document.createElement("iframe")
          frame.setAttribute("sandbox", FRAME_SANDBOX)
          frame.title = "App"
          frame.dataset.waiting = ""
          let loads = 0
          // An app that sends its own frame somewhere else is put back.
          frame.addEventListener("load", () => {
            if (++loads > 1 && frame.isConnected) load()
          })
          frame.srcdoc = frameDocument({ runtimeJs, runtimeCss, js: args.js, css: args.css, dark: dark() })
          node.append(frame)
        }

        const onMessage = (event: MessageEvent) => {
          const frame = frames().find((candidate) => candidate.contentWindow === event.source)
          const message = event.data
          if (frame === undefined || message?.poof !== 1) return
          if (message.type === "ready") sendState(frame)
          else if (message.type === "shown") {
            delete frame.dataset.waiting
            if (current !== frame) current?.remove()
            current = frame
          } else if (message.type === "write") {
            Effect.runFork(backend.mutate(api.room.write, { slug: args.slug, key: deviceKey, op: message.op }).pipe(
              Effect.catch(({ reason }) => Effect.sync(() => void Queue.offerUnsafe(queue, { kind: "notSaved", reason }))),
              // The new rows are already here by now, so the app can drop its own guess at them.
              Effect.andThen(Effect.sync(() => send(frame, { type: "written", id: message.id })))
            ))
          } else if (message.type === "crash") {
            const error = new Error(String(message.message))
            error.name = "GeneratedAppCrash"
            error.stack = String(message.stack)
            Sentry.captureException(error, { tags: { where: "generated-app", version: String(args.version) } })
            Queue.offerUnsafe(queue, { kind: "crashed", message: String(message.message) })
          }
        }

        const themes = new MutationObserver(() => frames().forEach((frame) => send(frame, { type: "theme", dark: dark() })))
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            globalThis.addEventListener("message", onMessage)
            themes.observe(document.documentElement, { attributeFilter: ["class"] })
            return backend.onUpdate(api.room.state, { slug: args.slug, key: deviceKey }, (state) => {
              shared = state
              frames().forEach(sendState)
            })
          }),
          (stop) =>
            Effect.sync(() => {
              stop()
              themes.disconnect()
              globalThis.removeEventListener("message", onMessage)
              node.replaceChildren()
            })
        )
        yield* changes.pipe(
          Stream.runForEach((latest) =>
            Effect.sync(() => {
              args = latest
              if (latest.version !== loaded) load()
              else frames().forEach(sendState)
            })
          )
        )
      })
    )
)
