# Pages restart ledger · 12 December 2026

Read [the round brief](FEEL-ROUND.md). Fetch main and check open PRs first.
Main at this checkpoint is `ccca63e4`. #580 and #581 landed, required checks
passed and the paper showed no regression. The overlap notice was sent.

## First task · fast feedback

[PR #586](https://github.com/pranav-ramanathan/PaperWeave/pull/586) landed as `ccca63e4`.
Independent review cleared all five files. Run from that tree with Node 24.
These commands need no browser, app server, database or TeX.

```bash
node scripts/pages/watch-check.ts apps/web/lib/pages/keys.fixture.ts apps/web/lib/pages/selection.ts
pnpm test apps/web/lib/pages packages/layout scripts/pages --bail=1 --retry=0
```

Stop the watcher before the second command. The second command covers the
editor, layout and Pages scripts. It passed 1,007 tests across 64 files in
21.5 seconds including startup, without services or a browser.
Use Vitest watch for transitive
imports. All 100 alternating broken and fixed saves gave the expected result.
Median latency was 2.87 ms and p95 was 4.41 ms for the shared caret assertion.
All 16 focused tests, type checks, lint and formatting passed. A save and undo
during an async check reproduced a stale result on the earlier watcher.
Keep real browser checks for selection, hit testing and page geometry.

The paper run on `30ba8bed` matched main on all 17 scores and 11 edit
checkpoints. Required PR checks finished in 18m 46s. Optional performance
checks measured 56 ms against 50 ms and 546 ms against 500 ms. The post-merge
slot B measurement hit TeX exit 75 with 2.95 GB of memory headroom against
the 3 GB admission threshold. Keep this failure separate from product results.
Do not publish a post-merge score from that run.

## Current speed work

- `pages/score-speed` merged main at `6c4e6b46`. Independent review found
  no blockers. On main the new assertion saw 1,764 reads against a limit
  of 126. The candidate passed all 108 tests, type checks, lint and formatting.
  Replaying the successful `30ba8bed` recording (same tree as `ccca63e4`)
  took 6,229 ms on main and 294 ms on this branch in one comparison. All
  496 typing frames across 10 scored edits produced identical diagnostics.
  Undo coverage matched. Criterion 10 stayed at 86. This measures scoring only.
- Before starting any more work, check the exclusive slot B allocation under
  `score-current-1212/owner-branch/run.score-speed.b.6c4e6b46.reserve` in
  private scratch. The cloud connection dropped after launch. Inspect the
  supervisor, collection and cleanup records before allocating another slot.
  The earlier preflight stopped before the test for insufficient disk reserve.
  Two verified temporary checkouts were removed to free 120 MB.
- [T1 build polling](https://github.com/pranav-ramanathan/PaperWeave/commit/709214ef)
  uses one snapshot for the build ID and status. The focused control extracted
  from main exhausted the supplied responses. The new helper returned the
  successful ID with one read. Independent review found no blockers. Measure
  the live cases before claiming a time saving. The audited full run took
  96 s and 90 s for those cases. Keep Chromium for these checks. The standalone Obscura 0.2.9
  probe did not insert the typed character. No suite speedup was measured
  with that engine.
- The bridge split now includes main at `9920deb4`. Independent review
  confirmed that the three files retain all seeds under CI selection.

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

## Speed experiments · measurements based on 579fec6b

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

## One-minute CI target

Measure from push until every required check passes. Keep full runs distinct
from ordinary PRs. [Main run 49000213847](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49000213847)
took 22m 23s. The Pages shards spent 20m 28s and 14m 51s in the test step.
The two-column feel test took 2.3 minutes. The extended typing test took
4.1 minutes. Its 19 table rows alone type 606 characters at 300 ms per key
in a single evolving document. Preserving that sequence requires over three
minutes even with no setup. Splitting the runner queue alone cannot meet
60 seconds. Keep the extended test and every required check intact.

See the [CI audit](CI-AUDIT.md) for the complete file inventory. The
`pages/invariants-speed` candidate at `db05261d` preserves the full and ordinary
shard lists. Normal CI can schedule 31 independent checks. Busy mode keeps
both original groups. Browser timing remains unmeasured for that change.
