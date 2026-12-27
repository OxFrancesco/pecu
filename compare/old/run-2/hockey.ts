import { game, Html, List, Num, Page, Row, Schema, Section, table, UiSchema } from "pecu"

const Wins = table("wins", { name: Schema.String })
const Msg = UiSchema.TaggedEnum({
  FinishedGame: { id: Schema.String, winner: Schema.String }
})

const W = 100
const H = 170
const M = 8.5
const PUCK_R = 3.6
const GOAL_HALF = 17
const FIRST_TO = 5
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

const AirHockey = game({
  size: [W, H],
  players: { min: 2, max: 2 },
  facing: true,
  hint: "Drag your mallet. First to 5 wins.",
  start: ({ random }) => ({
    mallets: [
      { x: W / 2, y: H - 28 },
      { x: W / 2, y: 28 }
    ],
    puck: { x: W / 2, y: H / 2, vx: (random() - 0.5) * 30, vy: (random() < 0.5 ? -1 : 1) * 62 },
    scores: [0, 0],
    pause: 0.5
  }),
  step: (s, { dt, input, random }) => {
    const before = s.mallets
    s.mallets = s.mallets.map((m, seat) => {
      const inp = input[seat]
      if (!inp || !inp.touched) return { ...m }
      const minY = seat === 0 ? H / 2 + M : M
      const maxY = seat === 0 ? H - M : H / 2 - M
      const tx = clamp(inp.x, M, W - M)
      const ty = clamp(inp.y, minY, maxY)
      const limit = 330 * dt
      return {
        x: m.x + clamp(tx - m.x, -limit, limit),
        y: m.y + clamp(ty - m.y, -limit, limit)
      }
    })
    if (s.pause > 0) {
      s.pause -= dt
      return
    }
    const p = s.puck
    const damp = 1 - 0.12 * dt
    p.vx *= damp
    p.vy *= damp
    p.x += p.vx * dt
    p.y += p.vy * dt
    for (let seat = 0; seat < 2; seat++) {
      const m = s.mallets[seat]!
      const prev = before[seat]!
      const dx = p.x - m.x
      const dy = p.y - m.y
      const dist = Math.hypot(dx, dy)
      const minDist = M + PUCK_R
      if (dist < minDist && dist > 0.0001) {
        const nx = dx / dist
        const ny = dy / dist
        const overlap = minDist - dist
        p.x += nx * overlap
        p.y += ny * overlap
        const mvx = (m.x - prev.x) / dt
        const mvy = (m.y - prev.y) / dt
        const vn = (p.vx - mvx) * nx + (p.vy - mvy) * ny
        if (vn < 0) {
          p.vx -= 1.9 * vn * nx
          p.vy -= 1.9 * vn * ny
        }
        const mn = mvx * nx + mvy * ny
        if (mn > 0) {
          p.vx += mn * nx * 0.9
          p.vy += mn * ny * 0.9
        }
        const out = p.vx * nx + p.vy * ny
        if (out < 35) {
          p.vx += nx * (35 - out)
          p.vy += ny * (35 - out)
        }
      }
    }
    const speed = Math.hypot(p.vx, p.vy)
    const maxSpeed = 230
    if (speed > maxSpeed) {
      p.vx *= maxSpeed / speed
      p.vy *= maxSpeed / speed
    }
    if (p.x < PUCK_R) {
      p.x = PUCK_R
      p.vx = Math.abs(p.vx) * 0.92
    }
    if (p.x > W - PUCK_R) {
      p.x = W - PUCK_R
      p.vx = -Math.abs(p.vx) * 0.92
    }
    const inMouth = Math.abs(p.x - W / 2) <= GOAL_HALF
    if (p.y < PUCK_R) {
      if (inMouth) {
        s.scores[0] = s.scores[0]! + 1
        s.mallets = [
          { x: W / 2, y: H - 28 },
          { x: W / 2, y: 28 }
        ]
        s.puck = { x: W / 2, y: H / 2, vx: 0, vy: 0 }
        s.pause = 0.8
        return
      }
      p.y = PUCK_R
      p.vy = Math.abs(p.vy) * 0.92
    }
    if (p.y > H - PUCK_R) {
      if (inMouth) {
        s.scores[1] = s.scores[1]! + 1
        s.mallets = [
          { x: W / 2, y: H - 28 },
          { x: W / 2, y: 28 }
        ]
        s.puck = { x: W / 2, y: H / 2, vx: 0, vy: 0 }
        s.pause = 0.8
        return
      }
      p.y = H - PUCK_R
      p.vy = -Math.abs(p.vy) * 0.92
    }
  },
  bot: (s, seat) => {
    const m = s.mallets[seat]!
    const p = s.puck
    const inOwn = seat === 1 ? p.y < H / 2 + 6 : p.y > H / 2 - 6
    const gx = W / 2
    const gy = seat === 1 ? 0 : H
    let tx = W / 2
    let ty = seat === 1 ? 26 : H - 26
    if (inOwn) {
      const dx = p.x - gx
      const dy = p.y - gy
      const len = Math.hypot(dx, dy) || 1
      tx = p.x - (dx / len) * (M + PUCK_R - 3)
      ty = p.y - (dy / len) * (M + PUCK_R - 3)
    }
    return {
      x: m.x + clamp(tx - m.x, -2, 2),
      y: m.y + clamp(ty - m.y, -2, 2)
    }
  },
  over: (s) => (s.scores[0]! >= FIRST_TO ? 0 : s.scores[1]! >= FIRST_TO ? 1 : null),
  score: (s, seat) => s.scores[seat]!,
  draw: (d, s, { names }) => {
    const gl = W / 2 - GOAL_HALF
    const gr = W / 2 + GOAL_HALF
    d.line(0, 0, 0, H, { color: "border", width: 0.8 })
    d.line(W, 0, W, H, { color: "border", width: 0.8 })
    d.line(0, 0, gl, 0, { color: "border", width: 0.8 })
    d.line(gr, 0, W, 0, { color: "border", width: 0.8 })
    d.line(0, H, gl, H, { color: "border", width: 0.8 })
    d.line(gr, H, W, H, { color: "border", width: 0.8 })
    d.line(gl, 0.8, gr, 0.8, { color: "chart-2", width: 2.4 })
    d.line(gl, H - 0.8, gr, H - 0.8, { color: "chart-1", width: 2.4 })
    d.line(0, H / 2, W, H / 2, { color: "border", width: 0.7, dash: 3 })
    d.circle(W / 2, H / 2, 13, { color: "border" })
    d.circle(W / 2, H / 2, 12.2, { color: "background" })
    s.mallets.forEach((m, seat) => {
      const color = seat === 0 ? "chart-1" : "chart-2"
      d.circle(m.x, m.y, M, { color })
      d.circle(m.x, m.y, M * 0.45, { color: "background" })
      const name = names[seat]
      if (name && name !== "Bot") {
        d.text(name, m.x, Math.max(5, m.y - M - 5), { size: 4.5, color, align: "center", bold: true })
      }
    })
    d.circle(s.puck.x, s.puck.y, PUCK_R, { color: "foreground" })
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
    FinishedGame: ($, { id, winner }) =>
      winner === "" ? $.model : $.evolve({}).run(Wins.put(id, { name: winner }))
  },
  view: (h) => {
    const wins = Wins.rows(h.queries.wins)
    const names = [...new Set(wins.map((win) => win.name))]
      .map((name) => ({ name, count: wins.filter((win) => win.name === name).length }))
      .sort((a, b) => b.count - a.count)

    return Page(h, {
      children: [
        AirHockey.view(h, {
          onEnd: ({ id, winner }) =>
            Msg.FinishedGame({ id, winner: winner === null || winner.id === "" ? "" : winner.name })
        }),
        names.length > 0 && Section(h, {
          title: "Games won",
          children: [
            List(h, {
              label: "Games won",
              children: names.map(({ name, count }) =>
                Row(h, { key: name, title: name, trailing: [Num(h, { value: count })] }))
            })
          ]
        })
      ]
    })
  }
})
