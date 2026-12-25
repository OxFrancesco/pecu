// What an app looks like when it opens, light and dark, without a model: bun scripts/look.ts <app.ts> <name> [height] [width]
// Leaves test-output/look/<name>-{light,dark}.png. For working on the parts in runtime/.
import { mkdir } from "node:fs/promises"
import { compile } from "../builder/compile.ts"
import { openHouse } from "../builder/house.ts"

const [app, name, height, width] = process.argv.slice(2)
await mkdir("test-output/look", { recursive: true })
const compiled = await compile(await Bun.file(app!).text())
if (!compiled.ok) {
  console.log(compiled.errors.join("\n"))
  process.exit(1)
}
const house = await openHouse(compiled.value, [])
const ada = await house.open("Ada")
const eyes = await ada.page.context().newCDPSession(ada.page)
await eyes.send("Emulation.setDeviceMetricsOverride", { width: Number(width ?? 390), height: Number(height ?? 780), deviceScaleFactor: 2, mobile: true })
// The pictures print themselves for about a second.
await Bun.sleep(1800)
for (const dark of [false, true]) {
  await house.dark("Ada", dark)
  await Bun.sleep(700)
  // Not Playwright's own picture: with that one the app's frame can think that the screen is half as wide.
  const { data } = await eyes.send("Page.captureScreenshot", { format: "png" })
  await Bun.write(`test-output/look/${name}-${dark ? "dark" : "light"}.png`, Buffer.from(data, "base64"))
}
console.log(house.errors.length === 0 ? `${name}: ok` : house.errors.join("\n"))
await house.close()
process.exit(house.errors.length === 0 ? 0 : 1)
