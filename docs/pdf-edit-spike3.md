# Edit in the PDF, spike 3: gate result

Question: can a click on the compiled PDF open the exact LaTeX source of a `\cite`, an inline formula or a display formula for editing, without ever opening the wrong piece?

This is the third and last round of the spike. It is written to be read on its own; `docs/pdf-edit-spike.md` and `docs/pdf-edit-spike2.md` hold the details of rounds 1 and 2.

## The three rounds in short

| Round | Approach tested                                                                                                                                                                                                                      | Result                                                                                                                                                                                 | Decision                                                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1     | Resolve the click with SyncTeX plus the LaTeX parser (`packages/latex/src/resolve.ts`)                                                                                                                                               | 15 wrong of 326 hand-labelled clicks (4.6%, Wilson 95% 2.8–7.5%)                                                                                                                       | **Stop** as an edit target. Keep it for jump-to-source, where a wrong jump costs nothing. |
| 2     | Marker map: build the paper a second time with position markers around every piece (`scripts/pdf-edit/markers.ts`), use the map only on pages whose text sits exactly where it does in the plain PDF (`scripts/pdf-edit/markmap.ts`) | 0 wrong in 3,340 labelled clicks, but 19 wrong in 21,742 clicks at the upper and lower edge of a glyph; one of two held-out papers did not build with markers; 193 of 276 pages usable | **Conditional go**: four fixes, then re-run                                               |
| 3     | The same, with the four fixes                                                                                                                                                                                                        | 0 wrong in 3,340 labelled clicks, 0 wrong in 22,918 edge clicks, both held-out papers build, 272 of 276 pages usable                                                                   | **Ship rule met for all three kinds**                                                     |

Round 2 also fixed the sentence splitter of the round-1 resolver (15 → 8 wrong of 326); that resolver is still jump-to-source only.

## Decision

Ship rule, per kind: 0 wrong in at least 381 labelled clicks pooled over the six corpus papers (Wilson 95% upper bound on wrong below 1%), **and** 0 wrong in the evaluator's edge probe.

| Kind         | n    | correct      | wrong | refused | Wilson 95% LB, correct | Wilson 95% UB, wrong | Edge probe: wrong / points (UB) | Decision                         |
| ------------ | ---- | ------------ | ----- | ------- | ---------------------- | -------------------- | ------------------------------- | -------------------------------- |
| cite         | 1315 | 1178 (89.6%) | 0     | 137     | 87.8%                  | 0.29%                | 0 / 9,086 (0.04%)               | **ship**                         |
| inline math  | 1411 | 958 (67.9%)  | 0     | 453     | 65.4%                  | 0.27%                | 0 / 9,653 (0.04%)               | **ship**                         |
| display math | 614  | 370 (60.3%)  | 0     | 244     | 56.3%                  | 0.62%                | 0 / 4,179 (0.09%)               | **ship**, with the caveats below |

Pooled = 4 tuning papers + 2 held-out papers. The 234 clicks on generated numbers (equation, section, figure, theorem, page numbers, bibliography labels) were all refused.

No wrong answer remains, so there is no cause to report for one. What is left are refusals: clicks that do nothing. They are listed under "Why clicks were refused", each with whether it is a fix or a limit.

Caveats that belong to the decision:

- **Display is the thinnest.** Counting only clicks that were answered, display has 370, fewer than 381, and its bound is 1.03%. It has 276 distinct labelled displays (211 answered). On the held-out papers a labelled display click is answered 43% of the time. The rule as written is met; the evidence is weaker than for the other two kinds.
- **The edge probe is the test the fix was built against.** Round 2 found the 19 wrong answers with this probe; round 3 changed the lookup until the probe was clean. It is now a regression test more than an independent one. The glyph sweep below is the wider check, and it is a heuristic.
- **The held-out papers are used up.** They were scored in round 2 and again here, and both write-ups describe what went wrong on them. Any further tuning needs new held-out papers.
- **The harness changed during this gate.** See "adenkf".

## What changed in round 3

The four fixes of `docs/pdf-edit-spike2.md`, in `scripts/pdf-edit/markmap.ts` and `scripts/pdf-edit/markers.ts`:

1. **Lookup checks the glyph's line.** A click is answered only if every glyph under it is on the piece's own line (its baseline, or a sub- or superscript within 0.5 of the font size of it), and a piece's click band is cut where the glyphs of the neighbouring lines begin.
2. **Caption markers sit inside the white space** at the ends of a `\caption` argument.
3. **Files read before `\begin{document}` are not marked** (`preambleFiles()`, `markProject()`); a marked build that records no positions raises `MarkedBuildError` instead of giving an empty map.
4. **The page match compares widths too**, so a page on which words moved inside one long text item no longer passes.

## What was measured

- Corpus (`research/pdf-edit/corpus2.json`): six arXiv papers, CC BY 4.0, pdfLaTeX, 16 to 107 pages. Tuning: `iclr-main` (107 pages), `amortized-evidence` (68), `copied-perturbed` (28, two columns), `lind-jepa` (18, two columns). Held-out: `dawn-thermal` (16, two columns), `adenkf` (39, SIAM class).
- Labels (`research/pdf-edit/labels2/`): 3,574 clicks made without the marker code (cites from hyperref link rectangles, math from SyncTeX), each with the exact source span expected, or "should be refused". Unchanged since round 2; the round-2 audit found 0 wrong labels in 120 crops of the three kinds.
- Scoring: `scripts/pdf-edit/eval2.ts`. Build plain and marked; compare every page; on a matching page answer the click with `lookup()`; correct only if file, kind, start and end are identical. A click on a page that did not match is refused and counts in n.
- Tuning clicks come from `research/pdf-edit/results3/papers/*.json` (this round's tuning run). Held-out clicks were scored by me with `eval2.ts`, changed in memory only in: paper selection, label path, the sealed-paper guard, the fixture list (wrapper in `research/pdf-edit/results3/heldout.json`, key `evaluatorScripts`).
- I also rebuilt all six papers myself, plain and marked through `markProject()`, with `docker run --rm --network none … latexmk -synctex=1` as `compile.ts` `sandbox()` does, and re-scored the labels on those builds. The scores are identical to `eval2.ts` for all six papers.

## Results per paper

| Paper                   | Kind        | n   | correct     | wrong | refused | LB correct | UB wrong |
| ----------------------- | ----------- | --- | ----------- | ----- | ------- | ---------- | -------- |
| iclr-main               | cite        | 356 | 349 (98.0%) | 0     | 7       | 96.0%      | 1.07%    |
| iclr-main               | inline math | 264 | 236 (89.4%) | 0     | 28      | 85.1%      | 1.43%    |
| iclr-main               | display     | 144 | 59 (41.0%)  | 0     | 85      | 33.3%      | 2.60%    |
| amortized-evidence      | cite        | 308 | 238 (77.3%) | 0     | 70      | 72.3%      | 1.23%    |
| amortized-evidence      | inline math | 253 | 221 (87.4%) | 0     | 32      | 82.7%      | 1.50%    |
| amortized-evidence      | display     | 238 | 210 (88.2%) | 0     | 28      | 83.5%      | 1.59%    |
| copied-perturbed        | cite        | 174 | 155 (89.1%) | 0     | 19      | 83.6%      | 2.16%    |
| copied-perturbed        | inline math | 179 | 82 (45.8%)  | 0     | 97      | 38.7%      | 2.10%    |
| copied-perturbed        | display     | 30  | 12 (40.0%)  | 0     | 18      | 24.6%      | 11.35%   |
| lind-jepa               | cite        | 121 | 116 (95.9%) | 0     | 5       | 90.7%      | 3.08%    |
| lind-jepa               | inline math | 300 | 137 (45.7%) | 0     | 163     | 40.1%      | 1.26%    |
| lind-jepa               | display     | 41  | 20 (48.8%)  | 0     | 21      | 34.3%      | 8.57%    |
| dawn-thermal (held-out) | cite        | 130 | 128 (98.5%) | 0     | 2       | 94.6%      | 2.87%    |
| dawn-thermal (held-out) | inline math | 208 | 154 (74.0%) | 0     | 54      | 67.7%      | 1.81%    |
| dawn-thermal (held-out) | display     | 26  | 7 (26.9%)   | 0     | 19      | 13.7%      | 12.87%   |
| adenkf (held-out)       | cite        | 226 | 192 (85.0%) | 0     | 34      | 79.7%      | 1.67%    |
| adenkf (held-out)       | inline math | 207 | 128 (61.8%) | 0     | 79      | 55.1%      | 1.82%    |
| adenkf (held-out)       | display     | 135 | 62 (45.9%)  | 0     | 73      | 37.8%      | 2.77%    |
| **tuning**              | cite        | 959 | 858 (89.5%) | 0     | 101     | 87.4%      | 0.40%    |
| **tuning**              | inline math | 996 | 676 (67.9%) | 0     | 320     | 64.9%      | 0.38%    |
| **tuning**              | display     | 453 | 301 (66.4%) | 0     | 152     | 62.0%      | 0.84%    |
| **held-out**            | cite        | 356 | 320 (89.9%) | 0     | 36      | 86.3%      | 1.07%    |
| **held-out**            | inline math | 415 | 282 (68.0%) | 0     | 133     | 63.3%      | 0.92%    |
| **held-out**            | display     | 161 | 69 (42.9%)  | 0     | 92      | 35.5%      | 2.33%    |

Should-refuse clicks: 163 of 163 refused on the tuning papers, 71 of 71 on the held-out papers.

Against round 2, pooled correct went from 910 to 1178 (cite), 766 to 958 (inline math), 310 to 370 (display); held-out from 128 to 320, 154 to 282, 11 to 69. `dawn-thermal` display fell from 11 to 7 of 26: the line check of fix 1 refuses four clicks that were answered before.

### Three ways to count n

| Kind        | All clicks: n, wrong, UB | Lookup ran (page matched): n, wrong, UB | Answered: n, wrong, UB | Distinct pieces labelled (answered) |
| ----------- | ------------------------ | --------------------------------------- | ---------------------- | ----------------------------------- |
| cite        | 1315, 0, 0.29%           | 1298, 0, 0.30%                          | 1178, 0, 0.33%         | 490 (438)                           |
| inline math | 1411, 0, 0.27%           | 1379, 0, 0.28%                          | 958, 0, 0.40%          | 720 (470)                           |
| display     | 614, 0, 0.62%            | 597, 0, 0.64%                           | 370, 0, 1.03%          | 276 (211)                           |

Clicks are not independent (up to three per piece, six papers), so the intervals are optimistic.

## Edge probe

Every labelled click on a matched page, repeated at seven heights of the glyph cell under it: from 0.24 of the font size below the baseline to 0.84 above, same x. The truth stays the labelled piece. Run on my rebuilds of all six papers.

| Kind        | points | same piece    | refused | wrong | Wilson 95% UB, wrong |
| ----------- | ------ | ------------- | ------- | ----- | -------------------- |
| cite        | 9,086  | 8,236 (90.6%) | 850     | 0     | 0.04%                |
| inline math | 9,653  | 6,331 (65.6%) | 3,322   | 0     | 0.04%                |
| display     | 4,179  | 1,656 (39.6%) | 2,523   | 0     | 0.09%                |

Round 2 had 2, 17 and 0 wrong. Per paper, wrong is 0 in each of the six (points: `iclr-main` 5,348, `amortized-evidence` 5,593, `copied-perturbed` 2,681, `lind-jepa` 3,234, `dawn-thermal` 2,548, `adenkf` 3,514).

Same piece by height (fraction of the font size above the baseline):

| Kind        | −0.24 | −0.12 | 0    | 0.2  | 0.45 | 0.7  | 0.84 | of   |
| ----------- | ----- | ----- | ---- | ---- | ---- | ---- | ---- | ---- |
| cite        | 1173  | 1176  | 1176 | 1178 | 1178 | 1178 | 1177 | 1298 |
| inline math | 798   | 924   | 950  | 960  | 950  | 904  | 845  | 1379 |
| display     | 220   | 227   | 255  | 365  | 243  | 188  | 158  | 597  |

Cite is the same at every height. Inline math loses 17% of its answers at the lower edge. Display is answered at mid-height 61% of the time and at the other heights 26 to 43%: the price of fix 1 for displays (see below).

## Glyph sweep (heuristic)

Not a gate number and not hand-labelled truth. Every text item on matched pages, at three x positions and seven heights, with flags for answers that look suspicious: a one-line piece answered although the glyph's baseline is more than 6 pt above or 5 pt below the piece's line ("cross-line"; round 2: 2,642 of 1,557,247 points); a cite answered away from every hyperref cite link; math answered on an item that reads as prose; an answer on an item that looks like an equation number.

| Paper              | points        | answered    | cross-line | cite off its link | math on prose | on a number-like item |
| ------------------ | ------------- | ----------- | ---------- | ----------------- | ------------- | --------------------- |
| iclr-main          | 827,646       | 166,679     | 0          | 59                | 0             | 279                   |
| amortized-evidence | 439,260       | 234,471     | 123        | 49                | 21            | 0                     |
| copied-perturbed   | 236,900       | 45,074      | 0          | 7                 | 28            | 42                    |
| lind-jepa          | 142,280       | 40,949      | 0          | 0                 | 0             | 105                   |
| dawn-thermal       | 80,278        | 16,665      | 0          | 0                 | 0             | 0                     |
| adenkf             | 270,179       | 119,982     | 60         | 35                | 42            | 240                   |
| **all six**        | **1,996,543** | **623,820** | **183**    | **150**           | **91**        | **666**               |

I read the source of the flagged pieces. None is a wrong answer:

- Cross-line, 183 points in 28 pieces, all 28 read: the glyph is a deep subscript or a limit of the answered formula itself, 5.1 to 5.9 pt below its baseline (`$q_{\htheta,\hlambda}^N(…)$`, `$\mathcal R_{B_J^{\mathrm{tr}},Q}$`, the lower limit of a `\sum` in a one-line display). The flag's threshold is 5 pt; the lookup allows half the font size, 5.5 to 6 pt here. `iclr-main`, which had 0.43% of its points flagged in round 2, has 0.
- Cite off its link, 150 points in 19 pieces, 12 read: citations with an optional argument or author names (`\cite[Chapter 13]{…}`, `\citet{…}`, `\citealt{…}`), where hyperref links only the number or year.
- Math on prose, 91 points in 11 pieces, 8 read: pdf.js merged a formula and the prose before it into one text item (`… to evaluate RMSE` for `$\mbox{RMSE}_{…}$`), or the words are `\text{…}` inside a display. The click is between the piece's markers in each case.
- Number-like item, 666 points in 30 pieces, 9 read: the end of a tuple or a superscript in a formula (`$\alpha_0 = (0,0,0)$`, `$F^{(2)}(x)$`, `$^{***}p<0.001$`), not an equation number.

The pieces not read have the same text-item shape as the ones read. This check reads source, it does not look at rendered pages, and the sweep samples each text item at only three x positions.

## Layout: pages that matched

| Paper                   | `eval2.ts` (pdf.js items: x, y, width) | word boxes (`pdftotext -bbox`), my rebuilds  | round 2               |
| ----------------------- | -------------------------------------- | -------------------------------------------- | --------------------- |
| iclr-main               | 107 / 107                              | 107 / 107, largest shift 0.000 pt            | 67 / 107              |
| amortized-evidence      | 68 / 68                                | 68 / 68, 0.000                               | 67 / 68               |
| copied-perturbed        | 28 / 28                                | 28 / 28, 0.000                               | 28 / 28               |
| lind-jepa               | 18 / 18                                | 18 / 18, 0.000                               | 15 / 18               |
| dawn-thermal (held-out) | 16 / 16                                | 16 / 16, 0.000                               | 16 / 16               |
| adenkf (held-out)       | 35 / 39                                | 35 / 39, the same four pages (7, 18, 28, 30) | 0 / 39 (build failed) |
| **all six**             | **272 / 276 (98.6%)**                  | **272 / 276**                                | 193 / 276 (69.9%)     |

- The two checks now agree on every page of every paper. In round 2 the pdf.js check passed pages on which words had moved by up to 1.5 pt; with widths compared (fix 4) it rejects the four `adenkf` pages, where words moved by 0.06 to 0.84 pt.
- The caption fix does what round 2 predicted: `iclr-main` 107 of 107, `lind-jepa` 18 of 18.
- The two held-out fixtures of round 1, `real-acm` (1 page) and `real-natbib` (2 pages), also build with markers and match on every page by both checks. The eight tuning fixtures match on every page (`results3/report.md`; not re-checked by me).

## adenkf

**The marked build of `adenkf` now succeeds**: exit 0, 4 passes, 39 pages, 1,899 of 1,899 marked pieces have positions. `preambleFiles()` finds `ex_shared.tex` and `math_commands.tex`, and they are left unmarked.

This is true of `markProject()` and of the harness as it is now. It was not true of the harness when this gate started:

- My first held-out run failed exactly as in round 2 (`math_commands.tex:81: Missing \begin{document}`, every click refused). `eval.ts` `build()` marked every `.tex` file with `markSource()` and never called `markProject()` or `preambleFiles()`, so fix 3 did not run in the evaluation.
- At the same time `eval2.ts` did not start at all (`eval.ts helper boundaries changed`), because `eval.ts` had been reformatted after `results3/report.md` was written.
- Both files were changed by the conductor while I was running (02:39 GMT; the reformat had been lint preparation for the PR): `eval.ts` `build()` now skips `preambleFiles()`, and `eval2.ts` finds its helper again. All gate numbers here are from runs after that, on the files whose SHA-1 sums are stored in `results3/heldout.json` (`scriptsUnderTest`).
- My own rebuild calls `markProject()` directly and gives the same `adenkf` scores as the fixed harness. Marking every file as before still fails (marked exit 12, `adenkf-legacy` in `results3/heldout.json`).

The tuning run in `results3/` was made before that edit. I ran the repository's `eval2.ts` again as it is now, on the four tuning papers and the eight fixtures, into a scratch directory: all 12 papers have the same counts, pages matched and build results as `results3/`, every one of the 2,571 tuning clicks has the same score and the same answer, and the resolver's sentence score is the same (93 correct, 4 wrong, 1 refused of 98). The numbers of `results3/report.md` stand. (`results3/report.md` and `summary.json` were then regenerated by the conductor at 03:04 GMT, and `eval2.ts` got `results3` as its default output directory at 03:02 GMT, one line, after my runs; the stored SHA-1 of `eval2.ts` is the version before that line changed. The regenerated files also agree with my scratch run, paper for paper and click for click.)

**The four pages that do not match (7, 18, 28, 30): cause found.** It is a marker in front of `\cref`.

- The source reads `Using \cref{eq:…}`; marked, it reads `Using \pwmark{382}{s}\cref{eq:…}`. The SIAM class prints equation references as `\textup{(2.7)}`.
- `\textup` adds the italic correction of the letter before it, and it finds that letter by looking through the preceding space (`\lastskip`, LaTeX's `\sw@slant`). The marker is an invisible node between the space and `\cref`, so `\textup` sees no space and adds nothing.
- The gap in front of the reference shrinks by the italic correction of the previous letter: 0.15 pt after `g` or `y` in upright text (pages 7, 28, 30), 0.84 pt after `n` in the italic text of a proposition (page 18). After `in` in upright text nothing moves, because upright `n` has no italic correction.
- Checked twice. A four-line TeX file gives box widths of 53.442 pt plain and 53.290 pt with the marker (`Using (2.7)`), and 36.780 pt and 35.940 pt in italic (`in (3.4)`). And with the markers of the 217 `ref` pieces removed from the marked sources and nothing else changed, `adenkf` matches on **39 of 39 pages** (largest shift 0.000) and scores cite 209/226, inline math 154/207, display 73/135, 0 wrong, 0 wrong in the edge probe.

This is a **fix in `markers.ts`**, not a limit. `ref` pieces are never answered by `lookup()`, so the simplest fix is not to write markers for them. The general fix, which also covers a `\cite` whose printed form starts with `\textup`, `\textit` or `\textbf`, is in the horizontal-mode branch of `\pwmark`: when a space precedes, take it off (`\unskip`, keeping a penalty in front of it), write the position, and put the space back, as `\pw@vput` already does in vertical mode. The second form moves a start marker to the end of the previous line when the line breaks there, which would make the piece unanswerable, so it needs its own measurement. Neither was applied: this node does not change code, and the held-out papers must not be tuned on.

The cost of leaving it: 4 pages of 276 and 66 labelled clicks refused (17 cite, 32 inline math, 17 display), on any paper whose class prints references through a font command.

## Usefulness: how often a click is answered

Advisory; the ship rule is about wrong answers only.

| Kind        | all labelled clicks | on matched pages | held-out papers | all seven heights (edge probe) |
| ----------- | ------------------- | ---------------- | --------------- | ------------------------------ |
| cite        | 89.6% (LB 87.8%)    | 90.8% (LB 89.1%) | 89.9%           | 90.6%                          |
| inline math | 67.9% (LB 65.4%)    | 69.5% (LB 67.0%) | 68.0%           | 65.6%                          |
| display     | 60.3% (LB 56.3%)    | 62.0% (LB 58.0%) | 42.9%           | 39.6%                          |

Round 2 was 69.2%, 54.3% and 50.5% over all labelled clicks, and 36%, 37% and 7% on the held-out papers. No kind reaches a lower bound of 90% on correct; cite is at 87.8%. Held-out and tuning now agree for cite and inline math, which they did not in round 2.

### Why clicks were refused

| Kind        | refused | page not matched (`adenkf`) | lookup refused on a matched page |
| ----------- | ------- | --------------------------- | -------------------------------- |
| cite        | 137     | 17                          | 120                              |
| inline math | 453     | 32                          | 421                              |
| display     | 244     | 17                          | 227                              |

The 768 refusals by the lookup, classified against the marks of my rebuilds:

- **Inline math, 421.** 418: the parser made no math piece there, so there is no marker. 3: the click is outside the piece's band. By enclosing environment, all 421: 357 in `tabular` cells, 29 in an `enumerate` inside a theorem-like environment, 14 in `algorithmic`, 10 in `itemize`, 11 elsewhere. Not marking math in tables is a design choice of `markers.ts`; lifting it is a change there and needs its own layout measurement. Outside those, inline math is answered almost always.
- **Cite, 120.** 78: the citation is printed across two lines, and a piece on two lines is never answered (66 of them in `amortized-evidence`, author-year natbib). 37: no cite piece from the parser (table cells, table and algorithm captions). 4: marker on another page than the click. 1: click outside the band. Two-line citations need a region made of two line parts in `markmap.ts`; today that is a limit of the design.
- **Display, 227.** 180: the display has both markers on one baseline and the click is not in that line's band. 47: no display piece from the parser. The first group is the display problem of round 2, made larger by fix 1: a glyph further than half the font size from the marker baseline (a fraction's numerator or denominator, the limits of a sum, the rows of a matrix) no longer counts as on the display's line, so a click on it is refused, and its box also cuts the band. That is safe, and it is why display is answered at mid-height 61% of the time and elsewhere 26 to 43%. The fix is in `markers.ts` and `markmap.ts` together: record the display's real box (for example a marker above and below it) and answer inside that box. Until then it is a limit.

## Build cost

latexmk wall time in the container, one run each (tuning from `results3/papers/`, held-out from my `eval2.ts` run):

| Paper                      | plain | marked | passes plain / marked |
| -------------------------- | ----- | ------ | --------------------- |
| iclr-main (107 p.)         | 8.8 s | 9.1 s  | 3 / 3                 |
| amortized-evidence (68 p.) | 5.1 s | 6.9 s  | 3 / 4                 |
| copied-perturbed (28 p.)   | 8.5 s | 9.3 s  | 3 / 3                 |
| lind-jepa (18 p.)          | 6.6 s | 7.2 s  | 5 / 5                 |
| dawn-thermal (16 p.)       | 3.7 s | 4.9 s  | 3 / 4                 |
| adenkf (39 p.)             | 7.7 s | 7.9 s  | 4 / 4                 |

The background build costs one more full build, 5 to 9 s here, with an extra pass on 2 of 6 papers. One lookup takes 0.4 to 1.0 ms (median) and about 2 ms at the 95th percentile, on every labelled click of `iclr-main`, `adenkf` and `dawn-thermal` (`timing.ts`, measured while other jobs were running). Round 2 measured 0.2 ms and 0.8 ms: `lookup()` now builds a click region for every mark on each call. Still nothing a user would notice.

## Remaining risks and limits

1. **Coverage.** A labelled click on an editable piece does nothing 10% (cite), 32% (inline math) and 40% (display) of the time: math in tables, citations on two lines, tall displays. Safe, and the reason the feature would feel unreliable. Tell the user why a click did nothing.
2. **`\cref` with a font command** costs pages (4 of 39 in `adenkf`). Fix described above, not applied.
3. **What the labels do not cover**, unchanged from round 2: clicks on prose, headings, captions and table text (only the sweep touches them); math with large delimiters in running text and pieces broken across lines (dropped by the labeller); nested pieces. The sweep found nothing wrong there; that is not proof.
4. **The edge probe varies height only.** It keeps the x of the labelled click. A click at the left or right end of a piece is tested only by the sweep.
5. **Small corpus, correlated clicks.** Six papers, all pdfLaTeX; no XeLaTeX or LuaLaTeX paper of realistic length. Display has 276 distinct pieces. Held-out evidence is two papers, now seen twice.
6. **Two marking paths.** `eval.ts` `build()` has its own loop over files (with `preambleFiles()` since today); `markProject()` is the function a product would call. They gave the same scores on all six papers here; nothing forces them to stay the same.
7. **Not measured**: a stale map between an edit and the end of the background build; a marked build that needs more than 1 GB or 180 s; the user-visible report when a marked build fails (`MarkedBuildError` exists, nothing shows it).
8. **Nothing is wired into the product.** `markers.ts` and `markmap.ts` live in `scripts/pdf-edit/`. `apps/workers/src/compile.ts` is untouched. This research says the approach is safe to build, not that it is built.

## Pull request checklist (resolved)

The evaluator listed seven items that would block a pull request. All are resolved (this section was rewritten by the conductor after the gate; the evaluator re-checked items 3 and 4 only):

1. `parse.perf.test.ts` (`\lstinline` case) overflows the stack on a local Node 22.23.3; neither `parse.ts` nor the test is changed here, and CI on `main` passes it.
2. `vitest.config.ts` now includes `scripts/**/*.test.ts`, so `markers.test.ts` and `markmap.test.ts` run in `pnpm test` (their Docker cases still need `SANDBOX=1`).
3. The tuning run was repeated on the final `eval.ts` and `eval2.ts`: `node --experimental-strip-types scripts/pdf-edit/eval2.ts --out research/pdf-edit/results3 --check`. Same numbers, every check passes.
4. `eval2.ts` now writes to `research/pdf-edit/results3` by default.
5. `.omc/`, `.pnpm-store/`, `.orchestra/` and the build outputs (`research/pdf-edit/results*/builds/`) are ignored; `research/` is excluded from eslint and prettier, as data.
6. The six arXiv papers are committed under `research/pdf-edit/corpus2/`, all CC BY 4.0, each with a `SOURCE.md` naming the paper, its arXiv id and the licence.
7. `adenkf`, `dawn-thermal`, `real-acm` and `real-natbib` are spent as held-out papers. A further round needs new ones.

## What was run

All scripts are stored in `research/pdf-edit/results3/heldout.json` under `evaluatorScripts`. They are the round-2 evaluator scripts with these changes: the wrapper passes `--out` instead of patching the output path; `analyze.mjs` reads tuning clicks from `results3/papers`; `mybuild.ts` marks through `markProject()` (argument `LEGACY` gives the old marking); `adenkf` is the real build, no longer a diagnostic one; `noref.mjs`, `timing.ts` and `tunecmp.mjs` are new; the caption experiment and the round-1 sentence re-run are dropped. Scratch outputs are not kept in the repository.

| Step                     | Command (in `rerun.sh`)                                                                                                                                                  | Result                                                                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Held-out scoring         | `heldout-wrapper.mjs`, then `node --experimental-strip-types eval2-heldout.ts --out <dir>`                                                                               | first run: `eval2.ts` did not start, then `adenkf` marked build failed (old harness); after the harness edit: `dawn-thermal` 16/16 pages, `adenkf` 35/39, 0 wrong |
| Pooling                  | `analyze.mjs` over `results3/papers/*.json` and the held-out papers                                                                                                      | tables above; 0 wrong; 0 answers counted correct with another span                                                                                                |
| Independent rebuilds     | `mybuild.ts`, 6 papers and 2 fixtures, plain and marked                                                                                                                  | 16 of 16 builds exit 0; `adenkf` with the old marking: marked exit 12                                                                                             |
| Layout                   | `layout.mjs` (`pdftotext -bbox`), `pm.ts` (`comparePage`), `pagediff.mjs`                                                                                                | 272/276 by both; the same four pages                                                                                                                              |
| Rescoring and edge probe | `probe2.ts` with `NOSWEEP=1`, `edgesum.mjs`, `envs.mjs`                                                                                                                  | label scores equal `eval2.ts` on all six papers; 0 wrong in 22,918 edge points                                                                                    |
| `\cref` cause            | a four-line TeX file in the container; `noref.mjs`, then `layout.mjs` and `probe2.ts`                                                                                    | widths differ by the italic correction; 39/39 pages without `ref` markers                                                                                         |
| Sweep                    | `probe2.ts` without `NOSWEEP` (`SWEEP=1`, slow)                                                                                                                          | 1,996,543 points, 623,820 answered; 1,090 flagged in 88 pieces, 57 pieces read, none wrong                                                                        |
| Tuning re-run            | the repository's `eval2.ts --out <scratch>` as is, then `tunecmp.mjs` against `results3/`                                                                                | 12 of 12 papers identical; all 2,571 tuning clicks have the same score and answer                                                                                 |
| Lookup time              | `timing.ts` on three papers                                                                                                                                              | median 0.4 to 1.0 ms, 95th percentile about 2 ms                                                                                                                  |
| Tests                    | `vitest run` (whole repo); `vitest run --config vitest.scripts.config.mjs`; `SANDBOX=1 vitest run` on the resolver tests; `eslint .`; `tsc --noEmit`; `prettier --check` | 1 failed of 1,125 (not from this branch); 46 pass, 6 skipped; 28 pass; exit 0; exit 0; clean outside `.omc/`                                                      |

Checks that failed or were left open: the first two held-out runs (kept above and in `results3/heldout.json` under `diagnostics`); `parse.perf.test.ts`; the sweep flags are checked by reading the source of every flagged piece group, not by looking at rendered pages; the label audit of round 2 was not repeated (labels unchanged); `eval2.ts`, `markmap.ts`, `markers.ts` and `resolve.ts` were not changed by this node.

Rerun everything (from the repo root; needs Docker with the `paperweave-tex` image and `pdftotext`; about 7 minutes, `SWEEP=1` adds about half an hour; rewrites `research/pdf-edit/results3/heldout.json`; without `SWEEP=1` the rewritten file says the sweep was not run, and it never contains the record of the first, failed runs). Run once in a fresh directory by me: exit 0, the same numbers.

```
D=$(mktemp -d) && node -e 'const fs=require("fs"),j=JSON.parse(fs.readFileSync("research/pdf-edit/results3/heldout.json","utf8"));for(const[k,v]of Object.entries(j.evaluatorScripts))fs.writeFileSync(process.argv[1]+"/"+k,v)' "$D" && sh "$D/rerun.sh" "$D"
```
