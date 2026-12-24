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

export const heroOnGpu = async (gpu: Gpu, scene: Scene, colours: Colours, first: Dots): Promise<HeroPainter> => {
  const canvas = makeCanvas(scene.width * CELL, scene.height * CELL)
  const size: [number, number] = [canvas.width, canvas.height]
  const screen = surface(gpu, canvas, { autoResize: false, size, dpr: 1, alphaMode: "opaque" })
  const [ink, paper] = [four(colours.ink), four(colours.paper)]
  const scale = CELL * devicePixelRatio
  const unit = scene.size / 64 * scale
  const extent = [scene.width, scene.height]

  const lightAndGround = effect(gpu, groundShader)
  // Enough for any picture: a square of dots on its side.
  const room = Math.max(first.length / 4, Math.ceil(scene.size * 0.86) ** 2, scene.size * 12)
  const places = storage(gpu, room * 16, "read")
  let count = 0
  const put = (list: Dots) => {
    count = Math.min(room, list.length / 4)
    places.write(bytes(list.subarray(0, count * 4)))
  }
  put(first)
  const bareGround = draw(gpu, { shader: dotsShader, vertices: 6, blend: "premultiplied", set: { dots: places } })
  const dots = draw(gpu, { shader: dotsShader, vertices: 6, blend: "premultiplied", set: { dots: places } })
  const shapes = new Float32Array(SHAPES * 8)
  const corners = storage(gpu, shapes.byteLength, "read")
  const mascot = draw(gpu, { shader: mascotShader, vertices: 6, blend: "premultiplied", set: { corners } })
  await Promise.all([lightAndGround.compile(screen), bareGround.compile(screen), dots.compile(screen), mascot.compile(screen)])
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
    stop: () => {
      canvas.remove()
      for (const one of [lightAndGround, bareGround, dots, mascot]) one.dispose()
      screen.dispose()
    }
  }
}

export const walkerOnGpu = async (gpu: Gpu, width: number, height: number, unit: number, colours: Colours): Promise<WalkerPainter> => {
  const canvas = makeCanvas(width, height)
  const size: [number, number] = [canvas.width, canvas.height]
  const screen = surface(gpu, canvas, { autoResize: false, size, dpr: 1, alphaMode: "premultiplied" })
  const [ink, paper] = [four(colours.ink), four(colours.paper)]
  const scale = unit * devicePixelRatio
  const shapes = new Float32Array(SHAPES * 8)
  const corners = storage(gpu, shapes.byteLength, "read")
  const mascot = draw(gpu, { shader: mascotShader, vertices: 6, blend: "premultiplied", set: { corners } })
  await mascot.compile(screen)
  return {
    canvas,
    draw: ({ x, pose }) => {
      corners.write(bytes(shapesAt(pose, shapes)))
      mascot.set({ view: { corner: [x * devicePixelRatio - 36 * scale, canvas.height - 60 * scale], target_size: size, ink, paper, unit: scale, halo: 0, cell: 0, spare: 0 } })
      frame(gpu, (now) => {
        now.pass({ target: screen, clear: [0, 0, 0, 0] }, (pass) => { pass.draw(mascot) })
      })
    },
    stop: () => {
      canvas.remove()
      mascot.dispose()
      screen.dispose()
    }
  }
}
