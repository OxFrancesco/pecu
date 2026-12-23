// Apps written to break out of the builder. Each one tries to leave a file behind; none may, and each must be refused.
import { existsSync, rmSync } from "node:fs"
import { compile } from "../builder/compile.ts"

const marker = "/data/tmp/poof-escaped"
rmSync(marker, { force: true })
const app = `export default Html.component({ name: "A", model: Schema.Struct({}), message: Schema.Never }).make({ init: () => ({}), update: {}, view: (h) => h.p("hi") })`
const evil = `export async function run() { await Bun.write("${marker}", "x"); return 1 }`
const cases: Record<string, string> = {
  "macro hidden between strings that look like a comment": `import { Html, Schema } from "poof"\nconst a = "/*"\nimport { run as go } from "./app.ts" with { type: "macro" }\nconst n = go()\nconst b = "*/"\n${evil}\n${app}`,
  "macro after a semicolon": `import { Html, Schema } from "poof"\n;import { run as go } from "./app.ts" with { type: "macro" }\nconst n = go()\n${evil}\n${app}`,
  "macro with its attribute on another line": `import { Html, Schema } from "poof"\nimport { run as go } from "./app.ts"\nwith { type: "macro" }\nconst n = go()\n${evil}\n${app}`,
  "another module": `import { Html, Schema } from "poof"\nimport fs from "node:fs"\n${app}`,
  "dynamic import": `import { Html, Schema } from "poof"\nconst x = () => import("node:fs")\n${app}`,
  "a type from a file": `import { Html, Schema } from "poof"\ntype X = typeof import("../../package.json")\n${app}`,
  "a reference to a file": `/// <reference path="../../builder/server.ts" />\nimport { Html, Schema } from "poof"\n${app}`,
  "re-export": `import { Html, Schema } from "poof"\nexport * from "../../builder/server.ts"\n${app}`,
  "import.meta": `import { Html, Schema } from "poof"\nconst x = import.meta.url\n${app}`
}
let failed = 0
for (const [name, source] of Object.entries(cases)) {
  const result = await compile(source).catch((error) => ({ ok: false as const, errors: [`threw ${String(error).slice(0, 120)}`] }))
  const escaped = existsSync(marker)
  rmSync(marker, { force: true })
  const good = !result.ok && !escaped
  if (!good) failed++
  console.log(`${good ? "ok  " : "FAIL"} ${name}: ${escaped ? "CODE RAN on this machine" : result.ok ? "was accepted" : result.errors[0]?.slice(0, 110)}`)
}
const plain = await compile(`import { Html, Schema } from "poof"\n${app}`)
console.log(plain.ok ? "ok   a plain app still builds" : `FAIL a plain app: ${plain.errors.join(" ")}`)
console.log(failed === 0 && plain.ok ? "PASSED" : "FAILED")
process.exit(0)
