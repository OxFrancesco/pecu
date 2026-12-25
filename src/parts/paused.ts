import { Query } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Backend } from "../Backend.ts"

/** Whether Pecu can't make or change apps right now. The server refuses it too; this says so before anyone has typed anything. */
export class Paused extends Query.StreamService<Paused>()("parts/Paused", { success: Schema.Boolean }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return () => backend.watch(api.apps.paused, {}) as Stream.Stream<boolean>
  }))
}
export const isPaused = (result: AsyncResult.AsyncResult<boolean, unknown>): boolean => AsyncResult.isSuccess(result) && result.value

export const PausedLine = <M>(h: Html.H<M>, options: { readonly text: string; readonly className?: string }) => h.p.key("paused").attr("role", "status").class("text-sm text-pretty", options.className ?? "").children(options.text)
