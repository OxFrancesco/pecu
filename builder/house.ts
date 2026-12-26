import { join } from "node:path"
import { type Browser, type BrowserContext, chromium, type Frame, type Page } from "playwright-core"
import { artFile, artOf } from "../shared/art.ts"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"
import type { Op, RawRow } from "../runtime/bridge.ts"
import { answerTo, SAMPLE_PHOTO } from "./answers.ts"
import type { Compiled } from "./compile.ts"

/**
 * For working on this with a Chromium newer than the machine's. From version 159 on it stops at a protected frame in an empty page,
 * unless it is told `--disable-features=IsolateSandboxedIframes`. The machine itself doesn't set this.
 */
const EXTRA = (process.env.CHROMIUM_ARGS ?? "").split(" ").filter((one) => one !== "")

const root = join(import.meta.dir, "..")
/** One browser for quick try-outs and one for apps that are being played, so closing a stuck one never ends the other's work. */
export type Purpose = "try" | "play"
const shared = new Map<Purpose, Promise<Browser>>()
export const browser = async (purpose: Purpose = "try"): Promise<Browser> => {
  const known = shared.get(purpose)
  if (known !== undefined) {
    const current = await known.catch(() => undefined)
    if (current?.isConnected()) return current
    // Someone else may have started a new one while this waited.
    if (shared.get(purpose) !== known) return browser(purpose)
  }
  const launched = chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", args: ["--disable-dev-shm-usage", "--disable-gpu", ...EXTRA] })
  shared.set(purpose, launched)
  return launched
}
/** Closes the browser under an app that never answers. The next one gets a new browser. */
export const dropBrowser = (purpose: Purpose) => {
  const stuck = shared.get(purpose)
  shared.delete(purpose)
  void stuck?.then((one) => one.close()).catch(() => undefined)
}

const HOST_PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="frame-src 'none'"><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100dvh;display:block}</style><body></body>`
/** What pecu.app's own bar leaves of a phone of 390 by 844. */
export const PHONE = { width: 390, height: 780 }
/** A folding phone, open. */
export const WIDE = { width: 704, height: 860 }

/** The same as the real room's: a person can save this many times at once, and this many each second after. */
const SAVES = { atOnce: 80, each: 4 }
const TOO_FAST = "It saves faster than pecu.app allows, so people would lose what they do. Save when a person does something, never on a timer. What moves belongs in game(), and only its result is saved."

const isOp = (op: unknown): op is Op => {
  const one = op as { kind?: unknown; table?: unknown; id?: unknown; data?: unknown } | null
  return typeof one === "object" && one !== null && typeof one.table === "string" && typeof one.id === "string" &&
    (one.kind === "remove" || ((one.kind === "set" || one.kind === "patch") && typeof one.data === "object" && one.data !== null && JSON.stringify(one.data).length < 8000))
}

export interface Guest {
  readonly id: string
  readonly name: string
  readonly page: Page
  readonly frame: Frame
}

export interface House {
  readonly errors: Array<string>
  readonly writes: () => number
  readonly guest: (name: string) => Guest | undefined
  /** Someone opens the app. Nothing that goes wrong throws: it lands in `errors`. */
  readonly open: (name: string) => Promise<Guest>
  /** Someone puts their phone away. */
  readonly leave: (name: string) => Promise<void>
  readonly dark: (name: string, dark: boolean) => Promise<void>
  /** Stops or starts the clock of a game on every phone. */
  readonly freeze: (on: boolean) => Promise<void>
  readonly picture: (name: string, quality?: number) => Promise<string | null>
  readonly close: () => Promise<void>
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The place where people try an app: phones, what they save, and the line between them. There is no network in it. */
export const openHouse = async (compiled: Compiled, seed: ReadonlyArray<RawRow>, purpose: Purpose = "try"): Promise<House> => {
  const [runtimeJs, runtimeCss] = await Promise.all([
    Bun.file(join(root, "public/runtime/runtime.js")).text(),
    Bun.file(join(root, "public/runtime/runtime.css")).text()
  ])
  const html = frameDocument({ runtimeJs, runtimeCss, ...compiled, dark: false })
  let rows: ReadonlyArray<RawRow> = seed
  /**
   * Whoever put something into it before. They are in the app without a phone here, as people are who aren't looking right now. When
   * the app didn't know them, a dish they had ticked too cost half of its price for no reason anyone could see, and whoever tried
   * the app had the split taken out (25 December 2026).
   */
  const others = [...new Map(seed.flatMap((row) => {
    const { by, byName } = (row ?? {}) as { by?: unknown; byName?: unknown }
    return typeof by === "string" && by !== "" && typeof byName === "string" && byName.trim() !== "" ? [[by, { id: by, name: byName }] as const] : []
  })).values()]
  let writes = 0
  const errors: Array<string> = []
  const guests: Array<Guest> = []
  const pages = new Map<string, Page>()
  const listening: Array<string> = []
  const allowance = new Map<string, { left: number; at: number }>()

  const say = (name: string, call: string, ...args: ReadonlyArray<unknown>) =>
    pages.get(name)?.evaluate(([call, args]) => (globalThis as any)[call as string](...(args as Array<unknown>)), [call, args] as const).catch(() => undefined)
  const push = () => {
    const here = [...pages.keys()].map((name) => ({ id: name.toLowerCase(), name }))
    // The two with a phone first: they start a round, and are what a picture shows.
    const people = [...here, ...others.filter((one) => !here.some(({ id }) => id === one.id))]
    return Promise.all([...pages.keys()].map((name) => say(name, "push", { me: { id: name.toLowerCase(), name, host: name === "Ada" }, people, rows })))
  }
  const apply = (op: Op, name: string): boolean => {
    writes++
    const now = Date.now()
    const mine = allowance.get(name) ?? { left: SAVES.atOnce, at: now }
    mine.left = Math.min(SAVES.atOnce, mine.left + ((now - mine.at) / 1000) * SAVES.each) - 1
    mine.at = now
    allowance.set(name, mine)
    if (mine.left < 0) {
      mine.left = 0
      if (!errors.includes(TOO_FAST)) errors.push(TOO_FAST)
      return false
    }
    const current = rows.find((row) => row.id === op.id)
    if (op.kind === "remove") rows = rows.filter((row) => row.id !== op.id)
    else if (current !== undefined) {
      rows = rows.map((row) => row === current ? { ...row, data: op.kind === "set" ? op.data : { ...row.data, ...op.data } } : row)
    } else if (op.kind === "set") {
      rows = [...rows, { id: op.id, table: op.table, data: op.data, by: name.toLowerCase(), byName: name, at: now }]
    }
    return true
  }
  const tellOnline = () => {
    const list = listening.map((name) => ({ connection: `phone-${name}`, id: name.toLowerCase() }))
    return Promise.all(listening.map((name) => say(name, "online", list, `phone-${name}`)))
  }

  // Each phone is a window of its own. In one window only the tab in front draws, and a game on the other stands still.
  const contexts = new Map<string, BrowserContext>()
  let closed = false

  const open = async (name: string): Promise<Guest> => {
    const context = await (await browser(purpose)).newContext({
      viewport: PHONE, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: "light", offline: true
    })
    contexts.set(name, context)
    if (closed) {
      await context.close().catch(() => undefined)
      throw new Error("The house is closed")
    }
    const page = await context.newPage()
    pages.set(name, page)
    page.on("pageerror", (error) => { if (!error.message.startsWith("ResizeObserver loop")) errors.push(`${name}'s screen: ${error.message}`) })
    // Whoever picks a photo here picks this one.
    page.on("filechooser", (chooser) => void chooser.setFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: SAMPLE_PHOTO }).catch(() => undefined))
    await page.setContent(HOST_PAGE)
    await page.exposeFunction("fromApp", async (message: any) => {
      if (message.type === "ready") await push()
      else if (message.type === "live") {
        if (!listening.includes(name)) listening.push(name)
        await tellOnline()
      } else if (message.type === "hush") {
        const at = listening.indexOf(name)
        if (at >= 0) listening.splice(at, 1)
        await tellOnline()
      } else if (message.type === "cast") {
        const size = JSON.stringify(message.data ?? null).length
        if (size > 16_000) {
          const much = `The game's state is ${Math.round(size / 1000)} KB, and the line between phones takes 16. Keep only what changes in it.`
          if (!errors.includes(much)) errors.push(much)
          return
        }
        // About what a message takes from one phone in a city to another.
        await pause(35)
        await Promise.all(listening.filter((other) => other !== name && (message.to === undefined || message.to === `phone-${other}`)).map((other) => say(other, "heard", message.data, `phone-${name}`)))
      } else if (message.type === "picture") {
        const picture = artOf(String(message.name))
        const bytes = picture === null ? null : [...new Uint8Array(await Bun.file(join(root, "public", artFile(picture))).arrayBuffer())]
        await say(name, "picture", { name: message.name, bytes })
      } else if (message.type === "ask") {
        // About what it takes. Whoever would have to agree has agreed.
        await pause(250)
        try {
          await say(name, "answer", { id: message.id, answer: answerTo(message.what, message.input) })
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
        }
      } else if (message.type === "crash") errors.push(`It crashed for ${name}: ${message.message}\n${String(message.stack).split("\n").slice(0, 4).join("\n")}`)
      else if (message.type === "write") {
        if (!isOp(message.op)) return
        if (apply(message.op, name)) await push()
        await say(name, "written", message.id)
      }
    })
    await page.evaluate(({ srcdoc, sandbox }) => {
      const frame = document.createElement("iframe")
      frame.setAttribute("sandbox", sandbox)
      const send = (message: object) => frame.contentWindow!.postMessage({ pecu: 1, ...message }, "*")
      Object.assign(globalThis, {
        push: (state: unknown) => send({ type: "state", state }),
        written: (id: number) => send({ type: "written", id }),
        online: (list: unknown, self: string) => send({ type: "online", list, self }),
        heard: (data: unknown, from: string) => send({ type: "heard", data, from }),
        offline: () => send({ type: "offline" }),
        theme: (dark: boolean) => send({ type: "theme", dark }),
        answer: (sent: { id: number; answer: any }) => {
          const value = sent.answer.value
          // A photo's bytes come here as text.
          const bytes = typeof value?.jpeg === "string" ? Uint8Array.from(atob(value.jpeg), (char) => char.charCodeAt(0)) : null
          send({ type: "answer", id: sent.id, answer: bytes === null ? sent.answer : { ok: true, value: bytes } })
        },
        picture: (sent: { name: string; bytes: Array<number> | null }) => send({ type: "picture", name: sent.name, bytes: sent.bytes === null ? null : Uint8Array.from(sent.bytes) })
      })
      globalThis.addEventListener("message", (event: MessageEvent) => {
        if (event.source !== frame.contentWindow || event.data?.pecu !== 1) return
        if (event.data.type === "shown") document.body.dataset.shown = "yes"
        ;(globalThis as any).fromApp(event.data)
      })
      frame.srcdoc = srcdoc
      document.body.append(frame)
    }, { srcdoc: html, sandbox: FRAME_SANDBOX })
    await page.waitForSelector("body[data-shown]", { timeout: 8000 }).catch(() => {
      if (errors.length === 0) errors.push(`Nothing appeared on ${name}'s screen within 8 seconds.`)
    })
    const guest = { id: name.toLowerCase(), name, page, frame: page.frames()[1] ?? page.mainFrame() }
    guests.push(guest)
    await push()
    return guest
  }

  return {
    errors,
    writes: () => writes,
    guest: (name) => guests.find((one) => one.name === name),
    open,
    leave: async (name) => {
      const at = listening.indexOf(name)
      if (at >= 0) listening.splice(at, 1)
      pages.delete(name)
      const guest = guests.findIndex((one) => one.name === name)
      if (guest >= 0) guests.splice(guest, 1)
      await contexts.get(name)?.close().catch(() => undefined)
      contexts.delete(name)
      await tellOnline()
    },
    freeze: async (on) => void await Promise.all(guests.map(({ frame }) => frame.evaluate((on) => (globalThis as any).__game?.freeze(on), on).catch(() => undefined))),
    dark: async (name, dark) => void await say(name, "theme", dark),
    picture: async (name, quality = 70) => {
      const page = pages.get(name)
      return await page?.screenshot({ type: "jpeg", quality, scale: "css" }).then((shot) => shot.toString("base64"), () => null) ?? null
    },
    close: async () => {
      closed = true
      await Promise.all([...contexts.values()].map((one) => one.close().catch(() => undefined)))
    }
  }
}
