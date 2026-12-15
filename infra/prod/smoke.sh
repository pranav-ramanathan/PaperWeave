#!/bin/sh
# Check a deployed stack end to end through Caddy (apps/sync/src/smoke.ts says what it does).
#   ./smoke.sh you@example.org   a real sign-in mail to that address; paste its link when asked
#   ./smoke.sh --mailpit         a trial stack with COMPOSE_PROFILES=testmail
set -eu
cd "$(dirname "$0")"
case "${1:-}" in
  --mailpit) exec docker compose run --rm smoke --mailpit http://mail:8025 ;;
  ?*@*) exec docker compose run --rm -it smoke --email "$1" ;;
  *) echo "usage: $0 <your email address> | --mailpit" >&2; exit 2 ;;
esac
