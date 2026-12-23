import type { Html } from "@effect/ui/html"
import qrcode from "qrcode-generator"
import { buttonClass } from "../runtime/kit.ts"
import { AppRoute } from "./routes.ts"

/** The mark while something is being made, or as it goes. */
export const Puff = <M>(h: Html.H<M>, options: { readonly state: "working" | "gone" }) =>
  h.div.class("puff").attrs({ "data-state": options.state, "aria-hidden": "true" }).children(h.span(), h.span(), h.span())

/** Where an app isn't: gone, or never there. */
export const Nothing = <M>(h: Html.H<M>, options: { readonly text: string; readonly action: string; readonly puff?: boolean }) =>
  h.main.class("rise mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-5 px-6 text-center").children(
    options.puff === true && Puff(h, { state: "gone" }),
    h.p.class("text-lg font-medium text-balance").children(options.text),
    h.a.attr("href", AppRoute.Home.href()).class(buttonClass({})).children(options.action)
  )

export const Mark = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).class("size-6 shrink-0 fill-current").children(
    h.circle.attrs({ cx: "9", cy: "14.5", r: "6" }),
    h.circle.attrs({ cx: "17.5", cy: "8", r: "3" }),
    h.circle.attrs({ cx: "21.2", cy: "3", r: "1.400" })
  )

export const QrCode = <M>(h: Html.H<M>, options: { readonly text: string; readonly label: string }) => {
  const code = qrcode(0, "M")
  code.addData(options.text)
  code.make()
  const size = code.getModuleCount()
  let path = ""
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`
  // Black on white in both themes: some cameras can't read a light code on a dark page.
  return h.svg.attrs({ viewBox: `-3 -3 ${size + 6} ${size + 6}`, role: "img", "aria-label": options.label, "shape-rendering": "crispEdges" })
    .class("mx-auto w-56 rounded-box").children(
      h.rect.attrs({ x: "-3", y: "-3", width: String(size + 6), height: String(size + 6), fill: "#fff" }),
      h.path.attrs({ d: path, fill: "#000" })
    )
}

export const timeLeft = (expiresAt: number, now: number): string => {
  const minutes = Math.max(0, Math.round((expiresAt - now) / 60000))
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h left` : `${Math.round(hours / 24)} days left`
}
