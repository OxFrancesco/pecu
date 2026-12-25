// The account, its plan and its settings, on every plan there is: SITE=... bun e2e/account.ts
// Needs the deployment's own key: it puts a test account on each plan, without Stripe. Pictures are in test-output/account.
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { check, finish, phone, picture, problems, run, sees, site } from "./lib.ts"

const out = "test-output/account"
await mkdir(out, { recursive: true })
const SAY = COPY.plan
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const { page } = await phone("Marta")
/** Nothing on the page sticks out to the side. */
const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth) as Promise<boolean>
const art = () => page.locator(".tier-art > canvas").first().evaluate((one) => (one as HTMLCanvasElement).toDataURL())
try {
  await page.goto(`${site}/plan`)
  await sees("a stranger sees the plans", page, SAY.names.seven)
  check("and can sign in right there", await page.getByRole("button", { name: COPY.signIn.withPasskey }).isVisible())
  check("paying by the app can't be picked without one", await page.getByRole("radio", { name: SAY.names.each }).isDisabled())
  await page.waitForTimeout(900)
  await picture(page, `${out}/0-stranger.png`)
  await page.goto(`${site}/dashboard`)
  const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
  const { slug } = await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key })
  await page.getByRole("button", { name: SAY.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  const sheet = page.getByRole("dialog")
  await sheet.getByRole("link", { name: SAY.title }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(1200)
  check("the sheet has the plan and two ways on, and nothing else", await sheet.locator(".tier").count() === 1 && await sheet.getByRole("link").count() === 2 && await sheet.getByRole("radio").count() === 0)
  await picture(page, `${out}/free-account.png`)
  await sheet.getByRole("link", { name: SAY.title }).tap()
  await page.waitForURL(`${site}/plan`)
  await page.locator(".tier[data-tier=free]").waitFor()
  await page.waitForTimeout(1000)
  check("on the free plan checkout is one tap away", await page.getByRole("radio", { name: SAY.names.three }).isChecked() && await page.getByRole("button", { name: SAY.pay }).isEnabled())
  await picture(page, `${out}/free-plan.png`)
  // A folding phone, closed, with the bars its browser has until someone scrolls.
  await page.setViewportSize({ width: 475, height: 590 })
  await page.waitForTimeout(300)
  check("the way to checkout is on the first screen, with the browser's bars", await page.getByRole("button", { name: SAY.pay }).evaluate((one) => one.getBoundingClientRect().bottom) <= 590, `ends at ${Math.round(await page.getByRole("button", { name: SAY.pay }).evaluate((one) => one.getBoundingClientRect().bottom))}`)
  await picture(page, `${out}/fold-plan.png`)
  await page.setViewportSize({ width: 390, height: 780 })
  const user = await run("testing:owner", { slug })
  const put = (plan: string, more: object = {}) => run("billing:setPlan", { user: user._id, customer: "cus_test", subscription: "sub_test", paying: true, plan, endsAt: null, late: false, covers: 10, fresh: false, slug: null, ...more })
  for (const plan of ["each", "three", "seven"] as const) {
    if (plan === "three") await run("testing:fill", { slug, count: 3 })
    await put(plan)
    await page.locator(`.tier[data-tier=${plan}]`).waitFor({ timeout: 6000 })
    await page.waitForTimeout(1000)
    check(`${plan}: the card has its name`, (await page.locator(".tier-name").innerText()) === SAY.names[plan])
    check(`${plan}: only the others can be picked`, await page.locator(`input[value=${plan}]`).count() === 0 && await page.getByRole("button", { name: SAY.manage }).isVisible())
    const first = await art()
    await page.waitForTimeout(400)
    check(`${plan}: its paper ${plan === "each" ? "lies still" : "moves"}`, (await art() === first) === (plan === "each"))
    check(`${plan}: it fits`, await fits())
    await picture(page, `${out}/${plan}-plan.png`)
  }
  await page.getByRole("radio", { name: SAY.names.three }).dispatchEvent("click")
  await page.getByRole("button", { name: SAY.switchTo(SAY.names.three) }).waitFor({ timeout: 3000 }).then(() => check("picking another offers the switch", true), () => check("picking another offers the switch", false))
  await picture(page, `${out}/seven-switch.png`)
  // The plan ends while paying by the app is chosen: checkout must not be for something else than what is ticked.
  await page.getByRole("radio", { name: SAY.names.each }).dispatchEvent("click")
  await put("seven", { paying: false })
  await page.locator(".tier[data-tier=free]").waitFor({ timeout: 6000 })
  await page.waitForTimeout(300)
  check("when the plan ends, what is ticked is what checkout is for", await page.getByRole("radio", { name: SAY.names.three }).isChecked() && await page.getByRole("radio", { checked: true }).count() === 1)
  await put("seven", { late: true })
  await sees("an unpaid bill is on the plan", page, SAY.late)
  await page.waitForTimeout(300)
  check("and then there is nothing to switch to", await page.getByRole("radio").count() === 0)
  await picture(page, `${out}/late-plan.png`)
  await page.getByRole("link", { name: SAY.back }).tap()
  await page.getByRole("button", { name: SAY.openAccount }).tap()
  await sees("and in the account", page, SAY.lateShort)
  await page.waitForTimeout(1000)
  await picture(page, `${out}/late-account.png`)
  await put("seven", { giftUntil: Date.now() + 300 * 86_400_000 })
  await page.waitForTimeout(900)
  await picture(page, `${out}/seven-account.png`)
  await page.emulateMedia({ colorScheme: "dark" })
  await page.reload()
  await page.getByRole("button", { name: SAY.openAccount }).tap()
  await page.waitForTimeout(1300)
  await picture(page, `${out}/dark-account.png`)
  await sheet.getByRole("link", { name: SAY.title }).tap()
  await sees("a gift costs nothing", page, SAY.total("$0.00"))
  await page.waitForTimeout(1000)
  await picture(page, `${out}/dark-plan.png`)
  await page.goto(`${site}/settings`)
  await page.locator(".faces > button").first().waitFor()
  await page.waitForTimeout(400)
  await picture(page, `${out}/dark-settings.png`)
  for (const [width, height] of [[320, 640], [1280, 860]] as const) {
    await page.setViewportSize({ width, height })
    for (const at of ["plan", "settings"]) {
      await page.goto(`${site}/${at}`)
      await page.waitForTimeout(1300)
      check(`${at} fits ${width} pixels`, await fits())
      await picture(page, `${out}/${width}-${at}.png`)
    }
  }
  await page.getByRole("button", { name: SAY.signOut }).click()
  await page.waitForURL(`${site}/dashboard`, { timeout: 8000 }).then(() => check("signing out goes back to the dashboard", true), () => check("signing out goes back to the dashboard", false))

  // Back in on the plan's own page, to an account that pays, with an app made in between.
  await put("seven")
  await page.locator(".face-button").waitFor()
  await page.goto(`${site}/plan`)
  const now = await page.evaluate(() => localStorage.getItem("pecu.key"))
  const { slug: between } = await run("testing:plant", { title: "Between", art: "pizza", ...compiled, key: now })
  await page.getByRole("button", { name: COPY.signIn.havePasskey }).click()
  await page.locator(".tier[data-tier=seven]").waitFor({ timeout: 10_000 })
  await page.waitForTimeout(1200)
  check("signing in there shows the plan and takes the app along", await page.getByRole("button", { name: COPY.signIn.withPasskey }).count() === 0 && (await run("testing:owner", { slug: between }))?._id === user._id)
} catch (error) {
  problems.push(String(error).slice(0, 500))
}
await finish(() => picture(page, `${out}/stuck.png`))
