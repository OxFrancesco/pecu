cd /data/home/work/poof
export SITE=https://fiery-wombat-605.convex.site
setsid nohup bun e2e/two-people.ts "$@" > test-output/e2e.log 2>&1 < /dev/null &
sleep 1; echo started
