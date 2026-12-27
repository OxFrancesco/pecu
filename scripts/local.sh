#!/usr/bin/env bash
# The whole site on this machine, on Convex's own local backend: bash scripts/local.sh [test ...]
# It needs no account and uses none of the plan's limits, so this is where the browser tests belong. Without names it stays up at
# http://localhost:3211. Games between phones, writing apps, emails and paying need the services behind them, which aren't here.
# With `-- <command>` only the backend runs, for as long as that command does.
set -euo pipefail
cd "$(dirname "$0")/.."
export CONVEX_AGENT_MODE=anonymous SITE=http://localhost:3211
# Without this, taps on an emulated phone land in the wrong place. See builder/house.ts.
export CHROMIUM_ARGS="${CHROMIUM_ARGS---disable-features=IsolateSandboxedIframes}"
# A key for the cloud would send all of this there after all.
unset CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT
if [ -s .env.local ] && ! grep -qE '^CONVEX_DEPLOYMENT=(anonymous|local)' .env.local; then
  echo "This copy's .env.local belongs to a deployment in the cloud. Use another copy of the repo."; exit 1
fi
bun run runtime | tail -1
mkdir -p test-output
node_modules/.bin/convex dev --once --typecheck disable 2>&1 | tail -1
# In a group of its own: Convex's tool leaves the database it started running, and that would be in the way of the next time.
set -m
node_modules/.bin/convex dev --typecheck disable --tail-logs "${TAIL_LOGS:-disable}" > test-output/local-backend.txt 2>&1 &
backend=$!
set +m
stop() {
  kill -- -$backend 2>/dev/null || true
  for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:3210/version || return 0; sleep 0.25; done
  kill -9 -- -$backend 2>/dev/null || true
}
trap stop EXIT
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:3210/version && break; sleep 0.5; done
node_modules/.bin/convex env set SITE_URL "$SITE" > /dev/null
node_modules/.bin/convex env set PASSKEY_DOMAIN localhost > /dev/null
# Only for this machine. The line between phones in a game goes nowhere, and never to the real site.
node_modules/.bin/convex env set PECU_EDGE_SECRET "local-$RANDOM$RANDOM$RANDOM" > /dev/null
node_modules/.bin/convex env set PECU_EDGE_URL http://localhost:9 > /dev/null
set -a; . ./.env.local; set +a
if [ "${1:-}" = -- ]; then
  shift; code=0; "$@" || code=$?; exit $code
fi
node_modules/.bin/vite build 2>&1 | grep -E "built|rror" || true
node_modules/.bin/static-hosting upload 2>&1 | grep -E "complete|rror" || true
[ -s test-output/bill.json ] || bun scripts/pack-sample.ts
if [ $# = 0 ]; then echo "$SITE"; wait $backend; fi
failed=0
for test in "$@"; do
  timeout 180 bun "e2e/${test%%:*}.ts" $([[ $test == *:* ]] && echo "${test#*:}") > "test-output/local-${test/:/-}.txt" 2>&1 || failed=1
  echo "$test: $(grep -E '^(PASSED|FAILED)' "test-output/local-${test/:/-}.txt" | head -1)"
done
exit $failed
