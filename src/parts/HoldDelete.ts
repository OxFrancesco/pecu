import { Mount } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { COPY } from "../../shared/copy.ts"
import { HoldToDelete } from "../hold.ts"

/** The bin, with a lid that opens. */
const Bin = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }).class("size-5 shrink-0 overflow-visible").children(
    h.path.class("bin-lid").attr("d", "M4.500 7h15M10 7V4.500h4V7"),
    h.path.attr("d", "M6.500 7l1 12.500h9l1-12.500M10.500 11v5M13.500 11v5")
  )

/** Deletes an app once it was held long enough. `open`: whether what it is in is open. `card` is the id of the element the app's card is in, where there is one. */
export const HoldDelete = <M>(h: Html.H<M>, options: { readonly card: string | null; readonly open: boolean; readonly className: string; readonly onHeld: M; readonly onBinned: M }) =>
  h.div.key("delete").class("contents").children(
    h.button.attr("type", "button").class("hold", options.className)
    .onMount(HoldToDelete({ card: options.card, open: options.open }).pipe(Mount.map((what) => what === "held" ? options.onHeld : options.onBinned)))
    .children(
      h.canvas.class("hold-dots").attr("aria-hidden", "true"),
      h.span.class("hold-line").children(Bin(h), h.span.class("hold-words").children(COPY.site.delete)),
      // The same words in the colour they have on the dots, as far as those are.
      h.span.class("hold-line hold-over").attr("aria-hidden", "true").children(Bin(h), h.span.class("hold-words").children(COPY.site.delete))
    ),
    h.span.attr("role", "status").class("sr-only")
  )
