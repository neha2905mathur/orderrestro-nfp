#!/bin/sh
# Combined OrderRestro runner for single-service free hosting.
# Backend on 127.0.0.1:4000, Next.js web on $PORT (public).
set -e
mkdir -p /tmp/or-data/uploads /tmp/or-data/state
cd /repo/apps/backend
npx prisma migrate deploy
PORT=4000 HOST=127.0.0.1 node --max-old-space-size=180 dist/src/main.js &
BACK=$!
cd /web
node --max-old-space-size=160 apps/web/server.js &
WEB=$!
wait -n $BACK $WEB
echo "A process exited; stopping the other."
kill $BACK $WEB 2>/dev/null || true
exit 1
