// Draws the brand kit into public/brandkit: bun scripts/brandkit.ts [id ...]
// The sizes are in shared/brandkit.ts. Without names it draws everything and packs the zip.
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { $ } from "bun"
import { chromium } from "playwright-core"
import { artFile, readArt } from "../shared/art.ts"
import { KIT_IMAGES, KIT_ZIP, type KitImage, kitFile, kitName, type Scheme } from "../shared/brandkit.ts"
import { LOGO, MASCOT } from "../shared/logo.ts"
import { makeScene, smooth, threshold } from "../shared/scene.ts"

const asked = process.argv.slice(2)
const SCHEMES: ReadonlyArray<Scheme> = ["light", "dark"]
const INK = { light: "#000", dark: "#fff" }
const PAPER = { light: "#fff", dark: "#000" }

const art = async (name: string) => readArt(new Uint8Array(await Bun.file(`public${artFile(name)}`).arrayBuffer()))

/** An app's card, in dots: where its corner is and how wide it is. The picture's edge cuts it off. */
interface Card { readonly art: string; readonly title: string; readonly x: number; readonly y: number; readonly wide: number }
interface Look {
  /** Pixels in one dot. */
  readonly dot: number
  readonly cards: ReadonlyArray<Card>
  /** The mascot stands on the top edge of a card, so many dots from its left. */
  readonly walker: { readonly on: number; readonly at: number }
  /** Where the words are, in pixels. */
  readonly words: { readonly left: number; readonly top: number; readonly head: number; readonly logo: number; readonly gap: number; readonly lines: ReadonlyArray<string> }
}
const BILL = { art: "receipt", title: "Dinner bill" }
const GAME = { art: "game die", title: "Game night" }
const TRIP = { art: "sailboat", title: "Weekend trip" }
const ORDER = { art: "pizza", title: "Pizza order" }
const TWO = ["Describe an app", "and get a link"]
const ONE = ["Describe an app and get a link"]

const LOOKS: Record<string, Look> = {
  // A profile picture covers the lower left of the first five, and a phone cuts some off the sides.
  "linkedin-page": {
    dot: 8, words: { left: 700, top: 128, head: 84, logo: 104, gap: 56, lines: ONE },
    cards: [{ ...BILL, x: 238, y: 7, wide: 46 }, { ...GAME, x: 289, y: 33, wide: 46 }, { ...TRIP, x: 340, y: 7, wide: 46 }], walker: { on: 1, at: 7 }
  },
  "linkedin-profile": {
    dot: 8, words: { left: 840, top: 190, head: 128, logo: 136, gap: 64, lines: TWO },
    cards: [{ ...BILL, x: 230, y: 12, wide: 54 }, { ...GAME, x: 289, y: 40, wide: 54 }, { ...TRIP, x: 348, y: 12, wide: 54 }], walker: { on: 1, at: 11 }
  },
  "x-header": {
    dot: 10, words: { left: 200, top: 120, head: 144, logo: 160, gap: 72, lines: TWO },
    cards: [{ ...BILL, x: 140, y: 14, wide: 52 }, { ...GAME, x: 197, y: 42, wide: 52 }, { ...TRIP, x: 254, y: 14, wide: 52 }], walker: { on: 1, at: 10 }
  },
  // Its app shows any width in 150 pixels of height, so it cuts the sides on a phone and the top and bottom on a computer.
  "bluesky-banner": {
    dot: 10, words: { left: 360, top: 190, head: 130, logo: 136, gap: 62, lines: TWO },
    cards: [{ ...BILL, x: 146, y: 18, wide: 50 }, { ...GAME, x: 201, y: 46, wide: 50 }, { ...TRIP, x: 256, y: 18, wide: 50 }], walker: { on: 1, at: 9 }
  },
  // A phone shows only the 1120 pixels in the middle.
  "facebook-cover": {
    dot: 6, words: { left: 326, top: 122, head: 80, logo: 88, gap: 44, lines: TWO },
    cards: [{ ...BILL, x: 154, y: 16, wide: 42 }, { ...GAME, x: 200, y: 44, wide: 42 }, { ...TRIP, x: 246, y: 16, wide: 42 }], walker: { on: 1, at: 4 }
  },
  // Only the 1546 by 423 pixels in the middle show everywhere. A computer shows a strip as wide as the picture.
  "youtube-banner": {
    dot: 8, words: { left: 540, top: 574, head: 92, logo: 96, gap: 46, lines: TWO },
    cards: [{ ...BILL, x: 162, y: 70, wide: 46 }, { ...GAME, x: 213, y: 98, wide: 46 }, { ...TRIP, x: 264, y: 70, wide: 46 }, { ...ORDER, x: 315, y: 98, wide: 46 }], walker: { on: 1, at: 7 }
  },
  square: {
    dot: 6, words: { left: 84, top: 84, head: 118, logo: 108, gap: 52, lines: TWO },
    cards: [{ ...BILL, x: 14, y: 100, wide: 73 }, { ...GAME, x: 93, y: 126, wide: 73 }], walker: { on: 1, at: 22 }
  },
  portrait: {
    dot: 6, words: { left: 84, top: 84, head: 118, logo: 108, gap: 52, lines: TWO },
    cards: [{ ...BILL, x: 14, y: 108, wide: 73 }, { ...GAME, x: 93, y: 136, wide: 73 }], walker: { on: 1, at: 22 }
  },
  // A phone's own buttons cover the top and the bottom of a story.
  story: {
    dot: 6, words: { left: 84, top: 270, head: 128, logo: 120, gap: 60, lines: TWO },
    cards: [{ ...BILL, x: 14, y: 140, wide: 73 }, { ...GAME, x: 93, y: 172, wide: 73 }, { ...TRIP, x: 14, y: 248, wide: 73 }, { ...ORDER, x: 93, y: 280, wide: 73 }], walker: { on: 1, at: 22 }
  },
  "link-preview": {
    dot: 6, words: { left: 144, top: 300, head: 168, logo: 176, gap: 92, lines: TWO },
    cards: [{ ...BILL, x: 236, y: 30, wide: 84 }, { ...GAME, x: 326, y: 74, wide: 84 }], walker: { on: 1, at: 22 }
  },
  github: {
    dot: 8, words: { left: 170, top: 330, head: 160, logo: 168, gap: 88, lines: TWO },
    cards: [{ ...BILL, x: 176, y: 14, wide: 73 }, { ...GAME, x: 255, y: 48, wide: 73 }], walker: { on: 1, at: 18 }
  },
  "product-hunt": {
    dot: 8, words: { left: 170, top: 440, head: 160, logo: 168, gap: 88, lines: TWO },
    cards: [{ ...BILL, x: 176, y: 34, wide: 73 }, { ...GAME, x: 255, y: 74, wide: 73 }], walker: { on: 1, at: 18 }
  },
  wide: {
    dot: 6, words: { left: 120, top: 300, head: 124, logo: 128, gap: 68, lines: TWO },
    cards: [{ ...BILL, x: 180, y: 30, wide: 72 }, { ...GAME, x: 257, y: 70, wide: 72 }], walker: { on: 1, at: 18 }
  }
}

const pathOf = (wide: number, high: number, dot: number, on: (x: number, y: number) => boolean) => {
  let path = ""
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    if (!on(x, y)) continue
    const from = x
    while (x + 1 < wide && on(x + 1, y)) x++
    path += `M${from * dot} ${y * dot}h${(x - from + 1) * dot}v${dot}H${from * dot}z`
  }
  return path
}
/** The card as it is in the app: black in both, with its dots lighter. */
const cardOf = async (card: Card, dot: number, scheme: Scheme, width: number, height: number) => {
  const [wide, high] = [card.wide, Math.round(card.wide * 1.4)]
  const scene = makeScene(wide, high, { words: true })
  scene.setPicture(await art(card.art))
  const tones = new Float32Array(wide * high)
  scene.tones(tones, { time: 2.2, dark: true, formed: 1, printed: 1, sinceReady: null, slip: 0, taps: [] })
  const size = wide * dot
  // Bare paper along the card's edge, so the edge stays straight.
  const edge = (x: number, y: number) => smooth(1, wide * 0.16, Math.min(x, y, wide - 1 - x))
  // Fewer dots around the picture than in the app: this has to read at the size of a stamp.
  const shown = (x: number, y: number) => {
    const tone = tones[y * wide + x]!
    return tone * (0.45 + 0.55 * smooth(0.22, 0.45, tone)) * edge(x, y)
  }
  // Half a name is worse than none.
  const named = (card.y + high) * dot - size * 0.075 < height && card.x * dot + size * (0.13 + card.title.length * 0.045) < width
  return `<div class="card" style="left:${card.x * dot}px;top:${card.y * dot}px;width:${size}px;height:${high * dot}px;border-radius:${size * 0.08}px;${scheme === "dark" ? `box-shadow:0 0 0 ${dot / 3}px #444` : ""}">
<svg width="${size}" height="${high * dot}" shape-rendering="crispEdges"><path fill="#fff" d="${pathOf(wide, high, dot, (x, y) => shown(x, y) > threshold(x, y))}"/></svg>
${named ? `<b style="left:${size * 0.08}px;bottom:${size * 0.075}px;font-size:${size * 0.085}px">${card.title}</b>` : ""}</div>`
}
/** The mascot, whose lighter parts are dots of the same size as all the others. */
const walkerOf = ({ cards, dot, walker }: Look, scheme: Scheme) => {
  const card = cards[walker.on]!
  const unit = dot / 2
  const [left, top] = [(card.x + walker.at) * dot, card.y * dot - 60 * unit]
  return `<svg class="walker" style="left:${left}px;top:${top}px" width="${64 * unit}" height="${64 * unit}" viewBox="0 0 64 64" shape-rendering="crispEdges" fill="${INK[scheme]}"><path fill-rule="evenodd" d="${MASCOT.body}${MASCOT.legs}${MASCOT.bodyDots}${MASCOT.legsDots}"/></svg>`
}

const logo = (ink: string, box = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO.box}" ${box} fill="${ink}"><path d="${LOGO.front}"/><path fill-opacity=".55" d="${LOGO.turns}"/><path fill-opacity=".25" d="${LOGO.behind}"/></svg>`
const MARK = `<path fill-rule="evenodd" d="${MASCOT.body}${MASCOT.legs}"/><path fill-opacity=".55" d="${MASCOT.bodyTone}${MASCOT.legsTone}"/>`
/** The drawings that are vectors. The profile picture stays whole when it is cut to a circle, and the icon has its own corner. */
const vectorOf = (id: string, scheme: Scheme): string => {
  const [ink, paper] = [INK[scheme], PAPER[scheme]]
  const svg = (box: string, width: number, height: number, inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${width}" height="${height}">${inside}</svg>\n`
  if (id === "logo") return `${logo(ink, 'width="268" height="108"')}\n`
  if (id === "mascot") return svg("4 4 58 56", 232, 224, `<g fill="${ink}">${MARK}</g>`)
  if (id === "profile") return svg("0 0 64 64", 512, 512, `<rect width="64" height="64" fill="${paper}"/><g fill="${ink}" transform="translate(11.21 11.52) scale(.64)">${MARK}</g>`)
  return svg("0 0 64 64", 512, 512, `<rect width="64" height="64" rx="15" fill="${paper}"/><g fill="${ink}" transform="translate(8.6 9.6) scale(.7)">${MARK}</g>`)
}

const font = Buffer.from(await Bun.file("node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2").arrayBuffer()).toString("base64")
const drawn = async ({ id, width, height, vector }: KitImage, scheme: Scheme) => {
  if (vector === true) return vectorOf(id, scheme).replace(/ width="\d+" height="\d+"/, ` width="${width}" height="${height}"`)
  const look = LOOKS[id]!
  const { cards, dot, words } = look
  return `${walkerOf(look, scheme)}${(await Promise.all(cards.map((card) => cardOf(card, dot, scheme, width, height)))).join("")}
<div class="words" style="left:${words.left}px;top:${words.top}px;gap:${words.gap}px;font-size:${words.head}px">${logo(INK[scheme], `height="${words.logo}"`)}<h1>${words.lines.join("<br>")}</h1></div>`
}

await mkdir("public/brandkit", { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
for (const image of KIT_IMAGES.filter(({ id }) => asked.length === 0 || asked.includes(id))) {
  for (const scheme of SCHEMES) {
    const page = await browser.newPage({ viewport: { width: image.width, height: image.height } })
    // The logos and the icon's corners stay clear.
    const clear = image.vector === true && image.id !== "profile"
    await page.setContent(`<!doctype html><style>
@font-face { font-family: Geist; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { position: relative; width: ${image.width}px; height: ${image.height}px; overflow: hidden; font-family: Geist; color: ${INK[scheme]}; background: ${clear ? "transparent" : PAPER[scheme]}; }
svg { display: block; }
.card, .walker, .words { position: absolute; }
.card { overflow: hidden; corner-shape: squircle; background: #000; color: #fff; }
.card > b { position: absolute; font-weight: 600; letter-spacing: -0.02em; white-space: nowrap; }
.words { display: flex; flex-direction: column; align-items: flex-start; }
h1 { font-size: 1em; line-height: 1.04; letter-spacing: -0.045em; font-weight: 600; white-space: nowrap; }
</style>${await drawn(image, scheme)}`)
    await page.evaluate("document.fonts.ready")
    const file = `public${kitFile(image.id, scheme)}`
    const shoot = () => page.screenshot({ path: file, omitBackground: clear })
    // A busy computer sometimes refuses the first time.
    await shoot().catch(() => page.waitForTimeout(500).then(shoot))
    await page.close()
    if (image.vector === true) await Bun.write(`public${kitFile(image.id, scheme, "svg")}`, vectorOf(image.id, scheme))
    console.log(file, Math.round(Bun.file(file).size / 1024), "KB")
  }
}
await browser.close()

// One folder for each, with everything in it. The same files make the same zip.
if (asked.length === 0) {
  const zip = `${process.cwd()}/public${KIT_ZIP}`
  const folder = await mkdtemp(`${tmpdir()}/pecu-brandkit-`)
  for (const scheme of SCHEMES) for (const { id, vector } of KIT_IMAGES) for (const type of vector === true ? ["png", "svg"] as const : ["png"] as const) {
    await Bun.write(`${folder}/${scheme}/${kitName(id, scheme, type)}`, Bun.file(`public${kitFile(id, scheme, type)}`))
  }
  await rm(zip, { force: true })
  await $`find light dark -exec touch -d 2026-01-01T00:00:00Z {} + && find light dark -type f | sort | TZ=UTC zip -X -q -@ ${zip}`.cwd(folder)
  await rm(folder, { recursive: true })
  console.log(zip, Math.round(Bun.file(zip).size / 1024), "KB")
}
