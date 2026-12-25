import { Query } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { COPY } from "../../shared/copy.ts"
import { PLANS } from "../../shared/plan.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { AppRoute } from "../routes.ts"

const Credits = Schema.Struct({ left: Schema.Number, total: Schema.Number, resets: Schema.Number })
type Credits = typeof Credits.Type

/** What is left this month for making and changing apps, with an account or without. Asked only where that matters. */
export class MyCredits extends Query.StreamService<MyCredits>()("parts/MyCredits", { args: { wanted: Schema.Boolean }, success: Schema.NullOr(Credits) }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ wanted }) => wanted ? backend.watch(api.credits.mine, { key: deviceKey }) as Stream.Stream<Credits | null> : Stream.succeed(null)
  }))
}
type Result = AsyncResult.AsyncResult<Credits | null, unknown>
export const creditsIn = (result: Result): Credits | null => AsyncResult.isSuccess(result) ? result.value : null
/** The server refuses it too; this says so before anyone has typed anything. */
export const isOut = (result: Result): boolean => creditsIn(result)?.left === 0

const MOST = Math.max(...PLANS.map((plan) => plan.credits))
/** Says when there are more, and where to get them now, unless they have the largest plan already. */
export const OutLine = <M>(h: Html.H<M>, options: { readonly result: Result; readonly className?: string }) => {
  const credits = creditsIn(options.result)
  return credits !== null && credits.left === 0 && h.p.key("out").attr("role", "status").class("text-sm text-pretty", options.className ?? "").children(
    COPY.credits.out(credits.resets),
    credits.total < MOST && " ",
    credits.total < MOST && h.a.attr("href", AppRoute.Plan.href()).class("font-medium underline underline-offset-4").children(COPY.credits.more)
  )
}
