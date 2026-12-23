import qrcode from "qrcode-generator"
import type { Picture } from "./art.ts"
import { makeScene, threshold } from "./scene.ts"

const FONT = "'Geist Variable', Geist, ui-sans-serif, system-ui, sans-serif"

/** Breaks a name into at most two lines that fit. */
const lines = (context: CanvasRenderingContext2D, text: string, width: number): ReadonlyArray<string> => {
  const found: Array<string> = []
  let line = ""
  for (const word of text.split(/\s+/)) {
    const longer = line === "" ? word : `${line} ${word}`
    if (line !== "" && context.measureText(longer).width > width) {
      found.push(line)
      line = word
    } else line = longer
  }
  found.push(line)
  if (found.length <= 2) return found
  let last = found.slice(1).join(" ")
  while (last.length > 1 && context.measureText(`${last}…`).width > width) last = last.slice(0, -1).trimEnd()
  return [found[0]!, `${last}…`]
}

/** Draws a card on a canvas at `x`, `y`, `cell` pixels to a dot. A link also puts its QR code in the corner. */
export const drawCard = (context: CanvasRenderingContext2D, options: {
  readonly x: number
  readonly y: number
  readonly cell: number
  readonly picture: Picture
  readonly title: string
  readonly link: string | null
}) => {
  const { cell, link, picture, title, x, y } = options
  const [width, height] = [150, 210]
  const scene = makeScene(width, height, { words: true })
  scene.setPicture(picture)
  const tones = new Float32Array(width * height)
  scene.tones(tones, { time: 3, dark: true, formed: 1, printed: 1, sinceReady: null, slip: 0, taps: [] })
  context.save()
  context.beginPath()
  context.roundRect(x, y, width * cell, height * cell, 6 * cell)
  context.clip()
  context.fillStyle = "#000"
  context.fillRect(x, y, width * cell, height * cell)
  context.fillStyle = "#fff"
  for (let row = 0, i = 0; row < height; row++) {
    for (let column = 0; column < width; column++, i++) if (tones[i]! > threshold(column, row)) context.fillRect(x + column * cell, y + row * cell, cell, cell)
  }
  const side = 11 * cell
  const code = link === null ? null : qrcode(0, "M")
  let room = width * cell - side * 2
  if (code !== null && link !== null) {
    code.addData(link)
    code.make()
    const count = code.getModuleCount()
    const each = Math.max(1, Math.floor((38 * cell) / (count + 4)))
    const size = each * (count + 4)
    const [left, top] = [x + width * cell - side - size, y + height * cell - side - size]
    context.fillRect(left, top, size, size)
    context.fillStyle = "#000"
    for (let row = 0; row < count; row++) for (let column = 0; column < count; column++) if (code.isDark(row, column)) context.fillRect(left + (column + 2) * each, top + (row + 2) * each, each, each)
    context.fillStyle = "#fff"
    room -= size + 5 * cell
  }
  context.font = `600 ${10.5 * cell}px ${FONT}`
  context.letterSpacing = `${-0.2 * cell}px`
  context.textBaseline = "alphabetic"
  const said = lines(context, title, room)
  said.forEach((line, at) => context.fillText(line, x + side, y + height * cell - side - cell - (said.length - 1 - at) * 12.5 * cell))
  context.restore()
}
