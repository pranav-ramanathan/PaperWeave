# What slows down PaperWeave CI

[Main run 49000213847](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49000213847)
on `579fec6b` finished in 22m 23s. The Pages browser run determined the finish time.
The other required checks finished within six minutes. Start with the work shared by every
browser runner and the tests that exceed one minute by themselves.

[File inventory and timings](ci-main-runtime.csv) covers all 236 Vitest files and 121
Playwright specs in the CI directories on that revision. The 357 rows include 354 files
with passes and three conditional sandbox benchmarks that did not run. Seconds sum the
logged Vitest file durations or Playwright case durations. Parallel work overlaps, and the
browser logs round longer cases to tenths of minutes. A test can run under more than one
configuration. A skip in a different configuration can appear next to a pass.

| Job               | Passed invocations | Longest job | What to keep                                                                           |
| ----------------- | -----------------: | ----------: | -------------------------------------------------------------------------------------- |
| Check             |              2,442 |      4m 35s | Unit assertions, lint, formatting, type checks and the separate Python selection tests |
| Sandbox           |                768 |      5m 37s | Real files, engines, isolation, database and network contracts                         |
| Browser           |                313 |      5m 11s | Editing, collaboration, outages, PDF editing and version modes                         |
| Dark browser      |                 27 |      3m 39s | Contrast and accessibility in dark mode                                                |
| Pages             |                282 |     22m 14s | Real typing, native selection, rendering, saves and ordered build responses            |
| Pages performance |                  8 |      6m 12s | Separate performance budgets                                                           |
| Timing            |                  1 |      3m 39s | Key-to-paint measurements on a quiet runner                                            |
| Slow              |                 61 |         20s | Benchmark inputs and explicit slow coverage                                            |

The 3,902 passes count Vitest and Playwright invocations only. The workflow also checks
the routing logic with Python and runs setup and status jobs. Repeat runs on changed
specs in PRs. The required sandbox-and-browser job explicitly depends on slow succeeding.
Check that dependency before treating a slow failure as advisory.

## What to remove first

1. **Unused setup.** The five files in sandbox group 1 do not launch Chromium. Only the
   font and CSP sandbox files in group 2 use it. Determine whether a group has any
   selected files before installing tools. For headless runs install the pinned shell
   without the full desktop browser after checking that no channel override is used.
2. **Work assigned to the wrong runner.** General browser shards recorded 271 skips
   from Pages specs guarded by PAGES. In the weight table, 52 of those files receive
   a default ten seconds each. Those 520 seconds affect assignment only. Compare the
   complete runnable test identities under each flag combination before rerouting.
3. **Idle workers.** Invariant tests register two hooks even without artificial CPU
   load. Playwright groups the 31 cases into two batches, concentrating long seeds.
   Register hooks only for the load experiment. Check both shard lists, each seed,
   the busy mode, and actual time on both workers before claiming a saving.
4. **Repeated scans.** The bridge split retained every existing case and added one
   second seed group. It reduced one four-core local unit run from 221.90 to 136.30 s.
   Indexing rows reduced median typing-score replay from 4.19 s to 283 ms over three
   paired runs with identical diagnostics. Both results need separate CI measurement.
5. **Repeated builds.** Test reuse of immutable app builds only across identical inputs
   and build flags. Keep separate projects, databases, workers and browser contexts.
   An extra job that every runner waits for can cost more time than it saves.

## Why typing alone cannot get CI under one minute

The ordinary PR Pages job omits the extended 300 ms per key matrix. The repeat job still runs it five times when `pages-typed-latex.spec.ts` changes. In the full run it took
4.1 minutes. The shared 19 table rows alone contain 606 characters, accounting for
181.8 seconds of requested delays. The same document accumulates edits across rows.
Splitting that sequence or changing the clock requires proof that dropped keystrokes,
stale acknowledgements, undo grouping and exported bytes are still checked.

Even with no setup, the two-column feel test took 2.3 minutes on main. The test holds
build responses and releases them individually, waiting for 30 stable frames each
time. Keep the live run to detect intermediate rendering errors. Replay recorded
frames when developing the scoring code.

## Coverage to investigate before deleting tests

- Six TeX marker cases require SANDBOX=1 in markers.test.ts. The sandbox command
  filters by sandbox filenames. Verify their discovery explicitly.
- Research files feed acceptance and worker tests. Trace changes to their readers
  before excluding any more paths from PR coverage.
- Repeated accessibility and feature-mode tests can share a filename while testing
  different behavior. Compare the mode, input and failure detected before removing one.

Measure the one-minute target from push to the last required green result. Report time
to first failure separately. Neither a focused local result nor a skipped job proves
that the whole suite finished within the budget.
