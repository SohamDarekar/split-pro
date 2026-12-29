#!/usr/bin/env bash
# Checks on a restored copy that upgrading the database changes nobody's balance.
#
# Usage: bash scripts/check-upgrade-data.sh path/to/backup [--keep]
#
# The backup is a pg_dump file from before the upgrade: custom format or plain SQL, optionally
# gzipped. It is only read. The script restores it into a new throwaway PostgreSQL container on this
# computer, records the data, applies this checkout's migrations and compares. It takes a file and
# never a database address, so it cannot reach the production database. The app is never started, so
# nobody is sent a reminder.
#
# The container and the recorded data are deleted at the end. --keep keeps the recorded data, which
# includes private information, to look into a difference.
#
# Needs Docker and `pnpm install`. Set POSTGRES_IMAGE if the backup comes from a newer PostgreSQL.
set -euo pipefail

fail() {
  printf '%s\n' "$1" >&2
  exit 2
}

backup="${1:-}"
[[ -f "$backup" ]] || fail 'Usage: bash scripts/check-upgrade-data.sh path/to/backup [--keep]'
[[ -z "${2:-}" || '--keep' == "$2" ]] || fail "Unknown option: $2"
backup="$(realpath "$backup")"
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ -x node_modules/.bin/prisma ]] || fail 'Run pnpm install first.'

image="${POSTGRES_IMAGE:-ossapps/postgres:17.7-trixie}"
container="splitpro-upgrade-check-$$"
password="$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
umask 077
work="$(mktemp -d)"

cleanup() {
  docker rm -f -v "$container" >/dev/null 2>&1 || true
  if [[ '--keep' == "$1" ]]; then
    printf 'Recorded data kept in %s. It is private: delete it when you are done.\n' "$work"
  else
    rm -rf "$work"
  fi
}
trap 'cleanup "${2:-}"' EXIT

# Restored recurring expenses must not run here, or they would add expenses during the check
docker run -d --name "$container" -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB=splitpro_check "$image" postgres \
  -c shared_preload_libraries=pg_cron -c cron.database_name=splitpro_check \
  -c cron.timezone="${RECURRENCE_TIME_ZONE:-UTC}" -c cron.launch_active_jobs=off >/dev/null

sql() {
  docker exec -i "$container" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d splitpro_check -At "$@"
}

# The image restarts PostgreSQL once while setting up; only the final server listens on TCP
ready=''
for _ in $(seq 60); do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres -d splitpro_check; then
    ready=yes
    break
  fi
  sleep 1
done
[[ -n "$ready" ]] || fail 'The temporary database did not start.'

printf 'Restoring the backup into a temporary database...\n'
if gzip -t "$backup" 2>/dev/null; then
  gzip -dc "$backup" >"$work/backup"
else
  cp "$backup" "$work/backup"
fi
if [[ 'PGDMP' == "$(head -c 5 "$work/backup")" ]]; then
  docker exec -i "$container" pg_restore --no-owner --no-privileges -U postgres \
    -d splitpro_check <"$work/backup" >"$work/restore.log" 2>&1 || true
else
  if grep -q '^\\connect ' "$work/backup"; then
    fail 'This looks like pg_dumpall output or a dump made with --create. Use plain pg_dump.'
  fi
  # Plain SQL names the owner of every table, so those roles have to exist
  { grep -oE 'OWNER TO [^;]+;$' "$work/backup" || true; } | sed -E 's/^OWNER TO (.*);$/\1/' |
    sort -u | while read -r role; do
    [[ 'postgres' == "$role" ]] || sql -c "CREATE ROLE $role" </dev/null
  done
  docker exec -i "$container" psql -X -q -U postgres -d splitpro_check \
    <"$work/backup" >"$work/restore.log" 2>&1 || true
fi
if grep -iE '(^|[^a-z])error:' "$work/restore.log" >"$work/restore.errors"; then
  head -5 "$work/restore.errors" >&2
  fail 'The backup did not restore cleanly, so there is nothing reliable to compare.'
fi
[[ '0' != "$(sql -c 'SELECT count(*) FROM "User"')" ]] || fail 'The backup holds no users.'

# Every column that exists before the upgrade, so new columns are not reported as differences
sql -F $'\t' -c "
  SELECT c.table_name,
    string_agg(format('%I', c.column_name), ', ' ORDER BY c.ordinal_position)
  FROM information_schema.columns c
  JOIN information_schema.tables t USING (table_schema, table_name)
  WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    AND c.table_name <> '_prisma_migrations'
  GROUP BY 1 ORDER BY 1" >"$work/tables"

record() {
  local out="$work/$1" table columns
  mkdir -p "$out/table"
  while IFS=$'\t' read -r table columns; do
    sql -c "COPY (SELECT $columns FROM \"$table\") TO STDOUT" </dev/null |
      LC_ALL=C sort >"$out/table/$table"
  done <"$work/tables"
  sql -F ' ' </dev/null >"$out/balances" -c "
    SELECT \"userId\", \"friendId\", coalesce(\"groupId\"::text, '-'), currency, amount
    FROM \"BalanceView\" ORDER BY 1, 2, 3, 4"
  sql -F ' ' </dev/null >"$out/friend-totals" -c "
    SELECT \"userId\", \"friendId\", currency, sum(amount)
    FROM \"BalanceView\" GROUP BY 1, 2, 3 ORDER BY 1, 2, 3"
  sql -F ' ' </dev/null >"$out/unsettled-debts" -c "
    SELECT p.\"userId\", e.\"paidBy\", coalesce(e.\"groupId\"::text, '-'), e.currency, sum(p.amount)
    FROM \"ExpenseParticipant\" p JOIN \"Expense\" e ON e.id = p.\"expenseId\"
    WHERE p.\"settledAt\" IS NULL AND e.\"deletedAt\" IS NULL AND p.\"userId\" <> e.\"paidBy\"
    GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4"
  sql -F ' ' </dev/null >"$out/paid-shares" -c "
    SELECT \"expenseId\", \"userId\", \"settledAt\" FROM \"ExpenseParticipant\"
    WHERE \"settledAt\" IS NOT NULL ORDER BY 1, 2"
  sql -F ' | ' </dev/null >"$out/schedules" -c 'SELECT jobid, schedule FROM cron.job ORDER BY 1'
}

printf 'Recording every balance and row...\n'
record before
printf 'Applying the migrations...\n'
port="$(docker port "$container" 5432/tcp | head -1 | sed 's/.*://')"
DATABASE_URL="postgresql://postgres:$password@127.0.0.1:$port/splitpro_check" \
  node_modules/.bin/prisma migrate deploy >"$work/migrate.log" 2>&1 || {
  tail -20 "$work/migrate.log" >&2
  fail 'The migrations failed.'
}
sql -c "SELECT '  applied ' || migration_name FROM _prisma_migrations
  WHERE started_at > now() - interval '10 minutes' ORDER BY started_at"
record after

different=0
compare() {
  local label="$1" file="$2"
  if cmp -s "$work/before/$file" "$work/after/$file"; then
    printf '  same       %-34s %8s rows\n' "$label" "$(wc -l <"$work/after/$file")"
  else
    different=1
    printf '  DIFFERENT  %-34s %8s lines differ\n' "$label" \
      "$(diff "$work/before/$file" "$work/after/$file" | grep -c '^[<>]')"
  fi
}

printf '\nBalances\n'
compare 'per friend, group and currency' balances
compare 'per friend and currency' friend-totals
compare 'unsettled expense shares' unsettled-debts
compare 'paid shares and when paid' paid-shares
printf '\nEvery row of every table\n'
while IFS=$'\t' read -r table _; do
  compare "$table" "table/$table"
done <"$work/tables"

if ! cmp -s "$work/before/schedules" "$work/after/schedules"; then
  printf '\nRecurring expenses, before in UTC and after in %s. Check each day:\n' "${RECURRENCE_TIME_ZONE:-UTC}"
  diff "$work/before/schedules" "$work/after/schedules" | grep '^[<>]' |
    sed 's/^</  before/; s/^>/  after /' || true
fi

if ((different)); then
  printf '\nFAILED: the upgrade changed data. Do not deploy.\n'
  exit 1
fi
printf '\nPASSED: every balance, share and row is identical after the upgrade.\n'
