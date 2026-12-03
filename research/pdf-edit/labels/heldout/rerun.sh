#!/bin/sh
# Reruns the s-gate checks. Needs docker (image paperweave-tex), node >= 22.18, pdftotext.
# eval.ts always writes to ./research/pdf-edit/results (summary.json, report.md, builds/), which
# belong to another node, so the held-out run happens in a scratch working directory and only the
# two per-paper JSONs are copied back.
#   usage: sh research/pdf-edit/labels/heldout/rerun.sh [scratch-dir]
set -eu
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
W=${1:-$(mktemp -d)}
mkdir -p "$W/research/pdf-edit/labels"
cp "$REPO/research/pdf-edit/corpus.json" "$W/research/pdf-edit/"
cp "$REPO/research/pdf-edit/labels/heldout/real-acm.json" "$REPO/research/pdf-edit/labels/heldout/real-natbib.json" "$W/research/pdf-edit/labels/"
ln -sfn "$REPO/fixtures" "$W/fixtures"
(cd "$W" && node "$REPO/scripts/pdf-edit/eval.ts" --papers real-acm,real-natbib)
cp "$W/research/pdf-edit/results/real-acm.json" "$W/research/pdf-edit/results/real-natbib.json" "$REPO/research/pdf-edit/results/"
HELD_RESULTS="$W/research/pdf-edit/results" node "$REPO/research/pdf-edit/labels/heldout/analyze.ts" "$W/failures.txt" "$W/rows.json" > "$W/analysis.md"
echo "tables and per-paper layout/timing: $W/analysis.md"
echo "every non-correct point:            $W/failures.txt"
test -s "$REPO/research/pdf-edit/results/real-acm.json" && test -s "$REPO/research/pdf-edit/results/real-natbib.json" && echo "held-out results files exist"
for h in "three per-kind tables" "Wilson" "Layout diff" "Timings" "Failure classes" "Gate decision" "Production mapping"; do grep -q "$h" "$REPO/docs/pdf-edit-spike.md" && echo "doc has: $h" || { echo "doc MISSING: $h"; exit 1; }; done
