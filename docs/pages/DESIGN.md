# Pages: writing on the page

A design and plan for a new writing view in PaperWeave. **Pages** looks like the compiled PDF and
is edited like a document: fixed sheets, the paper's own type and columns, text that reflows
across pages as it is typed, and a real build that quietly corrects it. It replaces today's
visual view. The LaTeX stays the only thing stored.

Written 2026-12-03 against `main`. Companion files: `probe/README.md` (the feasibility numbers,
with the probe's scripts beside it; the compiled papers it read are not kept here) and `mockups/`
(the pictures). The task graph that splits this into PRs is kept outside the repository, with the
plan.

Revised the same day for the owner's answers: every decision of section 9 is made, Pages has
the whole width with the PDF one button away, and Source mode is laid out like Overleaf.

## Decisions

Made by the owner on 2026-12-03. D1 to D10 are decided exactly as section 9 recommended them.

| #   | Decided                                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Our own line breaker with TeX's rules while typing, still instant and in the browser. M1 builds both policies behind one switch, to be felt at gate G1.                                            |
| D2  | The prelude line is allowed in every build, with the identical-output test and the automatic fallback.                                                                                             |
| D3  | Pages shows the whole paper, from M3; M1 and M2 are on single-file papers.                                                                                                                         |
| D4  | TeX Live's free fonts served as web fonts and shared across papers, a paper's own fonts served only to its members, after a licence check of the families in the image. Stand-ins as the fallback. |
| D5  | Several files of one paper on one sync connection.                                                                                                                                                 |
| D6  | Suggestions take room in the layout; the paragraph is marked "differs from the PDF while a suggestion is open".                                                                                    |
| D7  | A poor look shows Pages, and falls back to the reading layout only if it has no usable columns. Owner, 23:44 UTC 2026-12-09: notes leave the sheet, to one indicator in the toolbar row.           |
| D8  | The old visual view is kept for one release as a setting, then removed.                                                                                                                            |
| D9  | Build speed is a separate, parallel track.                                                                                                                                                         |
| D10 | The page is white in the dark theme; a dim option later.                                                                                                                                           |

D7 as the owner changed it: at 23:44 UTC on 2026-12-09 the owner answered "yes to both, go ahead" to
notes leaving the sheet into one quiet indicator in the toolbar row, in place of the recorded D7 (an
"approximate" note on the page). The goal, in the owner's words: "I just want the editing of the pdf
to feel like I am editing the actual pdf". **Notes leave the sheet; one indicator stays outside the
sheet, in the toolbar row.** A PDF has no banners, so the page area shows only the page. Nothing
Pages says is drawn on the pages or above them: not the status, not the "approximate" note on a poor
look, not why a file is shown alone, not the "Paper setup" strip. One quiet indicator in the
editor's toolbar row (a dot in the status's colour, and the status's words beside it) says what the
status said, and opens the details on a click: what is not drawn as in the PDF, a failed build's
line, the notes, the paper's setup (`PagesView.ts`, `features/settle.ts`). A margin mark appears
on hover, keyboard focus, or selection of its block. The title being typed in has no box round it.
A line the page finds hidden is named to tests only (`data-hidden` on the page's root), and nobody
is told to reload.

Two changes the owner made to the design itself:

- **Pages has no compiled PDF pane beside it.** The page view has the full width. A **PDF**
  button in the Pages toolbar opens the latest real PDF in an overlay over the page (3.5).
  Download PDF stays in the Menu. The real build still runs in the background, for settling,
  the look and the crops, and the status line stays.
- **Source mode looks and works like Overleaf**, in PaperWeave's own colours and type: the file
  tree, code on the left, the PDF on the right with a draggable divider, Recompile and Logs
  above the PDF, double-click between code and PDF both ways (4.9). Mod+Shift+L swaps between
  full-width Pages and this Source mode at the same place.

Gate G0's three questions (D1, D2, D3) are therefore answered. What G0 still holds is the
reading of the three spike reports.

## 1. The approach in brief

1. **One editing model, a new view.** The page is still the existing ProseMirror projection kept
   byte-exact by the bridge (`packages/bridge/src/bridge.ts`); every keystroke is still a small
   splice into the file's Yjs text. Only the drawing changes.
2. **A galley cut into slices.** The document is laid out as one tall column of real, selectable
   text (the galley). Each column of each page is a window onto a stretch of it, moved into place
   with an offset. Text never leaves the DOM, so the caret, selection, IME and screen readers
   work as in any text field, and a reflow is ordinary browser layout plus a few offsets.
3. **We choose the line ends; the browser draws them.** Line breaks are data: forced breaks and a
   word space per line, as decorations. A paragraph the author is typing in is broken at once by
   the page's own breaker (TeX's rules and metrics); a paragraph the build has seen is pinned to
   the lines TeX actually made.
4. **The look is learned, per paper, from its build**: geometry, type and heading styles from the
   PDF (pdf.js), TeX's own numbers from one `\typeout` in the log, the fonts from the files TeX
   used. No CSS per class.
5. **What we cannot typeset is shown as TeX typeset it**: the region of the last PDF, in place,
   opening in place into its source or a small editor of its own.
6. **Two modes, one toggle.** Pages has the full width of the workspace and no PDF pane: the
   real build runs in the background and the latest PDF is one button away, in an overlay.
   Source is the Overleaf arrangement: file tree, code, a divider, the PDF with Recompile and
   Logs. Mod+Shift+L swaps them at the same place.

The probe (`probe/README.md`) supports 2 to 4 with numbers and changed one thing in the owner's
answers, which was the first decision of section 9 and is now decided (D1): the browser's own line breaking
reproduces 30–49% of TeX's paragraphs in two columns; a breaker with TeX's rules reproduces 92%
on the best case measured and 58% on the worst.

**A caution on these four figures (30%, 49%, 92%, 58%): measured before a kerning fix; to be
re-measured in P14.** The probe's breaker (`probe/kp.mjs`) dropped some kerns of the `.tfm`
ligature table: it cleared its labels when a `(LABEL)` followed kern steps, so a pair such as
A+V lost its kern. The figures are left as first reported wherever this document quotes them.
Re-run with the fix on the same paragraphs: CVPR style 24 of 26 (92%, unchanged), acmart 28 of
45 (62%, was 26, 58%), IEEE 3 of 3 (unchanged). The two Chromium figures come from
`probe/breaks.mjs`, which sets the text in the browser and does not read the `.tfm` kerns, so
the fix does not move them; they are marked all the same until P14 has measured everything
again. The decision they supported (D1) rests on the gap between the two kinds of breaker,
which the fix widens slightly.

## 2. Mockups

All twelve pictures are screenshots of self-contained HTML files in `mockups/` (open any of them
in a browser), made by `mockups/build.mjs` with Playwright. What is real in them: the text is the
repository's IEEE fixture (`fixtures/ieee-multifile`) and TikZ fixture (`fixtures/real-tikz`);
the page geometry is what the probe recovered from the compiled PDF; settled paragraphs are on
TeX's own line ends; the text fonts are the PDF's own Nimbus Roman (taken out through pdf.js) and
Latin Modern; maths is KaTeX; the PDF in the overlay and in Source mode, and the figure, are
pictures of the real PDF. The app frame is drawn by hand after
`apps/web/components/workspace-shell.tsx`, `pdf-toolbar.tsx` and `file-sidebar.tsx` and the
tokens in `apps/web/app/next.css`. Pages is drawn at full width in every picture: there is no
PDF pane beside it, and the toolbar has a PDF button. The fixture prints "SPLICEtakes" (its
`\xspace` is defined away in `macros.tex`); the page shows what TeX shows.

### 2.1 An IEEE two-column paper at rest

![The whole first page of an IEEE conference paper in the Pages view at the full width of the workspace, with a PDF button and the status in the toolbar](mockups/01-ieee-at-rest.png)

The sheet is Letter, as the PDF is. Margins 49 pt, two 251 pt columns 12 pt apart, 9.96 pt on
11.95 pt: all from the probe. The title block, small-capital centred headings with roman
numerals, the float at the top of column two and the reference list are where the PDF has
them (2.10 shows the two together). In the left margin, small marks say where an `\input` file
begins. The status at the top right says the page matches the PDF, and the PDF button beside
it opens that PDF.

### 2.2 Typing in a paragraph

![A paragraph with a caret at the end of newly typed words, a bar beside it, and a note that the text is not in the PDF yet](mockups/02-typing.png)

The paragraph being typed in is laid out at once and everything after it moves down. A thin bar
marks text the PDF has not seen; the status line says a build is on its way. No PDF is on
screen to go stale: the build runs in the background.

### 2.3 A formula opened into its LaTeX, in place

![An inline formula shown as its LaTeX source with a caret in it and a small rendered preview above](mockups/03a-math-inline-open.png)

![A display formula opened: its LaTeX in a tinted box in the column, the rendered equations with their numbers below](mockups/03b-math-display-open.png)

Click, or arrow into, a formula: it becomes its source where it sits. Inline, a small preview
floats above; for a display, the rendering stays under the source and updates as it is typed.
Leaving (Escape, an arrow past the end, a click elsewhere) renders it again.

### 2.4 A TikZ figure and a table opened in place

![An article page with a TikZ plot shown as the region of the compiled PDF, selected, with its source open under it](mockups/04b-tikz-open.png)

The plot is the rectangle of the last compiled PDF, drawn in place (the crop in this mockup was
found from SyncTeX by `probe/crop.mjs`). Clicking it opens the TikZ source under the picture; the
picture stays and is redrawn after the next build. The caption is ordinary text.

![A table in the right column opened as a grid of cells with a caret in one cell and a small bar of row and column tools](mockups/04a-table-open.png)

A table the parser understands opens as cells; "LaTeX" in its bar shows its source instead.

### 2.5 A comment in the margin

![A highlighted passage in the abstract joined to a thread of two comments in the margin beside the page](mockups/05-margin-comment.png)

### 2.6 A suggestion from the Assistant, inline

![A sentence struck through with its proposed replacement after it in another colour, and a card in the margin with Accept and Reject](mockups/06-assistant-suggestion.png)

The author selected the sentence and asked for it to be tightened. The edit is a proposed change:
old words struck, new words inserted, a card that says what it changes about the claim (here,
nothing) and is accepted or rejected in place.

### 2.7 A co-author's cursor

![Another person's caret with their name on a flag, and their selection, in a paragraph of the page](mockups/07-coauthor-cursor.png)

### 2.8 Settling

![The same paragraph twice: as the browser broke it while typing, and on TeX's line ends after the build, with the two moved words marked](mockups/08-settling.png)

Both halves are real: left, Chromium's own breaking of the paragraph; right, the lines pdfTeX
made for the same text (`probe/build/ieee-typed`). Two words change lines. The caret stays on its
character; the paragraph keeps its five lines.

### 2.9 Source mode, one key away

![Source mode: a file tree, the LaTeX of the same file with line numbers, syntax colours and an error in the gutter, a divider, and the compiled PDF on the right under Recompile and Logs](mockups/09-source-toggle.png)

Mod+Shift+L from the page of 2.1. The caret is at the same words, and the PDF on the right is
scrolled to them. The arrangement is Overleaf's; the colours, type and controls are PaperWeave's
(4.9). The gutter marks the build's one warning on its line, and the same count is on the badge
beside Recompile.

### 2.10 The PDF, one button away

![The Pages view dimmed behind an overlay that shows the compiled PDF, with a line saying when it was built and that the page matches it](mockups/10-pdf-overlay.png)

The PDF button of the Pages toolbar. The overlay shows the latest real PDF, when it was built
and whether the page matches it. Esc closes it and focus goes back to the button (3.5).

## 3. Interaction specification

Terms: **settled** text is on TeX's lines from the last build; **live** text has been edited
since and is on the page's own lines. **Open** means a construct is showing its LaTeX in place.
**The source** means the whole-file source view.

### 3.1 Rules that hold everywhere

| Matter                    | Rule                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What reveals LaTeX        | Only three things: putting the caret into maths; pressing Enter or clicking on a block or chip that is not plain text (a hard block, a citation, a reference, a macro); the source toggle. Prose never shows a backslash.                                                                                                                                                                                   |
| What never does           | Moving through text, selecting across constructs, hovering, a comment or a suggestion, a build.                                                                                                                                                                                                                                                                                                             |
| Leaving an open construct | Escape, Tab, an arrow past either end, or a click outside. It renders again. If what was typed does not parse, it stays open with the problem named under it and the file keeps the bytes as typed (the parser freezes only that region, `packages/latex/src/parse.ts` `error` blocks).                                                                                                                     |
| Typing                    | A splice at the caret through `Bridge.filter` and `Bridge.applied` (`bridge.ts:85-169`), as today. Characters LaTeX reserves are escaped as typed (`packages/latex/src/escape.ts`).                                                                                                                                                                                                                         |
| Structural edits          | Anything that is not typed characters (a style, a heading level, a formula's new source, a cell, accepting a suggestion, a paste of several blocks) is a command with the text it expects, refused if the text has moved (`packages/server/src/commands.ts:119`, `contained` for one atom). On refusal the page says "That text changed before the edit arrived", as today (`apps/web/lib/visual.ts:1537`). |
| Undo                      | One history per person, shared with the source view (`Y.UndoManager`, `FileEditor.tsx:1005`). Opening and closing a construct is not an undo step; what was changed inside it is one step. Settling is never an undo step: it changes no text.                                                                                                                                                              |
| IME                       | The caret's paragraph is never re-broken, pinned or settled during a composition; it is laid out with the composing text as it stands when the composition ends. The composition test of `docs/accessibility.md` is extended to pinned lines.                                                                                                                                                               |
| Selection                 | By character through text, by whole unit over atoms and hard blocks. Shift+arrows cross columns and pages in reading order. A selection may span files.                                                                                                                                                                                                                                                     |
| Read-only roles           | A reviewer or viewer has a caret and can select, comment and propose; any change is turned away with the existing note (`visual.ts:312`).                                                                                                                                                                                                                                                                   |
| Screen readers            | The DOM order is the reading order (it is the galley). Pages and columns are layout only: sheets are `aria-hidden`. Headings are headings with levels. Everything said in colour is also said in words.                                                                                                                                                                                                     |
| Keys                      | All existing visual-view keys keep their meaning (`VISUAL_SHORTCUTS`, `visual.ts:168`). New: Mod+Shift+L swaps full-width Pages and Source mode (4.9) at the same place (Mod+/ is taken by the source editor's comment toggle); Mod+Alt+Up/Down moves by page; Alt+F10 says "Page 3 of 9, column 2, section 4.1" in the status line.                                                                        |

### 3.2 Construct by construct

"Delete across" means a selection that starts before the construct and ends after or inside it.
"SR" is what a screen reader is given.

| Construct                                            | On the page                                                                                                                                                                                                                                                                              | Click and caret                                                                                                    | Typing and Enter                                                                                                                                                                                      | Select and delete across                                                                                                                         | What opens it                                                                                                                                                 | SR and keyboard                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **Prose**                                            | Justified in the paper's type, hyphenated as TeX would.                                                                                                                                                                                                                                  | Caret at the character.                                                                                            | Reflows at once. Enter starts a paragraph (a blank line in the file); an empty one exists only on the page until typed in (`Phantom`, `packages/bridge/src/project.ts:9`).                            | Free. Joining two paragraphs removes the blank line between them (`acrossBlocks`, `packages/bridge/src/translate.ts:278`).                       | Nothing.                                                                                                                                                      | Plain text.                                                                                       |
| **Emphasis, bold, italic, typewriter**               | As printed.                                                                                                                                                                                                                                                                              | Caret inside keeps the style.                                                                                      | Mod+I, Mod+B wrap or unwrap by command (`Bridge.markCommand`, `bridge.ts:254`).                                                                                                                       | A selection that would cut a group in half is widened to the group for deletion and refused for copy (`sourceOf`, `bridge.ts:290`).              | Nothing.                                                                                                                                                      | Announced as emphasis or strong.                                                                  |
| **Headings and numbering**                           | The class's own style (learned: font, size, alignment, capitals, number style). The number is the build's (`labels` of the build); for a heading the build has not seen, the page counts on from the last known one and shows it in the same ink (a wrong guess is corrected at settle). | In the title text only; the number is not text.                                                                    | "Body text / Section / Subsection / …" in the toolbar, or `#` then space (`visual.ts:202`). Enter at the end starts a paragraph.                                                                      | Deleting from before a heading into it joins its words to the paragraph before (existing rule). The number cannot be selected.                   | Nothing: a heading's command never shows. A starred or optional-argument heading shows a small mark in the margin; Enter on the mark opens the whole command. | `role=heading` with its level; the number is part of its name.                                    |
| **Lists**                                            | Labels as the class prints them ("1)" in IEEEtran, learned from the PDF; a bullet otherwise).                                                                                                                                                                                            | In the item text.                                                                                                  | Enter adds an item; Enter in an empty item leaves the list; Tab and Shift+Tab nest once nested lists are parsed (new: today's parser has flat lists, `Body.list`). `-` or `1.` then space starts one. | Across items, free; across the list's edge, existing rules.                                                                                      | A custom label (`\item[...]`) opens as a chip.                                                                                                                | A list with items.                                                                                |
| **Inline maths**                                     | KaTeX in the paper's maths size, with the paper's macros (`mathMacros`, `packages/latex/src/macros.ts:284`).                                                                                                                                                                             | A click, or an arrow into it, opens it: `$…$` shown as source, caret inside, where it sits; a small preview above. | Typing edits the source; the paragraph reflows around the source's width. `$` typed in prose opens a new one.                                                                                         | Selected as one unit from outside; deleting it removes the whole formula. Inside, ordinary text editing.                                         | Caret entry.                                                                                                                                                  | A group "formula", read through KaTeX's MathML; when open, a text field named "LaTeX of formula". |
| **Display maths**                                    | KaTeX, numbered with the build's numbers (the numbered rows of `visual.ts:52-83`).                                                                                                                                                                                                       | Click or Enter opens the source in place, rendering kept below it.                                                 | Edits commit when left, as one contained command (`editMath`, `visual.ts:275`), so a co-author's concurrent change is not overwritten.                                                                | One unit.                                                                                                                                        | Click, Enter, or Alt+=.                                                                                                                                       | As inline; equation numbers are read.                                                             |
| **Labels**                                           | Nothing in the text. A small tag in the margin beside the labelled thing.                                                                                                                                                                                                                | Click the tag: a field with the key.                                                                               | Renaming offers to update its references (existing rename path, `packages/latex/src/labels.ts`).                                                                                                      | Goes with what it labels.                                                                                                                        | Click or Enter on the tag.                                                                                                                                    | "Label fig:wait" on the tag; reachable with Alt+M (margin items in order).                        |
| **References (`\ref`, `\eqref`, `\cref`)**           | The number as the build printed it; "?" with an outline until a build knows it.                                                                                                                                                                                                          | Click selects the chip; Enter opens a chooser of labels with their numbers and captions.                           | Typed over as a unit. Alt+R inserts one.                                                                                                                                                              | One unit.                                                                                                                                        | Enter or double click shows the command itself.                                                                                                               | "Reference to Figure 2".                                                                          |
| **Citations**                                        | As the build printed them ("[1]", "(Knuth, 1984)"), taken from the PDF text at that place; until built, the keys.                                                                                                                                                                        | Click selects; Enter opens the key chooser over the paper's bibliography (existing window).                        | Alt+C inserts. A space before it is kept as the tie it is.                                                                                                                                            | One unit.                                                                                                                                        | Enter.                                                                                                                                                        | "Citation: Knuth 1984, The TeXbook".                                                              |
| **Footnotes**                                        | A mark in the text, the note at the foot of the column where the mark's line falls, above a rule, in the footnote size from the look.                                                                                                                                                    | Click the mark jumps to the note; the note's text is edited in place.                                              | Typing in the note reflows the foot of the column.                                                                                                                                                    | Deleting the mark deletes the note (it is one `\footnote{…}`); the page says so in the status line and it is one undo.                           | Notes with content the parser does not read as prose open as source in place.                                                                                 | Mark is a link to the note; the note ends with "back to text".                                    |
| **Figures and captions**                             | The included picture at the size TeX gave it (rectangle from the build), or for a drawn figure the PDF region. Caption in the class's style with its number.                                                                                                                             | Click selects the float; click in the caption edits the caption as prose (`captionText`, `floats.ts:332`).         | Caption typing reflows the float's height.                                                                                                                                                            | A float is one unit; deleting it asks nothing and is one undo (today: a "Remove" button, kept for keyboard and SR).                              | Enter on the float opens its bar: Source, Caption, Placement, Label, Description (alt text, `altEdit`, `floats.ts:289`).                                      | `role=figure` named by its caption; the description is read; a missing one is said to be missing. |
| **Tables**                                           | A table `floatParts` reads (`floats.ts:213`) is drawn as a real table in the class's style; any other is the PDF region.                                                                                                                                                                 | Click a cell: the table becomes a grid, caret in the cell.                                                         | Cell text by command (`tableEdit`, `floats.ts:541`); Tab moves by cell; the bar adds rows and columns.                                                                                                | One unit from outside.                                                                                                                           | "LaTeX" in the bar shows the source in place.                                                                                                                 | A table with headers; cell coordinates read.                                                      |
| **Theorems and proofs**                              | The class's theorem head ("Theorem 1.") in its style, the body in its font (italic where the class says), the proof's end mark.                                                                                                                                                          | Body is prose.                                                                                                     | Enter inside adds a paragraph inside; Enter twice at the end leaves.                                                                                                                                  | Body free; the head goes only with the whole.                                                                                                    | The optional name ("[Zorn]") is text in the head; anything else opens the `\begin` line.                                                                      | A group named "Theorem 1"; proof ends with "end of proof".                                        |
| **Custom macros**                                    | A macro that only prints words is shown as those words (`textMacros`, `macros.ts:240`), in the look of the place; any other is shown as the PDF printed it at that place when the line map has it, else as a quiet chip with its name.                                                   | Click selects the unit.                                                                                            | Typed around, not into.                                                                                                                                                                               | One unit.                                                                                                                                        | Enter shows `\sys` as source in place; a macro's definition is reached with "Go to definition" (the preamble block or the macros file).                       | "Macro sys, prints Splice".                                                                       |
| **Unknown environments, TikZ, algorithms, listings** | The PDF region of the last build, in place, at its real size. Never a grey box. Never-built: its source in place with "appears after the build". While its source is newer than the picture, a thin progress line under it; the old picture stays until the new one swaps in.            | Click selects.                                                                                                     | Enter or a second click opens the source under the picture (CodeMirror with `cm-latex.ts` completion), committed as one contained command when left.                                                  | One unit.                                                                                                                                        | Enter.                                                                                                                                                        | `role=img`, named by caption or "LaTeX: tikzpicture, 5 lines"; Enter edits.                       |
| **Comments in the source (`% …`)**                   | Not printed. A small mark in the margin at the line.                                                                                                                                                                                                                                     | Click the mark: the comment's text in a margin note, editable.                                                     | —                                                                                                                                                                                                     | A deletion across a comment keeps the comment unless the whole paragraph goes (the splice leaves bytes it does not show, as today).              | Click or Alt+M.                                                                                                                                               | "Source comment: keep it short".                                                                  |
| **`\input` files**                                   | Their content, in place, as part of the paper; a mark in the margin where a file begins.                                                                                                                                                                                                 | As any text. Edits go to that file's own text.                                                                     | Typing at a boundary belongs to the file the caret came from.                                                                                                                                         | Across a boundary: allowed for plain deletion (one splice per file, in one undo step); a structural command across files is refused with a note. | The mark names the file; the source toggle opens that file.                                                                                                   | "Start of sections/intro.tex" on the mark.                                                        |
| **Preamble**                                         | Not on the page. A "Paper setup" strip in the details of the page's indicator (D7): class, options, packages, the paper's macros.                                                                                                                                                        | Fields for class options that change the look (paper, columns, point size); the rest opens the source.             | A change here rebuilds and relearns the look.                                                                                                                                                         | Cannot be selected with the text.                                                                                                                | "Open in source".                                                                                                                                             | A region named "Paper setup".                                                                     |
| **Title block**                                      | Where the class puts it. Title, authors and affiliations are drawn in place when their text is found on page 1 of the PDF in one style each (the IEEE fixture's are); otherwise the block is the PDF region.                                                                             | Click a field to edit its text (`\title{…}`, each `\author` piece) by command.                                     | Reflows the block; the body below moves at once and is corrected at settle.                                                                                                                           | The block is one unit; it cannot be deleted from the page.                                                                                       | Author markup beyond text (`\IEEEauthorblockA`, `\thanks`, `\orcid`) opens as source in place.                                                                | Title is `h1`; authors a list.                                                                    |
| **Abstract, keywords**                               | In the class's style (bold 9 pt with an italic run-in head in IEEEtran, learned).                                                                                                                                                                                                        | Prose.                                                                                                             | As prose.                                                                                                                                                                                             | As prose.                                                                                                                                        | Nothing.                                                                                                                                                      | A region "Abstract".                                                                              |
| **Bibliography**                                     | The reference list as printed: the PDF's text where the PDF has it, cut into entries (P52), not editable on the page.                                                                                                                                                                    | A click selects it; a click on an entry of it selected, or Tab then Enter, opens the entry's `.bib` record.        | —                                                                                                                                                                                                     | Not selectable with the text.                                                                                                                    | Click.                                                                                                                                                        | A list; each entry a link to its record.                                                          |
| **Broken LaTeX**                                     | The region keeps the last good text, dimmed, with the problem named (`bridge.lastGood`, `bridge.ts:51`).                                                                                                                                                                                 | Click opens it as source in place.                                                                                 | Fixing it there or in the source resumes it.                                                                                                                                                          | One unit.                                                                                                                                        | Click.                                                                                                                                                        | "Not valid LaTeX yet: unclosed brace", then the last good text.                                   |

### 3.3 Paste

Today a paste is its plain text; several paragraphs are taken only with nothing selected and the
caret at a place a block can go, and are otherwise refused with advice (`take`, `visual.ts:1496`).
Pages takes them:

| Source                                                       | Becomes                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LaTeX copied from PaperWeave (`LATEX_TYPE` on the clipboard) | As today: put in as LaTeX if it stands alone (`pasteable`, `packages/bridge/src/clipboard.ts`).                                                                                                                                                                                                                                                                                                                            |
| Word, Google Docs, a web page (`text/html`)                  | Paragraphs become paragraphs. Bold, italic and monospace become `\textbf`, `\emph`, `\texttt`. Lists become `itemize` or `enumerate`. Headings become the nearest level. Footnotes, comments, fonts, colours and sizes are dropped. Tables become a simple `tabular` if rectangular, else their text. Every character is escaped. A note says what was dropped: "Pasted 4 paragraphs. Left out: 2 footnotes, text colour." |
| Plain text with blank lines                                  | Paragraphs.                                                                                                                                                                                                                                                                                                                                                                                                                |
| With a selection                                             | The selection is replaced; if it spans blocks it is first deleted by the existing across-blocks rule, in the same undo step.                                                                                                                                                                                                                                                                                               |
| In the middle of a paragraph                                 | The paragraph is split there.                                                                                                                                                                                                                                                                                                                                                                                              |
| Into a formula, a cell, a caption                            | Plain text only, with what does not fit refused in words (`cellText`, `captionText`, `floats.ts:326-332`).                                                                                                                                                                                                                                                                                                                 |
| A picture                                                    | The existing upload-and-insert path (`onDropFiles`, `visual.ts:296`).                                                                                                                                                                                                                                                                                                                                                      |

A multi-block paste is one command built in the browser as exact LaTeX and sent through the
command path, so it lands whole or not at all and is one undo step. New work: the HTML reader and
the mid-paragraph and with-selection cases (task P35).

### 3.4 Accessibility

The app's bar is WCAG 2.1 AA, held by tests (`docs/accessibility.md`). For Pages:

- **Text stays text.** Real DOM text in reading order, a real caret, `contenteditable` with
  `aria-readonly` for read-only roles as now. No canvas text.
- **Reflow (1.4.10).** A fixed page cannot reflow to 320 CSS pixels. Below 40rem of view width,
  or at 400% zoom, Pages turns its slices off and shows the galley as one column in the same
  type ("Reading layout"; also a toolbar choice). Same DOM, same editing, no pages. This falls
  out of the layout design.
- **Motion.** Settling slides lines for 120 ms; with `prefers-reduced-motion` it does not animate
  (`app/next/motion.css` already switches all motion off).
- **Announcements.** Settling says nothing. A change in the number of pages is said politely
  ("The paper is now 9 pages"). A build that fails says so once. Opening a construct says its
  kind ("Editing LaTeX of equation 2").
- **Focus.** Settling, builds and other people's edits never move focus or the caret.
- **Colour.** Suggestions are struck through or underlined as well as coloured; a co-author's
  caret carries a name; "not in the PDF yet" is a bar and a status line, not a tint. The sheet is
  white with black ink in both themes, as paper and as the PDF is (decided, D10); a "dim page"
  choice for dark rooms is a later option.
- **Pointer-free.** Everything a click does, Enter does on the selected unit; margin items
  (comments, labels, source comments, file marks) are a list reached with Alt+M.
- **Not promised**, as in `docs/accessibility.md`: nobody has yet listened to this app with a
  real screen reader or typed with a real input method. Pages makes that gap matter more; the
  task graph has a paid session for it before the default flips.

### 3.5 The PDF button and its overlay

Pages has no PDF pane. The real PDF is reached from the page like this:

| Matter           | Rule                                                                                                                                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The button       | "PDF", in the Pages toolbar beside the status line. It is a button with `aria-haspopup="dialog"`. Before the first build it is still there, and the overlay says "No PDF yet. The first build is running."                                                                                        |
| What opens       | A modal overlay over the page (`components/ui/dialog.tsx` on `overlay-root.tsx`), holding the latest PDF that built, drawn by the existing `PdfView`, at its first page the first time and where it was left after that. The page behind is inert and dimmed.                                     |
| What it says     | One line above the PDF: when it was built ("Built at 14:02, 3 minutes ago") and the status, in words: "Matches the PDF", or "Your text is ahead of this PDF. Building…", or "The last build failed. This is the PDF from 13:40." The status is the status line's own, so the two cannot disagree. |
| While it is open | It follows the builds: when a newer PDF arrives, the overlay shows it and the line changes, politely announced. Zoom and scrolling are `PdfView`'s. Nothing in it edits the paper: clicks that edit in the PDF belong to Source mode (4.9).                                                       |
| Closing          | Esc, the Close button, or a click outside. Focus returns to the PDF button, and the caret and scroll of the page are as they were.                                                                                                                                                                |
| Download         | Not here: Download PDF stays in the Menu (`components/export-menu.tsx`).                                                                                                                                                                                                                          |
| Keyboard and SR  | Focus moves into the overlay and stays in it; the dialog is named "Compiled PDF" and described by the "built at" line.                                                                                                                                                                            |

The build itself does not depend on the overlay: it runs in the background 1.7 s after the last
key as now (4.5), and feeds settling, the look and the crops whether or not the PDF is ever
opened.

## 4. Architecture

### 4.1 The pieces

```
 Yjs text per file ──► parser (packages/latex) ──► bridge (packages/bridge) ──► ProseMirror doc
        ▲                                                   ▲                          │
        │ splices, commands (unchanged)                     │ filter/translate         ▼
        │                                                   │                  ┌──────────────┐
  sync server, command path                                 └──────────────────│  PagesView    │
                                                                               │ (new view)    │
 build worker ──► PDF, SyncTeX, log, aux                                       └──────┬───────┘
        │                                                                             │ asks
        ├─► look      (new: prelude numbers + PDF analysis)          ┌────────────────▼─────────┐
        ├─► line map  (new: TeX's lines as source offsets)   ───────►│ layout (new package,      │
        ├─► block rects (new: where each hard block landed)          │ pure TS, no DOM):         │
        └─► fonts     (new: the font files TeX used, as WOFF2        │ metrics, hyphenation,     │
                       + their metrics)                              │ line breaker, paginator   │
                                                                     └───────────────────────────┘
```

Nothing above the dashed boundary of "new" changes its contract: the Yjs text is the truth, the
parser is lossless, the bridge splices, the command path refuses stale text.

### 4.2 Rendering and layout

**Galley and slices.** The ProseMirror view renders the document as one normal-flow column, the
galley, as wide as the paper's column. A **slice** is a stretch of the galley, `[top, bottom)`,
with a place on a sheet: `{page, x, y}`. Every block lying inside one slice carries that slice's
offset (`position: relative`, a class per slice, so moving a slice is one rule). A paragraph that
crosses a slice boundary keeps one DOM element; its lines after the boundary are wrapped in an
inline decoration with the next slice's offset (a relatively positioned inline shifts each of its
line boxes). Sheets, column rules, page numbers and running heads are a layer behind the text,
`aria-hidden`.

Why this shape:

- The text is ordinary DOM in document order, so `prosemirror-view`, the caret, selection
  painting, IME, find-in-page and the accessibility tree need nothing special.
- An edit that adds a line reflows the galley by ordinary block layout; then only the blocks
  that sit on a slice boundary change (one per column), not every block after the caret.
- A page is a slice and a column is a slice: one column, two columns and the title block
  spanning both are the same mechanism with different slice tables.
- Turning the offsets off gives a reflowable reading layout for free (3.4).

**Lines are data.** A paragraph's element is `white-space: nowrap`; the layout gives it its line
ends as widget decorations (a `<br>`, with a hyphen before it where the line ends in a
hyphenation) and an inline decoration per line that sets `word-spacing`, which is how TeX
justifies (one glue ratio per line). A screen reader hears a hyphenated word whole, on the line
it starts on: the hyphen says the rest of the word, and the next line's first piece of text is
`aria-hidden`, its other words said after the break (A11Y-WORDS, `lines.ts` `goesOn`). The browser never chooses a break. This is what makes
pinning possible at all: a settled paragraph is the same DOM with TeX's line ends in the
decorations.

**The line breaker** (`packages/layout/src/breaker.ts`, new, pure). Input: a paragraph as boxes,
glue and penalties built from the bridge's pieces (text runs with their font, atoms as boxes with
measured width, ties as forbidden breaks, the parser already knows `~` and `\,`); the column
width; TeX's parameters from the look. Two policies:

- **`tex`**: Knuth and Plass's total-fit algorithm with TeX's demerits, two passes and the
  emergency pass, fitness classes, hyphenation by Liang's algorithm with TeX's patterns
  (`hyphen.tex` is in the image) and the paper's `\hyphenation` exceptions. The probe's 280-line
  version is the seed (`probe/kp.mjs`).
- **`first-fit`**: what a browser does; kept as a baseline and a fallback.

While the caret is in a paragraph and keys are arriving, lines **above the caret's line are
frozen** and only the rest is re-broken, so text above the caret does not shuffle as you type
(total-fit would otherwise move earlier lines). The full paragraph is re-broken when the caret
leaves it or the build settles it. Neither happens inside a click: while a press on the pages is
under way (until the pointer is up and no second press of a double click can come), the layout is
not made again, so that the lines do not move from under the pointer (`pressOf`, `view.ts`).

**Metrics** (`packages/layout/src/metrics.ts`). The breaker needs widths, kerns and ligatures. Two
providers behind one interface: (a) tables made from the `.tfm` files TeX used (pdfLaTeX; a few
kilobytes of JSON per font, from the font service); (b) the browser's own measurement of the
loaded font, cached per word (XeLaTeX and LuaLaTeX, whose fonts are OpenType and are shaped the
same way by the browser). A unit test holds that the WOFF2 the page draws with has the advances
of its table.

**The paginator** (`packages/layout/src/paginate.ts`, new, pure). Input: for each block its
height in lines (from the breaker), its kind and its keep rules; the slice shape of each page
from the look (first page with a title block, later pages; column count; column height in lines).
Output: the slice table and, for each block, the slices it lies in. It imitates LaTeX's page
builder only as far as the settled pages cannot supply:

- **Lines** fill a column to its height; club and widow penalties from the prelude; a heading is
  kept with the two lines after it.
- **Floats keep their place until told otherwise** ("float inertia"): a figure stays in the
  column and at the top or bottom where the last build put it, relative to its first reference;
  a new float goes to the top of the next column with room. LaTeX's float rules are not
  reimplemented; the build corrects.
- **Footnotes** take room at the foot of the column their mark's line falls in; the usual
  two-step (place the line, reserve the note, move the line on if the note no longer fits).
- **Displays, tables, crops** are boxes with a known height: KaTeX's measured height or the
  build's rectangle.
- **Vertical glue.** Settled columns use the real baseline of every line from the line map, so
  they are an exact copy. Live columns space paragraphs and headings by the look's values and,
  if the class is `\flushbottom` (IEEEtran is), stretch the gaps between blocks to fill.
  Settled pages break where the build's do (G1-F22). What the map does not prove (a heading, a
  display) is set in the room the build left between the blocks it does prove: a display the page
  draws taller than TeX's is fitted into that room and never pushes a proven line off its page. A
  heading stays with its paragraph through a `\label`. A float is drawn once, where the build put
  it, out of reading order, and the text is set as if it were not among it.
- **Incremental.** Everything before the first changed block is kept. After it, the paginator
  runs forward and stops as soon as a column ends on the same block and line as before (a float
  or the end of a section usually absorbs the change within a page or two).

**Virtualisation.** Blocks further than 1.5 screens from the viewport are drawn in a cheap form:
the paragraph's text in one positioned box with `content-visibility: auto` and a fixed
`contain-intrinsic-size`, no line decorations, crops not decoded. They stay in the DOM, so
find-in-page, selection across the document and screen readers still see them (today's visual
view does the same per block, `docs/benchmarks.md`). An IntersectionObserver upgrades and
downgrades blocks. Crops are `ImageBitmap`s in a least-recently-used cache of 24.

**Where the work runs.** The caret's paragraph is broken synchronously in the keystroke's task
(about a millisecond). Slices near the viewport are updated in the same frame. The rest of the
document is repaginated in a worker (`apps/web/lib/pages/layout.worker.ts`) and applied in idle
slices; scrolling to a page that is not yet up to date applies it first.

**Width.** Pages is mounted at the full width of the workspace: in Pages the PDF pane and its
divider are not mounted (the pane lives in `app/projects/[id]/files/Workspace.tsx`, which
learns which view is showing from `lib/workspace-bus.ts`). The sheets are centred on the desk
with the margin lane beside them; "Fit page" and "Fit width" zoom against the whole view, so a
Letter page with its lane fits a laptop screen at a readable size, which it could not beside a
PDF pane. Nothing in the layout reads the PDF pane: the PDF document the crops need is opened
by Pages itself, in the background (4.6).

**The highest technical risk is here**: that `prosemirror-view` stays well-behaved when its text
is broken by widget decorations and shifted by relative offsets (caret at line ends, arrow keys
across slices, composition next to a decoration, selection painting across the gutter). It is the
first spike in the task graph (P01), with two ways back: keep the galley unsliced for the first
milestone on a one-column class (pages become gaps in one column, which needs no offsets inside
a paragraph), or, last, a view of our own on the EditContext API (Chromium only, and it would
need its own accessibility tree; not recommended).

### 4.3 Staying a byte-exact projection

Nothing here writes LaTeX in a new way.

- **Typing** is `Bridge.filter` → `translate` → `splice` on `Y.Text` (`bridge.ts:85-177`): the
  edit is a list of `{from, to, insert}` at source offsets, checked against the parsed model, and
  refused if the page cannot express it.
- **The projection** is `projector(schema)` over the parser's blocks (`project.ts:38`), reusing
  the node of every unchanged block. Pages adds to the schema (`packages/bridge/src/schema.ts`)
  only what the parser must first supply: `footnote`, nested lists, a float node with a caption
  as editable content, a theorem wrapper. Each needs the parser to give the piece its offsets, so
  each is a parser change with its own lossless test (`packages/latex/src/parse.ts`), listed as
  separate tasks; until one lands, that construct is an atom as today.
- **Layout is not in the document.** Line ends, slices, pins and page breaks are decorations and
  styles computed from the document. They are never steps, never in the undo history, never in
  Yjs. A build cannot change a byte.
- **Structural edits** keep going through `runCommand` with `expected` text and, for one atom,
  `contained: true` (`commands.ts:29-48`). Opening a formula or a hard block and leaving it is
  exactly today's `editMath` and `editAtom` contract (`visual.ts:275-290`) with a different
  editor in front.
- **Where today's machinery falls short, plainly:**

| Gap                                                                                                                                         | Why it matters for Pages                                       | New work                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One bridge is one file (`Bridge` takes one `Y.Text`, `bridge.ts:67`); the editor page is one file (`FileEditor.tsx`).                       | Pagination is of the paper, not of a file.                     | A paper document made of file parts, each with its own bridge, with positions routed to the right file (P36, L).                                                                           |
| The sync server allows a person two connections to a file and three in all (`apps/sync/src/sync.sandbox.test.ts:1794`).                     | A ten-file paper needs ten texts open.                         | Several files on one connection, or a higher cap for one paper's files (P36a, M, needs sign-off: it is a limit set for safety, `docs/status.md` "Connections are capped for each person"). |
| The parser has flat lists, no footnote or float content as editable pieces, `raw` for the title commands.                                   | Those would be atoms on the page.                              | Parser tasks P28, P27, P29a, P20a (a serial chain): each additive, each with the lossless property test.                                                                                   |
| SyncTeX is per source line ("known to the nearest space", `synctex.ts:5`).                                                                  | It cannot say where in a long source line a printed line ends. | The line map (4.5).                                                                                                                                                                        |
| The marker map marks formulas, citations, captions and sentences, not blocks, and is pdfLaTeX only (`docs/pdf-edit-mvp.md` "Known limits"). | Hard blocks need rectangles for every engine.                  | Block rectangles from SyncTeX with clamping first (P10), block markers after (P11).                                                                                                        |
| Multi-paragraph and rich paste are refused or flattened (`visual.ts:1496-1535`).                                                            | Owner asked for Word paste.                                    | P35.                                                                                                                                                                                       |

### 4.4 Learning a paper's look

A **look** is a JSON document made by the worker after a successful build and stored with it
(`builds.look`, a new nullable column, as `0042_edit_map.sql` did for the edit map). It is keyed
by what can change it: the class, the preamble, the paper's own `.cls`, `.sty` and font files and
the compiler, so body edits reuse it. Three sources, in order of trust:

1. **TeX's own numbers: the prelude.** One line added before the root file is read:
   `\AtBeginDocument{\typeout{PWLOOK …}}`, printing lengths and parameters into the log. It makes
   no box, no glue and no whatsit, so it cannot move anything; a sandbox test holds that the PDF's
   text items are identical with and without it (the comparison `pageMatches` already does,
   `packages/latex/src/markmap.ts`). The probe printed, for six papers:
   page and text sizes, `\columnsep`, margins, `\topskip`, `\baselineskip`, `\parindent`,
   `\tolerance`, `\pretolerance`, `\hyphenpenalty`, `\emergencystretch`, the demerits, club and
   widow penalties, the body font's name and its six `\fontdimen`s, the space factor of a full
   stop. To add: the same for `\small`, `\footnotesize`, `\large` and the other sizes;
   `\abovedisplayskip`; `\textfloatsep`; `\footnotesep`; whether `\flushbottom`; the language.
2. **The PDF** (pdf.js text items and fonts; `probe/look.mjs` is the seed):
   - the page as shipped (size, rotation) and the columns as shipped: histograms of where full
     body lines start and end;
   - the body font and size: the font and size that set the most characters;
   - line spacing: the commonest baseline step inside a column;
   - **styles found by matching the source to the print**: the parser knows each heading's
     title, each caption's text, each list's first words, each theorem's head, the abstract's
     first words. Finding those strings on the page gives the font, size, alignment, capitals,
     number format and the space around each kind. This is what replaces per-class CSS;
   - page numbers and running heads: short lines outside the text block that recur.
3. **The fonts TeX used.** The end of the log names every font file embedded
   (`<…/utmr8a.pfb>`); the worker serves each as WOFF2 with its kerns and ligatures, and its
   metrics as a table. For the common families the image already holds OpenType with the same
   metrics (`tex-gyre`, Latin Modern, `infra/tex/Dockerfile:17-18`), so the first step is a table
   from TeX font name to those files; converting arbitrary Type 1 fonts is a later task with a
   spike before it (P03). Until the full font arrives, and for a font we cannot serve, the page
   draws with the PDF's embedded subset through pdf.js (shown to load and to have the right
   widths for Type 1 text fonts; no kerns, missing glyphs fall back).

Each value carries where it came from and a confidence. A look that cannot be trusted (few lines
of prose, bitmap fonts, a class that changes columns mid-paper) says so, and Pages shows an
honest note, "Approximate layout: this class is new to PaperWeave", rather than a wrong page that
looks sure. The four named classes are fixtures in the fidelity suite and have a checked-in look
each, used before a paper's first build.

What the probe found on five papers (details and the failed sixth in `probe/README.md`):

|                                                                      | Recovered from the PDF alone | Error against TeX                                                           |
| -------------------------------------------------------------------- | ---------------------------- | --------------------------------------------------------------------------- |
| Page size, column count                                              | 5 of 5                       | exact (and right where TeX's own registers are wrong: A4, acmart's columns) |
| Margins, column width and gap, line spacing, indent                  | 5 of 5                       | within 0.1 pt                                                               |
| Body font and size, heading fonts, sizes, alignment, numbering style | 5 of 5                       | names exact                                                                 |
| Top and bottom of the text block                                     | 2 of 5 (the two long papers) | 0.3 pt; unknown or wrong on one- and two-page papers → from the prelude     |
| Line-breaking parameters, word-space glue                            | 0 of 5                       | not in a PDF → from the prelude                                             |

### 4.5 Instant, then corrected

**The line map.** After each build the worker makes, from the PDF's text items, SyncTeX and the
parsed source, a map from every prose block to the lines TeX made of it:

```ts
type LineMap = { v: 1; revision: string; blocks: BlockLines[]; pages: PageBox[] };
type BlockLines = {
  file: string;
  from: number;
  to: number; // the block, as source offsets in the built revision
  hash: string; // of the block's source text, to carry it forward
  lines: {
    page: number;
    x: number;
    y: number;
    width: number; // baseline, PDF points
    to: number; // source offset where the line ends
    hyphen: boolean;
  }[];
  confidence: 'exact' | 'partial' | 'none';
};
```

How: SyncTeX gives the pages and line boxes a source line made (`toPdf`,
`packages/latex/src/synctex.ts:123`), which finds the paragraph on the page and in its column;
pdf.js gives the words on each of those lines; the bridge's pieces give the paragraph's displayed
words with their source offsets. The two word sequences are aligned (a diff over words, anchored
on words that occur once), and a line end is accepted only where the words on both sides of it
align to adjacent pieces of the source. A paragraph with any unaligned line end is `partial` and
is not pinned. This is new work and the second spike (P02); the probe did the first half (TeX's
lines from the PDF, per paragraph) but not the alignment to source offsets, so its accuracy is
not yet measured. The marker map, where a build has one, cross-checks it: every marked formula
and citation must fall on the line the line map says.

It is computed in the same worker job that reads the PDF for the edit map, costs about what the
probe's look extraction cost (1.3 to 1.6 s for 18 to 29 pages in Node, not optimised), and is
stored gzipped beside the build.

**Settling**, when a line map arrives:

1. **Carry.** For each block of the map, find it in the text as it is now: same hash at the place
   the Yjs positions give, the test `carrySpan` makes for a piece (`packages/server/src/pieces.ts:207`).
   Unchanged blocks are **pinned**; changed blocks stay live.
2. **Hold back** any block with the caret in it and a key in the last second, any block in an IME
   composition, and any block with an open construct. They settle on a later build or when left.
3. **Apply** in one animation frame: swap the line decorations of pinned blocks, replace the
   slice table for pages that are wholly pinned with TeX's real positions, repaginate from the
   first live block on.
4. **Keep the eye still.** The line with the caret (or, without focus, the first visible line)
   is kept at the same height in the window by adjusting the scroll position in the same frame.
   Lines that changed slide over 120 ms; nothing else animates.
5. **Say little.** The status goes from "Building…" to "Matches the PDF". No toast.

Because the page's own breaker already agrees with TeX on most paragraphs (probe: 92% on the CVPR
paper), most settles change nothing visible. Where it does not (probe: 58% on acmart; both
measured before a kerning fix, to be re-measured in P14; whose
`microtype` we do not model), settles are visible and frequent; section 8 has the mitigation.

**The loop's timing today**: a build starts 1.7 s after the last key (`STILL_MS`,
`apps/web/lib/autobuild.ts:26`); a warm small paper builds in about 1 s (`docs/benchmarks.md`),
the corpus papers in 5 to 9 s (`docs/pdf-edit-mvp.md`). So the correction lands 3 to 11 s after
typing stops. Making builds faster is outside this design; it is the cheapest way to make Pages
feel more exact, and is noted for the owner.

### 4.6 Hard parts from the PDF

- **Which blocks.** Every block the projection cannot draw: `raw` bodies (unknown environments,
  TikZ, algorithms, listings, complex tables), floats whose content is drawn, the bibliography,
  and a title block that could not be matched.
- **Where they are.** Per build, a rectangle per block and page (`BlockRect`), from SyncTeX: the
  union of the records whose line lies in the block, clamped to its column or the text width,
  with records at the page origin dropped. The probe found the right vertical extent for both
  figures of the TikZ fixture and the two faults that the clamping answers. Step two: a pair of
  position markers around the block in the marked build (`markers.ts` gains a `block` kind),
  which gives exact corners for pdfLaTeX papers.
- **How they are drawn.** Pages has no PDF pane to borrow a document from, so it opens the
  latest build's PDF itself, once per build and in the background, with pdf.js
  (`apps/web/lib/pages/pdfdoc.ts`, new; the bytes are the ones the PDF overlay and Source's pane
  fetch, so the browser's cache serves all three). A page of it is rendered through a viewport
  that maps the rectangle to a canvas at the device's pixel ratio; the result is kept as an
  `ImageBitmap`, keyed by build and block. Only pages that hold a crop near the window are
  rendered. Crops are vector-sharp at any zoom
  because they are re-rendered, not scaled.
- **Staying honest between builds.** A crop belongs to a block by the same carry test as lines.
  If the block's source has changed, the old picture stays with a thin progress line until the
  build that includes the change; if the build fails, the picture stays and the line turns into
  "This did not compile", linked to the log. A block that has never been built shows its source.
- **Inline unknowns** (a custom macro that prints something we cannot work out): the PDF's text
  for that stretch, from the line map, in the surrounding style. If the map has nothing, a chip
  with the macro's name. No picture is cut for inline things: baselines would not line up.

### 4.7 Collaboration and review on the page

Every anchor in the product is already a pair of Yjs positions in a file's text: threads
(`Thread.from/to`, `packages/server/src/threads.ts:28`), proposals (`Proposal.from/to` with
`expected`, `proposals.ts:23`), other people's carets (awareness, as source offsets,
`visual.ts:291`). Pages maps a source offset to a document position with `fromSrc`
(`project.ts:146`) and a position to a place on a sheet with the view's own `coordsAtPos`. So:

- **Carets and selections**: the existing `carets()` decorations, unchanged; plus a small flag at
  the window's edge when someone is on a page out of sight.
- **Margin comments**: the lane beside each sheet lists threads at the height of their anchor;
  cards are pushed down to avoid overlap (one pass, top to bottom) and the focused one is pulled
  level with its text. Data, actions and wording are those of `Threads.tsx` and
  `components/review-card.tsx`; the drawer stays for the full list and filters. When the pane is
  too narrow for a lane, comments are marks in the margin that open the drawer.
- **Inline suggestions**: an open proposal is drawn where it applies: its stretch struck through
  (an inline decoration), its replacement after it (as extra runs the breaker lays out, drawn as
  widgets, so the paragraph makes room and is live while the suggestion is open). Accept and
  Reject on the margin card and from the keyboard call the existing routes (`acceptProposal`,
  `closeProposal`); stale and place-lost states (`Proposal.stale`, `placeLost`) show on the card
  as they do in `Proposals.tsx`. A replacement that is not plain prose is shown as its LaTeX.
  Suggestions are never in the PDF (they are stored beside the source, `docs/plan.md`), so a
  paragraph with one open is "not as the PDF" by design, and says so.
- **The Assistant**: selecting text shows the existing selection menu
  (`components/selection-menu.tsx`) with "Ask the Assistant"; the answer's edit is filed through
  `proposeAssistantEdit` (`packages/server/src/assistant.ts:509`) and appears as an inline
  suggestion with its claim flags, like anyone's. The Assistant panel stays for conversation.
  Nothing is sent to a model unless the owner has turned it on, as now.
- **Language findings**: the existing marks plugin (`visual.ts:1004-1050`), unchanged.

### 4.8 What is reused and what is replaced

| Today                                                                                          | In Pages                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/latex`: parser, `reparse`, labels, macros, floats, SyncTeX, markers, marker map      | Reused. Extended: footnote, nested list, float and title pieces; `look.ts`, `linemap.ts`, `blockrects.ts`; a `block` marker kind.                                                                                                                                               |
| `packages/bridge`: schema, projector, `translate`, `Bridge`, clipboard                         | Reused. Extended: new node kinds; a multi-file wrapper; rich paste.                                                                                                                                                                                                             |
| `packages/server`: `runCommand`, proposals, threads, assistant, pieces                         | Reused unchanged. New: reading a build's look, line map and block rectangles.                                                                                                                                                                                                   |
| `apps/workers`: `compile.ts`, `editmap.ts`, the build cache                                    | Reused. New: the prelude line in the build; a `look` and `linemap` job after it; a font service.                                                                                                                                                                                |
| `apps/web/lib/visual.ts` (2,082 lines): `createVisual`                                         | **Replaced** by `apps/web/lib/pages/` in parts. Carried over as they are: the marks plugin, carets, `/` menu, shortcuts, paste entry points, find and replace, `renderMath`. Replaced: the node views (`visual.ts:462-1000`), the flow layout, the "Edit in source" blocks.     |
| `FileEditor.tsx` (2,366 lines)                                                                 | Kept as the frame for Source mode, sync, presence, undo and the toggle. Its visual branch mounts `PagesView` at full width; the per-file page gains a paper-wide mode.                                                                                                          |
| `files/Workspace.tsx`, `Panes.tsx`, `components/ui/resizable.tsx`, `lib/workspace-bus.ts`      | Reused. The text and PDF panes with their divider are mounted in Source mode only; in Pages the view has the whole width.                                                                                                                                                       |
| `Threads.tsx`, `Proposals.tsx`, `review-card.tsx`, `assistant-panel.tsx`, `selection-menu.tsx` | Reused for data and actions. New: the margin lane and inline drawing.                                                                                                                                                                                                           |
| `PdfView.tsx`, `BuildPane.tsx`, `pdf-toolbar.tsx`, `pdfsync.ts`, `PdfEdit.tsx`                 | The PDF pane is Source mode's (4.9) and is not shown beside Pages. In Pages, `PdfView` is reused inside the PDF overlay (3.5), wrapped and not edited, and the crop renderer opens the PDF itself (4.6). Edit-in-the-PDF stays behind its flags and works in Source's PDF pane. |
| `components/export-menu.tsx`                                                                   | Unchanged: Download PDF stays in the Menu.                                                                                                                                                                                                                                      |
| `cm-latex.ts`                                                                                  | Reused for Source mode (completion, folding, the build's errors in the gutter) and for the small editors of open hard blocks and displays.                                                                                                                                      |
| `app/next/text.css`                                                                            | Replaced for Pages by `app/next/pages-view.css`; kept until the old view is removed.                                                                                                                                                                                            |
| KaTeX                                                                                          | Reused, with MathML output added for screen readers.                                                                                                                                                                                                                            |

### 4.9 Source mode

Source mode is the other side of the toggle: the whole file as LaTeX with the compiled PDF
beside it, arranged as Overleaf arranges it, in PaperWeave's own colours, type and controls
(the tokens of `app/next.css`, Atkinson Hyperlegible, the kit's buttons). Nothing of Overleaf's
branding, wording or source is used; the arrangement is what is familiar. Almost all of it
exists already, from PR #333's workspace, and this section says which part does what. Two
parts are new: syntax colours, and the double-click from code to PDF.

```
┌ app bar: Menu, title, people, Share, History, Review, Assistant ───────────────────────────┐
├ toolbar: [Pages | Source]   file path · line, column                                       │
├───────────┬──────────────────────────────────────┬─┬─────────────────────────────────────┤
│ file tree │ 11  and the visual view is \emph{…}  │┃│ [Recompile ▾] ⚠ 1  Logs      − 100% + │
│  main.tex │ 12  a splice of a few characters, …  │┃│ ┌─────────────────────────────────┐ │
│  sections │ 13                                   │┃│ │ the compiled PDF                │ │
│   intro   │ ⚠ 14  \todo{cite a second system}    │┃│ │                                 │ │
│  refs.bib │ gutter: line numbers, folds, errors  │┃│ └─────────────────────────────────┘ │
└───────────┴──────────────────────────────────────┴─┴─────────────────────────────────────┘
                                             the divider: drag, or arrow keys
```

| What the owner asked for                                    | What supplies it                                                                                                                                                                                                                                                                                                                                       | New work (P23b)                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code on the left, the PDF on the right, a draggable divider | `app/projects/[id]/files/[fileId]/Panes.tsx` over `components/ui/resizable.tsx` (`react-resizable-panels`): the two panes, a handle that is a focusable separator ("Resize the editor and the PDF"), sizes kept in this browser, the PDF redrawn at its new size on release. Mounted by `files/Workspace.tsx` inside `components/workspace-shell.tsx`. | Mounted in Source only (P04 hides the pane and the handle in Pages). The spec checks drag, arrow keys and that the size is kept.                                                                                                                                                                                                              |
| Recompile, with its options, and Logs above the PDF         | `components/pdf-toolbar.tsx`, drawn by `BuildPane.tsx`: the split `[Recompile ▾]` button (its menu: Compile automatically, Recompile with its shortcut, when it was last built), the diagnostics badge, Logs, Download PDF, Open in a new tab, Jump to source, and the zoom cluster.                                                                   | None in the toolbar itself beyond what the spec finds. Further options (stop on first error, a draft build) are not built here: they belong to the build-speed track (D9).                                                                                                                                                                    |
| The file tree                                               | `components/file-sidebar.tsx` in the shell's sidebar (`workspace-shell.tsx`): folders, file kinds, new file, rename, the collapse control.                                                                                                                                                                                                             | None. It is the same sidebar in Pages and in Source, so a file chosen in one is open in the other.                                                                                                                                                                                                                                            |
| Line numbers and errors in the gutter                       | The CodeMirror editor of `FileEditor.tsx`: `lineNumbers()`, and from `lib/cm-latex.ts` the fold gutter, bracket matching and the lint gutter fed with the build's diagnostics (`mapDiagnosticsToCodeMirror`, `diagnosticMatchesFile`).                                                                                                                 | None.                                                                                                                                                                                                                                                                                                                                         |
| Syntax colours                                              | **Not there today**: the source editor has no highlighting (it marks special characters only). The pieces are installed: `StreamLanguage`, `HighlightStyle` and `syntaxHighlighting` of `@codemirror/language`, and `@lezer/highlight`.                                                                                                                | **A small LaTeX tokenizer and a highlight style** (`lib/cm-latex-highlight.ts`, new; no new dependency): commands, environment names, braces and brackets, maths, comments, and the keys of `\cite`, `\ref` and `\label`, coloured from the theme tokens, with contrast checked by axe in light and dark. It is the largest new part of P23b. |
| Completion                                                  | `lib/cm-latex.ts`: `createLatexCompletionSource` over `LATEX_COMMANDS` and `LATEX_ENVIRONMENTS`, the paper's citation keys, labels and pictures (`createLatexDataCache`), `\begin` closing its environment (`applyBeginEnvironment`), and Mod+S or Mod+Enter to build (`createLatexCompileKeymap`).                                                    | None.                                                                                                                                                                                                                                                                                                                                         |
| Double-click between code and PDF, both ways                | `lib/pdfsync.ts`: `showInPdf` and `showInEditor` with `onShow`, over SyncTeX. PDF to code exists: a double-click on a page (`PdfView.tsx`, the `dblclick` listener) puts the caret on the line and the word (`BuildPane.tsx`). Code to PDF exists as a key and a button (Mod+Shift+Enter, the toolbar's arrows in `workspace-shell.tsx`).              | **A double-click in the code shows that place in the PDF**: one DOM handler in the source branch of `FileEditor.tsx` that calls `showInPdf` with the line and the share along it. The word is still selected, as a double-click does; the key stays.                                                                                          |
| Edit-in-the-PDF clicks                                      | `PdfEdit.tsx` behind its flags (PR #335), hooked into `BuildPane.tsx`: a single click on a citation or a formula in the PDF opens its source for editing.                                                                                                                                                                                              | None. They work in Source's PDF pane, the only place a PDF pane is; a single click edits, a double-click goes to the code, as `PdfView` already tells them apart.                                                                                                                                                                             |

**The toggle.** Mod+Shift+L, or the Pages and Source control in the toolbar, swaps the two at
the same place: from Pages, the source caret lands in the word the page's caret was in
(`switchTo` in `FileEditor.tsx`, with `fromSrc` and `toSrc` of the projection) and the PDF pane
scrolls to it (`showInPdf`); from Source, the page scrolls to the caret's character and the PDF
pane is gone. The undo history is one across both (3.1). The build, its status and its
diagnostics are the same object in both modes: Pages shows them as the status line and the PDF
overlay, Source as the toolbar above the PDF and the marks in the gutter.

**What Source mode is not.** It is not a third editor: it is today's source view and today's
PDF pane. No part of Overleaf is read or copied. The old visual view's "Edit in source" jumps
are replaced by the toggle.

## 5. Performance budget

Reference machine: the CI runner of `docs/benchmarks.md` (4 cores of a 2.1 GHz Xeon), headless
Chromium, the generated 30-page two-column paper (about 600 blocks, 1,500 lines, 15 hard blocks;
fixture made in P43). Targets are 95th percentiles unless said; "CI ceiling" is the number the
test fails at, set above the target as `bench.sandbox.test.ts` does, so only a real slowdown
trips it.

| What                                                                                   | Target                                                                   | CI ceiling                                          | How it is met                                                                                                                                                                                                                                       | How it is measured                                                                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Key press to painted character, typing mid-paper                                       | ≤ 16 ms (one frame)                                                      | 50 ms (the spec's editor budget, `docs/spec.md` §8) | Native text input; one paragraph re-broken (≤ 1 ms); frozen lines above the caret; no layout outside the caret's slices in the key's task                                                                                                           | `tests/e2e/pages.perf.spec.ts`: 200 keys 70 ms apart, Event Timing `duration` per key; also asserts no long task over 50 ms |
| Break one 120-word paragraph (`tex` policy)                                            | ≤ 1 ms median                                                            | 5 ms                                                | Items cached per block; widths from tables; active list bounded                                                                                                                                                                                     | `packages/layout/src/breaker.bench.test.ts`                                                                                 |
| An edit on page 3 that adds a line: window correct                                     | same frame                                                               | 50 ms                                               | Galley reflow is browser block layout; only boundary blocks change                                                                                                                                                                                  | perf spec: screenshot diff of the viewport one frame after the key                                                          |
| … and the other 27 pages correct                                                       | ≤ 150 ms, in idle slices                                                 | 500 ms                                              | Paginator stops at the first unchanged column end; worker; chunked application                                                                                                                                                                      | perf spec: time until the last page's slice table matches a from-scratch layout                                             |
| Lay out the 30-page paper from nothing (all paragraphs broken, paginated)              | ≤ 250 ms in the worker                                                   | 1.5 s                                               | Pure functions over arrays; pinned blocks need no breaking                                                                                                                                                                                          | `packages/layout/src/layout.bench.test.ts`                                                                                  |
| First page readable after the file's text arrives, warm (look, line map, fonts cached) | ≤ 400 ms                                                                 | 2 s                                                 | Page 1 is pinned from the line map; fonts preloaded from the look; later pages cheap                                                                                                                                                                | perf spec: navigation to first paint of a text line in the body font                                                        |
| The same, cold (no build yet for this revision)                                        | ≤ 1.2 s                                                                  | 4 s                                                 | Class's checked-in look; breaker on the first two pages only                                                                                                                                                                                        | perf spec                                                                                                                   |
| Scrolling through 30 pages                                                             | no frame over 32 ms                                                      | 100 ms                                              | `content-visibility`, cheap far blocks, crops decoded near the window only                                                                                                                                                                          | perf spec: scripted wheel, frame times from `requestAnimationFrame`                                                         |
| Memory, 30 pages open                                                                  | ≤ 150 MB of JS heap, ≤ 25,000 DOM nodes, ≤ 60 MB of canvases and bitmaps | 300 MB / 50,000 / 150 MB                            | Crop cache of 24; no PDF pane is mounted in Pages, the background PDF document renders only pages that hold a near crop, and the PDF overlay draws pages only while open, letting go of those out of sight as `PdfView` does (`docs/benchmarks.md`) | perf spec: `performance.measureUserAgentSpecificMemory`, node count, sum of bitmap sizes                                    |
| Build finished to page settled                                                         | ≤ 400 ms                                                                 | 2 s                                                 | Line map small (a few kilobytes a page gzipped, an estimate); applied in one frame; nothing recomputed for pinned blocks                                                                                                                            | perf spec with a prepared build: from the build's `ready` to the status "Matches the PDF"                                   |
| Line map and look on the worker, 30 pages                                              | ≤ 1.5 s after the PDF                                                    | 10 s                                                | One pass of pdf.js text content, shared with the edit map job                                                                                                                                                                                       | `apps/workers/src/bench.sandbox.test.ts`, new rows                                                                          |
| Another person's keystroke to my page                                                  | ≤ 250 ms (today's limit, `tests/e2e/spike.spec.ts`)                      | unchanged                                           | Same sync path; their paragraph is re-broken on my side like my own                                                                                                                                                                                 | the existing test, pointed at Pages                                                                                         |

Fidelity is budgeted too, and tracked the same way (P45), per class fixture and corpus paper:
share of prose paragraphs whose live lines equal TeX's (target ≥ 85% without `microtype`, reported
not gated with it); share of settled pages within 0.5 pt of the PDF at every line (target 100% of
pinned pages); page count right before the build (target ≥ 90% of edits in a replayed session).

## 6. Milestones

**M1: the feel, on `article`** (the first milestone; one class, one file, 27 of the 67
tasks). A single-file `article` paper (the Blank Article template) behind a flag, pdfLaTeX:

- sheets with the learned geometry; Latin Modern from the image (no font conversion yet);
- prose, emphasis, headings with numbers, flat lists, inline and display maths opening in place;
- typing reflows across pages at once; the `tex` breaker; frozen lines above the caret;
- the build settles the page: line map, pinning, scroll held, status line;
- every block the page cannot draw is the PDF region, opening in place as source;
- Pages at the full width of the workspace, with no PDF pane; the PDF button and its overlay
  ("built at", "Matches the PDF" or not);
- the toggle at the same place, to Source mode in the Overleaf layout: file tree, code,
  divider, the PDF under Recompile and Logs, double-click both ways;
- the perf spec running in CI with the keystroke, reflow, first-view and settle rows;
- comments, suggestions and presence still work through today's drawer and decorations (the
  marks and carets plugins are carried over as they are); no margin lane yet.

It proves or disproves the three things everything else rests on: text broken by decorations is
pleasant to type in; the line map is right; settling is calm. The owner tries it (gate G1) before
the two-column work is built on it, and at the same gate checks that Source feels like Overleaf
and that the PDF button answers "does it match?".

**M2: IEEEtran two columns** (slices across columns, floats, footnotes, the title block, the
font service for Times). **M3: together** (multi-file papers, margin comments, inline
suggestions, the Assistant on the page). **M4: any class** (acmart, amsart, own-class papers,
XeLaTeX and LuaLaTeX, the fidelity suite as a gate). **M5: replace** (Pages by default, the old
visual view removed), each behind an owner gate.

## 7. Feasibility probe, in short

Full account, scripts and raw output: `probe/README.md`.

- **Compiled** five fixture and corpus papers locally with `latexmk` (the app at
  localhost:3100 was up but not used; no service was touched) and read them with the
  repository's pdf.js and SyncTeX reader.
- **Look from the PDF alone**: page size, columns, margins, column width and gap, line spacing,
  paragraph indent within 0.1 pt of TeX's own values on 5 of 5 papers, two of them with their own
  class or style file; body and heading fonts and sizes exact; 0.2 to 1.6 s a paper.
- **Could not be recovered from the PDF**: vertical extent on short papers; every line-breaking
  parameter (IEEEtran's hyphen penalty is 750 against the usual 50 and its word space 3.5 pt
  against 2.5 pt in the same font); kerning. One `\typeout` gives the first two; the font files
  give the third.
- **Fonts**: the PDF's embedded Type 1 text fonts load in Chromium through pdf.js with a median
  width error of 0.04 pt per word; the misses are TeX's kerns; glyphs not yet used are missing.
- **Line breaks**: Chromium reproduced 30% (CVPR style), 49% (acmart) of TeX's paragraphs even
  when handed TeX's hyphenation points; the probe's Knuth–Plass breaker with TeX's parameters
  and metrics reproduced 92% and 58% (acmart uses `microtype`). All four figures were
  measured before a kerning fix; to be re-measured in P14. Re-run with the fix, same
  paragraphs: 92% (24 of 26, unchanged) and 62% (28 of 45) for the breaker; the Chromium
  figures do not depend on the fixed code.
- **Crops**: SyncTeX found both figures of the TikZ fixture with the right height, 81 pt too
  wide, and produced one page-sized stray rectangle for a listing.
- **A failure kept on purpose**: the TikZ fixture built with bitmap fonts gave a useless look;
  the design's confidence and fallback exist because of it.

## 8. Risks

| #   | Risk                                                                                                                                                                                                                                                                                                             | How likely, how bad                        | What we do                                                                                                                                                                                                                                                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | `prosemirror-view` misbehaves on decorated line ends and offset slices (caret at line ends, vertical arrows, IME beside a widget, selection across the gutter).                                                                                                                                                  | Medium; would sink the layout design.      | Spike P01 before anything is built on it, with a written pass list. Ways back in 4.2.                                                                                                                                                                                                                       |
| R2  | The line map is wrong somewhere, and a paragraph is pinned to lines that are not its own. Unlike edit-in-the-PDF, a wrong pin changes no bytes, only where lines end. With no PDF pane beside the page the difference is not in view, so it is caught by measurement, and the real PDF is one button away (3.5). | Medium; harm is cosmetic but erodes trust. | Pin only `exact` blocks; cross-check with the marker map; measure wrong pins on the corpus as spike 3 did for clicks (P02), with a ship rule. The fidelity suite (P45) fails when a pinned page drifts from the PDF.                                                                                        |
| R3  | Papers with `microtype`, or classes with odd paragraph shapes (`\parshape`, wrapped figures), break differently from our breaker however good it is. Probe: 58% on acmart (measured before a kerning fix; to be re-measured in P14; 62% when re-run with the fix).                                               | Certain for those papers.                  | Model margin kerning and font expansion as extra stretch and shrink per line (P48; expected to recover much of the gap, unmeasured). Otherwise settle more: calm animation, frozen lines. Report fidelity per paper honestly in the status.                                                                 |
| R4  | Vertical layout is where TeX is hardest to imitate (float placement, stretch, balancing). The page count or a float's column is wrong until the build.                                                                                                                                                           | High for float-heavy papers; medium harm.  | Float inertia; pinned pages exact; the paginator only has to be plausible for a few seconds. Track "page count right before the build".                                                                                                                                                                     |
| R5  | Builds are slow on real papers (5–9 s), so "corrected" lags, and the PDF behind the button is that much behind too.                                                                                                                                                                                              | Certain.                                   | Not fixed in this plan: build speed is a separate, parallel track (decided, D9: draft mode builds, a faster first pass). The better the breaker, the less it matters. The overlay's "built at" line says how old the PDF is.                                                                                |
| R6  | Fonts: converting arbitrary Type 1 fonts with kerns is unproven here; some fonts cannot be served (licences of fonts a paper uploads; bitmap fonts).                                                                                                                                                             | Medium.                                    | Start with the families the image already has as OpenType; spike the converter (P03); fall back to the PDF's subset, then to a metric-compatible family, and say "approximate fonts".                                                                                                                       |
| R7  | The prelude line changes a build. A `\typeout` makes nothing on the page, but a class could redefine `\AtBeginDocument`, or an exotic root file could object to anything before `\documentclass`.                                                                                                                | Low; high if it happened.                  | Sandbox test: text items identical with and without, on every fixture; on any difference or a failed build, build without it and use the PDF-only look. The owner has allowed the line (D2); the PR that adds it still carries the owner's sign-off, as every change to the build does.                     |
| R8  | Multi-file papers need many texts open; the sync server caps connections per person.                                                                                                                                                                                                                             | Certain; blocks M3.                        | P36a: several files on one connection (decided, D5), with the owner's sign-off on the PR, since it touches a safety limit. Until then Pages shows included files read-only from the built revision.                                                                                                         |
| R9  | Scope: section 3.2 is twenty constructs.                                                                                                                                                                                                                                                                         | High.                                      | Each construct is one task with a fallback that already works (an atom opening as source). The page is usable when only prose and maths are native.                                                                                                                                                         |
| R10 | Accessibility regressions hidden by a look that passes axe.                                                                                                                                                                                                                                                      | Medium.                                    | The reading layout; the keyboard walk extended; a session with real screen readers and input methods before G4.                                                                                                                                                                                             |
| R11 | Two views of layout truth confuse authors ("which is right?"). With no PDF beside the page the author sees one layout at a time, which lowers this; what is left is trusting the page without seeing the PDF.                                                                                                    | Low to medium.                             | One rule, said in the UI: the PDF is the reference. The status line always says whether the page matches it, and the PDF button shows the PDF itself with the same words and when it was built. Source mode always has the PDF in view. Gate G1 asks the owner whether the button answers "does it match?". |
| R12 | Authors who lived with the PDF always in view miss it in Pages.                                                                                                                                                                                                                                                  | Medium; a matter of habit.                 | The PDF button and Esc are two keystrokes; Source mode keeps the side-by-side arrangement, and the toggle keeps the place. If G1 shows the overlay is opened constantly, a pinned PDF is a later choice for the owner, not built now.                                                                       |

## 9. Decisions for the owner (decided)

**All ten are decided, 2026-12-03: the owner accepted every recommendation as written below.**
The table is kept as the record of the options; the short form is "Decisions" at the top. D2,
D4 and D5 are decisions to allow something; the PRs that do it (P06, P08, P36a) still carry
the owner's sign-off.

| #           | Decision                                                                                                                                                                                                                                | Options                                                                                                                                                                                                                           | Decided: the recommendation                                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D1**      | **Line breaking while typing.** You asked for "instantly with the browser's layout". The probe says the browser's own breaker matches TeX on 30–49% of two-column paragraphs (measured before a kerning fix; to be re-measured in P14). | (a) The browser's breaker, as stated: simplest, most settling. (b) Our own breaker with TeX's rules, still instant and in the browser: 92% on the best case (measured before a kerning fix; to be re-measured in P14), more code. | **(b)**. It is still "instant, then corrected", with far less to correct. M1 builds both policies behind one switch so you can feel the difference at G1.                               |
| **D2**      | **A line added to every build** (the prelude `\typeout`), to read TeX's own numbers.                                                                                                                                                    | Allow it; or learn from the PDF only and guess the breaking parameters per class.                                                                                                                                                 | **Allow it**, with the identical-output test and the automatic fallback. Without it, IEEEtran's lines cannot be matched. It is a change to the sandboxed build, so it is yours to sign. |
| **D3**      | **Does Pages show the whole paper or one file?**                                                                                                                                                                                        | Whole paper (needs multi-file work and the sync cap decision); one file at a time (pages would not match the PDF's pages).                                                                                                        | **Whole paper**, from M3; M1 and M2 on single-file papers.                                                                                                                              |
| **D4** (M2) | **Fonts.** Serving the fonts TeX used as web fonts.                                                                                                                                                                                     | TeX Live's free fonts shared across papers and a paper's own uploaded fonts served only to its members; or metric-compatible stand-ins only.                                                                                      | **The first**, after a licence check of the families in the image. Stand-ins as fallback.                                                                                               |
| **D5** (M3) | **The sync connection cap** for multi-file papers.                                                                                                                                                                                      | Several files on one connection; or raise the cap for files of one paper.                                                                                                                                                         | **Several files on one connection**: it keeps the cap's intent. Needs your sign-off either way.                                                                                         |
| **D6** (M3) | **Suggestions in the layout.** An open suggestion takes room, so its paragraph cannot match the PDF.                                                                                                                                    | In the layout (Word, Google Docs); or shown only in the margin with the page untouched.                                                                                                                                           | **In the layout**, as you asked; the paragraph is marked "differs from the PDF while a suggestion is open".                                                                             |
| **D7** (M4) | **When the look is poor** (new class, bitmap fonts, `microtype`).                                                                                                                                                                       | Show Pages with an "approximate" note; or fall back to the reading layout for that paper.                                                                                                                                         | **Show Pages with the note**, and fall back only if the look has no usable columns.                                                                                                     |
| **D8** (M5) | **Removing the old visual view.**                                                                                                                                                                                                       | Remove at M5; keep as a setting for a release.                                                                                                                                                                                    | **Keep one release as a setting**, then remove: the old view is the fallback if R1 bites late.                                                                                          |
| **D9**      | **Build speed as a parallel track** (R5).                                                                                                                                                                                               | Yes / not now.                                                                                                                                                                                                                    | **Yes, separately**: it is the cheapest gain in how exact Pages feels.                                                                                                                  |
| **D10**     | **The dark theme's page.**                                                                                                                                                                                                              | White paper always; or a dimmed page.                                                                                                                                                                                             | **White**, as the PDF is; a dim option later.                                                                                                                                           |

Settled with the two changes: the toggle is Mod+Shift+L (free in both editors; Mod+/ is not);
edit-in-the-PDF (PR #335) is not retired, it stays behind its flags and works in Source's PDF
pane (4.9).

Still open, and not a decision yet: whether the "Paper setup" strip should let class options be
changed without the source (it is a build-changing control).
