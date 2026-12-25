// What the browser tests share.
import { type BrowserContext, chromium, type Page } from "playwright-core"
import { COPY } from "../shared/copy.ts"

export const site = process.env.SITE!
const started = performance.now()
export const log = (text: string) => console.log(`${((performance.now() - started) / 1000).toFixed(1).padStart(5)} s  ${text}`)
export const problems: Array<string> = []
export const check = (what: string, passed: boolean, detail = "") => {
  log(`${passed ? "ok  " : "FAIL"} ${what}${detail === "" ? "" : ` (${detail})`}`)
  if (!passed) problems.push(what)
}
/** Waits for something to appear, and counts it as a check. */
export const sees = (what: string, page: Page, text: string | RegExp, timeout = 10_000) =>
  page.getByText(text).first().waitFor({ timeout }).then(() => check(what, true), () => check(what, false))

/** Calls one of the deployment's own test helpers, with the deployment's key. */
export const run = async (fn: string, args: object): Promise<any> => {
  const child = Bun.spawn(["node_modules/.bin/convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(err.slice(0, 500))
  return text.trim() === "" ? null : JSON.parse(text)
}

export const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  // See builder/house.ts. With the frame in a process of its own, taps on an emulated phone also land in the wrong place.
  args: (process.env.CHROMIUM_ARGS ?? "").split(" ").filter((one) => one !== "")
})

/** A phone of its own, with a fingerprint reader that always says yes unless `passkeys` is false. */
export const phone = async (name: string, options: { readonly passkeys?: boolean; readonly video?: string } = {}): Promise<{ readonly context: BrowserContext; readonly page: Page }> => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "light",
    ...(options.video === undefined ? {} : { recordVideo: { dir: options.video, size: { width: 390, height: 780 } } })
  })
  const page = await context.newPage()
  if (options.passkeys !== false) await fingerprint(context, page)
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message.slice(0, 300)}`))
  page.on("console", (message) => { if (message.type() === "error" && message.location().url.startsWith(site)) log(`${name} console: ${message.text().slice(0, 200)} ${message.location().url.slice(site.length, site.length + 80)}`) })
  return { context, page }
}
export const fingerprint = async (context: BrowserContext, page: Page) => {
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true }
  })
}

const eyes = new WeakMap<Page, ReturnType<BrowserContext["newCDPSession"]>>()
/**
 * A picture of the page. Not Playwright's own: on an emulated phone that one sometimes leaves the app's frame thinking the
 * screen is half as dense, and every tap after it lands at half its coordinates.
 */
export const picture = async (page: Page, path: string) => {
  if (!eyes.has(page)) eyes.set(page, page.context().newCDPSession(page))
  const { data } = await (await eyes.get(page)!).send("Page.captureScreenshot", { format: "png" })
  await Bun.write(path, Buffer.from(data, "base64"))
}

/** Types a name on an app's card and goes in with a passkey. */
export const joinWithPasskey = async (page: Page, name: string) => {
  await page.getByLabel(COPY.site.yourName).fill(name)
  await page.getByRole("button", { name: COPY.signIn.join }).tap()
}
export const appOf = (page: Page) => page.frameLocator("iframe:not([data-waiting])")

/** What still answers when something is stuck: the page, the app in it, and whether either still draws. */
export const vitals = async (page: Page): Promise<string> => {
  const within = (work: Promise<unknown>) => Promise.race([work.then(String, () => "gone"), Bun.sleep(1500).then(() => "NO ANSWER")])
  const draws = "new Promise((resolve) => requestAnimationFrame(() => resolve('yes')))"
  const app = page.frames().find((frame) => frame !== page.mainFrame())
  const said = {
    "page runs": page.evaluate("'yes'"), "page draws": page.evaluate(draws),
    ...(app === undefined ? {} : { "app runs": app.evaluate("'yes'"), "app draws": app.evaluate(draws), "app sees": app.evaluate("document.visibilityState") })
  }
  return (await Promise.all(Object.entries(said).map(async ([name, work]) => `${name}: ${await within(work)}`))).join(", ")
}

export const finish = async (shots?: () => Promise<unknown>) => {
  if (problems.length > 0) await shots?.().catch(() => undefined)
  await browser.close()
  console.log(problems.length === 0 ? "PASSED" : `FAILED\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
  process.exit(problems.length === 0 ? 0 : 1)
}
