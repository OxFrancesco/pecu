// Breaks a copy of the kit the way Sentry's PECU-3 was: with a call the project's type check knows and an app's does not.
// The builder must say the kit is broken, and builder/check.ts must stop it. An app's own mistake still goes to the model.
import { appendFileSync, cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const copy = (broken: boolean) => {
  const dir = mkdtempSync(join(tmpdir(), "pecu-kit-"))
  for (const part of ["builder", "runtime", "shared", "package.json", "tsconfig.json"]) cpSync(join(root, part), join(dir, part), { recursive: true })
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"))
  if (broken) appendFileSync(join(dir, "runtime/bridge.ts"), "\nexport const late = Promise.withResolvers<void>()\n")
  return dir
}
const app = (view: string) => `import { Html, Schema } from "pecu"
export default Html.component({ name: "A", model: Schema.Struct({}), message: Schema.Never }).make({ init: () => ({}), update: {}, view: (h) => ${view} })`
const outcome = async (dir: string, source: string) => {
  const { compile } = await import(join(dir, "builder/compile.ts")) as typeof import("../builder/compile.ts")
  return compile(source).then((result) => result.ok ? "built" : `app: ${result.errors.join(" ")}`, (error: Error) => `${error.name}: ${error.message}`)
}
const check = (dir: string) => Bun.spawnSync(["bun", "builder/check.ts"], { cwd: dir, stdout: "ignore", stderr: "ignore" }).exitCode

const good = copy(false)
const bad = copy(true)
let failed = false
const expect = (name: string, ok: boolean, got: unknown) => {
  if (!ok) failed = true
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${String(got).slice(0, 160)}`)
}
try {
  const plain = app(`h.p("hi")`)
  const wrong = app(`h.p(nothing)`)
  const [built, mistake, kit, both] = await Promise.all([outcome(good, plain), outcome(good, wrong), outcome(bad, plain), outcome(bad, wrong)])
  expect("a plain app builds", built === "built", built)
  expect("an app's own mistake is the app's", mistake.startsWith("app: Line 2:"), mistake)
  expect("a broken kit is not the app's", kit.startsWith("KitBroken: runtime/bridge.ts"), kit)
  expect("a broken kit comes before an app's mistake", both.startsWith("KitBroken: runtime/bridge.ts"), both)
  expect("the check passes the kit as it is", check(good) === 0, "exit code")
  expect("the check stops a broken kit", check(bad) === 1, "exit code")
} finally {
  rmSync(good, { recursive: true, force: true })
  rmSync(bad, { recursive: true, force: true })
}
console.log(failed ? "FAILED" : "PASSED")
process.exit(failed ? 1 : 0)
