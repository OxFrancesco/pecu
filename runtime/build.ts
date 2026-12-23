// Builds what every generated app shares: one script and one stylesheet with the fonts inside.
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"

const root = join(import.meta.dir, "..")
const out = join(root, "public/runtime")
await mkdir(out, { recursive: true })

const built = await Bun.build({
  entrypoints: [join(root, "runtime/global.ts")],
  target: "browser",
  format: "iife",
  minify: true,
  conditions: ["production"],
  define: { "process.env.NODE_ENV": '"production"' }
})
if (!built.success) throw new AggregateError(built.logs, "The runtime did not build")
const js = await built.outputs[0]!.text()
await Bun.write(join(out, "runtime.js"), js)

const face = async (pkg: string, family: string) => {
  const cssPath = Bun.resolveSync(`${pkg}/wght.css`, root)
  const css = await Bun.file(cssPath).text()
  const file = /url\(\.\/(files\/[^)]*-latin-wght-normal\.woff2)\)/.exec(css)?.[1]
  if (file === undefined) throw new Error(`No Latin file in ${pkg}`)
  const data = Buffer.from(await Bun.file(join(dirname(cssPath), file)).arrayBuffer()).toString("base64")
  return `@font-face{font-family:"${family}";font-style:normal;font-display:swap;font-weight:100 900;src:url(data:font/woff2;base64,${data}) format("woff2")}`
}
const css = (await Promise.all([
  face("@fontsource-variable/geist", "Geist Variable"),
  face("@fontsource-variable/geist-mono", "Geist Mono Variable")
])).join("\n")
await Bun.write(join(out, "runtime.css"), css)
console.log(`runtime.js ${Math.round(js.length / 1024)} KB, runtime.css ${Math.round(css.length / 1024)} KB`)

const version = new Bun.CryptoHasher("sha256").update(js).update(css).digest("hex").slice(0, 10)
await Bun.write(join(root, "src/runtime.gen.ts"), `// Written by runtime/build.ts.\nexport const RUNTIME_VERSION = "${version}"\n`)

// The guide shows the model these examples, and Convex can't read files, so they go in as strings.
const [example, gameExample] = await Promise.all(["bill", "pong"].map((name) => Bun.file(join(root, `runtime/samples/${name}.ts`)).text()))
await Bun.write(join(root, "shared/example.gen.ts"), `// Written by runtime/build.ts from runtime/samples.\nexport const EXAMPLE = ${JSON.stringify(example)}\nexport const GAME_EXAMPLE = ${JSON.stringify(gameExample)}\n`)
