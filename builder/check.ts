// Builds the sample apps with the settings every app gets. The project's own type check has Bun's types too, so it lets
// through kit code that no app can be built on.
import { compile } from "./compile.ts"

let failed = false
await Promise.all(["bill", "parts"].map(async (name) => {
  const source = await Bun.file(new URL(`../runtime/samples/${name}.ts`, import.meta.url)).text()
  const result = await compile(source).catch((error) => ({ ok: false as const, errors: [String(error)] }))
  if (result.ok) return
  failed = true
  console.error(`The ${name} sample does not build:\n${result.errors.join("\n")}`)
}))
process.exit(failed ? 1 : 0)
