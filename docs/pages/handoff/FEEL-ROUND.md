# Pages: hand-off for the "feels like editing the PDF" round

_This handoff began when the owner paused work at 05:42 UTC on 10 December 2026. Parts 0 and 4
record later merges, published PR heads, and local follow-up evidence. This file replaces Part 1
of [`NEXT-COORDINATOR.md`](NEXT-COORDINATOR.md) for this round. Follow its Part 2 where Part 7
here gives no different instructions._

Read this in order: **Part 0** (what to do first), then Part 1 (the goal and the owner's decisions).
The other parts are reference. Part 8 is a prompt to paste into a new session.

## Part 0: where things stand, and what to do first

**The goal** (owner, 16:05 UTC, 9 Dec): editing a paper in Pages should feel like editing the
actual PDF. Performance comes later. The advisor (a frontier reasoning model) plans and reviews; a strong coder model writes the code.

**Resume here · 12 December 2026.** The owner asked to shorten CI first. The target is
under a minute from push through all required checks. Keep the existing assertions.
[How to continue](TEST-LEDGER.md#how-to-continue) covers parallel work, the last valid
recording and recovery after a cloud restart. [The audit](CI-AUDIT.md) lists individual
test costs. Use this checkpoint over conflicting historical launch instructions.

**Merged on `main` through `6aef53b7`**

| PR                       | What the owner gets                                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #569 REST-IN-STEP        | A paper at rest sits at TeX's positions, instead of drifting 6 pt per paragraph.                                                                                                                                                   |
| #570, #571               | Pages is on by default; the old visual view is offered to no one.                                                                                                                                                                  |
| #567, #572 TITLE-OVERLAP | A list item that goes on into the right column is no longer drawn back over the left column or over the next item (it showed after the owner's title edit).                                                                        |
| #573 FEEL-CHECK          | The scorecard: `tests/e2e/pages-feel.spec.ts`, 17 numbers per paper (Part 3).                                                                                                                                                      |
| #574, #575 BIB-FIT       | The reference list is drawn on its page. Before, that page was blank.                                                                                                                                                              |
| #576 PAPER-SPACING       | The paper's own gaps between paragraphs, around lists, headings and displays.                                                                                                                                                      |
| #577 LINE-FIT            | A landed line keeps its word spaces; its letters give the rest, within 3%. **Merged by auto-merge at 05:54 UTC, after the pause, with one known defect on the owner's paper** (a paragraph drawn over the next on page 5; Part 4). |

- #579 landed as `f7e91a38` with all eight required PR checks green. It repairs the cross-column
  test's route handling. [PR #579](https://github.com/pranav-ramanathan/PaperWeave/pull/579)
- #582 landed as `52c6cf06` and keeps mixed inline text on the PDF's baselines. All eight required
  checks passed on the merge commit. [PR #582](https://github.com/pranav-ramanathan/PaperWeave/pull/582) ·
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48678040909)
- #584 landed as `93ee7f31`. It updates only workflow guidance, including how to verify changes
  in the real editor. [PR #584](https://github.com/pranav-ramanathan/PaperWeave/pull/584) ·
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48967095252)
- #585 landed as `29b76a2c` and updated this handoff. [PR #585](https://github.com/pranav-ramanathan/PaperWeave/pull/585)
- #581 landed as `739afc37`. Text after an edited paragraph moves by whole rows while a build
  catches up. All eight required checks passed on the merge commit.
  [PR #581](https://github.com/pranav-ramanathan/PaperWeave/pull/581) ·
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48977818512)
- #580 landed as `579fec6b`. Pages makes room for wrapped lines so they clear the following text.
  All eight required PR checks passed. The post-merge owner-paper scorecard matched the staged run.
  [PR #580](https://github.com/pranav-ramanathan/PaperWeave/pull/580) ·
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49000213847)

- [#586](https://github.com/pranav-ramanathan/PaperWeave/pull/586) landed as `ccca63e4`.
  It adds a local caret check on save. Full CI still runs the browser checks.
  [Main CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49017878406)
  failed Pages acceptance on `adenkf`. A similar aborted request occurred before #586.

- #588 landed as `3a0f2d8c` with the combined test-speed changes.
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49027392588)
- #589 landed as `a7a6edf9` and spread the same Pages coverage over six runners. All checks
  passed in 9m 49s. [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49031403862)
- #590 landed as `df48fc08` and narrowed CI browser setup to Chromium Headless Shell where
  Chromium is needed. [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49032541458)
- #592 landed as `4e2dfb99` and moved Pages to eight runners. All required checks passed in
  8m 52s. [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49036699980)
- #593 landed as `6aef53b7` and overlapped Compose, Chromium and TeX setup. Median Pages setup
  fell from 86.5 s to 66 s, and all required checks passed in 8m 10s.
  [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49037551478)

**Published product branches awaiting verification**

| Branch                    | Pushed head | Verification pending                                                                 |
| ------------------------- | ----------- | ------------------------------------------------------------------------------------ |
| `pages/feel-check-review` | `02a42c84`  | Complete the remeasured scorecard and verify the baseline update.                    |
| `pages/quiet-page`        | `5ac3ca74`  | Verify the indicator and release behavior, then repeat the owner-paper check.        |
| `pages/caret-undo`        | `12c34c4d`  | Verify title setup and caret/undo in the browser, then repeat the owner-paper check. |
| `pages/printed-inline`    | `be6f7aeb`  | Verify citation behavior and repeat the public and owner-paper comparisons.          |

Part 4 retains the original work-at-pause evidence and identifies the historical heads.

**What to do first, in order:**

0. **Check `main`'s CI.** Use the post-merge CI link for the latest commit above. If a required
   check on `main` fails, investigate it first.
1. **Bring the machine back** (Part 7, "The machine"): Docker and the TeX image, then the kit.
   - **The kit stays outside the repo.** Check existing private attachments and extracted files
     first. Ask for `icml2027.zip` only if the verified copy is unavailable. It must be the file the baselines were measured
     with: 228,248 bytes, sha256
     `52384a2a4f32e562755e44ced55a58f857f8706425f2f04904190f613531801e`. If it differs, tell the
     owner, and measure a new `main` row before judging any branch. Unzip it outside the repo and
     point `FEEL_ICML_KIT` at the folder that holds `example_paper.tex`.
   - The full owner-kit scorecard on `4f2d711b` is complete. The only values above the committed
     baseline were criteria 1, 10 and 15 (37, 93 and 46, respectively). Preserve Part 3's historical
     rows. Measure each base and candidate under the same conditions.
2. **Continue the CI work** using [the restart ledger](TEST-LEDGER.md#how-to-continue).
   Verify the separate acceptance-setup branch live before opening a PR and keep tracing
   the acceptance aborts. The eight-runner Pages matrix and overlapping setup are on `main`.
3. **Finish the four remaining branches**, one workflow each. Part 4 has each branch's next steps
   and Part 6 has the merge order. Merge current `main` into each candidate and compare with
   `tests/e2e/pages-feel.baseline.json`. Measure feel-check-review's base with the new check and
   remeasure `main` with that check after it lands.
4. **Start the next wave** (Part 5) once the current branches are on `main`. Run the feel check on
   `main` with the kit, have the advisor re-rank the work, then build flow-delta, list-x,
   printed-furniture, breaker-params and land-once.
5. **The owner can try the overlap fix on `main`.** The outgoing coordinator sent the Part 2
   trial steps at about 06:40 UTC on 10 Dec, with the page-5 caveat. After #580 merged, the
   coordinator reported the overlap fix in the conversation and asked for one Mac screenshot of a
   paragraph just after its build lands. Treat the earlier instructions in Parts 2 and 8 to send
   that notification and request as completed milestones.

### Words used here

- **The kit, the owner's paper:** the official ICML 2027 author kit's `example_paper.tex`, as the
  owner uploaded it (`FEEL_ICML_KIT`). Its feel row is `icml2027-kit`. It is not the owner's own
  manuscript. `ACCEPT_ICML_KIT` is a different kit (ICML 2026), used only by
  `pages-accept.spec.ts`.
- **Slot:** a builder's own web port, sync port and database (Part 7), so that browser runs do not
  collide.
- **A build lands:** the new build's line map, look, crops and PDF arrive, and the page redraws
  from them.
- **At rest:** after an edit, once the page has drawn the same thing for 30 frames in a row
  ([`../../pages-feel.md`](../../pages-feel.md)).
- **Pinned:** a paragraph drawn on TeX's own line breaks from the line map (`.pg-set`, which does
  not wrap).
- **Judged, unjudged:** a block is judged when it is built and none of its atoms is drawn unlike
  the PDF (`judged()` in `apps/web/lib/pages/view.ts`, about line 592). Typed-in blocks, and blocks
  holding an atom drawn as LaTeX, are unjudged.
- **The look:** what `learnLook` reads from the build's prelude line: faces, sizes, gaps.
- **Line map:** the build's map from the source to the PDF's lines.
- **"kit 1 = 37", "4: 2→0":** a criterion from Part 3 on that paper; with an arrow, before → after.
- **Edit 2, edit 10:** the feel check's scripted edits, numbered; edit 10 is the four undos.
- **after-2:** the name of a builder's own feel run.
- **Wave 1:** the plan's first steps: feel-check, paper-spacing, rest-in-step and line-fit.
- **Copied and Perturbed, real-tikz:** test papers. Copied and Perturbed is the acmart `sigconf`
  two-column paper in `research/pdf-edit/corpus2/copied-perturbed/`, used by
  `pages-columns.spec.ts`; real-tikz is `fixtures/real-tikz/`.
- **The gate:** the shared script that limits browser runs at once (Part 7).
- **Ultracode:** a Claude Code session mode in which the coordinator runs each substantive task as
  a multi-agent workflow (the Workflow tool). In this round it came from the session's effort
  setting: the session showed "Ultracode is on" at 17:18 UTC on 8 Dec, and the owner did not type
  the word. Turn it on the same way in the new session, and check that the session confirms it.

## Part 1: the goal and the owner's decisions

These are standing. Do not ask again.

| When (UTC)         | The owner said                                                                                                                                                                                                                                        | What it means                                                                                                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9 Dec 16:05        | "Okay abandon everything I just want the editing of the pdf to feel like I am editing the actual pdf focus and worry about nothing else we can fix the performance later use [the frontier reasoning model, named] as an advisor to get to this goal" | The one goal. Everything else is dropped. The advisor advises, plans and reviews; it is read-only.                                                                                                                                                  |
| 9 Dec 16:19        | "turn auto merge on"                                                                                                                                                                                                                                  | Every PR gets squash auto-merge as soon as it opens.                                                                                                                                                                                                |
| 9 Dec 19:12        | "pages should be on by default I don't want the other visual view"                                                                                                                                                                                    | Done in #570 and #571.                                                                                                                                                                                                                              |
| 9 Dec 19:19        | (not the owner's words: the coordinator's comment on #569, applying the 16:05 "we can fix the performance later")                                                                                                                                     | `pages-perf` numbers are recorded, never a reason to hold a PR.                                                                                                                                                                                     |
| 9 Dec 21:11        | "keep going, tell me when I can try it"                                                                                                                                                                                                               | Tell them when they can try it. Paper-spacing and line-fit are both merged (05:54 UTC 10 Dec); the steps went to them in chat with this hand-off at about 06:40 UTC (Part 0, step 5). Send one push notification when the page-5 overlap fix lands. |
| 9 Dec 23:44        | "yes to both, go ahead"                                                                                                                                                                                                                               | (a) Notes, pills and strips leave the sheet for one quiet toolbar indicator. This reverses decision D7 in [`../DESIGN.md`](../DESIGN.md); quiet-page records it there. (b) The S3 prune, which is done.                                             |
| 10 Dec 01:15–01:20 | "Like we don't care about repeat, we don't care about performance, right? … I just want a working product, and then we can look at improving efficiency."                                                                                             | `repeat`, `pages-perf`, `timing` and `slow` never hold a PR. The owner does not want to babysit merges.                                                                                                                                             |
| 10 Dec 05:42       | "pause the work here"                                                                                                                                                                                                                                 | This hand-off.                                                                                                                                                                                                                                      |

**Rules from earlier that still hold:**

- **Models.** The owner chose two models. The advisor is a frontier reasoning model: it plans and
  reviews, read-only. A strong coder model writes all the code: builders, skeptics, fixers. The
  fast class writes no code. Committed text names the classes only, so the prompt in Part 8 has
  `<ADVISOR_MODEL>` and `<CODER_MODEL>` to fill in; the outgoing coordinator gave the owner a filled-in copy in chat at about 06:40 UTC on 10 Dec. If the owner no longer has it, ask them which two models.
- **Code.** No "icml" in product code. Fix causes by reading what the build prints, never by adding
  a case for one class.
- **The ICML kit.** Never commit it, or long passages from it: it has no licence to redistribute.
- **CI speed work.** The owner gives standing approval for workflow scheduling and setup changes
  for this work. Keep the existing required checks and test assertions intact.
- **Git.** Never rewrite pushed history (merge `main` in; no rebase, amend or force-push). Never
  a bare `git stash`.
- **GitHub.** Only `gh api` REST. `gh pr` and GraphQL are refused here.
- **Tests.** Never loosen, skip, quarantine or retry one to get green.

**The advisor's "stop doing" list** (from its plan; still the reviewers' checklist):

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
evidence so far is from headless Linux, and the advisor expects the Mac to look different: the
`text-rendering: geometricPrecision` part of #577 probably changes nothing there.

## Part 3: the scorecard (the feel check)

`tests/e2e/pages-feel.spec.ts` edits each paper the way a person would, and records every frame:
typing, landing, scrolling, undo. `scripts/pages/feel/*` turns the frames into 17 numbers per
paper. [`../../pages-feel.md`](../../pages-feel.md) says what each counts and how; its "Main's
numbers" table is stale, so read the JSON.

| #   | Counts                                                                                | Group             |
| --- | ------------------------------------------------------------------------------------- | ----------------- |
| 1   | Two drawn lines overlapping by more than 0.5 pt, or text over another block's picture | never broken      |
| 2   | A drawn line hidden or clipped                                                        | never broken      |
| 3   | A line ending more than 1.5 pt past its column                                        | never broken      |
| 4   | A word space under 2/3 or over 2× the face's own                                      | never broken      |
| 5   | At rest, a PDF line not drawn within 0.5 pt (right edge 1.5 pt)                       | at rest = the PDF |
| 6   | At rest, a column or page starting on a different line from the PDF                   | at rest = the PDF |
| 7   | Something on the sheet the PDF does not print (source, keys, notes, marks)            | at rest = the PDF |
| 8   | Something the PDF prints that is not drawn (running head, numbers, small caps)        | at rest = the PDF |
| 9   | While typing, a line above the caret moves                                            | typing            |
| 10  | While typing, a block below moves by other than whole lines                           | typing            |
| 11  | The caret not at the character just typed, or off screen                              | typing            |
| 12  | A new paragraph (Enter) more than 0.5 pt off the paper's own gap                      | typing            |
| 13  | Saved bytes that are not exactly the edit                                             | typing            |
| 14  | When a build lands, a line outside the edit moves                                     | landing           |
| 15  | When a build lands, a line changes column or page                                     | landing           |
| 16  | A body paragraph the page's own breaker breaks differently from TeX                   | landing           |
| 17  | Two builds on the page in one frame                                                   | landing           |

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

**One exception:** a PR that changes what the check counts, not Pages, may raise numbers, but
only from a run on `main` and with each rise shown to come from the new counting.
feel-check-review is such a PR (Part 4).

**CI runs `article` and `twocol` only.** The kit's row runs only on a machine where `FEEL_ICML_KIT`
is set, so a PR can make the owner's paper worse and still be green. That already happened on
#569 and #577. Every Pages PR pastes the kit's row before and after, and the reviewer refuses a PR
without it. That holds after feel-check-review's "parts" paper is in CI too: "parts" catches the
same kinds of regression, not all of them. A kit run took about 14 minutes in this round
(`docs/pages-feel.md` says 9, measured earlier).

## Part 4: branch status and next steps

Each section says what the owner will see, the cause, what was checked, what is open, and the
next steps. They are in merge order (Part 6). The original notes used `3843d27` as the integration
point. For fresh comparisons, use current `main` and follow Part 0, step 3. To pick a
branch up in a new container, see Part 7, "Worktrees". Line numbers in "Cause (main's code)" are on 3843d27; the others are the branch's, unless marked.

The PR drafts in [`feel-round/pr-drafts/`](feel-round/pr-drafts/) are the builders' own, as they
were at the pause. Their numbers and placeholders need filling from new runs, and their
file:line references are from db2442c, before #577 moved lines in `lines.ts`, `view.ts`,
`settled.ts` and `pages-view.css`: check each against the merged head. The probes and
replay scripts the builders left are in [`feel-round/probes.md`](feel-round/probes.md).

### Test speed and the failed acceptance check

The published speed batch `1be3a6b6` was a precursor to #588, which merged scoring, bridge,
build-wait, setup and invariant changes. #589 and #592 changed Pages scheduling. #590 and #593
changed browser setup. The owner approved the CI work, and required checks stayed in place.
The [restart ledger](TEST-LEDGER.md#how-to-continue) records the CI runs, the one-time live-paper
waiver for #588, and the separate acceptance and diagnostics branches. The `adenkf` and
`amortized-evidence` aborts remain unresolved.

The last complete owner run on the tree of #586 was on PR head `30ba8bed`. Its 17 scores,
in criterion order, were `26 20 37 28 1907 36 320 444 8 86 0 1 0 580 43 13 10`.
All 11 checkpoints matched. The post-merge run on `ccca63e4` was incomplete. Keep those
records distinct. Do not change the baseline to match an incomplete run.

### line-fit (#577 merged as `3843d27`, #580 merged as `579fec6b`)

#580 reserves space for the extra rows when a wide command wraps, fixing the reported page-5
paragraph overlap. All eight required checks passed on `fcf6e48d`, which has the same tree as the
merge commit. The owner-paper scorecard on `579fec6b` matched the staged run.
[PR CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48998151793) ·
[Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/49000213847)

Earlier in #580, required checks failed on `58e82502`. On local `fc236b9f`, page 5 was clear and
the owner-paper scorecard measured criterion 1 at 26, criterion 10 at 88, and criterion 15 at 46.
Criteria 10 and 15 exceeded their targets (86 and 45).
[Earlier PR CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48647468802)

**What the owner sees.** When a build lands, the paragraph just typed goes back onto TeX's lines
and keeps its word spaces. Before, a landed line on the owner's paper read "will bealmostentirely
electronic,". A space now stays between 2/3 and 2× the face's own, and the line still reaches its
column edge because its letters are drawn up to 3% narrower (or wider on a loose line).

**Causes, in the PR body with file:line:**

1. On `main` the page measured and drew its text hinted: `canvasMeasure` sets no
   `textRendering`, and the CSS sets no `text-rendering`. Lines came out about 2% wider than
   TeX's, and on a landed line all of that went into the spaces.
2. `SHRINK = 3/4` let a space shrink to a quarter of the face's space.

Fixing those turned up three more:

3. Rounding of glyph advances at the scaled size, fixed by a stepped search.
4. Unjudged blocks kept on TeX's lines though too wide (`view.ts:611-614`), now refitted with
   `LAST_SHRINK`.
5. In `settled.ts`, `fits()` allowed a box exactly a third with no slack, which sent a display to
   the next page.

The branch sets `SHRINK = 1/3`, `STRETCH = 1`, `LAST_SHRINK = 3/4`, `FIT = 0.03` (`lines.ts`) and
`text-rendering: geometricPrecision` (`pages-view.css`).

**Checked:**

- Unit tests: 940 of 940 on 66330a8 (the code is the same as the head's), and the full
  `pnpm test` gave 2180 passed. Lint and typecheck pass.
- Five `settle.test.ts` tests fail on `main`, and so does `pages-line-fit.spec.ts:236`.
- Browser batches: 62, 45 and 49 passed.
- CI on dcef547: every check green (`repeat` passed 65 of 65), and auto-merge merged it after
  the pause.

**Feel numbers** (`main` → branch):

| Paper                   | Lower                                  | Higher                             |
| ----------------------- | -------------------------------------- | ---------------------------------- |
| article                 | 4: 2→0, 5: 63→14, 10: 12→0, 14: 111→96 | none                               |
| twocol                  | 4: 654→0, 5: 394→312, 10: 3→2          | none                               |
| owner's paper (the kit) | 4: 1220→28, 5: 2274→2207, 9: 24→23     | **1: 26→37, 10: 86→93, 15: 45→46** |

The baseline only lowers numbers. The original limits for those three criteria stayed in place,
so #577's kit run failed.

**The advisor's review** (read-only, not posted on GitHub). "PR #577 does the line-fit step and its stated
causes hold up, but it lands one new visible defect on the owner's paper." The findings were not
yet checked by a skeptic when the work stopped; check them first.

1. **Should-fix: a new overlap on page 5 (criterion 1: 26 → 37).**
   - **Where:** the citing paragraph on page 5 is drawn two rows too long, and its last line sits
     over the first line of the next paragraph.
   - **Why:** with unhinted widths, the page's own breaker now picks TeX's breaks for this unjudged
     block, which holds `\yrcite` and `\cite` drawn as LaTeX. Two of those lines are too wide even
     at a quarter space, so the browser wraps them onto rows the layout never counted.
   - **The gap in the code:** the `!lines` branch (breakText with `overfull`, `view.ts:617-641`)
     never checks `tooWide`, so `wraps` stays false.
   - **Fix:** after `breakText` in that branch, if the kept overfull lines are still `tooWide` at
     `LAST_SHRINK`, break again by first fit so every row is one the layout counts. Or set `wraps`.
   - **Proof wanted:** a failing test first, and criterion 1 on the kit back to 26 or lower.
   - **Where to do it:** a follow-up PR from `main`, named "Pages LINE-FIT, after review: …",
     on a new branch (for example `pages/line-fit-review`) and slot B.
2. **Should-fix: criterion 4 is 28 on the owner's paper, not 0.**
   - `LAST_SHRINK = 3/4` keeps the old squeeze for the two lines that hold `\textsuperscript` and
     `\url` drawn as LaTeX.
   - Accept it only as a stopgap. printed-inline must delete `LAST_SHRINK` and its `squeeze`
     parameter and bring criterion 4 to 0; say so in that PR.
3. **Should-fix: criterion 10 on the owner's paper, 86 → 93, with no cause found.**
   - At edit 2, seven more lines below the caret move by part of a line.
   - Before flow-delta touches `settled.ts`, log which block's height changes at edit 2, against
     `main`. Suspect: a fitted line's row being a pixel taller or shorter than an unfitted one.
4. **Minor: `typingOf` (`view.ts` about line 1941) now continues from the lines of the block
   where the caret's block starts.**
   - That is new behaviour, and only the kit's criterion 9 shows it.
   - Add a test that joining two paragraphs with Backspace keeps the lines above the caret where
     they were. The test must fail on `main`.
5. **Minor: `fits` in `settled.ts` (about line 571) gained half a pixel of slack**
   (`give <= GIVE * boxes + FIT`).
   - Keep it for now. When `between`/`fits` is next touched, find the 1 px baseline shift and
     remove both this slack and the third-of-a-box give.
   - This may also explain the rise in finding 3 and real-tikz's line, now 1.5 pt off.

**Other points to check in review** (from the read of the branch):

- **The feel recorder changed in the same PR.**
  - `record.ts` `faceOf` now measures unhinted when the element is.
  - `breaks.ts` (criterion 16) measures a space as TeX's `\fontdimen2`.
  - The PR says `main`'s numbers are the same with the new recorder, but no log of that was found.
- **One test was shortened.** `pages-sizes.spec.ts:351` shortened its sentence; the long-sentence
  path (an atom drawn as LaTeX making a line too wide) has no browser test now.
- **The plan said** line-fit stays in `lines.ts`, `settle.ts` and the CSS. It also touches
  `view.ts` and `settled.ts`.

**The original #577 integration identified conflicts for two branches:**

- **rest-in-step-review:** `view.ts` `typingOf` (one textual conflict; both rewrite how `from`
  and `was` are found). Both also change `settled.ts`, which merges cleanly but needs the feel
  check and the settle and typing specs again.
- **quiet-page:** `pages-columns.spec.ts` around line 405. Line-fit expects 4 hidden lines on
  Copied and Perturbed; quiet-page expected 7, through a new `settledOn` argument. Keep the
  argument, then take the number the merged head measures.

**Original follow-up plan for #580**

1. Branch from `main` (3843d27 or later).
2. Run a skeptic on findings 1 and 3; nobody has checked them yet.
3. Fix finding 1 with a failing test first. Add the Backspace test (finding 4).
4. Find the cause of criteria 10 (86 → 93, finding 3) and 15 (45 → 46, named by no finding) on
   the kit, edit by edit, against db2442c (`main` before #577). Fix them in the same PR if the
   cause is #577's. If a cause is elsewhere, name it in the PR and give it its own PR before the
   re-rank (Part 5).
5. **Done when** the kit run on the PR's head has criterion 1 at 26 or lower, 10 at 86 or lower, 15
   at 45 or lower, and no other number above the baseline. Until then the kit's check on `main`
   stays red, and every PR says so.
6. Show that `main`'s numbers did not change under #577's recorder: run the feel check at db2442c
   with 3843d27's `scripts/pages/feel/record.ts` and `breaks.ts`, and paste both rows in the PR.
   Put back a browser test for a line made too wide by an atom drawn as LaTeX (the long sentence
   that `pages-sizes.spec.ts:351` lost).
7. Leave findings 2 and 5 to their owners: printed-inline (2) and the next change to
   `between`/`fits` (5).
8. The `pages/line-fit` branch and its worktree can be removed; its PR is merged.

### feel-check-review (`pages/feel-check-review`, historical head 1c15620, slot E, no PR yet)

A follow-up to the merged #573, fixing the advisor's review of it. It changes the check, not Pages.

**What it does.**

- **A third CI paper, "parts"** (`fixtures/pages-feel/parts/main.tex`), written in our own words.
  It has the parts of an ICML paper the two CI papers lack: footnotes, a figure and a table at a
  column's top, a lemma and a proof, a small-caps heading, `\url` and `\verb`, a list, and a
  one-column appendix. CI's `pages-part` job runs it with no kit needed, so CI can finally see
  regressions of the kind the owner's paper has.
- **The check counts more:**
  - lines that vanish, frames that flash blank, and paragraphs rebroken below the caret (9, 10, 14);
  - letters drawn more than 3% off the PDF's size (5);
  - the status bar, sticky notes, margin marks and a title's focus box over a sheet (7);
  - a line counted as jumped only against the nearest landed copy of its words (15).
- **Numbers that fall because less was measured now fail.** The baseline gets a `measured` count
  per paper.

**The review's findings and their fixes:**

| #       | Finding (upheld as)                                                                    | Fixed by                                                                              |
| ------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 1       | CI never runs the owner's kind of paper (should-fix)                                   | 4dbd587, the "parts" paper (`parse.test.ts` count to `read: 34`, `digests.json` line) |
| 2       | 4 and 5 miss letters drawn smaller (refuted in the second round, done anyway)          | f19b44f, `SIZE_SHARE = 0.03` in `rest.ts`                                             |
| 3       | Vanished lines, blank frames and rebreaks below the caret counted nowhere (should-fix) | f19b44f, `rebroken()`, "gone" maps, `typedBlocks()` in `frames.ts`                    |
| 4       | 7 exempts the status bar and sticky things, and never scans the galley (should-fix)    | b80a5d8, the same `record.ts` change as quiet-page's; `pages-feel-recorder.spec.ts`   |
| minor 1 | 15 counts a far sheet's repeat as a jump                                               | f19b44f                                                                               |
| minor 2 | Numbers fall when less is measured                                                     | 4dbd587, `measured` and `fewer()` in `score.ts`                                       |

**Checked on 1c15620:**

- **Unit tests:** 121 passed (feel scripts and `parse.test.ts`). 13 of the 35 new feel tests fail
  on `main`.
- **The recorder spec:** its 4 tests fail on `main` and pass on the branch.
- **Lint:** clean. Typecheck was last run on 20f76df.

**Open:**

1. **The baseline is not written yet.** It has no `measured` section and no `parts` row, so every
   feel paper fails. The last full run (after-2, before the last two commits) failed for that
   reason, as expected.
2. **"parts" has never got through all 7 edits.** It failed clicking the list item; 15f8603 moved
   that edit, untested. That commit says Pages draws the item's first line past its column and
   clips it, a real defect "parts" will now count.
3. **`main`'s numbers rise under the stricter check** (after-2, against #576's baseline):
   - article: 7 is 1 (0), 14 is 112 (111);
   - twocol: 2 is 28 (22), 5 is 484 (394), 7 is 31 (23);
   - the kit: 2 is 37 (22), 5 is 2310 (2274), 7 is 498 (320), 10 is 88 (86), 14 is 652 (580).

   Only the rises in 10 and 14 are shown to come from the stricter check (a replay of the same
   frames with the old and new counting).

4. **Not merged with `main` (#577).** The merge is predicted clean, but every number must be
   measured again.
5. **The PR draft has placeholders:** `TESTS_TABLE`, `RECORDER_RESULT`, `FEEL_TABLE`, `WHY_ROSE`,
   `SPECS_RUN`, `NOT_CHECKED`, `LEFT_OPEN`.
6. **CI time.** Before the six-runner schedule, `pages-part (1)` took 24m 46s on `main`
   against a 30-minute timeout. Check the current eight-runner schedule with "parts" and the recorder
   spec. Use Part 1's standing approval to adjust the scheduling if needed. Keep the existing
   required checks and test assertions intact.

**The one exception to "numbers only go down".** This PR changes what the check counts, so
`main`'s own numbers rise with no change to Pages. It may write those higher numbers into the
baseline, only:

- from a run of the new check on `main`;
- with each rise shown to come from the stricter counting, by replaying the same recorded frames
  with the old and the new counting. The builder's two replay scripts were never committed; they
  are in [`feel-round/probes.md`](feel-round/probes.md): `replay.mts` for 9, 10, 14 and 15, and
  `rest-replay.mts` for 5, 6 and 8.

Any rise the replay does not explain is a Pages defect to fix or name, not to record.

**Next steps:**

1. Merge `main` (3843d27). Re-run the unit tests, typecheck and lint.
2. Run the recorder spec and the feel check with the kit and `FEEL_DEBUG=1`, on slot E. "parts"
   must get through all 7 edits.
3. Run the new check on `main` (3843d27) and attribute every rise, as above.
4. Write the baseline from the merged head's run:
   - a `measured` count per paper;
   - a `parts` row;
     - the risen and fallen numbers;
   - the kit's 1, 10 and 15, which #577 raised: if the line-fit follow-up is not on `main` yet,
     write `main`'s baseline number plus only the rise the replay attributes to the new counting,
     never the merged head's own number. Say in the PR that these three still fail until the
     follow-up merges.

   Run once more to show it passes, and lower one number by hand to show it fails.

5. Open the PR from
   [`feel-round/pr-drafts/feel-check-review.md`](feel-round/pr-drafts/feel-check-review.md),
   filled in, with the before and after tables and the kit's row. Title: "Pages FEEL-CHECK, after
   review: …". Then auto-merge. Watch the `pages-part` shard times.
6. Merge it before quiet-page and caret-undo if you can. They then re-measure under the new check,
   instead of resolving the baseline by hand.

**Conflicts:**

- **`docs/pages-feel.md`:** with quiet-page.
- **The baseline:** with quiet-page and caret-undo. Re-run and write it; never hand-merge numbers.
- **`fixtures/digests.json`:** shared with printed-inline. Each adds its own fixture's line, and
  they merge cleanly; run `node fixtures/digest.mjs` after.

### quiet-page (`pages/quiet-page`, historical head cc79579, slot D (was G), no PR yet)

**What the owner sees.** Nothing Pages says is drawn on the page area any more.

- **The status** ("ahead of the PDF", "Approximate: N parts", "matches the PDF", a build error)
  is one quiet line at the right end of the toolbar row, after a coloured dot.
- **The dot** opens the details: notes, the parts not drawn as in the PDF, the build error with
  "Show line", and the paper setup strip.
- **On the sheet:** margin marks show only on hover, focus or selection; the title has no focus
  box; Pages never asks you to reload.

This reverses D7 at the owner's yes (23:44 UTC, 9 Dec). The branch's `docs/pages/DESIGN.md`
records it.

**Cause** (main's code):

- `PagesView.ts:204` puts `.pages-bar` inside the scroll area, sticky over the sheet
  (`pages-view.css:327-328`).
- `features/settle.ts:606` (`statusLine`) fills that bar.
- `PagesView.ts:522`, `:600` and `features/pageone.ts:69` put notes and the setup strip above the
  first sheet.
- `nodes/unprinted.ts:65` draws marks over the left column's line ends.
- `nodes/title.ts:285` draws a focus box round the title.
- `covered.ts:113` says "Reload the page to see it".

**Checked:**

- **The stricter recorder fails on main** (the branch's tests with main's app code): article
  criterion 7 is 1; twocol 2 is 30 and 7 is 31; kit 2 is 38 and 7 is 498. Both
  `pages-quiet.spec.ts` tests fail too. The branch brings these to 0, 22, 23, 12 and 320, and
  lowers kit 2 in the baseline from 22 to 12.
- **On cc79579:** typecheck, lint and unit tests pass.
- **On earlier heads:** 62 passed across 11 spec files.

**Open:**

1. **Kit criterion 8 is 445 against 444**, at the "start" moment only.
   - **The line:** the first line of page 5's paragraph under "2.10 Citations and References".
   - **What the agent's probe found** (`zz-qp-probe.spec.ts`, ignored by git; a copy is in
     [`feel-round/probes.md`](feel-round/probes.md)): at
     scroll 0 that line's first `[data-line]` piece has one zero-size client rect. It has a normal
     rect after `scrollIntoView`.
   - **What the recorder does:** it drops rects without height (`record.ts` around 416/475/521/614
     on the branch, 421/480/526/619 on 3843d27),
     so the line counts as not drawn.
   - **When:** it appeared after BIB-FIT (#574) was merged in. Main reads 42 lines there, the branch 43.
   - **Cause unknown.** Either a line the page really loses, or a recorder artefact.
2. **No feel run on cc79579** against `main`'s post-#576 baseline.
3. **The full spec sweep never ran on the merged heads.** The builder's list (43 files in
   `tests/e2e/`): pages-accept, pages-big-paper, pages-box-alarms, pages-caret, pages-cite-aux,
   pages-click-caret, pages-columns, pages-conflict, pages-faces, pages-figure, pages-footnotes,
   pages-furniture, pages-habits, pages-handoffs, pages-honest-words, pages-invariants,
   pages-latex-typing, pages-multifile, pages-onscreen, pages-pagebreaks, pages-pageone,
   pages-pdf-overlay, pages-pdf, pages-pictures, pages-settle, pages-sizes, pages-table,
   pages-theorem, pages-type, pages-typed-latex, pages-unsupported, pages-where-keys-go,
   pages-keys, pages-title, pages-rails, pages-insert, pages-lists, pages-dialog-caret,
   pages-clipboard, pages-coedit, pages-footnotes-foot, editor-shell and keys.
4. **The PR draft is out of date:**
   - it does not cite the 23:44 yes;
   - it still has the `SPECS_RUN` placeholder;
   - its feel numbers are from before #574;
   - its "every other criterion equals the baseline" is not true yet.

   The branch's `docs/pages-feel.md` paragraph has the same last error.

**Next steps:**

1. **Run the probe** (copy it from [`feel-round/probes.md`](feel-round/probes.md) to
   `tests/e2e/zz-qp-probe.spec.ts`) in a detached worktree of db2442c, the branch's base, where 444
   was measured, and of `main` (3843d27). Does the same line have a zero-size first rect there? If
   not, bisect the branch's app changes after the #574 merge: `PagesView.ts` (the bar moved out of
   the view), `features/settle.ts`, `covered.ts`/`honest.ts`, `unprinted.ts`.
2. **Fix the cause with a test that fails without it.** If it is a recorder artefact (a zero-height
   first rect at scroll 0), fix it in `record.ts` on feel-check-review, which merges first, with a
   unit test in `feel.test.ts`. Then merge `main` into quiet-page and measure again. Never raise
   the baseline, and never open quiet-page's PR with 445.
3. Merge `main`. Run the feel check with the kit, and lower any numbers it measures lower.
4. Run the 43-file sweep (item 3), plus `pages-quiet`, `pages-status`, `pages-clear`, `pages-bib-far` and
   `pages-spacing`. Then lint, typecheck and unit tests.
5. **Open the PR** from [`feel-round/pr-drafts/quiet-page.md`](feel-round/pr-drafts/quiet-page.md),
   refreshed and citing the 23:44 yes. Then auto-merge, the advisor's review, skeptics and fixes.
6. Delete the probe spec from the worktree.

**Not done, says the draft:** comments (`nodes/comment.ts`) are still drawn on the page; at 400%
zoom the status scrolls away; no screen-reader check. The old sticky `.pages-bar` and `.pg-which`
CSS rules are now unused.

**Conflicts likely:**

- **`docs/pages-feel.md`:** with feel-check-review (criteria table) and caret-undo (both insert
  after line 238).
- **The baseline JSON:** with caret-undo (adjacent kit lines).
- **`pages-columns.spec.ts:405`:** with line-fit.

### caret-undo (`pages/caret-undo`, historical head 6c0c6f8, slot F (was H), no PR yet)

**What the owner sees.**

- **A click** just before the first word of a line in a paragraph they have just typed in puts the
  caret at that line's start, and the next letter goes there. Before, the caret was drawn at the
  end of the line above.
- **After Mod+Z or a redo**, the caret goes to the change, and the keyboard goes back to the text
  (even if the key was pressed in the title's field). The page scrolls the change into view.

**Cause** (main's code):

- **The click.** Where the browser may wrap a line by itself, Pages puts no element at the line's
  end (`lines.ts:905-906`). At such a wrap one text position is two places on screen. The
  editor's `selectionToDOM` picks the first (`domFromPos(pos, -1)`), and the page's own press
  handler `beside` (`view.ts:1835`, dispatch at `:1854`) keeps it.
- **Undo.** A history step reaches the view as a bridge projection
  (`packages/bridge/src/bridge.ts:436`) that sets no selection and asks for no scroll.

**The fix:**

- `keepSide()` and `showChange()` in `apps/web/lib/pages/selection.ts`, mounted in
  `features/keys.ts`.
- `PaperUndo` (`paper.ts`) now sets `undoing`/`redoing` during a step.

**Checked on 6c0c6f8:**

- Lint, typecheck and 733 web unit tests pass.
- The click test and the page-3 undo test fail with `main`'s `keys.ts` (caret at x 1140 against
  the line at x 825; caret off screen) and pass with the branch's.
- Article and twocol feel numbers equal the baseline from before #577 (twocol 4 measured 652
  against 654). `main`'s twocol 4 is 0 since #577, so measure again after merging `main`.
- Earlier, at 1b4c8e7, the specs near the change passed: 63 of 63.

**Open:**

1. **The title test fails in its setup**, not in the undo it tests
   (the title test, `pages-caret-undo.spec.ts:371`; it fails at line 403).
   - **What happens:** Ctrl+Home then Ctrl+Shift+End did not select the title, so the typed title
     went in front of the old one.
   - **How often:** 1 in 10 with `main`'s keys too, and 1 of 1 on the latest branch run.
   - **Cause unknown.** A 20-run probe with a key and selection logger was written but never run,
     and it is lost.
2. **The kit's feel check fails, all in edit 10 (the four undos).**
   - The numbers: criterion 2 is 23 against 22, 4 is 1222 against 1220, 5 is 2276 against 2274,
     and 8 is 447 against 444.
   - **The agent's explanation:** after the undo the window now ends on page 1, so the recorder
     reads different sheets, and page 5 is drawn in its quick form at rest. Not proven.
   - **Do not raise the baseline on that explanation.** Show which lines are counted, and whether
     `main` counts the same lines when its window is put in the same place. The advisor decides from
     that evidence, and the PR says so.
3. **The baseline numbers are from before #576 and #577.** The old run had kit 14 = 561, 15 = 39
   and 1 = 25 (the 25 is already in the branch's baseline). After merging 3843d27, set every number back to `main`'s (merging gives no conflict there, so the branch's kit 1 = 25
   would stay) and write in only what the merged head measures lower than `main`'s baseline; expect
   these to change. Left at 25 unmeasured, kit 1 hides behind #577's expected kit-1 failure, and
   once on `main` it would fail the line-fit follow-up at 26. Drop the
   old twocol 4 = 652 check: `main` is 0 there now. The CARET-UNDO paragraph in
   `docs/pages-feel.md` needs the new numbers.
4. **The specs near the change were not run on 6c0c6f8.** The last such run was 63 of 63 on
   1b4c8e7.
5. **The PR draft has placeholders:** `CLICK_EVIDENCE`, `CLICK_BRANCH`, `SPECS_RUN`,
   `UNIT_COUNT` (733 tests in 90 files). Its numbers are from before #576.
6. **Not on this branch, from #574's review (criterion 11).**
   - **The steps:** on `fixtures/pages-bib/far`, Ctrl+End puts the caret in the empty
     `\nocite{*}` paragraph, which has no box. Down then selects the reference list, drawn below
     the window, and nothing scrolls. That happens on `main` too.
   - **Where it goes wrong:** the scroll that `go` (`apps/web/lib/pages/keys.ts:182-186`)
     and `arriveAt` (`nodes/hardview.ts:1910`) ask for is lost somewhere.
   - **What to do:** a separate small PR, with a failing browser test first.

**Next steps:**

1. Find why the title test's keys are sometimes lost. Write the probe again:
   `--repeat-each=20` on the setup of the title test (`pages-caret-undo.spec.ts:371`, its
   presses at lines 397-398), logging `getSelection()`
   after Ctrl+Home and after Ctrl+Shift+End, on slot F.
   - If it happens on `main` too, harden the test's setup: wait until the title's text is
     selected before typing. Say in the PR that it was already there.
   - Otherwise, fix it in the app.
2. Merge `main`. Run the new spec 10 times, then the specs near the change:
   - from the last run: click-caret, caret, keys, where-keys-go, typing, title, clipboard, coedit,
     figure, footnotes, headings, multifile, bib-far;
   - added: habits, latex-typing, typed-latex, pages, dialog-caret, hard, insert, math,
     invariants.
3. Run the feel check with `main`'s `keys.ts` and the branch's, on all three papers. Settle item 2
   above with evidence, and write the lower numbers into the baseline.
4. Open the PR from [`feel-round/pr-drafts/caret-undo.md`](feel-round/pr-drafts/caret-undo.md),
   filled in. Then auto-merge, the advisor's review, skeptics and fixes.
5. The bib/far scroll (item 6), as its own PR.

**Risks to review:**

- **Every press.** `keepSide` hears every press before the editor and the page (drag select,
  double click, figure and citation clicks).
- **Field editors.** `showChange` takes the keyboard back to the text after any history step, so
  field editors inside the pages (footnote and caption) lose it on undo, by design.
- **Other browsers.** Down, Up, Home and End onto a wrapped line's start still draw the caret at
  the line above. Not checked in Firefox, Safari or on touch.

**Conflicts:** with quiet-page in `docs/pages-feel.md` (both add a paragraph after line 238) and in
the baseline JSON (kit lines 1 and 2; keep both changes, then measure). With line-fit, the
baseline numbers interact: kit 4 and 5 have not been measured with both branches merged.

### rest-in-step-review (#581 merged as `739afc37`)

#581 passed all eight required checks on PR head `d62b4658` and on `739afc37`. Both commits have
the same tree. #580 includes this merge.
[PR CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48975917568) ·
[Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48977818512)

Earlier in #581, `pages` passed on `d7a9dce0` and required browser checks failed. The owner-paper
scorecard on that head measured criterion 10 at 144. Local `f5c682a7` measured criterion 10 at 88.
Criterion 14 at edit 3 was 28, compared with 26 on the archived `8da05c12` run.
[Earlier PR CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48678341854)

On historical `fa30f0ed`, the public `twocol` scorecard failed criteria 10 (29 vs 2), 14
(515 vs 419), and 15 (10 vs 7). Shard 2 was canceled.
[Failed shard on `fa30f0ed`](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48668662907/job/149588502392)

A follow-up to the merged #569, fixing the advisor's review of it (Part 4's review table below).

**What the owner sees.**

- **Deleting a sentence next to a heading, display or picture:** the text below moves up at once,
  by the lines removed. Before, a gap stayed until the build landed, then everything jumped up.
- **Typing a new line above a display:** the display and what is under it move down by that line.
  Before, the display was squeezed and lost its spacing or part of its height, and a row could be
  drawn over another.

**Cause** (#569 review findings 1 and 2, both upheld). It is in `rejoins`
(`packages/layout/src/settled.ts`, about lines 746-779 on 3843d27):

1. The close-up test runs only when text follows text (`known`). A heading or box next to the
   edited paragraph switches it off. The walk then rejoins the build's places through `between`,
   which leaves a hole the size of the deleted lines.
2. When the paragraph grows, the same path fits the waiting blocks into TeX's old room. `fit`
   lets the glue go, and up to a third of a display's height; `over` accepts rows drawn part of a
   row over the next.

**The fix.** The view hands `settled.ts` the build's line count for the paragraph being typed in:

- `Ctx.carried` in `view.ts` is filled from the pin before the first key, then handed on through
  `Typing.from` and `Block.built`. It is cleared on settle.
- With that count, `rejoins` moves the next proven block by the lines gained or lost, rounded to
  whole lines (`Snap`). It never fits rows into TeX's room (`between(..., give=false)`).

This overlaps flow-delta (Part 5). Merge it before flow-delta starts.

**Checked:**

- **Unit tests fail on `main`.** With `main`'s `settled.ts`, 9 failed when the describe block had
  9 tests. It has 12 now; the PR draft claims 11 of 12 fail on `main`, with no log yet.
- **The browser test fails on `main`.** `pages-settle.spec.ts:477`, "text deleted above a
  heading": the gap went from 78 to 132 px and nothing below moved.
- **Typecheck and lint pass**, just before bf1b8de.

**At the pause:**

1. **No feel run on the final head.** It was killed after 12 s by the pause.
2. **The last feel run on the branch failed** (19b2614, before the whole-line rule):
   - twocol: criterion 10 was 135 (baseline 3), 14 was 463 (419), 15 was 8 (7);
   - the kit: criterion 10 was 143 (86).

   efc9c11 (the whole-line rule) was written to fix 10. Nothing was measured after it.

3. **The whole-line assertion has never run.** bf1b8de added it to `pages-settle.spec.ts:477`.
   The run before it moved paragraphs by fractions of a line, so that code would fail it.
4. **`main` has #577 now.** Merging it conflicts in `view.ts` `typingOf`.
   - **Take #577's `was`:** from the old block that started where the caret's block starts, so a
     Backspace join keeps the first block's lines.
   - **Set this branch's `Typing.from` only when the old caret block starts where the new one does**
     (`$was.start() === $head.start()`). Then a split or a join never hands on a line count.
   - **Do not reuse #577's `from` variable as `Typing.from`.**
5. **Left open by design** (the draft says why): where the count is not known, #569's room test
   still decides. That covers:
   - Enter, Backspace join, co-author edits, pasting several paragraphs;
   - paragraphs TeX printed nothing for;
   - #569 review finding 3 (upheld as minor), and finding 4 (refuted).
6. **Risks.**
   - The `Snap` return does not call `feetAsBuilt()`, which `main` called before any rejoin. Check
     footnotes and floats, kit pages 4 and 7.
   - The whole-line rule uses `rules.leading` as the line height.
   - Undo, redo and IME input are untested with `Ctx.carried`.
   - `lines.test.ts:146` can time out under load. It passes alone, but no log of that run exists.

**Original verification plan for #581**

1. Prepare the candidate on current `main`. Use the runs below to investigate the criterion 14
   increase at edit 3, and resolve the required browser failures before publishing a new head.
2. Unit tests: `packages/layout` (57 plus #577's new one), then `apps/web/lib/pages`. Then lint
   and typecheck.
3. Show how many of the 12 new tests fail with `main`'s `settled.ts`.
4. Browser runs on slot C:
   - `pages-settle.spec.ts` (the whole-line assertion);
   - `pages-rest.spec.ts` with the kit;
   - the feel check with the kit, on `main` and on the merged head.
5. Compare criteria 1, 10, 14 and 15 per paper with `main`'s baseline (Part 3). While the
   line-fit follow-up is not on `main`, compare the kit's 1, 10 and 15 with the run on `main` from
   step 4 instead (Part 0, step 3), because #577 alone puts them at about 37, 93 and 46:
   - higher: find the edit and fix it in `rejoins`;
   - lower: write it into the baseline.
6. Record completed verification and owner-paper comparison in open PR #581.
7. Keep it the only open PR on `settled.ts` until it merges. If the line-fit follow-up needs
   `settled.ts` too, Part 6 says which goes first.

### inline-pitch (#582, merged as `52c6cf06`)

#582 keeps mixed inline text on the PDF's baselines. All eight required checks passed on the
merge commit. [Post-merge CI](https://github.com/pranav-ramanathan/PaperWeave/actions/runs/48678040909)

### printed-inline (`pages/printed-inline`, historical head 690ad77, slot A)

The test-only route repair from `pages/printed-landing` landed in #579. The printed-inline product work below remains separate.

**What the owner sees.** The pages no longer show LaTeX source.

- **The owner's case (sheet 3):** `\textsuperscript{*}` before "Equal contribution" is now a small
  raised star, as in the PDF. Its paragraph keeps TeX's 11 rows instead of wrapping to 12 and
  running over the block below.
- **Inline commands:**
  - `\url`, `\verb` and `\texttt` are drawn in the typewriter face at the PDF's width;
  - `\yrcite` is drawn as "(1959)";
  - logos and symbols are drawn as printed;
  - `\newpage`, `\appendix` and `\onecolumn` take no room.
- **Citations not built yet** show a neutral "…" in the text colour, instead of their key in grey.

**Cause** (main's code):

- **Commands.** A command the line map cannot prove is drawn as its LaTeX (`nodes/rawcmd.ts:47`),
  and the map can never prove a raised mark.
- **Citations.** A citation with no print where it stands is drawn as its muted key
  (`nodes/cite.ts:34`).
- **The result.** Either way the line is wider than TeX's. A pinned paragraph does not wrap
  (`.pg-set` nowrap), so at rest the line runs past its column. While typing, the page's own
  breaker gives the paragraph an extra row, which overlaps the next block.

**The fix:** `nodes/macro.ts` (much extended; it is on `main` already), plus `rawcmd.ts`, `citeform.ts`, `printed.ts`,
`printedfeed.ts`, `features/cites.ts`, `nodes/cite.ts` and `nodes/command.ts`. There is a new
fixture in our own words, `fixtures/pages-printed/`, and `tests/e2e/pages-printed.spec.ts`.

**Checked:**

- **The browser tests fail on `main` and pass on the branch:** all five `pages-printed` tests (the
  kit's sheet 3, the raised mark, `\url`, typing next to a citation).
- **The unit tests fail on `main`:** 15 of the new ones.
- **Just after the #576 merge:** lint, typecheck, 738 web and 552 latex unit tests pass, and
  `article`'s feel numbers equal the baseline.

**Open:**

1. **A co-author's click on a not-yet-built citation** (`pages-cite.spec.ts`, now about line
   372).
   - **What happened:** with the "…" placeholder as wide as its keys, a press on it landed in the
     row below ("Earlie|r"), so Enter split the paragraph instead of opening the citation.
   - **The change:** 90b5e11 drops the placeholder's room when there is no printed sample to
     measure it by. Since then the test passed once. Run it at least 3 times.
2. **twocol's feel numbers are unknown since 90b5e11.**
   - **Before it:** criterion 2 was 35 against 22, and 8 was 40 against 36.
   - **The likely cause:** `\citep{marlow2019}`, which TeX breaks over two lines, is drawn as a
     placeholder on a pinned line. A placeholder with room can still make a pinned line wider
     than TeX's.
3. **The owner's paper: criterion 14 is 644 against 614, and 10 is 110 against 109** (measured
   against `main` of the time).
   - **Where:** all in edit 2.
   - **Cause unknown.** The one other difference at the start is the row just above the edited
     block: `\verb` is now drawn narrower and 0.75 pt lower.
   - **Not supported by the data, so don't repeat them:** the agent's notes say these lines moved
     "on branch only", and that main's criterion 8 counts both lines of the citation. Re-measure.
   - The kit has not been run since 90b5e11.
4. **#574's left-over** (a citation hid a line on page 1 of `fixtures/pages-bib/far`) **does not
   reproduce** on `main` or the branch. The far test records this, and its expectation was fixed
   for plainnat's square brackets.
5. **#577's review hands this branch two jobs:** delete `LAST_SHRINK` and the `squeeze` parameter
   (`lines.ts`), and bring kit criterion 4 to 0. It is 28 now, from the two lines that hold
   `\textsuperscript` and `\url`. After merging `main` with the line-fit follow-up, check that
   page 5's citing paragraph is now judged and pinned on TeX's lines, so the follow-up's fallback
   no longer runs for it. When deleting `LAST_SHRINK` and `squeeze`, also remove any use of them
   the follow-up added.
6. **The PR draft has placeholders** in double braces (`{{TESTS}}`, `{{FEEL}}`, `{{BASELINE}}`,
   `{{SPECS}}`, `{{WEBUNIT}}`, `{{LATEXUNIT}}`, `{{FAR}}`, `{{NOTCHECKED}}`, `{{OPEN}}`,
   `{{HEAD}}`), and still says `main` is fa9984e.

**Next steps:**

1. Merge `main` (3843d27). No files overlap with #577, but the feel recorder and baseline change.
   Then lint, typecheck, and the `apps/web` and `packages/latex` unit tests.
2. Run `pages-cite.spec.ts` 3 times, with no retries.
3. Run the feel check, `FEEL_DEBUG=1`, on the merged head and on `main`, for twocol and the kit.
   - **twocol:** are criteria 2 and 8 back at the baseline?
   - **The kit:** compare 10 and 14 edit by edit. Fix each cause, or explain it with evidence.
4. Do item 5. Then run `pages-printed` (with the kit), `pages-macros`, `pages-cite-aux` and
   `pages-cite-forms`.
5. Open the PR from [`feel-round/pr-drafts/printed-inline.md`](feel-round/pr-drafts/printed-inline.md),
   filled in. Then auto-merge, the advisor's review, skeptics and fixes.

**Conflicts:**

- **`fixtures/digests.json`:** shared with feel-check-review; they merge cleanly.
- **`pages-feel.spec.ts`:** shared with feel-check-review; separate hunks.
- **`pages-cite-aux.spec.ts`:** shared with quiet-page; nearby hunks.

### The advisor's reviews of merged PRs, and where each finding went

Each review was read-only, and then a coder skeptic tried to refute each serious finding. The
review results are in the old session's workflow journals; they are reproduced here.

| PR   | Finding                                                                                      | Verdict                             | Where it is                                       |
| ---- | -------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------- |
| #569 | A deletion next to a heading or box leaves a hole until the build lands                      | upheld, should-fix                  | rest-in-step-review                               |
| #569 | A typed line is absorbed by squeezing a display or its gaps, and can overlap                 | upheld, should-fix                  | rest-in-step-review                               |
| #569 | Plan part (b) not done; a unit test pins places off the PDF (`settled.test.ts` heading test) | upheld, minor                       | open; explained in rest-in-step-review's PR draft |
| #569 | The real-kit rest test lets lines be far off and still pass (`pages-rest.spec.ts`)           | refuted                             | —                                                 |
| #573 | CI never runs the owner's kind of paper                                                      | upheld, should-fix                  | feel-check-review ("parts")                       |
| #573 | 4 and 5 miss letters drawn smaller                                                           | refuted (second round)              | done anyway in feel-check-review                  |
| #573 | Vanished lines, blank frames, rebreaks below the caret not counted                           | upheld, should-fix                  | feel-check-review                                 |
| #573 | 7 exempts the status bar, sticky things and galley marks                                     | upheld, should-fix                  | feel-check-review and quiet-page                  |
| #573 | 15 counts a far repeat as a jump; numbers fall when less is measured                         | minor                               | feel-check-review                                 |
| #574 | Name the kit's page-6 leftover lines                                                         | minor                               | done, #575                                        |
| #574 | Ctrl+End then Down onto the reference list does not scroll (11)                              | left over                           | caret-undo's item 6, its own PR                   |
| #574 | A citation in the text hid a line on the far fixture's page 1 (2)                            | left over                           | does not reproduce (printed-inline item 4)        |
| #576 | `LOOK_VERSION` 3, the cached-build guard, per-heading gaps                                   | fixed before merge                  | #576's "After review" section                     |
| #576 | Per-heading gaps depend on the body, but the look's key does not include them                | left open                           | the re-rank (Part 5)                              |
| #577 | Page-5 overlap on the owner's paper (1: 26 → 37)                                             | should-fix, not yet skeptic-checked | the line-fit follow-up, **first**                 |
| #577 | 4 is 28 on the owner's paper; `LAST_SHRINK` keeps the old squeeze                            | should-fix                          | printed-inline item 5                             |
| #577 | 10 on the owner's paper 86 → 93, cause unknown                                               | should-fix, not yet skeptic-checked | the line-fit follow-up                            |
| #577 | Backspace join in `typingOf` has no test                                                     | minor                               | the line-fit follow-up                            |
| #577 | Half a pixel of slack in `fits`                                                              | minor                               | when `between`/`fits` is next touched             |

## Part 5: what is left of the plan

The advisor's plan had 14 steps. These are done: feel-check (#573), rest-in-step (#569), paper-spacing
(#576), title-overlap (#567, #572), bib-fit (#574, #575) and line-fit (#577, with its follow-up
still to do). In flight: quiet-page, caret-undo and printed-inline (Part 4). Five are not started.
File references are from db2442c (`main` before #577) unless marked, and may have moved.

**First: a feel run on `main` with the kit, then the advisor re-ranks.** Do this once the line-fit
follow-up and the five paused branches are on `main` (Part 0, step 4). The advisor expected paper-spacing and rest-in-step to
remove most of the "more than 0.5 pt off" count and of the landing movement, so land-once and
breaker-params may turn out smaller than planned. Give the advisor these too, gathered during the round:

- `pages-columns.spec.ts:396`: the long "Approximate" status (`far.ts:156`; `view.ts:1744` on 3843d27, the
  `ctx.sizes++` that restarts the far pass on every rebreak).
- In-flight landing moves coming from paragraph glue, and `anchors.ts:135`.
- #574's review:
  - the recorder may miscount things drawn outside `[data-line]`;
  - any DOM measure inside a `content-visibility: auto` block reads 0 until it is drawn;
  - Ctrl+End then Down onto the reference list moved the caret with no scroll (criterion 11; caret-undo checks it);
  - a citation in the text hid a line on page 1 of the far fixture (criterion 2; printed-inline checks it).
- #576:
  - first-fit agreement on `article-long` went from 80% to 78% (explained in its PR);
  - left open: per-heading gaps depend on the body, but the look's key does not include them.
- #577's review: findings 2 and 5, and whatever the follow-up found for 3 (Part 4, line-fit).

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
     separate line-map fetches (`settle.ts:343`, `printedfeed.ts:157`, `hardfeed.ts:102`, on 3843d27).
   - **Change:** hold the pieces until all are in (a short timeout for crops only), then apply them
     at once, keeping the caret's line at the same height in the window.
   - **Test:** criterion 17 (twocol 9, kit 10).
   - **Starts after** line-fit and quiet-page; `printedfeed.ts` is also printed-inline's.

**Risks the advisor named that are still open:**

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

That is the preferred order. The hard rules:

- the line-fit follow-up first, or at least before the re-rank;
- feel-check-review before quiet-page and caret-undo, or else those two resolve the baseline by
  re-running, never by hand;
- one open PR at a time on `packages/layout/src/settled.ts`. That is rest-in-step-review, unless
  the line-fit follow-up's fix for criterion 10 or 15 needs the file too. Then whichever opens
  second waits for the first to merge, and merges `main` before it opens. rest-in-step-review
  merges before flow-delta.

Otherwise merge whatever is green first. After each merge, the next branch merges `main` in and
measures again. #577 is already on `main`, so every paused branch first merges 3843d27.

**Files several branches change** ("main" means #577's change is already there):

| File                                  | Branches                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `tests/e2e/pages-feel.baseline.json`  | main (#577), quiet-page, caret-undo, and feel-check-review once it adds its row  |
| `scripts/pages/feel/record.ts`        | main (#577), quiet-page, feel-check-review (both carry the same recorder change) |
| `docs/pages-feel.md`                  | caret-undo, quiet-page, feel-check-review                                        |
| `tests/e2e/pages-feel.spec.ts`        | printed-inline, feel-check-review                                                |
| `fixtures/digests.json`               | printed-inline, feel-check-review                                                |
| `packages/layout/src/settled.ts`      | main (#577), rest-in-step-review, and flow-delta next                            |
| `packages/layout/src/settled.test.ts` | main (#577), rest-in-step-review (merges cleanly; run it after)                  |
| `apps/web/lib/pages/view.ts`          | main (#577), rest-in-step-review (conflict in `typingOf`)                        |
| `pages-columns`, `pages-sizes` specs  | main (#577), quiet-page (conflict at `pages-columns.spec.ts:405`)                |
| `pages-settle.spec.ts`                | quiet-page, rest-in-step-review                                                  |
| `pages-cite-aux.spec.ts`              | printed-inline, quiet-page                                                       |

**On a conflict in the baseline JSON**, resolve the text by taking the lower number, then run the
feel check with the kit on the merged head. Write in a number only where the run is lower than
`main`'s. A higher number is a regression to fix, never a baseline to raise; the one exception is
feel-check-review's rises, each shown by replay (Part 4).

**After a merge, check the PR's fixture changes.** A new fixture needs its line in
`fixtures/digests.json` (`node fixtures/digest.mjs`). If it has front matter, the count in
`packages/latex/src/parse.test.ts` changes too: `{ read: 33, raw: 3 }` on `main`, one more for
feel-check-review's `parts` paper. CI's `check` job fails otherwise.

## Part 7: how the work was run

### Who does what

- **The advisor (frontier reasoning class).** It wrote the round's plan, reviews every PR against
  it, and re-ranks the next steps from a feel run on `main`. Its reviews are read-only.
- **The strong coder class writes all the code**: the builders, the skeptics that check each
  review finding, and the fixers. The fast class writes none, by the owner's choice (5–6 Dec).
- **The coordinator** briefs the agents, reads every PR's diff and every changed test line, checks
  auto-merge is on, fixes CI failures at their cause, and keeps the owner told.

### One step's pipeline

Each step ran as a workflow (the Workflow tool, "ultracode"):

1. **Build** (coder, in the step's worktree and test slot): cause first, a test that fails on
   `main` for that cause, the fix, then lint, typecheck, unit tests, the specs it touches, and the
   feel check with the kit. It opens the PR (gh api REST) and turns on auto-merge.
2. **Review** (the advisor, read-only): does it do the plan's step, is the cause the real one, does each
   new test fail on `main`, any regression on papers it does not target, any feel number raised?
3. **Verify** (coder skeptic, one per blocker or should-fix): tries to refute the finding. If unsure,
   it counts as refuted.
4. **Fix** (coder): every upheld finding, and the small minors, each with a failing test first;
   pushed to the PR, or as a follow-up PR named "Pages <STEP>, after review: …" if it has merged.
   It adds an "After review" section to the PR body.

The scripts are in [`feel-round/workflows/`](feel-round/workflows/) (see its README). They hold
the full builder brief (the `RULES` text), so start from them. Their paths point at the old
session's scratch folder and to files that are gone; the README there lists what to change before
reusing one. Two things to know:

- Workflow agents run at most two at a time per workflow, and SendMessage cannot reach them. To
  run four builders at once, run two or more workflows.
- Resuming a workflow (`resumeFromRunId`) reuses finished agent calls only up to the first call
  whose prompt changed. After a container restart, it is usually better to write a continuation
  script: the same pipeline, with a "RESUMING" note and a "WHERE YOU ARE" paragraph per step
  (the branch head, what is uncommitted, the last logs, the steps left).

### The rules every builder follows

Put these in every brief. The scripts' `RULES` predate the four exceptions below and the
`PAGES=1` rule; [`feel-round/README.md`](feel-round/README.md) says where to add them. [`../AGENT-RULES.md`](../AGENT-RULES.md) is the base, and the owner
decisions in Part 1 override it. **Where AGENT-RULES does not apply in this round:**

- Skip its Setup reading list; read this file's Part 4 section for your branch instead.
- Before opening or updating a PR, run lint, typecheck, the touched packages' unit tests, the specs
  named in your branch's next steps, and the feel check with the kit. CI's `pages` job runs the
  full set. `pages.perf` and `docs/pages-fidelity.md` are recorded, never a gate.
- The coder class writes every fix, root causes included.
- Up to seven PRs may be open at once (the follow-up, five branches, the bib/far scroll).

**Where [`NEXT-COORDINATOR.md`](NEXT-COORDINATOR.md) Part 2 differs, this file wins:** slot A's
database is `paperweave` (as in the README); the builder turns on auto-merge when it opens its PR;
the TeX image is the tag you build (Part 7, "The machine"). Part 1's standing approval for CI
scheduling and setup supersedes the older workflow approval guidance. Continue to watch each PR
(`subscribe_pr_activity`), keep one hourly check-in that re-reads this file, and read a
`pages-part` shard that stops at its first failure as "interrupted", not failed.

- **Test first.** Each fix has a test that fails on `main` for the cause, and passes after.
  Deterministic, with no sleeps. Never loosen, skip, quarantine or retry a test.
- **Feel numbers only go down.** Measure the feel check on the head you open the PR with, and
  again after every merge of `main`. A number above `main`'s baseline is a regression to fix,
  never a baseline to raise. `pages-feel.baseline.json` is changed by many PRs, so re-measure
  after each merge of `main`.
- **No "icml" in product code.** The ICML kit is never committed, because it carries no licence to
  redistribute it. Real-kit runs read `FEEL_ICML_KIT` or `ACCEPT_ICML_KIT` and are skipped when
  they are unset.
- **Fixtures.** A new fixture needs `node fixtures/digest.mjs`. If it has front matter, also
  update the count in `packages/latex/src/parse.test.ts` (it is `{ read: 33, raw: 3 }` after
  #574). Otherwise the CI `check` job fails, as it did on #574.
- **Prelude and look.** These guards came in with #576:
  - `packages/latex/src/look.fixtures/*.json.gz` keep the build's `PWLOOK1` prelude line. A change
    to `prelude.ts` must rewrite them, then show that only the prelude changed:
    `LOOK_FIXTURES=write SANDBOX=1 PAPERWEAVE_TEX_IMAGE=<tex image> pnpm exec vitest run apps/workers/src/pagesjobs.sandbox.test.ts -t 'look fixture'`.
  - `look.test.ts` pins a digest of what `learnLook` makes for each `LOOK_VERSION` (now 3). A
    change to what `learnLook` makes adds a digest under version 4 and bumps `LOOK_VERSION`, as
    the test's comment says.
- **Pages specs skip themselves without `PAGES=1`**, as every other Pages spec does. The browser
  shards run without it, and a Pages spec that doesn't skip times out there (it happened on
  #576's `pages-spacing.spec.ts`).
- **Git.** Never use a bare `git stash`. Never rebase, amend or force-push once pushed: merge
  `main` in. Push work in progress every 20–30 minutes.
- **Commits.** Messages start "Pages <STEP>: " in plain words and end with the trailer lines
  exactly as the session's instructions give them. No model names anywhere else: commit
  subjects and bodies, code, docs, PR titles and bodies. On `main`, squash commits carry
  `Co-authored-by: Claude <noreply@anthropic.com>`.

### Merging

- **Required checks:** `check`, `sandbox`, `sandbox-and-browser`, `browser (1)`–`(3)`,
  `browser-dark`, `pages`.
- **Not required, and not looked at for now** (owner, 10 Dec 01:15–01:20): `pages-perf`,
  `timing`, `repeat`, `slow`. "I just want a working product, and then we can look at improving
  efficiency." Glance
  at a red `repeat` for a real bug, but never hold a PR for it.
- **Every PR gets squash auto-merge as soon as it opens** (owner, 9 Dec 16:19). The builder turns
  it on when it opens the PR:
  `gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/<n>/ccr/auto_merge -f merge_method=squash`.
- **The coordinator reads the diff and every changed test line before CI finishes** (about 25
  minutes). If something is wrong (a loosened test, a raised number), it turns auto-merge off and
  sends the PR back:
  `gh api -X DELETE repos/pranav-ramanathan/PaperWeave/pulls/<n>/ccr/auto_merge`.
- **If GitHub refuses auto-merge as "unstable"**, merge on the exact head once every required check
  is green there:
  `gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/<n>/merge -f merge_method=squash -f sha=<head>`.
- **A superseded run is not a failure.** A push that replaces a running CI run cancels its
  `pages-part` and `browser-part` shards, which turns `pages`, `browser (n)` and
  `sandbox-and-browser` red. Check the run's job list for "cancelled" before chasing it.
- **GitHub access is `gh api` REST only.** `gh pr`, `gh issue` and GraphQL are refused here.
  Auto-merge and review threads are under `repos/{o}/{r}/pulls/{n}/ccr/`.

### Test slots

Each builder has its own ports and database (the README's collapsed "Test slots" block under
"Testing" lists A to F; G and H are only here). It resets its database before each browser run:

```
docker exec infra-postgres-1 dropdb --if-exists -U paperweave <db> && docker exec infra-postgres-1 createdb -U paperweave <db>
```

| Slot | Web  | Sync | Database       | Last used by                |
| ---- | ---- | ---- | -------------- | --------------------------- |
| A    | 3100 | 4100 | `paperweave`   | printed-inline              |
| B    | 3200 | 4200 | `paperweave_b` | line-fit                    |
| C    | 3300 | 4300 | `paperweave_c` | rest-in-step-review         |
| D    | 3400 | 4400 | `paperweave_d` | quiet-page, next            |
| E    | 3500 | 4500 | `paperweave_e` | feel-check-review           |
| F    | 3600 | 4600 | `paperweave_f` | caret-undo, next            |
| G    | 3700 | 4700 | `paperweave_g` | quiet-page, until the pause |
| H    | 3800 | 4800 | `paperweave_h` | caret-undo, until the pause |

quiet-page and caret-undo move to D and F, so slots A to F cover all six builders and G, H and the
S3 override below are not needed. A browser run looks like this:

```
CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=<tex image> E2E_WEB_PORT=3500 E2E_SYNC_PORT=4500 \
  DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/paperweave_e \
  pnpm exec playwright test tests/e2e/pages-feel.spec.ts --project=e2e --retries=0 --trace off
```

Add `FEEL_ICML_KIT=<folder holding example_paper.tex>` for the kit's row, and `FEEL_DEBUG=1` for
every recorded frame. The details go to `test-results/feel/<paper>.json`. A feel run with the kit
takes about 14 minutes.

### Worktrees

To continue a paused branch in a new container:

```
git fetch origin && git worktree prune
git worktree add .claude/worktrees/<step> pages/<step>
cd .claude/worktrees/<step> && pnpm install --frozen-lockfile --prefer-offline
```

`git worktree add` with an existing remote branch name makes a local branch that tracks
`origin/pages/<step>`; do not use `-b`, which would start a new branch. `git worktree prune` drops
the worktrees registered under the old scratch folder.

**The machine has 4 cores.** Keep it to about 3 browser runs at once. The builders shared a gate
script that holds a run until a slot is free and the 1-minute load is under 8. Its last form let
two runs through at a time, with the one priority builder running outside the gate:

```bash
#!/usr/bin/env bash
# browser-turn.sh <command...>: at most two gated browser runs at once, and only under load 8.
G=<scratch dir>
while true; do
  for i in 1 2; do
    exec 9>"$G/browser-gate-$i.lock"
    if flock -n 9; then
      while [ "$(cut -d. -f1 /proc/loadavg)" -ge 8 ]; do sleep 15; done
      exec "$@"
    fi
  done
  exec 9>&-
  sleep 10
done
```

### The machine

**The TeX image.** The local runs used `pw-probe165-tex`, built from `infra/tex`, and the workflow
briefs still name it. To build it again:

```
docker build -t paperweave-tex infra/tex
```

Then `export PAPERWEAVE_TEX_IMAGE=paperweave-tex`, and use that tag in every brief.

**Docker after a container restart.** Docker does not come back by itself. The containerd path below has worked ten times; the new-machine branch is untested:

```
L=<scratch dir>
rm -f /var/run/docker/containerd/containerd.pid
if [ -f /var/run/docker/containerd/containerd.toml ]; then
  containerd --config /var/run/docker/containerd/containerd.toml >"$L/containerd.log" 2>&1 &
  # the socket may be stale until containerd says it booted
  for i in $(seq 60); do grep -q 'containerd successfully booted' "$L/containerd.log" && break; sleep 1; done
  grep -q 'containerd successfully booted' "$L/containerd.log" || tail -20 "$L/containerd.log"
  dockerd --containerd=/var/run/docker/containerd/containerd.sock >"$L/dockerd.log" 2>&1 &
else
  # a new machine: dockerd starts its own containerd and writes that file
  dockerd >"$L/dockerd.log" 2>&1 &
fi
for i in $(seq 120); do docker info >/dev/null 2>&1 && break; sleep 1; done
docker info >/dev/null 2>&1 || tail -20 "$L/dockerd.log"
docker compose -f infra/compose.yaml up -d --wait
```

**The S3 origins.** Only needed if you use slots G or H (ports 3700 and 3800): they upload from
the browser, which needs the store to allow their origins. That is a local override, not
committed. Save it as, for example, `<scratch dir>/s3-origins.override.yaml`:

```yaml
services:
  s3:
    command: server -s3 -s3.allowedOrigins=http://localhost:3000,http://localhost:3100,http://localhost:3200,http://localhost:3300,http://localhost:3400,http://localhost:3500,http://localhost:3600,http://localhost:3700,http://localhost:3800 -master.volumeSizeLimitMB=1024 -volume.max=100 -dir=/data
```

```
docker compose -f infra/compose.yaml -f <scratch dir>/s3-origins.override.yaml up -d --no-deps --wait s3
```

Any later plain `docker compose -f infra/compose.yaml up` recreates `s3` without the override, so
run this line again after it.

**Disk.** The S3 store had filled with test uploads. It was pruned on 9 Dec (90,325 objects
deleted), leaving about 9–11 GB free. Each feel run with `FEEL_DEBUG=1` writes a lot, so delete
old `test-results/` and scratch run folders.

### Where the evidence was

All of this was in the old session's scratch folder
(`/tmp/claude-0/-home-user/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/`). A new container
will not have it. What the next steps need from it is committed: each branch's own commits, the PR
drafts in [`feel-round/pr-drafts/`](feel-round/pr-drafts/), the probe and replay scripts in
[`feel-round/probes.md`](feel-round/probes.md), and this file. The kit is the one exception: ask
the owner for it (Part 0).

| Folder                                                          | What                                                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `icml2027-upload/x/`                                            | The owner's ICML 2027 kit, unzipped (`FEEL_ICML_KIT`). Never commit it; re-upload it (Part 0).    |
| `line-fit/`, `qp/`, `caret-undo/`, `pi/`, `ris-review/`, `fcr/` | Each builder's logs (`feel-*.log`, batches), probes and PR body drafts.                           |
| `feel/` (the plan JSON)                                         | The advisor's plan. Not committed: it quotes the kit. Part 5 is its remaining steps in our words. |
| `followups-8dec.md`                                             | The coordinator's running log of the round.                                                       |
| `browser-turn.sh`, `s3-origins.override.yaml`                   | The gate script and the S3 override (both reproduced above).                                      |

## Part 8: a prompt to paste into a new session

Paste this into a new Claude Code session on this repository. Before pasting, replace
`<ADVISOR_MODEL>` and `<CODER_MODEL>` with the two models the owner chose (committed text names no
models). Use `<CODER_MODEL>` as the coordinator. Turn ultracode on in the new session first ("Words used here"); the prompt also tells the
coordinator to run each step as a Workflow.

```text
You are taking over as coordinator of the Pages "feels like editing the PDF" round in
the GitHub repository pranav-ramanathan/PaperWeave. The previous coordinator paused at 05:42 UTC
on 10 Dec 2026, at the owner's request. Everything is committed and pushed; nothing is running.

SCOPE OF THE REPO
- Pages is the writing view that draws a LaTeX paper as its PDF's pages and lets you edit in
  place. Its code: apps/web/lib/pages/ (view.ts, lines.ts, settle.ts, PagesView.ts, nodes/,
  features/), packages/layout/src/ (settled.ts, paginate.ts, breaker.ts), packages/latex/src/
  (look.ts, prelude.ts, the build's line map), apps/workers/ (the build worker, TeX in Docker).
- The scorecard: tests/e2e/pages-feel.spec.ts, scripts/pages/feel/*.ts,
  tests/e2e/pages-feel.baseline.json, docs/pages-feel.md.
- The rest of PaperWeave (dashboard, review, assistant, submit) is out of scope.

READ FIRST, IN THIS ORDER
1. docs/pages/handoff/FEEL-ROUND.md (on main via PR #578, which has squash auto-merge; if it has not merged, read it on
   branch pages/feel-round-handoff, check its CI, and start the docs PRs that keep Part 0 and
   Part 4 current only once it is on main). It is your brief: the state, the owner's decisions, each
   paused branch's next steps, the plan, merge order, and how the work was run. Its "Words used
   here" defines the terms.
2. docs/pages/AGENT-RULES.md. FEEL-ROUND.md Part 1 and Part 7 override it where they differ.
3. docs/pages/handoff/NEXT-COORDINATOR.md Part 2 only. FEEL-ROUND.md Part 7 wins where it differs.
4. docs/pages-feel.md: what the 17 feel numbers count.
5. README.md: the "Pages" section and the collapsed "Test slots" block under "Testing".

THE GOAL (the owner's words, 9 Dec): "I just want the editing of the pdf to feel like I am
editing the actual pdf ... we can fix the performance later". The owner, 10 Dec: "I just want a
working product, and then we can look at improving efficiency." The owner does not want to
babysit merges. Do not re-ask anything FEEL-ROUND.md Part 1 settles.

HOW TO WORK
- The advisor is <ADVISOR_MODEL>: it plans, reviews every PR read-only, and re-ranks the next
  steps from feel runs. <CODER_MODEL> writes all code: builders, skeptics, fixers.
- Run each step as a Workflow: build, then the advisor's review, then a skeptic per blocker or
  should-fix (a finding counts as refuted when unsure), then a fix. Reuse the scripts in
  docs/pages/handoff/feel-round/workflows/ after the changes their README lists. Run them with
  args {advisorModel: '<ADVISOR_MODEL>', coderModel: '<CODER_MODEL>', trailers: <your session's
  commit trailer lines>}. Each builder gets its own worktree under .claude/worktrees/<step>
  (FEEL-ROUND.md Part 7, "Worktrees") and its own test slot.
- Cause first: every fix has a test that fails on main for that cause and passes after. Never
  loosen, skip, quarantine or retry a test.
- Feel numbers only go down. Measure them, with the owner's paper, on the head you open the PR
  with and after every merge of main. CI cannot run the owner's paper, so every Pages PR shows
  that paper's row before and after.
- Every PR: the builder turns on squash auto-merge as it opens it
  (gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/<n>/ccr/auto_merge -f merge_method=squash).
  You read the diff and every changed test line before CI finishes, and turn auto-merge off
  (-X DELETE on the same path) if something is wrong. Required checks: check, sandbox,
  sandbox-and-browser, browser (1)-(3), browser-dark, pages. pages-perf, timing, repeat and slow
  never hold a PR. Watch each PR with subscribe_pr_activity, and keep one hourly check-in that
  re-reads FEEL-ROUND.md.
- The owner has given standing approval for CI scheduling and setup changes for the speed work.
- Never:
  - change which checks are required;
  - write "icml" in product code;
  - commit the ICML kit or long passages from it;
  - rewrite pushed history (merge main in; no rebase, amend or force-push);
  - use a bare git stash;
  - use gh pr or GraphQL (gh api REST only).
- Commits start "Pages <STEP>: " in plain words and end with your session's trailer lines as
  given. No model names anywhere else: commit text, code, docs, PR titles and bodies.
- The machine has 4 cores: at most about 3 browser runs at once (the gate script in Part 7).

DO THIS, IN ORDER
0. Check main's CI (3843d27, #577, merged at 05:54 UTC after the pause and went green on every
   check at 06:17 UTC; if a later commit on main is red, that comes first). Bring the machine back (FEEL-ROUND.md Part 7):
   - Docker by the recipe, then `docker compose -f infra/compose.yaml up -d --wait`;
   - the TeX image: `docker build -t paperweave-tex infra/tex`, then
     `export PAPERWEAVE_TEX_IMAGE=paperweave-tex`;
   - `pnpm install`.

   Ask the owner to upload their icml2027.zip (228,248 bytes, sha256 52384a2a…801e; the full hash
   is in Part 0). Unzip it outside the repo and set FEEL_ICML_KIT to the folder with
   example_paper.tex. Then run the feel check on main with the kit once, on slot B, and compare
   it with Part 3: only kit criteria 1, 10 and 15 should be above the baseline.
1. PR #577 (line-fit) merged at 05:54 UTC on 10 Dec (3843d27) with rises on the owner's paper:
   criterion 1 26 -> 37 (a paragraph drawn over the next on page 5), 10 86 -> 93, 15 45 -> 46.
   Open a follow-up PR from main on slot B (FEEL-ROUND.md Part 4, line-fit, "Next steps"). Done
   when the kit run on its head has 1 <= 26, 10 <= 86, 15 <= 45 and nothing else above the
   baseline.
2. At the same time, finish the five paused branches, each from its "Next steps" in Part 4:
   feel-check-review, quiet-page, caret-undo, rest-in-step-review, printed-inline.
   - Each merges main first (it has #577 now) and measures again. Until step 1 is on main,
     compare kit criteria 1, 10 and 15 with a run on main under the same feel check (step 0's
     run; after feel-check-review merges, a new kit run on main), and say so in the PR.
   - Each opens its PR from the draft in docs/pages/handoff/feel-round/pr-drafts/, refreshed with
     the new numbers. quiet-page's PR cites the owner's yes at 23:44 UTC on 9 Dec, which replaces
     DESIGN.md D7.
   - Each gets an advisor review, skeptics and fixes.
   - Merge by Part 6's hard rules, measuring again after each merge.
3. When the overlap fix is on main, send the owner one push notification: what has landed and
   how to try it (Part 2). Ask for one screenshot from their Mac of a paragraph just after its
   build lands.
4. When step 1 and the five branches are on main: run the feel check on main with the kit, give
   the advisor the numbers and Part 5's re-rank inputs, and have it re-rank. Then build
   flow-delta, list-x, printed-furniture, breaker-params and land-once in its order. Only one
   open PR may touch packages/layout/src/settled.ts at a time.

REPORT to the owner in short, plain words when something lands or needs them, with PR links.
Keep FEEL-ROUND.md Part 0 and Part 4 current as branches merge, in small docs PRs.
```
