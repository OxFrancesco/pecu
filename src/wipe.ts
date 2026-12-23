import { chance, smooth, threshold } from "../shared/scene.ts"
import { calm, CELL, clock, makeBoard, packed } from "./dots.ts"

const SECONDS = 0.55

/**
 * The card opens into the app: everything over `area` breaks into dots from the card outward, and the app is behind it.
 * Call it just before what is over the app goes away.
 */
export const openUp = (area: HTMLElement): void => {
  if (calm()) return
  const card = area.querySelector<HTMLElement>(".pass")
  const cardCanvas = card?.querySelector("canvas")
  const box = area.getBoundingClientRect()
  const width = Math.ceil(box.width / CELL)
  const height = Math.ceil(box.height / CELL)
  if (width === 0 || height === 0) return
  const board = makeBoard(width, height)
  board.canvas.classList.add("wipe")
  Object.assign(board.canvas.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${width * CELL}px`, height: `${height * CELL}px` })
  const page = packed(getComputedStyle(area).backgroundColor)
  const still = new Uint32Array(width * height).fill(page)
  let midX = width / 2
  let midY = height * 0.4
  if (card !== null && card !== undefined && cardCanvas != null) {
    const place = card.getBoundingClientRect()
    const left = Math.round((place.left - box.left) / CELL)
    const top = Math.round((place.top - box.top) / CELL)
    const seen = new Uint32Array(cardCanvas.getContext("2d")!.getImageData(0, 0, cardCanvas.width, cardCanvas.height).data.buffer)
    for (let y = 0; y < cardCanvas.height; y++) {
      for (let x = 0; x < cardCanvas.width; x++) {
        const to = (top + y) * width + left + x
        if (left + x >= 0 && left + x < width && top + y >= 0 && top + y < height) still[to] = seen[y * cardCanvas.width + x]!
      }
    }
    midX = left + cardCanvas.width / 2
    midY = top + cardCanvas.height / 2
  }
  const farthest = Math.hypot(Math.max(midX, width - midX), Math.max(midY, height - midY))
  const far = new Float32Array(width * height)
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) far[i] = Math.hypot(x - midX, y - midY) / farthest + (chance(i) - 0.5) * 0.06
  const start = clock()
  const paint = () => {
    const t = Math.min(1, (clock() - start) / SECONDS)
    const edge = (1 - (1 - t) ** 2) * 1.45
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) board.pixels[i] = smooth(edge, edge - 0.42, far[i]!) > threshold(x, y) ? 0 : still[i]!
    }
    board.show()
    if (t < 1) requestAnimationFrame(paint)
    else board.canvas.remove()
  }
  document.body.append(board.canvas)
  paint()
}
