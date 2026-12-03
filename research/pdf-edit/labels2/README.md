# Independent click labels for cite, inline math and display math (corpus2)

Labels for the 4 tuning and 2 held-out papers of `research/pdf-edit/corpus2.json`. Format as in `../labels/README.md`: `{paper, page, x, y, expected, clicked}`, `x,y` in PDF points from the bottom-left, page 1-based, `expected` = `{file, from, to, kind}` (UTF-8 byte offsets, half-open, file relative to the paper dir) or `{refused:true, why}`. Kinds: `cite` (the whole cite command incl. optional args), `math-inline` (`$..$` / `\(..\)` with delimiters), `math-display` (the whole `equation`/`align`/... environment or `\[..\]`). Extra field `piece` names the source span so several clicks on one piece can be counted; each file has `pieceCount`, `universe` and `dropped` summaries. Tuning labels are in `<paper>.json`, held-out in `heldout/<paper>.json`.

## Independence

The truth does not use `scripts/pdf-edit/markers.ts`, `markmap.ts` or `packages/latex/src/resolve.ts`, nor `parse()`. `grep -rn -E "markers|markmap|resolve" tools/` finds only the sentence that says so in the header of `label.mjs`; `check.mjs` also fails if a tool imports those names. The only inputs are the `.tex` sources, the `.aux`, the PDF (hyperref link annotations via pdf.js, glyph boxes via pdf.js `getTextContent`, word boxes via `pdftotext -bbox`) and the SyncTeX file, read by my own parser (`tools/synctex.mjs`).

Builds: each paper was copied to a scratch dir (the corpus is untouched) and built with the `paperweave-tex` image the way `compile.ts` `sandbox()` does: `docker run --rm --network none --read-only --tmpfs /tmp ... paperweave-tex timeout -s KILL 300 latexmk -norc -cd -pdf -no-shell-escape -bibtex-cond -interaction=nonstopmode -file-line-error -synctex=1 ./<root>`. All 6 exited 0 and the page counts equal `corpus2.json` (107, 68, 28, 18, 39, 16). These are the PLAIN builds (no markers).

## Method

* **cite.** hyperref gives one link annotation per cited key, with the destination `cite.<key>` and a rectangle exactly around the printed number or author/year. The SyncTeX leaf records (`x`, `k`, `g`, `$`) inside that rectangle give the (file, line). The source cite is the unique `\cite..{..}` (comments and verbatim blanked) that contains the key and whose line range holds every record line. Then the printed text under the rectangle must show the key's number, year or first author from `\bibcite` in the `.aux` (this is the "k-th rendered token against `\bibcite`" check). Click = centre of up to two words of the rectangle (or the 30%/70% points of one wide word).
* **math-inline.** My own source scan finds every `$..$` / `\(..\)` that opens and closes on one source line and is not inside a display. A source line is used only if the number of SyncTeX math (`$`) records on that line is exactly twice its number of spans. Record pair i is span i in order; the pair must be adjacent among all `$` records of the page, on one baseline, with increasing x, and not split over two typeset lines. The click is on a pdf.js glyph item lying wholly between the pair's two x positions. Cross-check: when the source word before the `$` is a plain word of 3+ letters and the PDF has a word ending just left of the math, they must agree (ligatures and hyphenation handled): 2141 pieces checked, 1 mismatch (dropped).
* **math-display.** Environments are found in the source (`\[..\]`, `$$` excluded from the labels, the amsmath family). A glyph item qualifies when a SyncTeX leaf record from a line strictly inside the environment sits on its baseline (within 1.2 pt) and within 70 pt of it, and no record of any other source line sits on that glyph. At most 3 clicks, in different rows. Equation numbers `(n)` are never chosen as display clicks.
* **refusals.** All generated text with no source piece: `(n)` equation numbers (own-line record at the same place; skipped where the env uses `\tag`), `[n]` bibliography labels (a number from `.aux`, first on its line, not inside a link), page numbers (bottom-centre, offset constant across pages), section numbers (found by matching a plain `\section{Title}` against the PDF words and taking the number before it), `Theorem/Lemma/Example/... n.` and `Figure/Table/Algorithm n:` labels (first on the line, not a link).
* Any point the method is unsure of is dropped (see below). Nothing is guessed.

## Counts (clicks; pieces in brackets)

| paper | cite | math-inline | math-display | refused |
|---|---|---|---|---|
| iclr-main (tuning) | 356 (144) | 264 (130) | 144 (60) | 49 |
| amortized-evidence (tuning) | 308 (58) | 253 (130) | 238 (118) | 22 |
| copied-perturbed (tuning) | 174 (85) | 179 (130) | 30 (12) | 45 |
| lind-jepa (tuning) | 121 (56) | 300 (130) | 41 (18) | 47 |
| **tuning total** | **959** | **996** | **453** | **163** |
| adenkf (held-out) | 226 (82) | 207 (100) | 135 (57) | 35 |
| dawn-thermal (held-out) | 130 (65) | 208 (100) | 26 (11) | 36 |
| **held-out total** | **356** | **415** | **161** | **71** |

Refusals total 234: equation number 75, bibliography bracket 84, figure/table/algorithm number 30, section number 27, page number 12, theorem-like number 6. Cites and displays use every piece the method accepts; inline math is a random sample of up to 130 (tuning) / 100 (held-out) accepted pieces per paper, seeded by the paper name, because the accepted pool is thousands.

## What was dropped, and why (all six papers; `dropped` in each file has the per-paper numbers)

* cite: 846 link annotations; 65 had no source occurrence of the key on the record line (the cite is inside a macro or the line tags differ), 40 where the same key occurs twice in the line window (ambiguous), 28 with no word in the rectangle, 15 with no SyncTeX record inside it, 2 keys missing from `.aux`.
* math-inline: 11860 source spans in the labelled files. 1631 spans on lines where the SyncTeX `$` count differs from 2 x spans (math inside tables/`tabular` cells carries other line numbers; `\big`, `\bm` and similar macros add `$` records; macro-defined math), 84 math pieces split over two typeset lines, 24 lines sharing a multi-line or display math, 674 matched pieces with no glyph wholly inside the pair, 1 context mismatch, 1 non-adjacent pair. Math spanning several source lines is never labelled. Because lines with extra records are dropped whole, inline math that uses `\big`, `\left` macro wrappers, or sits in table cells is under-represented.
* math-display: 454 environments; 276 have at least one clean glyph, 3 have no inner source line (one-liners), the rest have no glyph that passes the "no foreign record on the glyph" rule (mostly displays inside floats/theorem boxes whose lines are tagged differently). `$$..$$` is not labelled.
* Not labelled by design: multi-line cites, `\nocite`, cites made by user macros, math in headings/captions that SyncTeX tags differently (these fall under the drops above).

Known limits: the glyph click for display math may land on a delimiter or script glyph; it is still inside the environment. Click coordinates come from glyph boxes (error about 1 pt).

## Audit

`audit/` holds 40 random PNG crops per kind (`cite-NN.png`, `math-inline-NN.png`, `math-display-NN.png`) and 20 for refusals; each shows the page with the click drawn (red ring) and the source span printed under it. `audit/index.json` maps a crop to its label file and point index. The worker looked at 65 of the 120 kind crops (and 10 refusal crops), as sheets of 5: cite 1-5, 6-10, 21-25, 26-30, 31-35 (25); math-inline 1-5, 11-15, 21-25, 31-35 (20); math-display 1-5, 11-15, 21-25, 31-35 (20); that is 65 kind crops plus 10 refusal crops (refused 1-5, 11-15), 75 in all. None was wrong. Minor observation: a few display clicks fall on a delimiter glyph (a tall bracket piece or a closing `)`); they are still inside the environment. The crops come from the final label files (`node tools/audit.mjs 12345`).

## Rerun

```
node research/pdf-edit/labels2/check.mjs            # acceptance checks (shapes, counts, audit, independence)
node research/pdf-edit/labels2/check.mjs --examples # plus every span
```

Regenerating the labels needs the builds: build each paper as above into `$B/<paper>`, then
`B=$B X=$X node tools/extract.mjs $B/<paper>/<root>.pdf $X/<paper>.json` for each paper and `B=$B X=$X tools/run.sh`; `B=$B node tools/audit.mjs 12345` redraws the audit. (`tools/extract.mjs`, `synctex.mjs`, `src.mjs`, `label.mjs`, `run.sh`, `audit.mjs`.)
