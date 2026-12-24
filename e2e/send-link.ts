// Asks a real deployment for a sign-in email, to see that one arrives: SITE=... bun e2e/send-link.ts you@example.com
import { COPY } from "../shared/copy.ts"
import { finish, phone, sees, site } from "./lib.ts"

const address = process.argv[2]!
const { page } = await phone("Asker", { passkeys: false })
await page.goto(`${site}/dashboard`)
await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
await page.getByRole("button", { name: COPY.signIn.useEmail }).tap()
await page.getByLabel(COPY.signIn.email).fill(address)
await page.getByRole("button", { name: COPY.signIn.send }).tap()
await sees("the site says to check that inbox", page, COPY.signIn.sent(address))
await finish()
