// Shows the sign-in email the ways inboxes do, for looking at: bun scripts/mail-preview.ts
// Light, dark, dark in an inbox that ignores our own dark colours, without pictures, and in a wide window.
import { chromium } from "playwright-core"
import { COPY } from "../shared/copy.ts"
import { emailHtml } from "../shared/email.ts"

const gif = `data:image/gif;base64,${Buffer.from(await Bun.file("public/mail/walk.gif").arrayBuffer()).toString("base64")}`
const plain = emailHtml(COPY.mail, { link: "https://pecu.app/in?code=qk3v9YxWm2TzB7nLr5HsD8fJc4GpXa6EuN1iKoVbR0w", site: "https://pecu.app" })
const html = plain.replace("https://pecu.app/mail/walk.gif", gif)
console.log(`${Math.round(plain.length / 1024)} KB of HTML`)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium" })
const looks = [
  ["light", { width: 390, height: 760 }, "light", html],
  ["dark", { width: 390, height: 760 }, "dark", html],
  // An inbox with its own idea of dark: our page colour goes, and dark text on it turns light.
  ["own-dark", { width: 390, height: 760 }, "light", html.replaceAll("#f2f2f2", "#272625").replaceAll("#666666", "#a9a9a9")],
  ["no-pictures", { width: 390, height: 760 }, "light", html.replace(gif, "https://pecu.app/none.gif")],
  ["wide", { width: 900, height: 760 }, "light", html]
] as const
for (const [name, viewport, colorScheme, content] of looks) {
  const page = await browser.newPage({ viewport, colorScheme, deviceScaleFactor: 2 })
  await page.setContent(content)
  await page.waitForTimeout(400)
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  if (over > 0) console.log(`${name} is ${over} px too wide`)
  await page.screenshot({ path: `test-output/mail-${name}.png` })
}
await browser.close()
process.exit(0)
