The tester's harness refused writes to findings.md, so it returned this report as text. The coordinator saved it here unchanged.

# phd-student (Amara Okafor): G1 second run, Pages

**Verdict:** not yet for Friday's draft, but close. The fixes from run 1 hold: inserts go where the caret is, nothing is drawn over my text, the PDF button is quick and honest, and Ctrl+Alt+K works. But my words still ended up saved inside a `\section{}` heading, twice. A cut-and-paste turned my references into `\ref{…}` printed as text. And "Use mine" broke my paper.

The harness let me write `recheck.md` but refused `findings.md`, with "subagents should return findings as text". So the findings and the journey below are their full content, and I did not write `journey.md`.

- **Run:** 5 Dec 2026, 12:18–12:55 UTC, main 59177f0, PAGES on.
- **Paper:** Blank Article, "Vaccine uptake in rural clinics — draft 1". Account `phd-student-amara@example.org`, Chromium at 1366×768.
- **Folder:** `/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/phd-student/`. File names below are in that folder.

## Re-check of the first-run findings

Also saved as `recheck.md`.

| #         | First-run finding                                                            | Now                                                                                                                                                                                                                                                                                                                                                                                                                  | Evidence                              |
| --------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| B1        | Inserts land at the top of the abstract, and the next typing is lost         | **Fixed, with a new edge.** Reference (button and Ctrl+Alt+R), Citation, inline `$…$`, display equation and Figure all go in at the caret, and focus returns to the page. Typing after a reference or citation continues in the sentence. The new edge: after a display equation or figure at the end of a paragraph, the caret lands in the next heading (N1).                                                      | s11, s13, s14, s16, s43; 20, 23, 27   |
| M1        | Equation and headings drawn over text while the badge says "Matches the PDF" | **Fixed.** I wrapped the title to two lines: the geometry check finds no overlaps. The status honestly says "Approximate: 2 parts…", and "Show which" names the paragraphs.                                                                                                                                                                                                                                          | 07, 12, 13-after-title\*, overlap.cjs |
| M2        | Text saved into `\section{}` through overlaps                                | **Changed.** The overlaps are gone, but text still reaches `\section{}` by a new route (N1).                                                                                                                                                                                                                                                                                                                         | 27, 82                                |
| M3        | A broken brace freezes the block; Source points at the wrong line            | **Still there.** See below.                                                                                                                                                                                                                                                                                                                                                                                          | 38–44, 70–75                          |
| M4        | Both breakers re-wrap the paragraph when the build settles                   | **Still there.** The settle comes 3–4 s after the last key, and all 5 lines are re-broken in both modes. tex: words move 19–51 px, and the live hyphens (re-imbursing, Interdis-ciplinary) differ from the PDF's (out-reach, In-terdisciplinary). first-fit: words move up to 101 px. Neither moves backwards while I type.                                                                                          | 59/60/61-{tex,first-fit}\*, s34       |
| m1        | A paste over maths replaced only the first line                              | **Changed (different test).** A one-paragraph Word paste with “ ” ’ — % & $ \_ # lands escaped and prints right. A two-paragraph paste into the last paragraph is refused (N6).                                                                                                                                                                                                                                      | 89, 92                                |
| m2        | `"` and `--` drawn unlike the PDF                                            | **Changed.** `--` is now drawn as an en dash, and the page and PDF agree on `"`. But both print ”access” with two closing quotes (N5).                                                                                                                                                                                                                                                                               | 16, 66                                |
| m3        | Unlabelled →/← buttons over the paper                                        | **Fixed.** They sit on the divider, named "Jump to PDF" and "Jump to source".                                                                                                                                                                                                                                                                                                                                        | 10, 44                                |
| m4        | Page number at the top                                                       | **Fixed.** It is at the foot.                                                                                                                                                                                                                                                                                                                                                                                        | 13-after-title-s1                     |
| m5        | "This class is new" on Blank Article                                         | **Fixed.** The message is gone; a fresh paper now opens "Approximate: 2 parts…" instead (N13).                                                                                                                                                                                                                                                                                                                       | 05, 07                                |
| m6        | Dialog gaps                                                                  | **Partly changed.** The figure dialog now explains: "Drop one into the text, or upload it from the list of files". It still has no upload of its own, and a scripted drop did nothing (unconfirmed with a real drag). After an upload through the file list, Figure works well. The citation dialog still can't add a reference. An empty table caption still shows only the browser's "Please fill out this field." | 76, 78–83                             |
| m7        | Ctrl+Alt+K dead                                                              | **Fixed.** It opens the citation dialog, and Esc returns the caret.                                                                                                                                                                                                                                                                                                                                                  | s41                                   |
| m8        | The editor opens scrolled, hiding the status line and toolbar                | **Still there**, now 79 px (`scrollTop` 79).                                                                                                                                                                                                                                                                                                                                                                         | 05, 06, s03                           |
| m9        | The PDF overlay opens at page 1                                              | **Fixed.** It opens at the caret's line, framed in yellow.                                                                                                                                                                                                                                                                                                                                                           | 64, 66                                |
| m10       | Undo enabled after a reload does nothing                                     | **Still there.** Neither the toolbar Undo nor Ctrl+Z changes anything, and nothing explains why.                                                                                                                                                                                                                                                                                                                     | s09                                   |
| p1        | Gap under "Abstract"                                                         | **Still there**, about 45 px (estimated from screenshots, not measured against the PDF).                                                                                                                                                                                                                                                                                                                             | 16                                    |
| Known gap | Title not editable on the page                                               | Unchanged, as expected for M1.                                                                                                                                                                                                                                                                                                                                                                                       | 09                                    |

M3 in detail:

- **Pages, missing `}` on `\section{Method`:**
  - It shows only "The last build failed." and a grey code block.
  - A click selects the whole block, and Enter only moves it.
  - Typing gives "That edit spans LaTeX structure. Make it in the source editor."
- **Source, same break:**
  - The dot is on line 1, with "File ended while scanning use of \@xdblarg…".
  - The "1 error" list now shows, but with no line number.
  - Logs opens a raw pdfTeX log in a new tab.
- **Unclosed `$`:** the page has "Not valid LaTeX yet: unclosed $." in its DOM but never shows it. Source shows 6 jargon errors on lines 39 and 41; the real fault is on line 38.
- Fixing it in Source recovers the page.

## The five G1 questions

1. **Feel.** Typing prose is like Word on real paper: Latin Modern, the PDF's line positions, and `% & $ _ #` and curly quotes escaped silently. Typing `$…$` making a formula felt magical. The spell broke in these places:
   - My sentence became a heading after inserting an equation and a figure.
   - A moved sentence printed `\ref{sec:method}`.
   - `\emph` printed as text.
   - One missing `$` or `}` turned a whole section into grey code I couldn't fix on the page.
   - I couldn't start a new paragraph at the end of the paper.
2. **Breakers.** tex feels better while typing: even spacing and hyphens. first-fit leaves wide gaps. Both re-break every line at the settle, 3–4 s after the last key. tex moves words less (19–51 px against up to 101 px) but its hyphen points differ from the PDF's. D1: tex, but the settle jump still needs work.
3. **Source.** Yes, it feels like Overleaf: Recompile, an error list, Logs, the divider and labelled jump buttons. But the gutter error for a missing `}` is on line 1, the messages are TeX jargon, the error list has no line number, and Logs is a raw dump.
4. **PDF button.** Yes, and quickly: about 2 s, at my place, with the line highlighted, "Built at 12:45 PM, 1 minute ago" and an honest "Approximate: 1 part…". Esc closes it. It doesn't say which part differs. Inline maths drawn larger on the page isn't counted.
5. **Trust.**
   - Wrong text saved: `\section{where d is …Conclusion}`, `\section{ FigureMethod}` and `\textbackslash{}ref\{…\}`.
   - "Use mine" saved a formula with no closing `$` and broke the build.
   - The page said "1 edit not saved" when the edit was saved, and lost an unsaved one silently on reload.
   - The caret surprised me after block inserts, and arrowing up from a heading typed into an equation.
   - The page didn't hide differences: it said "Approximate", and no overlaps.

## New findings

### Major

**N1. After a display equation or figure at the end of a paragraph, the caret lands in the next heading, and my words are saved inside `\section{}`.**

- **Steps:**
  1. Put the caret at the end of "…We fitted a logistic model:", which is followed by `\section{Conclusion}`.
  2. Insert a numbered equation.
  3. Type "where d is the distance to the clinic in kilometres."
  4. Do the same with a Figure before `\section{Method}`, then type " Figure".
- **Expected:** the caret goes into a new paragraph after the block.
- **Actual:**
  - The caret is at "|Conclusion".
  - The source has `\section{where d is the distance to the clinic in kilometres.Conclusion}` and `\section{ FigureMethod}`, and the Outline shows both.
  - Enter at the start of a heading doesn't open a paragraph above it.
  - ArrowUp from the heading goes into the equation's LaTeX, and the typing becomes maths.
- **Evidence:** 27-eq-inserted.png, 29, 30, 81, 82; s16-eq2, s18-fixhead, s43-fig.
- **Suggestion:** after inserting a block at a paragraph end, create an empty paragraph and put the caret there. Allow Enter at the start of a heading to open a paragraph above it. Add a test that the heading text is unchanged.

**N2. Cut and paste inside Pages turns references into literal `\ref{…}` text.**

- **Steps:** select "Section 2 and Section 3 hold." (the numbers are references), press Ctrl+X, then Ctrl+V elsewhere.
- **Actual:**
  - The page shows "Section \ref{sec:method} …".
  - The source has `Section~\textbackslash{}ref\{sec:method\}`.
  - On copy, the `text/html` holds `<span class="pw-atom pw-cite">\cite{knuth1984}</span>`, which paste escapes as plain text. The `text/plain` copy drops the "[1]".
- **Evidence:** 17-after-cutpaste.png; s07, s08 (clipboard dump).
- **Suggestion:** rebuild the app's own atoms on paste, keep the printed numbers in `text/plain`, and add a round-trip test.

**N3. A maths edit left through the Source button gives a false "not saved", and "Use mine" writes invalid LaTeX.**

- **Steps:**
  1. Arrow into `$p = 292/412 \approx 0.71$`. The box shows the `$` signs too.
  2. Press End, then Backspace (this deletes the closing `$`), and type `2`.
  3. The box warns "Not valid LaTeX yet".
  4. Click Source (unchanged), then Pages.
  5. The status says "1 edit not saved: your formula is not in the paper", with Use mine / Drop mine / Open in Source. Press Use mine.
- **Actual:**
  - The source becomes `\approx 0.712 overall…` with no closing `$`.
  - The build fails, Results turns into a frozen code block, and Source lists 6 errors.
  - A _valid_ edit (0.71→0.72) left the same way was saved, but the status still said "not saved".
  - The invalid edit vanishes silently on reload.
- **Evidence:** 46-um-edited, 48-um-back, 38-broken-dollar-results, 44-src-error, 52-false-alarm; s19, s26, s27, s29.
- **Suggestion:**
  - Hide or lock the `$` delimiters in the box.
  - Never let Use mine write a formula the box marked invalid; offer "Fix it here".
  - Use plain wording instead of the co-author wording.
  - Clear the notice once the edit is saved.

### Minor

**N4. `\emph`, `\textbf` and `\textit` print their backslash.**

- **Actual:**
  - The `\` menu offers maths and references only: \mu \pi \in \ref \sum…; \c → \cup \cap \cref \cite \citep \citet; \e → \eqref \equiv \exists \epsilon; \t → \text \theta; \f → \frac \forall \footnote.
  - Typed `\emph` is saved as `\textbackslash{}emph`, with no warning.
- **Evidence:** 53, 55, 57; s30–s33.
- **Suggestion:** offer the text styles, which map to Emphasise and Bold, and warn about unknown commands.

**N5. A typed `"` is saved as `\symbol{34}` and prints ”access” with two closing quotes,** on the page and in the PDF. Pasted curly quotes print fine.

- **Evidence:** 16; s37 PDF text.
- **Suggestion:** smart quotes by context.

**N6. Enter at the end of the last paragraph (before `\bibliographystyle`) does nothing.**

- A two-paragraph paste there is refused: "That edit spans LaTeX structure. Make it in the source editor."
- Enter mid-paragraph and a one-paragraph paste work.
- **Evidence:** 86, 87, 89, 90; s45, s46.
- **Suggestion:** treat the end of the paper like any other paragraph end.

**N7. Inserts don't replace a selection.** A Reference over the selected text "\ref{sec:method}" went in after it, and the selected text stayed.

- **Evidence:** s11 output.
- **Suggestion:** replace the selection.

**N8. The Equation dialog shows "KaTeX parse error: Unexpected end of input in a macro argument, expected '}'…".**

- It adds "It can still be applied", and Insert stays enabled for broken LaTeX.
- **Evidence:** 25-eq-broken-preview.png.
- **Suggestion:** say "a `}` is missing after `{1-p`", and confirm before inserting.

**N9. An insert button with no caret jumps the page to the top** (scrollTop 699→0) while showing "Put the caret in the text where it should go, then try again."

- **Evidence:** 25a, s17.
- **Suggestion:** don't scroll.

### Polish

- **N10.** Inline maths is drawn larger than the text on the page, unlike the PDF, and it isn't in the "Approximate" count. Evidence: 64 against 66.
- **N11.** The sticky status chip floats over the page text while scrolling. Evidence: 13-after-title-s1.
- **N12.** `?breaker=tex` on the paper's `/projects/<id>` address lands on the Overview page; it works only on the `/files/<id>` address. Evidence: s36.
- **N13.** A brand-new Blank Article opens as "Approximate: 2 parts…", so a newcomer's first sight is "approximate". Evidence: 05, 07.
- **N14.** Mod+Shift+L does nothing until the caret is in the text. Evidence: s05.
- **N15.** A citation is inserted with no space (`distance\cite{…}` prints "distance[1]"); `~\cite` would be better. Evidence: s14.
- **N16.** On a 390 px phone, the first screen is all app bar and file list. Reading layout and the PDF overlay work well there. Evidence: 91, 92.

## Journey (Amara)

- **Start:** signed in and created the paper from Blank Article without trouble. The page looked real, though it said "Approximate", and the toolbar was hidden until I scrolled up. The title still meant a trip to Source.
- **Writing:**
  - The abstract and introduction typed like Word. `$p = 292/412 \approx 0.71$` became a real formula as I typed, which delighted me.
  - Citation and Reference went exactly where my caret was, and I kept typing.
- **Where it went wrong:**
  - After I inserted my model equation and typed the next sentence, my Conclusion heading became "where d is the distance… Conclusion". Same with a figure: "FigureMethod".
  - Moving a sentence printed `\ref{sec:method}`.
  - Changing one digit in a formula ended with "1 edit not saved". I pressed "Use mine", and my Results section went grey with six errors I couldn't read; I had to go to Source.
  - `\emph` printed as text.
- **What I liked:** the PDF button is lovely. It opens where I am and highlights my line.

Would I write my next paper in Pages? **Not yet. After N1–N3 are fixed, yes; it is closer to Word than Overleaf ever was.**

## Files in my folder

All under `/tmp/claude-0/-home-user-PaperWeave/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad/ux-g1b/phd-student/`:

- **Report:** `recheck.md`.
- **Helpers:** `h.cjs`, `h2.cjs`, `pt.cjs`, `overlap.cjs`, `shot.cjs`, `srcdump.cjs`, `paper.url`, `state.json`, `uptake.png`.
- **Scripts:** `s01-signin.cjs` … `s47-phone.cjs`. A few runs failed midway and were re-run after a fix.
- **Screenshots** (one per step; names say what each shows):
  - 01–13: sign-in and setup
  - 14–24: writing, cut-and-paste and inserts
  - 25–36: equation inserts and the maths box
  - 37–52: broken `$`, the frozen block and the Use mine tests
  - 53–58: the `\` menu
  - 59–61: tex and first-fit
  - 62–69: the PDF overlay
  - 70–75: broken brace and Logs
  - 76–83: figure and table dialogs
  - 84–90: paste and Enter at the end of the paper
  - 91–92: phone

I changed nothing outside my folder, used only `@example.org`, and restarted no services. Scripted steps left some text that I cleaned up and did not count: a paragraph split by End on a wrapped line, and a Shift-click that removed one reference, which I put back.
