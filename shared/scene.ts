import type { Picture } from "./art.ts"

/** Ordered dithering on an 8 by 8 Bayer matrix. */
const BAYER = Float32Array.from([
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21
], (value) => (value + 0.5) / 64)
export const threshold = (x: number, y: number): number => BAYER[((y & 7) << 3) | (x & 7)]!

export const clamp = (value: number, low = 0, high = 1) => value < low ? low : value > high ? high : value
export const smooth = (from: number, to: number, value: number) => {
  const t = clamp((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}
/** A fixed random number from 0 to 1 for a whole number. */
export const chance = (n: number): number => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export interface Tap {
  /** In cells. */
  readonly x: number
  readonly y: number
  /** Seconds, on the same clock as `Look.time`. */
  readonly at: number
}

export interface Look {
  readonly time: number
  /** True when the dots are lighter than the card. */
  readonly dark: boolean
  /** 0: only the cloud. 1: only the picture. */
  readonly formed: number
  /** How much of the picture is printed, top to bottom. */
  readonly printed: number
  /** Seconds since it got ready, for the light that passes over it once. */
  readonly sinceReady: number | null
  /** 0 to 1: how badly the rows slip. */
  readonly slip: number
  readonly taps: ReadonlyArray<Tap>
}

/** How long one tap's ring is seen, in seconds. */
export const TAP_LIFE = 1.1
export const SHINE = 0.9

const PUFFS = Array.from({ length: 6 }, (_, n) => ({
  speed: 0.35 + chance(n) * 0.4,
  from: chance(n + 20) * 6.28,
  far: 0.1 + chance(n + 40) * 0.17,
  radius: 0.13 + chance(n + 60) * 0.1
}))
/** The puffs a card's cloud is made of at a moment, around its middle. `r` is squared. src/flight.worker.ts draws the same cloud. */
export const cloudBalls = (width: number, cx: number, cy: number, time: number) =>
  PUFFS.map((puff) => ({
    x: cx + Math.cos(time * puff.speed + puff.from) * puff.far * width * 1.15,
    y: cy + Math.sin(time * puff.speed * 1.3 + puff.from) * puff.far * width * 0.8,
    r: (puff.radius * width) ** 2
  }))

/**
 * What a card shows, as a tone from 0 to 1 for each cell: a cloud while nobody knows what it will be, then the app's
 * picture. The words under it stand on clear ground, so the tone fades out before them.
 */
export const makeScene = (width: number, height: number, options: { readonly words: boolean }) => {
  const count = width * height
  const wordsFrom = options.words ? 0.66 : 0.92
  const wordsAt = options.words ? 0.77 : 1.04
  const size = Math.round(Math.min(width * 0.8, height * (options.words ? 0.6 : 0.8)))
  const left = Math.round((width - size) / 2)
  const top = Math.round(options.words ? height * 0.38 - size / 2 : (height - size) / 2)
  const cx = width / 2
  const cy = top + size / 2

  const light = new Float32Array(count)
  const there = new Uint8Array(count)
  const rim = new Uint8Array(count)
  const slopeX = new Float32Array(count)
  const slopeY = new Float32Array(count)
  const halo = new Float32Array(count)
  const fade = new Float32Array(height)
  for (let y = 0; y < height; y++) {
    fade[y] = 1 - smooth(wordsFrom, wordsAt, y / height)
    for (let x = 0; x < width; x++) {
      const dx = (x - cx) / (width * 0.62)
      const dy = (y - cy) / (width * 0.62)
      halo[y * width + x] = Math.exp(-(dx * dx + dy * dy) * 1.9)
    }
  }

  const setPicture = (picture: Picture) => {
    light.fill(0)
    there.fill(0)
    rim.fill(0)
    const scale = picture.size / size
    const at = (x: number, y: number) =>
      x < 0 || y < 0 || x >= picture.size || y >= picture.size ? 0 : (y | 0) * picture.size + (x | 0)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = at(x * scale, y * scale)
        const to = (top + y) * width + left + x
        if (picture.there[from]! < 0.5) continue
        there[to] = 1
        light[to] = picture.light[from]!
      }
    }
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const i = y * width + x
        if (there[i] === 1) {
          const here = light[i]!
          slopeX[i] = (there[i + 2] === 1 ? light[i + 2]! : here) - (there[i - 2] === 1 ? light[i - 2]! : here)
          slopeY[i] = (there[i + 2 * width] === 1 ? light[i + 2 * width]! : here) - (there[i - 2 * width] === 1 ? light[i - 2 * width]! : here)
        } else if (there[i - 1] === 1 || there[i + 1] === 1 || there[i - width] === 1 || there[i + width] === 1 || there[i - 2] === 1 || there[i + 2] === 1 || there[i - 2 * width] === 1 || there[i + 2 * width] === 1) {
          rim[i] = 1
        }
      }
    }
  }

  const tones = (out: Float32Array, look: Look) => {
    const { time, dark, formed } = look
    const turnX = Math.cos(time * 0.7) * 0.75
    const turnY = Math.sin(time * 0.7) * 0.75
    const balls = formed < 1 ? cloudBalls(width, cx, cy, time) : []
    const taps = look.taps.filter((tap) => time - tap.at >= 0 && time - tap.at < TAP_LIFE)
    // The printing edge runs a little past both ends, so 0 shows nothing and 1 shows everything.
    const edge = top - 14 + look.printed * (size + 28)
    const shine = look.sinceReady !== null && look.sinceReady < SHINE ? look.sinceReady / SHINE : null
    const shineAt = shine === null ? 0 : -0.35 * width + (1 - (1 - shine) ** 2) * (width + height) * 1.15
    const beat = Math.floor(time * 7)
    for (let y = 0; y < height; y++) {
      const down = fade[y]!
      const row = y * width
      if (down === 0) {
        out.fill(0, row, row + width)
        continue
      }
      let shift = 0
      if (look.slip > 0) {
        const band = Math.floor(y / 7)
        if (chance(band * 31 + beat) < 0.22 + look.slip * 0.3) shift = Math.round((chance(band * 17 + beat * 3) - 0.5) * 26 * look.slip)
      }
      for (let x = 0; x < width; x++) {
        const i = row + x
        const wave = 0.5 + 0.25 * (Math.sin(x * 0.055 + time * 0.55 + Math.sin(y * 0.047 - time * 0.31) * 1.8) +
          Math.sin(y * 0.075 - time * 0.42 + Math.sin(x * 0.036 + time * 0.23) * 2.1))
        let ring = 0
        let from = i
        if (shift !== 0) from = row + clamp(x - shift, 0, width - 1)
        for (const tap of taps) {
          const age = (time - tap.at) / TAP_LIFE
          const dx = x - tap.x
          const dy = y - tap.y
          const far = Math.sqrt(dx * dx + dy * dy)
          const near = 1 - Math.abs(far - age * width * 0.5) / 7
          if (near <= 0) continue
          const push = near * (1 - age)
          ring = Math.max(ring, push)
          if (far > 0.5) {
            const px = Math.round(x - (dx / far) * push * 6)
            const py = Math.round(y - (dy / far) * push * 6)
            if (px >= 0 && py >= 0 && px < width && py < height) from = py * width + px
          }
        }

        let cloud = 0
        if (formed < 1) {
          let sum = 0
          for (const ball of balls) {
            const dx = x - ball.x
            const dy = (y - ball.y) * 1.15
            sum += ball.r / (dx * dx + dy * dy + ball.r * 0.5)
          }
          cloud = smooth(0.85, 2.1, sum) * (0.3 + 0.62 * wave)
        }

        let picture = 0
        if (formed > 0) {
          const ground = halo[i]! * (0.16 + 0.34 * wave)
          let full = ground
          if (there[from] === 1) {
            const lit = clamp(light[from]! + (slopeX[from]! * turnX + slopeY[from]! * turnY) * 0.55, 0.02, 0.98)
            full = dark ? lit : 1 - lit
          } else if (rim[from] === 1) full = 0
          const shown = smooth(edge + 5, edge - 9, y + (chance(x * 7 + 3) - 0.5) * 9)
          const ghost = there[from] === 1 ? 0.1 + 0.12 * wave : ground * 0.5
          // The row being printed is the darkest.
          const head = look.printed < 1 && there[from] === 1 ? smooth(9, 0, Math.abs(y - edge + 1)) * 0.65 : 0
          picture = Math.max(ghost + (full - ghost) * shown, head)
        }

        let tone = cloud + (picture - cloud) * smooth(0, 1, formed * 1.6 - chance(i) * 0.6)
        if (ring > 0) tone = there[from] === 1 ? tone + (0.5 - tone) * ring * 0.35 : tone + ring * 0.55
        if (shine !== null) {
          const near = 1 - Math.abs(x + y * 0.55 - shineAt) / 16
          if (near > 0) tone = there[i] === 1 ? tone * (1 - near * 0.85) : tone + near * 0.4
        }
        out[i] = tone * down
      }
    }
  }

  return { width, height, setPicture, tones, center: { x: cx, y: cy }, size }
}
export type Scene = ReturnType<typeof makeScene>
