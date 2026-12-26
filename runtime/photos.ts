import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"
import { threshold } from "../shared/scene.ts"
import * as Bridge from "./bridge.ts"
import { Icon } from "./icons.ts"
import { Button, type ButtonOptions } from "./kit.ts"

/** The longest side a photo is kept with: sharp on a phone, and a few hundred KB. */
const SIDE = 1440
const MOST_BYTES = 950_000

/** Makes a photo small, on the phone itself. Drawing it again leaves out where and when it was taken. */
const shrink = async (file: Blob): Promise<Uint8Array | null> => {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null)
  if (image === null) return null
  for (const [side, quality] of [[SIDE, 0.82], [SIDE, 0.6], [900, 0.6]] as const) {
    const scale = Math.min(1, side / Math.max(image.width, image.height))
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) })
    const context = canvas.getContext("2d")!
    // A picture with nothing behind it would turn black.
    context.fillStyle = "#fff"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality))
    if (blob !== null && blob.size <= MOST_BYTES) return new Uint8Array(await blob.arrayBuffer())
  }
  return null
}

type Taken = { readonly photos: ReadonlyArray<string> } | { readonly why: string }
/** Lets the button in `node` pick a photo, or take one: a phone offers both. */
const TakePhoto = Mount.makeStream("TakePhoto", { args: {} }, (node: HTMLElement) =>
  Stream.callback<Taken>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const stop = new AbortController()
        const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", multiple: true })
        // Not shown at all, so nobody meets it with a keyboard: the button is there for that.
        input.style.display = "none"
        node.append(input)
        node.addEventListener("click", (event) => {
          if (event.target !== input && node.dataset.busy === undefined) input.click()
        }, { signal: stop.signal })
        input.addEventListener("change", async () => {
          const files = [...input.files ?? []].slice(0, 10)
          input.value = ""
          if (files.length === 0) return
          node.dataset.busy = ""
          const photos: Array<string> = []
          let why: string | null = null
          for (const file of files) {
            const bytes = await shrink(file)
            const answer: Bridge.Answer = bytes === null ? { ok: false, why: "That photo couldn't be opened. Try another one." } : await Bridge.ask("photo", { bytes })
            if (answer.ok && typeof answer.value === "string") photos.push(answer.value)
            else {
              why = answer.ok ? "" : answer.why
              break
            }
          }
          delete node.dataset.busy
          // Together: the first one alone could take the screen away that this button is on.
          if (photos.length > 0) Queue.offerUnsafe(queue, { photos })
          if (why !== null) Queue.offerUnsafe(queue, { why })
        }, { signal: stop.signal })
        return () => {
          stop.abort()
          input.remove()
        }
      }),
      (stop) => Effect.sync(stop)
    )
  ))

/** A button that adds photos, one or several at once. Keep each in a table: it is a short text that `Photo` shows. */
export const PhotoButton = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly onPhotos: (payload: { readonly photos: ReadonlyArray<string> }) => M
  readonly onFail: (payload: { readonly why: string }) => M
  readonly variant?: ButtonOptions<M>["variant"]
  readonly size?: "sm" | "default" | undefined
}) =>
  h.div.class("group grid").onMount(TakePhoto({}).pipe(Mount.map((taken) => "photos" in taken ? options.onPhotos(taken) : options.onFail({ why: taken.why === "" ? "That didn't work. Try again." : taken.why })))).children(
    Button(h, { variant: options.variant ?? "secondary", size: options.size, className: "group-data-busy:opacity-50" }).children(Icon(h, { name: "camera", className: "size-4.5" }), options.label)
  )

const files = new Map<string, Promise<string | null>>()
/** Each photo is fetched once, however often it is shown. */
const fileOf = (photo: string) => {
  const known = files.get(photo)
  if (known !== undefined) return known
  const file = Bridge.ask("photoFile", { photo }).then((answer) => {
    if (answer.ok && answer.value instanceof Uint8Array) return URL.createObjectURL(new Blob([answer.value as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }))
    files.delete(photo)
    return null
  })
  files.set(photo, file)
  return file
}

const CELL = 3
/** Prints a photo in dots, as everything on Pecu is printed, and then lets the photo itself come through. */
const print = (canvas: HTMLCanvasElement, image: HTMLImageElement, box: DOMRect) => {
  const [width, height] = [Math.max(1, Math.round(box.width / CELL)), Math.max(1, Math.round(box.height / CELL))]
  Object.assign(canvas, { width, height })
  const context = canvas.getContext("2d", { willReadFrequently: true })!
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const [w, hh] = [image.naturalWidth * scale, image.naturalHeight * scale]
  context.drawImage(image, (width - w) / 2, (height - hh) / 2, w, hh)
  const drawn = context.getImageData(0, 0, width, height)
  for (let i = 0; i < width * height; i++) {
    const at = i * 4
    const light = (drawn.data[at]! * 0.3 + drawn.data[at + 1]! * 0.59 + drawn.data[at + 2]! * 0.11) / 255
    drawn.data[at] = drawn.data[at + 1] = drawn.data[at + 2] = light > threshold(i % width, Math.floor(i / width)) ? 255 : 0
    drawn.data[at + 3] = 255
  }
  context.putImageData(drawn, 0, 0)
}

const ShowPhoto = Mount.makeStream("ShowPhoto", { args: { photo: Schema.String } }, (node: HTMLElement, first) =>
  Stream.callback<never>(() => Effect.gen(function*() {
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        let stopped = false
        const canvas = document.createElement("canvas")
        canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated"
        const image = new Image()
        image.alt = ""
        image.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity 500ms cubic-bezier(0.23,1,0.32,1) 120ms"
        void fileOf(first.photo).then(async (file) => {
          if (file === null || stopped) return
          image.src = file
          await image.decode().catch(() => undefined)
          if (stopped || image.naturalWidth === 0) return
          if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
            print(canvas, image, node.getBoundingClientRect())
            node.append(canvas)
          }
          node.append(image)
          requestAnimationFrame(() => requestAnimationFrame(() => { image.style.opacity = "1" }))
          setTimeout(() => canvas.remove(), 900)
        })
        return () => {
          stopped = true
          canvas.remove()
          image.remove()
        }
      }),
      (stop) => Effect.sync(stop)
    )
    return yield* Effect.never
  })))

const SHAPE = { square: "aspect-square", wide: "aspect-video", tall: "aspect-[3/4]" } as const

/** One photo from a table, cut to a shape that is always the same, so nothing jumps when it arrives. */
export const Photo = <M>(h: Html.H<M>, options: { readonly photo: string; readonly label: string; readonly shape?: keyof typeof SHAPE | undefined }) =>
  h.div.key(options.photo).attrs({ role: "img", "aria-label": options.label }).class(`relative w-full overflow-hidden rounded-box bg-secondary ${SHAPE[options.shape ?? "square"]}`).onMount(ShowPhoto({ photo: options.photo }))

/** Photos side by side, three in a row. With `onPress` each is a button. */
export const PhotoGrid = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly photos: ReadonlyArray<{ readonly key: string; readonly photo: string; readonly label: string; readonly onPress?: M | undefined }>
}) =>
  h.ul.attr("aria-label", options.label).class("grid grid-cols-3 gap-1.5").children(
    options.photos.map((one) =>
      h.li.key(one.key).children(
        one.onPress === undefined
          ? Photo(h, one)
          : h.button.attrs({ type: "button", "aria-label": one.label }).on("click", one.onPress).class("press block w-full rounded-box").children(Photo(h, one))
      ))
  )
