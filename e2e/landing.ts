// The landing page, and the move of the app maker to /dashboard: SITE=... bun e2e/landing.ts
import { mkdir } from "node:fs/promises"
import { ART_BYTES, artFile } from "../shared/art.ts"
import { COPY } from "../shared/copy.ts"
import { PARTNERS } from "../shared/partners.ts"
import { SOURCE } from "../shared/source.ts"
import { browser, check, finish, phone, picture, problems, run, site } from "./lib.ts"

const out = "test-output/landing-test"
await mkdir(out, { recursive: true })
const SAY = COPY.landing

const making = async () => {
  const { page } = await phone("making", { passkeys: false })
  await page.goto(site)
  const field = page.getByLabel(COPY.site.ask, { exact: true })
  await field.waitFor()
  check("the whole prompt is on the first screen of a phone", await page.evaluate("document.querySelector('.landing-form').getBoundingClientRect().bottom < innerHeight") as boolean)
  await page.getByRole("button", { name: "Padel tournament" }).tap()
  check("an idea fills the field", await field.inputValue() === COPY.site.ideas[1]!.request)
  await field.fill("Who feeds the cat while we're away")
  check("someone's own words can't be replaced", await page.getByRole("button", { name: "Split a bill" }).isDisabled())
  await page.getByRole("button", { name: COPY.site.make }).tap()
  await page.waitForURL(/\/a\/[a-z0-9]{10}$/, { timeout: 12_000 }).then(() => check("making an app from here opens it", true), () => check("making an app from here opens it", false, page.url()))
  await page.getByRole("link", { name: "Pecu", exact: true }).first().tap()
  await page.waitForURL(`${site}/dashboard`, { timeout: 5000 }).then(() => check("the logo in an app goes to the dashboard", true), () => check("the logo in an app goes to the dashboard", false, page.url()))
  await page.locator(".cards > li").first().waitFor({ timeout: 6000 }).then(() => check("the new app is there", true), () => check("the new app is there", false))
  await page.getByRole("link", { name: SAY.home }).tap()
  await page.getByRole("heading", { level: 1, name: SAY.title }).waitFor({ timeout: 5000 }).then(() => check("and its logo goes to the landing page", true), () => check("and its logo goes to the landing page", false))
  await page.getByRole("link", { name: SAY.dashboard }).tap()
  await page.locator(".cards > li").first().waitFor({ timeout: 6000 }).then(() => check("Dashboard opens it again", true), () => check("Dashboard opens it again", false))
}

const reading = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: "dark" })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`reading: ${error.message.slice(0, 300)}`))
  await page.goto(site)
  await page.locator(".landing .partners[data-landed]").waitFor({ timeout: 8000 })
  check("GitHub is at the top right", await page.locator(".landing-source").evaluate((one) => { const { top, right } = one.getBoundingClientRect(); return top < 40 && innerWidth - right < 60 }) && await page.locator(".landing-source").getAttribute("href") === SOURCE.link)
  check("the partners are on the first screen", await page.locator(".landing .partners > a").count() === PARTNERS.length && await page.evaluate("document.querySelector('.landing .partners').getBoundingClientRect().bottom <= innerHeight") as boolean)
  await page.getByRole("link", { name: SAY.pricing }).click()
  await page.waitForTimeout(1200)
  check("Pricing goes to the price", await page.getByText(COPY.plan.names.seven, { exact: true }).evaluate((one) => { const { top, bottom } = one.getBoundingClientRect(); return top > 0 && bottom < innerHeight }) && new URL(page.url()).pathname === "/", page.url())
  await page.getByRole("link", { name: SAY.keep.view }).click()
  await page.getByRole("radio").first().waitFor({ timeout: 6000 }).then(async () => {
    const text = await page.locator("main").innerText()
    check("Choose a plan shows the prices before signing in", new URL(page.url()).pathname === "/plan" && [COPY.plan.prices.each, COPY.plan.prices.three, COPY.plan.prices.seven].every((price) => text.includes(price)) && await page.getByRole("radio").count() === 3)
  }, () => check("Choose a plan shows the prices before signing in", false))
  await page.goBack()
  await page.locator(".kept-row").first().waitFor()
  check("as many folded cards as apps", (await page.locator(".kept-row").evaluateAll((all) => all.map((one) => one.children.length))).join() === "1,6,10")
  await page.waitForTimeout(600)
  // The mascot goes on walking.
  await page.evaluate("scrollTo({ top: 0, behavior: 'instant' })")
  const steps = new Set<string>()
  for (let at = 0; at < 8; at++) { steps.add(await page.evaluate("document.querySelector('.hero-dots canvas').toDataURL()") as string); await page.waitForTimeout(170) }
  check("the mascot keeps walking", steps.size >= 6, `${steps.size} different pictures`)
  await page.locator(".one-bill").evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }))
  const rows = () => page.locator(".one-bill .bill-item").evaluateAll((all) => all.map((one) => one.textContent + (one.hasAttribute("data-picked") ? "*" : "")).join())
  const first = await rows()
  const phase = (name: string, seconds = 9) => page.locator(`.one-bill[data-state="${name}"]`).waitFor({ timeout: seconds * 1000 })
  const long = () => page.evaluate(() => document.documentElement.scrollHeight)
  const whole = await long()
  for (const { request, rows: want } of SAY.change.steps) {
    await phase("folded")
    check(`"${request}" folds the bill shut`, await page.locator(".folding-bill").evaluate((one) => Number(getComputedStyle(one).getPropertyValue("--shut")) > 0.9))
    await phase("open")
    check("and it opens with the change, the pizza still ticked", await rows() === want.map(([name, value]) => name + value + (name === "Pizza" ? "*" : "")).join(), await rows())
    check("nothing on the page moves for it", await long() === whole, `${whole}, then ${await long()}`)
  }
  check("the last change leads back to the first bill", await rows() === first && first === "Pizza*,Pasta,Water", first)
  const can = page.getByRole("list", { name: SAY.can.title })
  check("it says what apps can do outside themselves", await can.getByRole("listitem").count() === SAY.can.list.length)
  check("and not which services do it", !new RegExp(PARTNERS.map(({ name }) => name).join("|") + "|context", "i").test(await page.locator("section").filter({ has: can }).innerText()))
  await can.evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }))
  await page.waitForTimeout(900)
  check("each with a picture that is there", await can.locator(".pass-small canvas").count() === SAY.can.list.length && (await Promise.all(SAY.can.list.map(async ({ art }) => (await (await fetch(site + artFile(art))).arrayBuffer()).byteLength === ART_BYTES))).every(Boolean))
  await page.screenshot({ path: `${out}/can.png` })
  check("the source link goes to the code", await page.getByRole("link", { name: SAY.source, exact: true }).getAttribute("href") === SOURCE.link)
  await context.close()
}

/** What someone taps on one screen comes to the other through Convex, and only through Convex. */
const syncing = async () => {
  const { page, context } = await phone("syncing", { passkeys: false })
  await page.goto(site)
  await page.locator(".two-bills").evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }))
  const row = (side: "mine" | "theirs", name: string) => page.getByRole("group", { name: SAY.share.screens[side] }).getByRole("button", { name })
  const ticks = (side: "mine" | "theirs") => page.locator(`[data-side=${side}] button`).evaluateAll((all) => all.map((one) => one.getAttribute("aria-pressed") === "true" ? "x" : "-").join(""))
  const becomes = async (what: string, side: "mine" | "theirs", want: string) => {
    for (let at = 0; at < 60 && await ticks(side) !== want; at++) await page.waitForTimeout(100)
    check(what, await ticks(side) === want, await ticks(side))
  }
  await becomes("the first tick comes by itself, on both screens", "theirs", "x--")
  const height = () => page.locator(".two-bills").evaluate((one) => one.getBoundingClientRect().height)
  const before = await height()
  await row("mine", "Pasta").tap()
  check("a tap shows at once where it was made", await ticks("mine") === "xx-")
  await becomes("and then on the other screen", "theirs", "xx-")
  await page.getByText(/^Updated in \d+ ms$/).waitFor({ timeout: 3000 }).then(() => check("with the time it took", true), () => check("with the time it took", false))
  await row("theirs", "Pizza").tap()
  await becomes("the other way round too", "mine", "-x-")
  await page.getByText(SAY.share.note("pizza", false, true, "theirs")).waitFor({ timeout: 3000 }).then(() => check("and it says who", true), () => check("and it says who", false))
  for (let at = 0; at < 14; at++) await row(at % 2 === 0 ? "mine" : "theirs", ["Pizza", "Pasta", "Water"][at % 3]!).tap()
  await page.waitForTimeout(1200)
  check("after many quick taps both screens agree", await ticks("mine") === await ticks("theirs"), `${await ticks("mine")} ${await ticks("theirs")}`)
  check("the cards keep their height", Math.abs(await height() - before) < 1, `${before}, then ${await height()}`)
  const agreed = await ticks("theirs")
  await context.setOffline(true)
  await row("mine", "Water").tap()
  await page.getByText(SAY.share.offline).waitFor({ timeout: 7000 }).then(() => check("without a connection it says so", true), () => check("without a connection it says so", false))
  check("and the other screen stays as it was", await ticks("theirs") === agreed)
  await context.setOffline(false)
  await becomes("back online it arrives after all", "theirs", await ticks("mine"))
  // An hour later the bill is deleted while the page is still open. Not tried on the real site, where it would be everyone's.
  if (site.startsWith("http://localhost")) {
    await run("testing:dropDemos", {})
    await becomes("when the bill is deleted both screens start again", "mine", "---")
    await page.waitForTimeout(300)
    check("without calling that a lost connection", await ticks("theirs") === "---" && await page.getByText(SAY.share.offline).count() === 0)
    await row("theirs", "Water").tap()
    await becomes("and the next tap arrives", "mine", "--x")
    check("on both alike", await ticks("theirs") === "--x")
  }
  await context.close()

  // Only the top of it is on the screen, and someone taps already.
  const early = await phone("early", { passkeys: false })
  await early.page.goto(site)
  await early.page.locator("[data-side=mine] button").first().evaluate((one) => scrollBy({ top: one.getBoundingClientRect().bottom - innerHeight + 4, behavior: "instant" }))
  await early.page.locator("[data-side=mine] button").first().dispatchEvent("click")
  await early.page.locator('[data-side=theirs] button[aria-pressed="true"]').first().waitFor({ timeout: 5000 }).then(() => check("a tap before all of it is in view arrives too", true), () => check("a tap before all of it is in view arrives too", false))
  await early.context.close()

  // The longest lines there are, on the narrowest screens.
  for (const width of [280, 320, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    await page.goto(site)
    const both = page.locator(".two-bills")
    const high = () => both.evaluate((one) => one.getBoundingClientRect().height)
    const before = await high()
    await both.evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }))
    await page.locator('[data-side=theirs] button[aria-pressed="true"]').waitFor({ timeout: 6000 })
    const ticked = await high()
    await page.locator("[data-side=mine] button").first().tap()
    await page.waitForTimeout(400)
    check(`at ${width} the two cards keep their height`, before === ticked && await high() === before, `${before} ${ticked} ${await high()}`)
    await context.close()
  }
}

/** The picture keeps its shape and stays off the header, however low the window is. */
const windows = async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, colorScheme: "dark" })
  const page = await context.newPage()
  await page.goto(site)
  await page.locator(".hero-dots canvas").waitFor()
  await page.waitForTimeout(1500)
  for (const [width, height] of [[1366, 768], [1280, 720], [1366, 900], [390, 740], [390, 660], [390, 844], [720, 720], [920, 700], [600, 800], [280, 820]] as const) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(250)
    const { ratio, clear } = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(".hero-dots canvas")!
      const box = canvas.getBoundingClientRect()
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height)
      const bar = document.querySelector(".landing-logo")!.getBoundingClientRect()
      const nav = document.querySelector(".landing-nav")!.getBoundingClientRect()
      const cell = box.height / canvas.height
      let clear = true
      for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
        // The first pixel is bare paper.
        if (Math.abs(data[(y * canvas.width + x) * 4]! - data[0]!) < 40) continue
        const px = box.left + x * cell
        const py = box.top + y * cell
        if (py < bar.bottom - 8 && (px < bar.right || px > nav.left)) clear = false
      }
      return { ratio: (box.width / canvas.width) / cell, clear }
    })
    check(`at ${width} by ${height} the picture isn't squashed or behind the header`, Math.abs(ratio - 1) < 0.03 && clear, `${ratio.toFixed(3)}, ${clear}`)
  }
  // The keyboard of a phone opens while the idea's dots are on their way: never an empty picture.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(300)
  await page.evaluate(() => {
    const note = globalThis as unknown as { empty: number }
    note.empty = 0
    const look = () => {
      const canvas = document.querySelector<HTMLCanvasElement>(".hero-dots canvas")
      const data = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data
      if (data === undefined || !data.some((one, at) => at % 4 === 0 && Math.abs(one - data[0]!) > 40)) note.empty++
      requestAnimationFrame(look)
    }
    look()
  })
  await page.getByRole("button", { name: "Split a bill" }).click()
  await page.waitForTimeout(120)
  await page.setViewportSize({ width: 390, height: 520 })
  await page.waitForTimeout(500)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(500)
  check("the picture is never empty while a keyboard opens and closes", await page.evaluate("globalThis.empty") === 0, String(await page.evaluate("globalThis.empty")))
  await page.screenshot({ path: `${out}/after-keyboard.png` })
  await page.setViewportSize({ width: 920, height: 700 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/tablet.png` })
  await page.evaluate("document.activeElement.blur(), scrollTo({ top: 99999, behavior: 'instant' })")
  await page.locator(".landing-skip").focus()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(900)
  check("and shows it", await page.evaluate("(() => { const { top, bottom } = document.querySelector('[data-frame]').getBoundingClientRect(); return top >= 0 && bottom <= innerHeight })()") as boolean)
  check("the skip link goes to the prompt", await page.evaluate("document.activeElement?.id") === "request", String(await page.evaluate("document.activeElement?.outerHTML.slice(0, 80)")))
  await context.close()
}

/** Links from before the move: Stripe's way back and what an email remembers. */
const older = async () => {
  const { page } = await phone("older", { passkeys: false })
  await page.goto(`${site}/?paid=cs_test_none`)
  await page.waitForTimeout(1500)
  check("coming back from an older payment ends on the dashboard", new URL(page.url()).pathname === "/dashboard" && new URL(page.url()).search === "", page.url())
  await page.goto(`${site}/dashboard`)
  await page.getByLabel(COPY.site.ask, { exact: true }).waitFor()
  await page.reload()
  await page.getByLabel(COPY.site.ask, { exact: true }).waitFor({ timeout: 5000 }).then(() => check("the dashboard's address can be opened directly", true), () => check("the dashboard's address can be opened directly", false))
}

const calmly = async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", colorScheme: "light", isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await page.goto(site)
  await page.locator(".landing h1").waitFor()
  await page.waitForTimeout(500)
  check("with less motion every picture shows how it ends", await page.locator('.one-bill[data-state="open"]').count() === 1 && await page.locator(".one-bill .bill-item").count() === SAY.change.steps[0]!.rows.length)
  await picture(page, `${out}/calm.png`)
  for (const width of [280, 320, 360, 600, 768, 960]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForTimeout(200)
    // What is cut off at the edge doesn't make the page wider, so each part is measured too.
    const out = await page.evaluate(() => [...document.querySelectorAll(".kept-row > span, .price, .bill, .landing-can > li, .landing-can p, .landing-words, .landing-price, .landing-form, .landing-nav > a")].filter((one) => one.getBoundingClientRect().right > innerWidth - (one.matches(".landing-source") ? 0 : 8)).map((one) => one.className))
    check(`nothing is wider than ${width}`, !await page.evaluate("document.documentElement.scrollWidth > innerWidth") && out.length === 0, out.join())
  }
  await context.close()
}

await Promise.all([making(), reading(), older(), calmly(), windows(), syncing()].map((work) => work.catch((error: Error) => { problems.push(error.message.slice(0, 300)) })))
await finish()
