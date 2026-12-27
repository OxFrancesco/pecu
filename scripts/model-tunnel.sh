#!/usr/bin/env bash
# Makes scripts/model-proxy.ts on this machine reachable from an InstaBox machine, until Ctrl-C: bash scripts/model-tunnel.sh <machine> [port]
# InstaBox's own gateway refuses reverse tunnels, so this one goes through it to the SSH server on the machine itself.
set -euo pipefail
box=$1 port=${2:-8790}
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
key=$(instabox ssh-config "$box" --json | bun -e 'console.log(JSON.parse(await Bun.stdin.text()).config.match(/IdentityFile (.+)/)[1])')
instabox exec "$box" -- bash -c "umask 077; mkdir -p ~/.ssh; grep -qF '$(cat "$key.pub")' ~/.ssh/authorized_keys 2>/dev/null || echo '$(cat "$key.pub")' >> ~/.ssh/authorized_keys"
user=$(instabox exec "$box" -- whoami)
while true; do
  # Its certificate lasts an hour, so each connection starts with a new one.
  instabox ssh-config "$box" > "$dir/gateway"
  # Compressed: a request carries pictures and a lot of text, and this machine may have a slow line.
  ssh -N -C -i "$key" -o IdentitiesOnly=yes -o "ProxyCommand=ssh -F $dir/gateway -W 127.0.0.1:22 instabox-$box" -o "UserKnownHostsFile=$dir/known" -o StrictHostKeyChecking=accept-new \
    -o LogLevel=ERROR -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -R "127.0.0.1:$port:127.0.0.1:$port" "$user@$box" || true
  echo "The tunnel ended at $(date +%T), so it starts again"; sleep 3
done
