// Draws the top of Pecu's emails: the mascot walking on a card, in dots, with the logo. Needs ffmpeg: bun scripts/mail-art.ts
// A GIF, because that is the only animation an inbox plays. Where it doesn't, the first frame stands on its own.
import { LOGO, MASCOT } from "../shared/logo.ts"
import { chance, clamp, smooth, threshold } from "../shared/scene.ts"

/** The board in dots, and how many image pixels one dot is. Shown at half size, so it stays sharp on a phone. */
const [W, H, DOT] = [200, 132, 4]
const FRAMES = 16
/** Two steps in every eight frames. */
const STEP = 8
const FLOOR = 112
const SCALE = 1.3

type Shape = ReadonlyArray<ReadonlyArray<readonly [number, number]>>
/** Reads the simple paths the logo is made of: M, L, H, V, h, v and z, all straight lines. */
const read = (path: string): Shape =>
  path.split(/(?=M)/).filter((part) => part.trim() !== "").map((part) => {
    const points: Array<[number, number]> = []
    let [x, y] = [0, 0]
    for (const [, letter = "", numbers = ""] of part.matchAll(/([MLHVhvz])([^MLHVhvz]*)/g)) {
      const n = numbers.trim().split(/[\s,]+/).filter(Boolean).map(Number)
      if (letter === "z") continue
      if (letter === "h") x += n[0]!
      else if (letter === "v") y += n[0]!
      else if (letter === "H") x = n[0]!
      else if (letter === "V") y = n[0]!
      else for (let at = 0; at < n.length; at += 2) {
        ;[x, y] = [n[at]!, n[at + 1]!]
        points.push([x, y])
      }
      if ("hvHV".includes(letter)) points.push([x, y])
    }
    return points
  })
const inside = (shape: Shape, x: number, y: number): boolean => {
  let odd = false
  for (const ring of shape) {
    for (let at = 0, before = ring.length - 1; at < ring.length; before = at++) {
      const [ax, ay] = ring[at]!
      const [bx, by] = ring[before]!
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
    }
  }
  return odd
}

const body = read(MASCOT.body)
const legs = read(MASCOT.legs)
const bodyTone = read(MASCOT.bodyTone)
const legsTone = read(MASCOT.legsTone)
const logo = [[read(LOGO.front), 255], [read(LOGO.turns), 150], [read(LOGO.behind), 74]] as const

const left = Math.round(W / 2 - 36 * SCALE)
const top = Math.round(FLOOR - 60 * SCALE)
/** What the mascot covers in a dot: 1 solid, 0.5 the other side of the paper, 0 nothing. */
const mascot = (x: number, y: number, frame: number): number => {
  const phase = frame % STEP
  const u = (x + 0.5 - left) / SCALE
  const v = (y + 0.5 - top) / SCALE
  const flipped = phase >= STEP / 2 ? 72 - u : u
  const dip = phase % 4 === 1 || phase % 4 === 2 ? 2 : 0
  if (inside(body, u, v + dip) || inside(legs, flipped, v)) return 1
  return inside(bodyTone, u, v + dip) || inside(legsTone, flipped, v) ? 0.5 : 0
}

/** The eyes are holes in the card. Nothing shines through them. */
const outline = [body[0]!]
const isEye = (x: number, y: number, frame: number): boolean => {
  const phase = frame % STEP
  return inside(outline, (x + 0.5 - left) / SCALE, (y + 0.5 - top) / SCALE + (phase % 4 === 1 || phase % 4 === 2 ? 2 : 0))
}

const [pw, ph] = [W * DOT, H * DOT]
const raw = new Uint8Array(pw * ph * FRAMES)
for (let frame = 0; frame < FRAMES; frame++) {
  const turn = (frame / FRAMES) * Math.PI * 2
  const cover = new Float32Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cover[y * W + x] = mascot(x, y, frame)
  const near = (x: number, y: number) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if ((cover[(y + dy) * W + x + dx] ?? 0) > 0) return true
    return false
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (x - W / 2) / (W * 0.5)
      const dy = (y - (FLOOR - 38)) / (W * 0.36)
      // Every wave comes back to where it began on the last frame, so the loop has no seam.
      const wave = 0.5 + 0.25 * (Math.sin(x * 0.06 + turn + Math.sin(y * 0.05 - turn) * 1.6) + Math.sin(y * 0.08 - turn + Math.sin(x * 0.04 + turn) * 2))
      const glow = Math.exp(-(dx * dx + dy * dy) * 1.9) * (0.2 + 0.36 * wave)
      // The glow fades towards the edges, and around the logo.
      let tone = glow * smooth(0, 10, y) * smooth(0, 16, x) * smooth(0, 16, W - 1 - x) * smooth(22, 50, Math.hypot((x - 34) / 1.5, y - 12))
      // The ground: dashes that go by under its feet.
      if (y === FLOOR + 1 || y === FLOOR + 2) tone = (x + frame * 3) % 24 < 15 && chance(Math.floor((x + frame * 3) / 24) % 2) >= 0 ? smooth(0, 60, Math.min(x, W - 1 - x)) * 1.1 : 0
      else if (y > FLOOR + 2) tone = glow * 0.55 * smooth(H, FLOOR + 6, y) * smooth(0, 16, x) * smooth(0, 16, W - 1 - x)
      const covered = cover[y * W + x]!
      const lit = covered === 1 ? true : covered === 0.5 ? (x + y) % 2 === 0 : near(x, y) || isEye(x, y, frame) ? false : clamp(tone) > threshold(x, y)
      if (!lit) continue
      for (let py = 0; py < DOT; py++) raw.fill(255, ((y * DOT + py) * pw + x * DOT) + frame * pw * ph, ((y * DOT + py) * pw + x * DOT + DOT) + frame * pw * ph)
    }
  }
  // The logo, in the corner and in its own greys, at the image's full sharpness.
  const size = 1.5
  for (let py = 0; py < 120; py++) {
    for (let px = 0; px < 260; px++) {
      const [u, v] = [px / size - 6 - 32 / size, py / size + 8 - 30 / size]
      for (const [shape, grey] of logo) if (inside(shape, u, v)) raw[(py * pw + px) + frame * pw * ph] = grey
    }
  }
}
const child = Bun.spawn([
  "ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${pw}x${ph}`, "-r", "50/7", "-i", "pipe:0",
  "-filter_complex", "split[a][b];[a]palettegen=max_colors=4:reserve_transparent=0:stats_mode=full[p];[b][p]paletteuse=dither=none", "-loop", "0", "public/mail/walk.gif"
], { stdin: "pipe" })
child.stdin.write(raw)
child.stdin.end()
if (await child.exited !== 0) throw new Error("ffmpeg could not write the GIF")
console.log(`walk.gif, ${pw}x${ph}, ${Math.round(Bun.file("public/mail/walk.gif").size / 1024)} KB`)
