import qrcode from "qrcode-generator"

/** Pecu's own WhatsApp number. Anyone can write to it. */
const NUMBER = "17754561192"

/** Cut between characters, never inside one: half an emoji can't be part of an address. */
const clean = (text: string) => Array.from(text.trim().replace(/\p{Surrogate}/gu, "")).slice(0, 1000).join("")

/** Opens the chat with Pecu, with what was typed on the page already in it. */
export const whatsappLink = (text: string) => `https://wa.me/${NUMBER}?text=${encodeURIComponent(clean(text))}`

/** What someone sends Pecu to be reminded there, from a link with it already typed. */
export const reminderWords = (code: string) => `Remind me ${code}`
const ASKED = /^[^\S\n]*remind me ([a-z0-9]{10})[^\S\n]*$/gim
/** The codes in what someone wrote, and what else they said: people send several messages in a row, and those come as one. */
export const reminderCodes = (typed: string): { readonly codes: ReadonlyArray<string>; readonly rest: string } =>
  ({ codes: [...new Set([...typed.matchAll(ASKED)].map(([, code]) => code!.toLowerCase()))].slice(0, 5), rest: typed.replaceAll(ASKED, "").trim() })

/** The link as a QR code: one path on a grid of `size`, with the quiet edge that cameras need. */
export const whatsappCode = (text: string): { readonly size: number; readonly path: string } => {
  const code = qrcode(0, "L")
  const link = whatsappLink(text)
  // A very long text would make dots too fine to scan from a screen, so then the chat opens empty.
  code.addData(link.length > 900 ? whatsappLink("") : link)
  code.make()
  const count = code.getModuleCount()
  let path = ""
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`
  return { size: count + 8, path }
}
