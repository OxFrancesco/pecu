import { Command, Query, Subscription } from "@effect/ui"
import { BrowserHost } from "@effect/ui/html"
import { Cause, Effect, Layer, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import * as Bridge from "./bridge.ts"
import { listenToFingers } from "./touch.ts"

// Everything a generated app may import. The builder refuses any other module.
export { Command, Subscription, UiSchema, UiStruct } from "@effect/ui"
export { Html, HtmlSubscription } from "@effect/ui/html"
export { Array as Arr, Effect, Option, Schema, Stream } from "effect"
export {
  AddBar, Avatar, Badge, Bar, Button, Card, Check, Choice, Form, IconButton, List, Num, Page, Row, Section, SelectField, Sheet, Stat, Stepper, Tabs,
  TextArea, TextField, Toggle
} from "./kit.ts"
export type { ButtonOptions, PickOption } from "./kit.ts"
export { DateField, dayText, TimeField } from "./dates.ts"
export { Empty } from "./empty.ts"
export { Top } from "./top.ts"
export { Photo, PhotoButton, PhotoGrid } from "./photos.ts"
export { addToCalendar, Busy, findPlaces, LinkPage, openPlace, Place, readLink, remindMe, savePhotos, sendToSplitwise, whenBusy } from "./asks.ts"
export { game } from "./game.ts"
export type { Colour, Draw, Finger, GameOptions, GameResult, GameWords, Look, Moment } from "./game.ts"
export { Icon, type IconName } from "./icons.ts"
export type { Person } from "./bridge.ts"

const layers: Array<Layer.Layer<any>> = []

const Write = Command.make("Write", { args: { op: Schema.Any } }, ({ op }) => Bridge.write(op as Bridge.Op))
const send = (op: Bridge.Op) => Write.make({ op }).pipe(Command.asNoop)

/**
 * A table everyone in the app shares, live. Each row is your fields plus `id`, `by` (a person's id), `byName` and `at`
 * (milliseconds).
 */
export const table = <const Name extends string, const Fields extends Schema.Struct.Fields>(name: Name, fields: Fields) => {
  const Data = Schema.Struct(fields)
  type Data = (typeof Data)["Type"]
  type Row = Data & { readonly id: string; readonly by: string; readonly byName: string; readonly at: number }
  const decode = Schema.decodeUnknownOption(Data as unknown as Schema.Codec<Data, unknown>)
  const encode = Schema.encodeUnknownSync(Data as unknown as Schema.Codec<Data, Record<string, unknown>>)
  const seen = new WeakMap<object, Row>()
  const toRow = (raw: Bridge.RawRow): Option.Option<Row> => {
    const known = seen.get(raw)
    if (known !== undefined) return Option.some(known)
    return Option.map(decode(raw.data), (data) => {
      const row = { ...(data as object), id: raw.id, by: raw.by, byName: raw.byName, at: raw.at } as Row
      seen.set(raw, row)
      return row
    })
  }

  class Rows extends Query.StreamService<Rows>()(`rows/${name}` as string, { success: Schema.Any }) {}
  layers.push(Rows.toLayer(() =>
    Bridge.changes((state) => state.rows.filter((row) => row.table === name).flatMap((raw) => Option.toArray(toRow(raw))))
  ) as Layer.Layer<any>)

  return {
    /** Put this in a component's `queries`: `queries: { items: Items.live }`. */
    live: { query: Rows, args: () => ({}) },
    /** The rows of `h.queries.items` or `$.queries.items`, oldest first. */
    rows: (result: unknown): ReadonlyArray<Row> => {
      const loaded = result as AsyncResult.AsyncResult<ReadonlyArray<Row>, never>
      return AsyncResult.isSuccess(loaded) ? loaded.value : []
    },
    /** Adds a row with a new id. */
    add: (data: Data) => send({ kind: "set", table: name, id: `${name}:${Bridge.newId()}`, data: encode(data) }),
    /** Adds or replaces the one row for `key`, such as one vote per person: `Votes.put(me.id, {...})`. */
    put: (key: string, data: Data) => send({ kind: "set", table: name, id: `${name}:${key}`, data: encode(data) }),
    /** Changes some fields of a row. */
    update: (id: string, data: Partial<Data>) =>
      send({ kind: "patch", table: name, id, data: data as Record<string, unknown> }),
    remove: (id: string) => send({ kind: "remove", table: name, id }),
    /** The id of the row that `put` keeps for `key`. */
    idOf: (key: string) => `${name}:${key}`
  }
}

export interface Me extends Bridge.Person {
  /** True for the person who made this app. */
  readonly host: boolean
}

class MeQuery extends Query.StreamService<MeQuery>()("pecu/Me", { success: Schema.Any }) {}
class PeopleQuery extends Query.StreamService<PeopleQuery>()("pecu/People", { success: Schema.Any }) {}
layers.push(
  MeQuery.toLayer(() => Bridge.changes((state) => state.me)) as Layer.Layer<any>,
  PeopleQuery.toLayer(() => Bridge.changes((state) => state.people)) as Layer.Layer<any>
)

const valueOr = <A>(result: unknown, fallback: A): A => {
  const loaded = result as AsyncResult.AsyncResult<A, never>
  return AsyncResult.isSuccess(loaded) ? loaded.value : fallback
}

/** The person using this device: `queries: { me: Me.live }`, then `Me.of(h.queries.me)`. */
export const Me = {
  live: { query: MeQuery, args: () => ({}) },
  of: (result: unknown): Me => valueOr<Me>(result, { id: "", name: "", host: false })
}

/** Everyone who joined: `queries: { people: People.live }`, then `People.of(h.queries.people)`. */
export const People = {
  live: { query: PeopleQuery, args: () => ({}) },
  of: (result: unknown): ReadonlyArray<Bridge.Person> => valueOr<ReadonlyArray<Bridge.Person>>(result, [])
}

/** Sends a message every `seconds`, with the time in milliseconds. List it in `subscriptions` while it is needed. */
export const every = <M>(seconds: number, toMessage: (now: number) => M) =>
  Subscription.make("every", seconds, () =>
    Stream.tick(`${seconds} seconds`).pipe(Stream.map(() => toMessage(Date.now()))))

export const money = (amount: number, currency = "EUR"): string =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number.isFinite(amount) ? amount : 0)

/** Reads a number a person typed, with a comma or a point. Gives 0 for anything else. */
export const toNumber = (text: string): number => {
  const value = Number.parseFloat(text.replace(/[^\d.,-]/g, "").replace(",", "."))
  return Number.isFinite(value) ? value : 0
}

/** Called by the page around the app, never by the app. */
export const start = (app: unknown) => {
  globalThis.addEventListener("error", (event) => {
    const { error, message } = event as ErrorEvent
    // A browser says this when a size changes twice in one frame. Nothing is wrong then.
    if (!String(message).startsWith("ResizeObserver loop")) Bridge.reportCrash(error ?? message)
  })
  globalThis.addEventListener("unhandledrejection", (event) => Bridge.reportCrash((event as PromiseRejectionEvent).reason))
  listenToFingers()
  const container = document.getElementById("app")!
  const provided = layers.reduce((all, layer) => Layer.merge(all, layer), Layer.empty as Layer.Layer<any>)
  Effect.gen(function*() {
    yield* Bridge.ready
    yield* Layer.launch(
      (BrowserHost.mount(app as never, {} as never, container) as Layer.Layer<never, never, any>).pipe(
        Layer.tap(() => Effect.sync(() => {
          Bridge.shownNow()
          // Rows that arrive from now on may move; the ones that were here when it opened never do.
          setTimeout(() => document.documentElement.dataset.settled = "", 600)
        })),
        Layer.provide(provided)
      ) as Layer.Layer<never>
    )
  }).pipe(
    Effect.catchCause((cause) => Effect.sync(() => Bridge.reportCrash(Cause.squash(cause)))),
    Effect.runFork
  )
}
