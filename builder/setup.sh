#!/usr/bin/env bash
# Prepares the InstaBox machine that compiles and tries out generated apps. Run from a laptop signed in to InstaBox:
#   instabox create --name poof-builder --vcpus 2 --mem-mib 4096 --auto-suspend 15m
#   POOF_BUILDER_SECRET=... builder/setup.sh          (reads the project from stdin as a base64 tar)
#   instabox port publish poof-builder 8787 --public  (the server refuses anything without the secret)
# The machine holds no other key: generated code runs there, in Chromium's sandbox, with the network off.
set -euo pipefail
home=/data/home/poof
mkdir -p "$home"
cd "$home"
base64 -d | tar xz
bun install --frozen-lockfile 2>&1 | tail -1
sudo tee /etc/systemd/system/poof-builder.service >/dev/null <<UNIT
[Unit]
Description=Compiles and tries out Poof apps
After=network.target
[Service]
User=$(id -un)
WorkingDirectory=$home
EnvironmentFile=/data/home/.poof-builder.env
ExecStart=$(command -v bun) builder/server.ts
Restart=always
RestartSec=2
KillMode=mixed
TimeoutStopSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable poof-builder >/dev/null 2>&1
sudo systemctl restart poof-builder
sleep 1
curl -s localhost:8787/health
