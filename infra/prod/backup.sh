#!/bin/sh
# Back up PaperWeave: the database, then the file store, encrypted, to the off-site bucket of
# .env (BACKUP_S3_*). Run nightly by the timer in docs/deploy-server.md; safe to run any time.
#   1. pg_dump to BACKUP_DIR/db-<time>.dump (local copies kept BACKUP_KEEP_DAYS days)
#   2. that dump to offsite:db/, and dumps there older than BACKUP_KEEP_DAYS days removed
#   3. the store's new objects to offsite:store/. Stored objects are named by their content and
#      never change, so only new ones move (by name and size). The store is copied after the dump: whatever the
#      dump names is then in the copy. Nothing is ever removed from offsite:store/.
set -eu
cd "$(dirname "$0")"
get() { sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//'; }
for k in BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET_KEY BACKUP_PASSPHRASE; do
  [ -n "$(get "$k")" ] || { echo "backup: $k is empty in .env" >&2; exit 1; }
done
dir=$(get BACKUP_DIR); dir=${dir:-/var/backups/paperweave}
keep=$(get BACKUP_KEEP_DAYS); keep=${keep:-14}
name="db-$(date -u +%Y%m%dT%H%M%SZ).dump"
mkdir -p "$dir"

docker compose exec -T postgres pg_dump -U paperweave -d paperweave --format custom --no-owner > "$dir/$name.part"
mv "$dir/$name.part" "$dir/$name"
echo "database: $dir/$name ($(wc -c < "$dir/$name") bytes)"

docker compose run --rm -T offsite '
  set -e
  export RCLONE_CONFIG_OFFSITE_PASSWORD="$(rclone obscure "$BACKUP_PASSPHRASE")"
  rclone copy "/backup/'"$name"'" offsite:db/
  rclone delete offsite:db/ --min-age "${BACKUP_KEEP_DAYS}d"
  rclone copy store:paperweave offsite:store/ --exclude "tmp/**" --size-only
  echo "off-site: $(rclone lsf offsite:db/ | wc -l) database dumps; store: $(rclone size offsite:store/ | tr "\n" " ")"
'
find "$dir" -name 'db-*.dump' -mtime "+$keep" -delete
echo "backup done: $name"
