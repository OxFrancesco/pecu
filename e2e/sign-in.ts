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
  await marta.page.goto(`${site}/dashboard`)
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

  // From the prices, with the plan that was already chosen: it still is after the email.
  const nina = await phone("Nina", { passkeys: false })
  await nina.page.goto(site)
  await nina.page.getByRole("link", { name: COPY.landing.keep.view }).tap()
  await nina.page.getByRole("button", { name: COPY.signIn.useEmail }).tap()
  const hers = `nina-${Date.now()}@example.com`
  await nina.page.getByLabel(COPY.signIn.email).fill(hers)
  await nina.page.getByRole("button", { name: COPY.signIn.send }).tap()
  await sees("she is told to check her email", nina.page, COPY.signIn.sent(hers))
  await nina.page.goto(await run("testing:lastLink", { to: hers }) as string)
  const chosen = nina.page.getByRole("radio", { name: COPY.plan.names.three })
  await chosen.waitFor({ timeout: 15_000 })
  check("the plan from the prices is still chosen after the email", await chosen.isChecked() && await nina.page.getByRole("button", { name: COPY.plan.pay }).isVisible())
  await nina.page.waitForTimeout(500)
  await nina.page.screenshot({ path: `${out}/chosen-plan.png` })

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
  await marta.page.goto(`${site}/dashboard`)
  await marta.page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await marta.page.getByRole("dialog").getByRole("link", { name: COPY.plan.settings }).tap()
  await marta.page.getByRole("button", { name: COPY.plan.signOut }).tap()
  await marta.page.waitForFunction("!(localStorage.getItem('pecu.mine') ?? '').includes('Dinner') && document.querySelector('.face-button') !== null && document.querySelector('.cards') === null", undefined, { timeout: 8000 })
  await marta.page.waitForTimeout(800)
  const cards = await marta.page.locator(".cards").allInnerTexts()
  const stored = String(await marta.page.evaluate("localStorage.getItem('pecu.mine')"))
  check("after signing out her apps are off this device", cards.length === 0 && !stored.includes("Dinner"), `${cards.join()} ${stored.slice(0, 80)}`)
  // Left behind by someone whose session ended without signing out: the next one to sign in must not see it, not for a moment.
  await marta.page.evaluate(() => {
    localStorage.setItem("pecu.mine", JSON.stringify([{ slug: "someoneels", title: "Not hers", status: "ready", expiresAt: Date.now() + 9e7, art: null, changing: false, guarded: false, kept: false }]))
  })
  // Her app no longer asks people to sign in, so it needs its own way back for its maker.
  await marta.page.goto(app)
  await marta.page.getByRole("button", { name: COPY.signIn.title }).waitFor({ timeout: 8000 }).then(() => check("signed out, her own app offers to sign in", true), () => check("signed out, her own app offers to sign in", false))
  check("and she can't change it until then", await marta.page.getByRole("button", { name: COPY.site.edit, exact: true }).count() === 0)
  await marta.page.getByRole("button", { name: COPY.signIn.title }).tap()
  await marta.page.getByRole("button", { name: COPY.signIn.havePasskey }).tap()
  await marta.page.getByRole("button", { name: COPY.site.edit, exact: true }).waitFor({ timeout: 8000 }).then(() => check("signed in there, it is hers again", true), () => check("signed in there, it is hers again", false))
  check("someone else's list is gone from this device", await marta.page.evaluate("localStorage.getItem('pecu.mine')") === null)
  await marta.page.goto(`${site}/dashboard`)
  await marta.page.locator(".cards").getByText("Dinner bill").waitFor({ timeout: 8000 }).then(() => check("her passkey brings them back", true), () => check("her passkey brings them back", false))
  await marta.page.screenshot({ path: `${out}/back-home.png` })
} catch (error) {
  problems.push(String(error).slice(0, 500))
}
log("done")
await finish(async () => {
  await marta.page.screenshot({ path: `${out}/failed-marta.png` })
  await luca.page.screenshot({ path: `${out}/failed-luca.png` })
})
