// What src/flight.ts, on the page, and src/flight.worker.ts, away from it, tell each other.

/** In CSS pixels. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}
/** Seconds each dot is in the air, and how far apart the first and the last leave. */
export const TRAVEL = 0.72
export const SPREAD = 0.3

type Colour = readonly [number, number, number, number]
export interface Colours {
  readonly pageInk: Colour
  readonly pagePaper: Colour
  readonly pageLine: Colour
  readonly cardInk: Colour
  readonly cardPaper: Colour
  readonly cardLine: Colour
}
export type ToFlight =
  | { readonly kind: "warm"; readonly canvas: OffscreenCanvas; readonly cells: readonly [number, number]; readonly rehearse: boolean }
  | {
    readonly kind: "go"
    /** The dots the words are made of, as x, y pairs in cells of the window. */
    readonly words: ReadonlyArray<number>
    readonly from: Box
    readonly to: Box
    readonly cells: readonly [number, number]
    readonly width: number
    readonly height: number
    readonly dense: number
    readonly colours: Colours
    /** When the page's clock started. */
    readonly origin: number
  }
  | { readonly kind: "land"; readonly box: Box }
export type FromFlight =
  /** `up`: the first picture is drawn. `off`: it can't, or nobody came for it. */
  | { readonly kind: "up" | "off" }
  /** Everything is on the card. With how it went, for the tests: pictures drawn, and the longest wait for one in milliseconds. */
  | { readonly kind: "down"; readonly frames: number; readonly longest: number }
