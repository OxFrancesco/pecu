// Dictation, with recorded speech for a microphone and the real models: SITE=... bun e2e/dictation.ts [case ...]
// The site's backend needs OPENROUTER_API_KEY. Pictures and films are in test-output/dictation.
import { mkdir } from "node:fs/promises"
import { type Browser, type BrowserContextOptions, chromium, type Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"

import { appOf, browser as unused, check, fingerprint, joinWithPasskey, log, picture, problems as found, run, site } from "./lib.ts"

void unused.close()
const SAY = COPY.dictation
const out = "test-output/dictation"
await mkdir(out, { recursive: true })
const open: Array<Browser> = []

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "light" }
const DESK: BrowserContextOptions = { viewport: { width: 1280, height: 860 }, colorScheme: "dark" }
/** A browser of its own whose microphone plays `sound` once. Without one it hears Chromium's beeps; with "no" nobody lets it listen. */
const listener = async (name: string, sound: string | null, options: BrowserContextOptions): Promise<Page> => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
    args: ["--use-fake-device-for-media-stream", ...(sound === "no" ? ["--deny-permission-prompts"] : ["--use-fake-ui-for-media-stream"]), ...(sound === null || sound === "no" ? [] : [`--use-file-for-fake-audio-capture=${process.cwd()}/${sound}%noloop`])]
  })
  open.push(browser)
  const size = options.viewport!
  const context = await browser.newContext({ ...options, recordVideo: { dir: `${out}/${name}`, size } })
  const page = await context.newPage()
  page.on("pageerror", (error) => found.push(`${name}: ${error.message.slice(0, 300)}`))
  return page
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
const field = (page: Page) => page.locator("#request")
/** Milliseconds until the words are in the field, and all of them have landed. */
const landed = async (page: Page, where = "#request") => {
  const began = performance.now()
  await page.waitForFunction((at) => document.querySelector<HTMLElement>(at)?.dataset.landing !== undefined, where, { timeout: 34_000, polling: 20 })
  const heard = Math.round(performance.now() - began)
  return { heard, over: page.waitForFunction((at) => document.querySelector<HTMLElement>(at)?.dataset.landing === undefined && document.querySelector(".saying") === null, where, { timeout: 5000 }) }
}
const has = (text: string, ...words: ReadonlyArray<string>) => words.every((word) => text.toLowerCase().includes(word))

const cases: Record<string, () => Promise<void>> = {
  /** On a phone, after words that were typed. */
  phone: async () => {
    const page = await listener("phone", "e2e/sounds/padel.wav", PHONE)
    await page.goto(site)
    await field(page).fill("Hi there.")
    await page.waitForTimeout(500)
    await picture(page, `${out}/phone-0.png`)
    const row = () => page.locator(".prompt-box").evaluate((one) => one.getBoundingClientRect().height)
    const before = await row()
    await button(page, SAY.start).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    for (const at of [1, 2, 3]) { await page.waitForTimeout(1500); await picture(page, `${out}/phone-${at}.png`) }
    check("the box keeps its height while it listens", Math.abs(await row() - before) < 1, `${before}, then ${await row()}`)
    check("the time runs", /0:0[3-6]/.test(await page.locator(".saying-time").innerText()))
    await page.waitForTimeout(3300)
    await button(page, SAY.done).tap()
    const landing = landed(page)
    await page.waitForTimeout(350)
    await picture(page, `${out}/phone-4.png`)
    const { heard, over } = await landing
    log(`words after ${heard} ms`)
    for (const at of [5, 6, 7, 8]) { await picture(page, `${out}/phone-${at}.png`); await page.waitForTimeout(90) }
    await over
    await page.waitForTimeout(200)
    await picture(page, `${out}/phone-9.png`)
    const text = await field(page).inputValue()
    check("the words come after what was typed", text.startsWith("Hi there. ") && has(text, "padel", "live ranking"), text)
    check("the keyboard stays down", await page.evaluate("document.activeElement?.id !== 'request'") as boolean)
    check("it can be sent", await button(page, COPY.site.make).isEnabled())
  },
  /** With a keyboard, in the dark, with "um"s to take out. */
  desk: async () => {
    const page = await listener("desk", "e2e/sounds/dinner.wav", DESK)
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).focus()
    await page.keyboard.press("Enter")
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(300)
    check("the keyboard is on Done", await page.evaluate("document.activeElement?.dataset.dictation") === "done")
    await page.waitForTimeout(3800)
    await picture(page, `${out}/desk-1.png`)
    await page.waitForTimeout(5000)
    await page.keyboard.press("Enter")
    const { over } = await landed(page)
    await page.waitForTimeout(280)
    await picture(page, `${out}/desk-2.png`)
    await over
    const text = await field(page).inputValue()
    check("the ums are gone", has(text, "tip", "dinner") && !/\b(um|uh)\b/i.test(text), text)
    check("the field has the keyboard again", await page.evaluate("document.activeElement?.id") === "request")
    await page.waitForTimeout(200)
    await picture(page, `${out}/desk-3.png`)
  },
  italian: async () => {
    const page = await listener("italian", "e2e/sounds/cucina.wav", { ...PHONE, colorScheme: "dark", locale: "it-IT" })
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(6300)
    await button(page, SAY.done).tap()
    // Typing while the words fly gives the field back at once.
    await landed(page)
    await field(page).press("End")
    await field(page).pressSequentially("!")
    check("typing ends the flight", await field(page).evaluate((one) => (one as HTMLElement).dataset.landing === undefined))
    const text = await field(page).inputValue()
    check("Italian stays Italian", has(text, "calendario", "cucina") && text.endsWith("!"), text)
    await page.waitForTimeout(300)
    await picture(page, `${out}/italian.png`)
  },
  /** Without Opus, as in an older Safari, and without motion. */
  plain: async () => {
    const page = await listener("plain", "e2e/sounds/padel.wav", { ...PHONE, reducedMotion: "reduce" })
    await page.addInitScript("delete globalThis.AudioEncoder")
    await page.goto(site)
    await button(page, SAY.start).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(3000)
    await picture(page, `${out}/plain.png`)
    await page.waitForTimeout(4600)
    await button(page, SAY.done).tap()
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#request")!.value !== "", undefined, { timeout: 34_000 })
    check("a browser without Opus sends WAV", has(await field(page).inputValue(), "padel"), await field(page).inputValue())
  },
  /** In the sheet where someone says what should change in their app. */
  change: async () => {
    const page = await listener("change", "e2e/sounds/dinner.wav", PHONE)
    await fingerprint(page.context(), page)
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).waitFor()
    const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
    const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
    const { slug } = await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key })
    await page.goto(`${site}/a/${slug}`)
    await joinWithPasskey(page, "Marta")
    await appOf(page).locator("main").waitFor({ timeout: 12_000 })
    await button(page, COPY.site.edit).tap()
    const sheet = page.getByRole("dialog")
    await sheet.getByRole("button", { name: SAY.start }).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.keyboard.press("Escape")
    await sheet.getByRole("button", { name: SAY.start }).waitFor({ timeout: 2000 })
    await page.waitForTimeout(400)
    check("Escape drops it and leaves the sheet open", await sheet.isVisible())
    await sheet.locator("textarea").fill("First. ".repeat(40))
    await sheet.getByRole("button", { name: SAY.start }).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    check("it can't be sent half said", await sheet.locator("button[type=submit]").evaluate((one) => (one as HTMLElement).inert))
    await page.waitForTimeout(3000)
    await picture(page, `${out}/change-1.png`)
    await page.waitForTimeout(5700)
    await button(page, SAY.done).tap()
    const { over } = await landed(page, "[role=dialog] textarea")
    await page.waitForTimeout(450)
    check("words also fly into a field that scrolls", await sheet.locator("textarea").evaluate((one) => (one as HTMLElement).dataset.landing !== undefined && one.scrollTop > 0))
    await picture(page, `${out}/change-2.png`)
    await over
    const text = await sheet.locator("textarea").inputValue()
    check("a change can be said too", has(text, "tip") && await sheet.getByRole("button", { name: COPY.site.changeIt }).isEnabled(), text)
  },
  /** One in the field of the page, then one in a sheet over it. */
  second: async () => {
    const page = await listener("second", null, DESK)
    await page.addInitScript(() => {
      const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      const all: Array<MediaStreamTrack> = []
      Object.assign(globalThis, { live: () => all.filter((track) => track.readyState === "live").length })
      navigator.mediaDevices.getUserMedia = async (want) => { const got = await ask(want); all.push(...got.getTracks()); return got }
    })
    const live = () => page.evaluate("live()")
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).waitFor()
    const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
    const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
    await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key })
    await page.locator(".cards > li").first().waitFor()
    await button(page, SAY.start).click()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.locator(".cards > li").first().hover()
    await page.locator(".card-more").first().click()
    await page.getByRole("button", { name: COPY.site.edit, exact: true }).click()
    const sheet = page.getByRole("dialog")
    await sheet.getByRole("button", { name: SAY.start }).click()
    await sheet.getByRole("button", { name: SAY.done }).waitFor({ timeout: 4000 })
    await page.waitForTimeout(400)
    check("a second dictation ends the first", await page.locator(".saying").count() === 1 && await live() === 1, `${await live()} microphones`)
    await sheet.getByRole("button", { name: SAY.cancel }).click()
    await page.waitForTimeout(300)
    check("and then no microphone is on", await live() === 0)
    check("the keyboard is on the button in the sheet", await sheet.evaluate((one) => one.contains(document.activeElement)))
    await sheet.getByRole("button", { name: SAY.start }).click()
    await sheet.getByRole("button", { name: SAY.done }).waitFor({ timeout: 4000 })
    await sheet.getByRole("button", { name: "Close" }).click()
    await page.waitForTimeout(900)
    check("closing the sheet turns it off too", await live() === 0)
    // Again, with the first one already being written down, which here never ends.
    await page.evaluate(() => { WebSocket.prototype.send = () => undefined })
    await button(page, SAY.start).click()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(700)
    await button(page, SAY.done).click()
    await page.getByText(SAY.writing).last().waitFor({ timeout: 4000 })
    await page.locator(".cards > li").first().hover()
    await page.locator(".card-more").first().click()
    await page.getByRole("button", { name: COPY.site.edit, exact: true }).click()
    await sheet.getByRole("button", { name: SAY.start }).click()
    await sheet.getByRole("button", { name: SAY.done }).waitFor({ timeout: 4000 })
    await page.waitForTimeout(400)
    check("one that is being written down ends too", await page.locator(".saying").count() === 1 && await live() === 1, `${await page.locator(".saying").count()} strips, ${await live()} microphones`)
  },
  stopped: async () => {
    const page = await listener("stopped", "e2e/sounds/padel.wav", DESK)
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).click()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(1200)
    await page.keyboard.press("Escape")
    await button(page, SAY.start).waitFor({ timeout: 2000 }).then(() => check("Escape drops it", true), () => check("Escape drops it", false))
    await button(page, SAY.start).click()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(800)
    await button(page, SAY.done).click()
    await page.waitForTimeout(150)
    await button(page, SAY.cancel).click()
    await page.waitForTimeout(4000)
    check("cancelled while it is written down, nothing comes", await field(page).inputValue() === "" && await page.locator(".saying").count() === 0)
  },
  /** Signed in, with a session that other tabs keep from being renewed: dictation has nothing to do with that. */
  waiting: async () => {
    const page = await listener("waiting", "e2e/sounds/padel.wav", PHONE)
    await fingerprint(page.context(), page)
    await page.goto(`${site}/dashboard`)
    await button(page, COPY.plan.openAccount).tap()
    await button(page, COPY.signIn.withPasskey).tap()
    await page.getByRole("dialog").getByRole("link", { name: COPY.plan.settings }).waitFor()
    await page.waitForTimeout(800)
    // No answer to any question that needs the session.
    await page.context().route(/refreshSession/, () => undefined)
    await page.context().routeWebSocket(/\/sync$/, () => undefined)
    await page.reload()
    await button(page, SAY.start).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(7600)
    const began = performance.now()
    await button(page, SAY.done).tap()
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#request")!.value !== "", undefined, { timeout: 34_000 })
    check("dictation doesn't wait for the session", performance.now() - began < 6000 && has(await field(page).inputValue(), "padel"), `${Math.round(performance.now() - began)} ms`)
  },
  silent: async () => {
    await Bun.write("test-output/silence.wav", silence())
    const page = await listener("silent", "test-output/silence.wav", PHONE)
    await page.goto(site)
    await button(page, SAY.start).tap()
    await button(page, SAY.done).waitFor({ timeout: 4000 })
    await page.waitForTimeout(1200)
    await button(page, SAY.done).tap()
    await page.getByText(SAY.nothing).waitFor({ timeout: 20_000 }).then(() => check("silence says so", true), () => check("silence says so", false))
    await picture(page, `${out}/silent.png`)
  },
  refused: async () => {
    const page = await listener("refused", "no", PHONE)
    await page.goto(`${site}/dashboard`)
    await button(page, SAY.start).tap()
    await page.getByText(SAY.refused).waitFor({ timeout: 6000 }).then(() => check("a refused microphone says how to go on", true), () => check("a refused microphone says how to go on", false))
    await picture(page, `${out}/refused.png`)
    check("and the button is still there", await button(page, SAY.start).isEnabled())
  }
}

const silence = () => {
  const view = new DataView(new ArrayBuffer(44 + 64_000))
  const text = (at: number, value: string) => [...value].forEach((letter, n) => view.setUint8(at + n, letter.charCodeAt(0)))
  text(0, "RIFF"); view.setUint32(4, 36 + 64_000, true); text(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16_000, true); view.setUint32(28, 32_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, 64_000, true)
  return view.buffer
}

const asked = process.argv.slice(2)
const names = asked.length > 0 ? asked : Object.keys(cases)
await Promise.all(names.map((name) => cases[name]!().catch((error) => check(name, false, String(error).slice(0, 400)))))
await Promise.all(open.map((browser) => Promise.all(browser.contexts().map((context) => context.close())).then(() => browser.close())))
console.log(found.length === 0 ? "PASSED" : `FAILED\n${found.map((problem) => `- ${problem}`).join("\n")}`)
process.exit(found.length === 0 ? 0 : 1)
