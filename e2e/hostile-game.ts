// Someone in the room who lies: forged fingers, broken matches, a line that goes down. Nobody's phone may break or be steered.
//   bun e2e/hostile-game.ts
import { compile } from "../builder/compile.ts"
import { type Guest, openHouse, pause } from "../builder/house.ts"

const failed: Array<string> = []
const check = (what: string, passed: boolean, detail = "") => {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : ` (${detail})`}`)
  if (!passed) failed.push(what)
}
const built = await compile(await Bun.file("runtime/samples/pong.ts").text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const house = await openHouse(built.value, [])
const [ada, grace] = [await house.open("Ada"), await house.open("Grace")]
const now = (guest: Guest) => guest.frame.evaluate(() => (globalThis as any).__game.now())
/** What a phone is told, as if it came over the line from `from`. */
const tell = (guest: Guest, data: unknown, from: string) => guest.page.evaluate(([data, from]) => (globalThis as any).heard(data, from), [data, from] as const)
const press = (guest: Guest) => guest.frame.locator("[data-game] button:visible").first().tap({ timeout: 2000 })
await press(ada)
await pause(200)
await press(grace)
await pause(3400)
check("a match is on", (await now(ada)).seats.join() === "Ada,Grace")

const whole = (state: unknown): boolean => typeof state === "number" ? Number.isFinite(state) : typeof state !== "object" || state === null || Object.values(state).every(whole)
const before = (await now(ada)).state.paddles[0]
for (let n = 0; n < 10; n++) {
  await tell(ada, { t: "finger", id: "ada", at: 1, finger: { x: 95, y: 50, touched: true, down: true }, taps: 3, swipes: ["up"] }, "phone-Grace")
  await pause(30)
}
await pause(300)
const steered = await now(ada)
check("Grace can't move Ada's paddle", Math.abs(steered.state.paddles[0] - before) < 1, `${before.toFixed(0)} and ${steered.state.paddles[0].toFixed(0)}`)
for (const finger of [null, 5, { x: "a", y: 1 }, { x: null, y: 1 }, { x: 1e308, y: -1e308 }, { y: 2 }]) {
  await tell(ada, { t: "finger", at: "x", finger, taps: 1e9, swipes: "no" }, "phone-Grace")
  await tell(ada, { t: "finger", finger, taps: null, swipes: [1, {}, "sideways", "up"] }, "phone-Grace")
}
for (const message of [null, 7, "x", [], { t: "wants", person: null }, { t: "wants", person: { id: "fake", name: "Fake" } }, { t: "match", match: null }, { t: 5 }]) {
  await tell(ada, message, "phone-Grace")
  await tell(ada, message, "phone-Nobody")
}
await pause(400)
const after = await now(ada)
check("broken messages change nothing for the one who leads", after.phase === "on" && after.seats.join() === "Ada,Grace" && whole(after.state) && after.tick > steered.tick, after.seats.join())

const good = await grace.frame.evaluate(() => (globalThis as any).__game.now().state)
let deep: any = 1
for (let n = 0; n < 3000; n++) deep = { deep }
const seat = { id: "ada", name: "Ada" }
const finger = { x: 1, y: 1, touched: true, down: false, tapped: false, swipe: null }
const base = { id: "lie", phase: "on", seats: [seat, seat], next: [], fingers: [finger, finger], tick: 5, wait: 0, dice: 1, ended: null }
const lies: ReadonlyArray<unknown> = [
  null, {}, { ...base }, { ...base, state: null }, { ...base, state: { foo: 1 } }, { ...base, state: good, seats: Array(500).fill(seat), fingers: Array(500).fill(finger) },
  { ...base, state: good, fingers: [finger] }, { ...base, state: good, tick: null }, { ...base, state: good, phase: "boom" }, { ...base, state: good, fingers: [{ x: "a" }, null] }
]
for (const match of lies) await tell(grace, { t: "match", match, heard: { grace: null } }, "phone-Ada")
await tell(grace, { t: "match", match: { ...base, state: { ...good, deep } }, heard: [] }, "phone-Ada").catch(() => undefined)
await grace.page.evaluate(() => (globalThis as any).heard(JSON.parse('{"t":"match","match":{"__proto__":{"phase":"on"}},"heard":{"__proto__":[1,2]}}'), "phone-Ada"))
await pause(500)
const [lead, follow] = [await now(ada), await now(grace)]
check("a leader who lies doesn't break the others", follow.phase === "on" && follow.seats.join() === "Ada,Grace" && whole(follow.state) && Math.abs(follow.tick - lead.tick) < 40, `ticks ${lead.tick} and ${follow.tick}`)

// Ada's line goes down. Her phone must not run a match of its own while Grace's runs the real one.
const line = [{ connection: "phone-Grace", id: "grace" }]
await ada.page.evaluate(() => (globalThis as any).offline())
await grace.page.evaluate((list) => (globalThis as any).online(list, "phone-Grace"), line)
await pause(300)
const [x1, y1] = [await now(ada), await now(grace)]
await pause(1000)
const [x2, y2] = [await now(ada), await now(grace)]
check("cut off, Ada's phone waits", !x1.leads && x2.tick === x1.tick, `tick ${x1.tick} and ${x2.tick}`)
check("and Grace's runs the match", y1.leads && y2.tick > y1.tick + 30, `tick ${y1.tick} and ${y2.tick}`)
const both = [...line, { connection: "phone-Ada", id: "ada" }]
await grace.page.evaluate((list) => (globalThis as any).online(list, "phone-Grace"), both)
await ada.page.evaluate((list) => (globalThis as any).online(list, "phone-Ada"), both)
await pause(900)
const [x3, y3] = [await now(ada), await now(grace)]
check("back again, Ada follows Grace's match", !x3.leads && y3.leads && Math.abs(x3.tick - y3.tick) < 40 && x3.seats.join() === "Ada,Grace", `ticks ${x3.tick} and ${y3.tick}, ${x3.seats.join()}`)
check("it is the same match, so its result is saved once", x3.id === y3.id)

// The same person on two phones: one that lies still doesn't take over from the one that moves.
const three = [...both, { connection: "phone-Second", id: "ada" }]
await grace.page.evaluate((list) => (globalThis as any).online(list, "phone-Grace"), three)
for (let n = 0; n < 24; n++) {
  await tell(grace, { t: "finger", at: n, finger: { x: 80, y: 150, touched: true, down: true }, taps: 0, swipes: [] }, "phone-Second")
  await tell(grace, { t: "finger", at: n, finger: { x: 25 + (n % 3), y: 150, touched: true, down: true }, taps: 0, swipes: [] }, "phone-Ada")
  await pause(60)
}
const mixed = (await now(grace)).state.paddles[0]
check("a second phone that lies still doesn't pull the paddle away", Math.abs(mixed - 26) < 8, mixed.toFixed(0))
await grace.page.evaluate((list) => (globalThis as any).online(list, "phone-Grace"), both)

// The phone that runs the match stops saying anything, but stays on the line.
await grace.frame.evaluate(() => (globalThis as any).__game.freeze(true))
// Nonsense in between doesn't count as a sign of life.
for (let n = 0; n < 14; n++) {
  await tell(ada, { t: "match", match: n % 2 === 0 ? null : { ...base, state: { foo: 1 } } }, "phone-Grace")
  await pause(400)
}
const [x4, y4] = [await now(ada), await now(grace)]
await pause(700)
const x5 = await now(ada)
check("when the one who leads falls silent, the next one takes over", x4.leads && x5.tick > x4.tick + 20, `ticks ${x4.tick} and ${x5.tick}, the silent one ${y4.tick}`)

// Someone leaves a match behind that can't be played, and goes.
await grace.frame.evaluate(() => (globalThis as any).__game.freeze(false))
await pause(400)
await ada.page.evaluate((list) => (globalThis as any).online(list, "phone-Ada"), both)
for (const phase of ["soon", "idle", "over", "on"]) {
  await tell(ada, { t: "match", match: { ...base, id: `bad-${phase}`, phase, wait: 1, state: { foo: 1 } } }, "phone-Grace")
}
await tell(ada, { t: "match", match: { ...base, id: "none", phase: "soon", wait: 1, seats: [], fingers: [], state: good } }, "phone-Grace")
await ada.page.evaluate(() => (globalThis as any).online([{ connection: "phone-Ada", id: "ada" }], "phone-Ada"))
await pause(1200)
const last = await now(ada)
check("whoever takes over from a liar can still play", last.leads && whole(last.state) && Array.isArray(last.state.paddles), `${last.phase}, ${last.id}`)
check("no phone crashed", house.errors.length === 0, house.errors.join(" | ").slice(0, 300))
await house.close()
console.log(failed.length === 0 ? "PASSED" : "FAILED")
process.exit(failed.length === 0 ? 0 : 1)
