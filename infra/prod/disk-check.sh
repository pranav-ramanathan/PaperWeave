#!/bin/sh
set -eu

usage=$(LC_ALL=C df -P /)
used=$(printf '%s\n' "$usage" | awk 'NR == 2 {sub(/%$/, "", $5); print $5}')
case "$used" in
  ''|*[!0-9]*) echo 'disk check: could not read root filesystem usage' >&2; exit 1 ;;
esac
echo "disk check: / is ${used}% used"
if [ "$used" -gt 75 ]; then
  cd "$(dirname "$0")"
  today=$(date -u +%F)
  stamp=.disk-alert-day
  if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$today" ]; then
    exit 0
  fi
  ./alert.sh "PaperWeave disk usage is high on $(hostname)" \
    "The root filesystem (/) is ${used}% used. The alert threshold is 75%."
  printf '%s\n' "$today" > "$stamp"
fi
