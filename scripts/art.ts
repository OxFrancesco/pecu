// Writes the card pictures in public/art from Microsoft's Fluent Emoji (MIT). Needs ffmpeg: bun scripts/art.ts
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { ART_NAMES, ART_SIZE } from "../shared/art.ts"

const out = join(import.meta.dir, "../public/art")
await mkdir(out, { recursive: true })
const SOURCE = "https://raw.githubusercontent.com/microsoft/fluentui-emoji/main"

const pixels = async (png: ArrayBuffer): Promise<Uint8Array> => {
  // Two cells of air on each side, so a picture never touches its edge.
  const inside = ART_SIZE - 4
  const child = Bun.spawn(
    ["ffmpeg", "-v", "error", "-i", "pipe:0", "-vf", `format=rgba,scale=${inside}:${inside}:flags=lanczos,pad=${ART_SIZE}:${ART_SIZE}:2:2:color=black@0`, "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit" }
  )
  child.stdin.write(new Uint8Array(png))
  child.stdin.end()
  return new Uint8Array(await new Response(child.stdout).arrayBuffer())
}

const convert = (rgba: Uint8Array): Uint8Array => {
  const count = ART_SIZE * ART_SIZE
  const light = new Float32Array(count)
  const inside: Array<number> = []
  for (let at = 0; at < count; at++) {
    const [r = 0, g = 0, b = 0, a = 0] = rgba.subarray(at * 4, at * 4 + 4)
    light[at] = (0.35 * r + 0.5 * g + 0.15 * b) / 255
    if (a > 140) inside.push(light[at]!)
  }
  // The darkest and lightest parts of every picture reach black and white, so a pale one has as much shape as a dark one.
  inside.sort((a, b) => a - b)
  const low = inside[Math.floor(inside.length * 0.02)] ?? 0
  const high = inside[Math.floor(inside.length * 0.98)] ?? 1
  const middle = inside[Math.floor(inside.length * 0.5)] ?? 0.5
  // The middle tone moves to 0.52, which dots show best.
  const bend = Math.log(0.52) / Math.log(Math.min(0.95, Math.max(0.05, (middle - low) / Math.max(0.01, high - low))))
  const gamma = Math.min(1.7, Math.max(0.6, bend))
  const packed = new Uint8Array(count / 2)
  for (let at = 0; at < count; at++) {
    const there = rgba[at * 4 + 3]! > 110
    const tone = Math.min(1, Math.max(0, (light[at]! - low) / Math.max(0.01, high - low))) ** gamma
    const value = there ? 1 + Math.round(tone * 14) : 0
    packed[at >> 1]! |= at % 2 === 0 ? value << 4 : value
  }
  return packed
}

const missing: Array<string> = []
let next = 0
await Promise.all(Array.from({ length: 12 }, async () => {
  while (next < ART_NAMES.length) {
    const name = ART_NAMES[next++]!
    const folder = name[0]!.toUpperCase() + name.slice(1)
    const file = `${name.replaceAll(" ", "_")}_3d.png`
    const response = await fetch(`${SOURCE}/assets/${encodeURIComponent(folder)}/3D/${encodeURIComponent(file)}`)
    if (!response.ok) {
      missing.push(name)
      continue
    }
    await Bun.write(join(out, `${name.replaceAll(" ", "-")}.bin`), convert(await pixels(await response.arrayBuffer())))
  }
}))
await Bun.write(join(out, "LICENSE.txt"), await (await fetch(`${SOURCE}/LICENSE`)).text())
console.log(`${ART_NAMES.length - missing.length} pictures`, missing.length > 0 ? `missing: ${missing.join(", ")}` : "")
