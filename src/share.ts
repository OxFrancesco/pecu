export const linkTo = (slug: string) => `${globalThis.location.origin}/a/${slug}`

/** A phone has its own way to send a link to someone. Everywhere else it goes on the clipboard. True when it is there. */
export const sendLink = async (slug: string, title: string): Promise<boolean> => {
  const url = linkTo(slug)
  if (typeof navigator.share === "function" && matchMedia("(pointer: coarse)").matches) {
    const sent = await navigator.share({ url, ...(title === "" ? {} : { title }) }).then(() => true, (error: unknown) => error instanceof Error && error.name === "AbortError")
    if (sent) return false
  }
  return navigator.clipboard.writeText(url).then(() => true, () => false)
}
