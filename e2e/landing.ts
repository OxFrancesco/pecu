// The landing page, and the move of the app maker to /dashboard: SITE=... bun e2e/landing.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { SOURCE } from "../shared/source.ts"
import { browser, check, finish, phone, picture, problems, site } from "./lib.ts"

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
  check("the logos and the source are on the first screen", await page.locator(".landing .partners > a").count() === 5 && await page.evaluate("document.querySelector('.landing .partners').getBoundingClientRect().bottom <= innerHeight") as boolean)
  await page.getByRole("link", { name: SAY.pricing }).click()
  await page.waitForTimeout(1200)
  check("Pricing goes to the price", await page.getByRole("heading", { name: SAY.keep.price }).evaluate((one) => { const { top, bottom } = one.getBoundingClientRect(); return top > 0 && bottom < innerHeight }) && new URL(page.url()).pathname === "/", page.url())
  await page.getByRole("button", { name: SAY.keep.view }).click()
  await page.getByRole("dialog").waitFor({ timeout: 4000 }).then(() => check("View plan opens the plan", true), () => check("View plan opens the plan", false))
  await page.keyboard.press("Escape")
  await page.waitForTimeout(600)
  await page.locator(".one-bill").evaluate((one) => one.scrollIntoView({ block: "center", behavior: "instant" }))
  await page.locator('.one-bill[data-state="after"]').waitFor({ timeout: 7000 }).then(() => check("the bill gets its tip", true), () => check("the bill gets its tip", false))
  check("and keeps the pizza", await page.locator(".one-bill .bill-item[data-picked]").innerText() === "Pizza" && await page.locator(".one-bill .bill-tip").isVisible())
  check("the source link goes to the code", await page.getByRole("link", { name: SAY.source, exact: true }).getAttribute("href") === SOURCE.link)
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
  check("with less motion every picture shows how it ends", await page.locator('.one-bill[data-state="after"]').count() === 1 && await page.locator(".two-bills[data-seen]").count() === 1)
  await picture(page, `${out}/calm.png`)
  for (const width of [280, 320, 360, 600, 768, 960]) {
    await page.setViewportSize({ width, height: 800 })
    await page.waitForTimeout(200)
    check(`nothing is wider than ${width}`, !await page.evaluate("document.documentElement.scrollWidth > innerWidth"))
  }
  await context.close()
}

await Promise.all([making(), reading(), older(), calmly()].map((work) => work.catch((error: Error) => { problems.push(error.message.slice(0, 300)) })))
await finish()
