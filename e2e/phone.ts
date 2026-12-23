// Measures the kit's motion on a real phone with no cable: bun e2e/phone.ts <slug>
// The page must be open and joined on the phone. It gets a version of the parts demo that runs each animation five times,
// times its own frames and saves them as a row, which this reads back.
import { compile } from "../builder/compile.ts"

const slug = process.argv[2]!
const run = async (fn: string, args: object) => {
  const child = Bun.spawn(["bunx", "convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 400))
  return text.trim() === "" ? null : JSON.parse(text)
}
const stamp = `run-${Date.now()}`
const measure = `
const Results = table("frames", { stamp: Schema.String, result: Schema.String })
const button = (name: string) => [...document.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") || one.innerText).trim() === name)
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const during = async (act: () => void, ms: number) => {
  const times: Array<number> = []
  let on = true
  const tick = (time: number) => { times.push(time); if (on) requestAnimationFrame(tick) }
  requestAnimationFrame(tick)
  await wait(120)
  const from = performance.now()
  act()
  await wait(ms)
  on = false
  const used = times.filter((time) => time >= from)
  return used.slice(1).map((time, at) => Math.round((time - used[at]!) * 10) / 10)
}
const Measure = Command.make("Measure", {}, () => Effect.promise(async () => {
  await wait(1500)
  const out: Record<string, Array<number>> = {}
  const note = (name: string, gaps: Array<number>) => { (out[name] ??= []).push(...gaps) }
  for (let turn = 0; turn < 5; turn++) {
    note("tab highlight", await during(() => button("Form")?.click(), 260))
    note("switch", await during(() => document.querySelector<HTMLElement>("[role=switch]")?.click(), 240))
    note("tab highlight", await during(() => button("List")?.click(), 260))
    note("tick", await during(() => document.querySelector<HTMLElement>("input[type=checkbox]")?.click(), 220))
    note("sheet in", await during(() => button("Open sheet")?.click(), 360))
    note("sheet out", await during(() => button("Close")?.click(), 280))
  }
  const short = Object.entries(out).map(([name, gaps]) => {
    const sorted = [...gaps].sort((a, b) => a - b)
    return [name, gaps.length, sorted[Math.floor(sorted.length / 2)], sorted.at(-1), gaps]
  })
  return Msg.CompletedMeasure({ result: JSON.stringify({ hidden: document.hidden, touch: navigator.maxTouchPoints, width: innerWidth, short }) })
}))
`
const source = (await Bun.file("runtime/samples/parts.ts").text())
  .replace('from "poof"', 'from "poof"').replace("import { AddBar,", "import { AddBar, Command, Effect,")
  .replace("const Things = ", `${"/*measure*/"}\nconst Things = `)
  .replace("  ChangedCount: { value: Schema.Number }\n})", `  ChangedCount: { value: Schema.Number },\n  CompletedMeasure: { result: Schema.String }\n})\n${measure}`)
  .replace("init: () => ({ tab: \"list\", name: \"\", open: false, day: \"\", time: \"\", on: false, count: 2 })", "init: ($) => $.set({ tab: \"list\", name: \"\", open: false, day: \"\", time: \"\", on: false, count: 2 }).run(Measure.make())")
  .replace("    ChangedCount: ($, { value }) => $.evolve({ count: value })", `    ChangedCount: ($, { value }) => $.evolve({ count: value }),\n    CompletedMeasure: ($, { result }) => $.evolve({}).run(Results.put("${stamp}", { stamp: "${stamp}", result }))`)
const built = await compile(source)
if (!built.ok) throw new Error(built.errors.join("\n"))
await run("testing:replace", { slug, ...built.value })
for (let at = 0; at < 14; at++) {
  await Bun.sleep(2000)
  const row = await run("testing:row", { slug, rid: `frames:${stamp}` })
  if (row === null) continue
  const { hidden, short, touch, width } = JSON.parse(row.result) as { hidden: boolean; touch: number; width: number; short: ReadonlyArray<[string, number, number, number, ReadonlyArray<number>]> }
  const every = short.flatMap(([, , , , gaps]) => gaps).sort((a, b) => a - b)
  const usual = every[Math.floor(every.length / 2)]!
  console.log(`${width} px wide, ${touch} touch points${hidden ? ", but the page was hidden" : ""}. A frame is ${usual} ms, ${Math.round(1000 / usual)} a second.`)
  for (const [name, frames, , longest, gaps] of short) {
    console.log(`${name.padEnd(14)} ${String(frames).padStart(4)} frames, ${gaps.filter((gap) => gap > usual * 1.8).length} late, longest ${longest} ms`)
  }
  process.exit(0)
}
console.log("No answer from the phone: is the page open, in front and joined?", await run("testing:members", { slug }), "joined")
process.exit(0)
