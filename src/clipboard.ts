/** Words on the clipboard. True when they are there. */
export const copyText = (text: string): Promise<boolean> => navigator.clipboard.writeText(text).then(() => true, () => false)

/** A picture on the clipboard. Safari wants to hear about it at once, so the file is still on its way when it does. */
export const copyPicture = async (address: string): Promise<boolean> => {
  const file = async () => {
    const answer = await fetch(address)
    // A file that isn't there gets the page itself, with a 200.
    if (!answer.ok || !(answer.headers.get("content-type") ?? "").startsWith("image/png")) throw new Error("No picture")
    return answer.blob()
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file() })])
    return true
  } catch {
    return false
  }
}
export const copyDrawing = (address: string): Promise<boolean> =>
  fetch(address).then(async (answer) => {
    const text = await answer.text()
    return answer.ok && text.startsWith("<svg") && copyText(text)
  }).catch(() => false)
