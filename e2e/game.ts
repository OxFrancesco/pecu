// Pong on two phones with a line of 35 ms between them: whose finger moves what, and do both see the same match?
//   bun e2e/game.ts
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
const press = (guest: Guest) => guest.frame.locator("[data-game] button:visible").first().tap({ timeout: 2000 })
const court = (await ada.frame.locator("[data-game] canvas").boundingBox())!

await press(ada)
// With someone else there the countdown gives them three seconds to join.
await pause(3300)
const solo = await now(ada)
check("alone, she plays the computer", solo.phase === "on" && solo.seats.join() === "Ada,Bot", solo.seats.join())
await press(grace)
await pause(300)
const [a, g] = [await now(ada), await now(grace)]
check("Grace takes the computer's place in the same match", a.phase === "on" && a.seats.join() === "Ada,Grace" && a.tick >= solo.tick, `${a.seats.join()}, tick ${solo.tick} to ${a.tick}`)
check("Ada's phone runs it, Grace's follows", a.leads && !g.leads && g.seat === 1)

const drag = async (guest: Guest, from: number, to: number) => {
  const touch = await guest.page.context().newCDPSession(guest.page)
  const at = (part: number) => [{ x: court.x + court.width * part, y: court.y + court.height * 0.85 }]
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) })
  const seen: Array<number> = []
  for (let step = 1; step <= 12; step++) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(from + ((to - from) * step) / 12) })
    await pause(40)
    seen.push((await now(guest)).state.paddles[guest.name === "Ada" ? 0 : 1])
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  return seen
}
await drag(ada, 0.5, 0.85)
await pause(400)
const right = await now(ada)
check("Ada's finger on the right brings her paddle there", Math.abs(right.state.paddles[0] - 85) < 6, right.state.paddles[0].toFixed(0))
const steps = await drag(grace, 0.5, 0.15)
await pause(400)
const [lead, follow] = [await now(ada), await now(grace)]
// Her court is turned around: the left of her screen is the right of the court.
check("Grace's finger on her left moves her paddle, on both phones", Math.abs(follow.state.paddles[1] - 85) < 6 && Math.abs(lead.state.paddles[1] - 85) < 6, `hers ${follow.state.paddles[1].toFixed(0)}, on Ada's ${lead.state.paddles[1].toFixed(0)}`)
check("her own paddle never jumps back", steps.every((at, n) => n === 0 || at >= steps[n - 1]! - 1.5), steps.map((one) => one.toFixed(0)).join(" "))

// The ball on both phones, at the same moment, for three seconds.
let apart = 0
let looks = 0
for (let n = 0; n < 30; n++) {
  const [x, y] = await Promise.all([now(ada), now(grace)])
  if (Math.hypot(x.state.ball.vx - y.state.ball.vx, x.state.ball.vy - y.state.ball.vy) < 1) {
    looks++
    apart += Math.hypot(x.state.ball.x - y.state.ball.x, x.state.ball.y - y.state.ball.y)
  }
  await pause(100)
}
check("the ball is in the same place on both phones", looks > 15 && apart / looks < 5, `${(apart / looks).toFixed(1)} units of 165 apart on average`)

// Ada, who runs it, puts her phone away. Grace's takes over, and the computer plays Ada's side.
const before = await now(grace)
await house.leave("Ada")
await pause(4600)
const after = await now(grace)
check("when Ada leaves, Grace's phone carries on with the match", after.leads && after.tick > before.tick + 120 && (after.phase === "on" || after.phase === "over"), `tick ${before.tick} to ${after.tick}, ${after.phase}`)
check("and the computer plays for Ada", after.phase === "over" || after.seats.join() === "Bot,Grace", after.seats.join())
check("nothing went wrong on the way", house.errors.length === 0, house.errors.join(" | "))
await house.close()

// A game whose last state can't go on: both phones see how it ended, and both can start the next one.
const short = await compile(`import { game, Html, Page, Schema, UiSchema } from "pecu"
const Msg = UiSchema.TaggedEnum({ Ended: { id: Schema.String } })
const Rounds = game({
  size: [100, 120], players: { min: 1, max: 4 },
  start: () => ({ rounds: [{ n: 1 }, { n: 2 }], at: 0, t: 0, n: 0, taps: 0 }),
  step: (s, { dt, input }) => {
    s.n = s.rounds[s.at]!.n
    s.t += dt
    if (input.some((one) => one.tapped)) s.taps += 1
    if (s.t > 0.8) { s.t = 0; s.at += 1 }
  },
  join: () => undefined,
  over: (s) => s.at >= s.rounds.length ? "over" : null,
  draw: (d, s) => d.text(s.n, 50, 60)
})
export default Html.component({ name: "Rounds", model: Schema.Struct({ last: Schema.String }), message: Msg }).make({
  init: () => ({ last: "" }),
  update: { Ended: ($, { id }) => $.evolve({ last: id }) },
  view: (h) => Page(h, { children: [Rounds.view(h, { onEnd: ({ id }) => Msg.Ended({ id }) })] })
})`)
if (!short.ok) throw new Error(short.errors.join("\n"))
const flat = await openHouse(short.value, [])
const [one, two] = [await flat.open("Ada"), await flat.open("Grace")]
await press(one)
await pause(6000)
const [end1, end2] = [await now(one), await now(two)]
check("both phones see that it is over", end1.phase === "over" && end2.phase === "over" && end1.id === end2.id, `${end1.phase} and ${end2.phase}`)
await press(two)
await pause(700)
const [new1, new2] = [await now(one), await now(two)]
check("the one who follows can start the next", new1.phase !== "over" && new2.phase !== "over" && new1.id === new2.id && new1.id !== end1.id, `${new1.phase} and ${new2.phase}`)
check("and nothing broke", flat.errors.length === 0, flat.errors.join(" | ").slice(0, 200))
await flat.close()
console.log(failed.length === 0 ? "PASSED" : "FAILED")
process.exit(failed.length === 0 ? 0 : 1)
