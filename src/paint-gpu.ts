import { draw, effect, frame, type Gpu, init, storage, surface } from "vgpu"
import { CELL } from "./dots.ts"
import { type Colours, type HeroPainter, makeCanvas, type WalkerPainter } from "./paint-canvas.ts"
import dotsShader from "./shaders/dots.wgsl"
import groundShader from "./shaders/ground.wgsl"
import mascotShader from "./shaders/mascot.wgsl"
import { bareAt, cornerAt, cyclesAt, type Dots, hopAt, type Scene, SHAPES, shapesAt } from "./walk.ts"

// Draws src/walk.ts with vgpu. Loaded only where there is a GPU to use.

export type { Gpu }
export const start = (): Promise<Gpu> => init()

/** A colour the browser gave us as the four numbers a shader takes. */
const four = (colour: string): [number, number, number, number] => {
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!
  pen.fillStyle = colour
  pen.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data
  return [r / 255, g / 255, b / 255, 1]
}
const bytes = (numbers: Float32Array) => numbers as Float32Array<ArrayBuffer>

/** Everything one painter made on the GPU. vgpu keeps a buffer until it is destroyed, so nothing may be forgotten here. */
const makeShelf = (canvas: HTMLCanvasElement) => {
  const all: Array<() => void> = []
  const keep = <A extends { dispose: () => void }>(one: A): A => {
    all.push(() => one.dispose())
    return one
  }
  const buffer = (gpu: Gpu, size: number) => {
    const one = storage(gpu, size, "read")
    all.push(() => (one as unknown as { destroy: () => void }).destroy())
    return one
  }
  const clear = () => {
    canvas.remove()
    for (const drop of all.splice(0).reverse()) drop()
  }
  /** What doesn't get finished leaves nothing behind. */
  const orClear = async (work: Promise<unknown>) => {
    try {
      await work
    } catch (error) {
      clear()
      throw error
    }
  }
  return { keep, buffer, clear, orClear }
}

export const heroOnGpu = async (gpu: Gpu, scene: Scene, colours: Colours, first: Dots): Promise<HeroPainter> => {
  const canvas = makeCanvas(scene.width * CELL, scene.height * CELL)
  const size: [number, number] = [canvas.width, canvas.height]
  const shelf = makeShelf(canvas)
  const screen = shelf.keep(surface(gpu, canvas, { autoResize: false, size, dpr: 1, alphaMode: "opaque" }))
  const [ink, paper] = [four(colours.ink), four(colours.paper)]
  const scale = CELL * devicePixelRatio
  const unit = scene.size / 64 * scale
  const extent = [scene.width, scene.height]

  const lightAndGround = shelf.keep(effect(gpu, groundShader))
  // Enough for any picture: a square of dots on its side.
  const room = Math.max(first.length / 4, Math.ceil(scene.size * 0.86) ** 2, scene.size * 12)
  const places = shelf.buffer(gpu, room * 16)
  let count = 0
  const put = (list: Dots) => {
    count = Math.min(room, list.length / 4)
    places.write(bytes(list.subarray(0, count * 4)))
  }
  put(first)
  const bareGround = shelf.keep(draw(gpu, { shader: dotsShader, vertices: 6, blend: "premultiplied", set: { dots: places } }))
  const dots = shelf.keep(draw(gpu, { shader: dotsShader, vertices: 6, blend: "premultiplied", set: { dots: places } }))
  const shapes = new Float32Array(SHAPES * 8)
  const corners = shelf.buffer(gpu, shapes.byteLength)
  const mascot = shelf.keep(draw(gpu, { shader: mascotShader, vertices: 6, blend: "premultiplied", set: { corners } }))
  await shelf.orClear(Promise.all([lightAndGround.compile(screen), bareGround.compile(screen), dots.compile(screen), mascot.compile(screen)]))
  return {
    canvas,
    dots: put,
    draw: (shot) => {
      const { place, lit, since } = shot
      lightAndGround.set({
        scene: {
          ink, paper, extent, middle: [scene.cx, scene.cy], reach: [scene.wide, scene.tall], line: scene.line, round: scene.round, place, lit, scale, spare: 0
        }
      })
      const bare = bareAt(shot)
      const going = {
        extent, line: scene.line, size: scene.size, start: Math.round(scene.cx - scene.size * 0.4), round: scene.round, place, lit, since, hop: hopAt(place), scale, bare, spare: 0
      }
      bareGround.set({ scene: { ...going, colour: paper, clears: 1 } })
      dots.set({ scene: { ...going, colour: ink, clears: 0 } })
      corners.write(bytes(shapesAt({ cycle: cyclesAt(place), up: 1, turn: 1 }, shapes)))
      const corner = cornerAt(scene, lit)
      mascot.set({ view: { corner: [corner.x * scale, corner.y * scale], target_size: size, ink, paper, unit, halo: 3 * scale / unit, cell: scale, spare: 0 } })
      frame(gpu, (now) => {
        now.pass({ target: screen, clear: paper }, (pass) => {
          pass.draw(lightAndGround)
          if (bare > 0) pass.draw(bareGround, { instances: count })
          pass.draw(dots, { instances: count })
          pass.draw(mascot)
        })
      })
    },
    stop: shelf.clear
  }
}

export const walkerOnGpu = async (gpu: Gpu, width: number, height: number, unit: number, colours: Colours): Promise<WalkerPainter> => {
  const canvas = makeCanvas(width, height)
  const size: [number, number] = [canvas.width, canvas.height]
  const shelf = makeShelf(canvas)
  const screen = shelf.keep(surface(gpu, canvas, { autoResize: false, size, dpr: 1, alphaMode: "premultiplied" }))
  const [ink, paper] = [four(colours.ink), four(colours.paper)]
  const scale = unit * devicePixelRatio
  const shapes = new Float32Array(SHAPES * 8)
  const corners = shelf.buffer(gpu, shapes.byteLength)
  const mascot = shelf.keep(draw(gpu, { shader: mascotShader, vertices: 6, blend: "premultiplied", set: { corners } }))
  await shelf.orClear(mascot.compile(screen))
  return {
    canvas,
    draw: ({ x, pose, off = 0 }) => {
      corners.write(bytes(shapesAt(pose, shapes)))
      mascot.set({ view: { corner: [x * devicePixelRatio - 36 * scale, canvas.height - 60 * scale - off * devicePixelRatio], target_size: size, ink, paper, unit: scale, halo: 0, cell: 0, spare: 0 } })
      frame(gpu, (now) => {
        now.pass({ target: screen, clear: [0, 0, 0, 0] }, (pass) => { pass.draw(mascot) })
      })
    },
    stop: shelf.clear
  }
}
