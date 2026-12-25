import { cloudBalls, makeScene, threshold } from "../shared/scene.ts"
import { CELL, pairDots } from "./dots.ts"
import { type Box, type Colours, type FromFlight, type ToFlight, TRAVEL, SPREAD } from "./flight-plan.ts"

// The flight from the prompt to the card, drawn by the graphics chip and away from the page's own thread: the next page loads while
// the dots are in the air, and nothing it does can hold them up.

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToFlight>) => void) | null; postMessage: (message: FromFlight) => void }

const HEAD = `#version 300 es
precision highp float;
uniform vec2 window_;
uniform float dense;
uniform vec4 box;
uniform float reach;
`
/** The new colour spreads from the middle of the box, in dots at its edge. */
const TURNED = `
float bayer(vec2 cell) { ivec2 c = ivec2(cell) & 7; int v = 0; for (int i = 0; i < 3; i++) { int x = (c.x >> i) & 1; int y = (c.y >> i) & 1; v |= ((x ^ y) << (5 - 2 * i)) | (y << (4 - 2 * i)); } return (float(v) + 0.5) / 64.0; }
float turned(vec2 at) { return clamp((reach - distance(at, box.xy + box.zw * 0.5)) / 36.0 + 0.5, 0.0, 1.0); }
`
const DOTS = [`${HEAD}${TURNED}
in vec2 from_; in vec2 to_; in vec3 how;
uniform float time; uniform float travel; uniform vec2 shift; uniform vec4 pageInk; uniform vec4 cardInk;
out vec4 ink;
void main() {
  float t = clamp((time - how.x) / travel, 0.0, 1.0);
  // Some phones' chips have no answer for a power of nothing, here and below.
  float q = pow(max(t, 1e-6), 0.72);
  float p = q * q * (3.0 - 2.0 * q);
  vec2 at = (mix(from_, to_, p) + how.yz * sin(3.14159265 * p)) * ${CELL}.0 + shift * p + ${CELL / 2}.0;
  bool inside = all(greaterThanEqual(at, box.xy)) && all(lessThan(at, box.xy + box.zw));
  ink = inside && turned(at) > 0.5 ? cardInk : pageInk;
  gl_Position = vec4(at / window_ * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  gl_PointSize = ${CELL}.0 * dense;
}`, `#version 300 es
precision mediump float; in vec4 ink; out vec4 colour; void main() { colour = ink; }`] as const
/** A rectangle of the window, for the two below. */
const PLATE = `${HEAD}
uniform vec4 plate; out vec2 at;
void main() { vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)); at = plate.xy + corner * plate.zw; gl_Position = vec4(at / window_ * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0); }`
const FIELD = [PLATE, `${HEAD}${TURNED}
in vec2 at; uniform float corner; uniform vec4 pagePaper; uniform vec4 pageLine; uniform vec4 cardPaper; uniform vec4 cardLine; out vec4 colour;
void main() {
  vec2 q = abs(at - box.xy - box.zw * 0.5) - box.zw * 0.5 + corner;
  // A little squarer than a circle, as the corners on the page are.
  vec2 o = max(q, 1e-4);
  float far = min(max(q.x, q.y), 0.0) + pow(pow(o.x, 2.6) + pow(o.y, 2.6), 1.0 / 2.6) - corner;
  float cover = clamp(0.5 - far * dense, 0.0, 1.0);
  bool fresh = turned(at) > bayer(floor(at / ${CELL}.0));
  float line = clamp(0.5 + (far + 1.0) * dense, 0.0, 1.0);
  colour = mix(fresh ? cardPaper : pagePaper, fresh ? cardLine : pageLine, line) * cover;
}`] as const
// The same cloud as shared/scene.ts draws on the card, at the same moment, so that nobody sees one take over from the other.
const CLOUD = [PLATE, `${HEAD}${TURNED}
in vec2 at; uniform vec2 cells; uniform float now; uniform vec3 balls[6]; uniform vec4 cardInk; out vec4 colour;
void main() {
  vec2 cell = floor((at - plate_()) / ${CELL}.0);
  float x = cell.x; float y = cell.y;
  float wave = 0.5 + 0.25 * (sin(x * 0.055 + now * 0.55 + sin(y * 0.047 - now * 0.31) * 1.8) + sin(y * 0.075 - now * 0.42 + sin(x * 0.036 + now * 0.23) * 2.1));
  float sum = 0.0;
  for (int i = 0; i < 6; i++) { vec2 d = vec2(x - balls[i].x, (y - balls[i].y) * 1.15); sum += balls[i].z / (dot(d, d) + balls[i].z * 0.5); }
  float tone = smoothstep(0.85, 2.1, sum) * (0.3 + 0.62 * wave) * (1.0 - smoothstep(0.66, 0.77, y / cells.y));
  if (tone <= bayer(cell)) discard;
  colour = cardInk;
}`.replace("plate_()", "box.xy")] as const

const makePainter = (canvas: OffscreenCanvas) => {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false })
  if (gl === null) return null
  canvas.addEventListener("webglcontextlost", () => scope.postMessage({ kind: "off" }))
  const program = ([vertex, fragment]: readonly [string, string]) => {
    const made = gl.createProgram()
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(made, shader)
    }
    gl.linkProgram(made)
    if (gl.getProgramParameter(made, gl.LINK_STATUS) !== true) throw new Error("a shader didn't compile")
    const places = new Map<string, WebGLUniformLocation | null>()
    const place = (name: string) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(made, name))
      return places.get(name)!
    }
    return { made, set: (values: Record<string, number | ReadonlyArray<number>>) => {
      gl.useProgram(made)
      for (const [name, value] of Object.entries(values)) {
        if (typeof value === "number") gl.uniform1f(place(name), value)
        else if (name === "balls") gl.uniform3fv(place(name), value)
        else if (value.length === 2) gl.uniform2fv(place(name), value)
        else gl.uniform4fv(place(name), value)
      }
    } }
  }
  const [dots, field, cloud] = [program(DOTS), program(FIELD), program(CLOUD)]
  const plates = gl.createVertexArray()
  const flock = gl.createVertexArray()
  let count = 0
  return {
    lost: () => gl.isContextLost(),
    size: (width: number, height: number) => {
      canvas.width = width
      canvas.height = height
    },
    load: (paths: ReturnType<typeof pairDots>) => {
      count = paths.count
      const all = new Float32Array(count * 7)
      for (let at = 0; at < count; at++) all.set([paths.fromX[at]!, paths.fromY[at]!, paths.toX[at]!, paths.toY[at]!, paths.wait[at]!, paths.bendX[at]!, paths.bendY[at]!], at * 7)
      gl.bindVertexArray(flock)
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW)
      for (const [name, size, from] of [["from_", 2, 0], ["to_", 2, 2], ["how", 3, 4]] as const) {
        const place = gl.getAttribLocation(dots.made, name)
        gl.enableVertexAttribArray(place)
        gl.vertexAttribPointer(place, size, gl.FLOAT, false, 28, from * 4)
      }
    },
    draw: (shot: {
      readonly window: readonly [number, number]; readonly dense: number; readonly box: Box; readonly reach: number; readonly corner: number; readonly colours: Colours
      readonly time: number; readonly shift: readonly [number, number]; readonly cloud: { readonly now: number; readonly cells: readonly [number, number]; readonly balls: ReadonlyArray<number> } | null
    }) => {
      const { box, colours } = shot
      const shared = { window_: shot.window, dense: shot.dense, box: [box.left, box.top, box.width, box.height], reach: shot.reach }
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.bindVertexArray(plates)
      field.set({ ...shared, plate: [box.left - 1, box.top - 1, box.width + 2, box.height + 2], corner: shot.corner, pagePaper: colours.pagePaper, pageLine: colours.pageLine, cardPaper: colours.cardPaper, cardLine: colours.cardLine })
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      if (shot.cloud !== null) {
        cloud.set({ ...shared, plate: shared.box, cells: shot.cloud.cells, now: shot.cloud.now, balls: shot.cloud.balls, cardInk: colours.cardInk })
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      } else if (count > 0) {
        gl.bindVertexArray(flock)
        dots.set({ ...shared, time: shot.time, travel: TRAVEL, shift: shot.shift, pageInk: colours.pageInk, cardInk: colours.cardInk })
        gl.drawArrays(gl.POINTS, 0, count)
      }
    }
  }
}

let painter: ReturnType<typeof makePainter> = null
let scene: { readonly width: number; readonly height: number; readonly tones: ReturnType<typeof makeScene>["tones"] } | null = null
const sceneOf = (width: number, height: number) => {
  if (scene?.width !== width || scene.height !== height) scene = makeScene(width, height, { words: true })
  return scene
}
/** Where the card's dots are at a moment, in cells of the window. */
const cloudCells = (cells: readonly [number, number], now: number, box: Box): Array<number> => {
  const [width, height] = cells
  const tones = new Float32Array(width * height)
  sceneOf(width, height).tones(tones, { time: now, dark: true, formed: 0, printed: 0, sinceReady: null, slip: 0, taps: [] })
  const found: Array<number> = []
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (tones[i]! > threshold(x, y)) found.push(x + box.left / CELL, y + box.top / CELL)
  return found
}
const later = (work: () => void) => typeof requestAnimationFrame === "function" ? requestAnimationFrame(work) : setTimeout(work, 16)
/** Off at once, so the press is answered, and slow into its place. The dots' shader has the same. */
const off = (t: number) => {
  const q = t ** 0.72
  return q * q * (3 - 2 * q)
}

const fly = (order: Extract<ToFlight, { kind: "go" }>) => {
  if (painter === null || painter.lost()) return scope.postMessage({ kind: "off" })
  const paint = painter
  /** Seconds on the page's own clock, which the card goes by too. */
  const clock = () => (performance.timeOrigin + performance.now() - order.origin) / 1000
  const { cells, colours, dense, from, to } = order
  paint.size(Math.round(order.width * dense), Math.round(order.height * dense))
  // The dots go where the cloud's dots will be when the last of them arrives.
  paint.load(pairDots(order.words, cloudCells(cells, clock() + TRAVEL + SPREAD, to), { travel: TRAVEL, spread: SPREAD, bend: 26 }))
  const start = clock()
  /** Where the card turned out to be, and since when that is known. */
  let place: { readonly box: Box; readonly since: number } | null = null
  let told = false
  let landed: number | null = null
  let frames = 0
  let longest = 0
  let before = start
  const step = () => {
    const now = clock()
    const time = now - start
    if (landed === null && frames++ > 0) longest = Math.max(longest, Math.round((now - before) * 1000))
    before = now
    const p = off(Math.min(1, time / 0.66))
    // If the page put it a little elsewhere, everything drifts over there instead of jumping.
    const over = place === null ? 0 : 1 - (1 - Math.min(1, (now - place.since) / 0.25)) ** 3
    const shift = [((place?.box.left ?? to.left) - to.left) * over, ((place?.box.top ?? to.top) - to.top) * over] as const
    const between = (a: number, b: number) => a + (b - a) * p
    const box = { left: between(from.left, to.left + shift[0]), top: between(from.top, to.top + shift[1]), width: between(from.width, to.width), height: between(from.height, to.height) }
    const there = time >= TRAVEL + SPREAD
    paint.draw({
      window: [order.width, order.height], dense, box, corner: between(10, 14), colours, time, shift,
      reach: p === 1 ? 1e5 : Math.max(-40, (p * 1.5 - 0.35) * Math.hypot(box.width, box.height) * 0.6),
      cloud: there ? { now, cells, balls: cloudBalls(cells[0], cells[0] / 2, middleOf(cells), now).flatMap(({ x, y, r }) => [x, y, r]) } : null
    })
    if (time === 0 || !told) {
      told = true
      scope.postMessage({ kind: "up" })
    }
    if (there && place !== null && over === 1 && landed === null) {
      landed = now
      scope.postMessage({ kind: "down", frames, longest })
    }
    // Nobody came for it, or nobody took it off the card.
    if (landed === null ? time > 12 : now - landed > 2) return scope.postMessage({ kind: "off" })
    later(step)
  }
  land = (box) => { place ??= { box, since: clock() } }
  step()
}

/** The middle of the cloud, as shared/scene.ts has it. */
const middleOf = ([width, height]: readonly [number, number]) => {
  const size = Math.round(Math.min(width * 0.8, height * 0.6))
  return Math.round(height * 0.38 - size / 2) + size / 2
}
let land: (box: Box) => void = () => undefined

scope.onmessage = ({ data }) => {
  try {
    if (data.kind === "warm") {
      painter = makePainter(data.canvas)
      if (painter === null) return scope.postMessage({ kind: "off" })
      if (!data.rehearse) return
      // Shaders are only really made when something is drawn with them, and code runs slowly the first few times.
      const box = { left: 0, top: 0, width: 8, height: 8 }
      const none = [0, 0, 0, 0] as const
      const colours = { pageInk: none, pagePaper: none, pageLine: none, cardInk: none, cardPaper: none, cardLine: none }
      painter.size(8, 8)
      for (let at = 0; at < 3; at++) painter.load(pairDots(Array.from({ length: 1800 }, (_, n) => (n * 37) % 160), cloudCells(data.cells, at, box), { travel: TRAVEL, spread: SPREAD, bend: 26 }))
      for (const cloud of [null, { now: 0, cells: data.cells, balls: Array.from({ length: 18 }, () => 1) }]) painter.draw({ window: [8, 8], dense: 1, box, reach: 0, corner: 2, colours, time: 0, shift: [0, 0], cloud })
    } else if (data.kind === "go") fly(data)
    else land(data.box)
  } catch {
    scope.postMessage({ kind: "off" })
  }
}
