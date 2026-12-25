// Another tab of Pecu that is stuck in the middle of renewing the sign-in must not hold up this one: SITE=... bun e2e/stuck-tab.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { check, finish, log, phone, picture, problems, site } from "./lib.ts"

/** Makes the session this browser keeps too old, as after an hour away. */
const AGE = () => {
  const key = Object.keys(localStorage).find((one) => /jwt/i.test(one))!
  const [head, body, sign] = localStorage.getItem(key)!.split(".")
  const old = { ...JSON.parse(atob(body!.replaceAll("-", "+").replaceAll("_", "/"))), iat: 1_700_000_000, exp: 1_700_003_600 }
  localStorage.setItem(key, [head, btoa(JSON.stringify(old)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""), sign].join("."))
}
const out = "test-output/stuck-tab"
await mkdir(out, { recursive: true })
const { context, page } = await phone("Marta")
try {
  await page.goto(`${site}/dashboard`)
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("dialog").getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(1000)
  // Four other tabs, as a phone puts them to sleep: one has the lock that renewing takes, three are in line for it, and none lets go.
  const others = await Promise.all(Array.from({ length: 4 }, () => context.newPage()))
  for (const one of others) {
    await one.goto(`${site}/icon.svg`)
    await one.evaluate(() => { void navigator.locks.request(Object.keys(localStorage).find((name) => /refresh/i.test(name))!, () => new Promise(() => undefined)).catch(() => undefined) })
  }
  const stuck = others[0]!
  log("one tab has the lock, three are in line")
  // The sign-in this tab comes with is too old, as after an hour away.
  await stuck.evaluate(AGE)
  await page.bringToFront()
  await page.reload()
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  const sheet = page.getByRole("dialog")
  await page.waitForTimeout(700)
  await picture(page, `${out}/at-once.png`)
  check("the account is there at once, from last time", await sheet.locator(".tier").isVisible() && await sheet.getByRole("link").count() === 2)
  await page.evaluate(() => localStorage.removeItem("pecu.account"))
  await page.reload()
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.waitForTimeout(500)
  check("the first time it still leads to the plan and the settings", await sheet.getByRole("link").count() === 2)
  await page.goto(`${site}/plan`)
  await page.waitForTimeout(600)
  const pay = page.getByRole("button", { name: COPY.plan.pay })
  check("the plan's page has everything on it before the server answers", await page.getByRole("radio").count() === 3 && await pay.isVisible() && await pay.isDisabled())
  await picture(page, `${out}/plan-waiting.png`)
  await page.goto(`${site}/settings`)
  await page.waitForTimeout(500)
  check("and so do the settings", await page.locator(".faces > button").count() === 8 && await page.getByRole("button", { name: COPY.plan.signOut }).isVisible())
  check("but nothing can be changed yet", await page.locator(".faces > button:disabled").count() === 8 && await page.getByRole("button", { name: COPY.plan.signOut }).isDisabled())
  await picture(page, `${out}/settings-waiting.png`)
  await page.goto(`${site}/plan`)
  const began = performance.now()
  const ready = () => page.waitForFunction((name) => [...document.querySelectorAll("button")].some((one) => one.textContent === name && !one.hasAttribute("disabled")), COPY.plan.pay, { timeout: 20_000 })
  await ready().then(() => check("the server answers although four tabs are stuck", performance.now() - began < 7000, `${((performance.now() - began) / 1000).toFixed(1)} s`), () => check("the server answers although four tabs are stuck", false))
  await picture(page, `${out}/plan.png`)
  // The same with a browser that says nobody holds the lock, though there is a queue for it: seen on a real phone.
  await page.addInitScript(() => {
    const query = navigator.locks.query.bind(navigator.locks)
    navigator.locks.query = async () => { const all = await query(); return { ...all, held: all.held?.filter(({ name }) => !name?.includes("RefreshToken")) ?? [] } }
  })
  for (const one of others) await one.evaluate(() => { void navigator.locks.request(Object.keys(localStorage).find((name) => /refresh/i.test(name))!, () => new Promise(() => undefined)).catch(() => undefined) })
  await stuck.evaluate(AGE)
  await page.reload()
  await ready().then(() => check("also when nobody seems to hold it", true), () => check("also when nobody seems to hold it", false))
  await page.reload()
  await ready().then(() => check("and nobody was signed out", true), () => check("and nobody was signed out", false))
  // Renewing on a line that takes six seconds: its own turn is never cut short.
  let renewals = 0
  await context.route(/\/api\/mutation$/, async (route) => {
    if (!(route.request().postData() ?? "").includes("refreshSession")) return route.continue()
    renewals++
    await new Promise((resolve) => setTimeout(resolve, 6000))
    await route.continue()
  })
  await page.evaluate(AGE)
  for (const one of others) await one.close()
  await page.reload()
  await ready().then(() => check("a slow line only takes longer", renewals <= 2, `${renewals} renewals`), () => check("a slow line only takes longer", false, `${renewals} renewals`))
  // Two tabs that are both awake, on that same slow line: they take turns, and nobody takes the work from the other.
  const second = await context.newPage()
  await second.goto(`${site}/icon.svg`)
  await second.evaluate(AGE)
  renewals = 0
  await Promise.all([page.goto(`${site}/plan`), second.goto(`${site}/plan`)])
  const usable = (on: typeof page) => on.waitForFunction((name) => [...document.querySelectorAll("button")].some((one) => one.textContent === name && !one.hasAttribute("disabled")), COPY.plan.pay, { timeout: 25_000, polling: 100 }).then(() => true, () => false)
  check("two tabs on a slow line both get there", (await Promise.all([usable(page), usable(second)])).every(Boolean) && renewals <= 2, `${renewals} renewals`)
  await second.evaluate(AGE)
  await second.reload()
  check("and stay signed in", await usable(second))
  await context.unroute(/\/api\/mutation$/)
  // Signing out in one tab reaches the other.
  await second.goto(`${site}/settings`)
  await page.bringToFront()
  await second.getByRole("button", { name: COPY.plan.signOut }).and(second.locator(":enabled")).waitFor({ timeout: 15_000 })
  check("before, the first tab is signed in", await page.getByRole("button", { name: COPY.signIn.withPasskey }).count() === 0)
  // The server never hears of it: a tab that asks for another session now would undo it.
  await context.route(/\/api\/mutation$/, (route) => (route.request().postData() ?? "").includes("signOut") ? route.abort() : route.continue())
  await second.getByRole("button", { name: COPY.plan.signOut }).click()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).waitFor({ timeout: 10_000 }).then(() => check("signing out reaches the other tab", true), () => check("signing out reaches the other tab", false))
  await page.waitForTimeout(3500)
  check("and nothing brings the session back", await page.evaluate(() => !Object.keys(localStorage).some((name) => name.startsWith("__convexAuth"))))
  await context.unroute(/\/api\/mutation$/)
  await second.close()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await ready()
  // This tab falls asleep while it renews. When its answer comes, another tab has renewed since: the newer session has to stay.
  const other = await context.newPage()
  await other.goto(`${site}/icon.svg`)
  await other.evaluate(AGE)
  const asked = page.waitForRequest((request) => (request.postData() ?? "").includes("refreshSession"), { timeout: 15_000 })
  await page.reload()
  await asked
  await other.evaluate(() => localStorage.setItem(Object.keys(localStorage).find((one) => /refresh/i.test(one))!, "newer"))
  await page.waitForResponse((response) => (response.request().postData() ?? "").includes("refreshSession"), { timeout: 15_000 })
  await other.waitForTimeout(300)
  check("a tab that wakes up late keeps the newer session", await other.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((one) => /refresh/i.test(one))!)) === "newer")
} catch (error) {
  problems.push(String(error).slice(0, 400))
}
await finish()
