# Hand-labelled ground truth for click-to-source resolution

One JSON per non-held-out paper in `research/pdf-edit/corpus.json` (8 papers). `real-acm` and `real-natbib` were not opened, built or read.

Point format: `{paper, page, x, y, expected, clicked}`. `x,y` are PDF points, origin bottom-left, page 1-based. `expected` is `{file, from, to, kind}` (file relative to the paper dir; `from`/`to` are UTF-8 byte offsets, half-open) or `{refused:true}` (plus `why`). `clicked` is the PDF text under the click, for humans only.

Kinds: `prose` (the whole sentence, ending at its period, including inline macros/math/cites inside it), `math-inline` (`$...$` with delimiters), `math-display` (the whole `equation`/`align` environment or `\[...\]`), `cite` (the whole cite command incl. optional args), `ref` (the `\ref`/`\eqref` command only, not the `Section~` before it), `heading` (the `\section{..}`-family command only, not its `\label`), `caption` (the whole `\caption{..}`).

## Independence

Labels use no `parse()`, no synctex and no resolver. Method:

1. Built each PDF with the `paperweave-tex` image, as `compile.ts` `sandbox()` does: `docker run --rm --network none -v <copy>:/work -w /work paperweave-tex latexmk -pdf|-xelatex -interaction=nonstopmode main.tex` (xelatex for `real-xelatex`). All 8 exited 0. Copies were made under the scratch dir, so fixtures are untouched.
2. Read every `.tex` source and the page text positions (pdfjs-dist `getTextContent`, plus `pdftotext -bbox` word boxes) and chose pieces by hand.
3. For each point I wrote, by hand, the exact source text of the piece (`tools/specs.mjs`) and a PDF text string to click. `tools/gen.mjs` only does mechanical lookups: it finds the source text in the file (whitespace-insensitive, unique or explicit occurrence) to get byte offsets, and turns the PDF text into coordinates (word box for words/phrases, text item box for math glyphs). It never maps PDF to source by itself.
4. Rendered each page to PNG, drew every point (red = resolve, blue = refuse) and looked at them (article-basic p1, ieee-multifile p1, real-tikz p2 reviewed in full; the rest were checked through the printed click text next to each span). A first version placed some clicks by interpolating inside long text items and was off by several points on `\ref` numbers; the word-box refinement was added after seeing that.
5. `check.mjs` slices `source.slice(from,to)` for every point and tests it against the shape of its kind.

## Selection

About 30 points per paper, spread over: prose sentences (12 where the paper has them), inline math, display math, cite, ref, heading, caption, and 3-5 refusals. These fixtures are tiny (1-3 pages, 4-20 sentences), so there are fewer distinct pieces than points; several points are different clicks on the same piece (different words of a sentence, different glyphs of a formula, different characters of `[1]`). The prose sentences were taken from different files, columns and pages.

Refusals are text the compiler generated and that has no source piece to edit: page numbers, equation numbers `(1)`, section numbers, theorem/`Claim.`/`Lemma 1.`/`TABLE I`/`Fig. 1.`/`Algorithm 1:` labels, the `References`/`Abstract`/`Keywords:`/`Email address:`/date text, and bibliography entries (come from `refs.bib`).

Interpretation note: the task asked for a refused "`\ref` number". A click on the number printed by a `\ref` is a legitimate `ref` point (labelled so); the refused numbers here are the generated ones (equation, section, theorem and caption numbers), which no `\ref` produced.

## Known gaps (not hidden, and checked by `check.mjs` against the sources)

Kinds that do not exist in a paper have no points:
- `caption`: ams-multifile, real-biblatex-subfiles, real-elsevier, real-llncs, real-xelatex
- `ref`: real-biblatex-subfiles, real-elsevier, real-llncs, real-xelatex
- `math-display`: real-llncs, real-tikz, real-xelatex
- `cite`: real-tikz, real-xelatex
- No page number exists on the PDF page for ams-multifile, ieee-multifile, real-elsevier, real-llncs (refusals use other generated text there).
- Totals per paper: article-basic 35, ams-multifile 32, ieee-multifile 34, real-biblatex-subfiles 33, real-elsevier 31, real-llncs 27, real-tikz 31, real-xelatex 26.
- Deliberately not labelled because the right span is ambiguous: sentences that run through a display (`... shifts the second by $..$, and \[ .. \]`, `We water when \begin{equation}..`), list items, the `\todo{}` text, TikZ node text, listing code.
- `\textcite`/`\autocite` print author-year text; a click on any of it is labelled with the whole command.
- `real-xelatex` has non-ASCII source (`ï`, `ü`, Greek math), so its offsets test byte versus character offsets.
- Click coordinates come from glyph boxes; the error is about 1-2 points horizontally (single-word targets such as `\ref` numbers are at most ~3 points wide, so a resolver hitting the neighbouring word is a real miss).

## Spot checks (`source.slice(from,to)`, from `node check.mjs --examples`)

```
ams-multifile #0  prose        main.tex[640,758)  "We prove that any two replicas applying the same set of splices reach the same\nsequence, regardless of delivery order."
ams-multifile #12 math-inline  sections/prelim.tex[55,61)  "$\\Seq$"
ams-multifile #17 math-display sections/main-result.tex[281,319)  "\\[\n  i_2' = i_2 + \\len(t_1) - d_1 .\n\\]"
ams-multifile #20 cite         sections/prelim.tex[375,397)  "\\textcite{shapiro2011}"
ams-multifile #23 ref          sections/main-result.tex[538,555)  "\\ref{lem:commute}"
ams-multifile #26 heading      sections/prelim.tex[0,23)  "\\section{Preliminaries}"
ieee-multifile #17 math-display sections/method.tex[365,494)  "\\begin{align}\n  \\pi(\\sigma(e)(T)) &= e(\\pi(T)), \\label{eq:commute} \\\\\n  |\\sigma(e)| &\\le |e| + c . \\label{eq:minimal}\n\\end{align}"
ieee-multifile #20 cite        sections/intro.tex[131,147)  "\\cite{knuth1984}"
ieee-multifile #28 caption     tables/ablation.tex[19,55)  "\\caption{Edits checked per template}"
real-biblatex-subfiles #0 prose intro.tex[75,148)  "A greenhouse has many zones, and each zone wants its own amount of water."
real-biblatex-subfiles #20 cite intro.tex[199,216)  "\\autocite{lund21}"
real-biblatex-subfiles #17 math-display sections/model.tex[129,187)  "\\begin{equation}\n  s_i < \\theta_i - \\delta,\n\\end{equation}"
real-tikz #12     math-inline  main.tex[1700,1703)  "$Q$"
real-tikz #17     ref          main.tex[555,569)  "\\ref{fig:flow}"
real-tikz #23     caption      main.tex[866,908)  "\\caption{Entries move from left to right.}"
real-xelatex #14  math-inline  chapters/gaps.tex[69,78)  "$n \\le 3$"
real-xelatex #20  heading      chapters/gaps.tex[0,14)  "\\section{Gaps}"
```

`check.mjs --examples` prints the span of every point.

## Rerun

```
node research/pdf-edit/labels/check.mjs            # acceptance checks
node research/pdf-edit/labels/check.mjs --examples # plus every span
```

`tools/` holds the generator (`specs.mjs` = the hand-written labels, `gen.mjs`, `dump.mjs`, `annot.py`). They expect the built PDFs at `$SCR/b/<paper>/main.pdf` and are kept as provenance, not needed to run the checks.
