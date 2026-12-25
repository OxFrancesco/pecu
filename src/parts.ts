import type { Html } from "@effect/ui/html"
import { Icon } from "../runtime/icons.ts"
import { buttonClass } from "../runtime/kit.ts"
import { COPY } from "../shared/copy.ts"
import { LOGO, MASCOT } from "../shared/logo.ts"
import { PARTNERS } from "../shared/partners.ts"
import { SOURCE } from "../shared/source.ts"
import type { CardLook } from "./card.ts"
import { cardCells, CELL } from "./dots.ts"
import { DrawCard } from "./LiveCard.ts"
import { FoldMark } from "./origami.ts"
import { ShowPartners } from "./partners.ts"
import { AppRoute } from "./routes.ts"

/** An app as a card: its picture in dots, its name, and one line about it. Everywhere an app shows up, it is this. */
export const Pass = <M>(h: Html.H<M>, options: CardLook & { readonly title: string; readonly detail: string }) => {
  const { width, height } = cardCells()
  const { art, phase, written, code, title, detail } = options
  return h.div.class("pass").attrs({ "data-phase": phase, "data-code": code === null ? undefined : "" }).style({ width: `${width * CELL}px`, height: `${height * CELL}px` }).children(
    h.div.class("pass-art").attr("aria-hidden", code === null ? "true" : undefined).attr("role", code === null ? undefined : "img")
      .attr("aria-label", code === null ? undefined : COPY.site.qr).onMount(DrawCard({ art, phase, written, code, changing: false, size: "lobby" })),
    h.div.class("pass-words").children(
      title !== "" && h.p.key(title).class("rise text-xl leading-6 font-semibold tracking-tight text-balance").children(title),
      detail !== "" && h.p.key(detail).class("rise pass-detail text-xs").children(detail)
    )
  )
}

/** The same card, small and still, for a page with many of them. */
export const SmallPass = <M>(h: Html.H<M>, options: { readonly art: string | null; readonly phase: "writing" | "ready" | "failed"; readonly changing?: boolean }) =>
  h.span.class("pass-small").attr("aria-hidden", "true").onMount(DrawCard({ art: options.art, phase: options.phase, written: 0, code: null, changing: options.changing === true, size: "small" }))

/** Where an app isn't: gone, or never there. A gone one goes up in dots. */
export const Nothing = <M>(h: Html.H<M>, options: { readonly text: string; readonly action: string; readonly gone?: boolean }) =>
  h.main.class("mx-auto flex min-h-dvh max-w-sm flex-col items-center gap-6 px-6 pt-18 pb-10 text-center").children(
    Pass(h, { art: options.gone === true ? "ghost" : "magnifying glass tilted left", phase: options.gone === true ? "gone" : "ready", written: 1, code: null, title: "", detail: "" }),
    h.p.class("rise text-lg font-medium text-balance").children(options.text),
    h.a.attr("href", AppRoute.Dashboard.href()).class(buttonClass({})).children(options.action)
  )

/** The top of a page behind the dashboard: the way back, and its name. */
export const PageBar = <M>(h: Html.H<M>, options: { readonly title: string }) =>
  h.header.class("-ml-2 flex h-14 shrink-0 items-center gap-1").children(
    h.a.attrs({ href: AppRoute.Dashboard.href(), "aria-label": COPY.plan.back, title: COPY.plan.back }).class(buttonClass({ variant: "ghost", size: "icon" })).children(Icon(h, { name: "back" })),
    h.h1.class("text-base font-semibold").children(options.title)
  )

/** The logo, for the pages that are Pecu's own. */
export const Logo = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: LOGO.box, "aria-hidden": "true" }).class("h-7 w-auto shrink-0 translate-y-1 fill-current").children(
    h.path.attrs({ d: LOGO.front }),
    h.path.attrs({ d: LOGO.turns, "fill-opacity": "0.55" }),
    h.path.attrs({ d: LOGO.behind, "fill-opacity": "0.25" })
  )

/** WhatsApp's own mark. */
export const WhatsApp = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).class("size-5 shrink-0 fill-current").children(h.path.attr("d", "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"))

/** A microphone folded from the logo's strip of paper: its front, and the lighter side where it turns. */
export const Mic = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "1.5 1.5 21 21", "aria-hidden": "true" }).class("size-5 shrink-0 fill-current").children(
    h.path.attr("d", "M12.5 2L15.500 2L15.500 11L12.500 14L8.500 14L8.500 6L12.500 6zM10.900 18.500L13.100 18.500L13.100 22L10.900 22z"),
    h.path.attrs({ d: "M8.500 5.200L11.700 2L11.700 5.200zM4.500 10L6.700 10L6.700 13.300L9.200 15.800L14.800 15.800L17.300 13.300L17.300 10L19.500 10L19.500 14.200L15.700 18L8.300 18L4.500 14.200z", "fill-opacity": "0.55" })
  )

/** GitHub's mark, for the link to Pecu's own code. */
export const GitHub = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: `0 0 ${SOURCE.width} ${SOURCE.height}`, "aria-hidden": "true" }).class("size-5 shrink-0 fill-current").children(SOURCE.parts.map(({ path }) => h.path.attr("d", path)))

/** Who Pecu is built with, at the end of the landing page's first screen. */
export const Partners = <M>(h: Html.H<M>) =>
  h.div.class("built").children(
    h.p.attr("id", "built-with").class("built-title").children(COPY.site.builtWith),
    h.nav.attr("aria-labelledby", "built-with").class("partners").onMount(ShowPartners({})).children(
      PARTNERS.map(({ name, link, width, height, size, parts }) =>
        h.a.key(name).attrs({ href: link, target: "_blank", rel: "noreferrer", "aria-label": name }).style({ "--size": `${size}px` }).children(
          h.svg.attrs({ viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" }).children(parts.map(({ path, colour }) => h.path.attrs({ d: path, "data-colour": colour })))
        )
      )
    )
  )

/** The mascot, small: the way home from inside an app, where the app's own name has the room. */
export const Mark = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "4 4 58 56", "aria-hidden": "true" }).class("h-7 w-auto shrink-0 fill-current").children(
    h.path.attrs({ d: MASCOT.body + MASCOT.legs, "fill-rule": "evenodd" }),
    h.path.attrs({ d: MASCOT.bodyTone + MASCOT.legsTone, "fill-opacity": "0.55" })
  )

/** The mark in an app's own bar. While the app is being changed it unfolds into a sheet of paper and back. */
export const LiveMark = <M>(h: Html.H<M>, options: { readonly changing: boolean }) =>
  h.span.class("live-mark").onMount(FoldMark({ changing: options.changing })).children(Mark(h))

const CREASES = 24
/** A strip of paper that folds along under the bar, for as long as something is being made. */
export const FoldingStrip = <M>(h: Html.H<M>, options: { readonly label: string }) =>
  h.div.key("changing").attrs({ role: "status", "aria-label": options.label }).class("strip").children(
    Array.from({ length: CREASES }, (_, at) => h.span.key(String(at)).style({ animationDelay: `${at * 70}ms` }))
  )

/** The mascot on top of a card, pacing while the app is made. It comes up from the card's edge and goes back down there. */
export const Walker = <M>(h: Html.H<M>, options: { readonly out: boolean }) =>
  h.div.class("walker").attrs({ "aria-hidden": "true", "data-out": options.out ? "" : undefined }).children(
    h.div.class("walker-path").children(
      h.svg.attrs({ viewBox: "0 0 64 64", "shape-rendering": "crispEdges" }).class("walker-body").children(
        h.g.attrs({ class: "walker-legs" }).children(h.path.attrs({ d: MASCOT.legs + MASCOT.legsDots })),
        h.g.attrs({ class: "walker-card" }).children(h.path.attrs({ d: MASCOT.body + MASCOT.bodyDots, "fill-rule": "evenodd" }))
      )
    )
  )

/** Null for an app with no end date: nothing to say. */
export const timeLeft = (expiresAt: number | null, now: number): string => {
  if (expiresAt === null || expiresAt > 4e15) return ""
  const minutes = Math.max(0, Math.round((expiresAt - now) / 60000))
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h left` : `${Math.round(hours / 24)} days left`
}
