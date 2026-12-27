// A reply that had to be JSON and isn't gets asked for again, over a real connection: bun e2e/bad-reply.ts
import { Effect } from "effect"
import { ask } from "../convex/model.ts"

/** What the pretend model answers, one after the other: the text, and why it ended. Null is a line that goes quiet. */
let replies: Array<readonly [text: string, finish: string | null]> = []
let asked = 0
/** Whether each time it was asked it was allowed to think first. */
let thinking: Array<boolean> = []
const server = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const { reasoning } = await request.json() as { reasoning: { enabled?: boolean } }
    thinking.push(reasoning.enabled !== false)
    const [text, finish] = replies[Math.min(asked++, replies.length - 1)]!
    const half = Math.ceil(text.length / 2)
    const chunks: Array<object> = [text.slice(0, half), text.slice(half)].map((content) => ({ choices: [{ delta: { content }, finish_reason: null }] }))
    if (finish !== null) chunks.push({ choices: [{ delta: {}, finish_reason: finish }] })
    return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + (finish === null ? "" : "data: [DONE]\n\n"))
  }
})
const real = globalThis.fetch
globalThis.fetch = Object.assign((_: unknown, init?: RequestInit) => real(server.url, init), { preconnect: real.preconnect })

let failed = 0
const check = async (name: string, given: typeof replies, schema: object | undefined, wanted: string, times: number, thinks?: ReadonlyArray<boolean>) => {
  replies = given
  asked = 0
  thinking = []
  const got = await Effect.runPromise(ask([{ role: "user", content: "hi" }], { maxTokens: 10, ...(schema === undefined ? {} : { schema }) }).pipe(
    Effect.catch((error) => Effect.succeed(`failed: ${error.reason}`))
  ))
  const good = got === wanted && asked === times && (thinks === undefined || thinks.join() === thinking.join())
  if (!good) failed++
  console.log(`${good ? "ok  " : "FAIL"} ${name}: ${got} (asked ${asked} times, thinking ${thinking.join(", ")})`)
}
const good = `{"problems":[]}`
await check("a good reply is taken as it is", [[good, "stop"]], {}, good, 1)
await check("one cut off at the limit is asked for again", [[`{"problems":[{"what":"The`, "length"], [good, "stop"]], {}, good, 2)
await check("one that breaks off is asked for again", [[`{"probl`, null], [good, "stop"]], {}, good, 2)
await check("one that is not JSON is asked for again", [["Here it is: {}", "stop"], [good, "stop"]], {}, good, 2)
await check("three bad ones say what was wrong", [[`{"problems":[`, "length"]], {}, "failed: JSON cut off at the limit", 3)
await check("a reply that is code is left alone", [["const a = {", "length"]], undefined, "const a = {", 1)
await check("one that only thought, up to the limit, is asked for again without thinking", [["", "length"], [good, "stop"]], undefined, good, 2, [true, false])
await check("three that only thought say so", [["", "length"]], undefined, "failed: only thinking, up to the limit", 3, [true, false, false])
await check("an empty one that ended by itself may think again", [["", "stop"], [good, "stop"]], undefined, good, 2, [true, true])
console.log(failed === 0 ? "PASSED" : "FAILED")
process.exit(failed === 0 ? 0 : 1)
