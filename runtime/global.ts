import * as Pecu from "./pecu.ts"

Object.defineProperty(globalThis, "__pecu", { value: Pecu, writable: false, configurable: false })
