import * as Sentry from "@sentry/browser"
import { Mount } from "@effect/ui"
import { Effect, Queue, Schedule, Schema, Stream } from "effect"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { artFile, artOf } from "../shared/art.ts"
import { addressIn, type Ask, readAsk } from "../shared/ask.ts"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"
import { type Answer, keepAnswer } from "./asks.ts"
import { Backend, Refused } from "./Backend.ts"
import { deviceKey } from "./device.ts"
import { openLive } from "./live.ts"
import { RUNTIME_VERSION } from "./runtime.gen.ts"
import { openUp } from "./wipe.ts"

let assets: Promise<readonly [string, string]> | undefined
const text = async (path: string) => {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`${path} answered ${response.status}`)
  return response.text()
}
/** The script and fonts every app shares. Fetched once, and early, while the first app is still being written. */
export const loadAssets = () =>
  assets ??= Promise.all([text(`/runtime/runtime.js?v=${RUNTIME_VERSION}`), text(`/runtime/runtime.css?v=${RUNTIME_VERSION}`)]).catch((error) => {
    assets = undefined
    throw error
  })

interface SavedRow { readonly id: string; readonly table: string; readonly data: Record<string, unknown>; readonly by: string; readonly byName: string; readonly at: number }
/** What the real room does with a write (convex/room.ts), for an app that is only tried out. */
const saveHere = (rows: ReadonlyArray<SavedRow>, op: any, me: { readonly id: string; readonly name: string }): ReadonlyArray<SavedRow> => {
  if (typeof op?.id !== "string" || typeof op.table !== "string") return rows
  if (op.kind === "remove") return rows.filter((row) => row.id !== op.id)
  if (typeof op.data !== "object" || op.data === null) return rows
  if (rows.some((row) => row.id === op.id)) return rows.map((row) => row.id === op.id ? { ...row, data: op.kind === "patch" ? { ...row.data, ...op.data } : op.data } : row)
  return op.kind === "set" && rows.length < 1000 ? [...rows, { id: op.id, table: op.table, data: op.data, by: me.id, byName: me.name, at: Date.now() }] : rows
}

const Me = Schema.Struct({ id: Schema.String, name: Schema.String, host: Schema.Boolean })

export type RunResult =
  | { readonly kind: "notSaved"; readonly reason: string }
  | { readonly kind: "crashed" }
  /** The app has drawn its first screen. Said once. */
  | { readonly kind: "shown" }
  /** The app wants something that the person has to agree to. `answerAsk` tells it what came of it. */
  | { readonly kind: "asked"; readonly id: number; readonly ask: Ask }
  /** It has a page read. That is a way out of the app, so its person sees which one. */
  | { readonly kind: "reading"; readonly site: string }

/**
 * Runs a generated app in a sandboxed frame inside `node`. The frame has no network and no access to this page: rows go in
 * and writes come out as messages. A new version loads behind the old one and takes its place once it has drawn.
 *
 * With `trial` there is no room behind it: one person tries it, and what they do stays in this tab until they leave.
 */
export const RunApp = Mount.makeStream(
  "RunApp",
  { args: { slug: Schema.String, version: Schema.Number, js: Schema.String, css: Schema.String, pass: Schema.NullOr(Schema.String), me: Me, trial: Schema.optionalKey(Schema.Boolean) } },
  (node: HTMLElement, first, changes) =>
    Stream.callback<RunResult, never, Backend>((queue) =>
      Effect.gen(function*() {
        const backend = yield* Backend
        const files = yield* Effect.tryPromise(loadAssets).pipe(Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }), Effect.option)
        if (files._tag === "None") {
          Queue.offerUnsafe(queue, { kind: "crashed" })
          return
        }
        const [runtimeJs, runtimeCss] = files.value
        let args = first
        let shared: { readonly people: ReadonlyArray<unknown>; readonly rows: ReadonlyArray<unknown> } | null = null
        let current: HTMLIFrameElement | undefined
        let loaded = 0
        let crashes = 0
        const dark = () => document.documentElement.classList.contains("dark")
        const send = (frame: HTMLIFrameElement, message: object) => frame.contentWindow?.postMessage({ pecu: 1, ...message }, "*")
        // Rows and the writes they already hold go together, a moment later, so an app never sees one without the other.
        const written = new WeakMap<HTMLIFrameElement, Array<number>>()
        const waiting = new Set<HTMLIFrameElement>()
        let fresh = false
        const sendState = (frame: HTMLIFrameElement) => {
          if (waiting.has(frame)) return
          waiting.add(frame)
          setTimeout(() => {
            waiting.delete(frame)
            if (shared === null) return
            // Right after asking anew these are still the rows from before, so a write isn't in them yet.
            send(frame, { type: "state", state: { me: args.me, ...shared }, written: fresh ? written.get(frame) ?? [] : [] })
            if (fresh) written.delete(frame)
          }, 0)
        }
        const frames = () => [...node.querySelectorAll("iframe")]
        // What everyone put in: with a pass it is one question for all of them. If the pass isn't taken, this phone asks for itself.
        let stopHearing = () => {}
        const hear = (pass: string | null) => {
          stopHearing()
          fresh = false
          if (args.trial === true) {
            shared = { people: [{ id: args.me.id, name: args.me.name }], rows: [] }
            fresh = true
            return
          }
          let on = true
          let alone: ReturnType<typeof setTimeout> | undefined
          const use = (state: typeof shared) => {
            if (!on) return
            fresh = true
            shared = state
            frames().forEach(sendState)
          }
          const stop = pass === null
            ? backend.onUpdate(api.room.state, { slug: args.slug, key: deviceKey }, use)
            : backend.onUpdate(api.room.shared, { slug: args.slug, pass }, (state) => {
              clearTimeout(alone)
              // Mostly the app is gone, or a new pass is a moment behind.
              if (state === null) alone = setTimeout(() => { if (on) hear(null) }, 150)
              else use(state)
            })
          stopHearing = () => {
            on = false
            clearTimeout(alone)
            stop()
          }
        }
        // Opened by the first app that has something live in it.
        let line: ReturnType<typeof openLive> | undefined
        let online: object | null = null
        /** Versions of the app that have something live in them. */
        const speaking = new WeakSet<HTMLIFrameElement>()
        const hush = () => {
          line?.close()
          line = undefined
          online = null
        }

        /** What an app can look up without anyone having to agree: nothing here touches an account. */
        const quiet = (what: string, input: any): Effect.Effect<unknown, Refused> | null => {
          const who = { slug: args.slug, key: deviceKey }
          if (what === "link") return backend.act(api.links.read, { ...who, url: String(input?.url ?? "").slice(0, 2200), find: String(input?.find ?? "").slice(0, 300) })
          if (what === "places") return backend.act(api.links.places, { ...who, text: String(input?.text ?? "").slice(0, 200), near: String(input?.near ?? "").slice(0, 200) })
          if (what === "photo") return input?.bytes instanceof Uint8Array ? backend.act(api.photos.add, { ...who, bytes: input.bytes.slice().buffer }) : null
          if (what !== "photoFile") return null
          return backend.once(api.photos.url, { ...who, photo: String(input?.photo ?? "").slice(0, 100) }).pipe(Effect.flatMap((url) => Effect.tryPromise({
            try: async () => {
              const file = url === null ? null : await fetch(url)
              if (file?.ok !== true) throw new Error("no photo")
              return new Uint8Array(await file.arrayBuffer())
            },
            catch: () => new Refused({ reason: "" })
          })))
        }
        /** One page at a time, so that the line about each can be seen. */
        let reading: Promise<unknown> = Promise.resolve()
        const onAsk = (frame: HTMLIFrameElement, id: number, what: string, input: unknown) => {
          const answer = (said: Answer) => send(frame, { type: "answer", id, answer: said })
          // A new version that still loads behind this one may only fetch the photos it shows.
          if (frame !== current && current !== undefined && what !== "photoFile") return answer({ ok: false, why: "" })
          if (args.trial === true) return answer({ ok: false, why: COPY.templates.notHere })
          const work = quiet(what, input)
          const url = what === "link" ? addressIn(String((input as { url?: unknown } | null)?.url ?? "")) : null
          if (work !== null) {
            const doing = work.pipe(Effect.match({ onSuccess: (value) => answer({ ok: true, value }), onFailure: ({ reason }) => answer({ ok: false, why: reason }) }))
            if (url === null) return void Effect.runFork(doing)
            reading = reading.then(async () => {
              Queue.offerUnsafe(queue, { kind: "reading", site: new URL(url).hostname.replace(/^www\./, "") })
              await Promise.all([Effect.runPromise(doing), new Promise((resolve) => setTimeout(resolve, 1500))])
            }).catch(() => undefined)
            return
          }
          const ask = readAsk(what, input)
          if (ask === null) return answer({ ok: false, why: "" })
          Queue.offerUnsafe(queue, { kind: "asked", id: keepAnswer(answer), ask })
        }

        const load = () => {
          loaded = args.version
          for (const frame of frames()) if (frame !== current) frame.remove()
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
          setTimeout(() => {
            if (current === undefined && frame.isConnected) Queue.offerUnsafe(queue, { kind: "crashed" })
          }, 12_000)
        }

        const onMessage = (event: MessageEvent) => {
          const frame = frames().find((candidate) => candidate.contentWindow === event.source)
          const message = event.data
          if (frame === undefined || message?.pecu !== 1) return
          if (message.type === "ready") sendState(frame)
          else if (message.type === "shown") {
            // The new version fades in over the old one, which leaves once it is covered.
            delete frame.dataset.waiting
            const old = current
            current = frame
            // The version before had a game and this one doesn't.
            if (line !== undefined && !speaking.has(frame)) hush()
            if (old === undefined) {
              // The card is still over the app. It breaks into dots, and the page takes it away underneath them.
              const over = document.getElementById("lobby")
              if (over !== null) openUp(over)
              Queue.offerUnsafe(queue, { kind: "shown" })
            }
            if (old !== undefined && old !== frame) setTimeout(() => old.remove(), 260)
          } else if (message.type === "picture") {
            // The app can't fetch, so its pictures come from here. Only ours, by name.
            const name = artOf(String(message.name))
            const loading = name === null ? Promise.resolve(null) : fetch(artFile(name)).then((response) => response.ok ? response.arrayBuffer() : null, () => null)
            void loading.then((bytes) => send(frame, { type: "picture", name: message.name, bytes: bytes === null ? null : new Uint8Array(bytes) }))
          } else if (message.type === "ask") {
            if (typeof message.id === "number" && typeof message.what === "string") onAsk(frame, message.id, message.what, message.input)
          } else if (message.type === "live") {
            speaking.add(frame)
            if (args.trial === true) return send(frame, { type: "online", list: [{ connection: "here", id: args.me.id }], self: "here" })
            if (online !== null) send(frame, online)
            line ??= openLive({
              ticket: () => Effect.runPromise(backend.mutate(api.room.liveTicket, { slug: args.slug, key: deviceKey })),
              onMessage: (said) => {
                const passed = said.t === "offline" ? { type: "offline" } : said.t === "online" ? { type: "online", list: said.list, self: said.self } : { type: "heard", from: said.from, data: said.data }
                if (said.t === "online") online = passed
                else if (said.t === "offline") online = null
                for (const one of frames()) send(one, passed)
              }
            })
          } else if (message.type === "hush") {
            if (frame === current) hush()
          } else if (message.type === "cast") {
            // Only the app people see speaks. A new version that is still loading behind it listens.
            if (frame === current) line?.cast(message.data, typeof message.to === "string" ? message.to : undefined)
          } else if (message.type === "write" && args.trial === true) {
            if (shared !== null) shared = { ...shared, rows: saveHere(shared.rows as ReadonlyArray<SavedRow>, message.op, args.me) }
            written.set(frame, [...(written.get(frame) ?? []), message.id])
            sendState(frame)
          } else if (message.type === "write") {
            Effect.runFork(backend.mutate(api.room.write, { slug: args.slug, key: deviceKey, op: message.op }).pipe(
              Effect.catch(({ reason }) => Effect.sync(() => void Queue.offerUnsafe(queue, { kind: "notSaved", reason }))),
              // The new rows are already here by now, so the app can drop its own guess at them.
              Effect.andThen(Effect.sync(() => {
                written.set(frame, [...(written.get(frame) ?? []), message.id])
                sendState(frame)
              }))
            ))
          } else if (message.type === "crash") {
            Queue.offerUnsafe(queue, { kind: "crashed" })
            // A phone whose app broke must not go on as the one that runs everybody's game.
            if (frame === current || current === undefined) hush()
            // The app is not ours, so what it says is capped, and anything in quotes may be something a person typed.
            if (++crashes > 3) return
            const error = new Error(String(message.message).split("\n")[0]!.replace(/(["'`]).*?\1/g, "$1…$1").slice(0, 160))
            error.name = "GeneratedAppCrash"
            error.stack = String(message.stack).split("\n").filter((line) => /^\s*at /.test(line)).slice(0, 8).join("\n").slice(0, 1200)
            Sentry.captureException(error, { tags: { where: "generated-app", version: String(args.version) } })
          }
        }

        const themes = new MutationObserver(() => frames().forEach((frame) => send(frame, { type: "theme", dark: dark() })))
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            globalThis.addEventListener("message", onMessage)
            themes.observe(document.documentElement, { attributeFilter: ["class"] })
            hear(args.pass)
          }),
          () =>
            Effect.sync(() => {
              stopHearing()
              line?.close()
              themes.disconnect()
              globalThis.removeEventListener("message", onMessage)
              node.replaceChildren()
            })
        )
        yield* changes.pipe(
          Stream.runForEach((latest) =>
            Effect.sync(() => {
              const { pass } = args
              args = latest
              if (latest.pass !== pass) hear(latest.pass)
              if (latest.version !== loaded) load()
              else frames().forEach(sendState)
            })
          )
        )
      })
    )
)
