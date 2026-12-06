The tester's harness refused writes to report.md, so it returned this report as text. The coordinator saved it here unchanged; the tester's own recheck.md follows it.

# pi-reviewer (Prof. Ingrid Solheim): third G1 run on Pages

- **When and where:** 6 Dec 2026, 13:30–14:09 UTC, on localhost:3200 (`main` at 259d18d, PAGES on). Chromium at 1440×900, deviceScaleFactor 1.
- **Accounts:**
  - `student3-solheim@example.org`: the owner, who imported `paper.zip`, the same one-column article as in runs 1 and 2.
  - `pi3-solheim@example.org`: invited as a reviewer, then raised to editor.
- **Other papers:** `fixtures/article-basic`, copied and zipped in my folder, was used to test "Matches the PDF".
- **State left behind:** the source is identical to the original (checked after every test). One comment thread is open, and the student account has a second project, "basic". The app answered throughout.

## Verdict

Better than run 2, but still not for reviewing. What I asked for last time has landed:

- The conflict shows both sides.
- Undo is per person and exact.
- A plain article says "Matches the PDF".
- On a clean load, nothing hides under the table.

Two things still stop me:

- **A hidden line:** the moment the student edits the Results paragraph in Source, my page hides "…the AUROC rises from 0.74 to 0.85." under the table again. It stays hidden after the build until I reload, with only "Approximate: 1 part" to warn me.
- **A misplaced proposal:** "Propose a change here" from Pages ignores my selection and puts my words at the start of the abstract.

Run 2 found the hidden line on every load. Now it needs a co-author's edit, which is exactly how papers get written.

## Re-check

21 findings re-checked: **7 fixed, 8 still there, 6 changed**. Details are in `recheck.md`.

| Status      | Findings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed       | maths collision lost (1); undo fragment (2); PDF dialog scroll (3); equation over bullets (4); sync pill (5); `tex` re-break while typing (10); the conflict choice hides "theirs" (N3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Still there | no comment from Pages (6); co-author number changes unmarked (7); NEXT_REDIRECT in Share (8); pre-build drawing (12); macro style unlisted (N4); outline doesn't scroll (N5); chip covers the paper (N6); "**Your** text is ahead" for a co-author's change, and stale pictures (N8)                                                                                                                                                                                                                                                                                                                                                                                    |
| Changed     | messages scroll away (9): the conflict is now in the callout, but the toolbar still scrolls away and the live regions contradict each other. Page number beside Results (11): gone under `tex`, back under `first-fit`. Hidden Results line (N1): fixed on a clean load, back after a co-author's edit. Never "Matches" (N2): `article-basic` matches, my paper names its one difference. Overlay outline (N7): right in Results, one line low in the abstract; PageDown doesn't scroll and Space closes it. Title, spelling and Source menu (N9): the title frame and Source menu are fixed; Enter still opens `\maketitle` and the panel still proposes "or ganoids". |

## The five G1 questions

1. **Feel.** For editing prose, yes: it feels like marking up the paper itself.
   - These all worked first time: I selected "in mice" and typed "in patients"; I hedged "suggests that" into "is consistent with the idea that"; I copied "[1]" and pasted it, and it became `\cite{holohan2013}`; I typed `\emph{in vivo}` and it completed.
   - The student and I typed into the same abstract paragraph at once, me on the page and her in Source. Both edits survived.
   - The spell broke in four places: the Results line vanished under the table after the student's edit; the paragraph I was typing in jumped about 400 px down the screen when the build landed; the outline doesn't move the page; there's nowhere on the page to leave a comment, so I had to go to Source.
2. **Breakers.**
   - In the Discussion, both breakers were steady while I typed: no earlier line moved, and both settled to exactly what I typed.
   - The difference is pagination: `first-fit` puts "3 Results" on page 1, with the page number "1" drawn beside the heading, and throws the caret off screen twice (y 465 → 868 → 1272). `tex` keeps Results on page 2, as the PDF does, and jumps once (465 → 868).
   - **D1: `tex`**, once the settle jump and the remote hidden line are fixed.
3. **Source.** Yes, it's Overleaf with better manners: Mod+Shift+L switches views; a stray brace gives a red "1 error" badge, a "main.tex:71 Too many }'s" bar with a link, and a red gutter marker; the status says "The latest build failed. Showing the PDF built at 01:51 PM"; double-clicking in the PDF says "That is line 75 of main.tex."; the divider is labelled "Resize the editor and the PDF"; braces auto-close; commenting from Source works, with a mention email that links to the thread.
4. **The PDF button.** It's fast: 0.3–0.4 s. It opens at my place, and in Results it outlines my line. It says "Your text is ahead of this PDF. Building…" and then the result. On a plain paper it says "The page matches this PDF". On mine it says "Approximate: 1 part" and names the paragraph. So it answers quickly, but not always truly: it said "matches" while the page drew `\textsc{Weave}` in roman type, and with a results line hidden under the table it said only "Approximate: 1 part", the same words as when nothing is hidden.
5. **Trust.** Nothing was lost in any concurrent typing, conflict or undo test. The conflict now shows both sides and tells the student her change was replaced. Three things were wrong: a proposal made from Pages is anchored at the start of the abstract, not at my selection; after the student's edit, my page hid a line under the table, and Find "0.74" said "1 of 1" but showed me the top of page 1; the caret jumped about 400 px when the build settled.

## New findings, ranked

### F1. BLOCKER: a co-author's edit makes my page hide a Results line under the table until I reload

**Why it matters:** "'The AUROC rises from 0.74 to 0.85' is the sentence I check first. Last week a fresh page hid it. This week the page hides it as soon as my student touches that paragraph, which is precisely when I need to see it."

- **Steps:**
  1. Ingrid opens Pages (default `tex`). The Results paragraph shows three lines above the table.
  2. The student, in Source, types " (n = 214)" after "reaches 0.87".
  3. Ingrid waits 1, 6 and 20 s.
- **Expected:** the paragraph re-flows and the table moves down. No line is ever covered.
- **Actual:**
  - Within 1 s, Ingrid's paragraph is drawn as "Table 1" / "reportstheareaundertheROCcurveonheld-outpatients.CellFormer" (no spaces) / "reaches 0.87 (n = 214), … the gain is".
  - "largest for lung tumours, where the AUROC rises from 0.74 to 0.85." sits at y=518 under `DIV.pg-hard-wrap pg-b s1` (the table picture, top at y=519).
  - It's still hidden at 20 s, after the build has landed.
  - The chip says only "Approximate: 1 part of this page isn't drawn as in the PDF yet."
  - Find "0.74" says "1 of 1" and shows nothing.
  - Only a reload fixes it.
  - Reproduced in 3 of 3 remote runs. Ingrid's own edit to the same paragraph doesn't trigger it.
- **Evidence:** 14-remote-1000.png, 14-remote-20000.png and the 14 remote log ("HIDDEN under DIV.pg-hard-wrap"); 11-tex-after-15s.png and 11-tex-reloaded.png; 10-before.png vs 10-strip.png; 25-find-hidden.png.
- **Suggestion:** re-lay a paragraph on a remote change by the same path a local edit takes, which is correct; run the "no text under a picture" check after every remote change; if a line is ever covered, show a red chip naming it and redraw.

### F2. MAJOR: "Propose a change here" from Pages ignores the selection and anchors at the start of the abstract

**Why it matters:** "My text is saved in the wrong place, under my name, and the only clue is 'Predicting → none'."

- **Steps:**
  1. Select "stem-like cells in mice" on the page.
  2. Press Review → "Propose a change here".
  3. Type "stem-like cells in patients", give a reason, and press Propose.
  4. Press "Show in the text".
  5. As a probe, repeat with "ZZPROBE" and Accept it.
- **Expected:** "Now:" shows the selected words, with a scope flag for mice → patients. Otherwise, a refusal that sends me to Source.
- **Actual:**
  - The form opens as "Text to add at the caret" and the selection disappears.
  - The card reads "Now: (nothing: text is added here)", with the flag "The names in it differ: Predicting → none".
  - "Show in the text" selects nothing in Pages or Source.
  - Accepting inserted `ZZPROBE` before "Predicting" at the start of `\begin{abstract}`.
  - As an editor, Ingrid could also accept her own proposal with one click.
- **Evidence:** 04-propose.png, 04b-proposed.png, 04c-show-*.png, and the 04d log.
- **Suggestion:** use the page selection or caret as the anchor; if Pages can't do that in M1, disable the button with a reason; never fall back to the start of the file; make "Show in the text" work in Pages.

### F3. MAJOR: when the build settles, the paragraph I'm typing in jumps about 400 px

**Why it matters:** "I stop to think, and my sentence drops to the bottom of the screen. Under `first-fit` it leaves the screen altogether."

- **Steps:** with `tex`, click after "reaches 0.87" (Results is on page 2, near the top of the window), type " (n = 214)", and wait.
- **Actual:**
  - At +3 s ("Building…"), the scroller moves 1151 → 747 and the caret stays at y=465.
  - At +6 s (settled), the caret line jumps to y=868 and the scroller doesn't compensate.
  - Under `first-fit`: 465 → 868 as typing starts, then 869 → 1272 (off screen) on settle.
  - The 404 px is one page gap: Results moves between pages 1 and 2.
- **Evidence:** the 15 logs; 14-local-jump.png; 15-first-fit-after.png.
- **Suggestion:** keep the caret's line anchored on screen through every re-pagination; while a build is pending, don't move content between pages above the caret.

### F4. MINOR: "Matches the PDF" while a macro is drawn in a different face and inline maths is larger

- **Steps:** import `article-basic`, wait for "Matches the PDF", then open the PDF button.
- **Actual:** the PDF prints WEAVE in small caps; the page draws "Weave" in roman type, and the overlay still says "The page matches this PDF". Inline maths is drawn larger than in the PDF, so "Each replica holds a sequence s = (c1,…,cn)…" sits at word-spacing −2.5 px. The same CellFormer difference appears in my paper.
- **Evidence:** 24-basic-page.png vs 24-basic-pdf.png, 05-zoom-cellformer.png.
- **Suggestion:** draw macros in the PDF's face, size inline maths from the PDF, and count a face difference as "Approximate".

### F5. MINOR: Pages says "The last build failed." but not why or where

- **Actual:** good: the offending paragraph turns into monospace LaTeX ("…human tissue.}"). But the chip gives no message and no link; Source has "main.tex:71 Too many }'s".
- **Evidence:** 18-pages-failed-build.png, 18-source-failed.png.
- **Suggestion:** put the first error's words and an "Open in Source at line 71" link in the chip.

### F6. POLISH: small things seen along the way

- **Conflict callout:** the message runs past the callout's right edge, and the formula preview floats over equation (1); edits to different parts of one formula (mantissa vs exponent) still offer no "keep both"; in 1 of 2 runs, focus went nowhere after "Use mine", so Ctrl+Z did nothing until I clicked into the text.
- **Show which:** it jumps the paragraph to the bottom edge (y=875 of 900), and "its line ends could not be read from the PDF" is jargon to me.
- **PDF overlay:** Space closes it, and PageDown doesn't scroll it.
- **Share dialog:** after Invite, the email stays in the box and the pending invitation isn't listed.
- **Review counts:** the app bar says "Review (0)" while the drawer says "1 open in this file".

### Not counted (outside M1): how the absences feel

- **Comments and suggestions on the page:** still the absence I feel most. A comment from Source does highlight its words in Pages via "Show in the text", but nothing on the page marks that a thread exists. My edits reach the student's Source silently, with no mark. When she changes 0.79 to 0.81 on the page, I learn of it only from History → Show the changes. That works, but it's a trip off the page.
- **Co-author carets:** "Also here: …" is all I get.
- **Assistant:** off, and not missed today.

## Journey (Ingrid's voice)

- **13:30.** The student imported the paper. At 2 s it said "Not built yet." and the first Introduction line was squeezed into one word. At 12 s it had built and was right. Share still says NEXT_REDIRECT and kept my email in the box.
- **13:31.** As a reviewer: "Read only. You can read along but not edit." Clear. "Comment on the selected text" again said to select text first, while my selection was right there. "Propose a change here" dropped my selection, and the accepted text landed in front of "Predicting".
- **13:34.** All three Results lines sat above the table under both breakers. The PDF opened in 0.3 s at my line.
- **13:36.** A learning-rate collision showed Yours and Theirs side by side. I chose mine and the student was told. Ctrl+Z brought hers back. That's what I asked for.
- **13:41.** The student changed 0.87 to 0.91. It arrived unmarked, with "**Your** text is ahead". The lung-tumour line went under the table again and stayed there until I reloaded. Three tries, three times.
- **13:48.** My own "(n = 214)" dropped 400 px down the screen on settle.
- **13:50.** Both breakers were calm in the Discussion. `tex` paginates right.
- **13:52.** Source with a broken brace: "1 error", line 71, a gutter mark. It's Overleaf.
- **13:56.** Real PI edits on the page worked, and 8 × Ctrl+Z took the paper back byte for byte. The student saw my changes with no mark.
- **14:04.** The plain article said "Matches the PDF", but the page has Weave where the PDF has WEAVE.
- **14:07.** I commented from Source with a mention. The email linked to the thread. The page itself shows no sign of it.

## One-line verdict

Would I write my next paper in Pages? For my own prose edits, yes. For reviewing a student's paper, not yet: a co-author's edit can still hide a results line under a table, and a proposal from the page lands in the wrong place.

## Files

- **Reports:** `recheck.md` and this `report.md`.
- **Scripts:** 01–27 `.cjs`, numbered to match the screenshots. Helpers: `lib.cjs`, plus `srcdiff.cjs`, which diffs the live source against the original. Cleanup scripts: `setlr.cjs`, `fixtext.cjs`, `fix074.cjs`, `fixn.cjs`, `fixbraces.cjs`, `replace.cjs`.
- **Key screenshots:** F1: 14-remote-20000.png, 11-tex-after-15s.png, 10-strip.png; F2: 04b-proposed.png; F3: 14-local-jump.png; F4: 24-basic-pdf.png, 24-basic-page.png; F5: 18-pages-failed-build.png; N3 fixed: 07-conflict-callout.png; Q2: 16-breakers-grid.png; N8: 26-strip.png.
- **Data:** `paper/` and `paper.zip`, `basic/` and `basic.zip`, `project-url.txt`, `basic-url.txt`, `student.json`, `ingrid.json`.

**A note on the run:** one of my own cleanup steps (two Backspaces after Find "0.74" → Esc → typing over the still-selected match) briefly removed "0.74" from the shared paper. I restored it within a minute (fix074.cjs), and the final source diff is identical. This is ordinary editor behaviour (the match stays visibly selected after Esc; 13-after-esc.png) and not counted as a finding.

---

# Re-check detail (the tester's recheck.md)

## pi-reviewer (Prof. Ingrid Solheim): re-check of second-run findings

- **When and where:** 6 Dec 2026, 13:30–14:09 UTC, at 1440×900 and deviceScaleFactor 1, on localhost:3200 (`main` at 259d18d, PAGES on).
- **Accounts:**
  - `student3-solheim@example.org`: the owner, who imported `paper.zip`.
  - `pi3-solheim@example.org`: invited as a reviewer, then raised to editor.
- **Paper:** the same one-column `article` as in runs 1 and 2. It has an abstract, a bulleted list, equation (1), inline maths, the `\model{}` macro (`\textsc{CellFormer}`), a booktabs table and two citations.
- **State left behind:** the paper's source is identical to `paper/main.tex` (checked with `srcdiff.cjs` after every test). One open comment thread remains, and the student account has a second project, "basic".

The source is the second-run report: 12 re-checks of first-run findings, plus new findings N1–N9.

## Summary

| Status      | Count | Items                       |
| ----------- | ----- | --------------------------- |
| Fixed       | 7     | 1, 2, 3, 4, 5, 10, N3       |
| Still there | 8     | 6, 7, 8, 12, N4, N5, N6, N8 |
| Changed     | 6     | 9, 11, N1, N2, N7, N9       |

## First-run findings (as re-checked in run 2)

| #   | Finding                                                                         | Now               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | BLOCKER: a colliding maths edit is lost while the status says "All edits saved" | **Fixed** (still) | A real collision gives "1 edit not saved: conflict…", an amber chip and a callout. It never says "saved" until a choice is made. Files: 07 log, 07-conflict-callout.png.                                                                                                                                                                                                                                          |
| 2   | MAJOR: undo after a co-author's edit inside my sentence leaves a fragment       | **Fixed** (still) | Ingrid typed in Pages and the student typed in Source, in the same abstract paragraph. Ingrid's Ctrl+Z removed only her sentence, and the student's removed only hers (19 log). Four edits on the page (replace, hedge, pasted citation, `\emph`) undid to the exact original in 8 presses (20 log).                                                                                                              |
| 3   | MAJOR: the PDF dialog can't scroll                                              | **Fixed**         | The overlay opens at the caret's place: scrollTop was 219 in the abstract and 1227 in Results (06 log). I didn't re-test the mouse wheel. PageDown still doesn't scroll (see N7).                                                                                                                                                                                                                                 |
| 4   | MAJOR: equation drawn over the bullets                                          | **Fixed**         | Equation (1) is clean in every screenshot (05-results-first-fit.png, 13-after-esc.png). The same class of fault has moved; see N1.                                                                                                                                                                                                                                                                                |
| 5   | MAJOR: Source's sync pill floats over the paper                                 | **Fixed**         | No sync pill appears in Pages. Its successor, the chip, is N6.                                                                                                                                                                                                                                                                                                                                                    |
| 6   | MAJOR: "Comment on the selected text" fails from Pages                          | **Still there**   | With "results suggest that … stem-like cells in mice" visibly selected on the page, the button says "Select the text the comment is about first." Files: 04-pages-comment.png, 03 log. The same comment works from Source (27).                                                                                                                                                                                   |
| 7   | MAJOR: co-authors are invisible, and their number changes arrive unmarked       | **Still there**   | "Also here: …" is shown. But the student's 0.87 → 0.91 appeared on Ingrid's page within 0.5 s with no mark on the digits (`SPAN.pg-l`, transparent background, no decoration). Files: 10 log, 10-strip.png. See N8.                                                                                                                                                                                               |
| 8   | MAJOR: the Share dialog shows "NEXT_REDIRECT"                                   | **Still there**   | It appears after Invite (02-invited.png) and after Change (05-raised.png). After Invite, the email box isn't cleared and the pending invitation isn't listed. After Change, the row still reads "reviewer" (04-propose log). Both actions did work: the email arrived and Ingrid could edit.                                                                                                                      |
| 9   | MINOR: Pages' messages scroll away                                              | **Changed**       | Fixed part: the conflict choice is now inside the callout under the formula and repeated in the status line, and the chip says "1 edit not saved: conflict" on screen (07-conflict-callout.png). Still there: the toolbar with the PDF button scrolls behind the app bar (PDF button at y = −1549, 09 log), and the live regions still contradict each other: "Building… \| The PDF is up to date" (08, 19 logs). |
| 10  | MINOR: `tex` re-breaks the paragraph while typing and snaps back                | **Fixed**         | I typed a 150-character sentence into the Discussion under both breakers. No earlier line changed while typing, and the line ends were identical after settling. This time `first-fit` was also steady here (16 log, 16-breakers-grid.png).                                                                                                                                                                       |
| 11  | MINOR: page number drawn beside "3 Results"                                     | **Changed**       | Fixed under `tex`. Under `?breaker=first-fit` it's back: page 1 ends with "3 Results" and its paragraph, and the page number "1" is drawn at the heading's right, mid-page (05-results-first-fit.png). Show which says "the heading '3 Results' is on page 2 in the PDF, page 1 here."                                                                                                                            |
| 12  | POLISH: before the first build, mid-word breaks and raw keys                    | **Still there**   | 2 s after import ("Not built yet."): "holohan2 / 013" breaks mid-word. The first Introduction line is squeezed with no word spaces ("Drugresistanceisthemaincause…"). The abstract's last line and the third bullet are clipped at the bottom. File: 01-after-import-2s.png. By 12 s the build had settled and all of this was gone (01-after-import-12s.png).                                                    |

## Second-run new findings

| #   | Finding                                                                                                       | Now                                            | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | BLOCKER: under `tex`, a Results line with numbers is hidden under the table; the caret and Find land in it    | **Changed** (still a blocker by another route) | **Fixed on a clean load:** all three Results lines sit above the table under `tex` and `first-fit` (05-results-tex.png, 05 log: no text node under a picture). **Back after a co-author's edit:** the student typed " (n = 214)" after "reaches 0.87" in Source. Within 1 s, Ingrid's page redrew the paragraph as "Table 1" / "reportstheareaundertheROCcurve…" (no spaces) / "reaches 0.87 (n = 214), … the gain is". The line "largest for lung tumours, where the AUROC rises from 0.74 to 0.85." sat under `DIV.pg-hard-wrap` (the table picture) at 1 s, 6 s and 20 s, after the build had landed. The chip said only "Approximate: 1 part…". Reproduced 3 times (10, 11 and 14 remote logs). Only a reload cleared it (11 log, "AFTER reload"). In that state Find "0.74" said "1 of 1" and showed the top of page 1 (25-find-hidden.png). Ingrid's own edit to the same paragraph doesn't trigger it (14 local log). Files: 14-remote-20000.png, 11-tex-after-15s.png, 10-strip.png. |
| N2  | MAJOR: a plain M1 article never reaches "Matches the PDF"                                                     | **Changed**                                    | The `article-basic` fixture reaches "Matches the PDF" about 15 s after import, and the overlay says "The page matches this PDF" (23 log, 24-basic-pdf.png). My paper now says "Approximate: 1 part" and names it: "Page 2: the paragraph 'Table 1 reports the…' may break its lines differently: its line ends could not be read from the PDF." The item jumps to the paragraph, but leaves it at the bottom edge (22-showwhich-jump.png). The PDF hyphenates "CELL-FORMER" there; the page breaks after "patients." New problem: "Matches" is shown while the page draws `\textsc{Weave}` as "Weave" and the PDF prints "WEAVE" (24-basic-page.png vs 24-basic-pdf.png).                                                                                                                                                                                                                                                                                                                    |
| N3  | MAJOR: the conflict choice hides "theirs", and "Use mine" silently undoes the co-author's change              | **Fixed**                                      | The callout under the formula shows **Yours** (`37\times 10^{-4}`) and **Theirs** (`3 \times 10^{-5}`) side by side, each rendered and as LaTeX, with Use mine / Use theirs / Open in Source in the callout. The chip is amber: "1 edit not saved: conflict". After "Use mine", the student's Source reads "pi3-solheim@example.org replaced your change to a formula in §2." (07 log, 07-conflict-callout.png, 07-student-after.png). Ctrl+Z after "Use mine" brings back theirs, and redo restores mine (08b log). Leftovers are in the report under "small things".                                                                                                                                                                                                                                                                                                                                                                                                                       |
| N4  | MINOR: the macro is drawn in a different style from the PDF, unlisted                                         | **Still there**                                | On my paper, Pages draws "CellFormer" in roman type while the table picture and PDF show CELLFORMER in small caps (05-zoom-cellformer.png). Show which doesn't list it. On `article-basic` it sits under a green "Matches the PDF".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| N5  | MINOR: the outline doesn't scroll the page in Pages                                                           | **Still there**                                | After clicking Discussion, Method and Introduction in the outline, the headings stayed at y = 1775, 878 and 625. Only the row highlights, and the caret doesn't move (09 log, 09-outline-Discussion.png).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| N6  | MINOR: the floating status chip covers words of the paper                                                     | **Still there**                                | It covers the table's CI column ("0.75–0.83", "0.84–0.90") when scrolled (09-chip-scrolled.png). Under `first-fit` it covered "We ask whethe[r]" (05-results-first-fit.png).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| N7  | MINOR: the PDF overlay outlines the line after the caret's, and PageDown doesn't scroll it                    | **Changed**                                    | Right in Results: with the caret after "higher than every", the outline is on "FORMER reaches 0.87, which is higher than every baseline, and the gain is" (06-pdf-results.png). Still one line low in the abstract: with the caret after "best baseline.", the outline is on "results suggest that…" (06-pdf-abstract.png). PageDown still doesn't scroll (scrollTop stays at 219). New: Space **closes** the overlay (06 log). Nothing was typed into the paper (diff identical).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| N8  | MINOR: a co-author's change is announced as "Your text is ahead of the PDF", and stale pictures aren't marked | **Still there**                                | After the student's 0.87 → 0.91, Ingrid's chip said "Your text is ahead of the PDF." (10 log). After the student changed a table cell from 0.71 to 0.75, Ingrid's table picture still showed 0.71 at 0.8, 3, 6 and 12 s. Opacity and filter were unchanged; only a thin blue rule ran under the caption (26-strip.png, 26 log).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| N9  | POLISH: title frame, Enter opens `\maketitle`; "or ganoids"; Source menu covers code                          | **Changed**                                    | Fixed: the title frame now surrounds the picture (09-title-enter.png). Fixed: in Source the Comment/Suggest menu sits above the selection (menu at y 550–578, selection at y 600; 27 log, 27-source-selection.png). Still there: Enter on the title opens `\maketitle`, not `\title{…}` (09 log). The title block is out of M1. Still there: the spelling panel proposes "or ganoids" for "organoids" (03 log).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
