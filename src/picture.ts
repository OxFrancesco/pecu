import { drawCard } from "../shared/picture.ts"
import { loadPicture } from "./card.ts"

/** Saves the card as an image with its QR code on it, or hands it to the phone's own share menu. */
export const savePicture = async (options: { readonly title: string; readonly art: string | null; readonly link: string }): Promise<void> => {
  const picture = options.art === null ? null : await loadPicture(options.art)
  if (picture === null) return
  await document.fonts.load("600 40px 'Geist Variable'")
  const cell = 8
  const canvas = Object.assign(document.createElement("canvas"), { width: 150 * cell, height: 210 * cell })
  drawCard(canvas.getContext("2d")!, { x: 0, y: 0, cell, picture, title: options.title, link: options.link })
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
  if (blob === null) return
  const file = new File([blob], `${options.title.replace(/[^\p{L}\p{N} ]/gu, "").trim() || "Pecu"}.png`, { type: "image/png" })
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    const sent = await navigator.share({ files: [file] }).then(() => true, (error: unknown) => error instanceof Error && error.name === "AbortError")
    if (sent) return
  }
  const address = URL.createObjectURL(blob)
  Object.assign(document.createElement("a"), { href: address, download: file.name }).click()
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
}
