import { game, Html, Page, Row, Schema, Section, List, Num, table, UiSchema } from "pecu"

// Only what should last is saved: who won, once for each match.
const Wins = table("wins", { name: Schema.String })
const Msg = UiSchema.TaggedEnum({ FinishedGame: { id: Schema.String, winner: Schema.String } })

const W = 100
const H = 165
const PADDLE = 24
const EDGE = 8
const FIRST_TO = 7
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

const Pong = game({
  size: [W, H],
  players: { min: 2, max: 2 },
  facing: true,
  hint: "Drag to move your paddle. First to 7 wins.",
  start: () => ({
    paddles: [W / 2, W / 2],
    scores: [0, 0],
    ball: { x: W / 2, y: H / 2, vx: 22, vy: 68 },
    // Seconds before the ball moves again after a point.
    pause: 0.4
  }),
  step: (s, { dt, input, random }) => {
    s.paddles = s.paddles.map((at, seat) =>
      input[seat]!.touched ? at + clamp(clamp(input[seat]!.x, PADDLE / 2, W - PADDLE / 2) - at, -260 * dt, 260 * dt) : at)
    if (s.pause > 0) {
      s.pause -= dt
      return
    }
    const ball = s.ball
    ball.x += ball.vx * dt
    ball.y += ball.vy * dt
    if (ball.x < 2 || ball.x > W - 2) {
      ball.x = clamp(ball.x, 2, W - 2)
      ball.vx = -ball.vx
    }
    // Seat 0 is at the bottom and seat 1 at the top.
    for (const seat of [0, 1]) {
      const line = seat === 0 ? H - EDGE : EDGE
      const coming = seat === 0 ? ball.vy > 0 : ball.vy < 0
      if (coming && Math.abs(ball.y - line) < 2.5 && Math.abs(ball.x - s.paddles[seat]!) < PADDLE / 2 + 2) {
        const speed = Math.min(150, Math.hypot(ball.vx, ball.vy) * 1.05)
        const angle = ((ball.x - s.paddles[seat]!) / (PADDLE / 2)) * 0.95
        ball.vx = Math.sin(angle) * speed
        ball.vy = Math.cos(angle) * speed * (seat === 0 ? -1 : 1)
      }
    }
    if (ball.y < -4 || ball.y > H + 4) {
      const winner = ball.y < 0 ? 0 : 1
      s.scores[winner]! += 1
      s.ball = { x: W / 2, y: H / 2, vx: (random() - 0.5) * 50, vy: winner === 0 ? -68 : 68 }
      s.pause = 0.7
    }
  },
  // The computer follows the ball, but slowly enough to be beaten.
  bot: (s, seat, { time }) => ({ x: s.paddles[seat]! + clamp(s.ball.x + Math.sin(time * 1.7) * 9 - s.paddles[seat]!, -0.75, 0.75) }),
  over: (s) => s.scores[0]! >= FIRST_TO ? 0 : s.scores[1]! >= FIRST_TO ? 1 : null,
  score: (s, seat) => s.scores[seat]!,
  draw: (d, s) => {
    d.line(0, H / 2, W, H / 2, { color: "border", width: 0.8, dash: 3 })
    s.paddles.forEach((x, seat) => d.rect(x - PADDLE / 2, seat === 0 ? H - EDGE : EDGE - 2.4, PADDLE, 2.4, { round: 1.2 }))
    d.circle(s.ball.x, s.ball.y, 2.2)
  }
})

export default Html.component({
  name: "Pong",
  model: Schema.Struct({ idle: Schema.Boolean }),
  message: Msg,
  queries: { wins: Wins.live }
}).make({
  init: () => ({ idle: true }),
  update: {
    FinishedGame: ($, { id, winner }) => winner === "" ? $.model : $.evolve({}).run(Wins.put(id, { name: winner }))
  },
  view: (h) => {
    const wins = Wins.rows(h.queries.wins)
    const names = [...new Set(wins.map((win) => win.name))]
      .map((name) => ({ name, count: wins.filter((win) => win.name === name).length }))
      .sort((a, b) => b.count - a.count)
    return Page(h, {
      children: [
        Pong.view(h, { onEnd: ({ id, winner }) => Msg.FinishedGame({ id, winner: winner === null || winner.id === "" ? "" : winner.name }) }),
        names.length > 0 && Section(h, {
          title: "Games won",
          children: [List(h, { label: "Games won", children: names.map(({ count, name }) => Row(h, { key: name, title: name, trailing: [Num(h, { value: count })] })) })]
        })
      ]
    })
  }
})
