import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { parseSync } from "oxc-parser"
import { transformSync } from "oxc-transform"

const root = join(import.meta.dir, "..")
const work = join(root, ".builds")

export interface Compiled {
  readonly js: string
  readonly css: string
}
export type CompileResult = { readonly ok: true; readonly value: Compiled } | { readonly ok: false; readonly errors: ReadonlyArray<string> }

/** Our own kit doesn't pass an app's type check. No change to the app can fix that, so it is never an answer for the model. */
export class KitBroken extends Error {
  override readonly name = "KitBroken"
}

interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  readonly [key: string]: unknown
}

const run = async (command: ReadonlyArray<string>, seconds: number) => {
  const child = Bun.spawn(command as Array<string>, { cwd: root, stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" } })
  const timer = setTimeout(() => child.kill(), seconds * 1000)
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { out, err, code }
}

const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string"

const walk = (node: Node, visit: (node: Node) => void): void => {
  visit(node)
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const item of value) { if (isNode(item)) walk(item, visit) }
    else if (isNode(value)) walk(value, visit)
  }
}

const nameOf = (node: unknown): string => {
  const named = node as { name?: string; value?: string }
  return named.name ?? named.value ?? ""
}

/**
 * What an app may not contain, read from its syntax tree. Text can hide an import from a pattern, but not from a parser.
 * Everything that reaches another file or module is refused, for values and for types: the type checker reads those too.
 */
const refused = (source: string): ReadonlyArray<string> => {
  if (source.length > 120_000) return ["The file is longer than 120,000 characters. Make it smaller."]
  const { program, comments, errors } = parseSync("app.ts", source)
  if (errors.length > 0) return errors.slice(0, 10).map((error) => `Syntax: ${error.message}`)
  const found = new Set<string>()
  let defaults = 0
  if (comments.some((comment) => /^\/\s*</.test(comment.value))) found.add("Comments that start with /// < are not allowed.")
  walk(program as unknown as Node, (node) => {
    switch (node.type) {
      case "ImportDeclaration": {
        const from = nameOf(node.source)
        if (from !== "pecu") found.add(`Import only from "pecu", not "${from}".`)
        if ((node.attributes as ReadonlyArray<unknown> | undefined ?? []).length > 0) found.add("Import attributes are not allowed.")
        if ((node.specifiers as ReadonlyArray<Node>).some((one) => one.type === "ImportDefaultSpecifier")) found.add(`"pecu" has no default export. Import names from it.`)
        break
      }
      case "ExportDefaultDeclaration":
        defaults++
        if (/Declaration$/.test((node.declaration as Node).type)) found.add("Export the component itself: export default Html.component({...}).make({...})")
        break
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
      case "TSExportAssignment":
      case "TSNamespaceExportDeclaration":
        found.add("Export only the default component.")
        break
      case "ImportExpression":
      case "TSImportType":
      case "TSImportEqualsDeclaration":
      case "TSExternalModuleReference":
        found.add("Import only at the top of the file, from \"pecu\".")
        break
      case "TSModuleDeclaration":
        found.add("Do not declare modules or namespaces.")
        break
      case "MetaProperty":
        if (nameOf(node.meta) === "import") found.add("import.meta is not allowed.")
        break
      case "CallExpression":
        if ((node.callee as Node).type === "Identifier" && nameOf(node.callee) === "require") found.add("require is not allowed.")
        break
    }
  })
  if (defaults !== 1 && found.size === 0) found.add("The file must `export default` the root component, once.")
  return [...found]
}

/**
 * The app as one script. Its types come off, its import becomes a read of the runtime's global and its default export is
 * started. No bundler runs, so nothing in the app can run here.
 */
const toScript = (source: string): string => {
  const { code, errors } = transformSync("app.ts", source, { sourcemap: false })
  if (errors.length > 0) throw new Error(errors[0]!.message)
  const { program } = parseSync("app.js", code)
  let script = ""
  let from = 0
  for (const node of (program as unknown as { body: ReadonlyArray<Node> }).body) {
    if (node.type === "ImportDeclaration") {
      if (nameOf(node.source) !== "pecu") throw new Error("An import appeared that the app did not have")
      const names = (node.specifiers as ReadonlyArray<Node>).map((one) =>
        one.type === "ImportNamespaceSpecifier" ? `...${nameOf(one.local)}` : `${JSON.stringify(nameOf(one.imported))}: ${nameOf(one.local)}`)
      script += `${code.slice(from, node.start)}const { ${names.join(", ")} } = globalThis.__pecu;`
      from = node.end
    } else if (node.type === "ExportDefaultDeclaration") {
      const app = node.declaration as Node
      script += `${code.slice(from, node.start)}const __app = (${code.slice(app.start, app.end)});`
      from = node.end
    }
  }
  return `(() => {"use strict";\n${script}${code.slice(from)}\nglobalThis.__pecu.start(__app)})()`
}

export const compile = async (source: string): Promise<CompileResult> => {
  const errors = refused(source)
  if (errors.length > 0) return { ok: false, errors }
  const dir = join(work, crypto.randomUUID())
  await mkdir(dir, { recursive: true })
  try {
    await Promise.all([
      Bun.write(join(dir, "app.ts"), source),
      Bun.write(join(dir, "app.css"), `@import "../../runtime/theme.css";\n@source "./app.ts";\n@source "../../runtime/*.ts";\n`),
      Bun.write(join(dir, "tsconfig.json"), JSON.stringify({
        extends: "../../tsconfig.json",
        compilerOptions: { paths: { pecu: ["../../runtime/pecu.ts"] }, types: [], resolveJsonModule: false },
        include: ["app.ts"]
      }))
    ])
    const [types, css] = await Promise.all([
      run([join(root, "node_modules/.bin/tsc"), "--noEmit", "--pretty", "false", "-p", join(dir, "tsconfig.json")], 40),
      run([join(root, "node_modules/.bin/tailwindcss"), "-i", join(dir, "app.css"), "-o", join(dir, "out.css"), "--minify"], 40)
    ])
    if (types.code !== 0) {
      const printed = types.out.split("\n").filter((line) => line.trim() !== "")
      const ours = printed.filter((line) => /^\S.*error TS\d+: /.test(line) && !/^\S*app\.ts\(\d+,\d+\): /.test(line))
      if (ours.length > 0) throw new KitBroken(ours.slice(0, 10).join("\n").slice(0, 2000))
      const lines = printed.map((line) => line.replace(/^.*?app\.ts\((\d+),(\d+)\): error TS\d+: /, "Line $1: ").slice(0, 600))
      return { ok: false, errors: lines.length > 0 ? lines.slice(0, 40) : ["The type check did not finish."] }
    }
    if (css.code !== 0) return { ok: false, errors: [`The styles did not build: ${css.err.slice(0, 600)}`] }
    return { ok: true, value: { js: toScript(source), css: await Bun.file(join(dir, "out.css")).text() } }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
