import * as Poof from "./poof.ts"

Object.defineProperty(globalThis, "__poof", { value: Poof, writable: false, configurable: false })
