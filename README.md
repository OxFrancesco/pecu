# Pecu

Pecu builds temporary live web apps for groups to split a dinner bill or run a padel tournament. After you describe the app on [pecu.app](https://pecu.app) or by text, an AI writes it, two simulated guests test it in a real browser, and you get a link in 30 to 70 seconds. Guests open the link with a name and no account to use it together live, and Pecu deletes the app and everything in it after 24 hours unless the maker keeps it longer, up to 14 days.

Built for [Build Break](https://buildbreak.sh).

## How it works

1. **Convex** keeps the request and starts a build (`convex/build.ts`).
2. **GPT-6.3 Astra** on low effort writes one [Effect UI](https://github.com/Effect-TS/ui) file against our kit (`shared/guide.ts`, `runtime/kit.ts`).
3. An **InstaBox** machine typechecks it, bundles it and opens it in Chromium as two people who use it together (`builder/`). What breaks goes back to the model to fix, up to four rounds.
4. The app runs in a sandboxed frame with no network (`shared/frame.ts`). It reads and writes shared rows through the page around it, which keeps them in Convex (`src/RunApp.ts`, `convex/room.ts`).
5. A change makes a new version of the code. The rows stay, so everyone carries on where they were.
6. After a day a scheduled function deletes the app and everything in it.

You can also text Pecu through **Photon** (`convex/texting.ts`). **Sentry** gets crashes from the site, the generated apps and the builds, without what people typed (`src/main.ts`, `convex/report.ts`).

## Folders

| Folder | What |
|---|---|
| `src/` | The site, in Effect UI |
| `convex/` | The backend |
| `runtime/` | What every generated app is built on: the kit, the theme and the bridge to the page |
| `builder/` | The service on the InstaBox machine |
| `edge/` | The worker in front of pecu.app |
| `shared/` | The model's guide, the frame and the words on screen |
| `e2e/` | Two people using the real site, with screenshots and videos |

Colours and fonts are [tweakcn](https://tweakcn.com)'s Vercel theme. Corners, sizes and motion follow our own design rules (`runtime/theme.css`, `runtime/motion.css`).

## Run it

```sh
bun install
bunx convex dev            # makes a deployment
builder/setup.sh           # see the comment at its top
bun run dev
```

The deployment needs `OPENROUTER_API_KEY`, `INSTABOX_BUILDER_URL`, `PECU_BUILDER_SECRET`, and for the rest `SENTRY_DSN`, `PHOTON_PROJECT_ID`, `PHOTON_API_KEY` and `PHOTON_WEBHOOK_SECRET`. `SITE_URL` is the address in the links it texts. pecu.app is `edge/worker.js` on Cloudflare, in front of the Convex site.

## Tests

They use real browsers, and the ones with `SITE` use a real deployment.

| Command | What it proves |
|---|---|
| `SITE=... bun run e2e` | Makes an app, joins as two people, changes it while both are in it, deletes it |
| `SITE=... bun e2e/hostile.ts` | A bad app can't reach the page, the network or anyone's key |
| `SITE=... bun e2e/limits.ts` | Someone with only the link can't fill the database or act as the maker |
| `bun e2e/builder.ts` | Code hidden in an app never runs while it is built |
| `bun e2e/kit.ts` | A kit that apps can't be built on is stopped before it reaches the builder, and never blamed on an app |
| `bun e2e/stuck.ts` | An app that never stops doesn't hold up the others |
| `bun e2e/parts.ts` | The parts that move, a swipe on a sheet, and reduced motion |
