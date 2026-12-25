import type { Html } from "@effect/ui/html"
import { MASCOT } from "../shared/logo.ts"
import { AVATAR } from "./avatar.wasm.ts"

// Paper faces, folded by avatar/fold.blood. The same number is the same face everywhere.

// Eyes, and the three sides of the paper. The colours come from what the face lies on (styles.css).
const INKS = ["var(--face-eye)", "var(--face-light)", "var(--face-half)", "var(--face-shade)"]
interface Fold { readonly ink: string; readonly path: string }

const makeFolder = (): ((face: number) => ReadonlyArray<Fold>) | null => {
  try {
    const bytes = Uint8Array.from(atob(AVATAR), (letter) => letter.charCodeAt(0))
    const made = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as {
      readonly memory: WebAssembly.Memory
      readonly __wasm_call_ctors?: () => void
      readonly blood_alloc: (size: number, align: number) => number
      readonly fold: (at: number, size: number, face: number) => number
    }
    made.__wasm_call_ctors?.()
    const sheet = made.blood_alloc(512, 16) >>> 0
    if (sheet === 0) return null
    return (face) => {
      const used = made.fold(sheet, 512, face | 0)
      const out = new Uint8Array(made.memory.buffer, sheet, used)
      const folds: Array<Fold> = []
      for (let at = 0; at < used;) {
        const corners = out[at + 1]!
        let path = ""
        for (let corner = 0; corner < corners; corner++) path += `${corner === 0 ? "M" : "L"}${out[at + 2 + corner * 2]} ${out[at + 3 + corner * 2]}`
        folds.push({ ink: INKS[out[at]!]!, path: `${path}z` })
        at += 2 + corners * 2
      }
      return folds
    }
  } catch {
    // Some browsers have WebAssembly switched off. The mascot stands in for everyone there.
    return null
  }
}
let folder: ReturnType<typeof makeFolder> | undefined
const known = new Map<number, ReadonlyArray<Fold>>()
const foldsOf = (face: number): ReadonlyArray<Fold> | null => {
  if (folder === undefined) folder = makeFolder()
  if (folder === null) return null
  const found = known.get(face) ?? folder(face)
  known.set(face, found)
  return found
}

export const randomFace = (): number => crypto.getRandomValues(new Uint32Array(1))[0]!

/** Someone's face, right on whatever is behind it. `size` in pixels. */
export const Face = <M>(h: Html.H<M>, options: { readonly face: number; readonly size: number }) => {
  const folds = foldsOf(options.face)
  return h.span.class("face").attr("aria-hidden", "true").style({ width: `${options.size}px`, height: `${options.size}px` }).children(
    h.svg.key(String(options.face)).attrs({ viewBox: folds === null ? "4 4 58 56" : "0 0 64 64" }).children(
      folds === null
        ? [h.path.attrs({ d: MASCOT.body + MASCOT.legs, "fill-rule": "evenodd", fill: "var(--face-light)" }), h.path.attrs({ d: MASCOT.bodyTone + MASCOT.legsTone, fill: "var(--face-half)" })]
        : folds.map(({ ink, path }) => h.path.attrs({ d: path, fill: ink }))
    )
  )
}
