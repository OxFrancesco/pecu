import type { Frame, Locator } from "playwright-core"
import type { RawRow } from "../runtime/bridge.ts"
import type { Compiled } from "./compile.ts"
import { dropBrowser, type Guest, type House, openHouse, pause, PHONE, WIDE } from "./house.ts"

export { browser } from "./house.ts"

export interface TryoutResult {
  readonly ok: boolean
  readonly errors: ReadonlyArray<string>
  readonly writes: number
  readonly screenshot: string | null
  /** What a machine can tell about how it plays, in words, for whoever judges it next. */
  readonly facts: ReadonlyArray<string>
}

const WORDS = ["Pizza", "Alex", "Sunday", "Blue team", "Tent"]
const RISKY = /\b(remove|delete|clear|reset|end|start over|finish|close|cancel)\b/i
const LIMIT_SECONDS = Number(process.env.TRYOUT_SECONDS ?? 60)

/** An app stuck in a loop never answers, so trying one out has a time limit, and running out of it closes the browser. */
export const within = async <A>(seconds: number, work: Promise<A>, late: () => A): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  work.catch(() => undefined)
  return Promise.race([
    work,
    new Promise<A>((resolve) => {
      timer = setTimeout(() => {
        dropBrowser("try")
        resolve(late())
      }, seconds * 1000)
    })
  ]).finally(() => clearTimeout(timer))
}

export const tryout = async (compiled: Compiled, seed: ReadonlyArray<RawRow>): Promise<TryoutResult> =>
  within(LIMIT_SECONDS, useIt(compiled, seed), () => ({
    ok: false, errors: ["The app stopped answering. Look for a loop that never ends, or an update that keeps causing itself."], writes: 0, screenshot: null, facts: []
  }))

/** Things a person sees at once: a blank page, letters under each other, something wider than the screen. */
const looks = async (house: House, frame: Frame, who: string, width: number) => {
  const seen = await frame.evaluate(() => ({
    text: document.body.innerText.trim().length + document.querySelectorAll("canvas").length,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    squeezed: [...document.querySelectorAll("p, span, h1, h2, h3, button, li, div")].filter((element) => {
      const own = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join("").trim()
      const box = element.getBoundingClientRect()
      return own.length > 5 && box.width > 0 && box.width < 30 && box.height > 70
    }).map((element) => (element.textContent ?? "").trim().slice(0, 40)).slice(0, 3),
    hugeIcons: [...document.querySelectorAll("svg")].filter((icon) => icon.getBoundingClientRect().width > 140 && icon.getAttribute("aria-hidden") === "true").length,
    // Two things to press on top of each other: one of them can't be reached.
    covered: [...document.querySelectorAll("button, input, select, textarea")].filter((element) => {
      const box = element.getBoundingClientRect()
      if (box.width === 0 || box.top < 0 || box.bottom > innerHeight || getComputedStyle(element).visibility === "hidden") return false
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      // What lies under the bar of buttons at the bottom comes out from under it with a scroll.
      const scrolls = document.documentElement.scrollHeight > document.documentElement.clientHeight + 2
      if (scrolls && top !== null && top.closest(".sticky.bottom-0") !== null && element.closest(".sticky") === null) return false
      return top !== null && !element.contains(top) && !top.contains(element) && top.closest("button, input, select, textarea") !== null
    }).map((element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 40)).slice(0, 3)
  })).catch(() => undefined)
  if (seen === undefined) return
  if (seen.text === 0) house.errors.push(`${who}'s screen is blank.`)
  for (const text of seen.squeezed) house.errors.push(`"${text}" is squeezed into one letter per line. Give it room with min-w-0 flex-1, or make what is beside it smaller.`)
  if (seen.hugeIcons > 0) house.errors.push("An icon is wider than 140px. Give it a size class such as size-6.")
  if (seen.over > 2) house.errors.push(`The page is ${seen.over}px wider than a ${width}px screen. Wrap or shrink what sticks out.`)
  for (const name of seen.covered) house.errors.push(`"${name}" lies under another control, so it can't be pressed.`)
}

/** Plays whole matches without a screen, then a real one on two phones. */
const playGame = async (house: House, ada: Guest, grace: Guest, facts: Array<string>) => {
  const { errors } = house
  const tried = await ada.frame.evaluate(() => {
    const g = (globalThis as any).__game
    const few = Math.max(1, g.players.min)
    const all = g.players.max
    return {
      players: g.players, ends: g.ends, bot: g.bot, few,
      still: g.trial("still", 60, few, 7), tries: g.trial("tries", 120, few, 7),
      stillStart: g.trial("still", 4, few, 7).state, triesStart: g.trial("tries", 4, few, 7).state,
      full: all > few ? g.trial("tries", 30, all, 3) : null,
      bots: g.bot ? g.trial("bots", 240, Math.max(few, Math.min(2, all)), 5) : null
    }
  }).catch((error: unknown) => void errors.push(`The game broke when it was played: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`))
  if (!tried) return
  const trials = [tried.still, tried.tries, tried.full, tried.bots].filter((one) => one !== null)
  for (const one of trials) if (one.broken !== null) errors.push(`In a match played by the machine, ${one.broken}.`)
  if (tried.stillStart === tried.triesStart) errors.push("Nothing a player does changes the game: a match where they tap, drag and swipe goes exactly like one where they do nothing. Use g.input[seat] in step.")
  if (tried.still.ended !== null && tried.still.ended < 4) errors.push(`A match is over after ${tried.still.ended.toFixed(1)} seconds when a player has not moved yet. Start gently: give people at least 5 seconds.`)
  if (tried.ends && trials.every((one) => one.ended === null)) errors.push("No match ended, not after 4 minutes and not when nobody played. Make sure `over` can happen.")
  const slowest = Math.max(...trials.map((one) => one.slowest))
  if (slowest > 14) errors.push(`One step took ${Math.round(slowest)} ms and there are only 16 for everything. Do less in step.`)
  const say = (name: string, one: { ended: number | null; scores: ReadonlyArray<ReadonlyArray<number>> } | null) => {
    if (one === null) return
    const last = one.scores.at(-1)
    facts.push(`${name}: ${one.ended === null ? "the match went on until the time was up" : `the match ended after ${one.ended.toFixed(0)} seconds`}${last === undefined ? "" : `, score ${last.join(" to ")}`}.`)
  }
  say("Played by the machine with a player who does nothing for up to 60 seconds", tried.still)
  say("With a player who moves about without looking for up to 120 seconds", tried.tries)
  say("With the computer in every seat for up to 240 seconds", tried.bots)
  if (errors.length > 0) return

  const now = (guest: Guest) => guest.frame.evaluate(() => (globalThis as any).__game?.now()).catch(() => undefined)
  const press = (guest: Guest) => guest.frame.locator("[data-game] button:visible").first().tap({ timeout: 1500 }).then(() => true, () => false)
  await ada.page.bringToFront()
  if (!await press(ada)) return void errors.push("There is no button to start the game where the court is. Show the game's view at once, not behind something else.")
  await pause(300)
  if (tried.players.max > 1) {
    await grace.page.bringToFront()
    await press(grace)
  }
  // Two and a half seconds of a finger going round, on both phones in turn.
  const court = await ada.frame.locator("[data-game] canvas").boundingBox().catch(() => null)
  if (court === null) return
  if (court.width < 200 || court.height < 200) errors.push(`The court is only ${Math.round(court.width)} by ${Math.round(court.height)} px on a phone. Leave it room: put less above it.`)
  await ada.page.bringToFront()
  await pause(tried.players.max > 1 ? 2600 : 1500)
  const touch = await ada.page.context().newCDPSession(ada.page)
  const point = (t: number) => ({ x: court.x + court.width * (0.5 + 0.35 * Math.sin(t * 3)), y: court.y + court.height * (0.6 + 0.25 * Math.cos(t * 2)) })
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point(0)] }).catch(() => undefined)
  for (let at = 1; at <= 30; at++) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(at / 14)] }).catch(() => undefined)
    await pause(50)
  }
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }).catch(() => undefined)
  const [a, b] = [await now(ada), await now(grace)]
  if (a === undefined) return
  if (a.tick === 0 && a.phase !== "over") errors.push("The match never began after pressing Play.")
  if (tried.players.max > 1 && b !== undefined && b.seat === null && a.phase !== "over") errors.push("The second player pressed Join and got no seat.")
}

/** Opens the app as two people, uses it as both, and checks that nothing breaks for them or for someone who comes later. */
const useIt = async (compiled: Compiled, seed: ReadonlyArray<RawRow>): Promise<TryoutResult> => {
  const house = await openHouse(compiled, seed)
  const { errors } = house
  const facts: Array<string> = []
  try {
    const [ada, grace] = await Promise.all([house.open("Ada"), house.open("Grace")])
    await looks(house, ada.frame, "Ada", PHONE.width)
    // A tab in the background gets no animation frames, and every tap waits for one.
    await ada.page.bringToFront()

    const untouched = async (when: string) => {
      const before = house.writes()
      await pause(1500)
      const saved = house.writes() - before
      if (saved > 1) errors.push(`It saved ${saved} times in a second and a half ${when}, while nobody touched it. Save only when a person does something. If something moves by itself, make it with game() and save only its result.`)
    }
    await untouched("after it opened")

    const isGame = await ada.frame.evaluate(() => document.querySelector("[data-game]") !== null).catch(() => false)
    if (isGame && errors.length === 0) await playGame(house, ada, grace, facts)

    let word = 0
    let tried = 0
    let landed = 0
    let filled = 0
    const tap = async (target: Locator) => {
      tried++
      await target.tap({ timeout: 700 }).then(() => { landed++ }, () => undefined)
    }
    /** The sheet on top. What is behind it can't be pressed until it closes, and one on its way out takes no taps any more. */
    const sheetOf = async (frame: Frame): Promise<Locator | null> => {
      const sheet = frame.locator("[role=dialog]:not([inert])").last()
      return await sheet.isVisible().catch(() => false) ? sheet : null
    }
    const settled = (frame: Frame) => frame.waitForFunction(() => document.querySelector("[role=dialog][inert]") === null, undefined, { timeout: 600 }).catch(() => undefined)
    const PRESSED = ":visible:enabled:not([type=submit]):not([aria-label=Close])"
    /** Something that takes away what others put in. One that went in the meantime counts too. */
    const isRisky = async (button: Locator) => {
      if (!await button.isVisible().catch(() => false)) return true
      const [label, text, trash] = await Promise.all([
        button.getAttribute("aria-label", { timeout: 300 }).catch(() => ""), button.innerText({ timeout: 300 }).catch(() => ""), button.getAttribute("data-swipe-delete", { timeout: 300 }).catch(() => null)
      ])
      return trash !== null || RISKY.test(`${label ?? ""} ${text}`)
    }
    /** A field for an address gets one, or the part of the app behind it is never seen. */
    const isForLink = (input: Locator) => input.evaluate((one) => /\b(link|url|address of a page|https?)\b/i.test(`${(one as HTMLInputElement).labels?.[0]?.textContent ?? ""} ${one.getAttribute("aria-label") ?? ""} ${one.getAttribute("placeholder") ?? ""}`), undefined, { timeout: 300 }).catch(() => false)
    /** Fills in what is empty in a sheet or on the page, and sends it. */
    const fillIn = async (within: Frame | Locator, round: number) => {
      for (const input of (await within.locator("input:visible:not([type=checkbox]), textarea:visible").all()).slice(0, 8)) {
        if (await input.inputValue({ timeout: 300 }).catch(() => "x") !== "") continue
        const [type, mode] = await Promise.all([input.getAttribute("type", { timeout: 300 }), input.getAttribute("inputmode", { timeout: 300 })]).catch(() => [null, null])
        const value = type === "date" ? "2027-01-02" : type === "time" ? "19:30" : mode === "numeric" || mode === "decimal" ? String(4 + round * 3) : await isForLink(input) ? "https://example.com/carbonara" : WORDS[word++ % WORDS.length]!
        await input.fill(value, { timeout: 700 }).then(() => { filled++ }, () => undefined)
      }
      const submit = within.locator("form button[type=submit]:visible:enabled")
      for (let at = 0; at < Math.min(await submit.count(), 3); at++) if (!await isRisky(submit.nth(at))) await tap(submit.nth(at))
      await pause(120)
    }
    /** Closes what is open, the one on top first. */
    const closeSheets = async (frame: Frame) => {
      for (let deep = 0; deep < 3; deep++) {
        const sheet = await sheetOf(frame)
        if (sheet === null) return
        await tap(sheet.locator("button[aria-label=Close]").first())
        await settled(frame)
      }
    }
    /** Uses the sheet that is open, if one is, and closes it. A day is picked in a sheet of its own on top of it. */
    const useSheet = async (frame: Frame, round: number) => {
      await settled(frame)
      const sheet = await sheetOf(frame)
      if (sheet === null) return
      // It is on its way up.
      await pause(320)
      await fillIn(sheet, round)
      await settled(frame)
      for (let at = 0; at < 3; at++) {
        const now = await sheetOf(frame)
        if (now === null) return
        const button = now.locator(`button${PRESSED}, input[type=checkbox]${PRESSED}`).nth(at)
        if (await button.count() === 0) break
        if (!await isRisky(button)) await tap(button)
        await settled(frame)
      }
      await closeSheets(frame)
    }
    /** Fills in what is empty and presses what there is, first what stands in the bar at the bottom. */
    const use = async ({ frame }: Guest, rounds: number) => {
      for (let round = 0; round < rounds && errors.length === 0; round++) {
        await useSheet(frame, round)
        await fillIn(frame, round)
        const bar = (await frame.locator(`.sticky button${PRESSED}`).all()).slice(0, 2)
        const buttons = (await frame.locator(`:not(.sticky *):is(button, input[type=checkbox])${PRESSED}`).all()).slice(0, 7)
        for (const button of [...bar, ...buttons]) {
          if (await isRisky(button)) continue
          await tap(button)
          await pause(120)
          await useSheet(frame, round)
          if (errors.length > 0) break
        }
      }
    }
    if (errors.length === 0) await use(ada, isGame ? 1 : 3)
    if (tried === 0 && filled === 0 && errors.length === 0 && !isGame) {
      errors.push("Two people have it open and there is nothing either of them can press or fill in. Let one person start and use it without waiting for others, for example by adding players by name.")
    }
    if (tried > 0 && landed === 0 && errors.length === 0) errors.push("None of the buttons could be pressed. Something may be covering them.")
    if (errors.length === 0 && !isGame) {
      await grace.page.bringToFront()
      await use(grace, 1)
      await ada.page.bringToFront()
    }
    if (errors.length === 0) await untouched("after it was used")
    // Someone comes later, when there is already something in it.
    if (errors.length === 0) {
      const lin = await house.open("Lin")
      await looks(house, lin.frame, "Lin", PHONE.width)
      await house.leave("Lin")
      await ada.page.bringToFront()
    }
    for (const { frame } of [ada, grace]) await closeSheets(frame)
    await Promise.all([looks(house, ada.frame, "Ada", PHONE.width), looks(house, grace.frame, "Grace", PHONE.width)])
    await ada.frame.evaluate(() => {
      globalThis.scrollTo(0, 0)
      ;(document.activeElement as HTMLElement | null)?.blur?.()
    }).catch(() => undefined)
    await pause(250)
    const screenshot = await house.picture("Ada", 78)
    // The same on a phone that folds open.
    if (errors.length === 0) {
      await ada.page.setViewportSize(WIDE)
      await pause(200)
      await looks(house, ada.frame, "Ada", WIDE.width)
    }
    return { ok: errors.length === 0, errors: [...new Set(errors)].slice(0, 8), writes: house.writes(), screenshot, facts }
  } finally {
    await house.close()
  }
}
