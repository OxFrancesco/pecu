// Screenshots of the home page and one app in dark and light, on a phone and a wide screen.
import { mkdir } from "node:fs/promises"
import { chromium } from "playwright-core"
const site = process.env.SITE!
const out = "test-output/looks"
await mkdir(out, { recursive: true })
const app = await Bun.file(process.argv[2] ?? "runtime/samples/bill.ts").text()
const { compile } = await import("../builder/compile.ts")
const built = await compile(app)
if (!built.ok) throw new Error(built.errors.join("\n"))
const child = Bun.spawn(["bunx", "convex", "run", "testing:plant", JSON.stringify({ title: "Split the bill", ...built.value })], { stdout: "pipe", stderr: "inherit" })
const { slug } = JSON.parse(await new Response(child.stdout).text()) as { slug: string }
const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", args: (process.env.CHROMIUM_ARGS ?? "").split(" ").filter((one) => one !== "") })
await Promise.all((["light", "dark"] as const).flatMap((colorScheme) => ([[390, 780], [1280, 800]] as const).map(async ([width, height]) => {
  const page = await (await browser.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 500, isMobile: width < 500 })).newPage()
  await page.goto(`${site}/dashboard`)
  await page.getByLabel("What do you need?").waitFor()
  await page.screenshot({ path: `${out}/home-${colorScheme}-${width}.png` })
  await page.goto(`${site}/a/${slug}`)
  await page.getByLabel("Your name").fill(`${colorScheme} ${width}`)
  await page.screenshot({ path: `${out}/join-${colorScheme}-${width}.png` })
  await page.getByRole("button", { name: "Join" }).click()
  const frame = page.frameLocator("iframe:not([data-waiting])")
  const add = frame.getByRole("button", { name: "Add a dish" })
  await add.waitFor({ timeout: 12_000 })
  await add.click()
  await frame.getByLabel("Price").fill("14.50")
  await frame.getByLabel("Dish or drink").fill(`Pizza with a very long name for ${colorScheme} ${width}`)
  await frame.getByRole("button", { name: "Add", exact: true }).click()
  // It stays open for the next dish.
  await frame.getByRole("button", { name: "Close" }).click()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${out}/app-${colorScheme}-${width}.png` })
})))
await browser.close()
Bun.spawnSync(["bunx", "convex", "run", "testing:expireNow", JSON.stringify({ slug })])
console.log("done")
