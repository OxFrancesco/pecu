# Puts the backend and the site on the development deployment.
cd /data/home/work/poof
for p in scripts/patch*.py; do [ -f "$p" ] && python3 "$p" && rm "$p"; done
set -a; . ./.env.local; set +a
bun run runtime
( timeout 50 bunx tsc --noEmit -p tsconfig.json 2>&1 | cut -c1-400 | head -20 ) &
( timeout 50 bunx vite build 2>&1 | tail -1 ) &
( timeout 50 bunx convex dev --once --typecheck disable 2>&1 | tail -1 | cut -c1-300 ) &
wait
timeout 50 bunx static-hosting upload 2>&1 | grep -E "complete|rror" | head -5
