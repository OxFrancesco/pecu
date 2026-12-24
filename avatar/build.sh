#!/usr/bin/env bash
# Builds the avatar generator to WebAssembly and puts it in src/avatar.wasm.ts, where the site takes it from.
# Needs Blood (https://github.com/anomalyco/blood), Clang 16+ and wasm-ld: bash avatar/build.sh
set -euo pipefail
cd "$(dirname "$0")"
blood test
blood check && blood lint
out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
BLOOD_CPU=-mno-simd128 blood build avatar.fold --target wasm32-unknown-unknown --emit cdylib -o "$out/avatar.wasm"
{ echo "// Made by avatar/build.sh from avatar/fold.blood. $(blood --version | cut -d' ' -f1-2)."
  echo "export const AVATAR = \"$(base64 -w0 "$out/avatar.wasm")\""; } > ../src/avatar.wasm.ts
wc -c < "$out/avatar.wasm"
