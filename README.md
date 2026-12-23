# Poof

Describe a small app you need with other people, get a link, share it. A day later it's gone.

Someone says "padel tournament, 8 of us, random pairs, live ranking". A minute later there's a working app on everyone's phone, with shared live data. The maker can change it by saying what should change, while people are using it, and nobody loses what they added.

Built for [Build Break](https://buildbreak.sh).

## How it works

1. **Convex** keeps the request and starts a build (`convex/build.ts`).
2. **GPT-6.3 Astra** on low effort writes one [Effect UI](https://github.com/Effect-TS/ui) file against our kit (`shared/guide.ts`, `runtime/kit.ts`).
3. An **InstaBox** machine typechecks it, bundles it and opens it in Chromium as two people who use it together (`builder/`). What breaks goes back to the model to fix, up to four rounds.
4. The app runs in a sandboxed frame with no network (`shared/frame.ts`). It reads and writes shared rows through the page around it, which keeps them in Convex (`src/RunApp.ts`, `convex/room.ts`).
5. A change makes a new version of the code. The rows stay, so everyone carries on where they were.
6. After a day a scheduled function deletes the app and everything in it.

You can also text Poof through **Photon** (`convex/texting.ts`). **Sentry** gets crashes from the site, the generated apps and the builds, without what people typed (`src/main.ts`, `convex/report.ts`).

## Folders

| Folder | What |
|---|---|
| `src/` | The site, in Effect UI |
| `convex/` | The backend |
| `runtime/` | What every generated app is built on: the kit, the theme and the bridge to the page |
| `builder/` | The service on the InstaBox machine |
| `shared/` | The model's guide, the frame and the words on screen |
| `e2e/` | Two people using the real site, with screenshots and videos |

Colours and fonts are [tweakcn](https://tweakcn.com)'s Vercel theme.

## Run it

```sh
bun install
bunx convex dev            # makes a deployment
builder/setup.sh           # see the comment at its top
bun run dev
```

The deployment needs `OPENROUTER_API_KEY`, `INSTABOX_BUILDER_URL`, `POOF_BUILDER_SECRET`, and for the rest `SENTRY_DSN`, `PHOTON_PROJECT_ID`, `PHOTON_API_KEY` and `PHOTON_WEBHOOK_SECRET`.

`SITE=https://... bun run e2e` makes an app, joins as two people, changes it and deletes it.
