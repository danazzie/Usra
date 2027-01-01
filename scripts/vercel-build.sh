#!/usr/bin/env bash
# What Vercel runs on every push (vercel.json). It writes the Build Output API layout:
#   .vercel/output/static/             the app's web version (Expo), at /
#   .vercel/output/static/prototype/   the clickable prototype, at /prototype
#   .vercel/output/functions/api.func  the server (Hono), at /api
# Before building it applies new migrations to the database in DATABASE_URL (Neon).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/.vercel/output"
rm -rf "$OUT"; mkdir -p "$OUT/static" "$OUT/functions/api.func"

echo "== migrations"
npm --prefix "$ROOT/server" run --silent db:migrate

echo "== app (web)"
(cd "$ROOT/mobile" && EXPO_PUBLIC_API_URL=/api npx expo export --platform web --output-dir "$OUT/static")

echo "== prototype"
mkdir -p "$OUT/static/prototype" && cp "$ROOT/prototype/index.html" "$OUT/static/prototype/index.html"

echo "== server"
# One file. The local embedding model is left out (USRA_EMBEDDINGS=off in Vercel): with its
# runtime it would not fit in a function, and search falls back to keywords.
"$ROOT/server/node_modules/.bin/esbuild" "$ROOT/server/src/vercel.ts" --bundle --platform=node --format=esm --target=node24 \
  --outfile="$OUT/functions/api.func/index.mjs" \
  --external:@huggingface/transformers --external:onnxruntime-node --external:sharp --external:pg-native \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" \
  --log-level=warning
# sharp draws the demo's document photos (server/src/photos). It is native code, so its files go beside the bundle.
mkdir -p "$OUT/functions/api.func/node_modules/@img"
for m in sharp semver detect-libc @img/colour $(cd "$ROOT/server/node_modules" && ls -d @img/sharp-linux-x64 @img/sharp-libvips-linux-x64 2>/dev/null); do
  cp -RL "$ROOT/server/node_modules/$m" "$OUT/functions/api.func/node_modules/$m"
done
# Stop the deploy if it can't draw from there, rather than find out at night.
(cd "$OUT/functions/api.func" && node --input-type=module -e "
  const { default: sharp } = await import('sharp');
  const svg = Buffer.from('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"8\" height=\"8\"><path d=\"M0 0L8 8\" stroke=\"red\"/></svg>');
  console.log('sharp draws:', (await sharp(svg).jpeg().toBuffer()).length, 'bytes');")
# The seed files, for the daily refresh of the demo family (server/src/demo-refresh.ts).
mkdir -p "$OUT/functions/api.func/db" && cp -R "$ROOT/db/seed" "$OUT/functions/api.func/db/seed"
cat > "$OUT/functions/api.func/.vc-config.json" <<'JSON'
{ "runtime": "nodejs24.x", "handler": "index.mjs", "launcherType": "Nodejs", "maxDuration": 120 }
JSON

# The cron runs on production only, just after midnight in Qatar (21:05 UTC; any time in that hour on
# the Hobby plan). Vercel sends CRON_SECRET with it; without that setting the address is switched off.
cat > "$OUT/config.json" <<'JSON'
{
  "version": 3,
  "crons": [{ "path": "/api/cron/demo-refresh", "schedule": "5 21 * * *" }],
  "routes": [
    { "src": "^/api(/.*)?$", "dest": "/api" },
    { "src": "^/prototype/?$", "dest": "/prototype/index.html" },
    { "handle": "filesystem" },
    { "src": "^/(.*)$", "dest": "/index.html" }
  ]
}
JSON
echo "== done: $(du -sh "$OUT/functions/api.func" | cut -f1) function, $(du -sh "$OUT/static" | cut -f1) static"
