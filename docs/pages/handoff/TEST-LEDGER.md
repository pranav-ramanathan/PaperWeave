# Pages restart ledger

Read the round brief, fetch main, and check open PRs first. [Round brief](FEEL-ROUND.md)

## 13 December title undo release

| Checkpoint                | Revision or outcome                                                           |
| ------------------------- | ----------------------------------------------------------------------------- |
| #598 published head       | `85c9d763`                                                                    |
| Required PR checks        | All passed                                                                    |
| Optional PR checks        | `pages-perf` failed                                                           |
| Focused verification      | 765 CPU tests passed. The first-page browser regression passed in 19 seconds. |
| Resulting `main` revision | `e957cfc8`                                                                    |
| CI on resulting `main`    | 35 jobs passed, including all required checks. Optional `pages-perf` failed.  |
| Owner paper on `main`     | All 14 builds succeeded.                                                      |

[PR #598](https://github.com/pranav-ramanathan/PaperWeave/pull/598) ·
[PR CI run 49138728061](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49138728061) ·
[Main CI run 49139532971](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49139532971)

The exact PR-head owner-paper run completed all 14 builds. Its first 13 build inputs matched
`0668ce54` byte for byte. Four undos restored the full title and ended at checkpoint 10.
The comparison run ended at checkpoint 9. Criterion 1 fell from 2 to 0, criterion 2 fell
from 6 to 0, and criterion 14 fell from 572 to 485. The other criteria matched. The final
source differs between runs, so use the held-map browser regression to verify crop clearance
and restored bytes at the same source. The owner's Mac trial is pending.

### Post-merge owner-paper run

The fresh run on `e957cfc8` recorded these scores in criterion order.

```text
0 0 0 0 1856 36 159 384 8 65 0 1 0 480 25 13 8
```

The first 13 build inputs matched those from the run on PR head `85c9d763`. The replacement title
remained after four undo presses, so full title restoration remains unverified in this run.
The recorded sync intervals over 500 ms explain the five capture groups within edit 9, after
the earlier title replacement. Four effective undos left the earliest group, a single leading
space in the citation prose. The test-only commit `5cf3363d` on `origin/pages/undo-groups`
checks the exact file contents through undo and redo at the capture boundary.

### Abstract sizing

PR #599 merged on 13 December from `180d029f` as `27b7ec77`. The reviewed head passed 821
unit tests. All required checks passed on both revisions. Optional `pages-perf` failed on
both. [PR #599](https://github.com/pranav-ramanathan/PaperWeave/pull/599) ·
[PR CI run 49163526050](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49163526050) ·
[Main CI run 49164321544](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49164321544)

The exact owner-paper scores are in criterion order.

```text
e957cfc8  0 0 0 0 1856 36 159 384 8 65 0 1 0 480 25 13 8
180d029f  0 0 0 0 1793 36 160 384 8 65 0 1 0 478 25 13 9
27b7ec77  0 0 0 0 1794 36 159 384 8 65 0 1 0 480 25 13 8
```

The PR-head and post-merge runs each completed all 14 builds and passed every committed
baseline criterion. The first 13 build hashes matched `e957cfc8`. The final undo source
varied, limiting direct comparison of the totals.

The heading and all five abstract body rows met the PDF size and position tolerances. The
body rows drew at 9.96 pt against 9.9626 pt in the PDF. The heading kept its position through
edit 5 while the first paragraph reflowed. The split-citation regression checks that the editor
regains focus on save and keeps it through the rebuild, then undo restores the source. This
resolves the earlier failure at `pages-printed.spec.ts:887`.
[Earlier CI run 49153777841](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49153777841)

The owner's Mac visual trial and separate strict scorer calibration remain open.

## 13 December release checkpoint

| Checkpoint                                | Revision or outcome                                                                                                              |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| #596 published head                       | `e287142b`                                                                                                                       |
| Required PR checks                        | Passed                                                                                                                           |
| Optional PR checks                        | `timing` measured 51 ms against 50 ms. `pages-perf` failed during APT setup when the Microsoft package server returned HTTP 403. |
| Resulting `main` revision                 | `669086b0`                                                                                                                       |
| CI on resulting `main`                    | All 36 jobs passed                                                                                                               |
| Fresh owner-paper run on resulting `main` | All 14 builds succeeded. All criteria stayed within the committed baseline.                                                      |

[PR #596](https://github.com/pranav-ramanathan/PaperWeave/pull/596) ·
[PR CI run 49116710418](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49116710418) ·
[Main CI run 49117416952](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49117416952)

### Post-merge owner-paper comparison

The fresh run on `669086b0` recorded these scores in criterion order.

```text
2 6 0 0 1861 36 160 388 8 65 0 1 0 572 25 13 9
```

A neighboring verbatim crop obscured three prose rows for about 10 seconds after undo in
edit 10. The next map cleared the crop from the rows.
The scorecard counted one overlap and three occlusions in each of the typing and landing
phases. Edit 10 contributed all 94 additional criterion 14 counts in the rise from 478
on `e287142b` to 572 on `669086b0`. [Follow-up in #598](#13-december-title-undo-release)

### #596 scorecards and their limits

The published head passed the feel checks for all three papers. The PR contains all 17
criteria and compares against public CI on `3aceea66` and the archived owner run on
`30ba8bed`, which has the same tree as `ccca63e4`.
[Full scorecards](https://github.com/pranav-ramanathan/PaperWeave/pull/596) ·
[Public comparison](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49039994478)

| Paper       | Recorded comparison                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| Article     | Landing line movement fell from 93 to 50. Column or page changes fell from 2 to 0.                                          |
| Two columns | Landing line movement rose from 297 to 299, within the 419 limit. Column or page changes stayed at 5.                       |
| Owner paper | All 14 builds succeeded. Overlap, clipping, and lines past the column went to zero. Saved-source mismatches stayed at zero. |

The owner run on `e1d23fc8` and the run on `e287142b` had identical first 13 build inputs.
The final source after four undos differed under the existing history grouping. The landing
score cleared the limit. The source difference prevents attributing the score change to
movement of identical restored text. A focused browser regression holds back the next map
and checks restored source and positions. The owner's Mac trial is pending.

At `5d287ad8`, #596's code passed 1,309 unit tests, typechecking, and lint. The tree at
`e287142b` differs from that tested tree only in the browser test header formatting.
[Verification in #596](https://github.com/pranav-ramanathan/PaperWeave/pull/596)

### Resume strict calibration

Article, two columns, the owner paper, and Parts completed live measurements on published
`8968d836`. All failed the coverage gate. The baseline lacks the `measured` field and a Parts
score row. Nine recorder tests passed.
[Measured candidate](https://github.com/pranav-ramanathan/PaperWeave/commit/8968d836)

On `8968d836`, criterion 10 falsely counted 119 movements after Backspace rejoined a
paragraph while the caret was hidden. All 135 recorded rows were unchanged. The scorer had
kept using the split paragraph's block indices after the join. The regression checks that a
real downstream move still counts. The fix at `origin/pages/strict-join-checked` (`2990351b`)
passed 169 unit tests. [Strict candidate](https://github.com/pranav-ramanathan/PaperWeave/commit/2990351b)

1. Retarget the strict scorer to `27b7ec77`, the current main product. Run article, two columns,
   the owner paper, and Parts on the exact strict candidate. Keep the fixture,
   viewport, and edit cadence matched for each comparison.
2. Replay complete paired observations with both scorers on the same product. For
   criterion 14, retain all-sheet landing frames and verify that the saved source,
   including the final undo, matches before attributing any difference to scoring.
3. Keep the committed baseline until the strict comparison and its coverage checks pass.
   Explain changed counts against exact main before proposing a baseline update.

The owner tabled the under-one-minute CI goal. The speed investigations below are
reference. They were last recorded at `6aef53b7` on 12 December.

## Earlier CI-speed work

### Main CI measurements

Elapsed time starts when GitHub creates the run.

| Main revision                     | To last required check | `check` job | Result                                                                                                                                                                  |
| --------------------------------- | ---------------------: | ----------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `98f4612b` before the speed batch |                21m 48s |      4m 59s | Required checks passed. Optional `pages-perf` failed. [Run 49023274743](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49023274743)                       |
| `3a0f2d8c` (#588)                 |                23m 03s |      3m 45s | All jobs passed. [Run 49027392588](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49027392588)                                                            |
| `a7a6edf9` (#589)                 |                 9m 49s |      3m 14s | All jobs passed. [Run 49031403862](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49031403862)                                                            |
| `df48fc08` (#590)                 |                10m 07s |      2m 36s | Required `pages` failed after an aborted request in `amortized-evidence`. [Run 49032541458](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49032541458)   |
| `ac7207f3` (#591)                 |                10m 42s |      2m 34s | All jobs passed. [Run 49033523794](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49033523794)                                                            |
| `4e2dfb99` (#592)                 |                 8m 52s |      4m 08s | All jobs passed. [Run 49036699980](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49036699980)                                                            |
| `6aef53b7` (#593)                 |                 8m 10s |      3m 47s | Required checks passed. Optional `pages-perf` P17 took 80 ms against 50 ms. [Run 49037551478](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49037551478) |

Both #588 and #589 passed 282 Pages tests and retained the existing skip for the private kit.
#589's six full-run shards listed 20/45/42/56/78/42 cases. Its ordinary PR shards listed
45/45/45/45/45/44. Discovery matched each mode's original test IDs exactly once.

#592's eight shards listed 28/36/28/30/54/57/28/22 cases in a full run and
38/24/34/22/46/44/27/34 on an ordinary PR. Discovery matched all 283 full and 269 ordinary
test IDs exactly once. The slowest Pages test step went from 8m 21s in #591 to 6m 46s in #592.
#592 redistributed the tests and added two runners, each paying its own setup cost.

#588 had a one-time owner waiver for the live paper after Docker container creation hit its
deadline. The incomplete attempt produced no new scores. Keep the last complete comparison
below and the existing baseline.

The owner approved CI scheduling and setup changes. The required checks stayed in place.
#590 (`df48fc08`) installs Chromium Headless Shell in CI and skips Chromium setup in sandbox
group 1. Its PR passed all required checks. Optional `pages-perf` reported 64 ms for P17 against
50 ms and 534 ms for P16 against 500 ms.
[PR run 49031509189](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49031509189)

#593 overlaps Compose, Chromium Headless Shell installation and TeX image loading. Across the
eight Pages shards, the median elapsed time for that setup fell from 86.5 s in #592 to 66 s in #593.

### Work that can run in parallel

1. **Trace the acceptance aborts.** Capture the aborted request and stack during navigation and
   teardown. On #586 the `adenkf` locator error followed test termination. #590 reported a request
   abort in `amortized-evidence`. `origin/pages/web-error-stack` at `df607e89` preserves the original
   error stack and the web error assertion. The diagnostic remains on its branch pending a PR.
   [Failed Pages job](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49017878406/job/150772216327)
2. **Verify the separate acceptance setup.** `origin/pages/accept-setup` at `9734bb7e`
   opens acceptance papers directly after sign-in. Offline checks passed. Before opening
   a PR, compare setup behavior and elapsed time live against `main` under the same conditions.

### Earlier speed-batch evidence

- Local integration `a8b8c8e5` and published batch `1be3a6b6` had identical trees and different
  parents. Independent verification ran `pnpm test bridge.test.ts scripts/pages/feel/feel.test.ts --retry=0`
  on `1be3a6b6`. The saved Vitest result showed all 257 cases passed across four files with
  10,000 seeds in 326.42 s on three workers while other suites competed for CPU. The shell
  wrapper failed after cleanup. Use the saved result for coverage. [Published batch](https://github.com/pranav-ramanathan/PaperWeave/commit/1be3a6b6)
- `pages/trim-current` at `9dff6b4c` (local `ba504ae3`) removed three navigations and passed
  four mocked checks.
  [Setup candidate](https://github.com/pranav-ramanathan/PaperWeave/commit/9dff6b4c)
- `pages/native-current` at `f331f6d9` (local `959053a6`) verified the T1 build-response change
  with a focused control and a passing Vitest case. Discovery listed all ten original browser cases.
  [Native candidate](https://github.com/pranav-ramanathan/PaperWeave/commit/f331f6d9)
- Two-runner discovery moved 16 full-run cases from job 1 to job 2 (142/141 to 126/157),
  preserving all 283 cases and keeping the ordinary PR counts at 135/134.
  [Two-runner candidate](https://github.com/pranav-ramanathan/PaperWeave/commit/fd17eb45)
- The earlier `ccca63e4` run failed after 28m 01s. Its Pages jobs took 27m 53s and 16m 06s,
  and `check` took 2m 51s. [Run 49017878406](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49017878406)

### If the cloud restarts

1. Check the private `/workspace/scratch/pages-feel/state.json`, processes, slot locks,
   boot ID and supervisor receipts together. A saved allocation can outlive the process.
2. The interrupted `score-current-1212` reservation stopped before import. Its
   `reboot-recovery.json` records the changed boot and verified services, mounts,
   volumes, containers, database catalog and image. The reservation was closed.
   It produced no score. Never resume an old process by PID alone.
3. Check existing services before rebuilding. Revalidate the serial Docker launcher
   lost from shared memory and service start times changed by the reboot. Check storage
   and grammar from inside the containers and from the host. Both responded directly
   after restart, but Docker health probes timed out. Keep disk and memory guards intact. Run heavy local tests separately from the live paper.
4. Use the verified private archive from Part 0. On the existing machine validate the
   private `score-batch-1212` launcher against the current boot before use. The reboot
   erased `original.docker.tar`, `flat.inventory` and the serial wrapper from shared
   memory. The exact `flat.inventory` was recovered from the installed flat image.
   The original multilayer archive is still missing. Qualify a single-layer save before
   using it with the launcher. The recovery has produced no private-kit results.
   On a fresh machine follow Part 7 with the same native scorecard. Keep the kit and logs private.
   If the machine is unavailable, continue reviewing diffs and running service-free
   checks elsewhere. Replay cannot replace the live comparison.

### Choose a recovery path

- **Existing workspace.** Read the private `score-batch-1212/boot-readiness.md`.
  Verify the boot ID, service receipts, inventory hash and at least 7,550,000,000 free disk
  bytes before admission. Verify the hash of a recovered original archive or qualify a
  single-layer save before using it in its place.
- **Fresh machine if those inputs are lost.** Use the normal build from `infra/tex` and
  Part 7 on a machine with enough space. Verify the toolchain and owner archive, then
  measure the current main and published candidate in the same environment. Retain
  the original acceptance thresholds and compare all 17 results and 11 edit checkpoints.
  This avoids depending on a prior machine's temporary replay files.
- **While waiting for live capacity.** Review the separate acceptance setup and trace the old
  acceptance failure. The T1 helper and Pages scheduling changes are already on `main`.

### Release decision

For the next Pages PR, enable squash auto-merge after verification and check all required jobs
on the exact PR head and on the resulting main commit. Follow the live-paper comparison rules
in Part 0 and record optional performance misses separately. The owner gives standing approval
for CI workflow scheduling and setup changes for this speed work. Keep the existing required
checks and test assertions intact. Return to the four product branches in Part 0 after the speed work.

## Fast feedback without services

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

## Evidence from the merged speed batch

- `pages/score-speed` merged main at `6c4e6b46`. Independent review found
  no blockers. On main the new assertion saw 1,764 reads against a limit
  of 126. The candidate passed all 108 tests, type checks, lint and formatting.
  Replaying the successful `30ba8bed` recording (same tree as `ccca63e4`)
  took 6,229 ms on main and 294 ms on this branch in one comparison. All
  496 typing frames across 10 scored edits produced identical diagnostics.
  Undo coverage matched. Criterion 10 stayed at 86. This measures scoring only.
- [T1 build polling](https://github.com/pranav-ramanathan/PaperWeave/commit/709214ef)
  uses one snapshot for the build ID and status. The focused control extracted
  from main exhausted the supplied responses. The new helper returned the
  successful ID with one read. The audited full run took 96 s and 90 s for those cases
  before the change. Both cases passed in #588's full run, which measured the whole batch.
  Keep Chromium for these checks. The standalone Obscura 0.2.9 probe failed to insert the
  typed character.
- The bridge split now includes main at `9920deb4`. Independent review
  confirmed that the three files retain all seeds under CI selection.

## Earlier local checkpoints · 12 December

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

The invariant scheduling from `pages/invariants-speed` at `db05261d` landed in #588.
Normal CI can schedule 31 independent checks. Busy mode keeps both original groups.
The full Pages suite passed on #588 and #589, with workflow timings recorded above.
See the [CI audit](CI-AUDIT.md) for the earlier file inventory.
