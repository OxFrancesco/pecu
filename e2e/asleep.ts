// Real Pecu tabs that the browser puts to sleep, as a phone does, some of them in the middle of renewing the session. Then everything
// someone does in the tab they look at: SITE=... bun e2e/asleep.ts
import { mkdir } from "node:fs/promises"
import type { Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"
import { check, finish, log, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/asleep"
await mkdir(out, { recursive: true })
/** Makes the session this browser keeps too old, as after an hour away. */
const AGE = () => {
  const key = Object.keys(localStorage).find((one) => /jwt/i.test(one))!
  const [head, body, sign] = localStorage.getItem(key)!.split(".")
  const old = { ...JSON.parse(atob(body!.replaceAll("-", "+").replaceAll("_", "/"))), iat: 1_700_000_000, exp: 1_700_003_600 }
  localStorage.setItem(key, [head, btoa(JSON.stringify(old)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""), sign].join("."))
}
const { context, page } = await phone("Marta")
const state = async (on: Page, name: "frozen" | "active") => { const cdp = await context.newCDPSession(on); await cdp.send("Page.setWebLifecycleState", { state: name }); await cdp.detach() }
/** Milliseconds until something is there. Null when it never comes. */
const until = async (work: Promise<unknown>) => { const began = performance.now(); return work.then(() => Math.round(performance.now() - began), () => null) }
try {
  await page.goto(`${site}/dashboard`)
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("dialog").getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(800)
  for (let round = 1; round <= 2; round++) {
    const others: Array<Page> = []
    // Their renewal takes long enough to fall asleep in.
    await context.route(/\/api\/mutation$/, async (route) => {
      if (!(route.request().postData() ?? "").includes("refreshSession") || route.request().frame().page() === page) return route.continue()
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.continue().catch(() => undefined)
    })
    await page.evaluate(AGE)
    for (const at of ["dashboard", "plan", "settings", "dashboard"]) {
      const one = await context.newPage()
      others.push(one)
      void one.goto(`${site}/${at}`).catch(() => undefined)
    }
    await page.waitForTimeout(900)
    await Promise.all(others.map((one) => state(one, "frozen").catch(() => undefined)))
    log(`round ${round}: four tabs asleep`)
    await page.bringToFront()
    await page.evaluate(AGE)
    for (const at of ["dashboard", "plan", "settings"]) {
      await page.goto(`${site}/${at}`)
      const something = at === "dashboard" ? page.getByLabel(COPY.site.ask) : at === "plan" ? page.getByRole("radio").first() : page.locator(".faces > button").first()
      const seen = await until(something.waitFor({ timeout: 10_000 }))
      check(`${at} has its content at once`, seen !== null && seen < 1500, `${seen} ms`)
      if (at === "dashboard") {
        await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
        await page.waitForTimeout(500)
        check("and so does the account", await page.getByRole("dialog").getByRole("link").count() === 2 && await page.locator("[role=dialog] .tier").isVisible())
        await picture(page, `${out}/${round}-account.png`)
      } else await picture(page, `${out}/${round}-${at}.png`)
      const name = at === "plan" ? COPY.plan.pay : at === "settings" ? COPY.plan.signOut : null
      if (name === null) continue
      const works = await until(page.waitForFunction((label) => [...document.querySelectorAll("button")].some((one) => one.textContent === label && !one.hasAttribute("disabled")), name, { timeout: 20_000, polling: 100 }))
      check(`${at} can be used`, works !== null && works < 9000, `${works} ms`)
    }
    // They wake up, one after the other, with whatever they were doing.
    for (const one of others) { await state(one, "active").catch(() => undefined); await page.waitForTimeout(150) }
    await page.waitForTimeout(3500)
    await page.goto(`${site}/plan`)
    check("still signed in after they woke up", await until(page.waitForFunction((label) => [...document.querySelectorAll("button")].some((one) => one.textContent === label && !one.hasAttribute("disabled")), COPY.plan.pay, { timeout: 12_000 })) !== null)
    await others[1]!.bringToFront()
    check("and so are they", await until(others[1]!.waitForFunction((label) => [...document.querySelectorAll("button")].some((one) => one.textContent === label && !one.hasAttribute("disabled")), COPY.plan.pay, { timeout: 15_000 })) !== null)
    await page.bringToFront()
    await context.unroute(/\/api\/mutation$/)
    for (const one of others) await one.close()
  }
} catch (error) {
  problems.push(String(error).slice(0, 400))
}
await finish(() => picture(page, `${out}/stuck.png`))
