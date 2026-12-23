// Who gets into an app, on a test deployment: SITE and the deployment's key set. bun e2e/sign-in.ts
// A passkey, the same passkey after leaving, a link by email, a name alone once the maker allows it, and nobody else.
import { ConvexHttpClient } from "convex/browser"
import { mkdir } from "node:fs/promises"
import { api } from "../convex/_generated/api"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, problems, run, sees, site } from "./lib.ts"

const out = "test-output/sign-in"
await mkdir(out, { recursive: true })
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const marta = await phone("Marta")
const luca = await phone("Luca", { passkeys: false })
try {
  await marta.page.goto(site)
  const key = await marta.page.evaluate(() => localStorage.getItem("pecu.key"))
  const { slug } = await run("testing:plant", { title: "Dinner bill", art: "receipt", ...compiled, key })
  const app = `${site}/a/${slug}`

  await marta.page.goto(app)
  await sees("the maker sees that it's ready", marta.page, COPY.site.ready)
  await joinWithPasskey(marta.page, "Marta")
  await appOf(marta.page).getByText("Tick what you had").waitFor({ timeout: 12_000 }).then(() => check("a passkey lets the maker in", true), () => check("a passkey lets the maker in", false))
  await marta.page.reload()
  await appOf(marta.page).getByText("Tick what you had").waitFor({ timeout: 12_000 }).then(() => check("she is still in after a reload", true), () => check("she is still in after a reload", false))

  // Someone with only the link and a device key of their own.
  const stranger = "s".repeat(64)
  const refused = (work: Promise<unknown>) => work.then(() => false, () => true)
  check("nobody joins without signing in", await refused(client.mutation(api.room.join, { slug, key: stranger, name: "Eve" })))
  check("nobody reads without signing in", await client.query(api.room.state, { slug, key: stranger }) === null)
  check("the maker's device key alone reads nothing", await client.query(api.room.state, { slug, key: key! }) === null)

  await luca.page.goto(app)
  await sees("a guest sees who is in", luca.page, "Marta")
  await luca.page.getByLabel(COPY.site.yourName).fill("Luca")
  await luca.page.getByRole("button", { name: COPY.signIn.useEmail }).tap()
  const address = `luca-${Date.now()}@example.com`
  await luca.page.getByLabel(COPY.signIn.email).fill(address)
  await luca.page.getByRole("button", { name: COPY.signIn.send }).tap()
  await sees("he is told to check his email", luca.page, COPY.signIn.sent(address))
  await luca.page.screenshot({ path: `${out}/email-sent.png` })
  const link = await run("testing:lastLink", { to: address }) as string
  check("the link opens this site", link.startsWith(`${site}/in?code=`))
  const elsewhere = await phone("Elsewhere", { passkeys: false })
  await elsewhere.page.goto(link)
  await sees("the link does nothing in another browser", elsewhere.page, COPY.signIn.oldLink)
  await elsewhere.page.screenshot({ path: `${out}/wrong-browser.png` })
  const tab = await luca.context.newPage()
  await tab.goto(link)
  await appOf(tab).getByText("Tick what you had").waitFor({ timeout: 15_000 }).then(() => check("the link signs him in and takes him into the app", true), () => check("the link signs him in and takes him into the app", false))
  check("the code is gone from the address", !tab.url().includes("code"))
  await tab.screenshot({ path: `${out}/after-link.png` })
  const again = await luca.context.newPage()
  await again.goto(link)
  await sees("the link works once", again, COPY.signIn.oldLink)

  await marta.page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await marta.page.getByRole("switch", { name: COPY.site.guard }).tap()
  await marta.page.waitForTimeout(900)
  await marta.page.screenshot({ path: `${out}/open-to-all.png` })
  const guest = await phone("Guest", { passkeys: false })
  await guest.page.goto(app)
  await guest.page.getByLabel(COPY.site.yourName).fill("Nonna")
  await guest.page.getByRole("button", { name: COPY.site.join, exact: true }).tap()
  await appOf(guest.page).getByText("Tick what you had").waitFor({ timeout: 12_000 }).then(() => check("with the switch off a name is enough", true), () => check("with the switch off a name is enough", false))

  await marta.page.getByRole("button", { name: "Close" }).tap()
  await marta.page.goto(site)
  await marta.page.getByRole("button", { name: COPY.plan.account }).tap()
  await marta.page.getByRole("button", { name: COPY.plan.signOut }).tap()
  await marta.page.getByRole("button", { name: COPY.signIn.title }).waitFor({ timeout: 8000 })
  check("after signing out her apps are off this device", await marta.page.getByText("Dinner bill").count() === 0)
  // Her app no longer asks people to sign in, so it needs its own way back for its maker.
  await marta.page.goto(app)
  await marta.page.getByRole("button", { name: COPY.signIn.title }).waitFor({ timeout: 8000 }).then(() => check("signed out, her own app offers to sign in", true), () => check("signed out, her own app offers to sign in", false))
  check("and she can't change it until then", await marta.page.getByRole("button", { name: COPY.site.edit, exact: true }).count() === 0)
  await marta.page.goto(site)
  await marta.page.getByRole("button", { name: COPY.signIn.title }).tap()
  await marta.page.getByRole("button", { name: COPY.signIn.havePasskey }).tap()
  await sees("her passkey brings them back", marta.page, "Dinner bill")
  await marta.page.screenshot({ path: `${out}/back-home.png` })
} catch (error) {
  problems.push(String(error).slice(0, 500))
}
log("done")
await finish(async () => {
  await marta.page.screenshot({ path: `${out}/failed-marta.png` })
  await luca.page.screenshot({ path: `${out}/failed-luca.png` })
})
