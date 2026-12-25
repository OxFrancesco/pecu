// While nothing can be built: bun e2e/paused.ts, on the local backend. It switches PECU_PAUSED on, looks everywhere, and off again.
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import { $ } from "bun"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, phone, picture, problems, run, sees, site } from "./lib.ts"

const out = "test-output/paused"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const set = (on: boolean) => on ? $`node_modules/.bin/convex env set PECU_PAUSED 1`.quiet() : $`node_modules/.bin/convex env remove PECU_PAUSED`.quiet()
const refused = (work: Promise<unknown>) => work.then(() => "done", (error) => String(error.data ?? error))

try {
  const { page } = await phone("Marta")
  await page.goto(`${site}/dashboard`)
  const key = await page.evaluate(() => localStorage.getItem("pecu.key")!)
  const { slug } = await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key }) as { slug: string }
  const field = page.getByLabel(COPY.site.ask, { exact: true })
  await field.fill("A list for our picnic")
  const make = page.getByRole("button", { name: COPY.site.make })
  check("before, an app can be asked for", await make.isEnabled() && await page.getByText(COPY.site.paused).count() === 0)

  await set(true)
  await sees("the page says so by itself, without a reload", page, COPY.site.paused)
  check("and the button is off, with the words still there", await make.isDisabled() && await field.inputValue() === "A list for our picnic")
  await picture(page, `${out}/home.png`)
  await field.press("Control+Enter")
  await page.waitForTimeout(700)
  check("a shortcut sends nothing either", new URL(page.url()).pathname === "/dashboard" && await page.locator(".cards > li").count() === 1)
  check("the server refuses it too", await refused(client.mutation(api.apps.make, { request: "A list for us", key })) === COPY.site.paused)
  check("and a change", await refused(client.mutation(api.apps.askChange, { slug, key, text: "Make it blue please" })) === COPY.site.pausedChange)
  check("no app was made, and no free place used", (await client.query(api.apps.mine, { key })).length === 1)

  await page.goto(site)
  await sees("the landing page says it", page, COPY.site.paused)
  await page.waitForTimeout(500)
  await picture(page, `${out}/landing.png`)

  await page.goto(`${site}/a/${slug}`)
  await joinWithPasskey(page, "Marta")
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  check("an app that exists opens and works", await appOf(page).locator("main").isVisible())
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await sees("its settings say that it can't be changed", page, COPY.site.pausedChange)
  await page.waitForTimeout(500)
  await picture(page, `${out}/settings.png`)

  await page.goto(`${site}/plan`)
  await sees("the plans say it", page, COPY.plan.paused)
  check("and nobody can pay", await page.getByRole("button", { name: COPY.plan.pay }).isDisabled())
  await page.waitForTimeout(500)
  await picture(page, `${out}/plan.png`)

  await set(false)
  await page.getByText(COPY.plan.paused).waitFor({ state: "detached", timeout: 10_000 }).then(() => check("switched back, it is as before", true), () => check("switched back, it is as before", false))
  await page.goto(`${site}/dashboard`)
  await field.fill("A list for our picnic")
  check("and an app can be asked for again", await make.isEnabled())
} catch (error) {
  problems.push(String(error).slice(0, 300))
} finally {
  await set(false).catch(() => undefined)
}
await finish()
