// The way to WhatsApp and the partners' logos on the home page: SITE=... bun e2e/home-extras.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { PARTNERS } from "../shared/partners.ts"
import { whatsappLink } from "../shared/whatsapp.ts"
import { browser, check, finish, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/home-extras"
await mkdir(out, { recursive: true })
const wish = "Who's bringing what & when? 5 of us"
const moving = "document.querySelectorAll('.partners > a[data-waving]').length"
const shown = "[...document.querySelectorAll('.partners > a > svg')].map((svg) => getComputedStyle(svg).opacity).join()"

const onPhone = async () => {
  const { page } = await phone("phone", { passkeys: false })
  await page.goto(site)
  const chat = page.getByRole("link", { name: COPY.site.whatsapp })
  await chat.waitFor()
  await page.getByLabel(COPY.site.ask, { exact: true }).fill(wish)
  check("a phone's link opens the chat with what was typed", await chat.getAttribute("href") === whatsappLink(wish), await chat.getAttribute("href") ?? "")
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
  check("then all four are there and nothing moves", await page.evaluate(shown) === "1,1,1,1", String(await page.evaluate(shown)))
  const links = await page.locator(".partners > a").evaluateAll((all) => all.map((one) => `${one.getAttribute("aria-label")} ${one.getAttribute("href")}`))
  check("each goes to its own site", links.join() === PARTNERS.map(({ name, link }) => `${name} ${link}`).join())
  // Turned on its side while a wave is on: nothing may stay hidden.
  await page.locator(".partners > a").first().dispatchEvent("pointerdown")
  await page.waitForTimeout(150)
  await page.setViewportSize({ width: 780, height: 390 })
  await page.waitForTimeout(500)
  check("turning the phone mid-wave leaves the logos in place", await page.evaluate(shown) === "1,1,1,1" && await page.evaluate(moving) === 0)
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 700 })
    await page.waitForTimeout(250)
    const gaps = await page.locator(".partners > a").evaluateAll((all) => all.slice(1).map((one, at) => Math.round(one.getBoundingClientRect().left - all[at]!.getBoundingClientRect().right)))
    check(`the logos fit at ${width}`, gaps.every((gap) => gap >= 6) && !await page.evaluate("document.documentElement.scrollWidth > innerWidth"), gaps.join(", "))
  }
}

const onComputer = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: "dark" })
  const page = await context.newPage()
  page.on("pageerror", (error) => problems.push(`computer: ${error.message.slice(0, 300)}`))
  await page.goto(site)
  await page.getByLabel(COPY.site.ask, { exact: true }).fill(wish)
  check("a computer has no bare link", !await page.getByRole("link", { name: COPY.site.whatsapp }).isVisible())
  await page.getByRole("button", { name: COPY.site.whatsapp }).click()
  const code = page.getByRole("img", { name: COPY.site.whatsappScan })
  await code.waitFor()
  await page.waitForTimeout(700)
  await page.screenshot({ path: `${out}/computer-code.png` })
  await code.screenshot({ path: `${out}/code.png` })
  check("the sheet has a link too", await page.getByRole("link", { name: COPY.site.whatsappOpen }).getAttribute("href") === whatsappLink(wish))
  await page.keyboard.press("Escape")
  await code.waitFor({ state: "hidden", timeout: 3000 }).then(() => check("Escape closes it", true), () => check("Escape closes it", false))
}

const calmly = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" })
  const page = await context.newPage()
  await page.goto(site)
  await page.locator(".partners[data-landed]").waitFor()
  await page.waitForTimeout(400)
  check("with less motion the logos are just there", await page.evaluate(shown) === "1,1,1,1" && await page.locator(".partners-dots").count() === 0)
}

await Promise.all([onPhone(), onComputer(), calmly()].map((work) => work.catch((error: Error) => { problems.push(error.message.slice(0, 300)) })))
await finish()
