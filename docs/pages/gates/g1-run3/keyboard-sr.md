The tester's harness refused writes to report.md, so it returned this report as text. The coordinator saved it here unchanged; the tester's own recheck.md follows it.

# keyboard-sr (Dr Leila Haddad): third G1 run on Pages

## Verdict

**Close, and clearly better than "almost".**

- The caret now stays in the paper at every zoom.
- Every picture is one stop that says what it is; Enter opens its LaTeX at the start, and Escape puts me after it.
- The `\` list and `$…$` behave.

**Three things still stop me:**

- When I leave a table or figure I edited, I'm told someone else changed it and my typing was "not applied", and then that it was saved.
- End on a hyphenated line puts my words inside another word.
- At 400% the PDF check shows no PDF at all.

**Second run:** "almost": prose yes, but not in reading layout or near tables.

**Setup.**

- Instance: `main` at 259d18d, PAGES on, 6 Dec, about 13:30–14:40. There were no outages.
- Paper: a fresh keyboard-only import of `fixtures/article-basic`, plus a theorem and a figure (`leila3.zip`).
- Account: `kbd3-leila-13185@example.org`.
- Input: reduced motion, dark theme first.
- Viewports: 640×400 (200%), 1280×800, and 320×200 light (400%).
- "Ears": the aria snapshot plus a live-region and focus recorder (`drv.cjs`). There were no console errors.

## Re-check

Full table in `recheck.md`.

| Result        | Count | Items                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed         | 7     | The caret no longer falls off the ends in reading layout (R3); the caret is kept on Tab round trips (R11); Escape from an edited picture (N1); table Enter and arrows (N2); pictures announce themselves (N3); the `\` list (N5); the skip link and Escape from the toolbar (N8)                                                                                                                                                                                    |
| Still there   | 15    | Wide ties (R5); Outline does nothing (R13); every state said twice (R14); Show in PDF shows nothing (R15); `aria-pressed` (R16); stale banner (R17a); leaving a formula is silent (R17b); the equation preview is a Tab stop (R17c); the citation finder count (R17d); forced-colour white boxes (R17e); the import file name (R17f); focus to BODY at sign-in (R17g); Find (N4); Backspace deletes a formula silently (N7); the error jump lands at column 0 (N9c) |
| Changed       | 4     | Picture names (hint fixed, artefacts "Pregui¸ ca" and "Pro- ceedings" remain) (R6); invisible atoms are skipped but `#` buttons are still clipped and the Abstract atom is still a silent stop (R10); page-jump wart (R12); 400% boxes wrap and open in view, but statuses cover the caret (N6)                                                                                                                                                                     |
| Not re-tested | 1     | The "Show which" wording (N9a): I couldn't reach the list by keyboard                                                                                                                                                                                                                                                                                                                                                                                               |

## The five G1 questions

**1. Feel.** Much closer to writing on the paper.

- I can now walk the whole paper with arrows and hear every block, including the pictures, with "Enter to edit its LaTeX".
- Prose, `$…$`, `\method`, `\textbf{` and pasted references all came out right.
- The spell broke four times:
  - Leaving a table I'd just edited told me it was "not applied" (F1).
  - End dropped my sentence inside "dura|bility" (F2).
  - I couldn't type my way out of an emphasis at the end of a paragraph (F5).
  - Find still can't find "40 ms" (N4).

**2. Breakers.** I typed the same 35-word sentence under each policy and sampled the line ends after every word.

- **tex:** steady while typing. When the build settled, two lines re-broke and "machine" was hyphenated ("ma | reached | predictable.").
- **first-fit:** steady while typing. When the build settled, one line moved ("had" → "reached").
- The switch (Ctrl+Alt+Shift+B) is announced well ("Line breaking: first fit (as a browser breaks)." / "Line breaking: TeX (total fit, hyphenation).").
- By ear both are the same, and nothing moved under reduced motion.
- I'd keep **tex as the default (D1)**. The hyphenated words that trouble me (F2) come from the PDF's own lines once a page settles, under either policy. The breaker doesn't fix that; exposing whole words would.

**3. Source.** Yes, it's Overleaf-like and usable by keys.

- Mod+Shift+L keeps my place both ways.
- Ctrl+S compiles, and "The latest build failed." is announced.
- "Build diagnostics: 1 error" is 4 Tabs from the code. Its entry ("main.tex:28") is 8 more Tabs on, behind the PDF toolbar, and it lands on the right line but at column 0.
- The divider is a named separator Tab stop.

**4. The PDF button.**

- **At full width, yes.** It's 5 keys from the text (Shift+Tab ×2, Right ×2, Enter). Focus goes to Close, it says "The page matches this PDF", it highlights my line, and Escape returns me to the same caret place.
- **At my zoom, no.**
  - In reading layout the dialog's status says "Reading layout: the text in one column…" instead of whether the page matches.
  - At 400% the PDF area is 2 px tall, so I see no PDF (F3).

**5. Trust.**

- **Lost text:** none. Every edit I made was in the source, and the page never said "Matches" when it didn't.
- **Wrong text saved:** once. End on a hyphenated line put "We use \method{} as the name." inside "durability" (F2).
- **Contradictions:** I was told twice in one breath that my table edit was "not applied" and "saved" (F1).
- **Surprising caret:** after closing the PDF overlay, the caret was below the screen (F4). PageDown in page layout jumped over half a page of text without saying so (F6).

## New findings, ranked

### F1. MAJOR: leaving an edited table or figure says "changed by someone else… not applied", then "saved"

_"I'm alone in the paper. You tell me my row was not applied, so I type it again, and now I have two rows."_

- **Steps** (1280 or 640, nobody else in the paper):
  1. Arrow to Table 1, press Enter, add the row `5 & 19 & 61 \\`, press Escape.
  2. Do the same with Figure 1, adding one space.
- **Expected:** "Table 1 saved."
- **Actual:**
  - Every time (3 tables and 1 figure), Escape announces: "This block was changed by someone else while it was open. What you type is not applied over it. / The PDF is behind the text. / Table 1 saved. Its picture is redrawn after the next build. / …"
  - The edit _is_ saved: the source has the new row.
  - The theorem box did not do this (2 of 2).
  - While typing in the box, the status also says "1 edit not saved: your table is not in the paper."
- **Evidence:** live-region log; 09-table-row-added.png, 10-table-escape.png; the source after the edit has `5 & 19 & 61 \\` and `9 & 30 & 95 \\`.
- **Suggestion:**
  - Compare the open box against the block's _source_, not against its redrawn picture or build state. A float that is redrawn by the build is not a co-author's change.
  - Only say "not applied" when nothing was written, and never in the same breath as "saved".
  - While editing, say "Editing Table 1; your changes apply when you leave the box" instead of "not saved".

### F2. MAJOR: End on a hyphenated line puts the caret inside the word, and what I type splits it

_"I pressed End to add a sentence. My screen reader read the line as ending in 'dura'. I typed, and the paper now says 'dura We use Weave as the name.bility.'"_

- **Steps:** at 1280, put the caret on "…a short paragraph about dura-" (the PDF hyphenates "durability"), press End, and type " We use \method as the name."
- **Expected:** the caret at the end of the word, or a warning that the line ends inside a word.
- **Actual:**
  - The source is `…about dura We use \method{} as the name.bility.`
  - The accessible text has no hyphen anywhere. Line by line I hear "and no ac", then "knowledged edit is lost."; "quiet ma", then "chine, and…".
  - A sighted user sees the drawn hyphen; I can't.
- **Evidence:** 19-method-in-word.png, 14-home-end-hyphen.png (End then "Z" gives "acZknowledged"). Undo repaired it.
- **Suggestion:**
  - On a line that ends in a discretionary hyphen, have End go to the end of the whole word, or say "end of line, inside 'acknowledged'".
  - Put a soft hyphen (or an `aria-hidden` fragment plus the whole word) in the accessible text, so line reading says "acknowledged".

### F3. MAJOR: at my zoom the PDF check doesn't answer, and at 400% it shows no PDF

_"The PDF button is my favourite feature, and at my zoom it can't answer the one question."_

- **Steps:** at 640×400 and 320×200, Shift+Tab ×2, Right ×2, Enter on PDF.
- **Actual:**
  - At both sizes the status reads "Reading layout: the text in one column, not laid out as the PDF's pages." instead of "The page matches this PDF".
  - At 320×200, the header fills the 168 px dialog. The "Pages of the PDF" region is 2 px tall (scrollHeight 1096), so no page is visible, and ArrowDown doesn't scroll the dialog.
- **Evidence:** 34-200pct-pdf.png, 32-400pct-pdf.png, 33-400pct-pdf-region.png, 35-400pct-pdf-arrowdown.png.
- **Suggestion:**
  - Keep the match answer in the overlay in every layout.
  - At small heights, give the PDF region a minimum height, or make the whole dialog scroll, and shorten the header.

### F4. MINOR: when focus comes back to the text, the caret is often off screen

_"With my residual vision I look for the caret after a dialog, and it isn't there."_

- **At 1280:** after closing the PDF overlay, the caret is at y=943 in an 800 px window, and the view stays at the title (23-after-pdf-esc.png).
- **At 400%:**
  - After the PDF overlay, the caret is at y=1556 in a 200 px window.
  - After Escape from the table box, the caret line is at y=9, under the two sticky statuses (31-400pct-after-esc.png).
  - After "Skip to the text", the caret is at y=235 in a 200 px window.
- **Also:** the visible announcement banner lingers ("End of paper" for 8 s or more, covering a line, 07-after-8s.png).
- **Suggestion:** scroll the caret into view below the sticky bars after every focus return (use scroll-padding). Fade the visible banner after a few seconds, while the live region keeps its text.

### F5. MINOR: an emphasis at the end of a paragraph can't be left from the keyboard

_"Everything after my emphasised word stayed emphasised, and the arrow key threw me into the references."_

- **Steps:** at the end of the last paragraph, type `\emph{fast`. Then:
  1. Press ArrowRight. It leaves the paragraph and selects the References picture; typing there is refused.
  2. Press Ctrl+I. It says "Emphasis needs a selection inside one block."
  3. Type " and more". It is emphasised (`<em>fast and more</em>`).
- **What works:** only typing `}` exits, and it says nothing.
- **Suggestion:**
  - At the end of a mark, let ArrowRight step out of the mark first and say "end of emphasis".
  - Let Ctrl+I with no selection toggle emphasis for what is typed next.
  - Say "\emph ended" on `}`.

### F6. MINOR: PageDown in page layout jumps a whole paper page and skips text, silently

- **Steps:** at 1280×800 (a 751 px view), Ctrl+Home, then PageDown.
- **Actual:**
  - scrollTop goes 570 → 1781 (1211 px), and the caret goes from the abstract to "Latency grows…" near the end of page 2.
  - Method, the theorem, the figure and Setup never reach the screen.
  - No "Page 2 of 2" is said (Ctrl+Alt+Down does say it).
- **Suggestion:** move by one screen, and say the page number when the page changes.

### F7. MINOR: opening a picture's LaTeX makes the match status flip, and pending edits sound like failures

- **Actual:**
  - Just opening an unchanged figure or theorem box announces "Approximate: 7–8 parts of this page aren't drawn as in the PDF yet". Closing it announces "Matches the PDF".
  - While typing, the save line says "1 edit not saved: your theorem is not in the paper."
- **Suggestion:** don't count an open box as a difference. Say "Editing; applies when you leave the box".

### F8. MINOR: undo, redo and whole-formula deletes are silent

- **Undo:** four Ctrl+Z presses each said only "Saving your edits… / All edits saved."
- **Backspace:** one Backspace removed formula `p` (N7) with the same words.
- **Suggestion:** say "Undid typing", "Formula p deleted", and so on.

### F9. POLISH

- **Display equations:** arriving on one is silent; its group is named only "equation". Speak it the way the pictures are spoken.
- **Page jumps in reading layout:** Ctrl+Alt+Down is a silent no-op. Say so, or jump by the PDF's page breaks.
- **The Tab order out of the text:** it runs through the `#` label buttons, the equation preview and the "Bibliography style" button before BODY.
- **`\textbf{` completion:** typing the command announces five list states in a row.
- **The diagnostics entry:** it isn't next to its button in the Tab order.

## Journey (Leila)

- **Sign-in.** It took two Tabs. "Check your email" was spoken, and then my focus fell to nothing again.
- **Import.** It was 8 Tabs away, and the dialog still doesn't name my file.
- **The skip link.** It now lands me in the abstract, ready to type.
- **Walking the paper.** I walked it with Down at my zoom.
  - Every heading, every line, and then "Theorem 1… picture from the PDF. Enter to edit its LaTeX."
  - Then the figure, the table, and the references.
  - At the end it said "End of paper" and kept my keys. When I typed on the references it told me to press Enter.
- **The table.** Enter opened its LaTeX at the top, I added a row and pressed Escape. I was right after the table, but I was told someone else had changed it and my edit was "not applied". Then: "Table 1 saved." I checked in Source and the row was there. I nearly typed it again.
- **Commands.** `$` maths, `\method`, `\textbf{bold}` and a pasted reference all worked, and each was announced.
- **End.** I pressed End to add a sentence. The line ended in "dura", the paper's hyphenation, which I can't hear. My sentence went inside "durability". Undo saved me, but silently.
- **Emphasis.** At the end of a paragraph I couldn't leave `\emph{` with the arrow key; I found `}` by guessing.
- **The PDF check.** At full width it's still the best part. At 400% I saw a title and a 2 px strip.
- **Breakers.** Both were calm while I typed; tex re-broke two lines when the build settled, first-fit one. I'd keep tex.

## One-line verdict

Yes for prose and maths in Pages, at full width and nearly at my zoom, but not with tables or figures until leaving their LaTeX stops saying my edit was refused, and not until End respects whole words.

## Files

All in this folder.

- **Report:** `recheck.md` and this `report.md`.
- **Scripts:** `drv.cjs` (the keyboard-only browser with a live-region and focus recorder); `do.cjs`, `lh.cjs`, `lines.cjs`, `step.cjs`, `goto.cjs`, `totext.cjs` (keyboard helpers); `breaker.cjs` (the breaker typing test); `drv.log`.
- **Data:** `leila3.zip` and `paper/` (the imported paper); `state.json`; `04-editor-snapshot-640.txt`, `13-tree-1280.txt` (accessibility trees); `walk-down-640.txt`; `42-final-pages-text.txt`, `42-final-source-visible.tex`.
- **Screenshots** (deviceScaleFactor 1): 01–41 as cited above, plus tex-typed, tex-settled, first-fit-typed and first-fit-settled. A stray 39-where.png can be ignored.

**Left in the paper (test content, all saved):** table rows `5 & 19 & 61` and `9 & 30 & 95`; " (see below) after one round trip" in the theorem; " It is short.", " Retries add little. The \zq works and _fast_ too. Use \zq or **bold** text."; the two "Under the tex/first-fit policy…" paragraphs and " See Section 3."

---

# Re-check detail (the tester's recheck.md)

## keyboard-sr (Dr Leila Haddad): re-check of second-run findings

**Setup**

- Instance: `main` at 259d18d, PAGES on, 6 Dec 2026, from about 13:30 to 14:40. The app answered throughout.
- Paper: a fresh keyboard-only import of `fixtures/article-basic`, with a theorem (amsthm) and a figure added so that every kind of picture is present (`leila3.zip`, project `985e5325-7714-4c59-95e0-a40d13fea779`).
- Account: `kbd3-leila-13185@example.org`.
- Input: keyboard only, `prefers-reduced-motion: reduce`, dark theme first.
- Viewports: 640×400 (standing in for 200% zoom), 1280×800, and 320×200 light (standing in for 400% zoom).
- "Screen reader": the Playwright aria snapshot, plus a recorder of every live-region change and every focus move (`drv.cjs`).

**Totals:** 7 fixed, 15 still there, 4 changed, 1 not re-tested (27 rows; the duplicates inside N9 point to R14 and R15).

## First-run items still open after the second run

| #    | Finding                                                                          | Now                                                                                                                                                                                                                                                                                                                                                                                                            | Evidence                                                     |
| ---- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| R3   | MAJOR: in reading layout the caret falls off either end, and typed text vanishes | **Fixed.**<br>• At 640: Ctrl+End, ArrowDown past the end, and PageDown ×10 keep the caret in the paper and say "End of paper" once.<br>• ArrowUp past the top selects the title picture, which says "Title: A Small Study…, picture from the PDF. Enter to edit its LaTeX."<br>• Typing on a selected picture says "Press Enter to edit the references." / "Press Enter to edit the title." and saves nothing. | `walk-down-640.txt`, 06-pagedown.png                         |
| R5   | POLISH: `~` ties drawn as wide gaps                                              | **Still there.** At 1280, "below 40 ms", "Section 2", "Table 1" and "work [2]" are drawn with visibly wider gaps than the PDF has (compare the PDF overlay).                                                                                                                                                                                                                                                   | 12-pages-1280-dark.png vs 34-200pct-pdf.png                  |
| R6   | Picture names: PDF extraction artefacts; no "Enter to edit" hint                 | **Changed.**<br>• The hint is fixed: "…, picture from the PDF. Enter to edit its LaTeX." is spoken on arrival.<br>• The names still carry "Pregui¸ ca" and "Pro- ceedings".                                                                                                                                                                                                                                    | 04-editor-snapshot-640.txt                                   |
| R10  | Arrows stop on invisible atoms; `#` buttons clipped at 640                       | **Changed.**<br>• ArrowDown no longer stops on `\label`, end-abstract, `\bibliographystyle` or `\end{document}` (40-step walk).<br>• Still: ArrowUp from the abstract stops silently on the "Abstract" heading atom.<br>• The `#` label buttons are still half cut off at the left edge at 640, and each is a Tab stop.                                                                                        | walk-down-640.txt, 06-pagedown.png                           |
| R11  | Tabbing back resets the caret                                                    | **Fixed.**<br>• A full Tab round trip (about 20 stops) returns to the same place ("Each rep\|lica").<br>• So do the PDF overlay, Find and the toolbar.<br>• See new finding F4 about whether that place is on screen.                                                                                                                                                                                          | —                                                            |
| R12  | Page-jump wart (the first Ctrl+Alt+Up on page 2 repeats "Page 2 of 2")           | **Changed.**<br>• From the end of page 2, the first Ctrl+Alt+Up now moves to the top of page 2 silently; the second says "Page 1 of 2".<br>• Ctrl+Alt+Down on the last page goes to the end of the paper silently.<br>• In reading layout, Ctrl+Alt+Down is a silent no-op.                                                                                                                                    | step log in report                                           |
| R13  | Outline entries do nothing on Pages                                              | **Still there.** Enter on "Method 35" leaves focus on the entry; the caret and the view don't move.                                                                                                                                                                                                                                                                                                            | 25-outline-method.png                                        |
| R14  | Each state is spoken twice in different words                                    | **Still there.**<br>• One typed sentence gives 8 announcements: "Saving your edits… / The PDF is behind the text. / Your text is ahead of the PDF. / All edits saved. / Compiling… / Building… / The PDF is up to date. / Matches the PDF".<br>• Three of those are pairs saying the same thing.                                                                                                               | recorder output (report, F9)                                 |
| R15  | "Show in PDF" says "Shown on page N" on Pages but shows nothing                  | **Still there.** Ctrl+Shift+Enter says "Shown on page 1 of the PDF."; no dialog opens, nothing is highlighted, and focus stays in the text.                                                                                                                                                                                                                                                                    | 24-show-in-pdf.png                                           |
| R16  | Reading layout's automatic state not exposed                                     | **Still there (softened).** The button stays `aria-pressed="false"` at 640 and 320; the status line "Reading layout: the text in one column…" says it.                                                                                                                                                                                                                                                         | snapshot                                                     |
| R17a | Stale "Editing LaTeX of …" line                                                  | **Still there, in a new form.** The visible announcement banner keeps its last text long after it applies:<br>• "End of paper" stays over a line of text for 8 s or more at 640.<br>• "Editing LaTeX of Table 1" stays after Escape at 400%.<br>• "Theorem 1… picture from the PDF" stays at the top of the page while the caret is at the end of the paper.                                                   | 07-after-8s.png, 31-400pct-after-esc.png, 37-cite-finder.png |
| R17b | Leaving a formula is silent                                                      | **Still there.** ArrowRight out of `(p, \delta)` says nothing.                                                                                                                                                                                                                                                                                                                                                 | step log                                                     |
| R17c | The equation preview is an extra Tab stop                                        | **Still there.** Tab from the text goes: Label sec:intro → Label sec:method → equation preview (`span "𝐿 = 𝑡 persist…"`) → Label sec:results → Bibliography style → BODY.                                                                                                                                                                                                                                      | step log                                                     |
| R17d | The citation finder doesn't announce its count                                   | **Still there.** Typing "sha" filters to 2 entries silently. The input has no `aria-activedescendant` and no `aria-controls`.                                                                                                                                                                                                                                                                                  | 37-cite-finder.png                                           |
| R17e | Forced colours leave white picture boxes                                         | **Still there.** The title and theorem are white boxes on a black page.                                                                                                                                                                                                                                                                                                                                        | 36-forced-colors.png                                         |
| R17f | The import dialog doesn't name the chosen file                                   | **Still there.** After choosing `leila3.zip`, the dialog still reads only "Archive file (.zip, .tar.gz, .tgz, .tar)".                                                                                                                                                                                                                                                                                          | snapshot in drv log                                          |
| R17g | Focus falls to `<body>` after the sign-in email is sent                          | **Still there.** The status "Check … for a sign-in link" is announced, then focus goes to BODY. On the confirm page focus also starts at BODY.                                                                                                                                                                                                                                                                 | 01-signin-sent.png                                           |

## The second run's new findings (N1–N9)

| #   | Finding                                                                                  | Now                                                                                                                                                                                                                                                                                                                                                                                                                                              | Evidence                                           |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| N1  | MAJOR: Escape from an edited picture's LaTeX drops focus to `<body>`                     | **Fixed.**<br>• Table, theorem and figure: Escape puts the caret at the start of the next paragraph ("\|Latency grows…", "\|Theorem 1 follows…", "\|After the figure…") and says "Table 1 saved. Its picture is redrawn after the next build."<br>• **But** see new finding F1: tables and figures also say "changed by someone else… not applied".                                                                                              | 10-table-escape.png, 16-theorem-escape.png         |
| N2  | MAJOR: Enter on a table puts the caret at the end, and ArrowDown leaves the box silently | **Fixed.**<br>• `selectionStart` is 0.<br>• ArrowDown walks the box line by line and stops at `\end{table}` (three more presses stay there).<br>• The row I added was saved in the right place.                                                                                                                                                                                                                                                  | 08-table-enter-640.png, 09-table-row-added.png     |
| N3  | MAJOR: arriving on a picture says nothing                                                | **Fixed** for the title, table, theorem, figure and references ("Table 1: Merge latency…, picture from the PDF. Enter to edit its LaTeX."). One gap: arriving on a display equation is silent; its group is named only "equation".                                                                                                                                                                                                               | walk-down-640.txt                                  |
| N4  | MAJOR: Find can't match across ties, references, formulas or macros                      | **Still there.** "40 ms", "Table 1", "Section 2", "where p is" and "Weave" all give "No matches". Escape keeps the caret, but nothing says it hasn't moved.                                                                                                                                                                                                                                                                                      | 21-find.png                                        |
| N5  | MAJOR: the `\` list makes a text macro into a formula; opening it is silent              | **Fixed.**<br>• Opening says "8 LaTeX commands; \ref, Cross-reference label".<br>• `\method` is inserted as a command chip ("Command \method inserted"; in source `\method{}`).<br>• A stray command says "Typed as text: \zq. Undo to keep it as a command".<br>• `\textbf{` says "\textbf started. Type its text, then } to end it".<br>• Leftovers: `\text` ("Text inside math mode") is still offered in prose; typing `}` to end is silent. | 18-command-list.png                                |
| N6  | MINOR: at 400%/200%, sticky statuses cover the text and boxes open out of view           | **Changed.**<br>• Fixed: the table's LaTeX box now wraps (scrollWidth 264 = clientWidth) and opens in view.<br>• Still there: at 320×200 the "Reading layout…" status (45 px) plus "Editing LaTeX of Table 1…" (49 px) cover half the screen, including the box's first line where the caret is. After Escape, the caret line (y=9) sits under them.                                                                                             | 30-400pct-table-latex.png, 31-400pct-after-esc.png |
| N7  | MINOR: one Backspace deletes a whole formula, silently                                   | **Still there.** Backspace after `p` removed the formula; only "Saving your edits…" was said. Undo brought it back, also silently.                                                                                                                                                                                                                                                                                                               | step log                                           |
| N8  | MINOR: Skip-link lands two Tabs short; Escape in the toolbar doesn't return              | **Fixed.** "Skip to the text" puts focus in the textbox at the abstract, and Escape in the toolbar returns to the text.                                                                                                                                                                                                                                                                                                                          | 05-after-skip.png                                  |
| N9a | POLISH: the "Show which" list names a block by its last word                             | **Not re-tested.**<br>• The only "Approximate" state I could cause was while a picture's LaTeX was open.<br>• Then "Show which" was visible but not in the Tab order, and it disappeared when the box closed.                                                                                                                                                                                                                                    | 38-show-which.png                                  |
| N9b | Show in PDF shows nothing                                                                | Same as R15: **still there**.                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                    |
| N9c | The error jump lands at column 0                                                         | **Still there.**<br>• "main.tex:28" ("Show this in the editor") lands on the right line, `Our contributions are: \badcmd{x}`, at offset 0.<br>• Also: it is 8 Tabs after the "Build diagnostics: 1 error" button, because the PDF toolbar sits between them.                                                                                                                                                                                     | 41-source-error.png                                |
| N9d | Status said twice                                                                        | Same as R14: **still there**.                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                    |
