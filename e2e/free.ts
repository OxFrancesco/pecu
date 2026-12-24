// The first three apps are free and stay: for someone without an account, after signing in, and on a second device.
// On the local backend, as it uses the deployment's own helpers. SITE=... bun e2e/free.ts
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { FREE } from "../shared/plan.ts"
import { appOf, check, finish, phone, picture, problems, run, sees, site } from "./lib.ts"

const out = "test-output/free"
await mkdir(out, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const keptOf = async (key: string) => (await client.query(api.apps.mine, { key })).map((app) => app.kept ? "x" : "-").join("")

try {
  // Making one. The local backend has no AI, so a new app soon fails there and gives its place back: this looks at once.
  const stranger = async (has: number) => {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("")
    for (let n = 0; n < has; n++) await run("testing:plant", { title: `Dinner ${n + 1}`, art: "receipt", ...compiled, key })
    await run("apps:giveFree", {})
    await client.mutation(api.apps.make, { request: "A list for dinner", key })
    return keptOf(key)
  }
  const [third, fourth] = [await stranger(2), await stranger(3)]
  check("the third app someone makes stays", third === "xxx", third)
  check("the fourth has a week", fourth === "-xxx", fourth)

  // Apps from before: the oldest three stay.
  const { page } = await phone("Marta")
  await page.goto(`${site}/dashboard`)
  const key = await page.evaluate(() => localStorage.getItem("pecu.key")!)
  const slugs: Array<string> = []
  for (const title of ["One", "Two", "Three", "Four"]) slugs.push((await run("testing:plant", { title, art: "receipt", ...compiled, key })).slug)
  check("before, all of them end", await keptOf(key) === "----")
  await run("apps:giveFree", {})
  check("then the oldest three stay", await keptOf(key) === "-xxx", await keptOf(key))
  await run("apps:giveFree", {})
  check("and doing it twice changes nothing", await keptOf(key) === "-xxx")

  // Signing in takes them along.
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("button", { name: COPY.plan.signOut }).waitFor({ timeout: 10_000 })
  await page.waitForTimeout(800)
  const user = await run("testing:owner", { slug: slugs[0]! })
  const kept = async () => await run("billing:keptCount", { user: user._id })
  check("the account has the same three", await kept() === 3)
  await picture(page, `${out}/account.png`)

  // The fourth needs a plan while the places are taken.
  const four = `${site}/a/${slugs[3]}`
  const openKeep = async () => {
    await page.goto(four)
    const join = page.getByRole("button", { name: COPY.site.join, exact: true })
    if (await join.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await page.getByLabel(COPY.site.yourName).fill("Marta")
      await join.tap()
    }
    await appOf(page).locator("main").waitFor({ timeout: 12_000 })
    await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
    await page.getByRole("button", { name: COPY.site.keep, exact: true }).tap()
  }
  await openKeep()
  await sees("the fourth says the free places are taken", page, COPY.plan.full)
  check("and shows the three ways to pay", await page.getByRole("radio").count() === 3)
  await page.waitForTimeout(500)
  await picture(page, `${out}/full.png`)

  // One goes, and its place is free.
  await page.goto(`${site}/a/${slugs[0]}`)
  await client.query(api.apps.mine, { key })
  const join = page.getByRole("button", { name: COPY.site.join, exact: true })
  if (await join.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await page.getByLabel(COPY.site.yourName).fill("Marta")
    await join.tap()
  }
  await appOf(page).locator("main").waitFor({ timeout: 12_000 })
  await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await sees("a free app has no end date", page, COPY.site.keptForGood)
  await page.getByRole("button", { name: COPY.site.letGo }).tap()
  await page.waitForTimeout(800)
  check("letting one go leaves two", await kept() === 2)
  await openKeep()
  await sees("now the fourth is free", page, COPY.plan.free)
  check("without any price", await page.getByRole("radio").count() === 0 && await page.getByRole("button", { name: COPY.plan.pay }).count() === 0)
  await page.waitForTimeout(500)
  await picture(page, `${out}/free.png`)
  await page.getByRole("button", { name: COPY.plan.keep, exact: true }).last().tap()
  await page.waitForTimeout(1200)
  check("and it stays", await kept() === 3 && await page.getByText("days left").count() === 0)

  // Apps made on another device without the account come in, but the free places are taken.
  const other = await phone("Laptop", { passkeys: false })
  await other.page.goto(`${site}/dashboard`)
  const second = await other.page.evaluate(() => localStorage.getItem("pecu.key")!)
  for (const title of ["Five", "Six"]) await run("testing:plant", { title, art: "receipt", ...compiled, key: second })
  await run("apps:giveFree", {})
  check("on another device two more stay", await keptOf(second) === "xx")
  const address = `other-${Date.now()}@example.com`
  await other.page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await other.page.getByRole("button", { name: COPY.signIn.useEmail }).tap()
  await other.page.getByLabel(COPY.signIn.email).fill(address)
  await other.page.getByRole("button", { name: COPY.signIn.send }).tap()
  await sees("the link is sent", other.page, COPY.signIn.sent(address))
  await other.page.goto(await run("testing:lastLink", { to: address }) as string)
  await other.page.locator(".cards > li").first().waitFor({ timeout: 10_000 })
  await other.page.waitForTimeout(800)
  check("a new account takes both along", await other.page.getByText(COPY.site.keptForGood).count() === 2, String(await other.page.getByText(COPY.site.keptForGood).count()))
} catch (error) {
  problems.push(String(error).slice(0, 400))
}
await finish()
