#!/bin/sh
# Restore PaperWeave from the off-site backup into a stack that has no data yet: a new server, or
# this one after `docker compose down -v`. Needs the .env the backup was made with (above all
# BACKUP_PASSPHRASE, S3_* and the BACKUP_S3_* lines).
#   ./restore.sh            the newest database dump
#   ./restore.sh db-<time>.dump
# It starts only Postgres and the store, loads the dump, copies the store back, checks that every
# object the database names is there and intact (check-blobs), and then starts everything.
set -eu
cd "$(dirname "$0")"
get() { sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//'; }
dir=$(get BACKUP_DIR); dir=${dir:-/var/backups/paperweave}
mkdir -p "$dir/restore"

docker compose up -d --wait postgres s3
tables=$(docker compose exec -T postgres psql -U paperweave -d paperweave -tAc \
  "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$tables" != 0 ]; then
  echo "restore: the database is not empty ($tables tables). Restore only into a new stack." >&2
  exit 1
fi

name=${1:-}
docker compose run --rm -T offsite '
  set -e
  export RCLONE_CONFIG_OFFSITE_PASSWORD="$(rclone obscure "$BACKUP_PASSPHRASE")"
  name="'"$name"'"
  [ -n "$name" ] || name=$(rclone lsf offsite:db/ | sort | tail -n 1)
  [ -n "$name" ] || { echo "restore: no database dump off-site" >&2; exit 1; }
  rm -f /backup/restore/*.dump
  rclone copy "offsite:db/$name" /backup/restore/
  echo "database dump: $name"
  rclone copy offsite:store/ store:paperweave --size-only
  echo "store: $(rclone size store:paperweave | tr "\n" " ")"
'
dump=$(ls "$dir"/restore/*.dump)
docker compose exec -T postgres pg_restore -U paperweave -d paperweave --no-owner --exit-on-error < "$dump"
echo "database restored from $dump"

# The schema may be older than the code: bring it forward, then check the store against it.
docker compose run --rm --no-deps migrate
docker compose run --rm --no-deps migrate node packages/server/src/check-blobs-cli.ts

docker compose up -d --wait
echo "restored. Check it: $(pwd)/smoke.sh <your email address>"
