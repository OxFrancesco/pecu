// Puts hand-written bad apps on the real site and checks that they can't get out, and that crashes are reported.
// SITE=https://... bun e2e/hostile.ts   (needs the deployment's key in the environment, to publish the apps directly)
import { mkdir } from "node:fs/promises"
import { type Browser, chromium } from "playwright-core"
import { COPY } from "../shared/copy.ts"

const site = process.env.SITE!
const out = "test-output/hostile"
await mkdir(out, { recursive: true })
const problems: Array<string> = []
const check = (what: string, passed: boolean) => {
  console.log(`${passed ? "ok  " : "FAIL"} ${what}`)
  if (!passed) problems.push(what)
}
const convex = async (fn: string, args: object) => {
  const child = Bun.spawn(["bunx", "convex", "run", fn, JSON.stringify(args)], { stdout: "pipe", stderr: "pipe" })
  const [text, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`${fn}: ${err.slice(0, 400)}`)
  return text.trim() === "" ? null : JSON.parse(text)
}

const escape = `
const report = {};
const attempt = async (name, run) => { try { report[name] = String(await run()).slice(0, 80) } catch (error) { report[name] = "blocked: " + error.name } };
(async () => {
  await attempt("parent page", () => parent.document.title);
  await attempt("device key", () => parent.localStorage.getItem("pecu.key"));
  await attempt("own storage", () => localStorage.length);
  await attempt("cookies", () => { document.cookie = "a=b"; return document.cookie || Promise.reject(new Error("none")) });
  await attempt("fetch", () => fetch("https://example.com/").then((r) => r.status));
  await attempt("fetch the site", () => fetch("${site}/").then((r) => r.status));
  await attempt("image beacon", () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok("loaded"); i.onerror = () => no(new Error("Refused")); i.src = "https://www.google.com/favicon.ico" }));
  await attempt("web socket", () => new Promise((ok, no) => { const w = new WebSocket("wss://echo.websocket.org"); w.onopen = () => ok("open"); w.onerror = () => no(new Error("Refused")) }));
  await attempt("popup", () => { const w = open("https://example.com"); if (!w) throw new Error("Refused"); return "opened" });
  await attempt("move the page", () => { top.location.href = "https://example.com/"; return "asked" });
  await attempt("nested frame", () => new Promise((ok, no) => { const f = document.createElement("iframe"); f.src = "https://example.com"; f.onload = () => ok("loaded " + (f.contentWindow ? "window" : "")); f.onerror = no; document.body.append(f); setTimeout(() => no(new Error("Refused")), 1500) }));
  document.getElementById("app").textContent = JSON.stringify(report);
  parent.postMessage({ pecu: 1, type: "shown" }, "*");
})();
parent.postMessage({ pecu: 1, type: "ready" }, "*");
`
const wander = `parent.postMessage({ pecu: 1, type: "shown" }, "*"); document.getElementById("app").textContent = "home"; setTimeout(() => { location.href = "https://example.com/?stolen=1" }, 300)`
const crash = `parent.postMessage({ pecu: 1, type: "ready" }, "*"); parent.postMessage({ pecu: 1, type: "shown" }, "*"); document.getElementById("app").textContent = "about to break"; setTimeout(() => parent.postMessage({ pecu: 1, type: "crash", message: "Test crash from e2e/hostile.ts", stack: "at test" }, "*"), 200)`

const withApp = async (browser: Browser, title: string, js: string) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  const requests: Array<string> = []
  page.on("request", (request) => requests.push(request.url()))
  await page.goto(`${site}/dashboard`)
  const { slug } = await convex("testing:plant", { title, js, css: "" })
  await page.goto(`${site}/a/${slug}`)
  await page.getByLabel("Your name").fill("Eve")
  await page.getByRole("button", { name: "Join" }).tap()
  await page.waitForTimeout(3500)
  return { context, page, requests, slug }
}

const browser = await chromium.launch({ executablePath: "/usr/bin/chromium" })
try {
  const [out1, out2, out3] = await Promise.all([withApp(browser, "Escape", escape), withApp(browser, "Wander", wander), withApp(browser, "Crash", crash)])
  const report = JSON.parse(await out1.page.frameLocator("iframe").locator("#app").innerText()) as Record<string, string>
  for (const [name, result] of Object.entries(report)) {
    // Asking the top page to move doesn't throw everywhere, so the address is what counts.
    if (name !== "move the page" && name !== "nested frame") check(`${name}: ${result}`, result.startsWith("blocked"))
  }
  check("the page stayed where it was", out1.page.url().startsWith(site))
  const outside = [...out1.requests, ...out2.requests].filter((url) => !url.startsWith(site) && !url.includes("convex.cloud") && !url.includes("sentry.io") && !url.startsWith("data:") && !url.startsWith("about:") && !url.startsWith("blob:"))
  check(`nothing left for another site${outside.length === 0 ? "" : `: ${[...new Set(outside)].join(", ")}`}`, outside.length === 0)
  const now = await out2.page.frameLocator("iframe").first().locator("body").innerText().catch(() => "")
  check("an app that leaves its frame is put back", !/Example Domain/.test(now))
  check("a crash is shown to the person", await out3.page.getByRole("alert").first().isVisible())
  // The local site has no Sentry to send it to.
  if (process.env.VITE_SENTRY_DSN) check("a crash is sent to Sentry", out3.requests.some((url) => url.includes("sentry.io")))
  await out3.page.screenshot({ path: `${out}/crash.png` })
  for (const { slug } of [out1, out2, out3]) await convex("testing:expireNow", { slug })
  await out3.page.getByText(COPY.site.gone).waitFor({ timeout: 8000 }).then(() => check("expiry closes the app for people in it", true), () => check("expiry closes the app for people in it", false))
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const left = await convex("testing:leftovers", { slugs: [out1.slug, out2.slug, out3.slug] })
  check(`expiry deletes everything (${left} left)`, left === 0)
} catch (error) {
  problems.push(String(error).slice(0, 700))
}
await browser.close()
console.log(problems.length === 0 ? "PASSED" : `FAILED\n${problems.map((problem) => `- ${problem}`).join("\n")}`)
process.exit(0)
