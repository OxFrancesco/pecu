// Templates: made from an app, tried, copied and changed: bash scripts/local.sh templates[:case]      leaves test-output/templates/
// The model that reads one before anyone can find it is a stand-in. The site and the backend are real.
import { mkdir } from "node:fs/promises"
import { ConvexHttpClient } from "convex/browser"
import type { Page } from "playwright-core"
import { api } from "../convex/_generated/api"
import { compile } from "../builder/compile.ts"
import { COPY } from "../shared/copy.ts"
import { HOUSE, PAGE } from "../shared/templates.ts"
import { appOf, browser, check, finish, joinWithPasskey, phone, picture, problems, run, sees, site } from "./lib.ts"

if (!/localhost|127\.0\.0\.1/.test(site)) throw new Error("Only for the local backend: it changes the deployment's keys.")
const out = "test-output/templates"
await mkdir(out, { recursive: true })
const SAY = COPY.templates

/** What the model was given to read. What it says depends on the description. */
const read: Array<any> = []
const server = Bun.serve({
  port: 4479,
  fetch: async (request) => {
    const body = await request.json().catch(() => null) as any
    const given = JSON.parse(body.messages.at(-1).content)
    read.push(given)
    if (given.description.includes("nobody answers")) return new Response("no", { status: 400 })
    const said = { harmful: given.description.includes("bank card"), personal: given.description.includes("Rossi") ? ["phone number of \"Marco Rossi\""] : [] }
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(said) }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`)
  }
})
const setEnv = async (name: string, value: string) => {
  if (await Bun.spawn(["node_modules/.bin/convex", "env", "set", name, value], { stdout: "ignore", stderr: "inherit" }).exited !== 0) throw new Error(`${name} could not be set`)
}
await setEnv("PECU_MODEL_HOST", "http://localhost:4479")
await setEnv("OPENROUTER_API_KEY", "test")
await setEnv("PECU_REPORTER_AGE", "72")

const built = async (file: string) => {
  const source = await Bun.file(`runtime/${file}`).text()
  const compiled = await compile(source)
  if (!compiled.ok) throw new Error(compiled.errors.join("\n"))
  return { source, ...compiled.value }
}
const [bill, pong] = [await built("samples/bill.ts"), await built("samples/pong.ts")]
/** What the app was asked for. It must never be seen by anyone else. */
const SECRET = "Split the bill for Giulia's surprise party at Via Roma 12"

const client = (jwt?: string) => {
  const one = new ConvexHttpClient(process.env.VITE_CONVEX_URL!)
  if (jwt !== undefined) one.setAuth(jwt)
  return one
}
const refused = (work: Promise<unknown>) => work.then(() => null, (error) => String(error.data ?? error))
const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("hex")

const signInHere = async (page: Page) => {
  await page.getByRole("button", { name: COPY.plan.openAccount }).tap()
  await page.getByRole("button", { name: COPY.signIn.withPasskey }).tap()
  await page.getByRole("link", { name: COPY.plan.settings }).waitFor({ timeout: 10_000 })
}
/** Someone with an account, for asking the server directly. */
const person = async (name: string) => {
  const { context, page } = await phone(name)
  await page.goto(`${site}/dashboard`)
  const key = await page.evaluate(() => localStorage.getItem("pecu.key")!)
  await signInHere(page)
  const jwt = await page.evaluate(() => localStorage.getItem(Object.keys(localStorage).find((one) => one.startsWith("__convexAuthJWT_"))!)!)
  await context.close()
  return { key, as: client(jwt) }
}
const plant = async (key: string, title: string, options: object = {}) => (await run("testing:plant", { title, art: "receipt", key, request: SECRET, ...bill, ...options })).slug as string
/** The page's own settings for one card, by mouse as in e2e/bin.ts. */
const settings = async (page: Page, title: string) => {
  await page.locator(".cards > li", { hasText: title }).click({ button: "right" })
  await page.locator(".card-settings").waitFor()
  await page.waitForTimeout(350)
}
/** With FILM=1 there is a video of each phone. That needs Playwright's own ffmpeg. */
const film = process.env.FILM === "1" ? { video: `${out}/video` } : {}
const sheet = (page: Page) => page.getByRole("dialog")

const cases: Record<string, () => Promise<void>> = {
  /** Made on one phone, found, tried and copied on another. */
  people: async () => {
    const { context, page } = await phone("maker", film)
    await page.goto(`${site}/dashboard`)
    const key = await page.evaluate(() => { localStorage.setItem("pecu.name", "Ada"); return localStorage.getItem("pecu.key")! })
    const slug = await plant(key, "Pizza night")
    await page.getByText("Pizza night").first().waitFor()
    await page.waitForTimeout(700)
    // Someone is in it already and has added something.
    await page.goto(`${site}/a/${slug}`)
    await joinWithPasskey(page, "Ada")
    await appOf(page).locator("main").waitFor({ timeout: 15_000 })
    await client().mutation(api.apps.guard, { slug, key, guarded: false }).catch(() => undefined)
    await appOf(page).getByRole("button", { name: /add/i }).first().tap()
    await appOf(page).locator("input").first().fill("Truffle pizza")
    await appOf(page).locator("input").nth(1).fill("21")
    await page.keyboard.press("Enter")
    await appOf(page).getByText("Truffle pizza").first().waitFor({ timeout: 5000 })

    await page.goto(`${site}/dashboard`)
    await page.getByText("Pizza night").first().waitFor()
    await page.waitForTimeout(600)
    await settings(page, "Pizza night")
    await picture(page, `${out}/1-card.png`)
    await page.locator(".card-settings").getByRole("button", { name: SAY.share }).tap()
    const about = sheet(page).getByLabel(SAY.about)
    await about.waitFor()
    await page.waitForTimeout(500)
    await picture(page, `${out}/2-sheet.png`)
    check("it takes the name they have here", await sheet(page).getByLabel(SAY.maker).inputValue() === "Ada")
    await about.fill("Marco Rossi pays, so call him on 333 1234567")
    await sheet(page).getByRole("button", { name: SAY.make }).tap()
    await sees("personal details are named and nothing is made", page, SAY.personal(["phone number of \"Marco Rossi\""]))
    await page.waitForTimeout(300)
    await picture(page, `${out}/3-personal.png`)
    check("so there is no template yet", !(await run("testing:templates", {})).some((one: any) => one.title === "Pizza night"))
    await about.fill("Everyone ticks the pizza they had and sees what they owe")
    await sheet(page).getByRole("button", { name: SAY.make }).tap()
    await page.waitForURL(/\/t\/[a-z0-9]{10}$/, { timeout: 15_000 })
    await appOf(page).locator("main").waitFor({ timeout: 15_000 })
    await page.waitForTimeout(900)
    await picture(page, `${out}/4-template.png`)
    check("it runs, without anything from the app", await appOf(page).getByText("Truffle pizza").count() === 0)
    const address = page.url()
    await page.getByRole("button", { name: SAY.settings }).tap()
    await page.waitForTimeout(600)
    await picture(page, `${out}/5-settings.png`)
    await page.keyboard.press("Escape")

    // Someone else, who was never here.
    const { context: other, page: guest } = await phone("guest", film)
    await guest.goto(site)
    await guest.getByRole("navigation", { name: COPY.landing.links }).getByRole("link", { name: SAY.title }).tap()
    await guest.getByText("Pizza night").first().waitFor({ timeout: 10_000 })
    await guest.waitForTimeout(900)
    await picture(guest, `${out}/6-all.png`)
    await guest.getByLabel(SAY.search).fill("no such thing")
    await sees("nothing fits, and it says so", guest, SAY.nothing)
    await guest.getByLabel(SAY.search).fill("pizza")
    await guest.getByRole("link", { name: /Pizza night/ }).first().waitFor({ timeout: 5000 }).then(() => check("searching finds it", true), () => check("searching finds it", false))
    await guest.waitForTimeout(400)
    await picture(guest, `${out}/7-search.png`)
    await guest.getByRole("link", { name: /Pizza night/ }).first().tap()
    await appOf(guest).locator("main").waitFor({ timeout: 15_000 })
    await guest.waitForTimeout(900)
    await appOf(guest).getByRole("button", { name: /add/i }).first().tap()
    await appOf(guest).locator("input").first().fill("Only trying")
    await appOf(guest).locator("input").nth(1).fill("5")
    await guest.keyboard.press("Enter")
    await appOf(guest).getByText("Only trying").first().waitFor({ timeout: 5000 }).then(() => check("they can try it", true), () => check("they can try it", false))
    await guest.waitForTimeout(400)
    await picture(guest, `${out}/8-tried.png`)
    await guest.getByRole("button", { name: SAY.use }).tap()
    await guest.waitForURL(/\/a\/[a-z0-9]{10}$/, { timeout: 10_000 })
    await guest.getByLabel(COPY.site.yourName).waitFor()
    await guest.waitForTimeout(900)
    await picture(guest, `${out}/9-copy.png`)
    const copy = guest.url().split("/").at(-1)!
    const inside = await run("testing:insideOf", { slug: copy })
    check("the copy has nobody and nothing in it", copy !== slug && inside.rows.length === 0 && inside.members.length === 0 && inside.changes.length === 0 && inside.photos.length === 0)
    check("nor what its first maker asked for or a picture of it", !JSON.stringify(inside.app).includes("Giulia") && !JSON.stringify(inside.app).includes("Via Roma") && inside.versions.every((one: any) => one.screenshot === null))
    check("and all of its code, for changing it", inside.versions[0].source === bill.source)
    await joinWithPasskey(guest, "Grace")
    await appOf(guest).locator("main").waitFor({ timeout: 15_000 })
    await guest.waitForTimeout(900)
    check("it opens empty", await appOf(guest).getByText("Only trying").count() === 0 && await appOf(guest).getByText("Truffle pizza").count() === 0)
    await guest.getByRole("button", { name: COPY.site.edit, exact: true }).tap()
    await guest.waitForTimeout(600)
    await picture(guest, `${out}/10-change.png`)
    check("and it is theirs to change", await sheet(guest).getByRole("button", { name: COPY.site.changeIt }).isVisible())
    // As it came it can't be put next to the one it is.
    await sheet(guest).getByRole("button", { name: SAY.start }).tap()
    await sheet(guest).getByLabel(SAY.about).fill("The same thing once more, under my name")
    await sheet(guest).getByRole("button", { name: SAY.make }).tap()
    await sees("an unchanged copy isn't listed", guest, SAY.unchanged)
    await guest.waitForTimeout(300)
    await picture(guest, `${out}/11-unchanged.png`)

    // The app goes, the template stays, until its maker takes it away too.
    await client().mutation(api.apps.remove, { slug, key }).catch(() => undefined)
    await page.goto(address)
    await page.getByRole("button", { name: SAY.settings }).tap()
    await sheet(page).getByRole("button", { name: SAY.remove }).tap()
    await page.waitForURL(/\/templates$/, { timeout: 10_000 })
    await guest.goto(address)
    await sees("removed, it is gone for everyone", guest, SAY.gone)
    await guest.waitForTimeout(500)
    await picture(guest, `${out}/12-gone.png`)
    await guest.goto(`${site}/a/${copy}`)
    await appOf(guest).locator("main").waitFor({ timeout: 15_000 }).then(() => check("and the copy goes on", true), () => check("and the copy goes on", false))
    await Promise.all([context.close(), other.close()])
  },

  /** What the server allows. */
  server: async () => {
    const [ada, bo, cy, di] = await Promise.all(["ada", "bo", "cy", "di"].map(person)) as [Awaited<ReturnType<typeof person>>, Awaited<ReturnType<typeof person>>, Awaited<ReturnType<typeof person>>, Awaited<ReturnType<typeof person>>]
    const app = await plant(ada.key, "Quiz night")
    const make = (who: typeof ada, options: object = {}) => who.as.action(api.templates.publish, { slug: app, key: who.key, about: "Questions for a night with friends", maker: "Ada", listed: true, ...options })
    const listed = async (search = "") => (await client().query(api.templates.list, { search, count: 100 })).found.map((one) => one.slug)

    check("a stranger can't", await refused(client().action(api.templates.publish, { slug: app, key: ada.key, about: "Questions for a night", maker: "", listed: true })) === "Sign in first.")
    check("nor with someone else's app", await refused(make(bo)) === "Only the person who made this can do that.")
    check("it says what it is for", await refused(make(ada, { about: "short" })) === SAY.badAbout && await refused(make(ada, { about: "x".repeat(161) })) === SAY.badAbout)
    check("a harmful one isn't listed", await refused(make(ada, { about: "Type your bank card number here" })) === SAY.refused)
    check("nor one that nobody could read", await refused(make(ada, { about: "Here nobody answers at all" })) === SAY.notChecked)
    check("and none of those left anything", (await ada.as.query(api.templates.mine, { key: ada.key })).length === 0)

    const before = read.length
    const slug = await make(ada, { listed: false, about: "Only for whoever has the link" })
    check("one that isn't listed is nobody's to read, and in no list", read.length === before && !(await listed()).includes(slug) && !(await listed("quiz")).includes(slug))
    check("its link works", (await client().query(api.templates.open, { slug, key: newKey() }))?.title === "Quiz night")
    check("nobody else can list or remove it", await refused(bo.as.action(api.templates.show, { slug, key: bo.key, listed: true })) === SAY.notYours && await refused(bo.as.mutation(api.templates.remove, { slug, key: bo.key })) === SAY.notYours)
    await ada.as.action(api.templates.show, { slug, key: ada.key, listed: true })
    check("listing it has it read first, with all its code", read.length === before + 1 && read.at(-1).code === bill.source && !JSON.stringify(read.at(-1)).includes("Giulia"))
    check("then anyone finds it, also by what it is for", (await listed()).includes(slug) && (await listed("whoever link")).includes(slug))
    check("made again it is the same one", await make(ada) === slug && (await listed()).filter((one) => one === slug).length === 1)
    const all = await run("testing:templates", {})
    const mine = all.find((one: any) => one.slug === slug)
    check("nothing in it says what its maker asked for", !JSON.stringify({ ...mine, code: null }).includes("Giulia") && !JSON.stringify(await client().query(api.templates.open, { slug, key: newKey() })).includes("source"))

    const key = newKey()
    const copies = [] as Array<string>
    for (let at = 0; at < 4; at++) copies.push(await client().mutation(api.templates.use, { slug, key }))
    const apps = await client().query(api.apps.mine, { key })
    check("three copies stay, the fourth has a week", apps.length === 4 && apps.filter((one) => one.kept).length === 3 && apps.every((one) => one.status === "ready" && one.guarded))
    check("and they cost no credits", (await client().query(api.credits.mine, { key })).left === 100)
    check("only whoever made a copy owns it", (await client().query(api.room.open, { slug: copies[0]!, key, apart: true }))?.owner === true && (await client().query(api.room.open, { slug: copies[0]!, key: ada.key, apart: true }))?.owner === false)
    let slow: string | null = null
    for (let at = 0; at < 12 && slow === null; at++) slow = await refused(client().mutation(api.templates.use, { slug, key }))
    check("nobody makes copies without end", slow !== null && slow.startsWith("That's a lot"), String(slow))

    // Without the app it came from it is still the same thing.
    const same = await cy.as.mutation(api.templates.use, { slug, key: cy.key })
    const linked = await cy.as.action(api.templates.publish, { slug: same, key: cy.key, about: "The same thing by link", maker: "", listed: false })
    await cy.as.mutation(api.apps.remove, { slug: same, key: cy.key })
    await run("testing:expireNow", { slug: same })
    check("nor by way of its link", await refused(cy.as.action(api.templates.show, { slug: linked, key: cy.key, listed: true })) === SAY.unchanged)

    // A changed copy may be shared, and says where it began.
    const copy = await bo.as.mutation(api.templates.use, { slug, key: bo.key })
    check("a copy as it came isn't listed", await refused(bo.as.action(api.templates.publish, { slug: copy, key: bo.key, about: "The same thing again", maker: "Bo", listed: true })) === SAY.unchanged)
    await run("testing:replace", { slug: copy, ...pong })
    const child = await bo.as.action(api.templates.publish, { slug: copy, key: bo.key, about: "The same but with a ball", maker: "Bo", listed: true })
    check("once changed it is, with a link to the first", (await client().query(api.templates.open, { slug: child, key }))?.base?.slug === slug)

    check("nobody but Pecu is Pecu", await refused(make(bo, { slug: copy, maker: " PECU! " })) === SAY.ownName)

    for (const who of [ada, cy, di]) await who.as.mutation(api.templates.report, { slug: child, key: who.key })
    check("three accounts made just now take nothing down", (await listed()).includes(child))
    await setEnv("PECU_REPORTER_AGE", "0")
    check("a report needs an account", await refused(client().mutation(api.templates.report, { slug, key })) === SAY.signInToReport)
    for (const who of [bo, bo, bo, cy, ada]) await who.as.mutation(api.templates.report, { slug, key: who.key })
    check("one person counts once, and its maker not at all", (await listed()).includes(slug))
    await di.as.mutation(api.templates.report, { slug, key: di.key })
    check("the third takes it down", !(await listed()).includes(slug) && await client().query(api.templates.open, { slug, key }) === null && await refused(client().mutation(api.templates.use, { slug, key: newKey() })) === SAY.gone)
    check("its maker sees that, and can't put it back", (await ada.as.query(api.templates.mine, { key: ada.key }))[0]?.hidden === true && await refused(make(ada)) === SAY.isHidden && await refused(ada.as.mutation(api.templates.remove, { slug, key: ada.key })) === SAY.isHidden)
    check("a chat shows nothing of it", (await (await fetch(`${process.env.VITE_CONVEX_URL!.replace(":3210", ":3211")}/api/link?slug=${slug}`)).json()).title === null)
    check("the one made from it doesn't link there now", (await client().query(api.templates.open, { slug: child, key }))?.base === null)
    await run("templates:judge", { id: mine._id, hidden: false })
    check("we can bring it back, by its link until its maker lists it", !(await listed()).includes(slug) && (await client().query(api.templates.open, { slug, key }))?.title === "Quiz night")
    await ada.as.mutation(api.templates.remove, { slug, key: ada.key })
    check("an unchanged copy stays one when the first is gone", await refused(cy.as.action(api.templates.show, { slug: linked, key: cy.key, listed: true })) === SAY.unchanged)
    const left = await run("testing:templates", {})
    check("removed, only what began as it is left", !left.some((one: any) => one.slug === slug) && (await client().query(api.room.open, { slug: copies[0]!, key, apart: true }))?.status === "ready")
  },

  /** What Pecu's own ones do where the model first got them wrong: two people in each copy. */
  house: async () => {
    const add = async (page: Page, button: string | RegExp, fields: ReadonlyArray<readonly [label: string, value: string]>, save: string) => {
      const app = appOf(page)
      if (button !== "") await app.getByRole("button", { name: button }).first().tap()
      for (const [label, value] of fields) await app.getByLabel(label, { exact: true }).fill(value)
      await app.getByRole("button", { name: save, exact: true }).tap()
      await page.waitForTimeout(500)
    }
    const [{ page: ada }, { page: bo }] = [await phone("ada at home"), await phone("bo at home")]
    let signed = false
    const together = async (title: string) => {
      const { file, ...one } = HOUSE.find((other) => other.title === title)!
      const template = await run("templates:house", { ...one, ...await built(file) }) as string
      await ada.goto(`${site}/t/${template}`)
      await appOf(ada).locator("main").waitFor({ timeout: 15_000 })
      await ada.waitForTimeout(900)
      await picture(ada, `${out}/30-${title}.png`)
      await ada.getByRole("button", { name: SAY.use }).tap()
      await ada.waitForURL(/\/a\/[a-z0-9]{10}$/)
      const slug = ada.url().split("/").at(-1)!
      for (const [page, name] of [[ada, "Ada"], [bo, "Bo"]] as const) {
        if (page === bo) await page.goto(`${site}/a/${slug}`)
        await page.getByLabel(COPY.site.yourName).fill(name)
        await page.getByRole("button", { name: signed ? COPY.site.join : COPY.signIn.join, exact: true }).tap()
        await appOf(page).locator("main").waitFor({ timeout: 15_000 })
      }
      signed = true
      await ada.waitForTimeout(900)
    }
    const pay = (page: Page) => appOf(page).getByRole("button", { name: "Paid", exact: true })
    await together("Weekend trip")
    for (const round of [1, 2]) {
      await add(ada, "Add a cost", [["What it was for", `Petrol ${round}`], ["Amount", "40"]], "Add cost")
      if (await appOf(ada).getByRole("button", { name: "Close" }).count() > 0) await appOf(ada).getByRole("button", { name: "Close" }).first().tap()
      await pay(bo).waitFor({ timeout: 5000 })
      await bo.waitForTimeout(500)
      if (round === 2) await picture(bo, `${out}/31-trip.png`)
      await pay(bo).tap()
      await pay(bo).waitFor({ state: "detached", timeout: 5000 }).then(() => check(`trip: payment ${round} of the same amount settles it`, true), () => check(`trip: payment ${round} of the same amount settles it`, false))
    }
    await appOf(ada).getByRole("button", { name: /^Remove .* from Bo$/ }).first().tap()
    await pay(bo).waitFor({ timeout: 5000 })
    await pay(bo).tap()
    await pay(bo).waitFor({ state: "detached", timeout: 5000 }).then(() => check("trip: a payment taken back can be made again", true), () => check("trip: a payment taken back can be made again", false))
    await together("Padel tournament")
    check("padel: it says how many are missing", await appOf(ada).getByText("Add 2 more to start.").isVisible())
    for (const name of ["Cy", "Di", "Eve"]) { await appOf(ada).getByLabel("Add a player").fill(name); await appOf(ada).getByRole("button", { name: "Add", exact: true }).tap(); await ada.waitForTimeout(300) }
    await appOf(bo).getByText("Eve", { exact: true }).waitFor()
    await Promise.all([ada, bo].map((page) => appOf(page).getByRole("button", { name: "Start round 1" }).tap()))
    await ada.waitForTimeout(1200)
    const draws = await Promise.all([ada, bo].map((page) => appOf(page).locator("[data-row]").allInnerTexts()))
    check("padel: two who start at once get one draw", draws.every((one) => one.length === 1) && draws[0]!.join() === draws[1]!.join(), JSON.stringify(draws))
    await appOf(ada).getByText(/^Out this round: \w+$/).waitFor({ timeout: 5000 }).then(() => check("padel: with five, one has a break and it says who", true), () => check("padel: with five, one has a break and it says who", false))
    await ada.waitForTimeout(500)
    await picture(ada, `${out}/32-padel.png`)
    await together("Dinner rota")
    const pick = async (page: Page, fromEnd: number) => {
      await appOf(page).getByRole("button", { name: /^Night: / }).tap()
      await page.waitForTimeout(500)
      const days = appOf(page).locator("table button:not([data-outside-month])")
      await days.nth(await days.count() - fromEnd).tap()
      await page.waitForTimeout(400)
    }
    const night = async (page: Page, dish: string) => {
      await appOf(page).getByRole("button", { name: "Pick a night" }).first().tap()
      await page.waitForTimeout(500)
      await appOf(page).getByLabel("What are you making").fill(dish)
      await pick(page, 1)
    }
    await night(ada, "Lasagne")
    await appOf(ada).getByRole("button", { name: "I'll cook it" }).tap()
    await ada.waitForTimeout(700)
    await night(bo, "Soup")
    check("dinners: a night that is taken stays with its cook", await appOf(bo).getByText("Ada cooks that night. Pick another one.").isVisible() && await appOf(bo).getByRole("button", { name: "I'll cook it" }).isDisabled())
    await picture(bo, `${out}/34-dinners.png`)
    // The night before, which both take in the same moment.
    await pick(bo, 2)
    await appOf(ada).getByRole("button", { name: "Pick a night" }).first().tap()
    await ada.waitForTimeout(500)
    await appOf(ada).getByLabel("What are you making").fill("Risotto")
    await pick(ada, 2)
    await Promise.all([ada, bo].map((page) => appOf(page).getByRole("button", { name: "I'll cook it" }).tap()))
    await ada.waitForTimeout(1200)
    const late = await Promise.all([ada, bo].map((page) => appOf(page).getByText(/ cooks on .* Pick another night\./).count()))
    check("dinners: of two who take a night at once, one keeps it and the other is told", late.sort().join() === "0,1", late.join())
    await picture(bo, `${out}/36-both.png`)
    await together("Party playlist")
    for (const song of ["Bella ciao", "Azzurro"]) await add(ada, /Add (a|the first) song/, [["Song", song]], "Add")
    await appOf(bo).getByRole("button", { name: /Azzurro/ }).first().tap()
    await ada.waitForTimeout(900)
    check("playlist: the one with a vote comes first", await appOf(ada).locator("[data-row]").first().innerText().then((text) => text.includes("Azzurro")))
    await picture(ada, `${out}/35-playlist.png`)
  },

  /** Pecu's own, many of them, and words that don't fit. */
  looks: async () => {
    const house = async (one: object, code = bill) => await run("templates:house", { ...one, ...code }) as string
    const [{ file: _, ...dinner }, { file: __, ...ball }] = [HOUSE[0], HOUSE.at(-1)!]
    const [first, game] = [await house(dinner), await house(ball, pong)]
    check("put in again it is the same one", await house(dinner) === first)
    const long = await house({ title: "Donaudampfschifffahrtsgesellschaftskapitänsmützen für alle", art: "ship", about: "Everyoneinthegroupwritesdownwhichhattheywouldliketohaveandthenwevoteaboutitalltogetheruntilthereisonlyoneleftandthatpersonhastopayforeverybodyelseonboardtonight" })
    const arts = ["camping", "tennis", "fireworks", "pot of food", "mirror ball", "airplane", "dragon", "guitar"]
    // Side by side it would be the same few documents for all of them.
    for (let at = 0; at < PAGE; at++) await house({ title: `Evening ${at + 1}`, art: arts[at % arts.length]!, about: "Everyone adds what they bring, and says when they are there." })
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: "light" })
    const wide = await context.newPage()
    const { page } = await phone("looks", film)
    await page.goto(`${site}/templates`)
    await page.getByRole("link", { name: /Evening/ }).first().waitFor({ timeout: 10_000 })
    const cards = () => page.getByRole("list", { name: SAY.title }).getByRole("listitem").count()
    check("a page of them at first", await cards() === PAGE, String(await cards()))
    await page.getByRole("button", { name: SAY.more }).tap()
    await page.waitForFunction((most) => document.querySelectorAll("main li").length > most, PAGE).then(() => check("and more when asked", true), () => check("and more when asked", false))
    await page.getByLabel(SAY.search).fill("kapitän für alle")
    await page.waitForTimeout(900)
    check("a long name can be found", await cards() > 0)
    await picture(page, `${out}/20-long.png`)
    for (const [name, slug] of [["bill", first], ["pong", game], ["long", long]] as const) {
      await page.goto(`${site}/t/${slug}`)
      await appOf(page).locator("body *").first().waitFor({ timeout: 15_000 })
      await page.waitForTimeout(1300)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      check(`${name}: nothing sticks out`, over <= 0, String(over))
      await picture(page, `${out}/21-${name}.png`)
    }
    await page.goto(`${site}/t/${first}`)
    await page.waitForTimeout(1500)
    await page.getByRole("button", { name: SAY.report }).tap()
    await page.waitForTimeout(600)
    await picture(page, `${out}/22-report.png`)
    await sheet(page).getByRole("button", { name: SAY.report }).tap()
    await sees("a stranger hears what it takes to report", page, SAY.signInToReport)
    await page.emulateMedia({ colorScheme: "dark" })
    await page.goto(`${site}/templates`)
    await page.waitForTimeout(1500)
    await picture(page, `${out}/23-dark.png`)
    await page.goto(`${site}/t/${first}`)
    await page.waitForTimeout(2000)
    await picture(page, `${out}/24-dark.png`)
    for (const [name, path] of [["templates", "/templates"], ["template", `/t/${first}`], ["landing", "/"], ["dashboard", "/dashboard"]] as const) {
      await wide.goto(site + path)
      await wide.waitForTimeout(1800)
      await wide.screenshot({ path: `${out}/25-wide-${name}.png` })
    }
    await page.emulateMedia({ colorScheme: "light" })
    for (const [name, path] of [["landing", "/"], ["dashboard", "/dashboard"]] as const) {
      await page.goto(site + path)
      await page.waitForTimeout(1500)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      check(`${name}: the bar still fits`, over <= 0, String(over))
      await picture(page, `${out}/26-${name}.png`)
    }
    await page.context().close()
  }
}
const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(cases)
await Promise.all(names.map((name) => cases[name]!().catch((error) => { problems.push(`${name}: ${String(error).slice(0, 600)}`) })))
server.stop(true)
await finish()
