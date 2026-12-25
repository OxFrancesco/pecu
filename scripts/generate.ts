// Writes an app from a request the way production does, for working on the guide and for comparing models:
// OPENROUTER_API_KEY=... PECU_MODEL=... PECU_THINKING=low bun scripts/generate.ts <name> "<request>"
import { Effect } from "effect"
import { compile } from "../builder/compile.ts"
import { tryout } from "../builder/tryout.ts"
import { ask, type ChatMessage, MODEL } from "../convex/model.ts"
import { applyReply } from "../shared/edits.ts"
import { CHANGE_FORMAT, GUIDE, NEW_APP_FORMAT } from "../shared/guide.ts"

const [name, request] = process.argv.slice(2)
const [example, gameExample] = await Promise.all(["bill", "pong"].map((one) => Bun.file(new URL(`../runtime/samples/${one}.ts`, import.meta.url)).text()))
const messages: Array<ChatMessage> = [
  { role: "system", content: GUIDE(example!, gameExample!) },
  { role: "user", content: `${request}\n\n${NEW_APP_FORMAT}` }
]
let source: string | null = null
let cost = 0
const began = performance.now()
const since = (from: number) => ((performance.now() - from) / 1000).toFixed(1)
const log: Array<string> = [`## ${name}, ${MODEL}, ${process.env.PECU_THINKING ?? "low"}`]
for (let attempt = 1; attempt <= 4; attempt++) {
  const started = performance.now()
  let first = ""
  let tokens = 0
  let written = 0
  const reply = await Effect.runPromise(ask(messages, {
    maxTokens: 30000,
    onProgress: (characters, replying) => {
      written = characters
      if (replying && first === "") first = since(started)
    },
    onUsage: (usage) => { cost += usage.cost ?? 0; tokens = usage.completion_tokens ?? 0 }
  }))
  log.push(`attempt ${attempt}: first word ${first} s, all ${since(started)} s, ${tokens} tokens, ${written} characters with thinking, ${reply.length} without, $${cost.toFixed(4)} so far`)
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
        log.push(`WORKS after ${since(began)} s, ${tried.writes} writes, ${source.split("\n").length} lines`)
        await Bun.write(`test-output/${name}.ts`, source)
        break
      }
    }
  }
  if (process.env.PECU_WATCH === "1") console.log(`attempt ${attempt} after ${since(began)} s: ${problems.map((problem) => problem.slice(0, 160)).join(" | ")}`)
  log.push(...problems.slice(0, 6).map((problem) => `  - ${problem.slice(0, 220)}`))
  messages.push({ role: "user", content: `That did not work:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n\n${CHANGE_FORMAT}` })
}
console.log(log.join("\n"))
process.exit(0)
