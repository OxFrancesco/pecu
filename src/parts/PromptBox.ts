import { Html } from "@effect/ui/html"
import { Effect } from "effect"
import { api } from "../../convex/_generated/api"
import { Button, buttonClass, Sheet } from "../../runtime/kit.ts"
import { COPY } from "../../shared/copy.ts"
import { LONGEST_REQUEST } from "../../shared/dictation.ts"
import { whatsappLink } from "../../shared/whatsapp.ts"
import type { Backend } from "../Backend.ts"
import { deviceKey } from "../device.ts"
import { cancelFlight, takeOff } from "../flight.ts"
import { WhatsApp } from "../parts.ts"
import { Dictation } from "./Dictation.ts"

/** Asks for an app. What was typed in `#request` lifts off the page as dots, and lands as the app's card on the next one. */
export const makeApp = (backend: typeof Backend.Service, request: string) =>
  Effect.sync(() => {
    const field = document.querySelector<HTMLTextAreaElement>("#request")
    const frame = field?.closest<HTMLElement>("[data-frame]")
    // The keyboard goes first, or the card would fly to the middle of half a screen.
    field?.blur()
    if (field && frame) takeOff(field, frame)
  }).pipe(
    Effect.andThen(backend.mutate(api.apps.make, { request, key: deviceKey })),
    Effect.tapError(() => Effect.sync(cancelFlight)),
    Effect.onInterrupt(() => Effect.sync(cancelFlight))
  )

/** Someone's own words are never replaced by a tap on an idea. */
export const ownWords = (request: string) => request.trim() !== "" && !COPY.site.ideas.some((idea) => idea.request === request)

const BOX = "relative flex flex-col rounded-box border border-input bg-card transition-colors duration-(--duration-fast) ease-out focus-within:border-ring"

/** A field to say in a few words what an app should do, by typing or by talking. */
export const SayBox = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly value: string
  readonly placeholder?: string
  readonly onInput: (payload: { readonly value: string }) => M
}) =>
  h.div.attr("data-frame", "").class(BOX).children(
    h.textarea.attrs({ rows: "3", maxlength: String(LONGEST_REQUEST), "aria-label": options.label, placeholder: options.placeholder ?? "" }).value(options.value).on("input", options.onInput)
      .class("w-full resize-none bg-transparent px-3 pt-2 text-base outline-none placeholder:text-muted-foreground"),
    h.div.class("say-row justify-end p-1").children(Dictation(h, { key: "dictation", props: {} }))
  )

/** The field an app is asked for in, with the ways to send it. */
export const PromptBox = <M>(h: Html.H<M>, options: {
  readonly request: string
  readonly sending: boolean
  readonly paused: boolean
  readonly onInput: (value: string) => M
  readonly onSubmit: M
  readonly onCode: M
}) =>
  h.div.attr("data-frame", "").class("prompt-box", BOX).children(
    h.textarea.attrs({ id: "request", rows: "4", maxlength: String(LONGEST_REQUEST), placeholder: COPY.site.placeholder })
      .value(options.request)
      .on("input", ({ value }) => options.onInput(value))
      .on("keydown", ({ ctrl, key, meta }) => (ctrl || meta) && key === "Enter" ? options.onSubmit : undefined, { preventDefault: true })
      .class("w-full resize-none bg-transparent px-4 pt-3.5 text-base outline-none placeholder:text-muted-foreground"),
    h.div.class("say-row p-2.5").children(
      // On a phone the chat is right there. A computer shows a code for the phone.
      h.a.key("chat").attrs({ href: whatsappLink(options.request), target: "_blank", rel: "noreferrer", "aria-label": COPY.site.whatsapp, title: COPY.site.whatsapp })
        .class(buttonClass({ variant: "ghost", size: "icon" }), "by-touch mr-auto").children(WhatsApp(h)),
      h.button.key("code").attrs({ type: "button", "aria-haspopup": "dialog", "aria-label": COPY.site.whatsapp, title: COPY.site.whatsapp }).on("click", options.onCode)
        .class(buttonClass({ variant: "ghost", size: "icon" }), "by-mouse mr-auto").children(WhatsApp(h)),
      Dictation(h, { key: "dictation", props: {} }),
      Button(h, { type: "submit", disabled: options.sending || options.paused || options.request.trim() === "" }).children(COPY.site.make)
    )
  )

/** The code a phone scans to open the chat with what was typed. */
export const WhatsAppSheet = <M>(h: Html.H<M>, options: {
  readonly open: boolean
  readonly request: string
  readonly code: { readonly size: number; readonly path: string } | null
  readonly onClose: M
}) =>
  Sheet(h, {
    key: "whatsapp",
    open: options.open,
    title: COPY.site.whatsapp,
    onClose: options.onClose,
    children: [
      h.div.class("flex flex-col items-center gap-4").children(
        options.code !== null && h.svg.attrs({ viewBox: `0 0 ${options.code.size} ${options.code.size}`, "aria-hidden": "true", "shape-rendering": "crispEdges" })
          .class("chat-code size-64 rounded-box").children(h.path.attrs({ d: `M0 0h${options.code.size}v${options.code.size}H0z`, fill: "#fff" }), h.path.attrs({ d: options.code.path, fill: "#000" })),
        h.p.class("text-sm text-muted-foreground").children(COPY.site.whatsappScan),
        h.a.attrs({ href: whatsappLink(options.request), target: "_blank", rel: "noreferrer" }).class(buttonClass({ variant: "secondary" })).children(COPY.site.whatsappOpen)
      )
    ]
  })
