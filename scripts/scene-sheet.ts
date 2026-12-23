// Draws the card scene in every state to one picture, for looking at: bun scripts/scene-sheet.ts [art name ...]
import { artFile, readArt } from "../shared/art.ts"
import { type Look, makeScene, threshold } from "../shared/scene.ts"

const names = process.argv.length > 2 ? process.argv.slice(2) : ["tennis", "camping", "pizza"]
const [W, H] = [150, 210]
const base: Look = { time: 3, dark: false, formed: 1, printed: 1, sinceReady: null, slip: 0, taps: [] }
const looks: ReadonlyArray<Partial<Look>> = [
  { formed: 0 },
  { formed: 0.45, printed: 0.05 },
  { printed: 0.45 },
  { taps: [{ x: 50, y: 60, at: 2.6 }, { x: 110, y: 110, at: 2.3 }] },
  { slip: 0.7 },
  { sinceReady: 0.4 },
  {},
  { dark: true }
]
const gap = 10
const sheetW = looks.length * (W + gap) + gap
const sheetH = names.length * (H + gap) + gap
const sheet = new Uint8Array(sheetW * sheetH).fill(200)
const tone = new Float32Array(W * H)
for (const [row, name] of names.entries()) {
  const scene = makeScene(W, H, { words: true })
  scene.setPicture(readArt(new Uint8Array(await Bun.file(`public${artFile(name)}`).arrayBuffer())))
  for (const [column, look] of looks.entries()) {
    const full = { ...base, ...look }
    scene.tones(tone, full)
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ink = tone[y * W + x]! > threshold(x, y)
        sheet[(gap + row * (H + gap) + y) * sheetW + gap + column * (W + gap) + x] = ink === full.dark ? 255 : 0
      }
    }
  }
}
const child = Bun.spawn(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${sheetW}x${sheetH}`, "-i", "pipe:0", "-vf", "scale=iw*2:ih*2:flags=neighbor", "test-output/scene.png"], { stdin: "pipe" })
child.stdin.write(sheet)
child.stdin.end()
await child.exited
const started = performance.now()
const scene = makeScene(W, H, { words: true })
for (let n = 0; n < 60; n++) scene.tones(tone, { ...base, formed: 0.5, time: n / 30 })
console.log(`${((performance.now() - started) / 60).toFixed(2)} ms a frame here`)
