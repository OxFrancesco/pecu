// Runs in the tester's own browser page, never beside a generated app. It draws cards for link previews.
import { readArt } from "../shared/art.ts"
import { drawCard } from "../shared/picture.ts"
import { chance, threshold } from "../shared/scene.ts"

export interface Shown {
  readonly title: string
  readonly art: ReadonlyArray<number>
}

/** One card in the middle, or a few fanned out, on 2400 by 1260. Chats crop the sides, so the middle holds everything. */
const drawPreview = async (cards: ReadonlyArray<Shown>): Promise<string> => {
  if ((await document.fonts.load("600 40px 'Geist Variable'")).length === 0) throw new Error("The font did not load")
  const [width, height] = [2400, 1260]
  const canvas = Object.assign(document.createElement("canvas"), { width, height })
  const context = canvas.getContext("2d")!
  context.fillStyle = "#fff"
  context.fillRect(0, 0, width, height)
  context.fillStyle = "#000"
  const dot = 6
  for (let y = 0; y < height / dot; y++) {
    for (let x = 0; x < width / dot; x++) {
      const [dx, dy] = [(x * dot - width / 2) / (width * 0.62), (y * dot - height / 2) / (height * 0.9)]
      if (0.34 * Math.exp(-(dx * dx + dy * dy) * 3.2) + 0.02 * chance(y) > threshold(x, y)) context.fillRect(x * dot, y * dot, dot, dot)
    }
  }
  const cell = cards.length === 1 ? 5 : 4
  const [w, h] = [150 * cell, 210 * cell]
  // The middle card goes on last, over its neighbours.
  const placed = cards.map((card, at) => ({ ...card, side: at - (cards.length - 1) / 2 })).sort((a, b) => Math.abs(b.side) - Math.abs(a.side))
  placed.forEach(({ art, side, title }) => {
    context.save()
    context.translate(width / 2 + side * w * 1.1, height / 2 + Math.abs(side) * 52)
    context.rotate(side * 0.1)
    context.shadowColor = "rgba(0,0,0,0.35)"
    context.shadowBlur = 60
    context.shadowOffsetY = 24
    context.beginPath()
    context.roundRect(-w / 2, -h / 2, w, h, 6 * cell)
    context.fill()
    context.shadowColor = "transparent"
    drawCard(context, { x: -w / 2, y: -h / 2, cell, picture: readArt(Uint8Array.from(art)), title, link: null })
    context.restore()
  })
  return canvas.toDataURL("image/png").split(",")[1]!
}

Object.assign(globalThis, { drawPreview })
