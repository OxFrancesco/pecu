<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logo-on-dark.svg">
    <img src="public/logo-on-light.svg" alt="Pecu" width="134">
  </picture>
</h1>

Describe an app or game for your group. Pecu writes it, tests it and gives you a link or QR code. Everyone opens it in their browser.

[Try the live demo on pecu.app](https://pecu.app). Scroll to "Send the link" and tap Pasta on either dinner bill. The other screen shows your pick and how long the update took. [Convex keeps a separate bill for each visitor](convex/demo.ts).

To make your own, choose "Split a bill" and press "Make it". After everyone picks their dishes, open "Change" and type "Add a 10% tip". The group keeps its selections.

## How Pecu builds an app

1. [Convex](convex/loop.ts) hands the build to a [Cloudflare Worker](loop/worker.ts). It runs on [Pi Durable](https://earendil.com/posts/pi-durable/), which saves each step, so a build that is interrupted continues from the last one. By default, DeepSeek Flash writes one TypeScript file using Effect UI and [Pecu's kit](runtime/pecu.ts). The [prompt](shared/guide.ts) includes the code for a [dinner bill](runtime/samples/bill.ts) and Pong.
2. The [builder on InstaBox](builder/tryout.ts) checks imports and types. It uses Chromium to check phone and foldable layouts. It tries the app as two people, then checks what a late arrival sees. For games, it plays whole matches.
3. A [model tests the app](convex/playtest.ts) by tapping, typing and dragging on both screens. Pecu asks the coding model to fix any problems and keeps the best working version it finds.
4. The app runs in a [sandboxed frame](shared/frame.ts) with no direct network access. The [parent page](src/RunApp.ts) saves shared data in [Convex](convex/room.ts). A change replaces the code and leaves the data in place.

[Sentry](src/main.ts) collects crashes from the site and generated apps, plus [build failures](convex/report.ts). See the [Build Break log](hackathon.md#partner-evidence) for each partner's code.

### Dictation and WhatsApp

You can [dictate](src/parts/Dictation.ts) a new app or a change. A [paper strip](src/strip.ts) folds as you talk. Louder [audio](src/sound.ts) makes taller folds. You can edit the words before you send them.

[Dictation](convex/dictation.ts) uses Cohere Transcribe 2 through OpenRouter, with MAI-Transcribe 2.5 as backup. If your browser lists a language outside Cohere's set, Pecu tries MAI first. DeepSeek Flash cleans up spelling and removes filler words by default.

On WhatsApp, send a photo of a receipt and ask Pecu to split it. [Photon](convex/photon.ts) delivers your messages to Convex and groups those you send close together. [Pecu](convex/texting.ts) extracts the items and prices, then replies with a link. [Meta's WhatsApp API](convex/whatsapp.ts) handles photos, voice notes and buttons. You can ask for changes in the same chat.

### Connections

Apps can [read a pasted link, search Google Maps](convex/links.ts), take [photos](runtime/photos.ts) and do things in your own accounts. The [kit](runtime/asks.ts) sends each request to the page around the app. Links, places and photos come straight back.

For Google Calendar or Google Drive, Pecu opens [its own panel](src/parts/AskSheet.ts) and does nothing until you press the button. You connect each account once, through [Composio](convex/composio.ts), and can remove it in Settings. An app's maker can also have its data fill a [Google Sheet](convex/sheets.ts). [Reminders](convex/reminders.ts) come on WhatsApp within a day, or by email.

### Templates

An app's maker can turn it into a [template](convex/templates.ts), a copy of its code with a name, a picture and a short description. Members and anything they added stay out, but text written into the app comes along. The template stays the same until its maker updates it.

People can [try it in the page](src/pages/TemplatePage.ts) and make their own copy without using credits.

Templates are public on [pecu.app/templates](https://pecu.app/templates) or open only by link. Before listing one, a model checks it for harmful content and personal details. Three reports take one down until we review it, not counting accounts newer than 3 days. Pecu comes with [six of its own](shared/templates.ts). `bun scripts/house-templates.ts` puts them on a deployment.

### Live games

The [game runtime](runtime/game.ts) simulates 60 steps per second on each phone. One phone leads the match. If it disconnects, another takes over. Convex signs a ticket for each player. A [Cloudflare Durable Object](edge/worker.js) relays [WebSocket messages](src/live.ts) between phones. In [Pong](runtime/samples/pong.ts), the phones track the ball and Convex saves the winner.

## Access and pricing

By default, people join with a passkey or an email link through [Convex Auth](convex/auth.ts). The maker can turn off "Ask people to sign in" so guests can join with just a name.

You can keep 3 apps free with no end date. Everyone gets [100 free credits a month](convex/credits.ts) to make and change apps, about 2 to 15 for a new app and 2 for a change. [Pecu deletes other apps after 7 days](convex/apps.ts) unless you keep them. To delete an app, hold its delete button. You have 48 hours to bring it back with everything in it. After that, Pecu erases it.

| [Plan](shared/plan.ts) | Monthly price |
| --- | --- |
| Pay as you go | $3.99 per app beyond 3 |
| Up to 6 apps | $9.99 |
| Up to 10 apps | $19.99 |

The limits of 6 and 10 include your 3 free apps. "Up to 6 apps" includes 500 credits a month, and "Up to 10 apps" includes 1,000. Each app above the plan limit costs $3.99 a month and adds 100 credits a month. Credits reset on the 1st of each month.

## Brand kit

[pecu.app/brandkit](https://pecu.app/brandkit) has the logos, profile pictures, banners, post images and profile texts, each for light and dark. [The script](scripts/brandkit.ts) draws the files from the [logo](shared/logo.ts) and the [sizes](shared/brandkit.ts). After changing either, run `bun run brandkit` and commit `public/brandkit`.

## Run locally

Start in a fresh checkout with Bun, Node.js, Bash and curl. The tests also need GNU `timeout` and Chromium at `/usr/bin/chromium`. The [local script](scripts/local.sh) stops if `.env.local` points to a cloud deployment.

```sh
bun install
bash scripts/local.sh
```

Open [localhost:3211](http://localhost:3211). The script starts Convex's local backend, builds the site and prepares a sample bill. You can try the two-screen demo without a Convex account. Press Ctrl+C to stop it.

App generation, email, payments and multiplayer games need [external services](#connect-external-services). You can still [run the builder checks](scripts/try.ts) on the sample bill in Chromium.

```sh
bun run try runtime/samples/bill.ts
```

### Local tests

Stop the local server, then pass [test names](e2e/) to the same script. Omit the `.ts` extension. Each command starts the backend and stops it when the tests finish.

The `loop` test opens a Chromium window for its GPU check, so on a server without a display, run Xvfb and set `DISPLAY` first.

```sh
bash scripts/local.sh landing brandkit home-extras face loop
bash scripts/local.sh sign-in free members deleted limits
bash scripts/local.sh touch touch-edges:home touch-edges:room
bash scripts/local.sh whatsapp
bash scripts/local.sh connections
bash scripts/local.sh loop-convex
bash scripts/local.sh templates
```

The [sign-in test](e2e/sign-in.ts) reads the email link from the local backend. The [WhatsApp test](e2e/whatsapp.ts) uses local stand-ins for Meta, Photon and the model. The [connections test](e2e/connections.ts) does the same for Composio, Google, Firecrawl and Context.dev. Look in `test-output/` for logs and screenshots.

These checks run without a backend. They cover the builder, model retries, game logic, UI controls and builds that are interrupted.

```sh
bun run runtime
bun e2e/builder.ts
TRYOUT_SECONDS=8 bun e2e/stuck.ts
bun e2e/bad-reply.ts
bun e2e/game.ts
bun e2e/hostile-game.ts
bun e2e/parts.ts
bun e2e/loop-durable.ts
```

## Connect external services

Use a separate checkout for a cloud deployment. Generate the runtime and the model's examples before starting Convex.

```sh
bun install
bun run runtime
bunx convex dev
```

Leave Convex running. Set `SITE_URL` on the deployment to the address people open. For local development, use `http://localhost:5180`. The passkey domain defaults to that hostname. Set `PASSKEY_DOMAIN` to override it.

In a second terminal, check that `VITE_CONVEX_URL` in `.env.local` points to the same deployment, then run `bun run dev`.

### App generation

1. Set `OPENROUTER_API_KEY` on Convex. The [defaults](convex/model.ts) are DeepSeek Flash through OpenRouter and low reasoning effort. Use `PECU_MODEL` to change the model and `PECU_THINKING` to change the effort.
2. Prepare an InstaBox machine with Bun, Chromium and systemd. Put `PECU_BUILDER_SECRET` in the machine's `/data/home/.pecu-builder.env` and set the same value on Convex. The [builder](builder/server.ts) requires at least 32 characters.
3. Copy [builder/setup.sh](builder/setup.sh) to the machine. Run `bash scripts/pack-builder.sh` in your checkout and pipe its output to `bash builder/setup.sh` on the machine. It unpacks the project, tries the sample bill and starts the service.
4. Publish port `8787` on InstaBox. Set `INSTABOX_BUILDER_URL` on Convex to the published URL.
5. Set `CONVEX_SITE` in [loop/wrangler.jsonc](loop/wrangler.jsonc) to your Convex site. Add the secrets listed there with `bunx wrangler secret put --config loop/wrangler.jsonc`, then deploy with `bunx wrangler deploy --config loop/wrangler.jsonc`.
6. On Convex, set `PECU_LOOP_SECRET` to the Worker's value and `PECU_LOOP_URL` to the Worker's URL. Without `PECU_LOOP_URL`, new builds run [inside Convex](convex/build.ts) and don't survive an interruption.

### Optional integrations

Set these variables on Convex unless a step names another service.

- For email and live games, point the [Worker](edge/worker.js) at your Convex site with `CONVEX_SITE`. Configure its `MAIL` and `LIVE` bindings. Set `PECU_EDGE_URL` to the Worker's URL and match `PECU_EDGE_SECRET` to the Worker's `EDGE_SECRET`.
- For Photon, set `PHOTON_PROJECT_ID`, `PHOTON_API_KEY` and `PHOTON_WEBHOOK_SECRET`. Point its webhook at `/api/photon/webhook` on your Convex site.
- For WhatsApp media and buttons, set `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. Point Meta at `/api/whatsapp/webhook` on the same site.
- For links, set `FIRECRAWL_API_KEY`.
- For places, set `CONTEXT_DEV_API_KEY` from [Context.dev](https://www.context.dev). Each search costs one credit. `PECU_PLACES_A_DAY` caps them, at 150 by default.
- For accounts, create a [Composio](https://composio.dev) project and set `COMPOSIO_API_KEY`. Run `bun scripts/composio-setup.ts` with the same key in your shell. Set `COMPOSIO_CALENDAR` and `COMPOSIO_DRIVE` from its output.
- For Sentry, set `SENTRY_DSN` on Convex and `VITE_SENTRY_DSN` in the frontend build environment.
- For [Stripe](convex/billing.ts), set `STRIPE_SECRET_KEY` on Convex and in your shell. Run `bun scripts/stripe-setup.ts` with the full HTTPS URL of your Convex site's `/api/stripe/webhook` as its argument. Set `STRIPE_PRICE_THREE`, `STRIPE_PRICE_SEVEN`, `STRIPE_PRICE_EXTRA` and `STRIPE_PORTAL` from the output. The [script](scripts/stripe-setup.ts) prints `STRIPE_WEBHOOK_SECRET` only when it creates the webhook.

### Tests with real services

Use a dedicated test deployment. Set `SITE` to its frontend URL and point the Convex CLI and `VITE_CONVEX_URL` at its backend. To run [internal helpers](convex/testing.ts), sign in with the CLI or set `CONVEX_DEPLOY_KEY` for the test deployment. Prepare the sample bill once with `bun scripts/pack-sample.ts`.

- `bun run e2e` builds an app, joins as two people, changes it and deletes it. It saves screenshots and a video of each phone in `test-output/e2e/`.
- `bun e2e/dictation.ts` plays recorded speech into a simulated microphone and calls the real models through OpenRouter.
- `bun e2e/smooth.ts` times the card animations as Pecu builds an app.
- `bun e2e/order.ts` checks dashboard ordering. It also runs on the local backend.
- `bun e2e/bin.ts` holds the delete button with a finger, a mouse and a keyboard. It checks which deleted apps you can bring back and for how long.
- `bun e2e/flight.ts` checks the animation from the prompt to the app's card, including when you go back or rotate the phone halfway through.
- `bun e2e/live.ts` plays Pong over the Worker. `bun e2e/line.ts` checks who can connect to a match.
- `bun e2e/hostile.ts` checks whether a generated app can reach the parent page or the network.
- `bun e2e/plan.ts` checks checkout, extra apps, plan changes and cancellation. Use Stripe test mode and set the matching `STRIPE_SECRET_KEY` in your shell.
