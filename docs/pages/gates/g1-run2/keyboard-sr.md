The tester's harness refused writes to findings.md, so it returned this report as text. The coordinator saved it here unchanged.

# keyboard-sr (Dr Leila Haddad): second G1 run on Pages

**Verdict:** almost. I would now write prose, maths and citations on the page from the keyboard. But I still don't trust the caret in reading layout, which is the layout my zoom forces on me. Tables, references and the `\` list can also send my keystrokes somewhere I can't hear.

**Files.** `recheck.md` was written. The harness refused `findings.md` (Subagents should return findings as text), so I did not try `journey.md`; both are in full below. I changed no code and no repository file.

**Setup.** Instance `main` at 59177f0, PAGES on, on 5 Dec. I made a fresh keyboard-only import of `fixtures/article-basic` (project `0982d1c7-7791-40d8-8d4d-6762f159d66a`, account `keyboard-sr-leila@example.org`). Reduced motion was on, dark theme first. Viewports were 640×400 (standing in for 200% zoom), 1280×800, and 320×200 light (400% zoom). As the "screen reader" I used the aria snapshot, the CDP accessibility tree and a recorder of every live-region change and focus move (`drv.cjs`). I spent about 55 minutes. The paper's source is clean at the end (`40-final-source.tex`).

## Re-check of the first run

| #   | First-run finding                                                | Now                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Evidence               |
| --- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 1   | BLOCKER: toolbar inserts land in a stale place, silently         | **Fixed.** Ctrl+Shift+E and Ctrl+Alt+K insert at the caret. Focus returns to the text after the new item, and "Equation inserted." / "Citation inserted." is announced.                                                                                                                                                                                                                                                                                                | 07, 08, 09             |
| 2   | Shortcuts do nothing on Pages                                    | **Fixed.** Ctrl+Shift+E, Ctrl+Alt+K, Ctrl+I and Ctrl+F all work.                                                                                                                                                                                                                                                                                                                                                                                                       | same                   |
| 3   | Caret escapes the editor; typing is swallowed                    | **Changed.** Fixed in page layout at 1280: "Start of paper" and "End of paper" are announced. **Still there in reading layout** (640 and 320, the layout my zoom gives me), in four ways:<br>• PageDown ×3, Ctrl+End or ArrowDown past the end puts the selection in `<script>` / `next-route-announcer`.<br>• ArrowUp past the title puts it on the "Skip to the text" link.<br>• What I typed there ("QQ", "Y") vanished.<br>• Ctrl+Home and Ctrl+End don't recover. | 10, 11, 12, 15         |
| 4   | "Matches the PDF" is silent and can contradict the spoken status | **Fixed.** It is a `status`, it is honest ("Approximate: 1 part… isn't drawn as in the PDF yet" plus a "Show which" list), and it agreed with the app status throughout.                                                                                                                                                                                                                                                                                               | 14-tree-1280.txt, 25   |
| 5   | The page disagrees with the PDF while saying "Matches"           | **Mostly fixed.** Dashes and quotes are now – and “ ”, the equation is no longer drawn over a bullet, and the stray "2" is gone. **Still there (polish):** `~` ties are drawn as wide gaps ("40 ms", "Section 2").                                                                                                                                                                                                                                                     | 17, 19                 |
| 6   | Title, table and bibliography are unnamed pictures               | **Fixed.** They are named from the PDF's text. Leftovers: "Pregui¸ ca" and "Pro- ceedings", and no "Enter to edit the LaTeX" hint.                                                                                                                                                                                                                                                                                                                                     | 04-editor-snapshot.txt |
| 7   | Pictures clipped at 400%                                         | **Fixed.** They scale to the 264 px column, with no horizontal scroll. The table becomes tiny but its text is in its name.                                                                                                                                                                                                                                                                                                                                             | 33, 35                 |
| 8   | Typed `$…$` saved escaped                                        | **Fixed.** `$\tau$` becomes a formula, and "Formula made from $\tau$" is announced.                                                                                                                                                                                                                                                                                                                                                                                    | 27, 28                 |
| 9   | Escape from Find drops focus to `<body>`                         | **Fixed.** Focus returns to the match.                                                                                                                                                                                                                                                                                                                                                                                                                                 | 06                     |
| 10  | Arrows stop on invisible atoms; `#` buttons clipped at 640       | **Still there.**                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 03, 07                 |
| 11  | Tabbing back resets the caret                                    | **Changed.** The caret is now kept, except after focus has fallen to `<body>` or the caret has escaped.                                                                                                                                                                                                                                                                                                                                                                | —                      |
| 12  | Page jumps silent                                                | **Fixed.** "Page 2 of 2" is announced and the line lands in the upper third. Wart: the first Ctrl+Alt+Up at the top of page 2 repeats "Page 2 of 2" and doesn't move.                                                                                                                                                                                                                                                                                                  | 15                     |
| 13  | Outline does nothing on Pages                                    | **Still there.** It scrolls to the top; the caret doesn't move.                                                                                                                                                                                                                                                                                                                                                                                                        | 31                     |
| 14  | Chatter while typing                                             | **Changed.** There is less, but every state is spoken twice at once in different words ("The PDF is behind the text." + "Your text is ahead of the PDF.", "Compiling…" + "Building…", "up to date" + "Matches the PDF").                                                                                                                                                                                                                                               | recorder               |
| 15  | SyncTeX pill; Jump to PDF shows nothing                          | **Changed.** The pill is gone. "Show in PDF" still says "Shown on page 2 of the PDF." on Pages but shows nothing.                                                                                                                                                                                                                                                                                                                                                      | 32                     |
| 16  | Reading layout's automatic state not exposed                     | **Still there, softened.** `aria-pressed` stays false, but a status line now says reading layout is on.                                                                                                                                                                                                                                                                                                                                                                | —                      |
| 17  | Polish items                                                     | Citation keys: **fixed**. Still there:<br>• stale "Editing LaTeX of formula." line<br>• leaving a formula is silent<br>• the equation preview is an extra Tab stop<br>• the citation finder doesn't announce its count<br>• forced colours leave white picture boxes (37)<br>• the import dialog doesn't name the chosen file<br>• after the sign-in email, focus falls to `<body>`.                                                                                   | 01, 37                 |

## The five G1 questions

1. **Feel.** Much closer to writing on the paper.
   - Maths, citations and emphasis now come from the keyboard at the caret.
   - `$…$` just works, and the pictures read as the PDF's text.
   - The spell broke in reading layout, when the caret fell off either end and swallowed my typing.
   - It broke at tables and references, which are silent when I arrive and then took my keystrokes elsewhere (N1–N3).
   - It broke in Find, which can't find what I hear (N4), and in the `\` list (N5).
2. **Breakers.** I typed the same sentence under each and sampled the line ends every second.
   - **tex:** the line ends never changed while typing or at settle.
   - **first-fit:** while typing they were "per | again | the"; at settle they jumped to "breaker, | the | page.", so two lines re-broke.
   - The switch is announced well.
   - By ear the two are the same; to my residual vision tex is calmer. **Keep tex as the default (D1).**
3. **Source.** It's Overleaf-like and accessible.
   - Mod+Shift+L keeps your place both ways.
   - Mod+S compiles.
   - "Build diagnostics: 1 error" is a button with a list. "main.tex:37" is reachable by Tab (12 Tabs) and jumps to the line, but to column 0, not to the bad command.
   - The gutter markers themselves aren't focusable; the list makes up for it.
4. **The PDF button.** Yes, it's the best part.
   - It's three keys from the text.
   - It's a proper dialog with focus on Close, and the PDF region is a Tab stop that scrolls with PageDown and End.
   - It says "The page matches this PDF", opens at my line with it highlighted, and Escape returns to the PDF button.
   - From there, two Tabs back to the text. Escape doesn't do it.
5. **Trust.** Better, but not yet.
   - In reading layout, typing went nowhere twice.
   - A table row went into `\bibliography{refs}` and broke the build.
   - Escape dropped me to `<body>` twice.
   - A sentence landed inside "Latency" after a failed Find.
   - A text macro became a formula.
   - Undo recovered everything, and the page never claimed "Matches" when it didn't.

## New findings, ranked

**N1. MAJOR: Escape from an edited picture's LaTeX drops focus to `<body>`.**

- **Steps:** at 1280, Ctrl+End, then ArrowDown to the references, Enter ("Editing LaTeX of bibliography."), type " x", Escape.
- **Expected:** focus back in the text, with the change announced.
- **Actual:** focus is on BODY, nothing is said, and the block becomes the raw paragraph `\bibliography{refs} x`. My next Ctrl+Z hit a button; Tab restarted at the top of the page. It happened twice. Escape from an _unedited_ table box was fine.
- **Evidence:** 23-after-escape-body.png, 24-bib-escape.png, 25-confused.png.
- **Suggestion:** move the caret after the block and focus the text before the node is replaced. Announce "Bibliography changed; shown as LaTeX until the next build."

**N2. MAJOR: Enter on a table opens its LaTeX with the caret at the end, and the first ArrowDown leaves the box silently.**

- **Steps:**
  1. Find "tail latency", press Right, then ArrowDown. The table is selected, silently.
  2. Press Enter. `selectionStart` is 248 of 248.
  3. Press ArrowDown.
- **Actual:**
  - The first ArrowDown leaves the box; only "Matches the PDF" is said.
  - The next arrows select `bibliographystyle`, then the references.
  - My "Enter + new row" opened the bibliography's box and went in there, and the build failed.
- **Evidence:** 21-table-enter.png, 22-table-edited.png.
- **Suggestion:**
  - Open the box with the caret at the start, or at the mapped position.
  - Announce leaving the box.
  - Consider keeping arrows inside a multi-line box until Escape.

**N3. MAJOR: arriving on a picture (title, table, references) or an unprinted atom says nothing.**

- **Actual:** the selected `div.pg-hard-wrap…ProseMirror-selectednode` has no role or name (only the inner canvas does), and nothing is sent to a live region. A formula, by contrast, says "Editing LaTeX of formula."
- **Evidence:** 14-tree-1280.txt; ArrowDown walk notes.
- **Suggestion:** announce once, "Table 1: Merge latency…, picture from the PDF. Enter to edit its LaTeX." Skip unprinted atoms on vertical moves.

**N4. MAJOR: Find on Pages can't match across ties, references or formulas.**

- **Actual:** "40 ms", "Table 1", "Section 2" and "where p is" all give "No matches"; "40" gives "2 of 2". After Escape the caret stays where it was. My sentence then landed inside "L|atency"; one Ctrl+Z fixed it.
- **Suggestion:** search the printed text: NBSP equals space, references by their label, formulas by their spoken text or LaTeX. On no match, say "No matches; the caret has not moved."

**N5. MAJOR: the `\` command list makes a text macro into a formula, and its opening is silent.**

- **Steps:** type " We use \me", choose `\method` ("Defined in this paper"), Enter.
- **Actual:**
  - The source gets `$\method$`; the page shows raw `$\method$`, announced as "Formula made from $\method$".
  - In prose the list offers maths-only commands (\mu, \pi, \sum, \text "Text inside math mode") and no \emph or \textbf.
  - The textbox has `aria-activedescendant` and `aria-controls`, but no combobox role, no `aria-expanded` and no count, so the opening is likely silent.
  - After Escape, `\ci` is saved silently as `\textbackslash{}ci`.
- **Evidence:** 29-command-list.png, 30-cite-from-list.png.
- **Suggestion:**
  - Insert text macros as command chips, and wrap in `$…$` only for maths commands.
  - Rank text commands first in prose.
  - Announce "8 LaTeX commands; \mu, Greek mu" when the list opens.
  - Say "Typed as text: \ci" when a stray command is about to be escaped.

**N6. MINOR: at 400% and 200%, sticky statuses cover the text and boxes open out of view.**

- At 320×200, "Reading layout: …" (about 45 px) plus "Editing LaTeX of table." (about 35 px) cover roughly 40% of the height, including "3 Results".
- The table's LaTeX box opened below the fold, and its lines don't wrap (scrollWidth 537 in a 264 px box).
- At 640×400 the equation dialog's Cancel/Insert are cut off at the bottom edge.
- At 1280 the "Line breaking: TeX…" banner sits over page 1.
- **Evidence:** 35, 36, 07, 32.
- **Suggestion:**
  - Collapse these statuses visually after a moment, keeping them readable by assistive technology.
  - Scroll opened boxes into view.
  - Wrap LaTeX in reading layout.
  - Let dialogs scroll inside themselves.

**N7. MINOR: one Backspace deletes a whole formula, silently.**

- **Suggestion:** select the formula on the first press and say "Formula p selected; Backspace again to delete", or at least announce "Formula deleted".

**N8. MINOR: getting into and out of the text takes extra keys.**

- "Skip to the text" lands on the Pages group, two Tabs short ("Edit setup" sits between).
- In the toolbar, Escape doesn't return to the text.
- **Suggestion:** skip straight to the textbox at the caret, and let Escape in the toolbar return to the text.

**N9. POLISH**

- **"Not drawn as in the PDF" list.** It names a block by its last word ("the paragraph “x”"); use its first words.
- **Show in PDF.** On Pages it says "Shown on page 2" but shows nothing; open the overlay there instead.
- **Source error jump.** It lands at column 0. With soft wrap, End plus Backspace deleted the wrong words; undo fixed it. Put the caret on the bad command.
- **Status said twice.** Two regions say the same state in different words at once; keep one voice.

## Journey (in Leila's voice)

- **Sign-in and import.** Sign-in was quick, but after "Check your email" my focus fell to nothing again. Import is 8 Tabs away; the dialog still doesn't tell me which file I picked.
- **Reading.** This time the paper reads properly. The title, the table and the references come out as their words, and dashes and quotes sound like the PDF.
- **Writing.** I typed `$\tau$` and heard "Formula made from $\tau$". At last. Ctrl+Shift+E put my equation exactly where I was and told me so; Ctrl+Alt+K did the same for the citation.
- **Losing the caret.** At my usual zoom I'm in reading layout. There, PageDown and Ctrl+End still drop my caret off the end of the paper, and ArrowUp off the top. What I type disappears. At full width the same keys say "End of paper", so someone knows how.
- **Tables and references.** I opened the table to add a row and pressed Down. I was out of the table without a word, and my row ended up in the bibliography. When I pressed Escape, I was nowhere.
- **Find.** It couldn't find "40 ms" or "Table 1".
- **The `\` list.** It turned my own `\method` into a formula.
- **Checking.** The PDF dialog is still my favourite. It opens at my line, tells me the page matches, scrolls with the keys and gives focus back.
- **Breakers.** tex stayed still when the build settled; first-fit moved two lines. I'd keep tex.
- **Would I write my next paper in Pages?** For prose, maths and citations at full width, yes. At my zoom, and anywhere near tables, references or Find, not until the caret stays in the text and every jump is spoken.

## Files in /tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/keyboard-sr/

- **Written report:** `recheck.md`
- **Scripts:** `drv.cjs`, `do.cjs`, `lh.cjs`, `lines.cjs`, `breaker-run.js`, plus `drv.log`
- **Data:** `article-basic.zip`, `state.json` (Leila's session), `04-editor-snapshot.txt`, `14-tree-1280.txt`, `40-final-source.tex`
- **Screenshots:**
  - 01-signin-sent.png
  - 02-dashboard.png
  - 03-opened-640-dark.png
  - 05-after-skip.png
  - 06-find-open.png
  - 07-ctrl-shift-e.png
  - 08-equation-inserted.png
  - 09-citation-inserted.png
  - 10-pagedown-end.png
  - 11-typed-after-pgdn.png
  - 12-ctrl-end-typed.png
  - 13-pages-1280-dark.png
  - 15-1280-after-end.png
  - 16-typed-sentence.png
  - 17-settled-sentence.png
  - 18-pdf-300ms.png
  - 19-pdf-open.png
  - 20-pdf-scrolled.png
  - 21-table-enter.png
  - 22-table-edited.png
  - 23-after-escape-body.png
  - 24-bib-escape.png
  - 25-confused.png
  - 26-source.png
  - 27-dollar-mid.png
  - 28-dollar-done.png
  - 29-command-list.png
  - 30-cite-from-list.png
  - 31-outline-method.png
  - 32-show-in-pdf.png
  - 33-400pct-light-top.png
  - 34-400pct-text.png
  - 35-400pct-table.png
  - 36-400pct-table-latex.png
  - 37-forced-colors.png
  - 38-formula-open.png
  - 39-source-error.png
  - tex-typed.png
  - tex-settled.png
  - first-fit-typed.png
  - first-fit-settled.png

**Note:** the paper still holds two test paragraphs ("Under the tex/first-fit policy…") and the sentences "Each trial ran for ten minutes…" and "Each step costs $\tau$ milliseconds." Everything else is as imported. The driver browser was shut down through its own socket.
