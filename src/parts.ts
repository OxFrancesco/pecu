import type { Html } from "@effect/ui/html"
import { buttonClass } from "../runtime/kit.ts"
import { COPY } from "../shared/copy.ts"
import { LOGO } from "../shared/logo.ts"
import type { CardLook } from "./card.ts"
import { cardCells, CELL } from "./dots.ts"
import { DrawCard } from "./LiveCard.ts"
import { AppRoute } from "./routes.ts"

/** An app as a card: its picture in dots, its name, and one line about it. Everywhere an app shows up, it is this. */
export const Pass = <M>(h: Html.H<M>, options: CardLook & { readonly title: string; readonly detail: string }) => {
  const { width, height } = cardCells()
  const { art, phase, written, code, title, detail } = options
  return h.div.class("pass").attrs({ "data-phase": phase, "data-code": code === null ? undefined : "" }).style({ width: `${width * CELL}px`, height: `${height * CELL}px` }).children(
    h.div.class("pass-art").attr("aria-hidden", code === null ? "true" : undefined).attr("role", code === null ? undefined : "img")
      .attr("aria-label", code === null ? undefined : COPY.site.qr).onMount(DrawCard({ art, phase, written, code, size: "lobby" })),
    h.div.class("pass-words").children(
      title !== "" && h.p.key(title).class("rise text-xl leading-6 font-semibold tracking-tight text-balance").children(title),
      detail !== "" && h.p.key(detail).class("rise pass-detail text-xs").children(detail)
    )
  )
}

/** The same card, small and still, for a page with many of them. */
export const SmallPass = <M>(h: Html.H<M>, options: { readonly art: string | null; readonly phase: "writing" | "ready" | "failed" }) =>
  h.span.class("pass-small").attr("aria-hidden", "true").onMount(DrawCard({ art: options.art, phase: options.phase, written: 0, code: null, size: "small" }))

/** Where an app isn't: gone, or never there. A gone one goes up in dots. */
export const Nothing = <M>(h: Html.H<M>, options: { readonly text: string; readonly action: string; readonly gone?: boolean }) =>
  h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
    Pass(h, { art: options.gone === true ? "ghost" : "magnifying glass tilted left", phase: options.gone === true ? "gone" : "ready", written: 1, code: null, title: "", detail: "" }),
    h.p.class("rise text-lg font-medium text-balance").children(options.text),
    h.a.attr("href", AppRoute.Home.href()).class(buttonClass({})).children(options.action)
  )

/** The mark. It walks while an app is being made. */
export const Mark = <M>(h: Html.H<M>, options: { readonly walking?: boolean } = {}) =>
  h.svg.attrs({ viewBox: "8 4 48 56", "aria-hidden": "true", "data-walking": options.walking === true ? "" : undefined }).class("mark h-7 w-auto shrink-0 fill-current").children(
    h.path.attrs({ class: "mark-card", d: LOGO.card, "fill-rule": "evenodd" }),
    h.path.attrs({ class: "mark-legs", d: LOGO.legs })
  )

/** Null for an app with no end date: nothing to say. */
export const timeLeft = (expiresAt: number | null, now: number): string => {
  if (expiresAt === null || expiresAt > 4e15) return ""
  const minutes = Math.max(0, Math.round((expiresAt - now) / 60000))
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h left` : `${Math.round(hours / 24)} days left`
}
