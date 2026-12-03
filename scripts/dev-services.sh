#!/usr/bin/env bash
# Start local PostgreSQL 16 + Redis and ensure the `tadvingari` role and database exist.
# Idempotent: safe to run repeatedly. Requires root (or sudo) for `service` and `su postgres`.
set -euo pipefail

DB_NAME="${DB_NAME:-tadvingari}"
DB_USER="${DB_USER:-tadvingari}"
DB_PASSWORD="${DB_PASSWORD:-tadvingari}"

run_as_postgres() {
  if [ "$(id -u)" = "0" ]; then su postgres -c "$1"; else sudo -u postgres bash -c "$1"; fi
}

echo "▶ PostgreSQL"
if ! pg_isready -q -h localhost -p 5432 2>/dev/null; then
  if command -v service >/dev/null 2>&1; then
    ${SUDO:-} service postgresql start
  elif command -v pg_ctlcluster >/dev/null 2>&1; then
    ${SUDO:-} pg_ctlcluster 16 main start
  else
    echo "  cannot start PostgreSQL automatically; start it manually" >&2
    exit 1
  fi
  for _ in $(seq 1 30); do pg_isready -q -h localhost -p 5432 && break; sleep 0.5; done
fi
pg_isready -h localhost -p 5432

# Role: CREATEDB is needed by test helpers that create throwaway databases.
run_as_postgres "psql -v ON_ERROR_STOP=1 -q -d postgres" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}' CREATEDB;
  ELSE
    ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASSWORD}' CREATEDB;
  END IF;
END
\$\$;
SQL
if ! run_as_postgres "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'\" -d postgres" | grep -q 1; then
  run_as_postgres "createdb -O ${DB_USER} ${DB_NAME}"
  echo "  created database ${DB_NAME}"
fi
echo "  postgres://${DB_USER}:***@localhost:5432/${DB_NAME} ready"

echo "▶ Redis"
if ! redis-cli -h localhost -p 6379 ping >/dev/null 2>&1; then
  redis-server --daemonize yes --save "" --appendonly no >/dev/null
  for _ in $(seq 1 30); do redis-cli ping >/dev/null 2>&1 && break; sleep 0.2; done
fi
echo "  redis://localhost:6379 $(redis-cli ping)"

echo "✔ services ready. Next: pnpm db:migrate && pnpm db:seed"
