cd /data/home/work/poof
tar cz package.json bun.lock tsconfig.json builder runtime shared public/runtime | base64 -w0
