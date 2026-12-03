# Held-out hand labels (s-gate only)

`real-acm.json` (28 clicks) and `real-natbib.json` (49 clicks): hand-labelled clicks on the two held-out papers, in the format of `../README.md`. Only the evaluator node may read these papers.

- `gen.mjs`: the labels as written by hand (source text of each piece, the word to click) plus mechanical lookups (byte offsets, `pdftotext -bbox` word boxes). No parser, SyncTeX or resolver. `node gen.mjs <repo> <builds dir> <out dir>`.
- `analyze.ts`: read-only analysis behind `docs/pdf-edit-spike.md` (tables, strict layout comparison, marker points on the plain build, simple marker-map lookup).
- `rerun.sh`: runs `eval.ts` on the held-out papers in a scratch directory, copies the two per-paper results into `research/pdf-edit/results/`, runs `analyze.ts` and checks the report's sections.

Results and judgement calls are in `docs/pdf-edit-spike.md`.
