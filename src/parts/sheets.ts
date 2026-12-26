import { Query } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"

const Sheet = Schema.NullOr(Schema.Struct({ url: Schema.String, stopped: Schema.Boolean }))

/** The sheet an app's data goes to, for its maker. */
export class LiveSheet extends Query.StreamService<LiveSheet>()("sheets/Live", { args: { slug: Schema.String, wanted: Schema.Boolean }, success: Sheet }) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const backend = yield* Backend
    return ({ slug, wanted }) => wanted ? backend.watch(api.sheets.mine, { slug, key: deviceKey }) as Stream.Stream<typeof Sheet.Type> : Stream.succeed(null)
  }))
}

/** One line in an app's settings: start it, open it, or stop it. */
export const SheetLine = <M>(h: Html.H<M>, options: {
  readonly sheet: AsyncResult.AsyncResult<typeof Sheet.Type, unknown>
  readonly busy: boolean
  readonly onStart: M
  readonly onStop: M
}) => {
  const sheet = AsyncResult.isSuccess(options.sheet) ? options.sheet.value : null
  return h.div.class("flex min-h-14 items-center justify-between gap-3").children(
    h.span.class("flex min-w-0 flex-col text-sm").children(
      COPY.connect.sheet.row,
      sheet?.stopped === true && h.span.class("text-xs text-destructive-text").children(COPY.connect.sheet.stopped)
    ),
    sheet === null ? Button(h, { variant: "secondary", size: "sm", onPress: options.onStart }).children(COPY.connect.sheet.start)
      : sheet.stopped ? Button(h, { variant: "secondary", size: "sm", onPress: options.onStart }).children(COPY.connect.sheet.again)
      : h.div.class("flex items-center gap-1").children(
        Button(h, { variant: "ghost", size: "sm", disabled: options.busy, onPress: options.onStop }).children(COPY.connect.sheet.stop),
        h.a.attrs({ href: sheet.url, target: "_blank", rel: "noreferrer" }).class(buttonClass({ variant: "secondary", size: "sm" })).children(COPY.connect.sheet.open)
      )
  )
}
