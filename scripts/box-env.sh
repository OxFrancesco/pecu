# Reads NAME=value lines from stdin and sets them on the Convex deployment. Values are never printed.
cd /data/home/work/poof
set -a; . ./.env.local; set +a
while IFS= read -r line; do
  name="${line%%=*}"
  printf '%s' "${line#*=}" | timeout 25 bunx convex env set "$name" >/dev/null 2>&1 && echo "set $name" || echo "FAILED $name"
done
bunx convex env list 2>/dev/null | cut -d= -f1
