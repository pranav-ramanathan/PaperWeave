# Deferred test failures

Tests that fail on `main` and are not required to merge. They are logged here to come back to;
they do not block a pull request. Each row says what fails, since when, and what is known.
Remove a row once its test passes on `main` again.

Checked on 15 December 2026, `main` CI runs 49431094279 (`c3aec241`), 49436377297 (`ba596b25`)
and 49437778893 (`1c7e3dfb`, five attempts of `pages-perf`).

## Performance budgets

The speed fixes K1, K2, K4 and K6 (#643, #646, #644, #645) brought both rows that used to fail under their
ceilings on `main`: at `1c7e3dfb` the window row read 40 ms and the other pages 359 ms; at `ba596b25` 48 and 347.
`pages-perf` passed in four of six runs at those two commits. The rows below are what still fails now and then.

| Test                                                                                          | Fails with                                                                             | Since                 | Known                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/e2e/pages.perf.spec.ts:350` "an edit on page 3 that adds a line: window correct (P17)" | median 80 ms (passes 48, 80, 120, 56, 88) against the 50 ms ceiling, once in five runs | `1c7e3dfb`, attempt 1 | The other four runs read 40. Margin is thin: the plan's K7 (near pages 2 to 1) and K9 (lay out only up to near) are the next fixes. Earlier: 56 ms at `6e642819` and `c3aec241`. |
| `tests/e2e/pages.perf.spec.ts:259` "key to painted character, typing mid-paper (P17)"         | longest task 72 ms against 0 (p95 24 passed), once in five runs                        | `1c7e3dfb`, attempt 5 | One long task on a loaded runner.                                                                                                                                                |
| `pages-perf` job                                                                              | the rows above; once an APT setup HTTP 403 from the Microsoft package server           | —                     | The job is optional on pull requests.                                                                                                                                            |

## Flaky or environment

| Test                                                                                   | Fails with                                                                                                                                    | Since                 | Known                                                                              |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `apps/workers/src/charts.sandbox.test.ts` (7 tests)                                    | `blob store refused a write: 403`                                                                                                             | `da3e4535`            | The sandbox's blob store refused writes; not a code failure. Passed on later runs. |
| `tests/e2e/pages-keys.spec.ts:273` "Shift+Down selects across the gap between columns" | —                                                                                                                                             | #609                  | Failed once and passed on re-run.                                                  |
| `pages-part` setup (`.github/actions/tex-image`, the browser's system packages)        | the job took 22 minutes: `apt` waited 2 to 6 minutes between packages from `azure.archive.ubuntu.com`; the tests then ran in 235 s and passed | #637, run 49339124589 | The runner's package mirror, not a test. Once.                                     |

## Being fixed

| Test                                                                                               | Fails with                                                                          | Since                                    | Known                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/e2e/pages-accept.spec.ts:304` iclr-main and adenkf `@extended` (`pages-part (1)` on `main`) | `the caret could not be put after "…" on the page`                                  | adenkf at `2d4d5fc8`; both at `e6e103bc` | A click at a phrase's end does not put the caret there. A product defect, not a budget: being traced.                                      |
| `tests/e2e/pages-accept.spec.ts:304` amortized-evidence `@extended`                                | `"is affinely mapped to" on the page, still, with nothing over its end`             | `e957cfc8`                               | Once; not seen since.                                                                                                                      |
| `tests/e2e/pages-accept.spec.ts:304` iclr-main `@extended`                                         | `"The preceding acquisition studies" on the page, still, with nothing over its end` | #637, run 49361891401                    | Once in three full runs of #637 (it passed in 49339124589). The same 19 tests are in `pages-part (1)` before and after the shards changed. |
| `tests/e2e/pages-accept.spec.ts:304` dawn-thermal `@extended`                                      | `Pages is at rest` (expected true)                                                  | `c3aec241`, run 49431094279              | Once; it passed in the runs before and after.                                                                                              |
