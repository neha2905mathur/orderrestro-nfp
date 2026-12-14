#!/bin/sh
# Combined OrderRestro runner for single-service free hosting.
# Backend on 127.0.0.1:4000, Next.js web on $PORT (public).
set -e
mkdir -p /tmp/or-data/uploads /tmp/or-data/state
cd /repo/apps/backend
# A migration that failed part-way leaves a row in _prisma_migrations with
# finished_at NULL, and Prisma then refuses every later deploy with P3009, so
# the container never starts again. Clear that state once and retry; if the
# retry fails too the container exits exactly as before.
if ! npx prisma migrate deploy; then
  echo "[start] prisma migrate deploy failed; clearing unfinished migrations"
  psql "$DATABASE_URL" -c "SELECT migration_name, started_at, finished_at, rolled_back_at, left(logs, 300) FROM _prisma_migrations WHERE finished_at IS NULL ORDER BY started_at DESC" || true
  for m in $(psql "$DATABASE_URL" -tAc "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL"); do
    echo "[start] marking $m rolled back"
    npx prisma migrate resolve --rolled-back "$m" || true
  done
  npx prisma migrate deploy
fi
PORT=4000 HOST=127.0.0.1 node --max-old-space-size=180 dist/src/main.js &
BACK=$!
cd /web
node --max-old-space-size=160 apps/web/server.js &
WEB=$!
wait -n $BACK $WEB
echo "A process exited; stopping the other."
kill $BACK $WEB 2>/dev/null || true
exit 1
