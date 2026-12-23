// Shows how an app file plays, as a sheet of pictures from two phones: bun scripts/watch.ts <app.ts> <sheet.jpg> [seconds]
import { $ } from "bun"
import { mkdir, rm } from "node:fs/promises"
import { compile } from "../builder/compile.ts"
import { openHouse, pause } from "../builder/house.ts"

const [file, sheet, seconds = "9"] = process.argv.slice(2)
const built = await compile(await Bun.file(file!).text())
if (!built.ok) throw new Error(built.errors.join("\n"))
const house = await openHouse(built.value, [])
const ada = await house.open("Ada")
const grace = await house.open("Grace")
const dir = `test-output/watch-${crypto.randomUUID().slice(0, 6)}`
await mkdir(dir, { recursive: true })
let n = 0
const snap = async (name: string) => {
  const shot = await house.picture(name, 80)
  if (shot !== null) await Bun.write(`${dir}/${String(n++).padStart(2, "0")}.jpg`, Buffer.from(shot, "base64"))
}
await ada.page.bringToFront()
await pause(500)
await snap("Ada")
const press = (guest: typeof ada) => guest.frame.locator("button:visible").first().tap({ timeout: 1500 }).catch(() => undefined)
await press(ada)
await pause(300)
await snap("Ada")
await grace.page.bringToFront()
await press(grace)
await pause(200)
await snap("Grace")
await ada.page.bringToFront()
await pause(2600)
const court = await ada.frame.locator("[data-game] canvas").boundingBox().catch(() => null)
const touch = await ada.page.context().newCDPSession(ada.page)
const until = Date.now() + Number(seconds) * 1000
let down = false
let at = 0
let due = 0
while (Date.now() < until && court !== null) {
  const where = { x: court.x + court.width * (0.5 + 0.38 * Math.sin(at / 11)), y: court.y + court.height * (0.7 + 0.2 * Math.cos(at / 7)) }
  await touch.send("Input.dispatchTouchEvent", { type: down ? "touchMove" : "touchStart", touchPoints: [where] })
  down = true
  if (at % 24 === 23) {
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    down = false
  }
  at++
  if (Date.now() > due) {
    await snap("Ada")
    due = Date.now() + (Number(seconds) * 1000) / 7
  }
  await pause(35)
}
await grace.page.bringToFront()
await pause(150)
await snap("Grace")
await house.close()
await $`ffmpeg -v error -y -framerate 1 -i ${dir}/%02d.jpg -vf scale=260:-1,tile=6x2 -frames:v 1 ${sheet}`.quiet()
await rm(dir, { recursive: true })
if (house.errors.length > 0) console.log(house.errors)
process.exit(0)
