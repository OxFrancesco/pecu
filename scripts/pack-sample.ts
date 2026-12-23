// Builds the sample app once for the tests that need one that works: bun scripts/pack-sample.ts
import { compile } from "../builder/compile.ts"

const compiled = await compile(await Bun.file("runtime/samples/bill.ts").text())
if (!compiled.ok) throw new Error(compiled.errors.join("\n"))
await Bun.write("test-output/bill.json", JSON.stringify(compiled.value))
process.exit(0)
