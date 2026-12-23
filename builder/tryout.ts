import { join } from "node:path"
import { type Browser, type BrowserContext, chromium, type Frame, type Locator, type Page } from "playwright-core"
import { artFile, artOf } from "../shared/art.ts"
import { FRAME_SANDBOX, frameDocument } from "../shared/frame.ts"
import type { Op, Person, RawRow } from "../runtime/bridge.ts"
import type { Compiled } from "./compile.ts"

export interface TryoutResult {
  readonly ok: boolean
  readonly errors: ReadonlyArray<string>
  readonly writes: number
  readonly screenshot: string | null
}

const root = join(import.meta.dir, "..")
let shared: Promise<Browser> | undefined
export const browser = async (): Promise<Browser> => {
  const current = await shared?.catch(() => undefined)
  if (current?.isConnected()) return current
  shared = chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", args: ["--disable-dev-shm-usage", "--disable-gpu"] })
  return shared
}

const HOST_PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="frame-src 'none'"><meta name="viewport" content="width=device-width"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100dvh;display:block}</style><body></body>`
const WORDS = ["Pizza", "Alex", "Sunday", "Blue team", "Tent"]
const RISKY = /\b(remove|delete|clear|reset|end|start over|finish|close|cancel)\b/i

const LIMIT_SECONDS = Number(process.env.TRYOUT_SECONDS ?? 45)
const MAX_WRITES = 200

const isOp = (op: unknown): op is Op => {
  const one = op as { kind?: unknown; table?: unknown; id?: unknown; data?: unknown } | null
  return typeof one === "object" && one !== null && typeof one.table === "string" && typeof one.id === "string" &&
    (one.kind === "remove" || ((one.kind === "set" || one.kind === "patch") && typeof one.data === "object" && one.data !== null && JSON.stringify(one.data).length < 8000))
}

/** An app stuck in a loop never answers, so the whole try-out has a time limit, and running out of it closes the browser. */
export const tryout = async (compiled: Compiled, seed: ReadonlyArray<RawRow>): Promise<TryoutResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<TryoutResult>((resolve) => {
    timer = setTimeout(() => {
      const stuck = shared
      shared = undefined
      void stuck?.then((one) => one.close()).catch(() => undefined)
      resolve({ ok: false, errors: ["The app stopped answering. Look for a loop that never ends, or an update that keeps causing itself."], writes: 0, screenshot: null })
    }, LIMIT_SECONDS * 1000)
  })
  const tried = useIt(compiled, seed)
  tried.catch(() => undefined)
  return Promise.race([tried, late]).finally(() => clearTimeout(timer))
}

/** Opens the app as two people, uses it as the first, and checks that the second sees it and nothing crashes. */
const useIt = async (compiled: Compiled, seed: ReadonlyArray<RawRow>): Promise<TryoutResult> => {
  const [runtimeJs, runtimeCss] = await Promise.all([
    Bun.file(join(root, "public/runtime/runtime.js")).text(),
    Bun.file(join(root, "public/runtime/runtime.css")).text()
  ])
  const html = frameDocument({ runtimeJs, runtimeCss, ...compiled, dark: false })
  const people: ReadonlyArray<Person> = [{ id: "ada", name: "Ada" }, { id: "grace", name: "Grace" }]
  let rows: ReadonlyArray<RawRow> = seed
  let writes = 0
  const errors: Array<string> = []
  const guests: Array<{ readonly person: Person; readonly page: Page }> = []

  const push = () => Promise.all(guests.map(({ page, person }) =>
    page.evaluate((state) => (globalThis as any).push(state), { me: { ...person, host: person.id === "ada" }, people, rows }).catch(() => undefined)
  ))
  const apply = (op: Op, person: Person) => {
    writes++
    const current = rows.find((row) => row.id === op.id)
    if (op.kind === "remove") rows = rows.filter((row) => row.id !== op.id)
    else if (current !== undefined) {
      rows = rows.map((row) => row === current ? { ...row, data: op.kind === "set" ? op.data : { ...row.data, ...op.data } } : row)
    } else if (op.kind === "set") {
      rows = [...rows, { id: op.id, table: op.table, data: op.data, by: person.id, byName: person.name, at: Date.now() }]
    }
  }

  const context: BrowserContext = await (await browser()).newContext({
    viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: "light", offline: true
  })
  try {
    const open = async (person: Person): Promise<Frame> => {
      const page = await context.newPage()
      page.on("pageerror", (error) => errors.push(`${person.name}'s screen: ${error.message}`))
      await page.setContent(HOST_PAGE)
      await page.exposeFunction("fromApp", async (message: any) => {
        if (message.type === "ready") await push()
        else if (message.type === "picture") {
          const name = artOf(String(message.name))
          const bytes = name === null ? null : [...new Uint8Array(await Bun.file(join(root, "public", artFile(name))).arrayBuffer())]
          await page.evaluate((sent) => (globalThis as any).picture(sent), { name: message.name, bytes }).catch(() => undefined)
        } else if (message.type === "crash") errors.push(`It crashed for ${person.name}: ${message.message}\n${String(message.stack).split("\n").slice(0, 4).join("\n")}`)
        else if (message.type === "write") {
          if (!isOp(message.op)) return
          if (writes >= MAX_WRITES) {
            if (writes++ === MAX_WRITES) errors.push(`It saved ${MAX_WRITES} times in a few seconds. Save only when a person does something.`)
            return
          }
          apply(message.op, person)
          await push()
          await page.evaluate((id) => (globalThis as any).written(id), message.id).catch(() => undefined)
        }
      })
      guests.push({ person, page })
      await page.evaluate(({ srcdoc, sandbox }) => {
        const frame = document.createElement("iframe")
        frame.setAttribute("sandbox", sandbox)
        const send = (message: object) => frame.contentWindow!.postMessage({ pecu: 1, ...message }, "*")
        Object.assign(globalThis, {
          push: (state: unknown) => send({ type: "state", state }),
          written: (id: number) => send({ type: "written", id }),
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
        if (errors.length === 0) errors.push(`Nothing appeared on ${person.name}'s screen within 8 seconds.`)
      })
      return page.frames()[1] ?? page.mainFrame()
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve, 120))
    const looks = async (frame: Frame, who: string) => {
      const seen = await frame.evaluate(() => ({
        text: document.body.innerText.trim().length,
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        // Words broken one letter per line, and icons that lost their size.
        squeezed: [...document.querySelectorAll("p, span, h1, h2, h3, button, li, div")].filter((element) => {
          const own = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join("").trim()
          const box = element.getBoundingClientRect()
          return own.length > 5 && box.width > 0 && box.width < 30 && box.height > 70
        }).map((element) => (element.textContent ?? "").trim().slice(0, 40)).slice(0, 3),
        hugeIcons: [...document.querySelectorAll("svg")].filter((icon) => icon.getBoundingClientRect().width > 140 && icon.getAttribute("aria-hidden") === "true").length
      })).catch(() => undefined)
      if (seen === undefined) return
      if (seen.text === 0) errors.push(`${who}'s screen is blank.`)
      for (const text of seen.squeezed) errors.push(`"${text}" is squeezed into one letter per line. Give it room with min-w-0 flex-1, or make what is beside it smaller.`)
      if (seen.hugeIcons > 0) errors.push("An icon is wider than 140px. Give it a size class such as size-6.")
      if (seen.over > 2) errors.push(`The page is ${seen.over}px wider than a 390px phone. Wrap or shrink what sticks out.`)
    }

    const [ada, grace] = await Promise.all([open(people[0]!), open(people[1]!)])
    await looks(ada!, "Ada")
    // A tab in the background gets no animation frames, and every tap waits for one.
    await guests.find(({ person }) => person.id === "ada")!.page.bringToFront()
    let word = 0
    let tried = 0
    let landed = 0
    let filled = 0
    const tap = async (target: Locator) => {
      tried++
      await target.tap({ timeout: 700 }).then(() => { landed++ }, () => undefined)
    }
    for (let round = 0; round < 3 && errors.length === 0; round++) {
      const inputs = await ada!.locator("input:visible:not([type=checkbox]), textarea:visible").all()
      for (const input of inputs.slice(0, 8)) {
        if (await input.inputValue().catch(() => "x") !== "") continue
        const [type, mode] = await Promise.all([input.getAttribute("type"), input.getAttribute("inputmode")])
        const value = type === "date" ? "2027-01-02" : type === "time" ? "19:30" : mode === "numeric" || mode === "decimal" ? String(4 + round * 3) : WORDS[word++ % WORDS.length]!
        await input.fill(value, { timeout: 1000 }).then(() => { filled++ }, () => undefined)
      }
      const submit = ada!.locator("form button[type=submit]:visible:enabled")
      for (let at = 0; at < Math.min(await submit.count(), 3); at++) await tap(submit.nth(at))
      await settle()
      const buttons = await ada!.locator("button:visible:enabled:not([type=submit]), input[type=checkbox]:visible:enabled").all()
      for (const button of buttons.slice(0, 7)) {
        const name = `${await button.getAttribute("aria-label", { timeout: 300 }).catch(() => "") ?? ""} ${await button.innerText({ timeout: 300 }).catch(() => "")}`
        if (RISKY.test(name)) continue
        await tap(button)
        await settle()
        if (errors.length > 0) break
      }
      const close = ada!.locator("[role=dialog] button[aria-label=Close]").first()
      if (await close.isVisible().catch(() => false)) await tap(close)
    }
    if (tried === 0 && filled === 0 && errors.length === 0) {
      errors.push("Two people have it open and there is nothing either of them can press or fill in. Let one person start and use it without waiting for others, for example by adding players by name.")
    }
    if (tried > 0 && landed === 0 && errors.length === 0) errors.push("None of the buttons could be pressed. Something may be covering them.")
    await settle()
    await Promise.all([looks(ada!, "Ada"), looks(grace!, "Grace")])
    await ada!.evaluate(() => {
      globalThis.scrollTo(0, 0)
      ;(document.activeElement as HTMLElement | null)?.blur?.()
    }).catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 250))
    const shot = await guests.find(({ person }) => person.id === "ada")!.page.screenshot({ type: "jpeg", quality: 78 }).catch(() => undefined)
    return { ok: errors.length === 0, errors: [...new Set(errors)].slice(0, 8), writes, screenshot: shot === undefined ? null : shot.toString("base64") }
  } finally {
    await context.close().catch(() => undefined)
  }
}
