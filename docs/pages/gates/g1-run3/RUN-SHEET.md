# Run sheet: the third G1 persona run (Pages, milestone 1)

This is the third run for gate G1. The first (4 Dec) and second (5 Dec) runs held the gate; the eight fixes the second run asked for (G1-F16 to G1-F23) are now merged. Like the earlier runs, it stands in for the owner's gate G1. The owner asked for no more questions, so six testers write with Pages as real people would and report. **Suggestions only: nobody changes code.**

## The app

- URL: http://localhost:3200 (sync on 4200). It is `main` at 259d18d, with all of milestone 1 and both rounds of G1 fixes merged, and **Pages is on** (`PAGES=1`).
- It has its own fresh database. The build worker compiles real LaTeX in a container. The Assistant is **off** in this run, because there is no model key. Don't test it; mention its absence only if your persona would miss it.
- Sign-in is by emailed link. The mail catcher is at http://localhost:8025.

## What Pages is (as a user would hear it)

- Open a `.tex` file. The **Pages / Source** control (Mod+Shift+L) switches between:
  - **Pages:** the paper drawn as real pages in its own class's look, typed on directly. The status line says whether the page "Matches the PDF".
  - **Source:** an Overleaf-style layout, with code on the left, the PDF on the right, a draggable divider, Recompile and Logs, and double-click from code to PDF and back.
- In Pages, the **PDF** button opens the latest real PDF over the page; Esc closes it. **Reading layout** (a toolbar button, or automatic under 40rem or at 400% zoom) shows one wrapping column.
- Maths opens into its LaTeX when the caret enters it and is saved when you leave. Figures, tables and TikZ show as pictures cut from the PDF; Enter opens their source under the picture.
- Line breaking has two policies to compare. **tex** (TeX's own rules, with hyphenation) is the default. **first-fit** is the simpler browser-like one. Switch with Mod+Alt+Shift+B, or add `?breaker=tex` or `?breaker=first-fit` to the address.
- Milestone 1 covers **one-column, single-file `article` papers**. Since this sheet was first written, M1 also gained: citations, references and the paper's own inline macros drawn as the PDF printed them (after the first build; Enter opens the command); the TeX fonts served to the page, so it is set in Latin Modern on any machine; and, once a build settles a page, every line placed at the PDF's own baseline. Two columns (IEEE), the title block, multi-file papers, margin comments and suggestions in Pages come in later milestones. Report how their absence feels, and don't count it as a bug.

## What changed since the second run (5 Dec)

The second run held G1 again. These fixes, each from that run's findings, are now in:

- **F16 Picture blocks behave like blocks.** A click selects the picture it lands on. Each picture is one arrow-key stop and announces itself; Enter opens its LaTeX with the caret at the start; Escape returns to the text after it. A picture never covers a line of text.
- **F17 The caret has a place after every hand-off.** After an inserted display equation or figure, the caret is in a new paragraph. Enter works at the start of a heading and at the end of the paper. Closing the PDF overlay, a picture's LaTeX, Find or a dialog returns focus to the text. Leaving a formula never loses the next keys.
- **F18 Faces and widths that match the PDF.** T1 (`fontenc`) papers are drawn in Latin Modern, not a stand-in. No paragraph is drawn in less room than its lines, and no line wider than its column. A built macro is a box at the PDF's width. Clicks are hit-tested against the glyphs as drawn. Heading numbers stay right after the page is redrawn.
- **F19 The conflict choice shows both sides.** Yours and theirs side by side, under the formula; invalid LaTeX is never written; the co-author is told when their change was replaced.
- **F20 Typed LaTeX is never escaped silently.** `\emph{`, `\textbf{`, `~` and maths commands typed in prose complete or open a formula; anything kept as text says so; the `\` list announces its count.
- **F21 Copy and paste keep what the page made.** A cut reference, citation or formula pastes as the same command; plain text keeps the printed numbers; an insert replaces a selection.
- **F22 Pages break where the PDF breaks.** After a build settles, page boundaries come from it. "Show which" names each difference by its first words and jumps to it. A clean `article` reaches "Matches the PDF".
- **F23 A key costs the same on a long paper.** Per-key work no longer grows with the paper (about a tenth of the work on a 180-page paper).
- Also fixed since 5 Dec: the caret is put back where it was when the window regains focus; the outline no longer makes the paper jump under a press; the caret is on screen as the keyboard comes back after a dialog.

Still not in M1, and not counted as bugs (report how their absence feels): two columns, multi-file papers, comments and suggestions on the page, co-authors' carets, theorems/tables/footnotes edited _in place_ (they are pictures with LaTeX behind Enter), single quotes as ‘ ’, and live line breaks closer to TeX (moved to M4).

## First: re-check your own findings from the second run

Your second-run report is `../ux-g1b/<persona>/report.md`, with its `recheck.md`. Before anything new, redo each of its findings at a person's pace and mark each one **fixed**, **still there**, or **changed** (with what is different now), with evidence. Then carry on with fresh work as your persona.

## What G1 must answer (every tester answers all five, in your own words, in `journey.md`)

1. **Feel.** After writing for real (aim for about 30–45 minutes of your persona's work), does Pages feel like writing on the paper rather than in LaTeX? Where did it break the spell?
2. **Breakers.** Write the same paragraph under `tex` and under `first-fit`. Which feels better while typing, and does either jump about when the build settles? Which should be the default for good (D1)?
3. **Source.** Does Source feel like Overleaf? Consider the file tree, divider, Recompile, Logs, gutter errors, and double-click both ways.
4. **The PDF button.** Does it answer "does my page match the PDF?" quickly?
5. **Trust.** Did you ever lose text, have the wrong text saved, or have the caret land somewhere surprising? Did the page ever disagree with the PDF without saying so?

## Kit

`kit.cjs` in this folder has `chromium`, `person(browser, contextOptions)`, `signIn(page, email)`, `emailedLink(...)` and `emails(to)`. BASE is http://localhost:3200. Write your scripts as `.cjs` in your own folder (`<this folder>/<persona>/`) and run them with `node`. Take screenshots at deviceScaleFactor 1 and keep them in your folder.

## Sample papers

- `/home/user/PaperWeave/fixtures/` has articles, an AMS paper, IEEE, TikZ (`real-tikz`) and bad inputs. M1's target is a one-column `article`.
- `/home/user/PaperWeave/research/pdf-edit/corpus2/<name>/` has real arXiv papers. Most are two-column or multi-file; use them only to see how Pages copes outside M1.
- The built-in template "Blank Article".
- Repository paths are read-only. ZIP a copy in your own folder and import that.

## House rules

- Change nothing outside your own folder. Do not restart, stop or recreate any service. If something stops answering, note the time and carry on.
- Act at a person's pace. The hostile persona may send single crafted requests, never floods.
- Use only localhost:3200, 4200 and 8025. Use `@example.org` addresses only.
- If something refuses you, report it; do not work around it.

## What to write (in your folder)

- `recheck.md`: each of your second-run findings (from its `report.md` and `recheck.md`), marked **fixed**, **still there** or **changed**, with evidence.
- `report.md`, with these sections, in this order:
  - **Verdict**: two or three lines, and how it compares with your second-run verdict.
  - **Re-check**: a short summary table of `recheck.md`.
  - **The five G1 questions**: your answers, in your own words.
  - **New findings, ranked**: each one has
    - a title, and why it matters in the persona's words;
    - a severity: **blocker** (cannot finish, or data or security at risk), **major**, **minor** or **polish**;
    - steps, what you expected, and what happened;
    - evidence (a screenshot path, a console error, or the exact request and response);
    - **a suggestion**: what you would change. These are suggestions only.
  - **Journey**: a short diary in the persona's voice.
  - **One-line verdict**: "would I write my next paper in Pages?"
  - **Files**: what is in your folder.
