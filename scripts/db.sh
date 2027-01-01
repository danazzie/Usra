#!/usr/bin/env bash
# Local PostgreSQL for the Usra MVP. Everything lives in .localdb/ (git-ignored).
#   scripts/db.sh setup   create the database, apply migrations, seed the demo family
#   scripts/db.sh start | stop | status
#   scripts/db.sh reset   drop and rebuild the database (the demo family starts over; uploads are deleted)
#   scripts/db.sh psql    open psql as the admin
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH" LC_ALL=C
DIR="$ROOT/.localdb"; DATA="$DIR/data"; SOCK="$DIR/sock"; DB="${USRA_DB:-usra}"   # USRA_DB: a scratch copy, for checks
export PGHOST="$SOCK" PGUSER=postgres PGPORT=5433 PGOPTIONS="-c client_min_messages=warning"

start() {
  if pg_ctl -D "$DATA" status >/dev/null 2>&1; then return; fi
  mkdir -p "$SOCK"
  pg_ctl -D "$DATA" -l "$DIR/postgres.log" -w \
    -o "-k '$SOCK' -p $PGPORT -c listen_addresses=''" start >/dev/null
  echo "database running (socket $SOCK, port $PGPORT)"
}

migrate() {
  for f in "$ROOT"/db/migrations/*.sql; do
    name="$(basename "$f")"
    if [[ "$name" == 0002_vector.sql ]] && ! psql -XAtq -d "$DB" -c "select 1 from pg_available_extensions where name='vector'" | grep -q 1; then
      echo "skip $name (pgvector not installed; search uses full text)"; continue
    fi
    psql -XAtq -d "$DB" -c "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz default now())"
    if psql -XAtq -d "$DB" -c "select 1 from public.schema_migrations where name='$name'" | grep -q 1; then continue; fi
    psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$f" >/dev/null
    psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('$name')"
    echo "applied $name"
  done
}

roles() {
  # Login roles for the server, on the local socket only (trust). In the cloud
  # they get passwords from the secret store.
  psql -Xq -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_api')   THEN CREATE ROLE usra_api LOGIN IN ROLE usra_app; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'usra_agent') THEN CREATE ROLE usra_agent LOGIN IN ROLE usra_worker; END IF;
END $$;
SQL
}

seed() {
  psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_family.sql" >/dev/null \
    && psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_history.sql" >/dev/null \
    && psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_actions.sql" >/dev/null \
    && psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_guidance.sql" >/dev/null && echo "seeded the demo family"
  seed_more; seed_stories; seed_agent_stories
}

seed_more() {
  # Layla and the fuller histories. Not in the eval copy, so eval scores stay comparable with saved runs.
  if [[ "$DB" == usra_eval ]]; then return; fi
  if psql -XAtq -d "$DB" -c "select 1 from public.schema_migrations where name='seed_more'" | grep -q 1; then return; fi
  psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_more.sql" >/dev/null
  psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('seed_more')"
  echo "added Layla and more demo entries"
}

seed_stories() {
  # Examples for the stories of migration 0013. Not in the eval copy either.
  if [[ "$DB" == usra_eval ]]; then return; fi
  if psql -XAtq -d "$DB" -c "select 1 from public.schema_migrations where name='seed_stories'" | grep -q 1; then return; fi
  psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_stories.sql" >/dev/null
  psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('seed_stories')"
  echo "added bookings, questions and orders to try"
}

seed_agent_stories() {
  # Examples for the stories of migration 0014. Not in the eval copy either.
  if [[ "$DB" == usra_eval ]]; then return; fi
  if psql -XAtq -d "$DB" -c "select 1 from public.schema_migrations where name='seed_agent_stories'" | grep -q 1; then return; fi
  psql -Xq -v ON_ERROR_STOP=1 -d "$DB" -f "$ROOT/db/seed/demo_agent_stories.sql" >/dev/null
  psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('seed_agent_stories')"
  echo "added approvals, repeat orders and a request for help to try"
}

seed_documents() {
  # Letters and reports, filed and waiting (server/src/demo-documents.ts). Not in the eval copy either.
  if [[ "$DB" == usra_eval ]]; then return; fi
  (cd "$ROOT/server" && USRA_DB="$DB" LANGSMITH_TRACING=false npx tsx src/demo-documents-cli.ts)
}

case "${1:-}" in
  setup)
    if [[ ! -f "$DATA/PG_VERSION" ]]; then
      mkdir -p "$DIR"; initdb -D "$DATA" -U postgres -A trust --locale=C -E UTF8 >/dev/null
    fi
    start
    psql -XAtq -d postgres -c "select 1 from pg_database where datname='$DB'" | grep -q 1 || createdb "$DB"
    migrate; roles
    if ! psql -XAtq -d "$DB" -c "select 1 from public.schema_migrations where name='seed'" | grep -q 1; then
      seed; psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('seed')"
    fi
    seed_more; seed_stories; seed_agent_stories; seed_documents ;;
  start) start ;;
  stop) pg_ctl -D "$DATA" -m fast stop ;;
  status) pg_ctl -D "$DATA" status ;;
  reset)
    # --force ends open connections (the running server reconnects on its next request).
    start; dropdb --if-exists --force "$DB"; createdb "$DB"; migrate; roles; seed
    psql -XAtq -d "$DB" -c "insert into public.schema_migrations (name) values ('seed')"
    if [[ "$DB" == usra ]]; then rm -rf "$ROOT/server/storage"; fi
    seed_documents ;;
  psql) start; exec psql -X -d "$DB" ;;
  *) sed -n '2,7p' "$0"; exit 1 ;;
esac
