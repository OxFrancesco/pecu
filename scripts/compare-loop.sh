#!/usr/bin/env bash
# Runs the worker in loop/ on this machine for scripts/compare.ts, which says where everything is: PECU_LOOP_START='bash scripts/compare-loop.sh'
set -euo pipefail
vars=()
for name in CONVEX_SITE INSTABOX_BUILDER_URL PECU_BUILDER_SECRET PECU_LOOP_SECRET PECU_MODEL_HOST OPENROUTER_API_KEY; do vars+=(--var "$name:${!name}"); done
# These stay visible to other programs on this machine, so the key may not be a real one.
case $OPENROUTER_API_KEY in sk-*) echo "Use scripts/model-proxy.ts instead of the key itself"; exit 1;; esac
export CI=1 WRANGLER_SEND_METRICS=false
exec node node_modules/wrangler/bin/wrangler.js dev --config loop/wrangler.jsonc --ip 127.0.0.1 --port "${PECU_LOOP_URL##*:}" --inspector-port 0 \
  --persist-to test-output/compare-loop-state --show-interactive-dev-session=false "${vars[@]}" --var PECU_ENV:test
