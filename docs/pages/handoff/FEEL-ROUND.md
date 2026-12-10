# Pages: hand-off for the "feels like editing the PDF" round

_Written when the owner paused the work, at 05:45 UTC on 10 December 2026, and brought up to date
at about 06:00 UTC. Nothing is running. Every branch below is committed and pushed. This file
replaces Part 1 of [`NEXT-COORDINATOR.md`](NEXT-COORDINATOR.md) for this round. Its Part 2, how
the job is done, still holds, with the changes in Part 7 here._

Read this in order: **Part 0** (what to do first), then Part 1 (the goal and the owner's decisions).
The other parts are reference. Part 8 is a prompt to paste into a new session.

## Part 0: where things stand, and what to do first

**The goal** (owner, 16:05 UTC, 9 Dec): editing a paper in Pages should feel like editing the
actual PDF. Performance comes later. Fable advises; Opus writes the code.

**On `main`** (3843d27), merged in this round:

| PR                       | What the owner gets                                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #569 REST-IN-STEP        | A paper at rest sits at TeX's positions, instead of drifting 6 pt per paragraph.                                                                                                                                                   |
| #570, #571               | Pages is on by default; the old visual view is offered to no one.                                                                                                                                                                  |
| #567, #572 TITLE-OVERLAP | A list item running into the right column no longer overlaps the title.                                                                                                                                                            |
| #573 FEEL-CHECK          | The scorecard: `tests/e2e/pages-feel.spec.ts`, 17 numbers per paper (Part 3).                                                                                                                                                      |
| #574, #575 BIB-FIT       | The reference list is drawn on its page. Before, that page was blank.                                                                                                                                                              |
| #576 PAPER-SPACING       | The paper's own gaps between paragraphs, around lists, headings and displays.                                                                                                                                                      |
| #577 LINE-FIT            | A landed line keeps its word spaces; its letters give the rest, within 3%. **Merged by auto-merge at 05:54 UTC, after the pause, with one known defect on the owner's paper** (a paragraph drawn over the next on page 5; Part 4). |

**Paused, all pushed, none merged, no PRs open:**

| Branch                      | Head    | State in one line                                                                                                      |
| --------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| (new) line-fit follow-up    | —       | Fix #577's page-5 overlap. **Do this first.**                                                                          |
| `pages/quiet-page`          | cc79579 | Notes off the sheet into one toolbar indicator (the owner's yes, 23:46 UTC 9 Dec). One kit number off by 1; verifying. |
| `pages/caret-undo`          | 6c0c6f8 | Click at a line's start; undo shows its change. A test's setup is unreliable; verifying.                               |
| `pages/printed-inline`      | 690ad77 | `\url`, `\textsuperscript` and citations drawn as printed. Work in progress.                                           |
| `pages/rest-in-step-review` | bf1b8de | Fixes for Fable's review of #569. Its last feel run with the kit failed.                                               |
| `pages/feel-check-review`   | 1c15620 | Fixes for Fable's review of #573, including a third CI paper. Baseline not updated yet.                                |

None of these has `main` at 3843d27 (#577) merged in yet. Each must merge it and re-measure.

**What to do first, in order:**

1. **Bring the machine back** (Part 7, "The machine"): Docker, the TeX image, the S3 override and
   the kit folder. **The ICML kit is not in the repo**, and the old copy may be gone. If it is, ask
   the owner to upload their `icml2027.zip` again, unzip it, and point `FEEL_ICML_KIT` at the
   folder that holds `example_paper.tex`. Then run the feel check on `main` with the kit once, to
   have today's numbers.
2. **Fix #577's page-5 overlap** in a follow-up PR from `main` (Part 4, line-fit, finding 1).
   Until it is fixed the owner's paper fails the feel check, and the next builder cannot see their
   own regressions on it.
3. **Finish the five paused branches**, one workflow each. Part 4 has each one's next steps. Merge
   them in the order in Part 6. They share files, so after each merge re-measure the feel numbers
   on the next one.
4. **Then the next wave** (Part 5): a feel run on `main` with the kit, Fable re-ranks, then
   flow-delta, list-x, printed-furniture, breaker-params and land-once.
5. **The owner can try it now.** They asked at 21:15 UTC on 9 Dec: "keep going, tell me when I can
   try it". The promised moment was "paper-spacing and line-fit both merged", which is true since
   05:54 UTC on 10 Dec. They were told at the pause, with the page-5 caveat. When the overlap fix
   lands, send one push notification with the steps (Part 2) and what has made it in since.

## Part 1: the goal and the owner's decisions

These are standing. Do not ask again.

| When (UTC)         | The owner said                                                                                                                                                                                                        | What it means                                                                                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9 Dec 16:05        | "Okay abandon everything I just want the editing of the pdf to feel like I am editing the actual pdf focus and worry about nothing else we can fix the performance later use fable as an advisor to get to this goal" | The one goal. Everything else is dropped. Fable advises, plans and reviews; it is read-only.                                                                                                            |
| 9 Dec 16:10        | "turn auto merge on"                                                                                                                                                                                                  | Every PR gets squash auto-merge as soon as it opens.                                                                                                                                                    |
| 9 Dec 19:19        | (comment on #569) performance is for later                                                                                                                                                                            | `pages-perf` numbers are recorded, never a reason to hold a PR.                                                                                                                                         |
| 9 Dec 19:20        | "pages should be on by default I don't want the other visual view"                                                                                                                                                    | Done in #570 and #571.                                                                                                                                                                                  |
| 9 Dec 21:15        | "keep going, tell me when I can try it"                                                                                                                                                                               | Push-notify once paper-spacing and line-fit are both merged (true since 05:54 UTC 10 Dec).                                                                                                              |
| 9 Dec 23:46        | "yes to both, go ahead"                                                                                                                                                                                               | (a) Notes, pills and strips leave the sheet for one quiet toolbar indicator. This reverses decision D7 in [`../DESIGN.md`](../DESIGN.md); quiet-page records it there. (b) The S3 prune, which is done. |
| 10 Dec 01:15–01:20 | "Like we don't care about repeat, we don't care about performance, right? … I just want a working product, and then we can look at improving efficiency."                                                             | `repeat`, `pages-perf`, `timing` and `slow` never hold a PR. The owner does not want to babysit merges.                                                                                                 |
| 10 Dec 05:42       | "pause the work here"                                                                                                                                                                                                 | This hand-off.                                                                                                                                                                                          |

**Rules from earlier that still hold:**

- **Models.** Opus writes all code: builders, skeptics, fixers. Fable advises and reviews. No Sonnet.
- **Code.** No "icml" in product code. Fix causes by reading what the build prints, never by adding
  a case for one class.
- **The ICML kit.** Never commit it, or long passages from it: it has no licence to redistribute.
- **Required checks.** No changes to them, or to `ci.yml`, without the owner's yes.
- **Git.** Never rewrite pushed history (merge `main` in; no rebase, amend or force-push). Never
  a bare `git stash`.
- **GitHub.** Only `gh api` REST. `gh pr` and GraphQL are refused here.
- **Tests.** Never loosen, skip, quarantine or retry one to get green.

**Fable's "stop doing" list** (from its plan; still the reviewers' checklist):

1. Notes on the sheet (D7). Removed by quiet-page, not yet merged.
2. Telling the person to reload when a line is hidden. A hidden line is a bug for the tests to
   catch. Also removed by quiet-page.
3. Squeezing to fit: the 3/4 word-space squeeze (gone in #577, except `LAST_SHRINK`, below), and
   the third-of-a-box and quarter-row overlaps in `between` (`packages/layout/src/settled.ts`).
4. Hand-entered class looks and article constants where the build already prints the number.
5. Judging fidelity by `docs/pages-fidelity.md` alone. Position against the PDF is the measure.
6. Testing mainly on article fixtures. The kit's row is run by hand before every Pages PR, because
   CI cannot run it.
7. Judging only at scale 1 on Linux. The feel check runs at device scale 2; the owner is on a Mac.
8. Re-laying out far pages on a keystroke that did not change the line count.
9. Letting `pages-perf` block these fixes.
10. The gate-round rule "no new behaviour beyond the task", for this stream: rest-in-step and
    flow-delta need new structure in `settled.ts` by design.

## Part 2: how the owner tries it

What to send the owner once #577 is merged (and whatever else has landed by then):

1. Pull `main`.
2. Run the web app, the sync server and the build worker with the TeX image, as the README's
   "Quick start" and "Pages" sections say. Pages is on by default; there is no setting to add.
3. Open the paper, wait for its first build, then type in it.

Ask them for **one screenshot from their Mac** of a paragraph just after its build lands. All the
evidence so far is from headless Linux, and Fable expects the Mac to look different: the
`text-rendering: geometricPrecision` part of #577 probably changes nothing there.

## Part 3: the scorecard (the feel check)

`tests/e2e/pages-feel.spec.ts` edits each paper the way a person would, and records every frame:
typing, landing, scrolling, undo. `scripts/pages/feel/*` turns the frames into 17 numbers per
paper. [`../../pages-feel.md`](../../pages-feel.md) says what each counts and how; its "Main's
numbers" table is stale, so read the JSON.

| #   | Counts                                                                         | Group             |
| --- | ------------------------------------------------------------------------------ | ----------------- |
| 1   | Two drawn lines overlapping by more than 0.5 pt                                | never broken      |
| 2   | A drawn line hidden or clipped                                                 | never broken      |
| 3   | A line ending more than 1.5 pt past its column                                 | never broken      |
| 4   | A word space under 2/3 or over 2× the face's own                               | never broken      |
| 5   | At rest, a PDF line not drawn within 0.5 pt (right edge 1.5 pt)                | at rest = the PDF |
| 6   | At rest, a column or page starting on a different line from the PDF            | at rest = the PDF |
| 7   | Something on the sheet the PDF does not print (source, keys, notes, marks)     | at rest = the PDF |
| 8   | Something the PDF prints that is not drawn (running head, numbers, small caps) | at rest = the PDF |
| 9   | While typing, a line above the caret moves                                     | typing            |
| 10  | While typing, a block below moves by other than whole lines                    | typing            |
| 11  | The caret not at the character just typed, or off screen                       | typing            |
| 12  | A new paragraph or item without the paper's own gap                            | typing            |
| 13  | Saved bytes that are not exactly the edit                                      | typing            |
| 14  | When a build lands, a line outside the edit moves                              | landing           |
| 15  | When a build lands, a line changes column or page                              | landing           |
| 16  | A body paragraph the page's own breaker breaks differently from TeX            | landing           |
| 17  | Two builds on the page in one frame                                            | landing           |

**The rule: numbers only go down.** A PR may lower a number in
`tests/e2e/pages-feel.baseline.json`, never raise one. Lower it only to a number measured on the
head you open the PR with. Measure again after every merge of `main`.

**`main`'s baseline** (3843d27, after #577), criteria 1 to 17:

```
article       0  0  0   0    14  0   0   0  6   0 0 0 0  96  3  0  0
twocol        2 22  0   0   312  0  23  36 15   2 1 1 2 419  7 11  9
icml2027-kit 26 22 57  28  2207 36 320 444 23  86 0 1 0 580 45 13 10
```

The kit's row is the last one measured on `main` before #577, with #577's lower numbers written
in. #577 itself measured kit 1 at 37, 10 at 93 and 15 at 46, above this row, so the kit's check
fails on `main` now until the line-fit follow-up fixes them (Part 4).

**CI runs `article` and `twocol` only.** The kit's row runs only on a machine where `FEEL_ICML_KIT`
is set, so a PR can make the owner's paper worse and still be green. That already happened on
#569 and #577. Until feel-check-review's "parts" paper is in CI, every Pages PR pastes the kit's row
before and after, and the reviewer refuses a PR without it. A kit run takes about 14 minutes.

## Part 4: the paused branches, one by one

<!-- BRANCHES -->

## Part 5: what is left of the plan

Fable's plan had 14 steps. These are done: feel-check (#573), rest-in-step (#569), paper-spacing
(#576), title-overlap (#567, #572), bib-fit (#574, #575) and line-fit (#577, with its follow-up
still to do). In flight: quiet-page, caret-undo and printed-inline (Part 4). Five are not started.
File references are from `main` at 1f44537 and may have moved.

**First: a feel run on `main` with the kit, then Fable re-ranks.** Do this once line-fit's overlap fix
is merged, which completes wave 1. Fable expected paper-spacing and rest-in-step to
remove most of the "more than 0.5 pt off" count and of the landing movement, so land-once and
breaker-params may turn out smaller than planned. Give Fable these too, gathered during the round:

- `pages-columns.spec.ts:396`: the long "Approximate" status (`far.ts:156`, `view.ts:1697`).
- In-flight landing moves coming from paragraph glue, and `anchors.ts:135`.
- #574's review:
  - the recorder may miscount things drawn outside `[data-line]`;
  - any DOM measure inside a `content-visibility: auto` block reads 0 until it is drawn;
  - Ctrl+End then Down onto the reference list moved the caret with no scroll (criterion 11; caret-undo checks it);
  - a citation in the text hid a line on page 1 of the far fixture (criterion 2; printed-inline checks it).
- #576:
  - first-fit agreement on `article-long` went from 80% to 78% (explained in its PR);
  - left open: per-heading gaps depend on the body, but the look's key does not include them.
- #577's review, findings 2 to 5 (Part 4, line-fit).

**The five steps not started:**

1. **flow-delta** (L): typing moves the rest by whole lines and keeps TeX's gaps and column breaks.
   - **Cause:** after a changed block, `settled.ts` re-stacks the rows below from the look (`flow`,
     `y += block.space`) and drops the build's positions until a slice starts in step. Edits that
     add a line send text to a different column from TeX's, and settling never moves it back.
   - **Change:** after a changed block, place each following proven row at its anchor plus the
     line-count change, in whole lines. Keep TeX's gaps, including the flush-bottom stretch. Move
     rows across a column foot in order, and keep a heading or list item with its next line. A
     change of zero gives identical positions. Fall back to today's flow only where there are no
     anchors.
   - **Test:** unit tests with one block's rows changed by 0, +1 and −1: the rows below sit at
     anchor + delta × line height. Feel criteria 10, 14 and 15.
   - **Note:** rest-in-step-review's efc9c11 already moves what follows a grown paragraph by whole
     lines, so merge that first and build on it.
   - **Rule:** only one open PR may touch `settled.ts` at a time.
2. **list-x** (S): list items at the PDF's indent, inside the column.
   - **Cause:** every list line on the kit's page 1 is drawn 5 pt right of the PDF's on both
     edges, so it runs 5 pt past its column (criterion 3 = 57).
   - **Change:** take a pinned line's left edge from the line map's x, and the live indent from the
     look's `leftmargin` (#576 carries it).
   - **Files:** `apps/web/lib/pages/indent.ts`, `nodes/list.ts`.
3. **printed-furniture** (M): what the PDF prints around the text, drawn as printed.
   - **What:** heading numbers from `look.headings` `numberSample`, small caps from the look, the
     running head from the build's text at its place, and the abstract at its measured face and
     leading (12 pt in the PDF against 10.8 pt drawn). The line-number ruler comes last, as a crop
     of the build.
   - **Test:** criterion 8 (kit: 444).
   - **Files:** `nodes/heading.ts`, `sheets.ts`, `classlooks.ts`.
4. **breaker-params** (M): break lines while typing as this paper's TeX would.
   - **Change:** pass the paper's `tolerance`, `pretolerance`, `hyphenpenalty` and
     `emergencystretch` (the prelude already prints them) from the look to `breakText`. When the
     paper loads microtype, give each line 2% glyph shrink and stretch plus the protrusion of its
     last character. Indented blocks, like the abstract, break to their own measure.
   - **Test:** criterion 16, at least 90% of body paragraphs. Record `main`'s figure first: today
     11 of 17 twocol paragraphs and 13 of 21 kit paragraphs differ.
   - **Files:** `lines.ts` (heavily changed by #577), `packages/layout/src/breaker.ts`, `styles.ts`.
     Starts after line-fit.
5. **land-once** (M): one build lands in one frame.
   - **Cause:** the line map, rectangles, crops and look arrive and apply separately, through three
     separate line-map fetches (`settle.ts:351`, `printedfeed.ts:157`, `hardfeed.ts:102`).
   - **Change:** hold the pieces until all are in (a short timeout for crops only), then apply them
     at once, keeping the caret's line at the same height in the window.
   - **Test:** criterion 17 (twocol 9, kit 10).
   - **Starts after** line-fit and quiet-page; `printedfeed.ts` is also printed-inline's.

**Risks Fable named that are still open:**

- `settled.ts` is the most intricate file; regressions with floats, footnotes and the one-column
  appendix are likely. Check kit pages 4 and 7 by eye.
- Live column breaks only approximate TeX's, so criterion 15 may not reach zero.
- Narrowed letters (line-fit) change where the caret is drawn.
- With the notes gone, the person has no on-page signal when Pages is unsure. The indicator has to
  carry it.

## Part 6: merge order and shared files

**Order:**

1. The line-fit follow-up (the page-5 overlap).
2. feel-check-review. It makes the scorecard stricter, and adds the "parts" paper to CI.
3. quiet-page.
4. caret-undo.
5. rest-in-step-review.
6. printed-inline.

Any order works if a branch is ready first. After each merge, the next branch merges `main` in and
measures again. #577 is already on `main`, so every paused branch first merges 3843d27.

**Files several branches change** ("main" means #577's change is already there):

| File                                 | Branches                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| `tests/e2e/pages-feel.baseline.json` | main (#577), quiet-page, caret-undo, and feel-check-review once it adds its row  |
| `scripts/pages/feel/record.ts`       | main (#577), quiet-page, feel-check-review (both carry the same recorder change) |
| `docs/pages-feel.md`                 | caret-undo, quiet-page, feel-check-review                                        |
| `tests/e2e/pages-feel.spec.ts`       | printed-inline, feel-check-review                                                |
| `fixtures/digests.json`              | printed-inline, feel-check-review                                                |
| `packages/layout/src/settled.ts`     | main (#577), rest-in-step-review, and flow-delta next                            |
| `apps/web/lib/pages/view.ts`         | main (#577), rest-in-step-review (conflict in `typingOf`)                        |
| `pages-columns`, `pages-sizes` specs | main (#577), quiet-page (conflict at `pages-columns.spec.ts:405`)                |
| `pages-settle.spec.ts`               | quiet-page, rest-in-step-review                                                  |
| `pages-cite-aux.spec.ts`             | printed-inline, quiet-page                                                       |

**On a conflict in the baseline JSON**, take the lower of the two numbers only where both are
measured. Then run the feel check (with the kit) on the merged head and write what it measures. A
number above `main`'s is a regression to fix, not a baseline to raise.

**After a merge, check the PR's fixture changes.** A new fixture needs its line in
`fixtures/digests.json` (`node fixtures/digest.mjs`). If it has front matter, the count in
`packages/latex/src/parse.test.ts` changes too: `{ read: 33, raw: 3 }` on `main`, one more for
feel-check-review's `parts` paper. CI's `check` job fails otherwise.

<!-- OPS -->

## Part 8: a prompt to paste into a new session

Paste this into a new Claude Code session on this repository. Use the strongest Opus model as the
coordinator. Turn ultracode on, so it runs the work as workflows.

<!-- PROMPT -->
