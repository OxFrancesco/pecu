/** Words on the clipboard. True when they are there. */
export const copyText = (text: string): Promise<boolean> => navigator.clipboard.writeText(text).then(() => true, () => false)

/** A file on the clipboard. Safari wants to hear about it at once, so the file is still on its way when it does. */
const copyFile = async (type: "image/png" | "text/plain", read: () => Promise<Blob>): Promise<boolean> => {
  try {
    await navigator.clipboard.write([new ClipboardItem({ [type]: read() })])
    return true
  } catch {
    return false
  }
}
// A file that isn't there gets the page itself, with a 200, so both look at what came.
export const copyPicture = (address: string) => copyFile("image/png", async () => {
  const answer = await fetch(address)
  if (!answer.ok || !(answer.headers.get("content-type") ?? "").startsWith("image/png")) throw new Error("No picture")
  return answer.blob()
})
/** A drawing goes there as its code, which design tools take. */
export const copyDrawing = (address: string) => copyFile("text/plain", async () => {
  const answer = await fetch(address)
  const code = await answer.text()
  if (!answer.ok || !code.startsWith("<svg")) throw new Error("No drawing")
  return new Blob([code], { type: "text/plain" })
})
