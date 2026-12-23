import { join } from "node:path"
import { artFile, artOf } from "../shared/art.ts"
import { browser } from "./tryout.ts"

const root = join(import.meta.dir, "..")

let script: Promise<string> | undefined
const pageScript = () =>
  script ??= Bun.build({ entrypoints: [join(import.meta.dir, "card-page.ts")], target: "browser", format: "iife", minify: true }).then((built) => {
    if (!built.success) throw new AggregateError(built.logs, "The card page did not build")
    return built.outputs[0]!.text()
  }).catch((error) => {
    script = undefined
    throw error
  })

/** A picture of one or more cards, as PNG. Titles go in as data, never as markup. */
export const drawCards = async (cards: ReadonlyArray<{ readonly title: string; readonly art: string }>): Promise<Buffer<ArrayBuffer>> => {
  const shown = await Promise.all(cards.map(async ({ art, title }) => ({
    title,
    art: [...new Uint8Array(await Bun.file(join(root, "public", artFile(artOf(art) ?? "package"))).arrayBuffer())]
  })))
  const context = await (await browser()).newContext({ offline: true })
  try {
    const page = await context.newPage()
    const fonts = await Bun.file(join(root, "public/runtime/runtime.css")).text()
    await page.setContent(`<!doctype html><style>${fonts}</style><body></body>`)
    await page.addScriptTag({ content: await pageScript() })
    return Buffer.from(await page.evaluate((all) => (globalThis as any).drawPreview(all) as Promise<string>, shown), "base64")
  } finally {
    await context.close().catch(() => undefined)
  }
}
