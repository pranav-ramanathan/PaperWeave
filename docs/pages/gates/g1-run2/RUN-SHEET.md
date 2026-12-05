# Run sheet: the second G1 persona run (Pages, milestone 1)

This is the second run for gate G1. The first run (4 Dec) held the gate; the fixes it asked for are now merged. Like the first run, it stands in for the owner's gate G1. The owner asked for no more questions, so six testers write with Pages as real people would and report. **Suggestions only: nobody changes code.**

## The app

- URL: http://localhost:3200 (sync on 4200). It is `main` at 59177f0, with all of milestone 1 and the nine G1 fixes merged, and **Pages is on** (`PAGES=1`).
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

## What changed since the first run (4 Dec)

The first run held G1. These fixes, each from that run's findings, are now in:

- **F6 Inserts at the caret.** Toolbar inserts (equation, citation, figure, reference) go where the caret was, also from the keyboard, and focus returns to the text after the new item.
- **F7 An honest status.** "Matches the PDF" is said only when the page is drawn as the PDF is; the chip is a status, agrees with Source, and refusals are shown on screen.
- **F8 PDF room.** Theorems, proofs, footnotes, tables and the title are shown as pictures cut from the PDF, at their place and height, never drawn over text, named from the PDF's own text; Enter opens their LaTeX.
- **F9 Co-editing truth.** An open maths box shows a co-author's change live; a collision is a persistent "1 edit not saved" with Use mine / Use theirs / Open in Source, never "All edits saved"; undo never leaves a fragment of a span a co-author edited.
- **F10 LaTeX habits.** Typing `$…$` makes an inline formula; `\` plus letters offers commands; the toolbar's shortcuts work on the page.
- **F11 Literal Find/Replace in Source**, backslashes included.
- **F12 The caret stays in the text.** It stops at the paper's ends and says so; Escape from Find returns to the match; arrows skip things that print nothing; page jumps say "Page n of m".
- **F14 The PDF overlay** scrolls, opens at the caret's place, and says "The page matches this PDF".
- **F15 The page's furniture.** Page numbers at the foot; no "this class is new" for plain `article`; no sync pill in Pages; `--`, `---` and TeX quotes drawn and read as the PDF prints them.

Still not in M1, and not counted as bugs (report how their absence feels): two columns, multi-file papers, comments and suggestions on the page, co-authors' carets, theorems/tables/footnotes edited _in place_ (they are pictures with LaTeX behind Enter), single quotes as ‘ ’, and live line breaks closer to TeX (moved to M4).

## First: re-check your own findings from the first run

Your first-run report is `../../ux-g1/<persona>/report.md` (the folder next to this one). Before anything new, redo each of its findings at a person's pace and mark each one **fixed**, **still there**, or **changed** (with what is different now), with evidence. Then carry on with fresh work as your persona.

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

- `recheck.md`: each of your first-run findings, marked fixed, still there or changed, with evidence.
- `findings.md`: one entry per new finding, with:
  - a title, and why it matters in the persona's words;
  - the severity: **blocker** (cannot finish, or data or security at risk), **major**, **minor** or **polish**;
  - steps, what you expected, and what happened;
  - evidence, such as a screenshot path, a console error, or the exact request and response;
  - **a suggestion**: what you would change. These are suggestions only.
- `journey.md`: a short diary in the persona's voice, your answers to the five G1 questions, and a one-line verdict ("would I write my next paper in Pages?").
