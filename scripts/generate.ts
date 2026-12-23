// Writes an app from a request the way production does, for working on the guide:
// OPENROUTER_API_KEY=... bun scripts/generate.ts <name> "<request>"
import { compile } from "../builder/compile.ts"
import { tryout } from "../builder/tryout.ts"
import { applyReply } from "../shared/edits.ts"
import { CHANGE_FORMAT, GUIDE, NEW_APP_FORMAT } from "../shared/guide.ts"

const [name, request] = process.argv.slice(2)
const example = await Bun.file(new URL("../runtime/samples/bill.ts", import.meta.url)).text()
const messages: Array<{ role: string; content: string }> = [
  { role: "system", content: GUIDE(example) },
  { role: "user", content: `${request}\n\n${NEW_APP_FORMAT}` }
]
let source: string | null = null
let cost = 0
const log: Array<string> = [`## ${name}`]
for (let attempt = 1; attempt <= 4; attempt++) {
  const started = performance.now()
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "openai/gpt-6.3-astra", reasoning: { effort: "low" }, max_tokens: 30000, messages, usage: { include: true } })
  })
  const body = await response.json() as any
  const reply: string = body.choices?.[0]?.message?.content ?? ""
  cost += body.usage?.cost ?? 0
  log.push(`attempt ${attempt}: ${Math.round((performance.now() - started) / 1000)} s, ${body.usage?.completion_tokens} tokens out, $${cost.toFixed(3)} so far${body.error ? ` ${JSON.stringify(body.error)}` : ""}`)
  messages.push({ role: "assistant", content: reply })
  const applied = applyReply(reply, source)
  let problems: ReadonlyArray<string>
  if (!applied.ok) problems = [applied.error]
  else {
    source = applied.source
    if (applied.title !== null) log.push(`title: ${applied.title}`)
    const compiled = await compile(source)
    if (!compiled.ok) problems = compiled.errors
    else {
      const tried = await tryout(compiled.value, [])
      problems = tried.errors
      if (tried.screenshot !== null) await Bun.write(`test-output/${name}.jpg`, Buffer.from(tried.screenshot, "base64"))
      if (tried.ok) {
        log.push(`works, ${tried.writes} writes, ${source.split("\n").length} lines`)
        await Bun.write(`test-output/${name}.ts`, source)
        break
      }
    }
  }
  log.push(...problems.map((problem) => `  - ${problem.slice(0, 260)}`))
  messages.push({ role: "user", content: `That did not work:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n${CHANGE_FORMAT}` })
}
console.log(log.join("\n"))
process.exit(0)
