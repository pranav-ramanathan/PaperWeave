# Pages restart ledger · 12 December 2026

Read [the round brief](FEEL-ROUND.md). Fetch main and check open PRs first.
Main at this checkpoint is `579fec6b`. #580 and #581 landed, required checks
passed and the paper showed no regression. The overlap notice was sent.

## First task · fast feedback

Fetch `pages/test-speed` at `5740f36c` (same tree as local `1581c517`).
Independent review cleared all six files. Run from that tree with Node 24.
These commands need no browser, app server, database or TeX.

```bash
node scripts/pages/watch-check.ts apps/web/lib/pages/keys.fixture.ts apps/web/lib/pages/selection.ts
pnpm exec vitest run apps/web/lib/pages/keys.test.ts scripts/pages/watch-check.test.ts --bail=1 --retry=0
```

Stop the watcher before the second command. Run `pnpm test:pages` for the
editor, layout and Pages scripts. It passed 1,007 tests across 64 files in
23.6 seconds including startup, without services or a browser.
Use Vitest watch for transitive
imports. All 100 alternating broken and fixed saves gave the expected result.
Median latency was 2.87 ms and p95 was 4.41 ms for the shared caret assertion.
All 16 focused tests, type checks, lint and formatting passed. A save and undo
during an async check reproduced a stale result on the earlier watcher.
Keep real browser checks for selection, hit testing and page geometry.

Next check for an exact-head paper run on slot B. Collect it if complete.
Otherwise run it once when free. Compare all 17 scores with main. Open the
speed PR ready with squash auto-merge, check required jobs, then verify and
measure the merged main. Leave CI unchanged. Keep paper and logs private.

## Next local checkpoints

- Recorder `pages/recorder-fast` at `689cbd29`. Apply only that commit to
  FEEL-CHECK, which has the missing spec. Run `pnpm e2e:recorder` with one
  headless browser and no services. Five tests passed in 6.36 seconds and
  failed against the old recorder.
- FEEL-CHECK `pages/feel-check-review` at `354cfb65` matches tree of
  `bfddc0c7`. Replay paired observations from `947c665b` against both scorers
  for article, two-column and owner paper. Explain criteria 2, 7, 10 and 14
  before generating a baseline. Check the new parts fixture separately.
- QUIET-PAGE `pages/quiet-page` at `e4d4c37b`. Cite the 9 Dec 23:44 UTC
  decision replacing D7.
- CARET-UNDO `pages/caret-undo` at `a56562b1`. Check wrapped caret and undo.
- PRINTED-INLINE `pages/printed-heading-pitch` at `d5b42987`. Check printed
  text and spacing.

Merge current main into each branch, measure and follow Part 6. Only one open
PR may touch settled.ts. After these land, rerank flow-delta, list-x,
printed-furniture, breaker-params and land-once from fresh scores.

## Speed experiments · verified branches based on 579fec6b

- `pages/bridge-speed` at `6d2a4c4f` (local `cf9a8e41`) splits the slow
  bridge tests across three isolated files. Use `pnpm test bridge.test.ts`
  to select all three. The original full file path selects only one. The
  complete regular unit run on the test-speed tree went from 221.90 s to
  136.30 s with this split on four cores. It retained all 2,450 original
  cases, with one additional registration for odd seeds. 2,444 passed and
  the same seven sandbox or root-only cases were inactive. Keep the default
  worker isolation. Threads alone took 193.07 s in a separate comparison.
- `pages/score-speed` at `1e9b534c` (local `8477f1b7`) indexes text once per
  typing frame. Median scoring time fell from 4.19 s to 283 ms across three
  paired comparisons of the same 497 frames. Counts and diagnostics matched.
  This is replay only. Run the live check before opening a Pages PR. When
  integrating FEEL-CHECK keep one copy of the shared byText helper.
- Scheduled run [49009992499](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49009992499)
  on the same main later failed Pages acceptance with an aborted browser
  request. Preserve the original error stack during diagnosis. The optional
  page-three performance check measured 56 ms against 50 ms.
