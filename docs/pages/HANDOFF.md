# PaperWeave Pages: hand-off

_6 December 2026. This copy in the repo is the one an agent starts from. The same text, with images
in place, is in the Pages Hand-off doc._

Pages is the editable view that looks like the compiled PDF. All of milestone 1 is built behind the
`PAGES` switch, but gate G1 has not passed. Three persona runs held it, on 4, 5 and 6 December.
Fix work was paused at hand-off. Five fix PRs are open, each with a "State at pause" section, and
three more fixes are queued. A fourth persona run comes after them.

**Start here:** read this file, then [`AGENT-RULES.md`](AGENT-RULES.md),
[`gates/RUNBOOK.md`](gates/RUNBOOK.md) and [`tasks/tasks-remaining.md`](tasks/tasks-remaining.md).

## Where Pages stands

- **Built and on `main`:** every M1 task in the task graph, plus 26 fix tasks from the three persona
  runs (G1-F6 to G1-F31, minus F13, which moved to M4). 36 PRs merged on 5–6 December alone.
- **What works:**
  - typing and editing in place;
  - the PDF button and overlay;
  - Overleaf-style Source mode;
  - settling to the PDF's lines;
  - theorems, formulas and pictures;
  - co-editing and review.

  Once a build settles, the page matches the PDF to within 0.012 pt.

- **What still breaks trust:** a handful of key and insert paths around pictures, formulas and the
  toolbar. These were found by the invariant suite, not by people (see "In flight").
- **The bar for the fourth run** (in `gates/G1.md`): no persona finds a blocker, and nothing saves or
  shows typed text somewhere other than where the user put it without saying so. If the fourth run
  finds a new trust blocker, work stops and the owner decides: narrow M1 (for example, hand picture
  editing to Source) or change the approach.
- **Safety net in CI:** `tests/e2e/pages-invariants.spec.ts` makes random edits and checks after
  every step that:
  - the saved file is the page's text;
  - the caret is where the keys went;
  - nothing is hidden.

## Try Pages yourself

1. `pnpm install`, then `docker compose -f infra/compose.yaml up -d --wait`.
2. `cp .env.example apps/web/.env.local`, then add `PAGES=1`. Set `PAPERWEAVE_TEX_IMAGE` if your TeX
   image has another name.
3. Run `pnpm dev`, sign in, and open or import a one-column `article` paper.
   `fixtures/article-basic` is a good first one.
4. Pages opens full width:
   - **Mod+Shift+L** switches to Source and back.
   - The **PDF** button opens the latest real PDF over the page, and Esc closes it.
   - Compare the two line breakers by adding `?breaker=tex` (the default) or `?breaker=first-fit`
     to the page's address.

**Known rough edges at hand-off:**

- The fixes in flight are not on `main` yet.
- Screen readers read a hyphenated word line by line ("be" / "low…").
- A citation in a paragraph with a footnote is drawn as its key; the status says "Approximate".
- Two columns, other classes, multi-file papers and margin comments are later milestones.

## What it should look like

The design mockups in [`mockups/`](mockups/) show the end state: a two-column IEEE paper (M4) edited
as the PDF looks, with margin comments and co-authors (M3). The screenshots under "Pages today" are
from the third persona run, on the one-column papers M1 covers.

### The design

|                                                                                                                                                   |                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Typing on the page.** Full width, the paper in its own class. The status chip says the text is ahead of the PDF while a build runs.             | ![Typing on the page](mockups/02-typing.png)                                                          |
| **Maths opens in place.** The caret entering a formula opens its LaTeX; leaving saves it.                                                         | ![An inline formula open](mockups/03a-math-inline-open.png)                                           |
| **A table or TikZ picture** opens its LaTeX under the picture; Escape returns to the text.                                                        | ![TikZ with its LaTeX open](mockups/04b-tikz-open.png)                                                |
| **Settling.** When the build lands, lines move to the PDF's breaks and the status reads "Matches the PDF".                                        | ![Settling](mockups/08-settling.png)                                                                  |
| **Source mode, Overleaf-style:** files and outline, code, and the PDF with Recompile and Logs. Double-click jumps between code and PDF both ways. | ![Source mode](mockups/09-source-toggle.png)                                                          |
| **The PDF button** opens the latest PDF over the page, with when it was built and whether the page matches.                                       | ![The PDF overlay](mockups/10-pdf-overlay.png)                                                        |
| **Later (M3):** comments in the margin, and a co-author's caret on the page.                                                                      | ![Margin comment](mockups/05-margin-comment.png) ![Co-author's caret](mockups/07-coauthor-cursor.png) |

### Pages today

|                                                                                           |                                                                 |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| A one-column paper at rest, settled to the PDF ("Matches the PDF", top right).            | ![Settled paper](handoff/screens/today-pages-settled.png)       |
| A lemma's LaTeX open under its picture, with the status naming what is still approximate. | ![Lemma LaTeX open](handoff/screens/today-lemma-latex-open.png) |
| Source mode with the PDF beside it.                                                       | ![Source mode](handoff/screens/today-source-mode.png)           |
| The PDF overlay, saying when it was built and that the page matches it.                   | ![PDF overlay](handoff/screens/today-pdf-overlay.png)           |

## In flight

The five paused PRs (#487, #484, #488, #486, #480) and #490–#493 are merged. The G1 fixes made
after them are in four PRs off `main`, split by theme. Each merges only when its required checks
pass on its own head and no test was loosened (`AGENT-RULES.md`). They touch some of the same test
files, so whichever merges later may need `main` merged in.

| Item                                                                                                | What it fixes                                                                                                                                                                                                                     | State                                                                                                              |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [#497](https://github.com/pranav-ramanathan/PaperWeave/pull/497) G1 test driver and keys            | End and Home on macOS lines and spike lines, the first PDF glyph in the fidelity measure, the invariant replay's caret after pictures, clicks and double-clicks on frozen LaTeX, the look redraw while typing                     | CI running. Test-driver changes in `pages-invariants.ts` and `pages-fidelity.ts`: review that no tolerance widened |
| [#494](https://github.com/pranav-ramanathan/PaperWeave/pull/494) G1 formulas (INV-FIX-D)            | `$…$` typed in `\emph{…}` and an unknown `\foo` kept through undo (INV-9); the first key after an inline formula closes, or after a click beside a selected picture; room for the live formula callout                            | CI running                                                                                                         |
| [#495](https://github.com/pranav-ramanathan/PaperWeave/pull/495) G1 pictures and crops              | Arrow keys honour the clicked caret beside a picture; Escape from a figure leaves a writable caret; a taller old figure stays whole until its shorter replacement is drawn (`preserveHeight` in `packages/layout/src/settled.ts`) | CI running                                                                                                         |
| [#496](https://github.com/pranav-ramanathan/PaperWeave/pull/496) G1 toolbar and dialogs (INV-FIX-E) | INV-10: focus returns after a refused toolbar insert; Figure/Table requests reopen; paste goes to the browser caret; typing after a cancelled citation; replacing a selected citation                                             | CI running                                                                                                         |
| Seed 10 `fixme`                                                                                     | Seed 10 needs INV-10 (toolbar PR) and the picture-arrow fix (pictures PR)                                                                                                                                                         | Lift the `fixme` in G1-INV-RECHECK, after both merge                                                               |
| CHARTS (queued)                                                                                     | A random failure on `main`: `charts.sandbox` and `submit.sandbox` time out at 61 s ("Cannot read properties of null (reading 'getTime')")                                                                                         | Diagnostic logging only, on local branch `caveman/g1-charts-diagnostics`; no cause yet                             |

**Local branches not on GitHub (7 December).** About 40 worktrees under `.claude/worktrees/` in
the coordinator's checkout hold probes, superseded integration branches and work outside G1's
scope (ICML two-column and title editing, `claim-study-population`, layout directives). None is
pushed. They are kept until the owner decides whether to delete them; nothing in G1 depends on
them.

## How any agent runs a gate

See [`gates/RUNBOOK.md`](gates/RUNBOOK.md). It is model-agnostic: any agent with a shell, git,
Docker and Playwright can follow it. The persona instance scripts and the browser kit are in
[`gates/persona-kit/`](gates/persona-kit/).

## Which kind of model for which job

Match the model to the job's hardest part, not its size. The three classes are named by what they
do well, so the table holds whatever vendor or version is current. The last column is what happened
in this project (Claude models, 4–6 December).

| Job                                             | What it needs most                                                                                                   | Model class                                     | Seen in this project                                                                                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root-cause a random failure, race or layout bug | Holding many interacting states in mind; designing an instrumented experiment; refusing to stop at a plausible story | Frontier reasoning                              | The strongest model found the click re-break, the file-store stall and the heading-number race, each with logged sequences. Lighter models tended to patch the symptom |
| Fix with a clear spec, or build a feature       | Correct code across several files, tests that fail first, house rules followed                                       | Strong coder                                    | Built F24–F31 and the invariant suite. Its misses were regressions in shared files, caught by CI                                                                       |
| Mechanical work: docs, fixtures, porting tests  | Accuracy, following a template                                                                                       | Fast coder, with review                         | Lighter models doing real fixes each needed a correction round, so all coding moved to the strong class                                                                |
| Persona tester                                  | Staying in role for 45 minutes, driving a browser, judging severity honestly, proving claims with a byte diff        | Strong coder or better, with browser automation | Found every G1 blocker and re-checked earlier findings reliably                                                                                                        |
| Coordinator                                     | Long context, scheduling, reviewing diffs for loosened tests, saying no                                              | Frontier reasoning or strong coder              | The costly mistakes were process ones (too many agents at once), not reasoning ones                                                                                    |
| Review a PR before merge                        | Reading a diff against the rules: no loosened test, no retry, no new behaviour                                       | Strong coder                                    | Caught a test-budget widening (#482) and a doubled DOM line (#484)                                                                                                     |

**Rules of thumb:**

- Debugging and root-cause fixes go to the frontier reasoning class. All other coding goes to the
  strong coder class, and the fast class writes no app code.
- When the frontier class is rate-limited, pause the task and resume it later; don't hand it to a
  lighter model.
- Every brief has the same parts: the finding, what done means, the rules, and coordination notes.
  Ask for the cause in writing before the fix.

## The task graph

The remaining work runs in series. G1 comes first, then one milestone after another, each ending at
its gate. The critical path to G2 is INV-FIX-D, the invariant re-check, the G1 persona run, then
P28, P27, P29a, P20a, P20 and the G2 suite.

![Remaining work: each milestone runs a chain of tasks into its gate](handoff/task-graph.png)

78 atomic tasks remain, each one PR: 10 to finish G1, 26 for M2, 18 for M3, 12 for M4, 7 for M5 and
5 deferred. They are listed with model class, prerequisites, files and done-test in
[`tasks/tasks-remaining.md`](tasks/tasks-remaining.md) and `tasks-remaining.json`, and the edges
are in `tasks/edges.txt`. The original 73-task graph is `tasks/tasks.json` and
`tasks/TASKGRAPH.md`.

## What next

A new session finishes G1 first:

1. Merge the four G1 PRs above as each goes green (`main` merged in, no loosened test).
2. CHARTS with the frontier reasoning class: the cause in writing before a fix.
3. Run G1-INV-RECHECK: `INVARIANTS=30` on both papers, with no seed left as `fixme` (seed 10's
   comes off here).
4. Run the fourth persona run by [`gates/RUNBOOK.md`](gates/RUNBOOK.md), and write the call in
   `gates/G1.md`. If it finds a new trust blocker, stop and ask the owner.
5. If G1 passes, M2 follows the critical path. P32, P52, CITE-AUX and LINEMAP-FOOTNOTE can run
   alongside.

Lesson from 7 December: open a PR as soon as one fix works, and let CI do the checking. Stacking
fixes on one local branch for hours produced no PR at all.

**Can start now, beside G1** (they touch no Pages product code): REVIEW-SPECS, UI-SHOTS-OFF,
CLAIMS-SUBJECT and SYNC-COPY.

**Decisions waiting on the owner:**

| Decision                                               | Why it matters                                                                         | Recommendation                                                                |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Harden the build sandbox (SEC-BUILD-READS)             | TeX can `\input{/etc/passwd}` and read `/proc/self/environ` inside its build container | In M2: refuse absolute and `/proc` paths, and prove builds are byte-identical |
| Put the role in the signed sync ticket (SEC-SYNC-ROLE) | A viewer's write over the live socket is dropped by the op parser, not by a role check | Before G3                                                                     |
| Run M3 beside M2?                                      | In series, G3 waits for G2                                                             | In series, until two rounds pass cleanly                                      |
| An open formula field on a settled line (F27-SQUEEZE)  | Re-break the line, or keep TeX's breaks and overflow honestly                          | Keep TeX's breaks; say "Approximate" while the field is open                  |
| A bare `%` in a table cell (F29-PERCENT)               | Refuse to leave the box, or offer `\%`                                                 | Offer `\%` on leaving, and say so                                             |
| "Matches" while a picture's box is open (#486)         | Blocks after an open box sit lower than in the PDF                                     | Say "Editing Figure 1" in the status, as F29 does for tables                  |

## Lessons from G1

| What happened                                      | Why                                                                                                                                 | What changed                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Each persona run found new trust bugs              | Bugs sit where typing, re-breaking, builds, pictures, co-authors and scrolling interact. Six testers try a few dozen of those paths | The invariant suite walks random paths in CI. Its first hour found nine bugs |
| Fixes added new bugs                               | Each round added new parts, and the next run found faults in them                                                                   | The bar for the fourth run forbids new behaviour in fixes                    |
| Most fix PRs went red in CI on the first try       | Up to six agents ran browser tests at once on 4 cores, so full local runs were cut short                                            | A complete local run before every push; at most three browser agents         |
| Random failures blocked unrelated PRs              | Some were real app races                                                                                                            | Each got a root-cause fix, never a retry                                     |
| The object store stopped for 20 minutes            | The disk filled with merged worktrees and caches                                                                                    | Remove worktrees and scratch at once; check disk before a persona run        |
| A lighter model's fixes each needed a second round | Patches that missed the cause                                                                                                       | Coding goes to the strong class, debugging to the frontier class             |

## Where everything is

| What                                           | Where                                                                                                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Design (decisions D1–D10, every part of Pages) | [`DESIGN.md`](DESIGN.md)                                                                                                                                                                                     |
| Milestone order (owner, 4 Dec)                 | [`ROADMAP.md`](ROADMAP.md)                                                                                                                                                                                   |
| Gate notes, the bar, decisions                 | [`gates/G1.md`](gates/G1.md)                                                                                                                                                                                 |
| How to run a gate                              | [`gates/RUNBOOK.md`](gates/RUNBOOK.md), [`gates/persona-kit/`](gates/persona-kit/)                                                                                                                           |
| Persona reports and run sheets                 | [`gates/g1-run2/`](gates/g1-run2/), [`gates/g1-run3/`](gates/g1-run3/) (`RUN-SHEET.md` is the template)                                                                                                      |
| Agent rules                                    | [`AGENT-RULES.md`](AGENT-RULES.md)                                                                                                                                                                           |
| Tasks                                          | [`tasks/`](tasks/): the remaining atomic tasks, the edges, and the original graph                                                                                                                            |
| Mockups and screenshots                        | [`mockups/`](mockups/), [`handoff/`](handoff/)                                                                                                                                                               |
| Pages code                                     | `apps/web/lib/pages/`, `packages/layout`, `packages/bridge` (byte-exact edits), `packages/latex` (the line map)                                                                                              |
| Invariant suite                                | `tests/e2e/pages-invariants.spec.ts` and `pages-invariants.ts`, papers in `tests/e2e/fixtures/invariants/`. Long mode: `INVARIANTS=30`, plus `INVARIANTS_BUSY`, `_THROTTLE`, `_ONLY`, `_REPLAY` and `_GO_ON` |
| Fidelity report                                | `docs/pages-fidelity.md`, regenerated by the `pages` job                                                                                                                                                     |
| Test slots A–F                                 | README, "Test slots". e2e environment: `CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=<image>`                                                                                                                           |
| CI                                             | `.github/workflows/ci.yml`. Required: `check`, `sandbox`, `browser (1)`–`(3)`, `browser-dark`, `pages`, `sandbox-and-browser`. Watched: `pages-perf`, `timing`, `repeat`                                     |
