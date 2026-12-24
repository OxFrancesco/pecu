import qrcode from "qrcode-generator"

/** Pecu's own WhatsApp number. Anyone can write to it. */
const NUMBER = "17754561192"

/** Opens the chat with Pecu, with what was typed on the page already in it. */
export const whatsappLink = (text: string) => `https://wa.me/${NUMBER}?text=${encodeURIComponent(text.trim().slice(0, 1000))}`

/** The link as a QR code: one path on a grid of `size`, with the quiet edge that cameras need. */
export const whatsappCode = (text: string): { readonly size: number; readonly path: string } => {
  const code = qrcode(0, "L")
  // A long text would make dots too fine to scan from a screen.
  code.addData(whatsappLink(encodeURIComponent(text).length > 400 ? "" : text))
  code.make()
  const count = code.getModuleCount()
  let path = ""
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`
  return { size: count + 8, path }
}
