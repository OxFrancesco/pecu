// Puts Pecu's own templates on a deployment, or brings them up to date: bun scripts/house-templates.ts
// It goes where the Convex CLI points. Which ones: shared/templates.ts.
import { compile } from "../builder/compile.ts"
import { HOUSE } from "../shared/templates.ts"

for (const { file, ...one } of HOUSE) {
  const source = await Bun.file(new URL(`../runtime/${file}`, import.meta.url)).text()
  const built = await compile(source)
  if (!built.ok) throw new Error(`${file}: ${built.errors.join("\n")}`)
  const child = Bun.spawn(["node_modules/.bin/convex", "run", "templates:house", JSON.stringify({ ...one, source, ...built.value })], { stdout: "pipe", stderr: "inherit" })
  const said = await new Response(child.stdout).text()
  if (await child.exited !== 0) throw new Error(`${file} was not put in`)
  console.log(`${one.title}: /t/${JSON.parse(said)}`)
}
process.exit(0)
