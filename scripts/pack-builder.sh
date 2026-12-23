cd "$(dirname "$0")/.."
tar cz package.json bun.lock tsconfig.json scripts/try.ts builder runtime shared public/runtime public/art | base64 -w0
