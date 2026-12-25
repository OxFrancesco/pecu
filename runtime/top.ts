import type { Html } from "@effect/ui/html"
import { artOf } from "../shared/art.ts"
import { DrawPicture } from "./empty.ts"

/** Numbers stay on one line, so the longer one is, the smaller it is: beside the picture there are 164 px on a phone of 320. */
const numberSize = (length: number) =>
  length <= 7 ? "whitespace-nowrap text-4xl" : length === 8 ? "whitespace-nowrap text-3xl min-[360px]:text-4xl" : length === 9 ? "whitespace-nowrap text-3xl"
    : length === 10 ? "whitespace-nowrap text-2xl min-[360px]:text-3xl" : length === 11 ? "whitespace-nowrap text-2xl" : length <= 13 ? "whitespace-nowrap text-xl min-[360px]:text-2xl" : "text-xl"
const wordSize = (length: number) => length > 22 ? "text-xl" : length > 12 ? "text-2xl" : "text-3xl"

/**
 * What people open the app for, first on the page: how much they owe, who leads, whose turn it is. A sheet of Pecu's black paper
 * with a corner turned over, and the picture that fits printed on it.
 */
export const Top = <M>(h: Html.H<M>, options: {
  readonly value: string | number
  readonly label: string
  readonly art: string
  readonly detail?: string | undefined
}) => {
  const name = artOf(options.art) ?? "package"
  // An average of nothing is not a number.
  const value = typeof options.value === "number" && !Number.isFinite(options.value) ? "0" : String(options.value).trim()
  const isNumber = /^\P{L}*\d\P{L}*$/u.test(value)
  return h.header.class("turned relative flex min-h-36 flex-col justify-end overflow-hidden rounded-box bg-paper p-4 text-paper-ink").children(
    // Its own key: when it takes the place of an `Empty` with the same picture, that one's drawing must not stay, black on black.
    h.div.key(`top ${name}`).attr("aria-hidden", "true").class("absolute right-0 -bottom-2").onMount(DrawPicture({ name, cells: 68, paper: true, fade: true })),
    h.div.class("relative flex max-w-[64%] flex-col gap-0.5").children(
      value !== "" && h.h1.class("leading-tight font-semibold tracking-tight", isNumber ? "font-mono tabular-nums" : "line-clamp-3", isNumber ? numberSize(value.length) : wordSize(value.length)).children(value),
      h.p.class("text-sm text-paper-quiet").children(options.label),
      options.detail !== undefined && options.detail !== "" && h.p.class("text-sm text-paper-quiet").children(options.detail)
    )
  )
}
