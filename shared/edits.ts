export type Applied = { readonly ok: true; readonly source: string; readonly title: string | null } | { readonly ok: false; readonly error: string }

const titleOf = (reply: string): string | null => {
  const title = /^\s*TITLE:\s*(.+)$/m.exec(reply)?.[1]?.trim().replace(/^["'`]|["'`.]$/g, "")
  return title === undefined || title === "" ? null : title.slice(0, 60)
}

/** Reads the model's reply: a whole file, or FIND blocks against `current`. */
export const applyReply = (reply: string, current: string | null): Applied => {
  const title = titleOf(reply)
  const blocks = [...reply.matchAll(/^<{7} FIND\n([\s\S]*?)\n?^={7}\n([\s\S]*?)\n?^>{7} END/gm)]
  if (blocks.length > 0 && current !== null) {
    let source = current
    for (const [, find = "", replace = ""] of blocks) {
      const at = source.indexOf(find)
      if (find === "" || at < 0) return { ok: false, error: `This FIND text is not in the file:\n${find.slice(0, 400)}` }
      if (source.indexOf(find, at + 1) >= 0) return { ok: false, error: `This FIND text is in the file more than once:\n${find.slice(0, 400)}` }
      source = source.slice(0, at) + replace + source.slice(at + find.length)
    }
    return { ok: true, source, title }
  }
  const file = /```(?:ts|typescript)?\n([\s\S]*?)\n```/.exec(reply)?.[1]
  if (file !== undefined && file.includes("export default")) return { ok: true, source: `${file}\n`, title }
  return { ok: false, error: "The reply had neither a complete file nor any edit blocks." }
}
