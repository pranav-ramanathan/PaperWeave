# PaperWeave Pages: hand-off

_8 December 2026 (in flight and what next updated; the rest as of 7 December). This copy in the repo is the one an agent starts from. The same text, with images
in place, is in the Pages Hand-off doc._

Pages is the editable view that looks like the compiled PDF. All of milestone 1 is built behind the
`PAGES` switch, but gate G1 has not passed. Three persona runs held it, on 4, 5 and 6 December.
Fix work was paused at hand-off. Five fix PRs are open, each with a "State at pause" section, and
three more fixes are queued. A fourth persona run comes after them.

> [!IMPORTANT]
> **This file is older than the current work.** Since 9 December, Pages work is one round: make
> editing feel like editing the actual PDF. It is paused, and its hand-off is
> [`handoff/FEEL-ROUND.md`](handoff/FEEL-ROUND.md). Start there.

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

_8 December, afternoon. The owner handed Pages to one coordinating agent and asked for M1–M4 to be
built end to end, with the gates (G1 run 4, G2, G3, G4) run at the end, once everything is in._

**How work runs now (owner, 7 December):**

- Every PR gets auto-merge once the coordinator has read its diff and every changed test line. It
  lands when the required checks are green. Where GitHub refuses auto-merge ("clean" or "unstable"
  because of a check that is not required), the coordinator merges at the verified head SHA.
- Failures of checks that are not required (`pages-perf`, `timing`, `repeat`, `slow`, `tex-image`)
  do not hold a PR. A `repeat` failure in a test the PR itself changed is still read: on #526 it was
  a real race.
- **Tests stay lean:** before a push, an agent runs lint, typecheck and only the specs its change
  touches; CI runs the rest. Each feature still comes with a test that fails before it.
- At most 4 open PRs, 2 agents and 3 browser runs at once.

**Merged since 7 December evening:** #505 (CHARTS), #515 (F27-SMALLCAPS), #520 (HARDFEED-POKE),
#521 (docs), #522 (A11Y-WORDS: a hyphenated word is said whole, once), #523 (HINTING-LOCAL: local
e2e runs draw glyphs hinted, as CI does), #524 (P29 figures: caption typed in place, float bar),
#525 (P20a: title, authors, keywords as pieces), #527 (BOX-FIT: printed atoms drawn unhinted and
re-fitted when a served face arrives), #526 (P20: the title block drawn and edited in place;
`\twocolumn[` titles no longer clipped by `blockrects`) and #528 (P30: simple tables drawn in the
class's style, cells edited in place, rows added, `%` in a cell saved as `\%`), #529 (docs), #530
(REVIEW-SELECT: a read-only reviewer's selection in Pages counts for comments and proposals; "Show
in the text" pressed early selects it later), #531 (its `selectionchange` listener only on
read-only pages: #530 had made the page-3 edit window slow), #532 (CLAIMS-SUBJECT: the claims check
flags mice → patients), #533 (FIELDOPEN-PARTS: a focused cell, caption or note holds the redraw as
a title field does) and #534 (F29-PERCENT: a bare `%` left in a LaTeX box is saved as `\%`, and
said).

| Item                          | What                                                                                                       | State          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------- |
| P15c-VIEW (`pages/p15c-view`) | Footnotes drawn at the foot of each page's column, opened there; the paginator leaves the notes their room | Agent building |
| P32 (`pages/p32-theorems`)    | Theorems and proofs: the head as printed, the body as editable prose, the end mark                         | Agent building |

**Known on `main`:**

- **CI shards stop at the first failure** (`--max-failures=1`). A red shard hides every test after
  it, so an agent runs the full `pages-*` set locally before pushing a fix for one.
- **Local runs differ from CI in fonts:** this machine has TeX's Latin Modern installed, CI has
  none, so a served face that has not loaded yet falls back to a near-identical face here and a
  different one on CI. `pages-faces.spec` sets a fontconfig without the local Latin Modern for this.
- `lib/pages/lines.test.ts` ("frozen: typing at a paragraph's end…") takes about 5 s against its
  5 s limit and times out under load. Look at what it does, not the limit.
- **The sandbox's 60 s outer limit** includes the Docker setup. A design question for the owner,
  raised in #505.
- **The `repeat` job proposal** (making it required) and adding `threads.spec.ts` and
  `proposals.spec.ts` to the `pages-part` job wait for the owner. CI settings are not changed
  without the owner's yes.

**Left open by merged work** (each to become a task or go into its milestone's suite):

- **BOX-FIT:** an atom in a bold heading is measured at the body's weight (`\tool{}` in a
  `\section`: laid out 122.3 px, drawn 141.8). The block's face, not only its size, has to reach
  the atom widths (`view.ts`, `feature.ts`, each `inlineWidth`). New task HEADING-ATOM-FACE.
- **P20:** IEEE keywords (an environment) are not drawn as text; the amsart abstract is drawn above
  the title when its source puts `\maketitle` after it; several unread authors stay picture; font
  weight is guessed from widths; there is no ICML fixture with matched front matter.
- **P29 and P30:** a field that loses a line keeps its room until the next build. Tables with
  `\multicolumn`, `\multirow`, nested tabulars, `p{}`/`X` columns, `\cline`/`\cmidrule`, or an
  unfound printed head (IEEE's "TABLE I") stay a picture, and every table is its picture in the
  reading layout. A cell is reached with two clicks (select, then click), not one as DESIGN 3.2
  says; the bar has no column, alignment or rule tools; rows sit 2–3 px and the caption 5 px lower
  than in the PDF. A figure whose caption gains a line can lose that height if the page asks for
  heights before updating its blocks (the bug fixed for tables).
- **CELL-SELECTALL (small, cosmetic):** Ctrl+A then typing in a table cell drops the space
  before the next `&` (`3 & 12& 38`). The parser keeps a cell's trailing spaces as its own text, so
  that a space typed at its end stays; select-all covers them. Valid LaTeX that prints the same.
- **SYNC-COPY is still on `main`:** "a connection … is on a copy that is not the open one" shows
  in 4 of the last 6 `main` runs, about once per job, once right after `editor-shell.spec:231`
  (another file opened quickly).
- **REVIEW-SPECS (C):** thread and proposal marks are not drawn in Pages: P39a and P40a.
- **CITE-AUX:** unlabelled section numbers from the `.aux` toc; citations with several keys or a
  note; natbib and biblatex labels.
- **P52:** a hand-written `thebibliography` is still a picture; biblatex is untested.
- **P27:** notes at the page foot (P15c's paginator is in; the view does not draw them yet);
  formulas and citations in a note are drawn as LaTeX.
- **F27-SMALLCAPS:** bold small capitals (`cmbxcsc`) and T1 small-caps widths.

The orchestrator's running list of smaller follow-ups is in [`handoff/followups.md`](handoff/followups.md).
To take over the coordinator's job (state, how it is done, and a prompt for a new agent), read
[`handoff/NEXT-COORDINATOR.md`](handoff/NEXT-COORDINATOR.md).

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

1. M2: P20a, P20, P29, P30, REVIEW-SELECT, FIELDOPEN-PARTS and F29-PERCENT are in. In flight:
   the P15c view and P32. Next: HEADING-ATOM-FACE (after P15c, which changes `view.ts` and
   `feature.ts`), F27-FIELD, F27-SQUEEZE, then the G2 suite. F27-SQUEEZE is not a one-line change:
   a floor of half a space makes those blocks `tooWide`, so they fall back to the page's own
   breaks; G1-F18 chose 3/4 to keep lines with inline formulas on TeX's. It needs the fidelity
   numbers before and after. UI-SHOTS-OFF needs a `ci.yml` job (ui-shots runs in no CI job): the
   owner's call.
2. Then M3 and M4 in task-graph order.
3. The gates run at the end, once everything is in: G1 run 4, G2, G3, G4, each by
   [`gates/RUNBOOK.md`](gates/RUNBOOK.md), with the call written in `gates/G<n>.md`.

Lesson from 7 December: open a PR as soon as one fix works, and let CI do the checking. Stacking
fixes on one local branch for hours produced no PR at all.

**Can start now** (they touch no Pages product code): SYNC-COPY.

**Decisions waiting on the owner:**

| Decision                                               | Why it matters                                                                         | Recommendation                                                                |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Harden the build sandbox (SEC-BUILD-READS)             | TeX can `\input{/etc/passwd}` and read `/proc/self/environ` inside its build container | In M2: refuse absolute and `/proc` paths, and prove builds are byte-identical |
| Put the role in the signed sync ticket (SEC-SYNC-ROLE) | A viewer's write over the live socket is dropped by the op parser, not by a role check | Before G3                                                                     |
| Run M3 beside M2?                                      | In series, G3 waits for G2                                                             | In series, until two rounds pass cleanly                                      |
| An open formula field on a settled line (F27-SQUEEZE)  | Re-break the line, or keep TeX's breaks and overflow honestly                          | Keep TeX's breaks; say "Approximate" while the field is open                  |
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
