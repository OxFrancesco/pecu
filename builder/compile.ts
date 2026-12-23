import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const work = join(root, ".builds")

export interface Compiled {
  readonly js: string
  readonly css: string
}
export type CompileResult = { readonly ok: true; readonly value: Compiled } | { readonly ok: false; readonly errors: ReadonlyArray<string> }

const run = async (command: ReadonlyArray<string>, seconds: number) => {
  const child = Bun.spawn(command as Array<string>, { cwd: root, stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } })
  const timer = setTimeout(() => child.kill(), seconds * 1000)
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { out, err, code }
}

/** Only `import { ... } from "poof"` gets in. Import attributes are refused too: Bun runs `with { type: "macro" }` code. */
const refused = (source: string): ReadonlyArray<string> => {
  const errors: Array<string> = []
  if (source.length > 120_000) errors.push("The file is longer than 120,000 characters. Make it smaller.")
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
  const imports = [...code.matchAll(/^\s*import\b[\s\S]*?["']([^"']+)["']\s*([^\n;]*)/gm)]
  for (const [, from, after] of imports) {
    if (from !== "poof") errors.push(`Import only from "poof", not "${from}".`)
    if (/\bwith\b|\bassert\b/.test(after ?? "")) errors.push("Import attributes are not allowed.")
  }
  if (/\bimport\s*\(|\brequire\s*\(|\bimport\.meta\b/.test(code)) errors.push("Dynamic import, require and import.meta are not allowed.")
  if (/^\s*export\b[^\n]*\bfrom\b/m.test(code)) errors.push("Do not re-export from another module.")
  if (!/export\s+default\b/.test(code)) errors.push("The file must `export default` the root component.")
  return errors
}

export const compile = async (source: string): Promise<CompileResult> => {
  const errors = refused(source)
  if (errors.length > 0) return { ok: false, errors }
  const dir = join(work, crypto.randomUUID())
  await mkdir(dir, { recursive: true })
  try {
    await Promise.all([
      Bun.write(join(dir, "app.ts"), source),
      Bun.write(join(dir, "entry.ts"), `import app from "./app.ts"\nimport { start } from "poof"\nstart(app)\n`),
      Bun.write(join(dir, "app.css"), `@import "../../runtime/theme.css";\n@source "./app.ts";\n@source "../../runtime/kit.ts";\n`),
      Bun.write(join(dir, "tsconfig.json"), JSON.stringify({
        extends: "../../tsconfig.json",
        compilerOptions: { paths: { poof: ["../../runtime/poof.ts"] }, types: [] },
        include: ["app.ts"]
      }))
    ])
    const [types, css, bundle] = await Promise.all([
      run([join(root, "node_modules/.bin/tsc"), "--noEmit", "--pretty", "false", "-p", join(dir, "tsconfig.json")], 40),
      run([join(root, "node_modules/.bin/tailwindcss"), "-i", join(dir, "app.css"), "-o", join(dir, "out.css"), "--minify"], 40),
      Bun.build({
        entrypoints: [join(dir, "entry.ts")],
        target: "browser",
        format: "iife",
        minify: { syntax: true, whitespace: true, identifiers: false },
        throw: false,
        plugins: [{
          name: "poof-only",
          setup(build) {
            build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
              if (path === "poof") return { path: "poof", namespace: "poof" }
              if (path.endsWith("entry.ts") || (path === "./app.ts" && importer.endsWith("entry.ts"))) return undefined
              throw new Error(`Import only from "poof", not "${path}".`)
            })
            build.onLoad({ filter: /.*/, namespace: "poof" }, () => ({ contents: "module.exports = globalThis.__poof", loader: "js" }))
          }
        }]
      })
    ])
    if (types.code !== 0) {
      const lines = types.out.split("\n").filter((line) => line.trim() !== "")
        .map((line) => line.replace(/^.*?app\.ts\((\d+),(\d+)\): error TS\d+: /, "Line $1: ").slice(0, 600))
      return { ok: false, errors: lines.length > 0 ? lines.slice(0, 40) : ["The type check did not finish."] }
    }
    if (!bundle.success) return { ok: false, errors: bundle.logs.map((log) => String(log.message)).slice(0, 10) }
    if (css.code !== 0) return { ok: false, errors: [`The styles did not build: ${css.err.slice(0, 600)}`] }
    return { ok: true, value: { js: await bundle.outputs[0]!.text(), css: await Bun.file(join(dir, "out.css")).text() } }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
