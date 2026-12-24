// Pays for the plan on Stripe's own page with a test card, keeps apps, goes past the included ones and lets one go:
// SITE, the deployment's key and a test-mode STRIPE_SECRET_KEY set. bun e2e/plan.ts
import { mkdir } from "node:fs/promises"
import Stripe from "stripe"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, problems, run, sees, site } from "./lib.ts"

const key = process.env.STRIPE_SECRET_KEY!
if (!key.startsWith("sk_test_")) throw new Error("This test pays. Give it a test-mode key.")
const stripe = new Stripe(key)
const out = "test-output/plan"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const { context, page } = await phone("Marta")
const shot = (name: string) => page.screenshot({ path: `${out}/${name}.png` })
const quantities = async (user: { subscription?: string }) =>
  (await stripe.subscriptions.retrieve(user.subscription!)).items.data.map((item) => `${item.price.lookup_key} x${item.quantity}`).sort().join(", ")
const until = async (what: string, test: () => Promise<boolean>, seconds = 12) => {
  for (let at = 0; at < seconds * 2; at++) {
    if (await test().catch(() => false)) return check(what, true)
    await Bun.sleep(500)
  }
  check(what, false)
}
let subscription: string | undefined
try {
  await page.goto(`${site}/dashboard`)
  const device = await page.evaluate(() => localStorage.getItem("pecu.key"))
  const { slug } = await run("testing:plant", { title: "Family calendar", art: "spiral calendar", ...compiled, key: device })
  await page.goto(`${site}/a/${slug}`)
  await joinWithPasskey(page, "Marta")
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  await page.getByText("7 days left").waitFor()
  // Her three free places are taken.
  await run("testing:fill", { slug, count: 3 })
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await page.getByRole("button", { name: COPY.site.keep, exact: true }).tap()
  await sees("it says the free ones are taken", page, COPY.plan.full)
  // The same in a second tab, at the same moment: only one of the two pages may stay open to pay.
  const other = await context.newPage()
  await other.goto(`${site}/a/${slug}`)
  await appOf(other).locator("main").waitFor({ timeout: 12_000 })
  await other.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await other.getByRole("button", { name: COPY.site.keep, exact: true }).tap()
  await page.bringToFront()
  const pay = (one: typeof page) => one.getByRole("button", { name: COPY.plan.pay }).dispatchEvent("click").then(() => one.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 }))
  // Paying by the app is chosen already, because one app is what she came to keep. She takes the largest.
  for (const one of [page, other]) {
    check("one app comes with paying by the app", await one.getByRole("radio", { name: COPY.plan.names.each }).isChecked())
    await one.getByRole("radio", { name: COPY.plan.names.seven }).dispatchEvent("click")
  }
  await Promise.all([pay(page), pay(other)])
  const { customer } = await run("testing:owner", { slug })
  const sessions = await stripe.checkout.sessions.list({ customer, status: "open" })
  check(`two tabs leave one page that can be paid (${sessions.data.length})`, sessions.data.length === 1)
  // Whichever tab has the live one pays. The other is closed.
  const live = [page, other].find((one) => one.url().includes(sessions.data[0]!.id))!
  if (live !== page) await page.goto(sessions.data[0]!.url!)
  await other.close()
  await page.bringToFront()
  log("on Stripe's page")
  // Stripe keeps its fields in a frame of its own.
  const frame = await (async () => {
    for (let at = 0; at < 40; at++) {
      for (const one of page.frames()) {
        if (await one.locator("input[name=number]").count().catch(() => 0) > 0) return one
        // Some days the ways to pay come closed, and the card's fields with them.
        const card = one.locator('[role=button][data-value=card][aria-expanded=false]')
        if (await card.count().catch(() => 0) > 0) await card.click({ timeout: 1500 }).catch(() => undefined)
      }
      await Bun.sleep(300)
    }
    throw new Error("Stripe's card field never came")
  })()
  await frame.locator("input[name=email]").fill("marta@example.com")
  await frame.locator("input[name=number]").pressSequentially("4242424242424242", { delay: 20 })
  await frame.locator("input[name=expiry]").pressSequentially("1234", { delay: 20 })
  await frame.locator("input[name=cvc]").fill("123")
  await frame.locator("input[name=name]").fill("Marta Rossi")
  await frame.locator("select[name=country]").selectOption("IT")
  await page.waitForTimeout(500)
  await frame.locator("input[name=addressLine1]").fill("Via Roma 1")
  await frame.locator("input[name=postalCode]").fill("20121").catch(() => undefined)
  await frame.locator("input[name=locality]").fill("Milano").catch(() => undefined)
  await frame.locator("select[name=administrativeArea]").selectOption("MI", { timeout: 1500 }).catch(() => undefined)
  const optIn = frame.locator("input[name=linkOptIn]")
  if (await optIn.isChecked().catch(() => false)) await optIn.uncheck({ force: true }).catch(() => undefined)
  await page.waitForTimeout(1200)
  await shot("1-stripe")
  for (const one of page.frames()) {
    const pay = one.getByTestId("payment-form-submit-button")
    if (await pay.isVisible().catch(() => false)) {
      await pay.click()
      break
    }
  }
  await page.waitForURL(new RegExp(`/a/${slug}`), { timeout: 40_000 })
  log("back from Stripe")
  await appOf(page).locator("main").waitFor({ timeout: 15_000 })
  await until("after paying the app has no end date", async () => await page.getByText("days left").count() === 0)
  check("the payment's number is gone from the address", !page.url().includes("paid"))
  await shot("2-kept")
  const user = await run("testing:owner", { slug })
  subscription = user.subscription
  check("the plan is on", user.paying === true)
  check(`Stripe has only the plan (${await quantities(user)})`, await quantities(user) === "pecu_seven_monthly x1")

  // Six more fill the plan of ten. The next one, called Eighth here, has to ask.
  await run("testing:fill", { slug, count: 6 })
  const { slug: eighth } = await run("testing:plant", { title: "Eighth", art: "puzzle piece", ...compiled, key: device })
  await page.goto(`${site}/a/${eighth}`)
  await page.getByRole("button", { name: COPY.site.join, exact: true }).tap()
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  await page.getByText("7 days left").waitFor()
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await page.getByRole("button", { name: COPY.site.keep, exact: true }).tap()
  await sees("the eighth shows what it adds to the price", page, COPY.plan.oneMore("$23.98"))
  await page.waitForTimeout(400)
  await shot("3-eighth")
  check("nothing is charged before the yes", await quantities(user) === "pecu_seven_monthly x1")
  await page.getByRole("button", { name: COPY.plan.keepExtra }).tap()
  await until("the yes adds one extra app on Stripe", async () => await quantities(user) === "pecu_extra_app_monthly x1, pecu_seven_monthly x1")
  await until("the eighth has no end date", async () => await page.getByText("days left").count() === 0)

  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await page.getByRole("button", { name: COPY.site.letGo }).tap()
  await until("letting it go takes the extra off again", async () => await quantities(user) === "pecu_seven_monthly x1")
  await until("and it has a week left", async () => await page.getByText("7 days left").count() > 0)

  // Three more than the plan has, and four jobs that all want to tell Stripe at the same moment.
  await run("testing:fill", { slug, count: 3 })
  await Promise.all([1, 2, 3, 4].map(() => run("billing:settle", { user: user._id })))
  await until("four changes at once still make one line of three extras", async () => await quantities(user) === "pecu_extra_app_monthly x3, pecu_seven_monthly x1")

  // The same thirteen apps on each of the others, and back. The change is made the way the sheet does it.
  await page.goto(`${site}/dashboard`)
  const switchTo = async (plan: "each" | "three" | "seven") => {
    await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
    await page.getByRole("radio", { name: COPY.plan.names[plan] }).dispatchEvent("click")
    await shot(`4-switch-${plan}`)
    await page.getByRole("button", { name: COPY.plan.switchTo(COPY.plan.names[plan]) }).tap()
  }
  await switchTo("three")
  await until("thirteen apps on the smaller plan", async () => await quantities(user) === "pecu_extra_app_monthly x7, pecu_three_monthly x1")
  await sees("the sheet says what that costs", page, COPY.plan.total("$37.92"))
  await page.reload()
  await switchTo("each")
  await until("and paying by the app", async () => await quantities(user) === "pecu_extra_app_monthly x10")
  await sees("with its own total", page, COPY.plan.total("$39.90"))
  check("the plan is known here too", (await run("testing:owner", { slug })).plan === "each")

  // Only free ones are left: nothing to pay for.
  await run("testing:dropKept", { slug })
  await run("billing:settle", { user: user._id })
  await until("without more than the free ones, paying by the app ends", async () => (await stripe.subscriptions.retrieve(subscription!)).status === "canceled")
  await until("and Pecu knows", async () => (await run("testing:owner", { slug })).paying === false)

  // Paying for one app keeps that one next to the three free ones, and no other.
  await run("testing:fill", { slug, count: 3 })
  const card = (await stripe.paymentMethods.list({ customer })).data[0]!.id
  await stripe.customers.update(customer, { invoice_settings: { default_payment_method: card } })
  const again = await stripe.subscriptions.create({
    customer, items: [{ price: (await stripe.prices.list({ lookup_keys: ["pecu_extra_app_monthly"] })).data[0]!.id, quantity: 1 }],
    metadata: { app: "pecu", user: user._id, slug: eighth }
  })
  subscription = again.id
  await until("one app paid for is one app kept", async () => (await run("testing:owner", { slug: eighth })).appExpiresAt > 4e15 && (await run("testing:owner", { slug })).appExpiresAt < 4e15, 20)
  check("and Stripe still has one", await quantities({ subscription }) === "pecu_extra_app_monthly x1")

  // Cancelled for the end of the month: the last day is there, and no other plan to switch to.
  await stripe.subscriptions.update(subscription!, { cancel_at_period_end: true })
  await until("an ending plan is known", async () => typeof (await run("testing:owner", { slug: eighth })).endsAt === "number", 20)
  await page.goto(`${site}/dashboard`)
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByText(/Your plan ends on/).waitFor({ timeout: 10_000 })
  check("an ending plan offers no switch", await page.getByRole("radio").count() === 0)
  await shot("5-ending")
  // An unpaid bill, as Stripe would tell it.
  await run("billing:setPlan", { user: user._id, customer, subscription, paying: true, plan: "each", endsAt: null, late: true, covers: 4, fresh: false, slug: eighth })
  await sees("a failed payment is shown", page, COPY.plan.late)
  await shot("6-late")

  await page.goto(`${site}/a/${slug}`)
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await page.getByRole("button", { name: COPY.site.keep, exact: true }).tap()
  await sees("nobody keeps one more while a bill is unpaid", page, COPY.plan.lateBlocked)
  check("the way to pay it is right there", await page.getByRole("button", { name: COPY.plan.manage }).isVisible() && await page.getByRole("button", { name: COPY.plan.keepExtra }).count() === 0)
  check("and nothing was added", await run("billing:keptCount", { user: user._id }) === 4)
  await shot("7-late-keep")

  // A plan that stopped for an unpaid bill, and the bill is paid at last. The app it started with is long gone.
  const told = { user: user._id, customer, subscription, plan: "each", endsAt: null, late: false, covers: 4, fresh: false, slug: "aaaaaaaaaa" }
  await run("billing:setPlan", { ...told, paying: false })
  check("a plan that comes back is not a new one", await run("billing:setPlan", { ...told, paying: true }) === "set")
  await Bun.sleep(3000)
  check("so it stays, with its app", (await stripe.subscriptions.retrieve(subscription!)).status === "active" && await run("billing:keptCount", { user: user._id }) === 4)

  await stripe.subscriptions.cancel(subscription!)
  await until("when the plan ends the three oldest stay", async () => (await run("testing:owner", { slug: eighth })).paying === false && await run("billing:keptCount", { user: user._id }) === 3, 15)
  check("the one it was about is one of them", (await run("testing:owner", { slug: eighth })).appExpiresAt > 4e15)

  // The app was deleted while Stripe's page was open: the money goes back and no plan stays.
  const lost = await stripe.subscriptions.create({
    customer, items: [{ price: again.items.data[0]!.price.id, quantity: 1 }], metadata: { app: "pecu", user: user._id, slug: "aaaaaaaaaa" }
  })
  subscription = lost.id
  await until("paying for an app that is gone ends the plan", async () => (await stripe.subscriptions.retrieve(lost.id)).status === "canceled", 20)
  await until("and gives the money back", async () => {
    const back = await stripe.refunds.list({ limit: 5 })
    const charges = await stripe.charges.list({ customer, limit: 1 })
    return charges.data[0]!.refunded && back.data.some((one) => one.charge === charges.data[0]!.id)
  })
  const refunds = async () => (await stripe.charges.list({ customer, limit: 20 })).data.filter((one) => one.refunded).length
  check("and no other payment went back", await refunds() === 1)
  // Another app went while Stripe's page was open, so the one they pay for is free after all.
  await run("testing:dropKept", { slug })
  const needless = await stripe.subscriptions.create({ customer, items: [{ price: again.items.data[0]!.price.id, quantity: 1 }], metadata: { app: "pecu", user: user._id, slug: eighth } })
  subscription = needless.id
  await until("paying for an app that is free ends the plan", async () => (await stripe.subscriptions.retrieve(needless.id)).status === "canceled", 20)
  await until("and gives that back too", async () => await refunds() === 2)
  check("the app stays, for free, and no other comes with it", (await run("testing:owner", { slug: eighth })).appExpiresAt > 4e15 && await run("billing:keptCount", { user: user._id }) === 1)

  // The same, paid from credit: that becomes credit again, and no card payment goes back.
  await stripe.customers.update(customer, { balance: -5000 })
  const credit = await stripe.subscriptions.create({ customer, items: [{ price: again.items.data[0]!.price.id, quantity: 1 }], metadata: { app: "pecu", user: user._id, slug: "aaaaaaaaaa" } })
  subscription = credit.id
  await until("paid from credit it ends too", async () => (await stripe.subscriptions.retrieve(credit.id)).status === "canceled", 20)
  await until("and the credit comes back", async () => (await stripe.invoices.list({ customer, subscription: credit.id })).data.some((one) => one.total <= -390))
  check("without a refund to the card", await refunds() === 2)
  check("and Pecu has no plan for them", (await run("testing:owner", { slug: eighth })).paying === false)
} catch (error) {
  problems.push(String(error).slice(0, 500))
  await shot("failed").catch(() => undefined)
}
if (subscription !== undefined) await stripe.subscriptions.cancel(subscription).catch(() => undefined)
await finish()
