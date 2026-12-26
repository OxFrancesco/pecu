import { Effect, Queue, Stream } from "effect"

/**
 * A generated app runs in a sandboxed frame with no network. This is its only way out: rows and people come in from the
 * page around it, and writes and crashes go back.
 */
export interface Person {
  readonly id: string
  readonly name: string
}

export interface RawRow {
  readonly id: string
  readonly table: string
  readonly data: Record<string, unknown>
  readonly by: string
  readonly byName: string
  readonly at: number
}

export interface RoomState {
  readonly me: Person & { readonly host: boolean }
  readonly people: ReadonlyArray<Person>
  readonly rows: ReadonlyArray<RawRow>
}

export type Op =
  | { readonly kind: "set"; readonly table: string; readonly id: string; readonly data: Record<string, unknown> }
  | { readonly kind: "patch"; readonly table: string; readonly id: string; readonly data: Record<string, unknown> }
  | { readonly kind: "remove"; readonly table: string; readonly id: string }

/** One open phone. A person with two of them open is there twice. The first in the list has been there longest. */
export interface Online {
  readonly connection: string
  readonly id: string
}
interface Live {
  readonly online: (list: ReadonlyArray<Online>, self: string) => void
  readonly heard: (data: unknown, from: string) => void
  /** The line went down. `online` is said again when it is back. */
  readonly offline: () => void
}
const lives = new Set<Live>()
let lastOnline: { readonly list: ReadonlyArray<Online>; readonly self: string } | undefined

let server: RoomState | undefined
let shown: RoomState | undefined
let nextWrite = 0
const inFlight = new Map<number, { readonly op: Op; readonly at: number }>()
const listeners = new Set<() => void>()

const post = (message: Record<string, unknown>) => globalThis.parent.postMessage({ pecu: 1, ...message }, "*")

const applyOp = (rows: ReadonlyArray<RawRow>, { at: when, op }: { readonly op: Op; readonly at: number }, me: Person): ReadonlyArray<RawRow> => {
  const index = rows.findIndex((row) => row.id === op.id)
  const current = rows[index]
  if (op.kind === "remove") return index < 0 ? rows : rows.filter((row) => row.id !== op.id)
  if (current === undefined) {
    return op.kind === "patch"
      ? rows
      : [...rows, { id: op.id, table: op.table, data: op.data, by: me.id, byName: me.name, at: when }]
  }
  const next = { ...current, data: op.kind === "set" ? op.data : { ...current.data, ...op.data } }
  return rows.map((row, at) => at === index ? next : row)
}

const refresh = () => {
  if (server === undefined) return
  const base = server
  shown = { ...base, rows: [...inFlight.values()].reduce((rows, op) => applyOp(rows, op, base.me), base.rows) }
  for (const listener of listeners) listener()
}

globalThis.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== globalThis.parent) return
  const message = event.data
  if (message?.pecu !== 1) return
  if (message.type === "state") {
    server = message.state as RoomState
    // Writes that are in these rows already, so this phone's guess at them doesn't cover a newer one from someone else.
    for (const id of (message.written ?? []) as ReadonlyArray<number>) inFlight.delete(id)
    refresh()
  } else if (message.type === "written") {
    inFlight.delete(message.id as number)
    refresh()
  } else if (message.type === "picture") {
    const waiting = pictures.get(message.name as string)
    waiting?.give(message.bytes instanceof Uint8Array ? message.bytes : null)
  } else if (message.type === "answer") {
    const waiting = asked.get(message.id as number)
    asked.delete(message.id as number)
    waiting?.((message.answer ?? { ok: false, why: "" }) as Answer)
  } else if (message.type === "online") {
    lastOnline = { list: message.list as ReadonlyArray<Online>, self: String(message.self) }
    for (const one of lives) one.online(lastOnline.list, lastOnline.self)
  } else if (message.type === "offline") {
    lastOnline = undefined
    for (const one of lives) one.offline()
  } else if (message.type === "heard") {
    for (const one of lives) one.heard(message.data, String(message.from))
  } else if (message.type === "theme") {
    document.documentElement.classList.toggle("dark", message.dark === true)
  }
})

/** Who is here and what they do, for what moves too fast to be saved. Nothing said here is kept. */
export const live = (listener: Live): () => void => {
  lives.add(listener)
  if (lastOnline === undefined) post({ type: "live" })
  else listener.online(lastOnline.list, lastOnline.self)
  return () => {
    lives.delete(listener)
    if (lives.size > 0) return
    // Nothing here is live any more, so this phone gives up its place on the line.
    lastOnline = undefined
    post({ type: "hush" })
  }
}
/** To everyone else who has it open, or to one connection. */
export const cast = (data: unknown, to?: string) => post({ type: "cast", data, ...(to === undefined ? {} : { to }) })
export const room = (): RoomState | undefined => shown

const pictures = new Map<string, { readonly promise: Promise<Uint8Array | null>; readonly give: (bytes: Uint8Array | null) => void }>()
/** Asks the page around the app for one of its pictures. Null when it has none by that name. */
export const picture = (name: string): Promise<Uint8Array | null> => {
  const known = pictures.get(name)
  if (known !== undefined) return known.promise
  let give: (bytes: Uint8Array | null) => void = () => undefined
  const promise = new Promise<Uint8Array | null>((resolve) => { give = resolve })
  pictures.set(name, { promise, give })
  post({ type: "picture", name })
  return promise
}

/** What came of something the app asked Pecu for. `why` is a sentence for the person, or "" when they changed their mind. */
export type Answer = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly why: string }
let nextAsk = 0
const asked = new Map<number, (answer: Answer) => void>()
/** Asks the page around the app to do something the app can't: look something up, or do it in someone's own account. */
export const ask = (what: string, input: unknown): Promise<Answer> =>
  new Promise((resolve) => {
    const id = nextAsk++
    asked.set(id, resolve)
    post({ type: "ask", id, what, input })
  })
export const askFor = (what: string, input: unknown): Effect.Effect<Answer> => Effect.promise(() => ask(what, input))

/** The current value of `select`, then each change to it. */
export const changes = <A>(select: (state: RoomState) => A): Stream.Stream<A> =>
  Stream.callback<A>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const send = () => {
          if (shown !== undefined) Queue.offerUnsafe(queue, select(shown))
        }
        listeners.add(send)
        send()
        return send
      }),
      (send) => Effect.sync(() => listeners.delete(send))
    )
  )

export const write = (op: Op): Effect.Effect<void> =>
  Effect.sync(() => {
    const id = nextWrite++
    inFlight.set(id, { op, at: Date.now() })
    refresh()
    post({ type: "write", id, op })
  })

export const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("")

let reported = 0
export const reportCrash = (error: unknown) => {
  if (reported++ > 4) return
  const failure = error instanceof Error ? error : new Error(typeof error === "string" ? error : JSON.stringify(error))
  post({ type: "crash", message: failure.message.slice(0, 500), stack: (failure.stack ?? "").slice(0, 3000) })
}

/** Tells the page around the frame that this app is listening, and waits for the first state. */
export const ready: Effect.Effect<RoomState> = Effect.callback<RoomState>((resume) => {
  const check = () => {
    if (shown === undefined) return
    listeners.delete(check)
    resume(Effect.succeed(shown))
  }
  listeners.add(check)
  post({ type: "ready" })
  check()
})

export const shownNow = () => post({ type: "shown" })
