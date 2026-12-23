# Hackathon log

- **Project:** Pecu
- **Event:** Build Break
- **What it does:** Pecu writes and tests a live group app from your description in about 15 seconds and presents it as a dithered card. People join by link or QR code with a passkey or email link by default, unless the maker turns that off so a name is enough, and free apps stay one week unless a monthly plan keeps them.
- **Live app:** https://pecu.app
- **Repo:** https://github.com/OxFrancesco/pecu
- **Frontend:** Convex static hosting
- **Convex deployment:** https://decisive-stoat-889.convex.cloud
- **Components:** @convex-dev/static-hosting, @convex-dev/rate-limiter, @photon-ai/convex, @convex-dev/auth (core, passkey, username, email)
- **Partner stack:** convex, photon, sentry, instabox
- **Convex features:** schema, indexes, queries, mutations, internal functions, actions, HTTP actions, scheduled functions, file storage, realtime subscriptions, auth, environment-backed HTTP webhooks
- **Auth:** passkeys and email links through Convex Auth
- **AI models:** deepseek/deepseek-v4.1-flash through the "latest" tag on OpenRouter
- **Started:** 2026-12-23T16:33:21Z
- **Last updated:** 2026-12-23T19:10:00Z

## Partner evidence

- **Convex:** schema, live rooms, auth, billing, build jobs, scheduled deletion, file storage and hosting (`convex/schema.ts`, `convex/room.ts`, `convex/auth.ts`, `convex/billing.ts`, `convex/apps.ts`, `convex/build.ts`, `convex/convex.config.ts`)
- **Photon:** text a request and get the link back, through the Photon component and its signed webhook (`convex/photon.ts`, `convex/texting.ts`, `convex/http.ts`)
- **Sentry:** crashes from the site, the generated apps and the build jobs (`src/main.ts`, `src/RunApp.ts`, `convex/report.ts`)
- **Instabox:** the machine that typechecks every generated app, opens it in Chromium as two guests and draws the link preview cards; the build and preview jobs call it at `INSTABOX_BUILDER_URL` (`builder/server.ts`, `builder/compile.ts`, `builder/tryout.ts`, `builder/card.ts`, `builder/setup.sh`, `convex/build.ts`, `convex/preview.ts`)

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
