// Draws the picture chats show for pecu.app itself: bun scripts/share.ts [file]
// A sentence comes apart into dots, and they land as its app.
import { chromium } from "playwright-core"
import { artFile, readArt } from "../shared/art.ts"
import { LOGO } from "../shared/logo.ts"
import { chance, makeScene, smooth, threshold } from "../shared/scene.ts"

const [out = "public/share.png"] = process.argv.slice(2)
const HEAD = ["Describe an app", "and get a link"]
const ASK = "Split tonight's dinner bill between six of us"
/** The picture's size, and that of one dot, in CSS pixels. It is saved at twice that. */
const WIDE = 1200
const HIGH = 630
const DOT = 3

const art = async (name: string) => readArt(new Uint8Array(await Bun.file(`public${artFile(name)}`).arrayBuffer()))
/** Rows of dots as one path, each `DOT` wide. */
const pathOf = (width: number, height: number, on: (x: number, y: number) => boolean) => {
  let path = ""
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!on(x, y)) continue
    const from = x
    while (x + 1 < width && on(x + 1, y)) x++
    path += `M${from * DOT} ${y * DOT}h${(x - from + 1) * DOT}v${DOT}H${from * DOT}z`
  }
  return path
}
const tonesOf = async (name: string, width: number, height: number, words: boolean) => {
  const scene = makeScene(width, height, { words })
  scene.setPicture(await art(name))
  const tones = new Float32Array(width * height)
  scene.tones(tones, { time: 2.2, dark: true, formed: 1, printed: 1, sinceReady: null, slip: 0, taps: [] })
  return tones
}
const card = async (name: string, title: string, width: number, style: string, keep: (x: number, y: number) => number = () => 1) => {
  const height = Math.round(width * 1.4)
  const tones = await tonesOf(name, width, height, true)
  const path = pathOf(width, height, (x, y) => tones[y * width + x]! > threshold(x, y) && keep(x, y) > chance(y * width + x + 5))
  return `<div class="card" style="width:${width * DOT}px;height:${height * DOT}px;${style}"><svg width="${width * DOT}" height="${height * DOT}" shape-rendering="crispEdges"><path fill="#fff" d="${path}"/></svg><b>${title}</b></div>`
}
const logo = (high: number) => `<svg class="logo" viewBox="${LOGO.box}" height="${high}" fill="currentColor"><path d="${LOGO.front}"/><path d="${LOGO.turns}" fill-opacity=".55"/><path d="${LOGO.behind}" fill-opacity=".25"/></svg>`
const dots = (ink: string, tone: (x: number, y: number) => number) =>
  `<svg class="ground" width="${WIDE}" height="${HIGH}" shape-rendering="crispEdges"><path fill="${ink}" d="${pathOf(WIDE / DOT, HIGH / DOT, (x, y) => tone(x, y) > threshold(x, y))}"/></svg>`
const cloud = (cx: number, cy: number, wide: number, strong: number) => (x: number, y: number) => {
  const far = ((x - cx) / wide) ** 2 + ((y - cy) / (wide * 0.8)) ** 2
  return Math.exp(-far * 1.6) * strong * (0.75 + 0.25 * Math.sin(x * 0.05 + Math.sin(y * 0.06) * 2)) - 0.015
}
const words = (style = "") => `<div class="words" style="${style}">${logo(92)}<h1>${HEAD.join("<br>")}</h1></div>`

const width = 118
const left = 262
const top = 22
const height = Math.round(width * 1.4)
// Dots on their way from the end of the sentence into the card: one bright strand that opens up as it gets there.
const flying = new Set<number>()
for (let n = 0; n < 5600; n++) {
  const t = chance(n) ** 0.62
  const lane = chance(n + 9000) + chance(n + 18000) - 1
  const open = 9 + 58 * smooth(0.15, 1, t)
  const from = { x: 166, y: 171 }
  const to = { x: left + 46, y: top + 66 }
  const x = from.x + (to.x - from.x) * t + (chance(n + 27000) - 0.5) * 16
  const y = from.y + (to.y - from.y) * smooth(0, 1, t) + lane * open + Math.sin(t * 7 + lane * 2.4) * 7 * Math.sin(Math.PI * t)
  // Inside the card they thin out, as the picture takes over.
  if (chance(n + 45000) < (0.35 + 0.65 * smooth(0, 0.3, t)) * (1 - smooth(left - 6, left + 44, x))) flying.add(Math.round(y) * 400 + Math.round(x))
}
// The words stay clear.
const clear = (x: number, y: number) => x < 194 && y < 134 || x < 164
const body = dots("#fff", (x, y) => x < 214 ? 0 : cloud(left + width / 2, top + height / 2, 100, 0.3)(x, y)) +
    await card("receipt", "Dinner bill", width, `left:${left * DOT}px;top:${top * DOT}px`, (x) => smooth(-4, 40, x)) +
    dots("#fff", (x, y) => flying.has(y * 400 + x) && !clear(x, y) ? 2 : 0) +
    words("top:72px") + `<p class="ask">${ASK}</p>`

const font = Buffer.from(await Bun.file("node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2").arrayBuffer()).toString("base64")
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
const page = await (await browser.newContext({ viewport: { width: WIDE, height: HIGH }, deviceScaleFactor: 2 })).newPage()
await page.setContent(`<!doctype html><style>
@font-face { font-family: Geist; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { position: relative; width: ${WIDE}px; height: ${HIGH}px; overflow: hidden; font-family: Geist; background: #000; color: #fff; }
.ground, .card, .words, .ask { position: absolute; }
.ground { inset: 0; }
.words { left: 72px; top: 0; display: flex; flex-direction: column; gap: 44px; }
.logo { align-self: flex-start; overflow: visible; }
h1 { font-size: 74px; line-height: 1.04; letter-spacing: -0.04em; font-weight: 650; }
.ask { left: 72px; top: 462px; width: 440px; font-size: 36px; line-height: 1.25; letter-spacing: -0.02em; color: #a1a1a1; }
.card { overflow: hidden; border-radius: 28px; corner-shape: squircle; background: #000; box-shadow: 0 0 0 1.5px #3a3a3a, 0 24px 50px -12px rgb(0 0 0 / .45); }
.card > svg { display: block; }
.card > b { position: absolute; left: 28px; bottom: 26px; color: #fff; font-size: 30px; font-weight: 600; letter-spacing: -0.02em; }
</style>${body}`)
await page.evaluate("document.fonts.ready")
await page.screenshot({ path: out })
await browser.close()
console.log(out, Math.round(Bun.file(out).size / 1024), "KB")
