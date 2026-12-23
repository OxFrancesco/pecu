// Runs one app file through the same build and try-out as production: bun scripts/try.ts <app.ts> [shot.jpg]
import { compile } from "../builder/compile.ts"
import { tryout } from "../builder/tryout.ts"

const [file, shot] = process.argv.slice(2)
let started = performance.now()
const lap = () => {
  const ms = Math.round(performance.now() - started)
  started = performance.now()
  return `${ms} ms`
}
const compiled = await compile(await Bun.file(file!).text())
console.log("compile", lap(), compiled.ok ? `js ${compiled.value.js.length}, css ${compiled.value.css.length}` : compiled.errors)
if (compiled.ok) {
  const tried = await tryout(compiled.value, [])
  console.log("tryout", lap(), { ok: tried.ok, errors: tried.errors, writes: tried.writes, facts: tried.facts })
  if (tried.screenshot !== null && shot !== undefined) await Bun.write(shot, Buffer.from(tried.screenshot, "base64"))
}
process.exit(0)
