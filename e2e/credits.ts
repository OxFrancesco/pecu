// What people may spend on making and changing apps in a month: without an account, after signing in, on each plan, and when it is
// used up. On the local backend, as it uses the deployment's own helpers. SITE=... bun e2e/credits.ts
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { FREE_CREDITS, PLANS } from "../shared/plan.ts"
import { appOf, check, finish, joinWithPasskey, phone, picture, problems, run, sees, site } from "./lib.ts"

const out = "test-output/credits"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const refused = (work: Promise<unknown>) => work.then(() => "done", (error) => String(error.data ?? error))
const left = async (key: string) => (await client.query(api.credits.mine, { key })).left
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("")
/** An app costs this much, in dollars, as if it had just been made. */
const cost = async (slug: string, dollars: number, build = 99) => run("credits:charge", { appId: await run("testing:idOf", { slug }), build, cost: dollars })

try {
  // Without an account, only by asking the server.
  const key = newKey()
  const { slug } = await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key })
  const fresh = await client.query(api.credits.mine, { key })
  check("everyone starts with the free ones", fresh.left === FREE_CREDITS && fresh.total === FREE_CREDITS, `${fresh.left} of ${fresh.total}`)
  const now = new Date()
  check("they start again on the first of next month", fresh.resets === Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  await cost(slug, 0.024)
  check("an app takes what it cost, rounded against its maker", await left(key) === 97, String(await left(key)))
  await cost(slug, 0.945)
  check("with three left there is no second one at the same time", await left(key) === 3)
  check("a first one starts", (await refused(client.mutation(api.apps.make, { request: "A list for dinner", key }))) === "done")
  const second = await refused(client.mutation(api.apps.make, { request: "A list for lunch", key }))
  // The local backend has no AI, so the first may have failed by now, and then there is room again.
  check("a second waits for it, unless it is over already", second === COPY.credits.last || second === "done", second)
  await cost(slug, 0.04)
  check("never less than none", await left(key) === 0)
  check("then nothing new is made", await refused(client.mutation(api.apps.make, { request: "A list for tea", key })) === COPY.credits.out(fresh.resets))
  check("and nothing changed", await refused(client.mutation(api.apps.askChange, { slug, key, text: "Make it blue please" })) === COPY.credits.out(fresh.resets))
  check("someone else still can", await left(newKey()) === FREE_CREDITS)
  await run("testing:lastMonth", { key })
  check("a new month starts with all of them", await left(key) === FREE_CREDITS)

  // The same on the pages.
  const { page } = await phone("Marta")
  await page.goto(`${site}/dashboard`)
  const own = await page.evaluate(() => localStorage.getItem("pecu.key")!)
  const { slug: dinner } = await run("testing:plant", { title: "Dinner", art: "pizza", ...compiled, key: own })
  const field = page.getByLabel(COPY.site.ask, { exact: true })
  const make = page.getByRole("button", { name: COPY.site.make })
  await field.fill("A list for our picnic")
  check("with credits an app can be asked for", await make.isEnabled())
  await page.goto(`${site}/plan`)
  await sees("the plan says what is left, without an account", page, COPY.credits.left(FREE_CREDITS, FREE_CREDITS))
  await page.waitForTimeout(900)
  await picture(page, `${out}/plan-stranger.png`)
  await cost(dinner, 0.6)
  await sees("and follows by itself", page, COPY.credits.left(40, FREE_CREDITS))

  await page.goto(`${site}/dashboard`)
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
  await sees("signing in takes what was used along", page, COPY.credits.left(40, FREE_CREDITS))
  check("and the device doesn't start again", await left(own) === 40)
  await page.waitForTimeout(900)
  await picture(page, `${out}/account.png`)

  await cost(dinner, 0.5)
  await page.goto(`${site}/dashboard`)
  await sees("used up, the dashboard says until when", page, COPY.credits.out(fresh.resets))
  await field.fill("A list for our picnic")
  check("the button is off, with the words still there", await make.isDisabled() && await field.inputValue() === "A list for our picnic")
  await page.waitForTimeout(500)
  await picture(page, `${out}/dashboard-out.png`)
  await field.press("Control+Enter")
  await page.waitForTimeout(700)
  check("a shortcut sends nothing either", new URL(page.url()).pathname === "/dashboard" && await page.locator(".cards > li").count() === 1)
  await page.goto(site)
  await sees("so does the landing page", page, COPY.credits.out(fresh.resets))
  await page.waitForTimeout(500)
  await picture(page, `${out}/landing-out.png`)
  await page.locator("#pricing").scrollIntoViewIfNeeded()
  await page.waitForTimeout(1500)
  await picture(page, `${out}/landing-pricing.png`)
  for (const plan of PLANS.slice(1)) check(`the prices say ${plan.credits}`, await page.locator("#pricing").getByText(COPY.credits.month(plan.credits)).count() === 1)

  await page.goto(`${site}/a/${dinner}`)
  await joinWithPasskeyOrName(page)
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  check("an app that exists opens and works", await appOf(page).locator("main").isVisible())
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await sees("its settings say that it can't be changed", page, COPY.credits.out(fresh.resets))
  await page.waitForTimeout(500)
  await picture(page, `${out}/settings-out.png`)
  await page.getByRole("link", { name: COPY.credits.more }).tap()
  await page.waitForURL(`${site}/plan`).then(() => check("the way to the plans works", true), () => check("the way to the plans works", false))
  await page.waitForTimeout(900)
  await picture(page, `${out}/plan-out.png`)

  // A plan counts from the moment it is there, and so does every app beyond it.
  const user = await run("testing:owner", { slug: dinner })
  const put = (plan: string, more: object = {}) => run("billing:setPlan", { user: user._id, customer: "cus_test", subscription: "sub_test", paying: true, plan, endsAt: null, late: false, covers: 10, fresh: false, slug: null, ...more })
  await put("three")
  await sees("the middle plan has more at once", page, COPY.credits.left(390, 500))
  await put("seven")
  await sees("and the largest more again", page, COPY.credits.left(890, 1000))
  await page.waitForTimeout(900)
  await picture(page, `${out}/plan-seven.png`)
  await put("seven", { late: true })
  await sees("one that isn't paid for has the free ones", page, COPY.credits.left(0, FREE_CREDITS))
  await put("seven")
  const waits = (plan: string) => run("credits:waitsFor", { user: user._id, plan })
  check("having used little, they can go down to the middle plan", await waits("three") === null)
  await cost(dinner, 4.9)
  await sees("a month of the largest plan goes down", page, COPY.credits.left(400, 1000))
  check("having used more than the middle plan has, they wait until the first", await waits("three") === fresh.resets)

  // Made here without the account, and changed from the dashboard, where nothing has taken it into the account yet.
  const { slug: lunch } = await run("testing:plant", { title: "Lunch", art: "pizza", ...compiled, key: own })
  await page.goto(`${site}/dashboard`)
  await page.locator(`#card-${lunch} [data-settings]`).dispatchEvent("click")
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await page.getByRole("textbox", { name: COPY.site.whatChange }).fill("Add water")
  await page.getByRole("button", { name: COPY.site.changeIt }).tap()
  await page.waitForTimeout(1500)
  check("a change to it is the account's", (await run("testing:owner", { slug: lunch }))?._id === user._id)

  await page.goto(`${site}/plan`)
  await run("testing:fill", { slug: dinner, count: 11 })
  await sees("two apps beyond it add theirs", page, COPY.credits.left(600, 1200))
  await cost(dinner, 10.9)
  await page.goto(`${site}/dashboard`)
  await sees("the largest plan can be used up too", page, COPY.credits.out(fresh.resets))
  check("and then no larger one is offered", await page.getByRole("link", { name: COPY.credits.more }).count() === 0)
  await put("seven", { paying: false })
  await page.goto(`${site}/plan`)
  await sees("without a plan it is the free ones again", page, COPY.credits.left(0, FREE_CREDITS))
} catch (error) {
  problems.push(String(error).slice(0, 400))
}

/** Someone who is signed in already only types a name. */
async function joinWithPasskeyOrName(page: Awaited<ReturnType<typeof phone>>["page"]) {
  const join = page.getByRole("button", { name: COPY.site.join, exact: true })
  if (await join.waitFor({ timeout: 4000 }).then(() => true, () => false)) {
    await page.getByLabel(COPY.site.yourName).fill("Marta")
    await join.tap()
  } else await joinWithPasskey(page, "Marta")
}
await finish()
