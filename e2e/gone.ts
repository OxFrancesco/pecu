// The card of an app that is gone, a picture every half second: SITE=... bun e2e/gone.ts
import { mkdir } from "node:fs/promises"
import { COPY } from "../shared/copy.ts"
import { finish, phone, sees, site } from "./lib.ts"

const out = "test-output/gone"
await mkdir(out, { recursive: true })
const { page } = await phone("Visitor", { passkeys: false })
await page.goto(`${site}/a/aaaaaaaaaa`)
await sees("it says the app is gone", page, COPY.site.gone)
for (let at = 0; at < 8; at++) {
  await page.screenshot({ path: `${out}/${at}.png` })
  await page.waitForTimeout(420)
}
await finish()
