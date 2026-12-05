The tester's harness refused writes to findings.md, so it returned this report as text. The coordinator saved it here unchanged.

# pi-reviewer (Prof. Ingrid Solheim): second G1 run on Pages

**Run details**

- Run on 5 Dec 2026, 12:18–12:42 UTC, at 1440×900 and deviceScaleFactor 1.
- The app was localhost:3200, `main` at 59177f0, with PAGES on.
- Accounts: `pi-reviewer-student@example.org` (owner) and `pi-reviewer-ingrid@example.org` (invited as reviewer, then raised to editor).
- The paper is the same one-column `article` as in the first run (`paper.zip`).
- The harness let me write `recheck.md`. It refused `findings.md` ("Subagents should return findings as text"). Following the brief, I didn't try `journey.md` and didn't work around the refusal. Their full content is below.

## Verdict

Not yet. Co-editing is now honest, and undo and the PDF overlay are fixed. But on a plain M1 paper, the default `tex` page hides a results sentence with numbers under the table. My click and Find both landed in that invisible sentence. The page never reaches "Matches the PDF", and I still can't comment from Pages.

## Re-check of first-run findings

Full version with evidence: `/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/pi-reviewer/recheck.md`

| #   | First-run finding                                                                                      | Now                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------ | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | BLOCKER: a maths edit that collides with a co-author's is lost while the status says "All edits saved" | **Fixed**                         | The open maths box shows the co-author's change live. A real collision gives a persistent "1 edit not saved: conflict…" with Use mine / Use theirs / Open in Source, a red callout under the formula, and a leave-page warning. It never says "All edits saved". Some problems remain; see N3. Files: 06-math-open-after-student.png, 07-collide-ingrid.png, 08-conflict-statusline.png, and the logs of 06, 07 and 08. |
| 2   | MAJOR: undo after a co-author edited inside my sentence leaves a fragment                              | **Fixed**                         | Undo now removes the whole sentence, the student's "three seeds" included, with no fragment; redo restores it. Interleaved edits in one paragraph undo per person cleanly. Files: 09 log, 09-after-undo.png, 23 log.                                                                                                                                                                                                    |
| 3   | MAJOR: the PDF dialog can't scroll                                                                     | **Fixed**                         | The overlay opens at the caret's line with that line outlined, the wheel scrolls it, and Esc keeps the caret. PageDown still doesn't scroll, and the outline lands one line low (N7). Files: 10-pdf-at-caret.png, 10 log.                                                                                                                                                                                               |
| 4   | MAJOR: equation drawn over the bullets while the badge says "Matches"                                  | **Changed**                       | The equation is now fine (17-equation.png). But under `tex` the table picture now covers the third line of Results (N1).                                                                                                                                                                                                                                                                                                |
| 5   | MAJOR: Source's →/← sync pill floats over the paper                                                    | **Fixed**                         | No sync pill in Pages. But the new floating status chip covers words (N6).                                                                                                                                                                                                                                                                                                                                              |
| 6   | MAJOR: "Comment on the selected text" fails from Pages                                                 | **Still there**                   | A visible selection on the page gets "Select the text the comment is about first." There's no selection menu and no right-click menu. Files: 04-pages-comment.png, 03 and 04 logs.                                                                                                                                                                                                                                      |
| 7   | MAJOR: co-authors are invisible and their number changes arrive unmarked                               | **Changed**                       | The status line now says "Also here: pi-reviewer-student@example.org", and remote text appears within 0.5 s. Still: changed digits aren't marked, the table picture stays stale for 4–8 s, and the chip says "**Your** text is ahead…" about the student's change (N8). File: 18b-strip.png.                                                                                                                            |
| 8   | MAJOR: Share dialog shows "NEXT_REDIRECT"                                                              | **Still there**                   | It appears after both Invite and Change, and the list keeps saying "reviewer" until reopened. Files: 02-invited.png, 05-raised.png.                                                                                                                                                                                                                                                                                     |
| 9   | MINOR: Pages' messages scroll away                                                                     | **Changed**                       | Refusals now show as a bar on the page (26-table-typed.png). But the save/conflict line and the toolbar still scroll behind the app bar: "Use mine" was at y=−1042. The live regions still say "Building… \| The PDF is up to date".                                                                                                                                                                                    |
| 10  | MINOR: tex re-breaks the paragraph while typing and snaps back                                         | **Fixed, and reversed**           | `tex` is now stable (±1 px). `first-fit` re-breaks the line above the caret and snaps back on settle. File: 20-breakers-grid.png.                                                                                                                                                                                                                                                                                       |
| 11  | MINOR: page number drawn beside "3 Results"                                                            | **Fixed**                         | Page numbers are at the foot of each page. Files: 17-equation.png, 18b-strip.png.                                                                                                                                                                                                                                                                                                                                       |
| 12  | POLISH: mid-word breaks and raw keys before the first build                                            | **Still there** (slightly better) | "holoha / n2013" and a raw `\model{}` still show, and the abstract's last line is clipped. `\maketitle` now says "Appears after the next build." File: 01-after-import-12s.png.                                                                                                                                                                                                                                         |

## The five G1 questions

1. **Feel.** Typing prose on the page feels like writing on the paper. Concurrent typing with the student (me in Pages, her in Source, same paragraph) merged perfectly. The spell broke in four places:
   - A results sentence was invisible under the table.
   - The chip never stops saying "Approximate".
   - I can't comment.
   - The outline doesn't move the page.
2. **Breakers.**
   - `tex` was steady while I typed: what I typed was what settled (20-breakers-grid.png).
   - `first-fit` re-broke the line above the caret into wide gaps, then snapped back.
   - But `tex` (the default) hid the third Results line under the table on a fresh import, and `first-fit` didn't (15-fresh-\*.png).
   - **D1:** make `tex` the default only once a covered line is impossible. Until then it's the riskier one.
3. **Source.** It feels like Overleaf: code beside the PDF, Recompile, Logs, download, zoom, and Mod+Shift+L to switch. Double-clicking in the PDF went to the line ("That is line 73 of main.tex", 22-pdf-to-code.png). The Comment/Suggest menu covers code lines below the selection.
4. **The PDF button.** It opens fast (about 1.5 s), at the caret's place, and says honestly "Your text is ahead of this PDF. Building…", then gives the result. But on this paper the result is always "Approximate: 4 parts…", so it never answers "yes, it matches". Its outline also lands one line low.
5. **Trust.**
   - My typing landed in a sentence I couldn't see (N1).
   - "Use mine" silently wiped the student's exponent, and I was never shown theirs (N3).
   - The page drew the macro in a different style from the PDF without listing it (N4).
   - Good: nothing was lost in concurrent typing, undo was clean and per person, and the conflict was never called "saved".

## New findings, ranked

Evidence files are in the folder listed at the end.

### N1. BLOCKER: under default `tex`, a Results sentence with numbers is hidden under the table picture, and the caret and Find land in it unseen

**Why it matters:** "'The AUROC rises from 0.74 to 0.85' is the sentence I check first. It isn't on the page, and my typing went into it invisibly."

- **Steps:**
  1. Fresh import of `paper.zip` (15-fresh.cjs); wait about 10 s for the build.
  2. In Pages, look at "3 Results".
  3. Click at the end of "which is higher than every" and type `@@`.
  4. Ctrl+F `0.74`, Enter, Esc.
- **Expected:** all three lines are visible above the table, as in the PDF; typing goes after "every"; the Find match is visible.
- **Actual:**
  - Line 1 is drawn as "…patients. CellForme" / "r": the `\model{}` box is 476×38 px, so it takes two lines.
  - Line 3, "lung tumours, where the AUROC rises from 0.74 to 0.85.", sits at y=330 under the table's `canvas.pg-hard-crop`.
  - The click put `@@` into the hidden line: the source read `…the AUROC rises @@from 0.74`, and nothing showed on the page.
  - Find said "1 of 1" and selected "0.74" under the picture.
  - The chip says only "Approximate: 4 parts…", and "Show which" says "'Table reports the area…' is not on the PDF's lines yet". Nothing says a line is hidden.
  - `?breaker=first-fit` shows the paragraph correctly.
- **Evidence:** 15-fresh-tex-results.png vs 15-fresh-firstfit-results.png; the 14-hidden-line.cjs log; 13-typed-which_is_higher_than_every.png with the 13-placement.cjs log; 24-after-esc.png with the 24 log; 11-show-which.png.
- **Suggestion:**
  - Never let a cut picture cover a text line: push it down instead.
  - Draw a built macro as an unbreakable box at the PDF's width.
  - Check that no text line is covered before drawing. If one is, show a red "Page out of step: 1 line hidden".
  - Never place the caret in a covered line.

### N2. MAJOR: a plain M1 article never reaches "Matches the PDF"

**Why it matters:** "My 'does it match' check is permanently 'Approximate', so I'll stop reading it, and then miss N1."

- **Actual:**
  - Every load, a fresh import included, ends at "Approximate: 4 parts…", all on page 2.
  - The cause: Pages moves "We train with a learning rate…" to page 2, while the PDF keeps it at the foot of page 1.
  - The "Show which" items can't be clicked, are vague ("not where the PDF has it"), and one drops the reference: "Table reports…" for "Table 1 reports…".
- **Evidence:** 11-results.png, 21-code-to-pdf.png (the PDF's page 1), 17-equation.png (Pages' page 1), and the 11 and 15 logs.
- **Suggestion:**
  - Take page breaks from the settled PDF.
  - Make each list item jump to its paragraph and say what differs.
  - Keep "Approximate" for real differences.

### N3. MAJOR: the conflict choice hides "theirs", and "Use mine" silently undoes the co-author's change

**Why it matters:** "'Use mine' or 'Use theirs', but I'm never shown theirs. I chose mine and wiped the student's exponent without knowing it existed."

- **Steps:**
  1. Ingrid's box is open on `$2 \times 10^{-3}$`.
  2. At the same moment, Ingrid changes the mantissa to 7 and the student changes the exponent to −5 in Source (collide.cjs).
  3. Ingrid leaves the box and presses "Use mine".
- **Expected:** both versions shown side by side, a merge offered when the edits don't overlap, and the choice reachable from the callout.
- **Actual:**
  - The callout says "choose in the status line", but that line had scrolled off: "Use mine" was at y=−1042.
  - The on-screen chip said only "Your text is ahead of the PDF".
  - The status dot stays green.
  - Neither button shows the other version.
  - "Use mine" wrote `$7 \times 10^{-3}$`: the student's −5 was gone, and neither person was told.
- **Evidence:** 07-collide-ingrid.png, 08-conflict-statusline.png, 08-after-use-mine.png; logs of 07-math-collide.cjs and 08-conflict-choices.cjs.
- **Suggestion:**
  - Put the buttons in the callout, with "Yours / Theirs" drawn side by side.
  - Make the dot amber and repeat the conflict in the chip.
  - Tell the co-author when "Use mine" replaced their change.

### N4. MINOR: the macro is drawn in a different style from the PDF, unlisted

- **Actual:** `\textsc{CellFormer}` prints as CELLFORMER in small caps in the PDF. Pages draws "CellFormer" in roman type in the abstract, the bullet and Results. Page 1 isn't listed as approximate.
- **Evidence:** 12-pdf-abstract.png vs 11-results.png.
- **Suggestion:** draw built macros in the PDF's font, or count a style difference as approximate.

### N5. MINOR: the outline doesn't scroll the page in Pages

- **Actual:** clicking "Discussion" in the outline highlights the row only; the heading stays at y=1383 of a 900 px window.
- **Evidence:** 25 log, 25-outline-discussion.png, 12-page2-results.png.
- **Suggestion:** scroll to the heading and put the caret at its start.

### N6. MINOR: the floating status chip covers words of the paper

- **Actual:** the chip at x 909–1315 covered "drug remains difficult" in the abstract.
- **Evidence:** 25-chip-covers.png, 25 log.
- **Suggestion:** keep the chip in the grey gutter, or collapse it to an icon when it overlaps text.

### N7. MINOR: the PDF overlay outlines the line after the caret's, and PageDown doesn't scroll it

- **Actual:** with the caret after "best baseline." (the source confirms `baseline.@@`), the overlay outlined the next line, "results suggest that…".
- **Evidence:** 12-pdf-abstract.png, 10 log.
- **Suggestion:** outline the line holding the caret, and let PageDown and Space scroll the overlay.

### N8. MINOR: a co-author's change is announced as "Your text is ahead of the PDF", and stale pictures aren't marked

- **Actual:**
  - The student changed 0.87 to 0.91. On Ingrid's page the text changed within 0.5 s, unmarked.
  - The table picture showed 0.87 for 4–8 s, with only a thin blue rule under the caption.
- **Evidence:** 18b-strip.png, 18b-ingrid-500.png, 18b-ingrid-8000.png; the 18 log.
- **Suggestion:**
  - Say "The text is ahead of the PDF (pi-reviewer-student just edited)".
  - Flash changed digits.
  - Put a veil on stale cut pictures until the build lands.

### N9. POLISH: small things seen along the way

- **Title picture:** clicking the title shows a blue frame above it, not around it. Enter then opens `\maketitle`, not `\title{}`. Files: 26-table-typed.png, 26-table-enter.png.
- **Spelling:** the panel proposes "or ganoids" for "organoids" (03 log).
- **Source:** the Comment/Suggest menu covers the code lines below the selection (22-pdf-to-code.png).

### Not counted (outside M1), how the absence feels

- **No comments or suggestions on the page:** this is the absence I feel most. In Pages I can only edit silently, which is the Word habit I distrust, so two-thirds of my review would move to Source.
- **No co-author carets:** "Also here: …" helps, but I still can't see where the student is typing.

## Journey (Ingrid's voice)

**12:18.** The student imported the paper; the invitation email took me to "Join 'paper'". As a reviewer I got a clear "Read only. You can read along but not edit." Then the Share dialog said NEXT_REDIRECT again, and after I was raised to editor it still listed me as a reviewer. Small, but it's the first thing my students see.

**12:20.** I selected the abstract's last sentence to comment "in mice? the cohort is patients". The page told me to select text first while my selection was right there. I gave up commenting in Pages.

**12:21.** The student and I fought over the learning rate. This time the app didn't lie: "1 edit not saved: conflict", Use mine / Use theirs. But the buttons were a screen above me, it never showed me what the student had written, and "Use mine" quietly threw away her exponent. Better than last week, not yet safe.

**12:23.** Undo after the student edited inside my sentence was clean. The PDF button now opens where I am and scrolls. Good.

**12:26.** This one frightened me. I clicked after "higher than every" to add a word, and nothing appeared. The characters had gone into "the AUROC rises @@from 0.74", a line I couldn't see because the table picture was drawn over it. Find found "0.74" and showed me nothing. A fresh import did the same. With first-fit, the sentence was there.

**12:34.** Breakers: tex held still while I typed, first-fit shuffled the line above me. On feel I'd pick tex; on trust, not until it stops hiding lines.

**12:40.** Typing at the same time as the student, me on the page and her in Source, merged perfectly. Source is Overleaf with nicer manners. The outline doesn't move the page, and the chip has said "Approximate: 4 parts" all morning, so I've stopped looking at it.

**One-line verdict (would I write my next paper in Pages?):** No. I'd edit prose in Pages and review in Source, until the page can't hide a sentence, says "Matches" on a plain paper, and lets me comment.

## Files

All in `/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/pi-reviewer/`.

- **Report:** recheck.md (written). findings.md was refused, so its content is above; journey.md wasn't written, also above.
- **Scripts:**
  - Setup and roles: lib.cjs, collide.cjs, 01-setup.cjs, 02-share.cjs, 03-join.cjs, 04-comment-pages.cjs, 05-raise.cjs
  - Conflict and undo: 06-math-clash.cjs, 07-math-collide.cjs, 08-conflict-choices.cjs, 09-undo-shared.cjs, 23-undo-interleave.cjs
  - PDF and page drawing: 10-pdf.cjs, 11-look.cjs, 12-page2.cjs, 13-placement.cjs, 14-hidden-line.cjs, 15-fresh.cjs, 16-projects.cjs, 17-page1.cjs, 24-find-hidden.cjs, 25-chip-outline.cjs, 27-pdf-after-edit.cjs
  - Co-editing and breakers: 18-remote-number.cjs, 19-breakers.cjs, 20-breakers-intro.cjs, 26-together.cjs
  - Source: 21-source.cjs, 22-source2.cjs
- **Screenshots:**
  - Import and roles: 01-after-import-2s.png, 01-after-import-12s.png, 02-ingrid-landing.png, 02-invited.png, 02-student-after-build.png, 03-ingrid-joined.png, 03-review-drawer.png, 03-reviewer-rightclick.png, 03-reviewer-selected.png, 03-reviewer-typed.png, 04-page-after-comment.png, 04-pages-comment.png, 05-raised.png, 16-new-paper.png, 16-projects.png
  - Conflict: 06-after-8s.png, 06-after-arrow-out.png, 06-after-click-away.png, 06-after-click-away-full.png, 06-math-open.png, 06-math-open-after-student.png, 07-collide-ingrid.png, 08-after-use-mine.png, 08-conflict-statusline.png, 08-conflict-where.png
  - Undo: 09-before-undo.png, 09-after-undo.png, 23-after-undos.png, 23-ingrid-mid.png
  - PDF overlay and drawing: 10-pdf-at-caret.png, 10-pdf-scrolled.png, 11-results.png, 11-show-which.png, 12-page2-results.png, 12-pdf-abstract.png, 13-typed-best*baseline*.png, 13-typed-in*mice*.png, 13-typed-lowers_the_AUROC_to.png, 13-typed-which_is_higher_than_every.png, 15-fresh-firstfit-results.png, 15-fresh-tex-results.png, 17-equation.png, 24-after-esc.png, 24-find-074.png, 25-chip-covers.png, 25-outline-discussion.png, 27-pdf-after-build.png, 27-pdf-right-after-edit.png
  - Remote changes: 18-before.png, 18-ingrid-500/1500/4000/8000/14000.png, 18-strip.png, 18b-before.png, 18b-ingrid-500/1500/4000/8000/14000.png, 18b-strip.png
  - Breakers: 19-tex-0-before … 19-tex-3-settled.png, 19-first-fit-0-before … 19-first-fit-3-settled.png, 20-tex-typed.png, 20-tex-settled.png, 20-first-fit-typed.png, 20-first-fit-settled.png, 20-breakers-grid.png
  - Source: 21-source.png, 21-code-to-pdf.png, 21-pdf-to-code.png, 21-logs.png, 21-back-to-pages.png, 22-code-to-pdf.png, 22-pdf-to-code.png, 22-logs.png
  - Together and table: 26-ingrid-after-together.png, 26-table-typed.png, 26-table-enter.png
- **Data:** 06-state.json, 12-source.tex, 26-end.tex, fresh-url.txt, project-url.txt, paper/, paper.zip, ingrid.json, student.json

**State left behind:** the shared paper's learning rate is `$7 \times 10^{-3}$`, the result of the conflict test (it was `3 \times 10^{-4}`); everything else is restored. A second project, "paper", sits under the student account from the fresh-import check.
