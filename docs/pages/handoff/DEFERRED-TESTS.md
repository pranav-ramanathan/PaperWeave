# Deferred test failures

Tests that fail on `main` and are not required to merge. They are logged here to come back to;
they do not block a pull request. Each row says what fails, since when, and what is known.
Remove a row once its test passes on `main` again.

Checked on 14 December 2026, `main` CI runs 49186834601 (`da3e4535`), 49188036686 (`e6e103bc`)
and 49196457671 (`c825f12f`).

## Performance budgets

| Test                                                                                          | Fails with                                                                         | Since             | Known                                                                                                                       |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `tests/e2e/pages.perf.spec.ts:350` "an edit on page 3 that adds a line: window correct (P17)" | median 56 ms against the 50 ms ceiling (`CEILING.windowMs`)                        | before `2d4d5fc8` | The same budget-under-load problem as the key-to-paint rows in [followups](followups.md): one long task on a loaded runner. |
| `tests/e2e/pages.perf.spec.ts:365` "an edit on page 3: the other 27 pages correct (P16)"      | over its ceiling                                                                   | before `2d4d5fc8` | Fails with P17 above, in the same job.                                                                                      |
| `tests/e2e/pages.perf.spec.ts:259` "key to painted character, typing mid-paper (P17)"         | over its ceiling                                                                   | `da3e4535`        | Same job.                                                                                                                   |
| `pages-perf` job                                                                              | the three rows above; once an APT setup HTTP 403 from the Microsoft package server | —                 | The job is optional on pull requests.                                                                                       |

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
