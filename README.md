# Pecu

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/logo-on-dark.svg">
  <img src="public/logo-on-light.svg" alt="Pecu" width="134">
</picture>

Pecu writes a small group app from your description in about 15 seconds. Two simulated guests test it, and everyone joins by link or QR code. People sign in with a passkey or email link by default, unless the maker turns that off so a name is enough. Free apps stay one week before Pecu deletes them. A $29.99 monthly plan keeps up to 7 apps with no end date, and each extra app is $3.99 a month.

Live at [pecu.app](https://pecu.app). Built for [Build Break](https://buildbreak.sh).

## How it works

1. **Convex** keeps the request and starts a build (`convex/build.ts`).
2. `~deepseek/deepseek-flash-latest:nitro` on OpenRouter, on low effort, writes one [Effect UI](https://github.com/Effect-TS/ui) file against our kit (`convex/model.ts`, `shared/guide.ts`, `runtime/kit.ts`). `PECU_MODEL` and `PECU_THINKING` on a deployment pick another model or effort. A second call names the app and picks its picture in about a second (`convex/naming.ts`).
3. An **InstaBox** machine checks its imports, typechecks it, turns it into a script and opens it in Chromium as two people who use it together (`builder/`). What breaks goes back to the model to fix, up to four rounds.
4. The app runs in a sandboxed frame with no network (`shared/frame.ts`). It reads and writes shared rows through the page around it, which keeps them in Convex (`src/RunApp.ts`, `convex/room.ts`).
5. A change makes a new version of the code. The rows stay, so everyone carries on where they were.
6. After a week a scheduled function deletes the app and everything in it, unless a plan keeps it (`convex/apps.ts`).

Every app has a dithered card. `shared/scene.ts` draws it in dots, `src/card.ts` moves it, `src/flight.ts` carries the prompt's words to it, and `builder/card.ts` draws it for link previews. `scripts/art.ts` builds the pictures in `public/art` from Microsoft's Fluent Emoji under the MIT license.

Accounts run on **Convex Auth** with passkeys and email links (`convex/auth.ts`). Sign-in emails go out through the worker in `edge/` as `hello@pecu.app` (`convex/mail.ts`, `shared/email.ts`). The monthly plan runs on **Stripe** (`convex/billing.ts`), with prices in `shared/plan.ts`. `scripts/stripe-setup.ts` makes the products, the billing portal and the webhook in a Stripe account.

You can also text Pecu through **Photon** (`convex/texting.ts`). **Sentry** gets crashes from the site, the generated apps and the builds, without what people typed (`src/main.ts`, `convex/report.ts`).

## Folders

| Folder | What |
|---|---|
| `src/` | The site, in Effect UI |
| `convex/` | The backend |
| `runtime/` | What every generated app is built on: the kit, the theme and the bridge to the page |
| `builder/` | The service on the InstaBox machine |
| `edge/` | The worker in front of pecu.app |
| `shared/` | The model's guide, the frame, the card, the plan prices and the words on screen |
| `scripts/` | Helper scripts for card art, Stripe setup and tests |
| `e2e/` | Browser tests on the real site, with screenshots and videos |

Colours and fonts are [tweakcn](https://tweakcn.com)'s Vercel theme. Corners, sizes and motion follow our own design rules (`runtime/theme.css`, `runtime/motion.css`).

## Run it

```sh
bun install
bunx convex dev            # makes a deployment
builder/setup.sh           # see the comment at its top
bun run dev
```

The deployment needs `OPENROUTER_API_KEY`, `INSTABOX_BUILDER_URL`, `PECU_BUILDER_SECRET` and `SITE_URL`. Pecu uses `SITE_URL` for sign-in, billing returns and texted links. `PASSKEY_DOMAIN` is optional and defaults to the domain of `SITE_URL`. `PECU_MODEL` and `PECU_THINKING` are optional and pick another model or effort.

For sign-in emails, set `PECU_EDGE_SECRET` to match the Cloudflare worker in `edge/worker.js` in front of the Convex site. For the plan, run `scripts/stripe-setup.ts` and set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PLAN`, `STRIPE_PRICE_EXTRA` and `STRIPE_PORTAL`. For crash reports and texting, set `SENTRY_DSN`, `PHOTON_PROJECT_ID`, `PHOTON_API_KEY` and `PHOTON_WEBHOOK_SECRET`.

## Tests

They use real browsers, and the ones with `SITE` use a real deployment.

| Command | What it proves |
|---|---|
| `SITE=... bun run e2e` | Makes an app, joins as two people, changes it while both are in it, deletes it |
| `SITE=... bun e2e/sign-in.ts` | Who gets into an app: passkey, email link, a name alone once allowed, and nobody else |
| `SITE=... bun e2e/plan.ts` | Pays on Stripe's test page, keeps apps, asks before the eighth, and ends the plan |
| `SITE=... bun e2e/deleted.ts` | A deleted app never comes back after a reload |
| `SITE=... bun e2e/smooth.ts` | Times every frame of the card's animations |
| `SITE=... bun e2e/hostile.ts` | A bad app can't reach the page, the network or anyone's key |
| `SITE=... bun e2e/limits.ts` | Someone with only the link can't fill the database or act as the maker |
| `bun e2e/builder.ts` | Code hidden in an app never runs while it is built |
| `bun e2e/stuck.ts` | An app that never stops doesn't hold up the others |
| `bun e2e/bad-reply.ts` | A model reply that isn't valid JSON is asked for again |
| `bun e2e/parts.ts` | The parts that move, a swipe on a sheet, and reduced motion |

`e2e/sign-in.ts` and `e2e/plan.ts` need `bun scripts/pack-sample.ts` once and the test deployment's key. `e2e/plan.ts` also needs a test-mode `STRIPE_SECRET_KEY`.
