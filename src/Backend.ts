import * as Sentry from "@sentry/browser"
import { ConvexClient } from "convex/browser"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import { Context, Effect, Layer, Queue, Schema, Stream } from "effect"

/** A failed request, with words for the person using the site. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

const refusal = (error: unknown): Refused => {
  if (error instanceof ConvexError && typeof error.data === "string") return new Refused({ reason: error.data })
  // Convex quotes the arguments it refused, which are what someone typed: only the kind of failure is reported.
  Sentry.captureException(new Error(`Convex: ${/\b[A-Z]\w*Error\b/.exec(String(error))?.[0] ?? "request failed"}`))
  return new Refused({ reason: "That didn't go through. Try again." })
}

type Query = FunctionReference<"query">
type Mutation = FunctionReference<"mutation">

export class Backend extends Context.Service<Backend, {
  readonly watch: <Q extends Query>(query: Q, args: FunctionArgs<Q>) => Stream.Stream<FunctionReturnType<Q>>
  readonly onUpdate: <Q extends Query>(query: Q, args: FunctionArgs<Q>, use: (value: FunctionReturnType<Q>) => void) => () => void
  readonly mutate: <M extends Mutation>(mutation: M, args: FunctionArgs<M>) => Effect.Effect<FunctionReturnType<M>, Refused>
}>()("poof/Backend") {
  static readonly layer = Layer.sync(this, () => {
    const client = new ConvexClient(import.meta.env.VITE_CONVEX_URL as string)
    const onUpdate = (query: Query, args: any, use: (value: any) => void) =>
      client.onUpdate(query, args, use, () => Sentry.captureException(new Error("Convex: a query failed")))
    return Backend.of({
      onUpdate: onUpdate as never,
      watch: ((query: Query, args: any) =>
        Stream.callback<any>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => onUpdate(query, args, (value) => Queue.offerUnsafe(queue, value))),
            (stop) => Effect.sync(() => stop())
          )
        )) as never,
      mutate: ((mutation: Mutation, args: any) =>
        Effect.tryPromise({ try: () => client.mutation(mutation, args), catch: refusal })) as never
    })
  })
}
