import { game, Html, List, Num, Page, Row, Schema, Section, table, UiSchema } from "pecu"

// Only what lasts is saved: who won, once for each match.
const Wins = table("wins", { name: Schema.String })
const Msg = UiSchema.TaggedEnum({ FinishedGame: { id: Schema.String, winner: Schema.String } })

const W = 100
const H = 165
const HALF = H / 2
const PR = 7 // paddle radius
const BR = 3 // puck radius
const GOAL_L = 34
const GOAL_W = 32
const GAP = 4
const PADDLE_SPEED = 300
const BASE_SPEED = 90
const MAX_SPEED = 205
const FIRST_TO = 5
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const AirHockey = game({
  size: [W, H],
  players: { min: 2, max: 2 },
  facing: true,
  hint: "Drag in your half. First to 5 wins.",
  start: ({ random }) => ({
    paddles: [{ x: W / 2, y: H - 20 }, { x: W / 2, y: 20 }],
    puck: { x: W / 2, y: HALF, vx: (random() - 0.5) * 40, vy: (random() < 0.5 ? -1 : 1) * BASE_SPEED },
    scores: [0, 0],
    pause: 0.8
  }),
  step: (s, { dt, input, random }) => {
    for (const seat of [0, 1]) {
      const inp = input[seat]
      if (inp === undefined || !inp.touched) continue
      const p = s.paddles[seat]!
      const tx = clamp(inp.x, PR, W - PR)
      // Seat 0 defends the bottom, seat 1 the top. Neither crosses the middle.
      const ty = seat === 0 ? clamp(inp.y, HALF + PR + GAP, H - PR) : clamp(inp.y, PR, HALF - PR - GAP)
      const stride = PADDLE_SPEED * dt
      p.x += clamp(tx - p.x, -stride, stride)
      p.y += clamp(ty - p.y, -stride, stride)
    }

    if (s.pause > 0) {
      s.pause -= dt
      return
    }

    const puck = s.puck
    puck.x += puck.vx * dt
    puck.y += puck.vy * dt

    if (puck.x < BR) { puck.x = BR; puck.vx = Math.abs(puck.vx) }
    if (puck.x > W - BR) { puck.x = W - BR; puck.vx = -Math.abs(puck.vx) }

    const inGoal = puck.x > GOAL_L + 1 && puck.x < GOAL_L + GOAL_W - 1

    if (puck.y < BR && !inGoal) { puck.y = BR; puck.vy = Math.abs(puck.vy) }
    if (puck.y > H - BR && !inGoal) { puck.y = H - BR; puck.vy = -Math.abs(puck.vy) }

    // Past the wall inside the goal mouth.
    if (puck.y < -BR || puck.y > H + BR) {
      const scorer = puck.y < 0 ? 0 : 1
      s.scores[scorer]! += 1
      s.pause = 0.9
      // The puck goes back to the player who conceded.
      s.puck = {
        x: W / 2,
        y: HALF,
        vx: (random() - 0.5) * 50,
        vy: scorer === 0 ? -BASE_SPEED : BASE_SPEED
      }
      return
    }

    for (const seat of [0, 1]) {
      const p = s.paddles[seat]!
      const dx = puck.x - p.x
      const dy = puck.y - p.y
      const dist = Math.hypot(dx, dy)
      const reach = PR + BR
      if (dist >= reach) continue
      const nx = dist > 0.001 ? dx / dist : 0
      const ny = dist > 0.001 ? dy / dist : seat === 0 ? -1 : 1
      puck.x = clamp(p.x + nx * reach, BR, W - BR)
      puck.y = p.y + ny * reach
      const current = Math.hypot(puck.vx, puck.vy)
      const next = clamp(current * 1.07 + 8, BASE_SPEED, MAX_SPEED)
      puck.vx = nx * next
      puck.vy = ny * next
    }

    // Keep it moving so it can never stall in a corner.
    const speed = Math.hypot(puck.vx, puck.vy)
    if (speed < BASE_SPEED * 0.85) {
      const k = (BASE_SPEED * 0.9) / (speed > 0.001 ? speed : 1)
      puck.vx *= k
      puck.vy *= k
    }
  },
  // The computer covers its half, slowly and with a little drift, so it can be beaten.
  bot: (s, seat, { time }) => {
    const p = s.paddles[seat]!
    const home = seat === 0 ? H - 24 : 24
    const mine = seat === 0 ? s.puck.y > HALF : s.puck.y < HALF
    const wobble = Math.sin(time * 1.4 + seat * 2.1) * 9
    const tx = clamp(s.puck.x + wobble, PR + 3, W - PR - 3)
    const ty = mine
      ? seat === 0
        ? clamp(s.puck.y + 10, HALF + PR + GAP + 1, H - PR)
        : clamp(s.puck.y - 10, PR, HALF - PR - GAP - 1)
      : home
    const stride = 1.15
    return { x: p.x + clamp(tx - p.x, -stride, stride), y: p.y + clamp(ty - p.y, -stride, stride) }
  },
  over: (s) => (s.scores[0]! >= FIRST_TO ? 0 : s.scores[1]! >= FIRST_TO ? 1 : null),
  score: (s, seat) => s.scores[seat]!,
  draw: (d, s) => {
    // Each goal mouth carries the colour of the player who defends it.
    d.rect(GOAL_L, 0, GOAL_W, 4.5, { color: "chart-2", alpha: 0.6 })
    d.rect(GOAL_L, H - 4.5, GOAL_W, 4.5, { color: "chart-1", alpha: 0.6 })
    d.line(0, HALF, W, HALF, { color: "border", width: 0.8, dash: 3 })
    s.paddles.forEach((p, seat) => {
      const color = seat === 0 ? "chart-1" : "chart-2"
      d.circle(p.x, p.y, PR, { color })
      d.circle(p.x, p.y, PR * 0.42, { color: "background" })
    })
    d.circle(s.puck.x, s.puck.y, BR, { color: "foreground" })
  }
})

export default Html.component({
  name: "AirHockey",
  model: Schema.Struct({ idle: Schema.Boolean }),
  message: Msg,
  queries: { wins: Wins.live }
}).make({
  init: () => ({ idle: true }),
  update: {
    FinishedGame: ($, { id, winner }) => (winner === "" ? $.model : $.evolve({}).run(Wins.put(id, { name: winner })))
  },
  view: (h) => {
    const wins = Wins.rows(h.queries.wins)
    const names = [...new Set(wins.map((win) => win.name))]
      .map((name) => ({ name, count: wins.filter((win) => win.name === name).length }))
      .sort((a, b) => b.count - a.count)
    return Page(h, {
      children: [
        AirHockey.view(h, {
          onEnd: ({ id, winner }) => Msg.FinishedGame({ id, winner: winner === null || winner.id === "" ? "" : winner.name })
        }),
        names.length > 0 && Section(h, {
          title: "Games won",
          children: [
            List(h, {
              label: "Games won",
              children: names.map(({ count, name }) => Row(h, { key: name, title: name, trailing: [Num(h, { value: count })] }))
            })
          ]
        })
      ]
    })
  }
})
