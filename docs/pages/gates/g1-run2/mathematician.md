The tester's harness refused writes to findings.md, so it returned this report as text. The coordinator saved it here unchanged.

# mathematician (Dr Kenji Arakawa): second G1 run on Pages

**Verdict:** Not yet for a whole paper. Inline maths and the Equation button can now be trusted. But clicking a theorem picture opens the wrong environment, or none, and once the letters I typed went into a section heading.

- **Instance:** localhost:3200, main 59177f0, PAGES on, 5 Dec 2026.
- **Paper:** the first-run paper (`paper/main.tex`, imported as `paper.zip`), plus the AMS fixture `ams-multifile` (zipped as `ams.zip`).
- **Byte checks:** every check used Download Source ZIP and `diff`. The paper is back to its imported bytes at the end (s36).
- **Files:** `recheck.md` and `journey.md` are written in the folder. **The harness refused `findings.md`**, so its full content is below.

## Re-check of first-run findings

| #   | Finding                                                      | Now                                               | Evidence                                                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1  | Equation inserted away from the caret                        | **Fixed**                                         | s06: " Moreover " + Σ + Insert + " for every random vector." saved as one run at the caret, and focus returns to the text. s08: Ctrl+Shift+E also lands at the caret (`dl-a06`, `dl-a08`).                                                                         |
| B2  | amsthm never drawn; text overlapped it; said "Matches"       | **Fixed**, with new problems (N1–N3)              | `02-top-t25.png`, `02-scroll-1.png`: every environment is a PDF picture with the right number, and the chip says "Approximate".                                                                                                                                    |
| M1  | Displays jumped; equation box opened off; align unreachable  | **Fixed for `equation`**; **changed for `align`** | s09: the eq. (1) box opens in place (y 527 vs 535), `Q`→`Q_t` saved exactly, and the stale (1) turns italic. The `align` is now inside the Lemma picture, which is hard to open (N1/N2).                                                                           |
| M2  | "Matches" while drawing an old `\E`                          | **Changed: honest, still stale**                  | `17e-compare.png`, `18a-t45-mixed.png`: the old glyph stays until a reload, but Show which says "a formula is drawn with an older \E".                                                                                                                             |
| M3  | `$…$` saved escaped; shortcut dead                           | **Fixed**                                         | s07/s08 (`dl-a07`).                                                                                                                                                                                                                                                |
| M4  | Leaving an edited formula loses the caret and the next words | **Still there, now reproducible**                 | s15: tr(Q)→tr(Q^{1/2}), End, →. Focus goes to BODY, the view jumps to page 2, and " only" is lost (`15b-left-typed.png`, `dl-s15-1`). s16: the same from `$(A,H)$`. Both are in the abstract. Exits by Esc, Tab, or End+→ in body paragraphs were fine.            |
| m1  | Clicking a formula puts the caret after the closing `$`      | **Still there**                                   | s15: `TA[$\tr(Q)$] @8`. The `$` are still editable.                                                                                                                                                                                                                |
| m2  | Invalid-formula handling                                     | **Mostly fixed**                                  | s22–s26: a correct, wrapped message; a persistent "1 edit not saved" with Use mine / Drop mine / Open in Source; the draft is kept when another formula is clicked; reload asks first. Two open boxes still overlap the text (`22c-other-click.png`). See also N6. |
| m3  | `tex` clipped text past the margin                           | **Fixed for prose**                               | s19: no overflow. A literal long token still overflows (N4).                                                                                                                                                                                                       |
| m4  | first-fit re-breaks neighbours; jumps when the build settles | **Still there**                                   | s19: 20 of 43 lines move on settle, against 1 with tex (`19-first-fit-typed-vs-settled.png`).                                                                                                                                                                      |
| m5  | Abstract descenders clipped                                  | **Still there**                                   | `24b-full.png`                                                                                                                                                                                                                                                     |
| m6  | Divider pill over the title                                  | **Fixed**                                         | `32d-source.png`                                                                                                                                                                                                                                                   |
| p1  | Focus stays on Menu after the ZIP download                   | **Still there**                                   | s14                                                                                                                                                                                                                                                                |
| p2  | Logs empty for a clean build                                 | **Still there**                                   | `34a-logs.png`                                                                                                                                                                                                                                                     |

## The five G1 questions

1. **Feel.**
   - Prose with inline maths now feels like writing on the paper:
     - `$f$` becomes a formula;
     - Σ lands at the caret;
     - formula edits save exactly the bytes changed;
     - undo and redo are exact, one step per formula (s15).
   - The spell breaks on theorems:
     - they look perfect, but clicking one opens the next one, or puts the caret in a heading;
     - the keyboard skips the Lemma;
     - LaTeX reflexes like `\alpha` and `\emph{}` are escaped into `\textbackslash{}`.
2. **Breakers.** **tex** is better.
   - While typing, tex moved nothing it shouldn't, and only 1 line moved when the build settled.
   - first-fit re-broke the paragraph above (leaving "Z." alone on a line), left loose word gaps, then moved 20 of 43 lines on settle.
   - **D1: keep tex as the default.** Neither breaks inside inline maths as TeX does (N5).
3. **Source.** It feels like Overleaf:
   - the file tree, Recompile, "The PDF is up to date" and the divider pill now on the divider;
   - double-click from code highlights the line in the PDF and says "Shown on page 2 of the PDF".

   Logs still shows nothing for a clean build.

4. **The PDF button.** It answers quickly: "Built at…", then "Approximate: 1 part…", above the real pages, and Esc closes it. It does not mention the page-break differences, which were the biggest real difference I saw (N3).
5. **Trust.**
   - **Lost text:** twice, after leaving a formula in the abstract (M4).
   - **Wrong place:** a click on the Definition picture sent typing into `\section{XXMain result}` (N1).
   - **Escaped commands:** `\alpha` and `\emph` were saved escaped (N4).
   - **Formula edits:** no formula edit ever saved wrong bytes, and broken LaTeX was refused and kept.
   - **Silent disagreements:** the page breaks differ from the PDF without being said (N3). The macro staleness and the line differences are reported.

## New findings (the content of findings.md)

### Blocker

**N1. Clicking a theorem picture puts the caret, or the selection, on something else. Typing then goes into a section heading.**

**Steps**

1. Open the paper in Pages.
2. Click the Definition 1.1 picture, at 20%, 65% or 90% of its height.
3. Type `XX`.

**Expected:** the Definition is selected and Enter opens `\begin{definition}`, or the click is refused.

**Actual**

- 3 out of 3 times, the caret went to the start of "Main result", and `XX` was saved as `\section{XXMain result}` (s31, `31-def-click-*.png`).
- Nothing on the page marks where the caret went.
- With other pictures, the click selects the _next_ environment:
  - Lemma 2.1 → Proof, and Enter opens `\begin{proof}`;
  - Theorem 2.2 → its Proof;
  - Corollary 2.3 → Remark.
  - Evidence: s10, `10-pic4-clicked.png`, where the outline is on the Proof under the Theorem.
- The hit map changes with the scroll position and the clicks before it (s28, s30). Clicks on the Lemma give the Proof, an invisible `\end{lemma}` raw block, or the Lemma, but only at the top edge.
- The opened box can sit partly below the window (s29: y=1194 in a 1050 px window).

**Saving grace:** refusals stopped the wrong bytes twice ("Keep the block's own \begin{proof}…", "This cannot stand alone").

**Suggestion**

- Hit-test each picture by the box it is drawn in.
- A click selects that picture's node, outlined, and never moves a text caret elsewhere.
- Name the environment and its label in the "Editing LaTeX of …" bar.
- Scroll the box fully into view.
- Add an end-to-end test that clicks every picture's centre and asserts which `\begin` opens.

I rated this a blocker for my persona: text lands somewhere I didn't click, which matches the first run's B1.

### Major

**N2. The keyboard cannot reach the Lemma or the Definition, and ArrowDown sticks on the Proof.**

- **What happens:**
  - From "…random vector Z.", ArrowDown skips the Definition and goes to the heading.
  - From the heading, it skips the Lemma to the Proof and stays there on further presses.
  - ArrowUp from the Proof selects an invisible `\end{lemma}`, and Enter on it does nothing (s12, s27, `12a-kbd-selected.png`).
  - Keys typed while a picture is selected are silently dropped (s13, s16).
- **Suggestion:**
  - Make each environment one stop, in reading order.
  - Never stop on covered `\begin`/`\end` parts.
  - When a key is typed on a selected picture, hint "Press Enter to edit Lemma 2.1".

**N3. Page breaks disagree with the PDF, and nothing says so.**

- **Fresh paper:** the PDF has the Proof of Lemma 2.1 on page 1. Pages puts it on page 2 and leaves about 300 px empty (`02-scroll-1.png` vs `03b-pdf-overlay.png`, `built-orig.pdf`).
- **After adding a paragraph:** the PDF keeps the Lemma on page 1. Pages leaves "2 Main result" alone at the foot of page 1 and moves the Lemma to page 2 (`20-built-tex-scroll1.png` vs `built-tex.pdf`).
- **Show which:** it mentions only the paragraphs (s21).
- **Suggestion:** take page boundaries from the settled PDF, or list "Proof of Lemma 2.1 is on page 1 in the PDF".

**N4. Typing `\alpha`, `\emph{…}`, `\le` or `\newcommand` in prose saves `\textbackslash{}` escapes.**

- **Steps:** type at speed: `For \alpha small, \emph{every} rate \le one and \newcommand{\F}{\mathcal F} done.`
- **Saved (`dl-a33`):**

  ```
  For \textbackslash{}alpha small, \textbackslash{}emph\{every\} rate \textbackslash{}le one and \textbackslash{}newcommand\{\textbackslash{}F\}\{\textbackslash{}mathcal F\} done.
  ```

- **Other details:**
  - The menu offers `\alpha`, but a space doesn't accept it.
  - Pressing Escape on the menu, then carrying on, also escapes the text (s32).
  - The long token overflows the margin (`33a-fast-typist.png`).
- **Suggestion:**
  - Space or `{` should complete a known command.
  - A maths-only command typed in prose should open an inline formula.
  - Never escape silently: show "Typed as text: \alpha. Undo to keep the command."

**N5. A paragraph whose inline maths TeX breaks never settles to the PDF's lines.**

- **What happens:**
  - TeX breaks after `=` and after `\mid` inside `$\E_t[f(X_{t+1})] = \int…$` and `$\Var(X_{t+1}\mid\Filt_t)$`.
  - Pages can't break there, so its lines differ from the PDF's.
  - The chip still says "is not on the PDF's lines yet" after 30 s or more (s19, s21, `19-tex-settle-30.png` vs `built-tex.pdf`).
- **Suggestion:** allow breaks after relations and binary operators in inline maths, or drop "yet" and say why the lines differ.

### Minor

**N6. A rejected formula draft disappears after a trip to Source and back, while "1 edit not saved" stays. Use mine silently does nothing.**

- **What happens:**
  - The draft box is gone from the page, but the chip remains.
  - Use mine does nothing and gives no message; Drop mine works (s24–s26, `25c-chip-after-roundtrip.png`).
  - The editor bar holding the chip is scrolled out of view on load (`25a-on-load.png`).
- **Suggestion:**
  - Clicking the chip reopens the draft.
  - Disable Use mine for a draft that cannot be saved, and say why.
  - Pin the editor bar.

**N7. Pictures are cropped tight, and their names carry PDF debris.**

- The Lemma's last line has its subscripts cut (`21-lemma-clip.png`).
- Accessible names read "b Corollary 2.3…" and "− 1 Remark 2.4…" (s05).
- **Suggestion:** crop to the ink box plus the depth of the last line, and name pictures by environment and number.

**N8. Inline maths is drawn about 10% larger than the PDF's 11 pt text.**

- Evidence: `18a-t45-mixed.png` vs `03b-pdf-overlay.png`.
- **Suggestion:** scale KaTeX to the class's maths size.

### Polish

- **N9.** The LaTeX box under a picture doesn't wrap, so line ends are hidden (`29d-typed.png`). Wrap it, or let it grow.
- **N10.** The Equation dialog has no keyboard Insert: Enter adds a newline and Ctrl+Enter does nothing (s08). Add Ctrl/Cmd+Enter.
- **N11.** Outside M1, not counted: in the AMS fixture,
  - the title block overlaps "2020 Mathematics Subject Classification";
  - the abstract sits far below its heading;
  - `\input` lines show raw;
  - in `main-result.tex`, "Main result" has no number while the Lemma under it says 2.1 (`35a-ams.png`, `35b-ams-section.png`).

## Journey

The first page now looks like my PDF, and the theorems are real pictures with the right numbers. The "Approximate" chip with Show which is honest. But my proof had moved to page 2 while the PDF keeps it on page 1.

Inline work is now a pleasure: `$f$` becomes a formula, Σ lands at the caret, and edits and undo are exact. Leaving a formula in the abstract with End then → still threw me to page 2 and ate my words, twice.

When I redefined `\E`, the page kept the old glyph until I reloaded, but this time it said so.

Then the theorems. Lemma opened its proof. Theorem opened its proof. A click on Definition sent my typing into `\section{Main result}`. I never found a dependable way to open the lemma that holds my `align`. My reflexive `\alpha` came out as `\textbackslash{}alpha`.

Source still feels like home. I'd use Pages for prose and inline formulas, and Source for theorem work, until a click on a theorem opens that theorem every time.

## Files in /tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/mathematician/

- **Reports:** `recheck.md`, `journey.md`. `findings.md` was refused by the harness; its content is above.
- **Helpers:** `me.cjs`, and `state.json`, which holds the test account's session cookie.
- **Scripts:** `s01-signin-import.cjs` through `s36-final.cjs`, plus `s27b-open-lemma.cjs`, `s35b.cjs` and `s35c.cjs`.
- **Screenshots** (`01-*` to `35*` `.png`). The key ones:
  - `02-top-t25.png`, `02-scroll-1.png`, `03b-pdf-overlay.png`;
  - `10-pic4-clicked.png`, `12a-kbd-selected.png`, `31-def-click-0.65.png`, `29d-typed.png`;
  - `15b-left-typed.png`, `17e-compare.png`, `18a-t45-mixed.png`;
  - `19-first-fit-typed-vs-settled.png`, `19-tex-settle-30.png`, `20-built-tex-scroll1.png`, `21-lemma-clip.png`;
  - `22c-other-click.png`, `25c-chip-after-roundtrip.png`, `33a-fast-typist.png`;
  - `32d-source.png`, `34a-logs.png`, `34b-code-to-pdf.png`, `35a-ams.png`, `35b-ams-section.png`.
- **PDFs:** `built-orig.pdf`, `built-tex.pdf`.
- **Inputs:** `paper/`, `paper.zip`, `ams.zip`.
- **Source downloads:** `dl-*/` and `dl-*.zip`. `b*`/`r*` are before an action and `a*` after it; `u*`/`rd*` are the undo/redo steps; `final` is the restored paper.
