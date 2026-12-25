// Another tab of Pecu that is stuck in the middle of renewing the sign-in must not hold up this one: SITE=... bun e2e/stuck-tab.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { check, finish, log, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/stuck-tab"
await mkdir(out, { recursive: true })
const { context, page } = await phone("Marta")
try {
  await page.goto(`${site}/dashboard`)
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("dialog").getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(1000)
  // The other tab takes the lock its renewal takes, and never lets go.
  const stuck = await context.newPage()
  await stuck.goto(`${site}/icon.svg`)
  const name = await stuck.evaluate(() => {
    const key = Object.keys(localStorage).find((one) => /refresh/i.test(one))!
    void navigator.locks.request(key, () => new Promise(() => undefined))
    return key
  })
  log(`held ${name.slice(0, 60)}`)
  // The sign-in this tab comes with is too old, as after an hour away.
  await stuck.evaluate(() => {
    const key = Object.keys(localStorage).find((one) => /jwt/i.test(one))!
    const [head, body, sign] = localStorage.getItem(key)!.split(".")
    const old = { ...JSON.parse(atob(body!.replaceAll("-", "+").replaceAll("_", "/"))), iat: 1_700_000_000, exp: 1_700_003_600 }
    localStorage.setItem(key, [head, btoa(JSON.stringify(old)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""), sign].join("."))
  })
  await page.bringToFront()
  const began = performance.now()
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
  await page.getByRole("button", { name: COPY.plan.pay }).waitFor({ timeout: 20_000 }).then(() => check("and the server answers although the other tab is stuck", true, `${Math.round((performance.now() - began) / 1000)} s`), () => check("and the server answers although the other tab is stuck", false))
  await picture(page, `${out}/plan.png`)
  // Renewing on a line that takes six seconds: its own turn is never cut short.
  let renewals = 0
  await context.route(/\/api\/mutation$/, async (route) => {
    if (!(route.request().postData() ?? "").includes("refreshSession")) return route.continue()
    renewals++
    await new Promise((resolve) => setTimeout(resolve, 6000))
    await route.continue()
  })
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((one) => /jwt/i.test(one))!
    const [head, body, sign] = localStorage.getItem(key)!.split(".")
    const old = { ...JSON.parse(atob(body!.replaceAll("-", "+").replaceAll("_", "/"))), iat: 1_700_000_000, exp: 1_700_003_600 }
    localStorage.setItem(key, [head, btoa(JSON.stringify(old)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""), sign].join("."))
  })
  await stuck.close()
  await page.reload()
  await page.getByRole("button", { name: COPY.plan.pay }).waitFor({ timeout: 20_000 }).then(() => check("a slow line only takes longer", renewals <= 2, `${renewals} renewals`), () => check("a slow line only takes longer", false, `${renewals} renewals`))
} catch (error) {
  problems.push(String(error).slice(0, 400))
}
await finish()
