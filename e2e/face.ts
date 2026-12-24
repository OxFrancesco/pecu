// The paper face at the top of the dashboard: SITE=... bun e2e/face.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { check, finish, phone, picture, problems, site } from "./lib.ts"

const out = "test-output/face"
await mkdir(out, { recursive: true })
const { page } = await phone("Marta")
const face = () => page.locator(".face-button .face > svg").innerHTML()
try {
  await page.goto(`${site}/dashboard`)
  const button = page.getByRole("button", { name: COPY.plan.openAccount })
  await button.waitFor()
  const first = await face()
  check("there is a face before anyone signs in", first.split("<path").length > 6)
  await page.reload()
  await button.waitFor()
  check("and it stays the same", await face() === first)
  await button.tap()
  await page.waitForTimeout(700)
  check("signed out it can't be changed", await page.getByRole("button", { name: COPY.plan.newFaceLabel }).count() === 0)
  await picture(page, `${out}/signed-out.png`)
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  const another = page.getByRole("button", { name: COPY.plan.newFaceLabel })
  await another.waitFor({ timeout: 10_000 })
  await page.waitForTimeout(800)
  check("signing in keeps the face this device had", await face() === first)
  await another.tap()
  await page.waitForTimeout(700)
  const second = await face()
  check("New face gives another one", second !== first && second.split("<path").length > 6)
  check("the sheet and the dashboard show the same", (await page.locator("[role=dialog] .face > svg").innerHTML()) === second)
  await picture(page, `${out}/account.png`)
  await page.reload()
  await button.waitFor()
  await page.waitForTimeout(500)
  check("it is still there after a reload", await face() === second)
  await picture(page, `${out}/dashboard.png`)
  // A browser that keeps nothing: one face for as long as the page is open.
  const { page: closed } = await phone("Ines")
  await closed.addInitScript(() => {
    for (const name of ["getItem", "setItem"] as const) Storage.prototype[name] = () => { throw new Error("no storage") }
  })
  await closed.goto(`${site}/dashboard`)
  await closed.getByRole("button", { name: COPY.plan.openAccount }).waitFor()
  const shown = await closed.locator(".face-button .face > svg").innerHTML()
  await closed.getByLabel(COPY.site.ask).pressSequentially("A list")
  check("without storage typing doesn't change the face", await closed.locator(".face-button .face > svg").innerHTML() === shown)
  await closed.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await closed.locator("[role=dialog] .face > svg").waitFor()
  check("and the sheet shows the same one", await closed.locator("[role=dialog] .face > svg").innerHTML() === shown)
} catch (error) {
  problems.push(String(error).slice(0, 300))
}
await finish()
