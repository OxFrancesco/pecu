import { Schema } from "effect"

// What Convex and the worker that makes apps (loop/) say to each other. Convex keeps the apps, the accounts and the credits. The
// worker only makes one version of one app, remembers how far it is, and forgets everything once it has handed it over.
// Both directions carry `authorization: Bearer <PECU_LOOP_SECRET>`, and either side may say the same thing twice.

/** Convex posts this to `${PECU_LOOP_URL}/build`. A 202 means it is written down: from then on the worker finishes it, whatever stops halfway. */
export const Job = Schema.Struct({
  appId: Schema.String,
  changeId: Schema.NullOr(Schema.String),
  /** Counts up for each app. With `appId` it names the job: the same one posted again starts nothing new. */
  build: Schema.Number,
  request: Schema.String,
  /** An app that didn't work the first time keeps the name it has, so only an empty one is named. */
  title: Schema.String,
  source: Schema.NullOr(Schema.String),
  change: Schema.NullOr(Schema.String),
  rows: Schema.Array(Schema.Unknown),
  /** The moment, in milliseconds, after which nobody waits for it any more. */
  until: Schema.Number
})
export interface Job extends Schema.Schema.Type<typeof Job> {}

const about = { appId: Schema.String, changeId: Schema.NullOr(Schema.String), build: Schema.Number }

/** The worker posts these to `${CONVEX_SITE}/api/loop`. */
export const News = Schema.Union([
  Schema.Struct({ ...about, type: Schema.Literal("step"), step: Schema.Literals(["writing", "testing", "fixing"]), title: Schema.NullOr(Schema.String) }),
  Schema.Struct({ ...about, type: Schema.Literal("written"), written: Schema.Number }),
  Schema.Struct({ ...about, type: Schema.Literal("name"), title: Schema.String, art: Schema.String }),
  /** The last word on a build, and the only one with what it cost, in dollars. It counts once, however often it comes. */
  Schema.Struct({
    ...about,
    type: Schema.Literal("end"),
    cost: Schema.Number,
    /** Null when nothing works, or when nobody wanted it any more. */
    made: Schema.NullOr(Schema.Struct({
      title: Schema.NullOr(Schema.String), source: Schema.String, js: Schema.String, css: Schema.String,
      /** A JPEG in base64. */
      screenshot: Schema.NullOr(Schema.String)
    }))
  })
])
export type News = Schema.Schema.Type<typeof News>

/** What Convex answers to each of them. When it is not wanted, the worker stops, sends `end` with what it cost, and forgets it. */
export const Heard = Schema.Struct({ wanted: Schema.Boolean })
export interface Heard extends Schema.Schema.Type<typeof Heard> {}
