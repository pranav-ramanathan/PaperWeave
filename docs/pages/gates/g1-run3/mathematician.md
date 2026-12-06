The tester's harness refused writes to report.md, so it returned this report as text. The coordinator saved it here unchanged; the tester's own recheck.md follows it.

# mathematician (Kenji): third G1 run on Pages

- **Instance:** localhost:3200, main 259d18d, PAGES on, 6 Dec 2026, about 13:10–14:13 UTC.
- **Account:** `math3-kenji@example.org`.
- **Paper:** the run-1/2 paper (amsthm, `align`, `cases`, macros `\E \R \Filt \norm \ip \Var \tr`), imported as `paper.zip`. Also the AMS fixture (`ams.zip`, outside M1).
- **Byte checks:** every claim about saved bytes comes from Download Source ZIP plus `diff`.
- **Builds:** my testing pushed the paper past 70 builds in an hour. The app said "Automatic compiling is paused: … builds are now 30 seconds apart. Compile now still works." That is clear and honest.
- **State left:** the test paper ended at its imported bytes (`dl-final`).

## Verdict

**Not yet**, for a different reason than last time. Theorems are finally right, but typing `$x \le y$` in a sentence now saves the wrong bytes into the source. That is a regression since run 2; theorem clicks were run 2's blocker.

- **What now works:** a click or arrow key lands on the right environment. Enter opens it and names it: "Editing LaTeX of Lemma 2.1 (lemma, label lem:energy)". An edit inside the `align` saved one line, with exact undo and redo. Source feels like home.
- **What broke:** ordinary inline maths typed in prose is unsafe. The blocker has moved from theorem clicks (run 2) to `$…$` typing, which regressed.

## Re-check (25 findings; details in `recheck.md`)

| Result      | Count | Findings                                                                                                    |
| ----------- | ----- | ----------------------------------------------------------------------------------------------------------- |
| Fixed       | 11    | B1, B2, M1, M4, m6, p2, N1, N2, N3, N6, N9                                                                  |
| Still there | 7     | M2 (stale `\E`, but it says so), m2 (draft panel overlaps text), m4, m5, p1, N8 (maths ~20% too large), N10 |
| Changed     | 7     | **M3 (regressed)**, m1, m3, N4, N5, N7, N11                                                                 |

Highlights:

- **N1:** 24 of 24 picture clicks selected their own environment.
- **N2:** the arrow keys stop once on each environment, in order, and typing on a picture says "Press Enter to edit Definition 1.1."
- **M4:** 8 of 8 formula exits kept the next words.
- **N6:** the draft survives a trip to Source, and Use mine is disabled with its reason.
- **p2:** a clean build says "The latest build said nothing to fix."
- **M3 regressed:** see F1.

## The five G1 questions

1. **Feel:** theorem work, keyboard walking and undo now feel like the paper. `$…$` typing, one-key formula deletion and crushed settled lines break the spell, so I fell back to the Equation dialog.
2. **Breakers:** tex. first-fit still re-breaks the paragraph above ("Z." left alone on a line) and leaves loose gaps. Both jump more on settle than in run 2 (tex: 23 lines by 9–17 px; first-fit: 27 lines by 36 px). Keep tex as the default (D1).
3. **Source:** yes, Overleaf-like: error chip, gutter dot with tooltip, linked banner, divider, double-click both ways ("That is line 67"). Logs opens the raw log in a new tab rather than in the pane.
4. **PDF button:** yes. It opens in ~0.1 s, the page is drawn by ~0.4 s, and it says "Built at…" or "The last build failed. This is the PDF from…". Show which lists the differences well.
5. **Trust:** wrong bytes, yes (F1); also `\EnKF{}` saved as `\EnKF{}\{\}`, and a cancelled `\cite{` left `\textbackslash{}cite`. A whole formula deleted by one key (F2). The caret landed under the Definition (F3). "Matches the PDF" over crushed lines (F4). Edits through the formula box or a picture's LaTeX always saved exactly.

## New findings, ranked

### F1. BLOCKER: typed `$…$` saved escaped when a command follows other characters (regression of M3)

When a maths command comes after other characters inside an open `$…$`, it becomes its own formula. The closing `$` is then escaped. The app says "Formula made from $\le$", and the page shows the dollar signs. Ctrl+Z right after the conversion removes the whole typed run, not just the conversion.

| Typed                                                   | Saved                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `$x \le y$` (300 ms a key)                              | `\$x $\le$ y\$`                                                                                           |
| `$a = \int g$`                                          | `\$a = $\int$ g\$`                                                                                        |
| `$\E_t[f] = \int g$`                                    | `\$\textbackslash{}E\_t[f] = $\int$ g\$`                                                                  |
| run 2's `$\E_t[\norm{Z}^2] \le \Var(Z)$`                | `\$\textbackslash{}E\_t[$\norm{}$`, rest in an unsaved draft                                              |
| `$\sum_{k=0}^{n-1}\norm{A^k}^2…$`                       | `\$\textbackslash{}sum\_\{k=0\}\textasciicircum{}\{n-1\}$\norm{}$`, rest and the next sentence in a draft |
| `$\int g$`, `$\alpha+\beta$`, `$\E[X]$`, `$\sum_k a_k$` | correct                                                                                                   |

- **Persona:** "If Pages writes `\$x $\le$ y\$` into my source, I cannot type mathematics in it."
- **Evidence:** s20, s21, s22, s23, s40; `dl-x21`, `dl-a22-80`, `dl-a22-300`, `dl-a40`; `22-80.png`, `22-300.png`.
- **Suggestion:** while a `$` is open, treat everything up to the closing `$` as one formula's source. Pair the `$` on the raw keystrokes, not on converted nodes. Add an end-to-end test that types these strings at 50 and 300 ms a key and diffs the file.

### F2. MAJOR: one Backspace or Delete next to an inline formula deletes all of it, silently

`$Y_t = H X_t + \eta_t$` vanished and was saved. Nothing was announced; Ctrl+Z restores it. ← from the same spot enters the formula instead.

- **Evidence:** s35, `dl-a35`, `dl-d35`, `35a`/`35b`.
- **Suggestion:** the first key selects the formula and announces it; a second key deletes it.

### F3. MAJOR: after Insert of a numbered display, the next typed sentence lands after `\end{definition}`

This is the paragraph before Definition 1.1, and it happened 3 of 3 times. Also: two-line content with `&`/`\\` is wrapped in a plain `equation`, so the build fails (Pages has no route to `align`), and the page shows an internal `\label{pw-own}` that is not in the file.

- **Evidence:** s38, s39, `38b-before-build.png`.
- **Suggestion:** put the caret in a new paragraph directly after the display. Offer `align` or `aligned` when the LaTeX has top-level `&` or `\\`.

### F4. MAJOR: settled lines keep oversized maths

After a build settles, lines take the PDF's line ends but keep maths about 20% too wide. Word spaces collapse ("forthecovarianceofarandomvector"), and lines end 1204–1205 px against a 1201 px column, while the chip says "Matches the PDF". Cause: N8 (Pages display (1) spans ~610 px; the PDF's spans ~510 px at the same scale).

- **Evidence:** `24-tex-compare.png`, `27-cmp-body.png`.
- **Suggestion:** scale KaTeX to the class's maths size. Never squeeze spaces below a minimum; count such a line as approximate.

### F5. MINOR: three completions still save wrong bytes

- `\EnKF{}` saves `\EnKF{}\{\}`; the PDF prints "EnKF{}".
- `\cite{` opens the citation dialog, which swallows the rest of the sentence. With no `.bib`, Insert is disabled, so a known key can't be entered. Cancel leaves `\textbackslash{}cite`.
- `\mathcal` + space leaves the caret after `{}`, so "F} done." becomes an invalid draft.
- What is good: `\alpha`, `\le`, `\emph{}` and `\textbf{}` complete correctly, and "Typed as text: \E" is announced.

### F6. MINOR: an open box reflows or covers the page

- Opening the Lemma's LaTeX re-paginates: "2 Main result" and the Lemma move to page 2, and the chip says "Approximate: 7 parts". Closing restores the page.
- A line with an open inline box loses its word spaces and runs ~90 px into the margin.
- The "Not valid LaTeX yet" tip and the draft panel cover the next blocks.

### F7. MINOR: settling moves more than in run 2

- tex: 23 lines moved (display (1) by 9 px, the text after it by 17 px), and the heading plus Lemma came back from page 2.
- first-fit: 27 lines moved by 36 px.

### F8. POLISH

At 100% on a 1× screen a typed ≤ reads as "<"; it is correct at 3× (`22-300-zoom.png`).

## Journey (short)

- **Theorems and formulas:** 24 picture clicks gave 24 right answers. One `align` edit changed one line, and undo was exact. Formula exits kept my words. A double superscript was flagged while typing, and the failed build was reported with the last good PDF.
- **Then the problems:** `$x \le y$` produced dollar signs on the page. One Backspace deleted $Y_t = HX_t + \eta_t$. My sentence after an inserted display landed under the Definition. Lines with maths were crushed after each build under "Matches the PDF". The old `\E` stayed drawn, but it said so.
- **Source:** still excellent.

## One-line verdict

Not yet. Theorems are finally right, but typing `$x \le y$` in a sentence now saves the wrong bytes into the source.

## Files

- **Reports:** `recheck.md` and this `report.md`.
- **Helpers:** `me.cjs`, `sreset.cjs`, `state.json`.
- **Scripts:** `s01`–`s41` (`.cjs`).
- **Screenshots:** the key ones are named in the findings and the re-check table.
- **PDFs:** `built-orig.pdf`, `built-tex.pdf`, `built-first-fit.pdf`, `pdf96-1.png`.
- **Inputs:** `paper/`, `paper.zip`, `ams.zip`.
- **Source downloads:** `dl-*` (`b`/`r` before an action, `a`/`x`/`d`/`t` after it, `u`/`rd` undo and redo, `final` the restored paper).

---

# Re-check detail (the tester's recheck.md)

## mathematician (Dr Kenji Arakawa): re-check of second-run findings

- **Instance:** localhost:3200, main 259d18d, PAGES on, fresh database, 6 Dec 2026 (about 13:10–14:13 UTC).
- **Account:** `math3-kenji@example.org`.
- **Paper:** the same `paper/main.tex` as runs 1 and 2, imported as `paper.zip`.
- **Byte checks:** every check used Download Source ZIP and `diff` (`dl-*/main.tex`). At the end the paper was back to its imported bytes (`dl-final`, s41).
- **Viewport:** 1680×1050 at deviceScaleFactor 1, except `23-le-hires*.png`, taken at 3× only to read a glyph.

**Counts:** 11 fixed, 7 still there, 7 changed (25 findings). One of the "changed" is a **regression**: M3, typed `$…$` maths.

## Findings carried from the first run (as listed in the second run's recheck)

| #   | Finding                                                                    | Now                                   | Evidence                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Equation inserted away from the caret                                      | **Fixed** (still)                     | s38/s39: " Moreover" + Equation (numbered) puts `\begin{equation}…` straight after "Moreover" (`dl-a38`, `dl-a39valid`). But see new finding F3 for where the _next_ text goes.                                                                                                                                        |
| B2  | amsthm never drawn; text overlaps; says "Matches"                          | **Fixed** (still)                     | `01-after-import.png`: Title, Definition 1.1, Lemma 2.1, Proof, Theorem 2.2, Proof, Corollary 2.3 and Remark 2.4 are pictures with the PDF's numbers. A clean paper now says "Matches the PDF".                                                                                                                        |
| M1  | Displays jump; equation box opens off; `align` unreachable                 | **Fixed**                             | s36: click the Lemma, Enter, change `\tr(Q)` to `\tr(Q_t)` inside the `align`, Esc. Only that line changed (`dl-a36`), and it said "Lemma 2.1 saved. Its picture is redrawn after the next build." s33: ArrowUp from the text below walks into eq. (1)'s LaTeX line by line and out again.                             |
| M2  | Page draws an old `\E` after a macro change                                | **Still there** (honest, as in run 2) | s19: after `\E`→`\mathbf{E}` and a settled build, inline `\E` is still drawn as 𝔼 at +50 s (`19e-compare.png`). The chip says "Approximate: 1 part…", and Show which says "Page 1: a formula is drawn with an older \E."                                                                                               |
| M3  | `$…$` typed in prose saved as `\$…\$`                                      | **Changed: regressed**                | Run 2 saved `$\E_t[\norm{Z}^2] \le \Var(Z)$` correctly (its `dl-a07`). Today the same string at the same pace saves `\$\textbackslash{}E\_t[$\norm{}$`, and the rest goes into an unsaved draft (s22, `dl-a22-80`, `22-80.png`). `$x \le y$` at 300 ms a key saves `\$x $\le$ y\$` (`dl-a22-300`). See new finding F1. |
| M4  | Leaving an edited formula loses the caret and the next words               | **Fixed**                             | s16: 8 of 8 exits (End+→ and → alone, two abstract formulas and two body formulas) kept the following word, e.g. `$\tr(Q)^2$ only` (`dl-x16-*`).                                                                                                                                                                       |
| m1  | Clicking a formula puts the caret after the closing `$`, not where clicked | **Changed**                           | The `$` are no longer in the box (`TA[\tr(Q)]`). But a click at 3%, 30%, 60% or 97% of `Y_t = H X_t + \eta_t` always puts the caret at the end, @20 (s17).                                                                                                                                                             |
| m2  | Invalid-formula handling                                                   | **Still there (overlap part)**        | Message, "1 edit not saved" and refusal are all good (s17, s28). The open draft panel still covers the Definition, the "2 Main result" heading and the Lemma's first line (`28b-back.png`). The "Not valid LaTeX yet" tip covers the Definition's first line (`17a-double-sup-typing.png`).                            |
| m3  | `tex` clipped text past the right margin                                   | **Changed**                           | No clipping while typing. After a build settles, lines that take the PDF's line ends run 3–4 px past the column (right edge 1204–1205 vs 1201), and their word spaces collapse (s24, `24-tex-compare.png`). New finding F4.                                                                                            |
| m4  | first-fit re-breaks neighbours; jumps on settle                            | **Still there**                       | s20 first-fit: while typing the paragraph above re-broke, leaving "Z." alone on a line; on settle 27 lines moved 36 px (`20-first-fit-typed-vs-settled.png`).                                                                                                                                                          |
| m5  | Abstract's last line clipped                                               | **Still there**                       | `27-cmp-abstract.png`: "the pair (A, H)." is cut at the baseline in Pages and whole in the PDF.                                                                                                                                                                                                                        |
| m6  | Divider pill over the title                                                | **Fixed** (still)                     | `29a-source.png`, `30b-gutter-error.png`: the ←/→ pills sit on the divider.                                                                                                                                                                                                                                            |
| p1  | Focus stays on Menu after a download, so keys miss                         | **Still there**                       | s31: after Download Source ZIP, focus is `BUTTON … Menu` and a typed `Q` changes nothing. s26: the same after Download PDF. It also made my own Ctrl+Z miss twice (s34).                                                                                                                                               |
| p2  | Logs empty for a clean build                                               | **Fixed**                             | s30: under the PDF, "The latest build said nothing to fix." Logs opens the full pdfTeX log in a new tab (`30a-log-tab.png`, 10 kB, ends "Output written on main.pdf (2 pages…)").                                                                                                                                      |

## Second-run findings

| #   | Finding                                                                           | Now                             | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | Clicking a theorem picture selects something else; typing went into `\section{…}` | **Fixed**                       | s10: 8 pictures × 3 heights (15/50/85%) = 24 clicks, and each selected its own picture. Enter opened the right `\begin{…}` with the caret at 0, and the bar named it: "Editing LaTeX of Lemma 2.1 (lemma, label lem:energy)." No bytes changed (`dl-a10`).                                                                                                                                                                       |
| N2  | Keyboard can't reach Lemma/Definition; sticks on Proof                            | **Fixed**                       | s12: ArrowDown from the text stops once on each of Definition, heading, Lemma, Proof, Theorem, Proof, Corollary and Remark, in order; ArrowUp reverses it. Typing `q` on a selected picture says "Press Enter to edit Definition 1.1." and changes nothing.                                                                                                                                                                      |
| N3  | Page breaks disagree with the PDF, unsaid                                         | **Fixed** (after settle)        | Fresh paper: the Proof of Lemma 2.1 is on page 1, as in the PDF (`01-after-import.png`). After adding a paragraph (s20 tex), page 1 ends after the Lemma, matching `built-tex.pdf`. While typing, "2 Main result" and the Lemma sit on page 2 until the build settles (`20-tex-typed-vs-settled.png`), and Show which names such cases ("Proof is on page 1 in the PDF, page 2 here", s40).                                      |
| N4  | `\alpha`, `\emph{}`, `\le`, `\newcommand` saved as `\textbackslash{}`             | **Changed**                     | s18: `\alpha`+space → `$\alpha$`, `\emph{every}` and `\textbf{bold}` are kept, `\le` → `$\le$`, and the menu announces its count. Still wrong: `\mathcal`+space put the caret after `{}`, so "F} done." went into an invalid unsaved draft (`18a-fast-typist.png`); `\cite{` opens the citation dialog and Cancel leaves `\textbackslash{}cite` (`18b-slow-typist.png`, `dl-a18b`); `\EnKF{}` saves `\EnKF{}\{\}` (s37). See F5. |
| N5  | Paragraph with breakable inline maths never settles; "yet"                        | **Changed**                     | Show which now says why: "the paragraph "By the Markov property,…" is on the page's own lines: the PDF's are wider in the face drawn here." The chip still says "…aren't drawn as in the PDF yet" (s20).                                                                                                                                                                                                                         |
| N6  | Rejected draft disappears after Source and back; Use mine silent                  | **Fixed**                       | s28: the draft `\Var(Z) + \frac{a}{` is still open after Source → Pages. Use mine is `aria-disabled` with the reason in its title, and Fix it here, Drop mine and Open in Source are offered. A small leftover: clicking the "1 edit not saved" chip leaves focus on BODY.                                                                                                                                                       |
| N7  | Pictures cropped tight; names carry PDF debris                                    | **Changed**                     | Crop fixed: the Lemma's last line has its descenders (`25-lemma.png`). The names still read "Corollary: b Corollary 2.3…", "Remark: − 1 Remark 2.4…" and "Lemma 2.1 … 2 2 2 b b E X t +1 − X…", and the keyboard announces them that way (s12).                                                                                                                                                                                  |
| N8  | Inline maths drawn ~10% larger than the PDF                                       | **Still there** (closer to 20%) | `27-cmp-body.png`, Pages over the PDF at the same 96 dpi scale (anchors agree within 2 px): display (1) spans ~610 px against ~510 px, and `tr(Q)` and `(A,H)` are visibly larger (`27-cmp-abstract.png`).                                                                                                                                                                                                                       |
| N9  | LaTeX box under a picture doesn't wrap                                            | **Fixed**                       | `10-pic2-enter.png`: the Lemma's long `align` line wraps in the box.                                                                                                                                                                                                                                                                                                                                                             |
| N10 | Equation dialog has no keyboard Insert                                            | **Still there**                 | s31: Ctrl+Enter leaves the dialog open, and the following " holds." was typed into its LaTeX box.                                                                                                                                                                                                                                                                                                                                |
| N11 | AMS fixture (outside M1)                                                          | **Changed** (not counted)       | `32a-ams.png`: the abstract is now drawn _above_ the title picture, "A. MATHEMATICIAN" overlaps the MSC line, and the `\input` lines still show raw.                                                                                                                                                                                                                                                                             |
