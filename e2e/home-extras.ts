// The home page's cards on a second visit, its prompts, the way to WhatsApp and the partners' logos: SITE=... bun e2e/home-extras.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { PARTNERS } from "../shared/partners.ts"
import { SOURCE } from "../shared/source.ts"
import { whatsappLink } from "../shared/whatsapp.ts"
import { browser, check, finish, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/home-extras"
await mkdir(out, { recursive: true })
const wish = "Who's bringing what & when? 5 of us"
const moving = "document.querySelectorAll('.partners > a[data-waving]').length"
const shown = "[...document.querySelectorAll('.partners > a > svg')].map((svg) => getComputedStyle(svg).opacity).join()"

const onPhone = async () => {
  const { page } = await phone("phone", { passkeys: false })
  await page.goto(`${site}/dashboard`)
  const chat = page.getByRole("link", { name: COPY.site.whatsapp })
  await chat.waitFor()
  await page.getByLabel(COPY.site.ask, { exact: true }).fill(wish)
  check("a phone's link opens the chat with what was typed", await chat.getAttribute("href") === whatsappLink(wish), await chat.getAttribute("href") ?? "")
  const field = page.getByLabel(COPY.site.ask, { exact: true })
  await field.fill("a".repeat(999) + "\u{1F355}\u{1F355}")
  check("half an emoji at the cut doesn't break the page", decodeURIComponent(await chat.getAttribute("href") ?? "").endsWith("a\u{1F355}"))
  await field.fill(wish)
  check("a phone has no QR button", !await page.getByRole("button", { name: COPY.site.whatsapp }).isVisible())
  const box = (await chat.boundingBox())!
  check("the link is big enough for a finger", box.width >= 32 && box.height >= 32, `${box.width} by ${box.height}`)
  await picture(page, `${out}/phone-typed.png`)
  await page.getByLabel(COPY.site.ask, { exact: true }).fill("")
  await page.locator(".partners").waitFor()
  await page.evaluate("scrollTo(0, document.body.scrollHeight)")
  await page.waitForFunction("document.querySelector('.partners').dataset.landed !== undefined", undefined, { timeout: 6000 })
  await page.waitForTimeout(700)
  check("a wave goes through the logos after they land", Number(await page.evaluate(moving)) > 0)
  await page.waitForFunction(`${moving} === 0`, undefined, { timeout: 8000 })
  check("then all five are there and nothing moves", await page.evaluate(shown) === "1,1,1,1,1", String(await page.evaluate(shown)))
  const links = await page.locator(".partners > a").evaluateAll((all) => all.map((one) => `${one.getAttribute("aria-label")} ${one.getAttribute("href")}`))
  check("each goes to its own site", links.join() === [...PARTNERS, SOURCE].map(({ name, link }) => `${name} ${link}`).join())
  // Turned on its side while a wave is on: nothing may stay hidden.
  await page.locator(".partners > a").first().dispatchEvent("pointerdown")
  await page.waitForTimeout(150)
  await page.setViewportSize({ width: 780, height: 390 })
  await page.waitForTimeout(500)
  check("turning the phone mid-wave leaves the logos in place", await page.evaluate(shown) === "1,1,1,1,1" && await page.evaluate(moving) === 0)
  for (const width of [280, 320, 360]) {
    await page.setViewportSize({ width, height: 700 })
    await page.waitForTimeout(250)
    const gaps = await page.locator(".partners > a > svg").evaluateAll((all) => all.slice(1).map((one, at) => Math.round(one.getBoundingClientRect().left - all[at]!.getBoundingClientRect().right)))
    check(`the logos fit at ${width}`, (width === 280 || gaps.every((gap) => gap >= 6)) && !await page.evaluate("document.documentElement.scrollWidth > innerWidth"), gaps.join(", "))
  }
}

const onComputer = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: "dark" })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`computer: ${error.message.slice(0, 300)}`))
  await page.goto(`${site}/dashboard`)
  await page.getByLabel(COPY.site.ask, { exact: true }).fill(wish)
  check("a computer has no bare link", !await page.getByRole("link", { name: COPY.site.whatsapp }).isVisible())
  await page.getByRole("button", { name: COPY.site.whatsapp }).click()
  const code = page.locator(".chat-code")
  await code.waitFor()
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${out}/computer-code.png` })
  await code.screenshot({ path: `${out}/code.png` })
  check("the sheet has a link too", await page.getByRole("link", { name: COPY.site.whatsappOpen }).getAttribute("href") === whatsappLink(wish))
  await page.keyboard.press("Escape")
  await code.waitFor({ state: "hidden", timeout: 3000 }).then(() => check("Escape closes it", true), () => check("Escape closes it", false))
}

/** Another theme or another zoom while something moves. */
const midway = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 0.75, colorScheme: "light" })
  const page = await context.newPage()
  await page.goto(`${site}/dashboard`)
  await page.locator(".partners").waitFor()
  await page.evaluate("scrollTo(0, document.body.scrollHeight)")
  await page.waitForFunction(`${moving} > 0`, undefined, { timeout: 6000 })
  await page.emulateMedia({ colorScheme: "dark" })
  await page.waitForTimeout(150)
  check("another theme mid-wave shows the plain logos", await page.evaluate(moving) === 0 && await page.evaluate(shown) === "1,1,1,1,1")
  await page.locator(".partners > a").last().hover()
  await page.waitForTimeout(900)
  check("pointing at one still starts a wave", await page.evaluate(moving) === 1)
  await page.mouse.move(5, 5)
  await page.waitForFunction(`${moving} === 0`, undefined, { timeout: 6000 })
  await page.waitForTimeout(150)
  const left = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(".partners-dots")!
    return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data.some((value) => value > 0)
  })
  check("nothing stays on the canvas when zoomed out", !left)
}

const calmly = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" })
  const page = await context.newPage()
  await page.goto(`${site}/dashboard`)
  await page.locator(".partners[data-landed]").waitFor()
  await page.waitForTimeout(400)
  check("with less motion the logos are just there", await page.evaluate(shown) === "1,1,1,1,1" && await page.locator(".partners-dots").count() === 0)
}

/** A second visit: the cards come from this device before the server says anything, and the server has the last word. */
const again = async () => {
  const { context, page } = await phone("again", { passkeys: false })
  const later = Date.now() + 86_400_000
  const app = (slug: string, art: string, expiresAt: number) => ({ slug, title: slug, status: "ready", expiresAt, art, changing: false, guarded: false, kept: false })
  await page.goto(`${site}/dashboard`)
  await page.getByLabel(COPY.site.ask, { exact: true }).waitFor()
  check("a first visit shows no cards", await page.locator(".cards").count() === 0)
  await page.evaluate((list) => localStorage.setItem("pecu.mine", JSON.stringify(list)), [app("first00000", "receipt", later), app("second0000", "tennis", later), app("ended00000", "camping", Date.now() - 1000)])
  // A visit online draws them and keeps their pictures. This server knows none of these apps, so its answer takes them away.
  await page.reload()
  await page.waitForFunction("localStorage.getItem('pecu.mine') === '[]' && (localStorage.getItem('pecu.pictures') ?? '').includes('tennis') && localStorage.getItem('pecu.pictures').includes('receipt')", undefined, { timeout: 10_000 })
    .then(() => check("the server has the last word", true), () => check("the server has the last word", false))
  await page.waitForTimeout(200)
  check("and its answer clears the cards", await page.locator(".cards").count() === 0)
  await page.evaluate((list) => localStorage.setItem("pecu.mine", JSON.stringify(list)), [app("first00000", "receipt", later), app("second0000", "tennis", later), app("ended00000", "camping", Date.now() - 1000)])
  // Now neither the server nor any picture answers.
  await context.routeWebSocket(/.*/, () => undefined)
  await context.route("**/art/**", () => undefined)
  await page.addInitScript(() => {
    const note = globalThis as unknown as { field?: number; drawn?: number }
    const look = () => {
      if (note.field === undefined && document.getElementById("request")) note.field = performance.now()
      const boards = [...document.querySelectorAll<HTMLCanvasElement>(".cards canvas")]
      if (note.drawn === undefined && boards.length === 2 && boards.every((one) => {
        const { data } = one.getContext("2d")!.getImageData(0, 0, one.width, one.height)
        let lit = 0
        for (let at = 0; at < data.length; at += 4) if (data[at]! > 128) lit++
        return lit / (data.length / 4) > 0.05
      })) note.drawn = performance.now()
      if (note.drawn === undefined) requestAnimationFrame(look)
    }
    look()
  })
  await page.reload()
  await page.waitForFunction("globalThis.drawn !== undefined", undefined, { timeout: 5000 }).catch(() => undefined)
  const { field, drawn } = await page.evaluate("({ field: globalThis.field, drawn: globalThis.drawn })") as { field: number; drawn?: number }
  check("the cards are drawn with the page, without the network", drawn !== undefined && drawn - field < 60, drawn === undefined ? "never" : `page ${Math.round(field)} ms, cards ${Math.round(drawn)} ms`)
  check("an app that ended since isn't among them", await page.locator("#card-ended00000").count() === 0 && await page.locator(".cards > li").count() === 2)
  await context.close()
}

/** With more apps than fit, the logos stay on the screen wherever the page is, and give way only on a low screen. */
const many = async () => {
  const arts = ["receipt", "tennis", "camping", "pizza", "bicycle", "guitar", "trophy", "kite", "tent", "drum"]
  const apps = arts.map((art, at) => ({ slug: `many00000${at}`, title: art, status: "ready", expiresAt: Date.now() + 86_400_000, art, changing: false, guarded: false, kept: false }))
  const filled = async (context: Awaited<ReturnType<typeof phone>>["context"]) => {
    await context.routeWebSocket(/.*/, () => undefined)
    await context.addInitScript((list) => localStorage.setItem("pecu.mine", JSON.stringify(list)), apps)
  }
  const look = "(() => { const { top, bottom } = document.querySelector('.built').getBoundingClientRect(); return { top: Math.round(top), under: Math.round(innerHeight - bottom), y: Math.round(scrollY), more: document.documentElement.scrollHeight - innerHeight, card: Math.round(document.querySelector('.cards > li:last-child').getBoundingClientRect().bottom) } })()"
  type Look = { top: number; under: number; y: number; more: number; card: number }
  const stays = async (name: string, page: Awaited<ReturnType<typeof phone>>["page"]) => {
    await page.goto(`${site}/dashboard`)
    await page.waitForFunction("document.querySelector('.partners')?.dataset.settled !== undefined && document.querySelectorAll('.partners > a[data-waving]').length === 0", undefined, { timeout: 9000 })
    await page.waitForFunction(`${moving} > 0`, undefined, { timeout: 2000 }).catch(() => undefined)
    await page.waitForFunction(`${moving} === 0`, undefined, { timeout: 9000 })
    const seen: Array<Look> = []
    for (const part of [0, 0.5, 1]) {
      await page.evaluate(`scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * ${part})`)
      await page.waitForTimeout(150)
      seen.push(await page.evaluate(look) as Look)
    }
    const end = seen[2]!
    check(`${name}: with ten apps all five logos stay on the screen`, end.more > 250 && end.y > 250 && seen.every(({ under }) => under === 0) && await page.evaluate(shown) === "1,1,1,1,1", JSON.stringify(seen))
    check(`${name}: the last card ends above them`, end.card < end.top, `${end.card}, ${end.top}`)
    check(`${name}: nothing makes the page wider`, !await page.evaluate("document.documentElement.scrollWidth > innerWidth"))
  }
  const onTouch = async () => {
    const { context, page } = await phone("many", { passkeys: false })
    await filled(context)
    await stays("phone", page)
    // Held just above the logos, a card takes the page along.
    await page.evaluate("scrollTo(0, 150)")
    await page.waitForTimeout(200)
    const box = (await page.locator(".cards > li").first().boundingBox())!
    const { top, y } = await page.evaluate(look) as Look
    const cdp = await context.newCDPSession(page)
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", x: number, at: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: at }] })
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 }
    await finger("touchStart", from.x, from.y)
    await page.waitForTimeout(700)
    for (let step = 1; step <= 12; step++) { await finger("touchMove", from.x, from.y + (top - 32 - from.y) * step / 12); await page.waitForTimeout(16) }
    await page.waitForTimeout(700)
    const after = await page.evaluate(look) as Look
    await picture(page, `${out}/phone-drag.png`)
    await finger("touchEnd", 0, 0)
    check("a card dragged to just above the logos scrolls the page", after.y > y + 60, `${y} to ${after.y}`)
    await page.waitForTimeout(600)
    await page.setViewportSize({ width: 780, height: 390 })
    await page.evaluate("scrollTo(0, 0)")
    await page.waitForTimeout(200)
    check("on a low screen they go back to the end of the page", (await page.evaluate(look) as Look).under < -250)
  }
  const onMouse = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 700 } })
    await filled(context)
    await stays("computer", await context.newPage())
  }
  await Promise.all([onTouch(), onMouse()])
}

/** What the device keeps is damaged, or there is no room for more. The page and signing in go on. */
const damaged = async () => {
  const { page } = await phone("damaged", { passkeys: false })
  await page.addInitScript(() => {
    if (localStorage.getItem("broken") !== null) return
    localStorage.setItem("broken", "yes")
    localStorage.setItem("pecu.mine", "[null, 3, {}, {\"slug\": 1, \"expiresAt\": 9999999999999}]")
    localStorage.setItem("pecu.pictures", "[null, 7, [\"receipt\", 1], [\"tennis\", \"%%%\"]]")
  })
  await page.goto(`${site}/dashboard`)
  await page.getByLabel(COPY.site.ask, { exact: true }).waitFor({ timeout: 8000 }).then(() => check("damaged storage doesn't stop the page", true), () => check("damaged storage doesn't stop the page", false))
  await page.evaluate(() => {
    localStorage.setItem("pecu.pictures", JSON.stringify([["receipt", "A".repeat(200_000)]]))
    localStorage.removeItem("pecu.mine")
    let room = 5_000_000
    let at = 0
    while (room > 0) {
      try {
        localStorage.setItem(`fill${at++}`, "x".repeat(room))
      } catch {
        room = Math.floor(room / 2)
      }
    }
  })
  await page.reload()
  await page.getByLabel(COPY.site.ask, { exact: true }).waitFor()
  await page.waitForTimeout(1200)
  check("with storage full the pictures make room", await page.evaluate("localStorage.getItem('pecu.mine')") === "[]" && await page.evaluate("localStorage.getItem('pecu.pictures')") === null)
}

const prompts = async () => {
  const { page } = await phone("prompts", { passkeys: false })
  await page.goto(`${site}/dashboard`)
  const field = page.getByLabel(COPY.site.ask, { exact: true })
  const [first, second] = COPY.site.ideas
  const row = page.getByRole("list", { name: COPY.site.ideasLabel })
  await row.waitFor()
  const at = (await row.boundingBox())!
  const box = (await field.boundingBox())!
  check("the prompts are right under the text", at.y > box.y + box.height && at.y - (box.y + box.height) < 90, `${Math.round(at.y - box.y - box.height)}`)
  await picture(page, `${out}/phone-prompts.png`)
  await row.getByRole("button").nth(0).tap()
  check("a tap writes the prompt", await field.inputValue() === first!.request)
  await row.getByRole("button").nth(1).tap()
  check("another tap changes it", await field.inputValue() === second!.request)
  await field.fill(wish)
  check("someone's own words can't be replaced", await row.getByRole("button").nth(0).isDisabled())
  await page.setViewportSize({ width: 320, height: 640 })
  check("the page itself doesn't scroll sideways", !await page.evaluate("document.documentElement.scrollWidth > innerWidth"))
  const wide = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
  await wide.goto(`${site}/dashboard`)
  await wide.getByRole("list", { name: COPY.site.ideasLabel }).waitFor()
  await wide.waitForTimeout(600)
  await wide.screenshot({ path: `${out}/computer-prompts.png` })
}

await Promise.all([onPhone(), onComputer(), calmly(), midway(), again(), damaged(), prompts(), many()].map((work) => work.catch((error: Error) => { problems.push(error.message.slice(0, 300)) })))
await finish()
