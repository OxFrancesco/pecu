// What people see while an app is being changed: its card on the home page and the bar inside it.
//   SITE=... bun e2e/changing.ts [dark]      leaves test-output/changing-{card,bar,page}.png
import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { appOf, check, finish, joinWithPasskey, log, phone, run, sees, site } from "./lib.ts"

const dark = process.argv[2] === "dark"
const dir = "test-output/changing"
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
const compiled = JSON.parse(await Bun.file("test-output/bill.json").text()) as { js: string; css: string }
const { context, page } = await phone("Marta")
if (dark) await page.emulateMedia({ colorScheme: "dark" })
await page.goto(`${site}/dashboard`)
const key = await page.evaluate(() => localStorage.getItem("pecu.key"))
const { slug } = await run("testing:plant", { title: "Pong", art: "ping pong", ...compiled, key })
await page.goto(`${site}/a/${slug}`)
await joinWithPasskey(page, "Marta")
await appOf(page).locator("main").waitFor({ timeout: 12_000 })
const home = await context.newPage()
if (dark) await home.emulateMedia({ colorScheme: "dark" })
await home.goto(`${site}/dashboard`)
await home.getByText("Pong").first().waitFor()

await page.bringToFront()
await page.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
await page.getByPlaceholder(COPY.site.changePlaceholder).fill("Write the total in bold")
await page.waitForTimeout(400)
await page.screenshot({ path: `${dir}/sheet.png` })
await page.getByRole("button", { name: COPY.site.changeIt }).tap()

/** So many pictures of one part of a page, one after the other. */
const film = async (which: typeof page, name: string, clip: { x: number; y: number; width: number; height: number }, seconds: number) => {
  const cdp = await context.newCDPSession(which)
  const until = Date.now() + seconds * 1000
  for (let n = 0; Date.now() < until; n++) {
    const from = Date.now()
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } })
    await Bun.write(`${dir}/${name}-${String(n).padStart(3, "0")}.png`, Buffer.from(data, "base64"))
    await Bun.sleep(Math.max(0, 125 - (Date.now() - from)))
  }
  await $`ffmpeg -v error -y -framerate 8 -i ${dir}/${name}-%03d.png -vf tile=8x7:padding=8:color=0x808080 -frames:v 1 test-output/changing-${name}.png`.quiet()
}
await sees("the bar says it is being changed", page, COPY.site.changeStatus.working)
await film(page, "bar", { x: 0, y: 0, width: 390, height: 64 }, 6.6)
await home.bringToFront()
const tile = (await home.locator(".pass-small").first().boundingBox())!
await film(home, "card", { x: tile.x - 6, y: tile.y - 6, width: tile.width + 12, height: tile.height + 12 }, 6.6)
await sees("its card says so too", home, COPY.site.changeStatus.working)
await home.screenshot({ path: "test-output/changing-page.png" })
await page.bringToFront()
await page.screenshot({ path: `${dir}/inside.png` })
// Then it is done: both go back to what they were.
await home.bringToFront()
await home.getByText("7 days left").first().waitFor({ timeout: 200_000 }).then(() => log("the change is in"), () => check("the change comes in", false))
await home.waitForTimeout(2600)
check("the card lies flat again", await home.locator(".pass-small[data-folding]").count() === 0)
await page.bringToFront()
await page.waitForTimeout(2600)
check("the bar has its mark back", await page.locator(".live-mark[data-folding]").count() === 0 && await page.locator(".strip").count() === 0)
await page.screenshot({ path: `${dir}/after.png` })
await finish()
