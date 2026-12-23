cd /data/home/work/poof
set -a; . ./.env.local; set +a
timeout 50 bun e2e/phone.ts "$1"
