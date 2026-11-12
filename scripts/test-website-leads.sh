#!/usr/bin/env bash
set -euo pipefail

if ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  echo "PostgreSQL test binaries are required for the isolated website lead suite." >&2
  exit 1
fi

root="$(mktemp -d /tmp/nextform-website-lead-test.XXXXXX)"
socket_dir="$root/socket"
mkdir -p "$socket_dir"
chmod 700 "$root" "$socket_dir"
port=55432
started=0

cleanup() {
  if [ "$started" -eq 1 ]; then
    pg_ctl -D "$root/data" stop -m fast >/dev/null 2>&1 || true
  fi
  rm -rf "$root"
}
trap cleanup EXIT

initdb -D "$root/data" --no-locale --encoding=UTF8 --auth=trust >/dev/null
pg_ctl -D "$root/data" \
  -o "-k $socket_dir -p $port -c listen_addresses=''" \
  -l "$root/postgres.log" start >/dev/null
started=1

createdb -h "$socket_dir" -p "$port" -U "$(id -un)" nextform_test
export DATABASE_URL="postgresql://$(id -un)@localhost:$port/nextform_test?host=$socket_dir"

# This database is temporary and isolated from both the Replit development
# database and production. Push the current schema only into this test cluster.
pnpm --filter @workspace/db run push
pnpm --filter @workspace/scripts exec tsx ../artifacts/api-server/tests/website-leads.test.ts
