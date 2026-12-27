import { Command, Head, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import { Icon } from "../../runtime/icons.ts"
import { Button, buttonClass, Tabs } from "../../runtime/kit.ts"
import { BANNERS, COLOURS, FONTS, KIT_ZIP, type KitImage, kitFile, kitName, LOGOS, POSTS, type Scheme } from "../../shared/brandkit.ts"
import { COPY } from "../../shared/copy.ts"
import { copyDrawing, copyPicture, copyText } from "../clipboard.ts"
import { Logo } from "../parts.ts"
import { AppRoute } from "../routes.ts"

const SAY = COPY.brandkit
const SchemeName = Schema.Literals(["light", "dark"])
const What = Schema.Literals(["png", "svg", "text"])

const Message = UiSchema.TaggedEnum({
  PickedScheme: { scheme: SchemeName },
  /** `id` says which button. `from` is the file's address, or the words themselves. */
  ClickedCopy: { id: Schema.String, what: What, from: Schema.String },
  Copied: { id: Schema.String, done: Schema.Boolean },
  PassedCopied: {}
})

const system = () => matchMedia("(prefers-color-scheme: dark)")
const systemScheme = (): Scheme => system().matches ? "dark" : "light"

const Copy = Command.make("Copy", { args: { id: Schema.String, what: What, from: Schema.String } }, ({ from, id, what }) =>
  Effect.promise(() => what === "png" ? copyPicture(from) : what === "svg" ? copyDrawing(from) : copyText(from)).pipe(Effect.map((done) => Message.Copied({ id, done }))))

/** The page takes the side that was picked, and gives it back when someone leaves. When the device changes sides, so does the page. */
const TakeSide = Mount.makeStream(
  "TakeSide",
  { args: { scheme: SchemeName } },
  (_node: HTMLElement, first, changes) => Stream.callback<Scheme>((queue) => {
    // The browser's own bar follows the device, unless both of its colours are the picked one.
    const bars = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((bar) => ({ bar, own: bar.content }))
    const paint = (scheme: Scheme) => {
      document.documentElement.classList.toggle("dark", scheme === "dark")
      for (const { bar } of bars) bar.content = COLOURS[scheme][0]!.hex
    }
    const device = system()
    const changed = () => { Queue.offerUnsafe(queue, systemScheme()) }
    return Effect.gen(function*() {
      yield* Effect.acquireRelease(
        Effect.sync(() => { paint(first.scheme); device.addEventListener("change", changed) }),
        () => Effect.sync(() => { device.removeEventListener("change", changed); paint(systemScheme()); for (const { bar, own } of bars) bar.content = own })
      )
      yield* changes.pipe(Stream.runForEach(({ scheme }) => Effect.sync(() => paint(scheme))))
      yield* Effect.never
    }).pipe(Effect.scoped)
  })
)

export const BrandKitPage = Html.component({
  name: "BrandKitPage",
  model: Schema.Struct({ scheme: SchemeName, copied: Schema.String, failed: Schema.String, times: Schema.Number }),
  message: Message,
  restore: false
}).make({
  init: () => ({ scheme: systemScheme(), copied: "", failed: "", times: 0 }),
  update: {
    PickedScheme: ($, { scheme }) => $.evolve({ scheme: () => scheme, copied: "", failed: "" }),
    ClickedCopy: ($, one) => $.evolve({}).run(Copy.make({ id: one.id, what: one.what, from: one.from })),
    Copied: ($, { done, id }) => $.evolve({ copied: done ? id : "", failed: done ? "" : id, times: (times) => times + 1 }),
    PassedCopied: ($) => $.evolve({ copied: "", failed: "" })
  },
  subscriptions: ({ model }) => [
    (model.copied !== "" || model.failed !== "") &&
    Subscription.make("copied", model.times, () => Stream.fromEffect(Effect.as(Effect.sleep(model.failed === "" ? "2 seconds" : "5 seconds"), Message.PassedCopied())))
  ],
  head: () => [Head.title(`${SAY.title} · Pecu`)],
  view: (h, model) => {
    const { copied, failed, scheme } = model
    const wordOn = (id: string) => copied === id ? COPY.site.copied : failed === id ? SAY.failed : SAY.copy
    const copyButton = (id: string, what: typeof What.Type, from: string, label: string) =>
      Button(h, { variant: "secondary", size: "sm", className: "kit-copy", onPress: Message.ClickedCopy({ id, what, from }) }).attr("aria-label", `${wordOn(id)}: ${label}`).children(wordOn(id))
    const saveLink = (id: string, type: "png" | "svg", label: string) =>
      h.a.attrs({ href: kitFile(id, scheme, type), download: kitName(id, scheme, type), "aria-label": label, title: label }).class(buttonClass({ variant: "ghost", size: "icon" })).children(Icon(h, { name: "save" }))

    const image = (one: KitImage, className = "") => {
      const types = one.vector === true ? ["png", "svg"] as const : ["png"] as const
      return h.li.key(one.id).class(`kit-item ${className}`).attr("data-id", one.id).children(
        h.div.class("kit-picture").children(
          h.img.attrs({ src: kitFile(one.id, scheme, one.vector === true ? "svg" : "png"), alt: SAY.alt(one.name, scheme), width: String(one.width), height: String(one.height), decoding: "async", loading: one.vector === true ? "eager" : "lazy" })
        ),
        h.div.class("kit-line").children(
          h.div.class("kit-name").children(h.h3.children(one.name), h.p.children(`${one.width} × ${one.height}`)),
          h.div.class("kit-types").children(
            types.map((type) => {
              const name = `${one.name}, ${type.toUpperCase()}`
              return h.div.key(type).class("kit-type").children(
                types.length > 1 && h.span.attr("aria-hidden", "true").children(type.toUpperCase()),
                copyButton(`${one.id}-${scheme}-${type}`, type, kitFile(one.id, scheme, type), name),
                saveLink(one.id, type, SAY.download(name))
              )
            })
          )
        )
      )
    }

    return h.div.class("landing kit").onMount(TakeSide({ scheme }).pipe(Mount.map((next) => Message.PickedScheme({ scheme: next })))).children(
      h.header.class("kit-top").children(
        h.div.class("landing-bar").children(
          h.a.attrs({ href: AppRoute.Home.href(), "aria-label": COPY.landing.home }).class("press landing-logo").children(Logo(h)),
          h.div.class("kit-tools").children(
            h.div.class("kit-sides").children(
              Tabs(h, { label: SAY.sides, value: scheme, options: [{ value: "light", label: SAY.light }, { value: "dark", label: SAY.dark }], onPick: (value) => Message.PickedScheme({ scheme: value === "dark" ? "dark" : "light" }) })
            ),
            h.a.attrs({ href: KIT_ZIP, download: "pecu-brandkit.zip" }).class(buttonClass({ size: "sm" })).children(SAY.all)
          )
        )
      ),
      h.main.class("kit-main").children(
        h.h1.children(SAY.title),
        h.section.children(
          h.h2.children(SAY.logo),
          h.ul.class("kit-logos").children(LOGOS.map((one) => image(one))),
          h.ul.class("kit-rules").children(SAY.rules.map((rule) => h.li.key(rule).children(rule)))
        ),
        h.section.children(
          h.h2.children(SAY.banners),
          h.ul.class("kit-wide").children(BANNERS.map((one, at) => image(one, at < 2 ? "kit-whole" : "")))
        ),
        h.section.children(
          h.h2.children(SAY.posts),
          h.ul.class("kit-tall").children(POSTS.filter(({ height, width }) => height >= width).map((one) => image(one))),
          h.ul.class("kit-wide").children(POSTS.filter(({ height, width }) => height < width).map((one) => image(one)))
        ),
        h.section.children(
          h.h2.children(SAY.words),
          h.dl.class("kit-texts").children(
            SAY.texts.map(({ name, text }) =>
              h.div.key(name).children(
                h.dt.children(name),
                h.dd.class("kit-text").children(text.split("\n\n").map((part, at) => h.p.key(String(at)).children(part))),
                h.dd.children(copyButton(`text-${name}`, "text", text, name))
              ))
          )
        ),
        h.section.children(
          h.h2.children(SAY.colours),
          h.ul.class("kit-colours").children(
            COLOURS[scheme].map(({ hex, id }) =>
              h.li.key(id).children(
                h.button.attrs({ type: "button", "aria-label": `${SAY.copy} ${SAY.colourNames[id]}, ${hex}` }).class("press").on("click", Message.ClickedCopy({ id: `colour-${scheme}-${id}`, what: "text", from: hex })).children(
                  h.span.attr("aria-hidden", "true").class("kit-swatch").style({ background: hex }),
                  h.span.class("kit-name").children(h.span.children(SAY.colourNames[id]), h.span.class("kit-hex").children(copied === `colour-${scheme}-${id}` ? COPY.site.copied : failed === `colour-${scheme}-${id}` ? SAY.failed : hex))
                )
              ))
          )
        ),
        h.section.children(
          h.h2.children(SAY.font),
          h.ul.class("kit-fonts").children(
            FONTS.map(({ link, mono, name }) =>
              h.li.key(name).children(
                h.p.class(mono ? "font-mono" : "").children(name),
                h.div.class("kit-type").children(
                  copyButton(`font-${name}`, "text", name, name),
                  h.a.attrs({ href: link, target: "_blank", rel: "noreferrer", "aria-label": SAY.getFont(name) }).class(buttonClass({ variant: "ghost", size: "sm" })).children(SAY.get)
                )
              ))
          )
        ),
        h.p.attr("role", "status").class("sr-only").children(copied !== "" ? COPY.site.copied : failed !== "" ? SAY.failedLong : "")
      )
    )
  }
})
