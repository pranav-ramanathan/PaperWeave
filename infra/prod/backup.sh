#!/bin/sh
# Back up PaperWeave: the database, then the file store, encrypted, to the off-site bucket of
# .env (BACKUP_S3_*). Run nightly by the timer in docs/deploy-server.md; safe to run any time.
#   1. pg_dump to BACKUP_DIR/db-<time>.dump (local copies kept BACKUP_KEEP_DAYS days)
#   2. that dump to offsite:db/, and dumps there older than BACKUP_KEEP_DAYS days removed
#   3. sync the store to offsite:store/, failing rather than removing anything there, and
#      expire archives under offsite:store-deleted/ (from runs by hand) after 30 days
set -eu
cd "$(dirname "$0")"
get() { sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/[[:space:]]#.*$//; s/[[:space:]]*$//'; }
for k in BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET_KEY BACKUP_PASSPHRASE; do
  [ -n "$(get "$k")" ] || { echo "backup: $k is empty in .env" >&2; exit 1; }
done
dir=$(get BACKUP_DIR); dir=${dir:-/var/backups/paperweave}
keep=$(get BACKUP_KEEP_DAYS); keep=${keep:-30}
case "$keep" in
  0*|*[!0-9]*) echo 'backup: BACKUP_KEEP_DAYS must be a positive integer' >&2; exit 1 ;;
esac
stamp=$(date -u +%Y%m%dT%H%M%SZ)
cutoff=$(date -u -d '30 days ago' +%Y%m%d%H%M%S)
name="db-$stamp.dump"
mkdir -p "$dir"
trap 'rm -f "$dir/$name.part"' EXIT

docker compose exec -T postgres pg_dump -U paperweave -d paperweave --format custom --no-owner > "$dir/$name.part"
mv "$dir/$name.part" "$dir/$name"
echo "database: $dir/$name ($(wc -c < "$dir/$name") bytes)"

docker compose run --rm -T -e BACKUP_KEEP_DAYS="$keep" offsite '
  set -e
  name=$1
  stamp=$2
  cutoff=$3
  password=$(rclone obscure "$BACKUP_PASSPHRASE")
  export RCLONE_CONFIG_OFFSITE_PASSWORD="$password"
  rclone copy "/backup/$name" offsite:db/
  # The app never removes a stored object (only tmp/ uploads), so one missing here means the
  # store lost it: then fail, and so email the owner, and keep the off-site copy where it is.
  rclone sync store:paperweave offsite:store/ --exclude "tmp/**" --size-only --max-delete 0 \
    --backup-dir "offsite:store-deleted/$stamp"

  # Moved objects keep their original modification time. Expire whole archives by name.
  roots=$(rclone lsf offsite: --dirs-only)
  if printf "%s\n" "$roots" | grep -qx store-deleted/; then
    archives=$(rclone lsf offsite:store-deleted/ --dirs-only)
    printf "%s\n" "$archives" | while IFS= read -r archive; do
      case "$archive" in
        [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z/)
          day=${archive%%T*}
          time=${archive#*T}
          if [ "$day${time%Z/}" -lt "$cutoff" ]; then
            rclone purge "offsite:store-deleted/$archive"
          fi
          ;;
      esac
    done
  fi
  rclone delete offsite:db/ --min-age "${BACKUP_KEEP_DAYS}d"
' sh "$name" "$stamp" "$cutoff"
find "$dir" \( -name 'db-*.dump' -o -name 'pre-deploy-*.dump' \) -mtime "+$((keep - 1))" -delete
echo "backup done: $name"
