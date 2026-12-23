cd /data/home/work/poof
export SITE=https://fiery-wombat-605.convex.site
set -a; . ./.env.local; set +a
( timeout 55 bun e2e/hostile.ts 2>&1 | sed 's/^/HOSTILE /' ) &
( timeout 55 bun e2e/limits.ts 2>&1 | sed 's/^/LIMITS  /' ) &
wait
