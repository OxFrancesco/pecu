// Uses a gift code on Stripe's own page, in test mode, without a card: a year of the largest plan for nothing.
// SITE, the deployment's key, a test-mode STRIPE_SECRET_KEY and CODE set. bun e2e/gift.ts
import { mkdir } from "node:fs/promises"
import Stripe from "stripe"
import { COPY } from "../shared/copy.ts"
import { check, finish, phone, problems, run, site } from "./lib.ts"

const key = process.env.STRIPE_SECRET_KEY!
if (!key.startsWith("sk_test_")) throw new Error("Give it a test-mode key.")
const stripe = new Stripe(key)
const out = "test-output/gift"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const { page } = await phone("Gift")
const shot = (name: string) => page.screenshot({ path: `${out}/${name}.png` })
let subscription: string | undefined
try {
  await page.goto(`${site}/dashboard`)
  const device = await page.evaluate(() => localStorage.getItem("pecu.key"))
  const { slug } = await run("testing:plant", { title: "Gift", art: "wrapped gift", ...compiled, key: device })
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("button", { name: COPY.plan.signOut }).waitFor({ timeout: 10_000 })
  await page.getByRole("radio", { name: COPY.plan.names.seven }).dispatchEvent("click")
  await page.waitForTimeout(400)
  await shot("0-choose")
  await page.getByRole("button", { name: COPY.plan.pay }).tap()
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  await page.waitForTimeout(3500)
  await shot("1-stripe")
  const add = page.getByRole("button", { name: /add (promotion )?code/i }).first()
  if (await add.isVisible().catch(() => false)) await add.click()
  const field = page.locator("input[name=promotionCode]").locator("visible=true").first()
  await field.fill(process.env.CODE!)
  await field.press("Enter")
  await page.waitForTimeout(3500)
  await shot("2-code")
  const total = await page.locator("body").innerText()
  check("the code makes it free today", /\$0\.00/.test(total), total.slice(0, 300).replaceAll("\n", " "))
  check("and asks for no card", (await Promise.all(page.frames().map((one) => one.locator("input[name=number]").count().catch(() => 0)))).every((count) => count === 0))
  await page.getByText("Close", { exact: true }).first().click().catch(() => undefined)
  await page.waitForTimeout(600)
  // Stripe keeps its fields in a frame of its own.
  const frame = await (async () => {
    for (let at = 0; at < 30; at++) {
      for (const one of page.frames()) if (await one.locator("input[name=email]").count().catch(() => 0) > 0) return one
      await Bun.sleep(300)
    }
    throw new Error("Stripe's fields never came")
  })()
  await frame.locator("input[name=email]").fill("gift@example.com")
  await frame.locator("input[name=name]").first().fill("Gift Rossi")
  await frame.locator("select[name=country]").selectOption("IT")
  await page.waitForTimeout(500)
  await frame.locator("input[name=addressLine1]").fill("Via Roma 1")
  await frame.locator("input[name=postalCode]").fill("20121").catch(() => undefined)
  await frame.locator("input[name=locality]").fill("Milano").catch(() => undefined)
  await frame.locator("select[name=administrativeArea]").selectOption("MI", { timeout: 1500 }).catch(() => undefined)
  await page.waitForTimeout(1500)
  await shot("3-filled")
  for (const one of page.frames()) {
    const pay = one.getByTestId("payment-form-submit-button")
    if (await pay.isVisible().catch(() => false)) {
      await pay.click()
      break
    }
  }
  await page.waitForURL(new RegExp(`${new URL(site).host}/dashboard`), { timeout: 40_000 })
  let user = await run("testing:owner", { slug })
  for (let at = 0; at < 20 && user.paying !== true; at++) {
    await Bun.sleep(500)
    user = await run("testing:owner", { slug })
  }
  subscription = user.subscription
  check("the plan is on", user.paying === true && user.plan === "seven")
  const now = await stripe.subscriptions.retrieve(subscription!, { expand: ["discounts", "latest_invoice"] })
  const discount = now.discounts[0] as Stripe.Discount
  const months = (discount.end! - discount.start) / 86_400 / 30.4
  check("for twelve months", months > 11.8 && months < 12.2, months.toFixed(1))
  check("and nothing was charged", (now.latest_invoice as Stripe.Invoice).amount_paid === 0)
  await page.waitForTimeout(1500)
  // The account opens by itself after paying.
  check("the account says so", await page.getByRole("dialog").getByText(COPY.plan.names.seven).first().isVisible())
  check("and that it costs nothing, until a year from now", await page.getByRole("dialog").getByText(COPY.plan.total("$0.00")).isVisible() && await page.getByRole("dialog").getByText(String(new Date().getFullYear() + 1)).isVisible())
  await shot("4-account")
} catch (error) {
  problems.push(String(error).slice(0, 500))
  await shot("failed").catch(() => undefined)
}
if (subscription !== undefined) await stripe.subscriptions.cancel(subscription).catch(() => undefined)
await finish()
