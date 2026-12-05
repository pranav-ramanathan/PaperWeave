The tester's harness refused writes to findings.md, so it returned this report as text. The coordinator saved it here unchanged.

# overleaf-power (Dr Tomasz Wieczorek): second G1 run on Pages and Source

**Verdict:** "I'd write my next paper in Source, and I now trust its Find/Replace. I still wouldn't write it in Pages. With T1 fontenc it hides the ends of my paragraphs and puts my clicks, and once a citation, in the wrong place."

**Run:** 5 Dec, 12:18–12:55 UTC, on http://localhost:3200 (59177f0, PAGES on).

- **Test paper:** my one-column `article` from the first run, re-imported as `ward.zip`. It uses T1 fontenc, amsthm, `align`, a footnote, a booktabs table, `\cite`/`\ref` and a `%` comment.
- **Same paper without T1** (`ward-noT1.zip`), imported to compare.
- **Blank Article** template.
- **Long paper:** a ZIP copy of `corpus2/iclr-main` (6,492 lines in one file).
- **Co-author** account invited to the no-T1 copy.
- **Cleanup:** every test edit was reverted, and the files match the originals.

**Files:** `recheck.md` and `journey.md` are in my folder. The harness refused `findings.md`, so its full content is below.

---

## Re-check of first-run findings

| #   | Finding                                                    | Now                                                                                                                                                                                                                                                                                                                          | Evidence                                                                       |
| --- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| B1  | Toolbar Citation/Reference went to the top of the abstract | **Changed (mostly fixed).** Inserts now go at the caret, focus comes back, and the next `.` lands right. Two problems remain: the view still jumps to the top of page 1 whenever the Citation, Reference or Equation dialog opens (also via Ctrl+Alt+K), and on squeezed lines the caret isn't where I clicked (N1).         | 12-cite-dialog.png, 12-cite-inserted.png, 14-ctrl-alt-k.png, 18-eq-toolbar.png |
| B2  | Find/Replace not literal                                   | **Fixed.** `\newcommand`, `\ref{`, `Theorem~\ref{thm:bound}` and `$\adv$` all match. Replace all with `Thm.~\ref{thm:bound}\n` wrote exactly those characters, and one undo restored the file byte for byte.                                                                                                                 | 06-find.cjs and 07-replace.cjs output, 06-find-newcommand.png                  |
| B3  | "Matches the PDF" while visibly wrong                      | **Changed.** The badge is now an honest "Approximate: 8 parts… Show which", and theorem, proof, definition, footnote and table are PDF pictures with no overlaps. But the abstract is still clipped, three paragraphs lose their endings on screen, and "3 Design" sits on the wrong page. None of these is listed (N2, N5). | 03-top.png, 05-at1.png, 05-at2.png, pdf1-2.png                                 |
| M1  | Typed LaTeX escaped                                        | **Changed.** `$x^2+y$` becomes maths, and `\ci` offers `\cite`. But if you type straight on without picking from the list, `~\cite{danezis2004}` is saved as `\textasciitilde{}\textbackslash{}cite\{danezis2004\}`. The same happens to `\emph{}`, `\textbf{}` and `\begin{itemize}`, and `~` is always escaped.            | 14-latex.cjs and 24-env.cjs output, 14-settled.png, 24-typed.png               |
| M2  | Lines re-break, squeeze and clip on settle                 | **Still there,** under both breakers. After about 17–19 s every line re-broke, the paragraph moved 26 px, and lines overran the margin (x=1322 against 1309) and were clipped ("may als").                                                                                                                                   | 16-breakers.cjs output, 16-tex-typed.png, 16-tex-settled.png                   |
| M3  | Blank Article overlaps                                     | **Fixed.**                                                                                                                                                                                                                                                                                                                   | 21-blank-top.png                                                               |
| M4  | Pages and Source disagree about the PDF                    | **Fixed.** Both say "The PDF is up to date".                                                                                                                                                                                                                                                                                 | 19-pdfbtn.cjs output                                                           |
| M5  | Completion leaves the caret inside the `}`                 | **Still there.** The result was `\ref{sec:design and~\cite{vandenhooff2015.}}`, and the build gave 5 errors.                                                                                                                                                                                                                 | 08-complete.cjs output, 09-broken.png                                          |
| m1  | Ctrl+Alt+K does nothing in Pages                           | **Fixed.** It opens the citation dialog, but the view jumps to the top.                                                                                                                                                                                                                                                      | 14-ctrl-alt-k.png                                                              |
| m2  | `$` inside the maths box; End leaves the maths             | **Changed.** It now warns "Not valid LaTeX yet", but still saves `$k$ \geq 1`, which breaks the build.                                                                                                                                                                                                                       | 18-math-edited.png                                                             |
| m3  | Pagination and page numbers differ from the PDF            | **Changed.** Page numbers are at the foot now. Pagination still differs: "3 Design" ends page 1, and page 2 opens with a blank band where the PDF has the table.                                                                                                                                                             | 05-at1.png, pdf1-2.png                                                         |
| m4  | Stock Find panel; no project-wide search                   | **Still there.** No "n of m" count, and Ctrl+Shift+F does nothing.                                                                                                                                                                                                                                                           | 06-find-newcommand.png                                                         |
| m5  | Gutter markers don't follow edits                          | **Still there.** The markers stay on lines 57/65 and now underline `% b`.                                                                                                                                                                                                                                                    | 10-follow.cjs output, 10-markers-after.png                                     |
| m6  | Logs opens a raw new tab                                   | **Still there.**                                                                                                                                                                                                                                                                                                             | 09-errors.cjs output, 09-logs-tab.png                                          |
| m7  | "Hooff et al."                                             | **Still there,** in both the Source completion and the Pages dialog.                                                                                                                                                                                                                                                         | 08-complete.cjs output, 12-cite-dialog.png                                     |
| m8  | Raw `\sys` and bare keys in first-fit                      | **Not seen** this run.                                                                                                                                                                                                                                                                                                       | 03-top.png                                                                     |
| p1  | Divider pill floats over the page                          | **Changed (fine).** The pill sits on the divider. Drag and arrow keys work, and the width persists after reload.                                                                                                                                                                                                             | 04-source.png, 11-divider.png                                                  |
| p2  | Toolbar half scrolled off on open                          | **Still there, slightly worse.** The editor opens scrolled 78 px, so the whole toolbar is hidden under the 48 px app bar.                                                                                                                                                                                                    | 15-toolbar.cjs output                                                          |
| p3  | Double space after a `%` comment line                      | **Still there.**                                                                                                                                                                                                                                                                                                             | 03-top.png, 17-breakers-compare.png                                            |

---

## The five G1 questions

1. **Feel.** Closer than last time. On a paper without T1, plain prose does feel like writing on the PDF, and the PDF pictures end the overlaps.
   - What breaks the spell:
     - With T1, lines are crushed and clipped, and clicks land on the wrong line.
     - Every line jumps when the build settles.
     - The view leaps to the title whenever a dialog opens.
     - LaTeX typed at speed (`~`, `\cite{}`, `\emph{}`) is saved as escaped text.
   - It feels like a visual editor that tolerates LaTeX, not like writing LaTeX on paper.
2. **Breakers.**
   - **While typing:** tex is better. It hyphenates like the PDF ("be-tween"), while first-fit leaves wider gaps. In my test paragraph both gave identical lines.
   - **On settle:** both jump the same way after about 17–19 s. Every line re-breaks, the paragraph moves 26 px, and with T1 the lines are crushed and clipped.
   - **D1:** keep tex as the default. The settle jump is the real problem.
3. **Source.** Mostly Overleaf.
   - **On a par:**
     - file tree and root badge;
     - a remembered, draggable divider;
     - Ctrl+Enter / Ctrl+S builds in about 4.6 s;
     - a `file:line` problem list with gutter markers;
     - the last good PDF kept and labelled as older than your edits;
     - word-level PDF→code and line-highlight code→PDF double-click;
     - literal Find/Replace.
   - **Missing:**
     - Completion leaves the caret inside the braces.
     - Markers don't follow edits.
     - Logs opens a raw tab.
     - There's no project-wide search, and Find has no match count.
     - Recompile does nothing when the PDF is up to date.
     - The Recompile options have no draft mode or stop-on-error.
4. **The PDF button.** Yes. It opens in about 0.2 s at the caret's paragraph, highlighted, with an honest "Approximate: 8 parts". It's a modal, so no side by side. After Esc, keystrokes are dropped (N6).
5. **Trust.**
   - **Wrong text saved:** a citation inside "analysis" (N1), escaped `~\cite{}`, and `$k$ \geq 1`.
   - **Surprising caret:** clicks landed on a different line, and `\ref` from the `\` list went into the previous paragraph (N3).
   - **Page disagrees with the PDF silently:** hidden sentence endings with T1, "3 Design" on the wrong page, and a clipped Design paragraph missing from "Show which".
   - The badge no longer claims "Matches" falsely.
   - Co-editing the same sentence (owner in Source, co-author in Pages) merged both edits with nothing lost.

---

## New findings (full content of findings.md), ranked by severity

### N1. Clicking on a squeezed line puts the caret on a different line, and a citation was saved inside a word — blocker

**Why it matters:** "My source now says `analy\cite{danezis2004}.sis`. I only found out from the diff."

**Steps:**

1. Open the T1 paper in Pages after the build.
2. Click just after "uses Poisson mixing" in the squeezed Related work paragraph.
3. Click Citation, type "danez", press Enter.

**Expected:** `…Poisson mixing\cite{danezis2004}. Our schedule…`

**Actual:** `…but with a tighter analy\cite{danezis2004}.sis.`

**Repeat check:** I clicked after a word in four paragraphs and typed Q each time. Two of the four landed elsewhere: "analyQsis" and "after Q50 rounds". The clicks on normal, unsqueezed lines were correct.

**Evidence:** 12-cite.cjs and 13-click.cjs output, 12-cite-inserted.png, 13-click-2.png, 13-click-3.png.

**Suggestions:**

- Hit-test against the glyphs as they are drawn.
- Until a line is drawn faithfully, use the first click only to make the paragraph live, and place the caret on the second.
- Add a test: clicking at word _n_ puts the caret by word _n_ in the source.

### N2. With `\usepackage[T1]{fontenc}`, paragraphs are squeezed and their endings hidden — major

**Why it matters:** "Every paper I write has T1. The page hides half a sentence, and all it says is 'some fonts are drawn in stand-ins'."

**What happens:**

- Lines are crushed together, and paragraph boxes are shorter than their text (scrollHeight 106 against height 66).
- Cut off on screen:
  - the abstract ("who talks to w");
  - "Table 1 compares Ward / with two baselines. We ran each configuration five" ends there;
  - "…51% against Ward" is missing the rest of its sentence;
  - "…padding, bu" is cut at the right edge.
- The same paper without T1 is set in Latin Modern with every word visible.

**Evidence:** 03-top.png, 05-at2.png and probe2.cjs output (with T1), against 23-noT1-at2.png (without T1) and pdf1-2.png (the PDF).

**Suggestions:**

- Serve the T1 Latin Modern / cm-super faces, or map T1 to LM.
- Never give a paragraph a fixed height smaller than its content.
- With a stand-in font, fall back to live lines instead of forcing the PDF's line breaks.

### N3. A `\ref` chosen from the `\` list right after Enter goes to the end of the previous paragraph — major

**Steps:**

1. At the end of a paragraph, press Enter.
2. Type `\ref` and press Enter on the offered item. A dialog opens.
3. Pick `sec:design`, then type " next."

**Expected:** a new paragraph starting with `\ref{sec:design} next.`

**Actual:** the source reads `…TODO cite\ref{sec:design} next.…`, joined to the previous paragraph. The paragraph break ended up below it as four newlines.

**Evidence:** 24-ref-popup.png (the new paragraph visible before the dialog), 24-typed.png, 24-env.cjs output.

**Suggestions:**

- Keep the caret, including an empty new paragraph, across the hand-off to the dialog.
- Better: complete labels inline in the `\` list, as Source already does.

### N4. Typing in Pages lags 0.4–2.8 s per key on a long one-column paper — major

**Steps:** open the ICLR ZIP copy (540 kB `main.tex`) in Pages, click into the abstract and type "quickly".

**Measured, per key:**

- **Pages:** 901, 576, 358, 2692, 2833, 1207 and 683 ms.
- **Source:** 90, 36, 33, 31, 39, 29 and 37 ms.

**Data:** nothing was lost; the source was identical after deleting the text.

**Note:** the paper uses a custom class, which is outside M1, but long single-file articles are not.

**Evidence:** 26-long.cjs and 27-iclr-check.cjs output, 25-import-iclr.png.

**Suggestions:**

- Limit the work done per keystroke to the paragraph being edited.
- Add a latency benchmark on a 500 kB file.

### N5. The page puts a heading on a different page from the PDF and doesn't say so — major

**What happens:**

- In Pages, page 1 ends with "3 Design". In the PDF it opens page 2, after Table 1.
- Pages page 2 starts with a blank band (the table's place), then the Design paragraph, clipped on the right ("replac", "the nu").
- The table picture is drawn again after Section 4.
- Neither the heading nor the Design paragraph is in "Show which".

**Evidence:** 05-at1.png, 05-at2.png, pdf1-1.png, pdf1-2.png, 03-show-which.png.

**Suggestions:**

- Compare every block, headings included, against SyncTeX.
- Draw each float once, at the PDF's place, with an anchor mark at its source position.

### N6. After Esc closes the PDF overlay, typing goes nowhere — minor

**What happens:** focus goes to `<body>`, so a typed W and a later Y were silently dropped. Neither reached the source.

**Evidence:** 19-pdfbtn.cjs output.

**Suggestion:** on close, return focus and the selection to the text.

### N7. Picture blocks: arrows skip the theorem, a valid edit is refused, and the status says "saved" — minor

**What happens:**

1. ArrowRight from the end of "…channel is closed." skips Theorem 1 and selects the Proof.
2. Enter opens the proof's LaTeX.
3. `\end{proof} % edited in pages` is refused: "This cannot stand alone: a brace or an environment that does not close". That's valid LaTeX.
4. Esc doesn't close the box.
5. The status line says "All edits saved." while the box still holds an unsaved edit.

**Evidence:** 28-picture-selected.png, 28-picture-after.png, 28-reading.png.

**Suggestions:**

- Make every picture an arrow-key stop.
- Ignore trailing comments in the "stands alone" check.
- Show "1 edit not saved" while an edit is refused.

### N8. The Share dialog shows a red "NEXT_REDIRECT" after a successful invite — minor

**What happens:** the email went out and the co-author joined, but the dialog:

- showed a red error, "NEXT_REDIRECT";
- kept the address in the field;
- listed no pending invite.

**Evidence:** 29-shared-crop.png, 29-share.cjs output.

**Suggestion:** treat the redirect as success, list the pending invite and clear the field.

### N9. "Building…" and "The PDF is up to date." shown at the same time — minor

**Where:** on the ICLR paper for minutes, and briefly on the Ward paper at settle.

**Evidence:** 27-iclr-check.cjs and 16-breakers.cjs output.

**Suggestion:** show one state, e.g. "Building… (PDF shown is from hh:mm)".

### N10. Recompile does nothing when the PDF is up to date, and the options are thin — minor

**What happens:**

- Five clicks on Recompile gave no feedback, and "Last built 12:31" didn't change.
- The options menu has only "Compile automatically" — no draft mode, "Stop on first error", clear cache, or compiler choice.

**Evidence:** 31-options.cjs output, 31-compile-options.png.

**Suggestions:**

- Always rebuild, or say "Already up to date; rebuild from scratch?".
- Add draft mode and a clear-cache option.

### N11. Source polish — polish

**What happens:**

- PDF→code puts the target line at the editor's bottom edge instead of centring it.
- A Comment/Suggest bubble pops up on every double-click in the code.
- Find shows no match count.

**Evidence:** 11-pdf-to-code.png, 06-find-newcommand.png.

**Suggestions:**

- Centre the target line.
- Show the bubble only on a deliberate selection.
- Add an "n of m" count to Find.

### N12. Pages polish — polish

**What happens:**

- The "Show which" panel stays pinned over the page while scrolling.
- It names paragraphs with the macros dropped: "Table compares with two…", "closes the volume channel…".
- Mod+Alt+Shift+B (breaker switch) gives no feedback.
- `%` typed on the page becomes `\%`, which is right, but there's no way to write a comment from Pages.
- In Reading layout the title is off-centre.

**Evidence:** 03-scroll-1.png, 17-breaker-mode.cjs output, 24-env.cjs output, 28-reading.png.

**Suggestions:**

- Dock the "Show which" panel or close it on scroll.
- Name paragraphs from the PDF's text.
- Announce which breaker is active after the shortcut.
- Offer "Comment out" on a selection.

### What works well

- Literal Find/Replace, with an exact undo.
- SyncTeX double-click both ways.
- Builds of about 4.6 s, with an honest failed-build state.
- A remembered divider.
- `$…$` and the `\` command list on the page.
- PDF pictures for theorems, proofs, footnotes and tables.
- A clean Blank Article.
- A fast, honest PDF overlay.
- Co-editing across Source and Pages with nothing lost.

---

## Journey (Tomasz's voice, short)

- **12:18** "The page looks far better: real cut-outs for my theorem and table, and a badge that finally admits it's approximate. Then I read my abstract: 'who talks to w…', cut off."
- **12:22** "Source: `\newcommand` finds five hits, and Replace all with backslashes is exact. Yesterday's blocker is gone. Completion still traps me inside `}`, and the markers stay on stale lines."
- **12:25** "In Pages I clicked after 'Poisson mixing' and the citation went into 'analy|sis'. Two of four clicks missed, all on squeezed lines."
- **12:27** "I type `~\cite{key}` without looking. It's saved escaped."
- **12:29** "Both breakers re-break every line about 18 s later."
- **12:31** "Removed T1, and everything is drawn whole. So my standard preamble line is what breaks the page."
- **12:36** "The 6,500-line paper takes seconds per keystroke in Pages, 35 ms in Source."
- **12:40** "The PDF button is quick and honest, but Esc ate my next keystrokes."
- **12:47** "Co-editing merged cleanly, even though the Share dialog shouted NEXT_REDIRECT at me."
- **Verdict:** "Next paper in Pages? No, not until T1 papers are drawn whole and clicks land where I click. In Source, yes."

---

## Files

All in `/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/overleaf-power/`.

- **Reports:** recheck.md, journey.md. findings.md was refused by the harness; its content is above.
- **Scripts:**
  - lib.cjs, revert.cjs, fetch-pdf.cjs, probe.cjs, probe2.cjs;
  - 01-signin.cjs, 02-import.cjs, 03-look.cjs, 04-source.cjs, 05-pages.cjs, 06-find.cjs, 07-replace.cjs, 08-complete.cjs, 09-errors.cjs, 10-follow.cjs;
  - 11-synctex.cjs, 12-cite.cjs, 13-click.cjs, 14-latex.cjs, 15-toolbar.cjs, 16-breakers.cjs, 17-breaker-mode.cjs, 18-math.cjs, 19-pdfbtn.cjs, 20-blank.cjs;
  - 21-blank.cjs, 22-import-noT1.cjs, 23-noT1.cjs, 24-env.cjs, 25-import-iclr.cjs, 26-long.cjs, 27-iclr-check.cjs, 28-picture.cjs, 29-share.cjs, 30-coedit.cjs, 31-options.cjs.
- **Screenshots:**
  - 01-dashboard.png, 02-import.png;
  - 03-top.png, 03-show-which.png, 03-scroll-1.png to 03-scroll-5.png;
  - 04-source.png, 05-at0.png to 05-at4.png;
  - 06-find-open.png, 06-find-newcommand.png, 06-find-crop.png, 06-ctrl-shift-f.png, 07-replaced.png;
  - 08-ref-popup.png, 08-cite-popup.png, 08-begin.png, 08-built.png;
  - 09-broken.png, 09-diagnostics.png, 09-logs-tab.png;
  - 10-markers-before.png, 10-markers-after.png, 10-pages-broken.png, 10-reverted.png;
  - 11-pdf-to-code.png, 11-code-to-pdf.png, 11-divider.png;
  - 12-cite-dialog.png, 12-cite-inserted.png, 13-click-1.png to 13-click-4.png;
  - 14-backslash-ci.png, 14-cite-brace.png, 14-typed.png, 14-ctrl-alt-k.png, 14-settled.png, 15-open-toolbar.png;
  - 16-tex-midtype.png, 16-tex-typed.png, 16-tex-settled.png, 16-first-fit-midtype.png, 16-first-fit-typed.png, 16-first-fit-settled.png;
  - 17-tex-live.png, 17-first-fit-live.png, 17-breakers-compare.png, 17-after-shortcut.png;
  - 18-math-open.png, 18-math-edited.png, 18-eq-toolbar.png, 18-eq-done.png;
  - 19-pdf-overlay.png, 19-pdf-overlay-scrolled.png, 19-source-after-Y.png;
  - 20-new-dialog.png, 21-blank-top.png, 21-blank-2.png, 23-noT1-at0.png to 23-noT1-at3.png;
  - 24-ref-popup.png, 24-ref-chosen.png, 24-typed.png, 25-import-iclr.png, 26-middle.png, 26-source.png;
  - 28-picture-selected.png, 28-picture-open.png, 28-picture-after.png, 28-reading.png;
  - 29-share.png, 29-shared.png, 29-shared-crop.png, 30-owner.png, 30-coauthor.png;
  - 31-compile-options.png, 31-recompile-hammer.png.
- **The PDF:** build1.pdf, rendered as pdf1-1.png to pdf1-3.png.
- **Inputs:** paper/, paper-noT1/, ward.zip, ward-noT1.zip, iclr-main.zip.
- **State:** state.json, state-co.json, project-url.txt, project-noT1-url.txt, project-iclr-url.txt, blank-url.txt.
- **Source before each revert:** before-revert-\*.tex (9 files).
