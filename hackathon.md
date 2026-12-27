# Hackathon log

- **Project:** Pecu
- **Event:** Build Break
- **What it does:** Pecu writes and tests a live group app or game from your description in about a minute, though games can take longer, and presents it as a dithered card. People join by link or QR code with a passkey or email link by default, unless the maker turns that off so a name is enough. Everyone's first 3 apps are free and stay with no account needed. Pecu gives everyone 100 free credits a month to make and change apps, and deletes apps beyond those 3 after 7 days unless a monthly plan keeps them.
- **Live app:** https://pecu.app
- **Repo:** https://github.com/OxFrancesco/pecu
- **Frontend:** Convex static hosting
- **Convex deployment:** https://decisive-stoat-889.convex.cloud
- **Components:** @convex-dev/static-hosting, @convex-dev/rate-limiter, @photon-ai/convex, @convex-dev/auth (core, passkey, username, email)
- **Partner stack:** convex, photon, sentry, instabox, composio, firecrawl
- **Convex features:** schema, indexes, queries, mutations, internal functions, actions, HTTP actions, scheduled functions, file storage, realtime subscriptions, auth, environment-backed HTTP webhooks
- **Auth:** passkeys and email links through Convex Auth
- **AI models:** deepseek/deepseek-v4.1-flash through the "latest" tag on OpenRouter
- **Started:** 2026-12-23T16:33:21Z
- **Last updated:** 2026-12-27T00:40:00Z

## Partner evidence

- **Convex:** schema, live rooms, signed tickets and saved results for live games, model-driven playtesting, auth, billing, build jobs, scheduled deletion, file storage and hosting (`convex/schema.ts`, `convex/room.ts`, `convex/playtest.ts`, `convex/auth.ts`, `convex/billing.ts`, `convex/apps.ts`, `convex/build.ts`, `convex/convex.config.ts`)
- **Composio:** people connect Google Calendar, Google Drive and Splitwise once and use them from any app, after they say yes on Pecu's own panel. Apps add events, read busy times, save photo albums, fill a live Google Sheet and send a bill to a Splitwise group (`convex/composio.ts`, `convex/connections.ts`, `convex/doing.ts`, `convex/sheets.ts`, `src/parts/AskSheet.ts`)
- **Firecrawl:** reads a page someone pasted the link of, and DeepSeek Flash picks out what the app asked for, such as the ingredients of a recipe (`convex/links.ts`, `runtime/asks.ts`)
- **Photon:** text a request and get the link back, and reminders on WhatsApp, through the Photon component and its signed webhook (`convex/photon.ts`, `convex/texting.ts`, `convex/http.ts`)
- **Sentry:** crashes from the site, the generated apps and the build jobs (`src/main.ts`, `src/RunApp.ts`, `convex/report.ts`)
- **Instabox:** the machine that typechecks every generated app, runs fixed checks in Chromium on phone and foldable screens under the real save limits, plays whole game matches, runs the browser during model playtesting and draws the link preview cards; Convex calls it at `INSTABOX_BUILDER_URL` (`builder/server.ts`, `builder/compile.ts`, `builder/house.ts`, `builder/tryout.ts`, `builder/play.ts`, `builder/card.ts`, `builder/setup.sh`, `convex/build.ts`, `convex/playtest.ts`, `convex/preview.ts`)

## Log

### 2026-12-23 - 06ad7cb
First working version. A request starts a build job, the model
writes one Effect UI file, the InstaBox machine tries it as two guests, and the
app opens at its own link with live shared rows. The maker can change it while
people are in it, and a scheduled function deletes it after a day. Convex
features: schema, indexes, queries, mutations, actions, scheduled functions,
file storage (`convex/apps.ts`, `convex/build.ts`, `convex/room.ts`,
`runtime/`, `builder/`). Photon and Sentry were wired in from the start
(`convex/texting.ts`, `convex/report.ts`).

### 2026-12-23 - b87b699
Gave builds a time limit, so one that dies halfway can't leave an app waiting
forever (`convex/apps.ts`). Added tests that put hostile apps on the real site
and text it with signed messages (`e2e/hostile.ts`, `e2e/texting.ts`). They
found that an app could send data out by navigating its own frame, which the page
now refuses (`index.html`).

### 2026-12-23 - dc51112
A code review found that code hidden in a generated app could run while it was
being bundled. The bundler is gone: a parser checks the app and turns it into a
script without running anything (`builder/compile.ts`, `e2e/builder.ts`). Capped
what one link can write or cost (`convex/limits.ts`, `shared/plain.ts`,
`e2e/limits.ts`), and stopped a stuck app from holding up the others
(`builder/tryout.ts`, `e2e/stuck.ts`). Added the sheets, tabs and motion of the
kit, measured on a real phone (`runtime/motion.css`, `e2e/phone.ts`).

### 2026-12-23 - 9551b9a
Renamed to Pecu and moved to production on pecu.app. A small worker in front of
the domain sends pages to Convex static hosting and leaves older paths on the
domain alone (`edge/worker.js`).

### 2026-12-23 - 5e65a81
DeepSeek's newest Flash model now writes each app in about 15 seconds. Every app
is a dithered card on the prompt screen, the share sheet, and chat link
previews. Generated apps include empty states with pictures. We added Convex
Auth with passkeys and email links, on by default, and a Stripe plan for keeping
apps past one week. We fixed a bug where deleted apps showed for a moment after
a refresh because the page restored an old list from the browser's history.

### 2026-12-23 - c5f440e
We added a runtime for live games that run at 60 steps a second on each phone
(`runtime/game.ts`). One phone runs the match and others follow over a WebSocket
through a Cloudflare Durable Object in `edge/`, using tickets that Convex signs
(`edge/worker.js`, `src/live.ts`, `convex/room.ts`). People play each other from
their own phones, the computer plays when someone is alone, and anyone can join
a match in progress. If the phone running the match leaves, another phone takes
over. Convex saves only results such as who won. We expanded testing across up
to four versions of a new app, or two for a change, so the best version goes
live. InstaBox runs Chromium for fixed checks as two people and a late joiner on
phone and foldable screens under the real save limits, refuses apps that save
while nobody touches them, and plays whole game matches with an idle player, a
moving player, and the computer in every seat (`builder/house.ts`,
`builder/tryout.ts`, `builder/play.ts`). Convex runs the playtest loop where a
model looks at those screens, taps, types, drags and waits as both people, and
sends its problems back to the writing model (`convex/playtest.ts`). With this
testing, a simple app takes 35 to 75 seconds, a game takes 1 to 2 minutes, and a
hard one can take up to 5 minutes. We replaced the change button with a magic
wand. While a change builds, the card on the home page and the mark in the app's
bar fold into the walking mascot and unfold again (`src/origami.ts`). We updated
the sign-in email from `hello@pecu.app` to a black card with the walking mascot
(`shared/email.ts`), fixed live Stripe checkout by adding tax codes to the
products (`scripts/stripe-setup.ts`), and moved Pecu to its own limited Stripe
key.

### 2026-12-24 - 4b5d3a7
We added hold-to-move and hold-for-settings gestures on cards, and row and tab
swipes inside every generated app (`src/gestures.ts`, `runtime/touch.ts`,
`convex/apps.ts`). We cut Convex usage by moving app code and shared room rows
into queries read once for everyone in a room, and by caching static site files
in the Cloudflare worker (`convex/room.ts`, `edge/worker.js`). We expanded
WhatsApp through Photon with voice notes, photos, reactions and buttons
(`convex/texting.ts`, `convex/whatsapp.ts`). We added a landing page at
pecu.app and moved app creation to `/dashboard` (`src/pages/LandingPage.ts`,
`src/pages/DashboardPage.ts`). The landing page has a live two-screen dinner
bill that syncs through Convex (`convex/demo.ts`, `src/parts/TwoBills.ts`) and
walking mascot loops drawn with vgpu shaders, or on a plain canvas when WebGPU
is absent (`src/walk.ts`, `src/paint-gpu.ts`, `src/shaders/`). Each account
gets a paper face folded by a Blood module compiled to WebAssembly
(`avatar/fold.blood`, `src/face.ts`). We replaced the single plan with three
monthly Stripe plans at $3.99 per extra app, $9.99 up to 6 apps, and $19.99 up
to 10 apps. Everyone's first 3 apps stay free with no end date, and single-use
gift codes give a free year of Up to 10 apps (`shared/plan.ts`,
`convex/billing.ts`, `scripts/gift-codes.ts`).

### 2026-12-25 - 9f7c44b
We added dictation to every text box where people request an app or change
(`src/parts/Dictation.ts`). A paper strip folds into pleats as high as the voice
is loud. Its pieces fly into the box and each word unfolds there
(`src/strip.ts`). The browser packs speech as Opus (`src/sound.ts`). A Convex
action sends it to Cohere Transcribe 2 through OpenRouter with MAI-Transcribe
2.5 as backup, and DeepSeek Flash removes filler words (`convex/dictation.ts`).
The action stores no recordings or words. The Convex rate limiter sets
per-person and total daily limits.

### 2026-12-25 - 05b74ba
We split the crowded account sheet into an account sheet, `/plan`, and
`/settings`, where people choose from eight paper faces (`src/parts/account.ts`,
`src/pages/PlanPage.ts`, `src/pages/SettingsPage.ts`). We draw each plan as
folded paper (`src/tier.ts`): three folds for Free, one per kept app from 4 to 8
for Pay as you go, a moving six-fold accordion for Up to 6 apps, and a turning
ten-point rosette for Up to 10 apps. Stripe returns people to `/plan`.
`e2e/account.ts` checks every plan.

### 2026-12-27 - connections
Apps can now ask Pecu for things they can't do inside their sandbox
(`runtime/asks.ts`, `src/RunApp.ts`). They read a pasted link through Firecrawl,
search Google Maps through Context.dev, and take photos, which the phone shrinks before Convex
stores them (`convex/links.ts`, `runtime/photos.ts`, `convex/photos.ts`). People
connect Google Calendar, Google Drive and Splitwise through Composio
(`convex/connections.ts`). Pecu shows what will happen on its own panel, and
nothing happens until the person presses the button (`src/parts/AskSheet.ts`,
`convex/doing.ts`). An app's maker can have its data fill a Google Sheet
(`convex/sheets.ts`). Reminders arrive on WhatsApp within a day, or by email
(`convex/reminders.ts`). The guide tells the model when each one belongs in an
app (`shared/guide.ts`). `e2e/connections.ts` runs all of it on two phones.
