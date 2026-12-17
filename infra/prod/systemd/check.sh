#!/bin/bash
# Run from any directory. Uses temporary fixtures and never calls Docker or Resend.
set -euo pipefail
prod=$(cd "$(dirname "$0")/.." && pwd)
cd "$prod"

for script in backup.sh alert.sh disk-check.sh deploy.sh systemd/check.sh; do
  bash -n "$script"
done
if command -v shellcheck >/dev/null; then
  shellcheck backup.sh alert.sh disk-check.sh deploy.sh systemd/check.sh
else
  echo 'ShellCheck unavailable'
fi

grep -Fx 'OnFailure=paperweave-alert@%n.service' systemd/paperweave-backup.service
grep -Fx 'TimeoutStartSec=6h' systemd/paperweave-backup.service
grep -Fx 'OnCalendar=*-*-* 03:15:00 UTC' systemd/paperweave-backup.timer
grep -Fx 'Persistent=true' systemd/paperweave-backup.timer
grep -Fx 'OnCalendar=hourly' systemd/paperweave-disk-check.timer

# Exercise the real rclone sync and retention against local directories.
rclone_bin=$(command -v rclone)
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
export fixture rclone_bin
mkdir -p "$fixture/bin" "$fixture/dumps" "$fixture/live/paperweave/tmp" "$fixture/prod" "$fixture/tex" \
  "$fixture/offsite/store" "$fixture/offsite/db" \
  "$fixture/offsite/store-deleted/"{20261117T031459Z,20261117T031500Z}
cp backup.sh alert.sh disk-check.sh "$fixture/"
cp deploy.sh "$fixture/prod/"
cp ../tex/Dockerfile "$fixture/tex/"
printf 'keep me\n' > "$fixture/live/paperweave/live"
printf 'ignore me\n' > "$fixture/live/paperweave/tmp/upload"
printf 'lost from the store\n' > "$fixture/offsite/store/lost"
printf 'expire me\n' > "$fixture/offsite/store-deleted/20261117T031459Z/old"
printf 'keep me\n' > "$fixture/offsite/store-deleted/20261117T031500Z/boundary"
touch -t 202001010000 "$fixture/offsite/store/lost" "$fixture/dumps/db-old.dump" \
  "$fixture/offsite/db/db-old.dump" "$fixture/dumps/pre-deploy-old.dump"
touch "$fixture/dumps/pre-deploy-recent.dump"
cat > "$fixture/.env" <<ENV
BACKUP_DIR=$fixture/dumps
BACKUP_S3_ENDPOINT=local
BACKUP_S3_BUCKET=local
BACKUP_S3_ACCESS_KEY=test
BACKUP_S3_SECRET_KEY=test
BACKUP_PASSPHRASE=test
RESEND_API_KEY=re_test
EMAIL_FROM=PaperWeave "Ops" <alerts@example.test> # Sender
ALERT_TO=owner@example.test
ENV
cat > "$fixture/bin/date" <<'STUB'
#!/bin/sh
case "$*" in
  '-u +%Y%m%dT%H%M%SZ') echo 20261217T031500Z ;;
  '-u -d 30 days ago +%Y%m%d%H%M%S') echo 20261117031500 ;;
  '-u +%F') echo "${TODAY:-2026-12-17}" ;;
  *) exit 2 ;;
esac
STUB
cat > "$fixture/bin/docker" <<'STUB'
#!/bin/sh
set -eu
case "$*" in
  'image inspect '*) cksum < ../tex/Dockerfile | cut -d ' ' -f 1; exit ;;
  'pull paperweave-app'|'run --rm --network none '*) exit 0 ;;
  'compose ps -q postgres') exit 0 ;;
  'compose up -d --wait --remove-orphans') echo up >> "$fixture/deploy-log"; exit 0 ;;
  'compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile')
    echo reload >> "$fixture/deploy-log"
    exit "${RELOAD_STATUS:-0}"
    ;;
  'compose ps --format '*) exit 0 ;;
  'image prune -f') echo prune >> "$fixture/deploy-log"; exit 44 ;;
esac
if [ "$*" = 'compose exec -T postgres pg_dump -U paperweave -d paperweave --format custom --no-owner' ]; then
  echo 'fixture dump'
else
  [ "$1 $2 $3 $4 $5 $6 $7" = 'compose run --rm -T -e BACKUP_KEEP_DAYS=30 offsite' ]
  shift 7
  export BACKUP_KEEP_DAYS=30 BACKUP_PASSPHRASE=test
  export RCLONE_CONFIG_STORE_TYPE=alias RCLONE_CONFIG_STORE_REMOTE="$fixture/live"
  export RCLONE_CONFIG_OFFSITE_TYPE=alias RCLONE_CONFIG_OFFSITE_REMOTE="$fixture/offsite"
  exec sh -c "$@"
fi
STUB
cat > "$fixture/bin/rclone" <<'STUB'
#!/bin/bash
set -eu
if [[ $1 == sync && ${FAIL_SYNC:-0} == 1 ]]; then
  exit 42
fi
args=("${@/#\/backup\//$fixture/dumps/}")
exec "$rclone_bin" --config /dev/null "${args[@]}"
STUB
cat > "$fixture/bin/df" <<'STUB'
#!/bin/sh
set -eu
[ "$*" = '-P /' ]
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\nroot 100 %s 24 %s%% /\n' "$USED" "$USED"
STUB
cat > "$fixture/bin/curl" <<'STUB'
#!/bin/sh
set -eu
[ "$(cat)" = 'Authorization: Bearer re_test' ]
while [ "$1" != --data-binary ]; do shift; done
[ "$3" = https://api.resend.com/emails ]
printf '%s\n' "$2" > "$fixture/mail"
exit "${CURL_STATUS:-0}"
STUB
chmod +x "$fixture/bin/"*
export PATH="$fixture/bin:$PATH"
unset RESEND_API_KEY EMAIL_FROM ALERT_TO

if FAIL_SYNC=1 "$fixture/backup.sh"; then
  echo 'expected backup failure when sync fails' >&2
  exit 1
else
  test "$?" -eq 42
fi
test -e "$fixture/offsite/store-deleted/20261117T031459Z/old"
test -e "$fixture/dumps/db-old.dump"
test -e "$fixture/offsite/db/db-old.dump"

# The store lost an object the off-site copy has: the backup fails (and so alerts) and moves
# nothing out of offsite:store/, so the only copy left is not expired 30 days later.
if "$fixture/backup.sh"; then
  echo 'expected backup failure when the store lost an object' >&2
  exit 1
fi
test -e "$fixture/offsite/store/live"
test -e "$fixture/offsite/store/lost"
test ! -e "$fixture/offsite/store-deleted/20261217T031500Z"
test -e "$fixture/offsite/store-deleted/20261117T031459Z/old"

# Copied back from off-site, the next backup passes.
cp "$fixture/offsite/store/lost" "$fixture/live/paperweave/lost"
"$fixture/backup.sh"
cmp "$fixture/dumps/db-20261217T031500Z.dump" "$fixture/offsite/db/db-20261217T031500Z.dump"
test -e "$fixture/offsite/store/live"
test -e "$fixture/offsite/store/lost"
test ! -e "$fixture/offsite/store/tmp/upload"
test ! -e "$fixture/offsite/store-deleted/20261217T031500Z"
test ! -e "$fixture/offsite/store-deleted/20261117T031459Z"
test -e "$fixture/offsite/store-deleted/20261117T031500Z/boundary"
test ! -e "$fixture/dumps/db-old.dump"
test ! -e "$fixture/dumps/pre-deploy-old.dump"
test -e "$fixture/dumps/pre-deploy-recent.dump"
test ! -e "$fixture/offsite/db/db-old.dump"
echo 'Backup archive and retention passed'

USED=75 "$fixture/disk-check.sh"
test ! -e "$fixture/mail"
if USED=76 CURL_STATUS=22 "$fixture/disk-check.sh"; then
  echo 'expected disk alert failure when the HTTP request fails' >&2
  exit 1
fi
rm "$fixture/mail"
USED=76 "$fixture/disk-check.sh"
grep -qF '"from":"PaperWeave \"Ops\" <alerts@example.test>","to":["owner@example.test"]' "$fixture/mail"
grep -qF 'is 76% used' "$fixture/mail"
rm "$fixture/mail"
USED=77 "$fixture/disk-check.sh"
test ! -e "$fixture/mail"
USED=77 TODAY=2026-12-18 "$fixture/disk-check.sh"
grep -qF 'is 77% used' "$fixture/mail"
if CURL_STATUS=22 "$fixture/alert.sh" 'Backup failed' 'Check the journal.'; then
  echo 'expected alert failure when the HTTP request fails' >&2
  exit 1
fi
echo 'Disk threshold and alert passed'

cat > "$fixture/prod/.env" <<ENV
POSTGRES_PASSWORD=00000000000000000000000000000000
S3_SECRET_KEY=00000000000000000000000000000000
BETTER_AUTH_SECRET=00000000000000000000000000000000
NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=00000000000000000000000000000000
APP_DOMAIN=app.test
SYNC_DOMAIN=sync.test
FILES_DOMAIN=files.test
CADDY_TLS=internal
SMTP_URL=smtp://localhost
EMAIL_FROM=alerts@example.test
SIGNUP_ALLOW=*
WORK_DIR=$fixture/work
ENV
if RELOAD_STATUS=43 "$fixture/prod/deploy.sh" --pull; then
  echo 'expected deploy failure when Caddy reload fails' >&2
  exit 1
else
  test "$?" -eq 43
fi
printf 'up\nreload\n' | cmp - "$fixture/deploy-log"
: > "$fixture/deploy-log"
"$fixture/prod/deploy.sh" --pull
printf 'up\nreload\nprune\n' | cmp - "$fixture/deploy-log"
echo 'Deploy reload and prune passed'
