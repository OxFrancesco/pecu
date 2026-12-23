cd "$(dirname "$0")/.."
tar cz package.json bun.lock tsconfig.json builder runtime shared public/runtime | base64 -w0
