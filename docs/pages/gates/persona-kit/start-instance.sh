#!/bin/bash
# Start a PaperWeave instance for a gate's persona run: its own worktree, its own fresh database,
# Pages on, two build workers. Used for the G1 runs (slot B: web 3200, sync 4200).
#
# Usage:
#   SHA=<main commit to test> SLOT_WEB=3200 SLOT_SYNC=4200 DB=paperweave_gate \
#     RUN_DIR=<a folder for logs and pids, outside the repo> \
#     bash docs/pages/gates/persona-kit/start-instance.sh
#
# Before you run it (see docs/pages/gates/RUNBOOK.md):
#   - the shared Docker services are up: docker compose -f infra/compose.yaml up -d --wait
#   - both ports are free, and at least 10 GB of disk is free (df -h /)
#   - the TeX image named in env.example.sh exists (docker images)
#   - copy env.example.sh to $RUN_DIR/env.sh and fill in the secrets from apps/web/.env.local
set -euo pipefail
: "${SHA:?the main commit to test}" "${RUN_DIR:?a folder for logs, outside the repo}"
SLOT_WEB=${SLOT_WEB:-3200}
SLOT_SYNC=${SLOT_SYNC:-4200}
DB=${DB:-paperweave_gate}
REPO=$(git rev-parse --show-toplevel)
W="$REPO/.claude/worktrees/gate-instance"
mkdir -p "$RUN_DIR"
export SLOT_WEB SLOT_SYNC DB
. "$RUN_DIR/env.sh"

git -C "$REPO" fetch -q origin
git -C "$REPO" worktree add --detach "$W" "$SHA"
cd "$W"
docker exec infra-postgres-1 psql -U paperweave -d postgres -qc "drop database if exists $DB" -c "create database $DB"
pnpm install --frozen-lockfile > "$RUN_DIR/install.log" 2>&1
pnpm --filter @paperweave/server migrate > "$RUN_DIR/migrate.log" 2>&1
pnpm --filter @paperweave/web build > "$RUN_DIR/build.log" 2>&1
nohup pnpm --filter @paperweave/sync start > "$RUN_DIR/sync.log" 2>&1 & echo $! > "$RUN_DIR/sync.pid"
BUILD_WARM_DIR=/tmp/pw-gate-warm-1 nohup pnpm --filter @paperweave/workers start > "$RUN_DIR/workers.log" 2>&1 & echo $! > "$RUN_DIR/workers.pid"
BUILD_WARM_DIR=/tmp/pw-gate-warm-2 nohup pnpm --filter @paperweave/workers start > "$RUN_DIR/workers2.log" 2>&1 & echo $! > "$RUN_DIR/workers2.pid"
nohup pnpm --filter @paperweave/web exec next start -p "$SLOT_WEB" > "$RUN_DIR/web.log" 2>&1 & echo $! > "$RUN_DIR/web.pid"
for _ in $(seq 1 90); do curl -sf -o /dev/null "http://localhost:$SLOT_WEB" && break; sleep 2; done
curl -s -o /dev/null -w "web %{http_code}\n" "http://localhost:$SLOT_WEB"

# Tear down after the run:
#   for f in "$RUN_DIR"/*.pid; do pkill -P "$(cat "$f")" 2>/dev/null; kill "$(cat "$f")" 2>/dev/null; done
#   make sure nothing still listens on $SLOT_WEB or $SLOT_SYNC (kill the node processes, not only pnpm)
#   docker exec infra-postgres-1 dropdb -U paperweave --if-exists "$DB"
#   git -C "$REPO" worktree remove "$W"
