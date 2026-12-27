/** An app's address, or with "t" a template's. */
export const linkTo = (slug: string, kind: "a" | "t" = "a") => `${globalThis.location.origin}/${kind}/${slug}`

/** A phone has its own way to send a link to someone. Everywhere else it goes on the clipboard. True when it is there. */
export const sendLink = async (slug: string, title: string, kind: "a" | "t" = "a"): Promise<boolean> => {
  const url = linkTo(slug, kind)
  if (typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches) {
    const sent = await navigator.share({ url, ...(title === "" ? {} : { title }) }).then(() => true, (error: unknown) => error instanceof Error && error.name === "AbortError")
    if (sent) return false
  }
  return navigator.clipboard.writeText(url).then(() => true, () => false)
}
