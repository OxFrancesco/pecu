// An app that never stops must not hold up the next one: TRYOUT_SECONDS=8 bun e2e/stuck.ts
import { compile } from "../builder/compile.ts"
import { tryout } from "../builder/tryout.ts"

const app = (body: string) => `import { Button, Html, Page, Schema, table, UiSchema } from "poof"
const Rows = table("rows", { n: Schema.Number })
const Msg = UiSchema.TaggedEnum({ ClickedGo: {} })
export default Html.component({ name: "Stuck", model: Schema.Struct({ n: Schema.Number }), message: Msg, queries: { rows: Rows.live } }).make({
  init: () => ({ n: 0 }),
  update: { ClickedGo: ($) => { ${body} } },
  view: (h, model) => Page(h, { children: [h.p(String(model.n)), Button(h, { onPress: Msg.ClickedGo() }).children("Go")] })
})`
const run = async (name: string, source: string) => {
  const built = await compile(source)
  if (!built.ok) throw new Error(built.errors.join("\n"))
  const from = performance.now()
  const result = await tryout(built.value, [])
  console.log(`${name}: ${result.ok ? "passed" : result.errors[0]} (${((performance.now() - from) / 1000).toFixed(1)} s)`)
  return result
}
const stuck = await run("endless loop", app("let n = 0; while (n >= 0) n = (n + 1) % 1000; return $.evolve({ n })"))
const after = await run("a good app right after it", app("return $.evolve({ n: (n) => n + 1 }).run(Rows.add({ n: $.model.n }))"))
console.log(!stuck.ok && after.ok ? "PASSED" : "FAILED")
process.exit(0)
