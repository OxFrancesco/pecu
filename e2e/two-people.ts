// Drives the real site as two people on two phones: SITE=https://... bun e2e/two-people.ts "<request>" "<change>"
// Leaves screenshots and a video of each phone in test-output/e2e.
import { mkdir, rename, rm } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, picture, problems, site, vitals } from "./lib.ts"

const request = process.argv[2] ?? "Split our dinner bill. Everyone ticks what they had and sees what they owe."
const change = process.argv[3] ?? "Add a tip: a choice of 0, 10 or 15 percent, the same for everyone, shared by what each person had."
const out = process.env.OUT ?? "test-output/e2e"
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

const maker = await phone("Maker", { video: out })
const guest = await phone("Guest", { video: out })
const shot = (who: typeof maker, name: string) => picture(who.page, `${out}/${name}.png`)
try {
  await maker.page.goto(`${site}/dashboard`)
  await maker.page.getByLabel(COPY.site.ask).waitFor()
  await maker.page.waitForTimeout(1200)
  await shot(maker, "1-home")
  await maker.page.getByLabel(COPY.site.ask).pressSequentially(request, { delay: 12 })
  await maker.page.getByRole("button", { name: COPY.site.make }).tap()
  await maker.page.waitForURL(/\/a\//)
  const link = maker.page.url()
  log("asked for the app")
  await maker.page.getByRole("status").first().waitFor()
  await maker.page.waitForTimeout(1200)
  await shot(maker, "2-building")
  await guest.page.goto(link)
  await guest.page.getByRole("status").first().waitFor()

  await maker.page.getByLabel(COPY.site.yourName).waitFor({ timeout: 240_000 })
  log("ready")
  await maker.page.waitForTimeout(900)
  await joinWithPasskey(maker.page, "Marta")
  const marta = appOf(maker.page)
  await marta.locator("main").waitFor({ timeout: 15_000 })
  await guest.page.waitForTimeout(500)
  check("the guest sees who is in", await guest.page.getByText("Marta").count() > 0)
  await shot(guest, "3-invited")
  await joinWithPasskey(guest.page, "Luca")
  const luca = appOf(guest.page)
  await luca.locator("main").waitFor({ timeout: 15_000 })
  await maker.page.waitForTimeout(1200)
  await shot(maker, "3-open")

  // Whatever the app is, Marta fills in its first form and Luca must see her words.
  const fill = async (word: string, amount: string) => {
    // A tab in the background gets no animation frames, and every tap waits for one.
    await maker.page.bringToFront()
    for (const input of await marta.locator("input:visible, textarea:visible").all()) {
      const mode = await input.getAttribute("inputmode")
      await input.fill(mode === "decimal" || mode === "numeric" ? amount : word)
    }
    await marta.locator("form button[type=submit]:visible:enabled").first().tap()
  }
  if (await marta.locator("form button[type=submit]:visible").count() === 0) {
    await marta.locator("main button:visible").filter({ hasText: /add|new|suggest|write|aggiungi/i }).first().tap()
  }
  await fill("Tiramisu", "8.50")
  await luca.getByText("Tiramisu").first().waitFor({ timeout: 5000 }).then(() => check("Luca sees what Marta added", true), () => check("Luca sees what Marta added", false))
  await shot(maker, "4-maker-added")
  await shot(guest, "4-guest-sees")

  // Marks both open apps, to see that they stay the same ones until the new version takes over.
  for (const { page } of [maker, guest]) await page.evaluate(() => Object.assign(document.querySelector("iframe")!, { same: true }))
  const same = (who: typeof maker) => who.page.evaluate(() => [...document.querySelectorAll("iframe")].some((one) => (one as any).same === true))
  await maker.page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
  await maker.page.getByRole("textbox", { name: COPY.site.whatChange }).fill(change)
  await maker.page.waitForTimeout(350)
  await shot(maker, "5-change")
  await maker.page.getByRole("button", { name: COPY.site.changeIt }).tap()
  log("asked for a change")
  await maker.page.getByRole("status", { name: COPY.site.changing }).waitFor({ timeout: 10_000 })
  await maker.page.waitForTimeout(400)
  check("the open apps carry on while the change is made", await same(maker) && await same(guest))
  await maker.page.getByRole("status", { name: COPY.site.changing }).waitFor({ state: "detached", timeout: 240_000 })
  await guest.page.waitForTimeout(1500)
  log("changed")
  check("Luca is still in the app", await luca.locator("main").isVisible())
  check("what Marta added is still there", await luca.getByText("Tiramisu").first().isVisible().catch(() => false))
  await shot(maker, "6-maker-changed")
  await shot(guest, "6-guest-changed")

  await maker.page.getByRole("button", { name: COPY.site.share, exact: true }).tap()
  await maker.page.waitForTimeout(900)
  await shot(maker, "7-share")
  await maker.page.getByRole("button", { name: COPY.site.showCode }).tap()
  await maker.page.waitForTimeout(1300)
  await shot(maker, "7-share-code")
  check("a guest can't change the app", await guest.page.getByRole("button", { name: COPY.site.edit, exact: true }).count() === 0)

  if (process.env.KEEP !== "1") {
    await maker.page.getByRole("button", { name: "Close" }).tap()
    await maker.page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
    await maker.page.getByRole("button", { name: COPY.site.delete, exact: true }).tap()
    await maker.page.getByRole("button", { name: COPY.site.deleteSure }).tap()
    await guest.page.getByText(COPY.site.gone).waitFor({ timeout: 8000 }).then(() => check("deleting closes it for Luca too", true), () => check("deleting closes it for Luca too", false))
    await guest.page.waitForTimeout(1500)
    await shot(guest, "8-gone-half")
    await guest.page.waitForTimeout(1400)
    await shot(guest, "8-gone")
  } else log(`kept: ${link}`)
} catch (error) {
  problems.push(String(error).slice(0, 3000))
  log(`maker's ${await vitals(maker.page)}`)
  log(`guest's ${await vitals(guest.page)}`)
  await shot(maker, "failed-maker").catch(() => undefined)
  await shot(guest, "failed-guest").catch(() => undefined)
}
for (const [name, { context, page }] of [["maker", maker], ["guest", guest]] as const) {
  const path = await page.video()?.path()
  await context.close()
  if (path !== undefined) await rename(path, `${out}/${name}.webm`)
}
await finish()
