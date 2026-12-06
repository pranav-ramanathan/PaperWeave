The tester's harness refused writes to report.md, so it returned this report as text. The coordinator saved it here unchanged; the tester's own recheck.md follows it.

# overleaf-power (Dr Tomasz Wieczorek): third G1 run on Pages and Source

**Run details**

- **When and where:** 6 Dec 2026, 13:28–14:12 UTC, on http://localhost:3200 (`main` at 259d18d, PAGES on, fresh database).
- **Accounts:** `olp3-tomasz@example.org` (owner) and `olp3-coauthor@example.org` (editor).
- **Papers:** my T1 `article` from both earlier runs (`ward.zip`); a Blank Article (`blank-olp3`), to which I added a `sections/` file; a ZIP copy of `corpus2/iclr-main` (6,492 lines).
- **Saved-text checks:** every check of what was saved reads **Download Source ZIP** (`getsrc.cjs`).
- **Cleanup:** all test edits on the Ward paper were reverted, and the ZIP equals the original. Two test papers remain in my account (the ICLR copy, and a Blank Article with an added `sections/more.tex`). My reverts pushed the Ward paper past 60 builds an hour; the app then said honestly that automatic builds were 30 seconds apart.

## Verdict

"This is the first run where Pages didn't put my text in the wrong place. Clicks land where I click, T1 papers are drawn whole in Latin Modern, nothing jumps at settle, and the 6,500-line paper types at 30–120 ms a key. What still stops me is my own muscle memory: `\cite{key}` typed with its closing brace throws the rest of my sentence into a search box. There is also a quieter disagreement. Inline maths is drawn a fifth too large, and the Blank Article says 'Matches the PDF' about it."

**Compared with the second run:** then I said "Source yes, Pages no". Now I would draft prose in Pages, with Source one shortcut away. The blocker (N1) and three of the four majors are fixed. The worst new problem is a typed-LaTeX trap (NF1), not a placement bug.

## Re-check (detail in recheck.md)

**Totals (31):** fixed 15, still there 10, changed 6.

| Status               | Findings                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Fixed (15)**       | B2 literal Find/Replace · M2 settle re-break · M3 Blank Article · M4 Pages/Source agree · m1 Ctrl+Alt+K · m2 `$` in maths refused · m3 pagination · m8 raw macros · p1 divider · **N1 click hit-testing (8/8)** · N3 `\ref` after Enter · **N4 long-paper lag (0.4–2.8 s → 30–120 ms)** · N5 heading page · N6 Esc after PDF · N7 pictures                                                                        |
| **Changed (6)**      | B1: inserts at the caret, but the toolbar scrolls away with the paper · B3: badge honest on Ward, but "Matches the PDF" on Blank despite oversized maths · M1: `\emph`/`\textbf`/`~`/`$` fine, but `\cite{key}` with `}` and `\begin{…}` fail (NF1, NF6) · N2: T1 drawn whole except one abstract line · N10: Recompile rebuilds; options still thin · N12: shortcut announced; panel and Reading title not fixed |
| **Still there (10)** | M5 completion caret inside `}` · m4 Find panel / no project search · m5 markers don't follow edits · m6 Logs raw tab · m7 "Hooff et al." · p2 toolbar under the app bar on open · p3 double space after `%` line · N8 NEXT_REDIRECT · N9 "Building…" + "up to date" · N11 Source polish                                                                                                                           |

## The five G1 questions

### 1. Feel

For plain prose, yes: for the first time it feels like writing on the paper.

- **What works:** Latin Modern, even with T1; clicks land where I click; pages break where the PDF breaks; `$x^2+y$`, `\emph{}`, `\textbf{}` and `~` typed blind all do what I meant; cut and paste keep `\cite`; co-editing survives a disconnect.
- **What breaks the spell:** `\cite{key}` with a closing brace (NF1), a trap for anyone with LaTeX in their fingers; inline maths a size too big (NF2), with an abstract line with no word spaces; a toolbar that scrolls away (NF7), so every Citation, Reference or Equation press means going back to page 1; an outline that does nothing in Pages (NF3); `\input` files (out of M1) show as a raw `\input{sections/extra}` line with "Approximate: 1 part" — honest, but multi-file work means Source.

### 2. Breakers

I added a sentence full of long words to the Introduction under each breaker.

- **tex:** hyphenates like the PDF ("synchro-nisation", "trouble-some") and leaves the untouched lines exactly as the PDF has them.
- **first-fit:** re-breaks lines the PDF had already settled ("We show / in Section"), and leaves loose lines ("the cost is modest.").
- **Settle:** neither jumps any more. Line text and positions were identical before and after, at most 1 px.
- **D1:** make **tex** the default for good. first-fit has no advantage I could find.

### 3. Source

Yes, close to Overleaf.

- **On a par:** file tree (New file takes a `sections/x.tex` path; Rename previews "1 reference will be updated automatically: main.tex:38 `- \input{sections/extra}` `+ \input{sections/more}`" and does it); divider draggable, keyboard-operable and remembered; Ctrl+Enter / Ctrl+S build in about 3 s, and Recompile now really rebuilds; error banner "main.tex:96 Undefined control sequence. LaTeX does not know \tabref." with a link to the line; failed builds keep the last good PDF, labelled "built at 01:59 PM, before your latest edits"; SyncTeX word-level both ways; Ctrl+/, Ctrl+B (`\textbf`) and Ctrl+I (`\emph`).
- **Below Overleaf:** completion leaves the caret inside `}` (M5); gutter markers stay on stale lines (m5); Logs is a raw tab (m6); Find has no count, and there is no project-wide search (m4); every jump puts its target on the editor's last line (NF10); the Comment/Suggest bubble pops up on every double-click; the Recompile menu has no draft mode or stop-on-error.

### 4. The PDF button

Yes, quickly. It opens in about 0.4 s at the caret's paragraph, highlighted. It says "Built at 01:43 PM, just now" and repeats the "Approximate: 2 parts" line. Esc gives the keyboard straight back. It's still a modal, so I can't keep it open beside the page. And it only answers as well as the badge does: it doesn't mention the oversized maths (NF2).

### 5. Trust

- **Wrong text saved or text lost:** only through NF1. Typing `\cite{chaum1981}` and pressing Esc lost the key and left `See~\textbackslash{}cite` in the file, which prints a literal "\cite". In a separate run, a whole half-sentence typed after `\cite{` vanished on Esc. `\begin{itemize}` typed in prose is saved escaped, with no notice (NF6).
- **Keys going nowhere (NF8):** after Esc from a proof's LaTeX, typed keys vanish (the selection has moved onto the Lemma picture). After Esc from the Equation dialog while a refused formula was still pending, my typing went into that formula box.
- **Caret:** never surprising otherwise. 8/8 clicks were exact.
- **Page and PDF disagreeing silently:** inline maths is 1.21× too large, and `\sys` is drawn in Roman, not sans; the Blank Article still says "Matches the PDF" (NF2). Find on the page says "No matches" for "Ward" and "[2]", which are printed seven and two times on the page (NF5).
- **Robust:** co-editing the same sentence, with the co-author offline for 15 s, merged all four edits. The offline state read "Offline. Your edits are waiting to be saved."

## New findings, ranked

### NF1. Typing `\cite{key}` with its closing brace sends the rest of the sentence into the citation search; Esc discards it and leaves `\textbackslash{}cite` (major)

**Why it matters:** "I type `\cite{key}` the way I breathe. Here the `}` lands in a search box, my next ten words go with it, and Esc — the obvious way out — throws them away and writes a literal backslash into my source. No warning anywhere."
**Steps:**

1. In Pages, click after "timing and volume." (or "all but one server.").
2. Type at normal speed: ` See~\cite{chaum1981}`, then Enter, then Esc, then ` C-done.`
3. Separately, type ` See~\cite{danezis2004} and \emph{key} and \textbf{bold} and $x^2+y$ too.` without stopping, then Esc.
   **Expected:** `See~\cite{chaum1981} C-done.` The dialog should treat a typed `}` as "insert the key I typed". At the very least, Esc should give back the typed characters.
   **What happened:**

- Run 1: `\cite{` opened "Insert a citation", and the search box read `chaum1981}` with "Nothing matches". Enter did nothing. After Esc, the file held `server. See~\textbackslash{}cite C-done.`, so the key was lost.
- Run 2: the search box read `danezis2004} and \emph{key} and \textbf{bold} and $x^2+y$ too.` After Esc, the file held `volume. See~\textbackslash{}cite % reviewer 2…`, so 60 typed characters were lost. The page showed a literal "\cite".
- Contrast: `\cite{` + key + Enter (no brace) works: `Cf.~\cite{danezis2004} ok.`
  **Evidence:** 14-cite-brace-crop.png, 14-typed-crop.png, 14b-key-brace.png; output of 14-latex.cjs and 14b-latex.cjs.
  **Suggestions:** in the dialog, read a trailing `}` as "accept the typed key" when it matches an entry; when it doesn't match, insert `\cite{…}` as typed and mark it unresolved. On Esc or Cancel, put back exactly what was typed, `\cite{…` included, as LaTeX; never leave `\textbackslash{}cite`. Better: complete keys inline in the `\` list, as Source already does, and drop the modal for typed commands.

### NF2. Inline maths is drawn 21% larger than the text, and built macros in the wrong face, without saying so (major: G1 trust)

**Why it matters:** "The badge on a fresh Blank Article says 'Matches the PDF'. Put the page next to the PDF and `n = 12` is visibly bigger and heavier. On my paper it crushes a whole abstract line to zero word space, and 'Show which' doesn't list it."
**What happens:**

- Every inline formula is KaTeX at 1.21em: in body text 17.6 px against 14.55 px; in the abstract 16.1 px against 13.3 px. In the PDF, inline maths is the same size as the text.
- On my paper the abstract's third line gets `word-spacing: -3.162px` and reads "ϵ = 0.1perroundandcosts1.8×thebandwidthofaplainmixnet [1, 3]."
- `\sys` (`\textsf{Ward}`) is drawn in Latin Modern Roman, squeezed (`scaleX(0.93)`), where the PDF has sans.
- The badge says "Approximate: 2 parts" on Ward and "Matches the PDF" on Blank. Neither counts any of this.
  **Evidence:** 31-sizes.cjs output; Ward: 04-abstract-crop.png against pdf1-1.png; Blank: 45-blank-page-method.png against 45-blank-pdf-method.png, and 21-blank-top.png showing "Matches the PDF".
  **Suggestions:** set `.katex { font-size: 1em }` inside the page, and scale with the paragraph (`\small` abstract). Draw a built macro with the PDF's glyphs (a picture cut from the PDF), or at least in the PDF's face. Have the "Matches" check compare the advance widths of the words on each line against the PDF, so a crushed line counts as a difference.

### NF3. The outline does nothing in Pages (major)

**Why it matters:** "On a 6,500-line paper the outline is how I move. In Pages, clicking 'Experiments' highlights it in the sidebar and leaves me on the abstract."
**Steps:** on Ward in Pages, click "Evaluation" in the outline (also a slow click, Enter on the focused item, and a double-click). On the ICLR copy, click "Experiments".
**Expected:** the page scrolls to the heading and puts the caret there, as Source does.
**What happened:** the scroll position stayed at 79 every time, and the Evaluation heading stayed at y=1891. Only the sidebar list scrolled. In Source the same click works, but leaves line 92 as the editor's last visible line.
**Evidence:** 26b-outline.cjs and 26c-outline.cjs output; 26b-outline-Evaluation.png, 26b-outline-Experiments.png, 26c-source-outline.png.
**Suggestion:** in Pages, scroll the heading to the top third of the view and put the caret at its start. Add a test that clicks the outline in Pages and checks the heading's position.

### NF4. Reading layout garbles built macros and floats maths above the line (major)

**Why it matters:** "Reading layout turns on by itself under 40rem or at 400% zoom, so anyone on a narrow window gets 'We present d' with 'War' hovering above it."
**Steps:** click Reading layout on Ward and wait 6 s. Separately, open Ward in a 600 px wide window.
**Expected:** one wrapping column with the same words.
**What happened:** every `\sys` box keeps its PDF width (`width: 2.2267em`) but wraps inside itself: "War" on one line, "d" on the next. `ϵ = 0.1` and `×` are lifted above the line, leaving empty gaps. The title is off-centre.
**Evidence:** 28-reading.png, 29-reading-6s.png, 29-narrow-600.png, 29-reading.cjs output.
**Suggestion:** in Reading layout, drop the PDF-width boxes. Draw macros as unbreakable inline text (`white-space: nowrap`, no fixed width), and set maths on the baseline.

### NF5. Find in Pages can't see macro output or citations (minor)

**Why it matters:** "'Ward' is printed seven times on pages 1–2. Find says 'No matches'. `\sys` also says 'No matches'. So does '[2]'. I can't find where I cite Danezis on the page."
**Steps:** in Pages, press Ctrl+F and search for `Ward`, `\sys`, `[2]`, `\cite{danezis2004}` and `94%`.
**What happened:** "No matches" for the first four; only "94%" gave "1 of 1".
**Evidence:** 48-pages-find.cjs output, 48-pages-find.png.
**Suggestion:** search both the printed text (macro output, citation labels) and the LaTeX behind each box, and highlight the box. Then a Replace all can say which hits it can't change ("2 matches are inside `\sys`; edit the macro").

### NF6. `\begin{itemize}` typed in prose is saved escaped, with no notice (minor)

**Steps:** at the start of a new paragraph, type ` next. \begin{itemize}`, then Esc, then ` tail.`
**What happened:** the file reads `next. \textbackslash{}begin\{itemize\} tail.`, the page shows a literal "\begin{itemize}", and nothing said it was kept as text. That contradicts F20 ("anything kept as text says so").
**Evidence:** 24-env.cjs output, 24-begin.png.
**Suggestion:** treat `\begin{name}` like `\cite{`. Offer the environment, which in M1 becomes a picture block with its LaTeX open. Otherwise show the "kept as text" note with an Undo.

### NF7. The Pages toolbar scrolls away with the paper, so every toolbar insert means a trip to page 1 (minor)

**What happens:** on open, the editor is at scrollTop 79, so the Pages/Source/PDF toolbar sits under the 48 px app bar (p2). Once you scroll, the toolbar is gone: with the caret in the Introduction, the PDF button was at y = −149. To press Citation, Reference or Equation I have to scroll to the top; after the insert the view comes back near the caret, but not to it (1642 → 1165). Ctrl+Alt+K doesn't move the view, which shows the dialog itself is fine.
**Evidence:** 03-open.png, 12-cite-dialog.png, 12-cite-inserted.png; 19-pdfbtn.cjs, 12-cite.cjs and 49-cak.cjs output.
**Suggestion:** make the toolbar and status strip sticky below the app bar, and open the editor at scrollTop 0.

### NF8. Keys vanish after leaving a picture's LaTeX or a dialog (minor)

**What happens:**

1. After a picture's LaTeX: I opened the Proof's LaTeX and pressed Esc. The selection moved to the Lemma picture ("Press Enter to edit Lemma 2."), and the typed "Kx" and "Cx" went nowhere: nothing was saved and nothing said why.
2. After a dialog, with a refused formula pending: a formula was still pending with refused LaTeX ("Not saved…"). I clicked into prose, opened Equation, then pressed Esc. My next typing ("After eq.") went into the refused formula box, not into the prose I had clicked. The page showed it where `k` had been, and the status said "1 edit not saved".
   **Evidence:** 28b-esc.cjs, 18-math.cjs and 18c-math.cjs output; 28b-keyboard.png, 18-eq-done.png.
   **Suggestions:** typing on a selected picture should start a new paragraph after it, or say "Pictures are edited with Enter". Closing a dialog should return focus to where the caret was before the dialog opened, not to an open formula box.

### NF9. A failed build in Pages says only "The last build failed." (minor)

**Steps:** in Source, add `\tabref{tab:cost}` and press Ctrl+Enter. Source shows the error banner. Switch to Pages.
**What happened:** the only notice is a pill reading "The last build failed.", with "The latest build failed." also in the live region (the same news twice). There is no message and no line, and the paragraph isn't marked. The offending `\tabref{tab:cost}` is shown as plain text.
**Evidence:** 40-pages-failed-crop.png, 40b.cjs output.
**Suggestion:** in Pages, show the first error ("LaTeX does not know \tabref") with a "Show me" link that selects the offending command on the page. Merge the two messages into one.

### NF10. Every jump lands its target on the editor's last line (polish)

**Where:** PDF→code double-click, the error link `main.tex:96`, and the outline in Source all scroll just far enough that the target is the bottom visible line.
**Evidence:** 11-pdf-to-code.png, 40-link-click.png, 26c-source-outline.png.
**Suggestion:** centre the target, or put it at a third of the height, as Overleaf does.

### NF11. Adding `\usepackage{times}` says "this class is new to PaperWeave" (polish)

**What happens:** the page switches to TeX Gyre Termes, which is right, but the stated reason is wrong: the class is still `article`.
**Evidence:** 44-times.cjs output, 44-times-pages.png.
**Suggestion:** say "the font package `times` is drawn in TeX Gyre Termes". Keep "class is new" for unknown classes.

### What works well (worth keeping as tests)

- Clicks: 8/8 exact. T1 drawn in Latin Modern. No jump at settle under either breaker. Pagination matches the PDF. Long paper: 30–120 ms a key on 6,500 lines.
- `\emph`, `\textbf`, `~` and `$…$` work typed blind. Invalid maths is refused in place, and Esc restores.
- Every picture is an arrow-key stop, and "1 edit not saved" is honest.
- Cut and paste keep `\cite` and `\%` (and paste LaTeX into Source); undo and redo are exact.
- Co-editing works with one side offline.
- Rename previews the `\input` update before doing it. Ctrl+/ comments, and Ctrl+B / Ctrl+I wrap the selection.
- Recompile really rebuilds, and the build-rate message is honest.

## Journey (Tomasz's voice)

- **13:30** "Imported the same `ward.zip`. Latin Modern with T1, pages break where the PDF breaks, and the table opens page 2. Then my abstract: 'perroundandcosts1.8×'. The maths is a size too big."
- **13:33** "Source: Find/Replace still literal, still no count, still no Ctrl+Shift+F. Completion still traps me inside `}`. SyncTeX good both ways."
- **13:37** "Pages: eight clicks, eight exact hits. That alone changes my verdict from yesterday."
- **13:39** "Typed `\cite{chaum1981}` without looking. A dialog took my brace and the rest of my sentence, and Esc left `\textbackslash{}cite`. Back to `\cite{` + Enter."
- **13:41** "`\emph`, `\textbf`, `~`, `$x^2+y$` all fine. Broken maths is refused with a clear reason, and Esc gives `$k$` back."
- **13:43** "PDF button: 0.4 s, at my paragraph, and the keyboard comes straight back."
- **13:47** "Reading layout: 'We present d' with 'War' floating above. Not for me."
- **13:49** "Same sentence under tex and first-fit. tex hyphenates like TeX; neither jumps at settle. Keep tex."
- **13:52** "The ICLR monster: 30–120 ms a key in Pages. Yesterday it was seconds. But the outline does nothing in Pages."
- **13:55** "Recompile really rebuilds now. Share still shouts NEXT_REDIRECT, but the invite works."
- **13:58** "Co-author offline for 15 s while we both typed in one sentence: all four edits merged, and 'Offline. Your edits are waiting to be saved.' Good."
- **14:02** "Error in Source: a plain-English banner, a link to line 96 and the old PDF kept. In Pages: just 'The last build failed.'"
- **14:05** "Renamed `sections/extra.tex`: it showed me the `\input` diff first. That's better than Overleaf."
- **14:08** "Find on the page can't find 'Ward'. It's right there, seven times."

## One-line verdict

"Next paper in Pages? For drafting prose, yes, with Source a shortcut away for macros, `\cite{}` typed blind and anything multi-file. Fix NF1 and NF2 and I'd stop reaching for Source."

## Files

- **Reports:** `recheck.md` and this `report.md`.
- **Helpers:** `lib.cjs` (open, clickAt, saved, savedSource, scrolls); `getsrc.cjs` (Download Source ZIP → the saved `main.tex`); `revert.cjs` (select all and paste the original, then verify with the ZIP); `fetch-pdf.cjs`, `probe-links.cjs`, `probe-tree.cjs`.
- **Scripts:** setup and look (01-signin, 02-import, 03-look, 04-crops, 05-source); Source (06-find, 07-replace, 08-complete, 09-errors, 10-follow, 11-synctex); writing on the page (12-cite, 13-click, 14-latex, 14b-latex); breakers (16-breakers, 17-breaker-mode, 17b-shortcut); maths and the PDF button (18-math, 18b-math, 18c-math, 18d-eq, 19-pdfbtn); Blank, environments, long paper (21-blank, 24-env, 25-import-iclr, 26-long, 26-long-mid, 26b-outline, 26c-outline); pictures and Reading layout (28-picture, 28b-esc, 29-reading); Share, spacing, options, co-editing (29-share, 30-p3, 31-options, 31b, 31-sizes, 32-coedit); fresh work (40-error-flow, 40b, 41-macro-change, 41b, 42-shortcuts, 42b-shortcuts, 43-cutpaste, 44-times, 45-blank-compare, 46-filetree, 47-rename, 48-pages-find, 49-cak); copies of the second-run scripts as `old-*.cjs`.
- **Screenshots (deviceScaleFactor 1):** 01-… to 49-…, as named above.
- **PDFs:** build1.pdf (rendered as pdf1-1.png to pdf1-3.png); blank.pdf (rendered as blankpdf-1.png).
- **Logs:** 16-tex.log, 16-ff.log.
- **Inputs:** paper/, paper-noT1/, ward.zip, ward-noT1.zip, iclr-main.zip.
- **State:** state.json, state-co.json, project-url.txt, project-iclr-url.txt, blank-url.txt; source before each revert: before-revert-*.tex.

---

# Re-check detail (the tester's recheck.md)

## overleaf-power: re-check of second-run findings (6 Dec 2026, 13:28–14:12 UTC)

**Setup**

- **Instance:** http://localhost:3200 (`main` at 259d18d, PAGES on, fresh database).
- **Account:** `olp3-tomasz@example.org`; co-author `olp3-coauthor@example.org`.
- **Test paper:** the same as in both earlier runs: `paper/main.tex` and `refs.bib`, imported as `ward.zip`. It is a one-column `article` with T1 fontenc, amsthm, `align`, a footnote, a booktabs table, `\cite`/`\ref` and a `%` comment.
- **Other inputs:** the long paper is a ZIP copy of `corpus2/iclr-main` (6,492 lines). I also used a Blank Article (`blank-olp3`).

**How I checked**

- **Ground truth.** Every "what was saved" check reads the file from **Download Source ZIP** (`getsrc.cjs`), not from the editor's DOM.
- **Reverts.** Every test edit was reverted with `revert.cjs` (select all and paste the original, then check the ZIP). The last check reports "already original".
- **Build limit.** My many reverts pushed the paper past 60 builds an hour. From then on the app said honestly: "Automatic compiling is paused … builds are now 30 seconds apart. Compile now still works."

Scripts and screenshots are in this folder.

**Totals (31 findings):**

- **Fixed:** 15.
- **Still there:** 10.
- **Changed:** 6.

## First-run findings (as re-checked in the second run)

| #   | Finding                                                                            | Now                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Evidence                                                                                                     |
| --- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| B1  | Toolbar Citation/Reference went to the wrong place, and the view jumped to the top | **Changed.** The insert now lands at the caret: `mixing\cite{danezis2004}.` was right, and Ctrl+Alt+K opens the dialog with no scroll at all. The "jump to top" has a different cause: the Pages toolbar scrolls away with the paper. To press Citation, Reference or Equation you have to go back to the top of page 1 (scroll 1642 → 0). After the insert the view comes back near the caret, but not to the same place (1165, not 1642).                                                       | 12-cite.cjs output, 12-cite-dialog.png, 12-cite-inserted.png, 18d-eq.cjs output, 49-cak.cjs output           |
| B2  | Find/Replace in Source not literal                                                 | **Fixed (still).** `\newcommand`, `\ref{`, `Theorem~\ref{thm:bound}` and `$\adv$` all match. Replace all with `Thm.~\ref{thm:bound}\n` wrote those exact characters, and one undo restored the file exactly.                                                                                                                                                                                                                                                                                      | 06-find.cjs and 07-replace.cjs output                                                                        |
| B3  | "Matches the PDF" while the page is visibly wrong                                  | **Changed.** On my paper the badge is honest: "Approximate: 2 parts", and both parts are real. But it still doesn't list visible differences: the abstract's third line is crushed to zero word space ("perroundandcosts1.8×thebandwidth…"), and inline maths is 21% too large everywhere. On the Blank Article the badge says **"Matches the PDF"** while `n = 12` is visibly bigger than in the PDF (new finding NF2).                                                                          | 04-abstract-crop.png, 31-sizes.cjs output, 45-blank-page-method.png against 45-blank-pdf-method.png          |
| M1  | Typed LaTeX escaped silently                                                       | **Changed.** `\emph{really}`, `\textbf{twice}`, `Fig.~1` and `$x^2+y$` typed at speed are now all saved as LaTeX, and `\cite{` + key + Enter works. Two problems remain. Typing the closing brace, as `\cite{chaum1981}`, sends the rest of the sentence into the dialog's search box ("Nothing matches"). Esc then throws it away and leaves `\textbackslash{}cite` in the file (NF1). And `\begin{itemize}` typed in prose is saved as `\textbackslash{}begin\{itemize\}` with no notice (NF6). | 14-latex.cjs and 14b-latex.cjs output, 14-typed-crop.png, 14b-key-brace.png, 24-env.cjs output, 24-begin.png |
| M2  | Lines re-break, squeeze and clip when the build settles                            | **Fixed.** I typed a two-line sentence under each breaker. Settling took 16–18 s, and the line text and positions were identical before and after (1 px at most). Nothing was clipped.                                                                                                                                                                                                                                                                                                            | 16-tex.log, 16-ff.log, 16-_-typed.png, 16-_-settled.png                                                      |
| M3  | Blank Article overlaps                                                             | **Fixed (still).** The page is clean.                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 21-blank-top.png                                                                                             |
| M4  | Pages and Source disagree about the PDF                                            | **Fixed (still).** Both say "The PDF is up to date". N9 is a different contradiction and is still there.                                                                                                                                                                                                                                                                                                                                                                                          | 19-pdfbtn.cjs output                                                                                         |
| M5  | Accepting a completion leaves the caret inside `}`                                 | **Still there.** Accepting `\ref{sec:de…`, typing ` and~\cite{` and accepting `vand…` gave `\ref{sec:design and~\cite{vandenhooff2015.}}`. Ctrl+Enter then reported 5 errors.                                                                                                                                                                                                                                                                                                                     | 08-complete.cjs output, 08-built.png                                                                         |
| m1  | Ctrl+Alt+K does nothing in Pages                                                   | **Fixed.** It opens "Insert a citation", and the view no longer moves.                                                                                                                                                                                                                                                                                                                                                                                                                            | 49-cak.cjs output, 49-ctrl-alt-k.png                                                                         |
| m2  | `$` inside the maths box gets saved and breaks the build                           | **Fixed.** `k$ \geq 1` is refused in place: "Not saved. Your version isn't valid LaTeX: a $ inside it would end the formula early". ArrowRight won't leave the box, and Esc puts `$k$` back. Nothing invalid reached the file.                                                                                                                                                                                                                                                                    | 18b-math.cjs output, 18-math-edited.png                                                                      |
| m3  | Pagination differs from the PDF                                                    | **Fixed.** Page 2 opens with Table 1, as in the PDF. "3 Design" follows the table, and page 3 starts with "with a tighter analysis." exactly as in the PDF.                                                                                                                                                                                                                                                                                                                                       | 03-scroll-1.png, 03-scroll-2.png, pdf1-2.png, `pdftotext` of build1.pdf                                      |
| m4  | Stock Find panel; no project-wide search                                           | **Still there.** It is the light-grey CodeMirror panel in the dark theme, with no "n of m" count, and Ctrl+Shift+F does nothing.                                                                                                                                                                                                                                                                                                                                                                  | 06-find-crop.png, 06-find.cjs output                                                                         |
| m5  | Gutter error markers don't follow edits                                            | **Still there.** After two lines were added above them, the markers stayed on lines 57 and 65 and now underline `% b` and the definition's maths.                                                                                                                                                                                                                                                                                                                                                 | 10-follow.cjs output, 10-markers-after.png                                                                   |
| m6  | Logs opens a raw new tab                                                           | **Still there.** It has `target=_blank` and opens `/builds/…/log`.                                                                                                                                                                                                                                                                                                                                                                                                                                | 09-errors.cjs output, 09-logs-tab.png                                                                        |
| m7  | "van den Hooff" shown as "Hooff et al."                                            | **Still there,** in both the Source completion and the Pages citation dialog.                                                                                                                                                                                                                                                                                                                                                                                                                     | 08-complete.cjs output, 12-cite-dialog.png                                                                   |
| m8  | Raw `\sys` and bare keys in first-fit                                              | **Fixed / not seen.** Macros and citations are drawn as printed under both breakers. Right after `\newcommand{\sys}` is changed, the page shows `\sys` raw until the build: an honest state that settled to "Warden" within about 6 s.                                                                                                                                                                                                                                                            | 41-macro-change.cjs and 41b.cjs output                                                                       |
| p1  | Divider pill floats over the page                                                  | **Fixed (still fine).** Dragging and the arrow keys work, and the width survives reload (47.3).                                                                                                                                                                                                                                                                                                                                                                                                   | 11-synctex.cjs output, 11-divider.png                                                                        |
| p2  | Pages opens with the toolbar scrolled under the app bar                            | **Still there.** On open the editor section is at scrollTop 79, and the Pages button sits at y=16.5 under the 48 px header. Worse in practice: the toolbar is not sticky, so it is never on screen while you work (see B1 and NF7).                                                                                                                                                                                                                                                               | 03-look.cjs output, 03-open.png, 12-cite-inserted.png                                                        |
| p3  | Double space after the `%` comment line                                            | **Still there (cosmetic).** The page text reads "volume.␣␣We show in", and the gap is visibly wider than the PDF's.                                                                                                                                                                                                                                                                                                                                                                               | 30-p3.cjs output, 30-p3.png                                                                                  |

## Second-run new findings

| #   | Finding                                                                                                  | Now                                                                                                                                                                                                                                                                                                                                                                        | Evidence                                                                          |
| --- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| N1  | Clicks on squeezed lines landed on another line; a `\cite` was saved inside "analy\|sis" (blocker)       | **Fixed.** I clicked at the end of a phrase in 8 places, typed a marker, and read the ZIP. All 8 landed exactly where I clicked, including on the crushed abstract line (`per round\nandQ7`). The citation went after "Poisson mixing".                                                                                                                                    | 13-click.cjs output, 13-click-1.png to 13-click-8.png, 12-cite.cjs output         |
| N2  | T1 papers squeezed, with paragraph endings hidden                                                        | **Changed (mostly fixed).** The T1 paper is set in "PW Latin Modern" and every paragraph is whole. Only the abstract's third line is still crushed, because the oversized maths eats its room (NF2).                                                                                                                                                                       | 03-top.png, 03-look.cjs output (fonts, overflow), 04-abstract-crop.png            |
| N3  | `\ref` from the `\` list after Enter went into the previous paragraph                                    | **Fixed.** The result was `…50\% of them.\n\n\ref{sec:design} next.`, in its own paragraph.                                                                                                                                                                                                                                                                                | 24-env.cjs output, 24-ref-chosen.png                                              |
| N4  | 0.4–2.8 s per key on the long paper in Pages                                                             | **Fixed.** The ICLR copy (6,492 lines) now takes **30–120 ms** from key to paint in Pages, at the top or the middle, against 12–60 ms in Source. Nothing was lost.                                                                                                                                                                                                         | 26-long.cjs and 26-long-mid.cjs output                                            |
| N5  | A heading on a different page from the PDF, without notice                                               | **Fixed.** See m3.                                                                                                                                                                                                                                                                                                                                                         | 03-scroll-1.png, 03-scroll-2.png, pdf1-2.png                                      |
| N6  | After Esc on the PDF overlay, typing goes nowhere                                                        | **Fixed.** Focus goes back to the page, and "WY" landed at the caret (`Our contributions areWY:`). The overlay opened in 425 ms at the caret's paragraph, highlighted.                                                                                                                                                                                                     | 19-pdfbtn.cjs output, 19-pdf-overlay.png                                          |
| N7  | Arrows skip pictures, a valid proof edit is refused, and the status says "saved"                         | **Fixed.** ArrowRight stops at Theorem 1, then the Proof, then Lemma 2, and each one is announced. `\end{proof} % edited in pages` is accepted and saved. While the box is open the status says "1 edit not saved: your proof is not in the paper." One new nit: NF8.                                                                                                      | 28-picture.cjs output, 28-proof-edit.png                                          |
| N8  | Share dialog shows a red "NEXT_REDIRECT" after a successful invite                                       | **Still there.** The invite email went out and the co-author joined, but the dialog showed "NEXT_REDIRECT" and listed only me.                                                                                                                                                                                                                                             | 29-share.cjs output, 29-shared.png                                                |
| N9  | "Building…" and "The PDF is up to date." shown at once                                                   | **Still there.** I saw it after Ctrl+S in Pages, at settle under first-fit, and on the ICLR paper.                                                                                                                                                                                                                                                                         | 48-pages-find.cjs, 16-ff.log and 26-long.cjs output                               |
| N10 | Recompile does nothing when the PDF is up to date; options are thin                                      | **Changed.** Recompile now really rebuilds: it shows "Compiling…" for about 0.5 s, and "Last built" went from 01:56 PM to 01:57 PM. The options menu still has only "Compile automatically": no draft mode, no stop-on-first-error, no clear cache.                                                                                                                        | 31-options.cjs and 31b.cjs output, 31-compile-options.png                         |
| N11 | Source polish: PDF→code target at the bottom edge, Comment/Suggest bubble on double-click, no Find count | **Still there.** The bottom-edge landing now also happens for error links and the outline (NF10).                                                                                                                                                                                                                                                                          | 11-pdf-to-code.png, 11-code-to-pdf.png, 40-link-click.png, 26c-source-outline.png |
| N12 | Pages polish: Show-which panel, names, breaker shortcut, `%`, Reading-layout title                       | **Changed.** Mod+Alt+Shift+B now announces "Line breaking: first fit (as a browser breaks)." and "Line breaking: TeX (total fit, hyphenation).", and the Show-which names read well ("Metadata reveals more than…"). Still there: the panel stays pinned over the page while scrolling, the Reading-layout title is off-centre, and there is no "comment out" on the page. | 17b-shortcut.cjs output, 03-scroll-1.png, 28-reading.png                          |
