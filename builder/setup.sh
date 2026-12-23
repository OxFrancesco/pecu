#!/usr/bin/env bash
# Prepares or updates the InstaBox machine that compiles and tries out generated apps. Run from a laptop signed in to InstaBox:
#   instabox create --name pecu-builder --vcpus 2 --mem-mib 4096 --auto-suspend 15m
#   PECU_BUILDER_SECRET=... builder/setup.sh          (reads the project from stdin as a base64 tar)
#   instabox port publish pecu-builder 8787 --public  (the server refuses anything without the secret)
# The machine holds no other key: generated code runs there, in Chromium's sandbox, with the network off.
set -euo pipefail
home=/data/home/pecu
next=$home.next
rm -rf "$next"
mkdir -p "$next"
cd "$next"
base64 -d | tar xz
bun install --frozen-lockfile 2>&1 | tail -1
# A copy that can't build and use the sample app never takes over.
if ! timeout 90 bun scripts/try.ts runtime/samples/bill.ts >"$next/try.log" 2>&1 || ! grep -q "ok: true" "$next/try.log"; then
  echo "The new copy doesn't work, so the old one stays:"
  tail -12 "$next/try.log"
  exit 1
fi
sudo tee /etc/systemd/system/pecu-builder.service >/dev/null <<UNIT
[Unit]
Description=Compiles and tries out Pecu apps
After=network.target
[Service]
User=$(id -un)
WorkingDirectory=$home
EnvironmentFile=/data/home/.pecu-builder.env
ExecStart=$(command -v bun) builder/server.ts
Restart=always
RestartSec=2
KillMode=mixed
TimeoutStopSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable pecu-builder >/dev/null 2>&1
rm -rf "$home.old"
if [ -d "$home" ]; then mv "$home" "$home.old"; fi
mv "$next" "$home"
sudo systemctl restart pecu-builder
sleep 1
curl -s localhost:8787/health
