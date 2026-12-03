# Edit in the PDF, spike 2: gate result

Question: can in-PDF editing of `\cite`, inline math and display math ship on a marker map from a second, background, marked build, used only on pages whose text layout matches the plain PDF within 0.05 pt? Follow-up to `docs/pdf-edit-spike.md`.

Stop rule (safety): ship a kind only with 0 wrong in at least 381 clicks of that kind, pooled over tuning and held-out papers (Wilson 95% upper bound on wrong below 1%). Usefulness is reported separately and is advisory.

## Decision

| Kind         | n    | correct     | wrong | refused | Wilson 95% LB, correct | Wilson 95% UB, wrong | Stop rule on the labelled clicks | Evaluator's edge probe (wrong / points) | Decision                               |
| ------------ | ---- | ----------- | ----- | ------- | ---------------------- | -------------------- | -------------------------------- | --------------------------------------- | -------------------------------------- |
| cite         | 1315 | 910 (69.2%) | 0     | 405     | 66.7%                  | 0.29%                | pass                             | 2 / 8,582                               | ship only after fix 1 below            |
| inline math  | 1411 | 766 (54.3%) | 0     | 645     | 51.7%                  | 0.27%                | pass                             | 17 / 9,163                              | do not ship as built; ship after fix 1 |
| display math | 614  | 310 (50.5%) | 0     | 304     | 46.5%                  | 0.62%                | pass                             | 0 / 3,997                               | passes; ship with the same lookup fix  |

Pooled = 4 tuning papers + 2 held-out papers, 3,340 clicks on the three kinds plus 234 clicks that should be refused (all 234 refused).

**Recommendation: go for `\cite`, inline math and display math, on one condition: fix the lookup's line check (fix 1) and re-run the gate and the edge probe with 0 wrong. Do not ship the lookup as it is.** Shipped as built, it returns a different formula for some clicks on the lower edge of a subscript (examples below). The labelled clicks could not show this: every one of them sits at mid-height of a glyph.

Two more fixes decide how much of a paper is editable, not whether it is safe: caption markers next to white space (fix 2: 43 of the 44 unmatched tuning pages) and marking files that are `\input` in the preamble (fix 3: the marked build of one of the two held-out papers fails, so that paper gets no editing at all).

Would it feel reliable to a user today? No. Never wrong on a normal click, but a labelled click on an editable piece is answered only 69% (cite), 54% (inline math) and 50% (display) of the time, and on the held-out papers 36%, 37% and 7%. No kind reaches the usefulness floor (Wilson lower bound on correct at least 90%). With fixes 2 and 3 applied by hand, cite reaches 90% and stays there on the held-out papers; inline math and display stay near 66–68% for reasons listed under "Why clicks were refused".

## What was measured

- Corpus (`research/pdf-edit/corpus2.json`): six arXiv papers, CC BY 4.0, 16 to 107 pages, 10 to 71 user macros, 9 to 110 floats. Tuning: `iclr-main` (1 column, 107 pages), `amortized-evidence` (1 column, 68), `copied-perturbed` (2 columns, acmart, 28), `lind-jepa` (2 columns, 18). Held-out: `dawn-thermal` (2 columns, 16), `adenkf` (1 column, SIAM class, 39). All pdfLaTeX.
- Labels (`research/pdf-edit/labels2/`): 3,574 clicks made without the marker code: cites from hyperref link rectangles and the `.aux`, math from SyncTeX math records. Each has the exact source span expected, or "should be refused" (equation, section, figure, theorem, page and bibliography numbers).
- Scoring: `scripts/pdf-edit/eval2.ts`. Build plain and marked; compare every page; on a matching page answer the click with `lookup()` from `scripts/pdf-edit/markmap.ts`; a click is correct only if file, kind, start and end are identical. A click on a page that did not match, or in a paper whose marked build failed, is refused and still counts in n.
- Held-out papers were scored with the same file, changed in memory only in: output directory, paper selection, label path, the sealed-paper guard (wrapper in `results2/heldout.json`, key `evaluatorScripts`).

## Held-out results

`research/pdf-edit/results2/heldout.json`.

| Paper        | Kind          | n   | correct     | wrong | refused | LB correct | UB wrong |
| ------------ | ------------- | --- | ----------- | ----- | ------- | ---------- | -------- |
| dawn-thermal | cite          | 130 | 128 (98.5%) | 0     | 2       | 94.6%      | 2.87%    |
| dawn-thermal | inline math   | 208 | 154 (74.0%) | 0     | 54      | 67.7%      | 1.81%    |
| dawn-thermal | display       | 26  | 11 (42.3%)  | 0     | 15      | 25.5%      | 12.87%   |
| dawn-thermal | should refuse | 36  | 36          | 0     | –       | 90.4%      | 9.64%    |
| adenkf       | cite          | 226 | 0           | 0     | 226     | 0%         | 1.67%    |
| adenkf       | inline math   | 207 | 0           | 0     | 207     | 0%         | 1.82%    |
| adenkf       | display       | 135 | 0           | 0     | 135     | 0%         | 2.77%    |
| adenkf       | should refuse | 35  | 35          | 0     | –       | 90.1%      | 9.89%    |
| **held-out** | cite          | 356 | 128 (36.0%) | 0     | 228     | 31.1%      | 1.07%    |
| **held-out** | inline math   | 415 | 154 (37.1%) | 0     | 261     | 32.6%      | 0.92%    |
| **held-out** | display       | 161 | 11 (6.8%)   | 0     | 150     | 3.9%       | 2.33%    |

`dawn-thermal`: both builds succeed, 16 of 16 pages match.

`adenkf`: **the marked build fails** (latexmk exit 12 after one pass). `markers.ts` marks every `.tex` file, and `math_commands.tex` is `\input` before `\begin{document}`. Line 65, `\def\1{\bm{1}}`, becomes `\def\pwmark{1905}{s}\1{\bm{1}}\pwmark{1905}{e}`: "Missing \begin{document}", and `\pwmark` itself is redefined. Markers are only kept out of the preamble of the root file. The failure is safe (no page is compared, every click is refused, nothing is wrong) and it switches the feature off for the whole paper. A macro file loaded from the preamble is the normal layout of ICLR, NeurIPS and SIAM templates.

Diagnostic, not a gate number: rebuilt with `math_commands.tex` and `ex_shared.tex` left unmarked, the marked build exits 0, 36 of 39 pages match, and the same labels score cite 203/226 (89.8%), inline math 134/207 (64.7%), display 78/135 (57.8%), should-refuse 35/35, 0 wrong.

## Pooled numbers, and three ways to count n

The rule counts every click, including clicks the lookup never saw. Counted more strictly:

| Kind        | All clicks: n, wrong, UB | Clicks where the lookup ran (page matched): n, wrong, UB | Clicks answered: n, wrong, UB | Distinct pieces (answered correctly) |
| ----------- | ------------------------ | -------------------------------------------------------- | ----------------------------- | ------------------------------------ |
| cite        | 1315, 0, 0.29%           | 1006, 0, 0.38%                                           | 910, 0, 0.42%                 | 490 (334)                            |
| inline math | 1411, 0, 0.27%           | 1122, 0, 0.34%                                           | 766, 0, 0.50%                 | 720 (375)                            |
| display     | 614, 0, 0.62%            | 449, 0, 0.85%                                            | 310, 0, 1.22%                 | 276 (178)                            |

- Cite and inline math pass on every count.
- Display passes as the rule is written and where the lookup ran. Counting answers only, 310 is below 381 and the bound is 1.22%. Its held-out evidence where the lookup ran is 26 clicks on 11 displays of one paper.
- Tuning alone (from `results2/report.md`, reproduced on my rebuilds): cite 782/959, inline math 612/996, display 299/453, 0 wrong.
- Clicks are not independent: up to 3 per piece, 6 papers. The intervals are optimistic.

## Why clicks were refused

| Kind        | refused | marked build failed (adenkf) | page not matched | lookup refused on a matched page |
| ----------- | ------- | ---------------------------- | ---------------- | -------------------------------- |
| cite        | 405     | 226                          | 83               | 96                               |
| inline math | 645     | 207                          | 82               | 356                              |
| display     | 304     | 135                          | 30               | 139                              |

The lookup's own reason is "not inside a marked piece on one line" for all 591. Looked up against the marks of my rebuilds:

- **Inline math, 356.** In every case the parser made no math piece there, so there is no marker. 316 are in `tabular` cells (not marked by design), 29 in an `enumerate` inside a theorem-like environment, 9 in `algorithmic`, 2 in a figure. Outside tables, inline math on matched pages is 766 of 806 correct (95.0%, Wilson lower bound 93.3%).
- **Cite, 96.** 71: the citation is printed across two lines, and a piece on two lines is never answered (66 in `amortized-evidence`, author-year natbib). 22: the parser made no cite piece there, so no marker (mostly `tabular` cells and table captions). 2: markers on another page. 1: click outside the marker pair.
- **Display, 139.** 122: the display has both markers on one baseline and the click is outside that line's band: only a strip about one text line high is clickable. 17: the parser made no display piece there. By shape of the source (a rough text match, matched pages): multi-row displays (`aligned`, `cases`, matrices, `align`) 22 of 93 answered; one row with fractions, sums or large delimiters 220 of 284; one plain row 68 of 72.

Correct on matched pages only: cite 910/1006 (90.5%, lower bound 88.5%), inline math 766/1122 (68.3%, 65.5%), display 310/449 (69.0%, 64.6%). The task's other reading, correct among clicks that were answered, is 100% for all three (no wrong answer).

## Label audit

I looked at all 140 crops in `research/pdf-edit/labels2/audit/` (40 per kind and 20 refusals, drawn at random by the labeller's `audit.mjs`, seed 12345), as contact sheets of four. For each: is the click on the printed piece, and is the source span under it that piece.

| Kind               | crops | wrong labels | Wilson 95% UB |
| ------------------ | ----- | ------------ | ------------- |
| cite               | 40    | 0            | 8.8%          |
| inline math        | 40    | 0            | 8.8%          |
| display            | 40    | 0            | 8.8%          |
| the three together | 120   | 0            | 3.1%          |
| should refuse      | 20    | 1            | 23.6%         |

The wrong one is `refused-09.png` (`iclr-main.json`, point 776, page 100): labelled "equation number (2)", but the click is on the superscript of `F^{(2)}(x)` inside a display. The right answer there is the display.

Effect on the conclusions: none on the three kinds. That click is on an unmatched page, was refused, and counts as a correct refusal; it makes the refusal row 233 of 233 real cases instead of 234. A wrong label can hide a wrong answer only if the label and the lookup err the same way, and they share no code or data path (hyperref and SyncTeX against marker positions). A wrong label would show up as a mismatch, and there are 0 mismatches in 1,986 answered clicks. What the crops cannot show: for numeric citations the crop does not prove that `[41]` is the labelled key; that rests on the labeller's `\bibcite` check. Repeated clicks on the same citation in the crops were consistent with each other.

## Could 0 wrong be an artefact?

**Scoring: no.** A click is correct only on an identical span and kind. No answer was counted correct with a different span (checked: 0). Unmatched pages and the failed build add refusals, not wrong answers; the table above removes them.

**Click placement: yes, in part.** In all six label files the click is at mid-height of the glyph under it or lower: per paper the median is 0.25 to 0.30 of the font size above the baseline, and no click is higher than 0.30 or lower than 0.15 below it. A user does not click there every time.

Edge probe (mine; truth is still the labelled piece): every labelled click on a matched page was repeated at seven heights of the glyph cell under it, from 0.24 of the font size below the baseline to 0.84 above. That cell is the box `lookup()` itself uses to decide which glyph is under the click.

| Kind        | points | same piece | refused | wrong | Wilson 95% UB, wrong |
| ----------- | ------ | ---------- | ------- | ----- | -------------------- |
| cite        | 8,582  | 7,750      | 830     | 2     | 0.08%                |
| inline math | 9,163  | 5,997      | 3,149   | 17    | 0.30%                |
| display     | 3,997  | 2,827      | 1,170   | 0     | 0.10%                |

All 19 wrong answers are another formula on the adjacent line. By height: 10 at −0.24, 3 at −0.12, 0 at 0, 0.2 and 0.45 (0 of 3,927 for inline math, 0 of 3,678 for cite), 1 at 0.7, 5 at 0.84. They occur in five of the six papers, including both held-out ones. Rendered and checked by eye:

- `copied-perturbed` page 16: a click on the lower edge of the subscript 2 in `$\log_2 \varepsilon$` returns `$z = \log_2 Q_c(x_c^\star)$` from the next line.
- `iclr-main` page 32: a click on the lower part of the subscript S in `D_S^{-1}` returns the formula below it.
- `lind-jepa` page 2: the lower edge of the t in `$\bm o_t$` returns `$\mathcal{H}_t = \dots$`.
- `iclr-main` page 34: the lower and upper edge of a citation number return formulas on the lines below and above.

Cause: a one-line piece is clickable from 0.3 of the line's font size below its baseline to 0.9 above, 1.2 in all, and lines are set 1.1 to 1.2 apart, so the bands of neighbouring lines overlap. `lookup()` finds the glyph under the click but never checks that this glyph is on the piece's line. Subscripts of the line above hang into the band of the line below.

The same holds for prose, which has no labels at all. A sweep over every text glyph on matched pages (three x positions, seven heights; 1,557,247 points) found 2,642 (0.17%; `iclr-main`, set 10 on 11, 0.43%) where an inline-math or cite piece was returned although the glyph's baseline is 9 pt or more from the piece's line. This count is a heuristic, not hand-checked truth: most are in the white strip between two lines, where either line is a defensible answer, and a few may be legitimate tall parts of a formula. The 19 above are checked.

Reading against the rule: 17 wrong in 9,163 is still under 1% (bound 0.30%), but it is not 0, and the rule asks for 0. In at least two of them (the first two examples) the click is on the ink of the subscript. That is why inline math is "not as built". The `adenkf` points come from the diagnostic build, since its real marked build failed.

**Other blind spots shared by the labels and the lookup.**

- No click on plain prose, headings, captions, table text or footnotes. Only 234 generated numbers stand in for "should refuse"; 186 of them were on matched pages, and all 186 were refused because they are outside every marker pair.
- The generated-number guard (`generatedNumber()`) fired on none of the should-refuse clicks. Its pattern does not match numbers such as `(S13)`, `(D.15)`, `(N.2)` or `(*)`, all present in this corpus. They were refused only because the end marker sits before the tag. On my caption-patched rebuild it fired once, on a legitimate inline `$(2)$` (a refusal, not an error).
- The labeller dropped what it could not label with certainty: math and cites broken across lines (84 math pieces), 1,631 math spans on lines with `\big`, `\bm` and similar, cites produced by macros, `$$…$$`. Inline math in running text with large delimiters is under-represented; the wrong rate there is not measured. The lookup refuses pieces on two lines by construction.
- Nested pieces (math inside `\text{}` in a display, math in a `\cite` option) are not labelled.

## Layout: share of pages that matched

By `eval2.ts` (pdf.js text items, x and y of each item within 0.05 pt):

| Paper                   | pages matched         | largest shift on an unmatched page |
| ----------------------- | --------------------- | ---------------------------------- |
| iclr-main               | 67 / 107              | 352.9 pt                           |
| amortized-evidence      | 67 / 68               | 4.7 pt                             |
| copied-perturbed        | 28 / 28               | –                                  |
| lind-jepa               | 15 / 18               | 160.6 pt                           |
| dawn-thermal (held-out) | 16 / 16               | –                                  |
| adenkf (held-out)       | 0 / 39                | marked build failed                |
| **tuning**              | **177 / 221 (80.1%)** |                                    |
| **all six**             | **193 / 276 (69.9%)** |                                    |

The eight spike-1 fixtures all match on every page (`results2/layout-fixtures.json`, not re-checked by me).

**Independent check.** I rebuilt all six papers, plain and marked, with `docker run --rm --network none … latexmk -synctex=1` as `compile.ts` `sandbox()` does, and compared word boxes from `pdftotext -bbox` (left, top and right edge of every word, 0.05 pt) instead of pdf.js items.

| Paper                     | pdf.js items | word boxes                   |
| ------------------------- | ------------ | ---------------------------- |
| iclr-main                 | 67 / 107     | 67 / 107, the same 40 pages  |
| amortized-evidence        | 67 / 68      | 67 / 68                      |
| copied-perturbed          | 28 / 28      | 28 / 28, largest shift 0.000 |
| lind-jepa                 | 15 / 18      | 14 / 18                      |
| dawn-thermal              | 16 / 16      | 16 / 16, largest shift 0.000 |
| adenkf (diagnostic build) | 36 / 39      | 34 / 39                      |

The claim holds where it says "match": on the two papers with no caption trouble not one word moves. But **the pdf.js check has a hole**: it compares the origin of each text item, and an item can be a whole line. `lind-jepa` page 16 passes it although seven words of a caption line moved, by up to 1.47 pt; `adenkf` pages 7 and 30 pass with words 0.15 pt off. On such a page the map is used although the 0.05 pt condition is false. No wrong answer was seen there, but the guarantee the design rests on is not enforced. Compare item widths as well, or word boxes.

**Cause of the mismatches in `iclr-main` and `lind-jepa`: the caption marker.** First diverging item on `iclr-main` page 48: the word after `Table S6:`; the gap after the colon is 5.14 pt in the plain PDF and 7.60 pt in the marked one, and the rest of the line is squeezed. Source:

```
\caption{\pwmark{1732}{s}
\textbf{Pretrained representation leakage audit …
\pwmark{1732}{e}}
```

The caption argument starts with a line break. Without the marker, the caption code skips that space; with the marker in front of it, the line break becomes a real space. The first caption line is respaced by up to about 2.4 pt, and where that changes a line break (page 54: `con-tinuous` no longer hyphenated) the caption changes height and everything below moves, up to a float going elsewhere (352.9 pt). The space before the end marker does the same at the end, and shifts a centred one-line caption (page 95, 1.1 pt). `iclr-main` writes 65 of its 110 captions this way, `lind-jepa` 5.

Verified by experiment: with the marked sources patched so that a caption's start marker comes after that white space and its end marker before it, and nothing else changed, **`iclr-main` matches on 107 of 107 pages and `lind-jepa` on 18 of 18**, by word boxes with largest shift 0.000. The labels then score: `iclr-main` cite 349/356, inline math 236/264, display 65/144; `lind-jepa` 116/121, 138/300, 24/41; 0 wrong.

Other causes, smaller and not fixed by that patch:

- `amortized-evidence` page 33: a line that begins with `\citet[…]{…}` directly after `\]` starts 4.66 pt further right (one extra space at the line start). One page.
- `adenkf` (diagnostic build) pages 7, 28, 30: text after a `\cref` moves by 0.06 to 0.15 pt; page 18: one display moves by 0.84 pt. Cause not established.

With all three workarounds applied by hand (diagnostic, not a gate number), the six papers score cite 1187/1315 (90.3%, lower bound 88.5%), inline math 957/1411 (67.8%), display 405/614 (66.0%), 0 wrong on the labelled clicks.

## Build cost

latexmk wall time in the container, one cold run each (tuning from `results2/papers/`, held-out from `results2/heldout.json`):

| Paper                      | plain | marked                                                         | passes plain / marked |
| -------------------------- | ----- | -------------------------------------------------------------- | --------------------- |
| iclr-main (107 p.)         | 6.4 s | 6.6 s (+3%)                                                    | 3 / 3                 |
| amortized-evidence (68 p.) | 3.9 s | 5.3 s (+37%)                                                   | 3 / 4                 |
| copied-perturbed (28 p.)   | 6.9 s | 7.0 s (+1%)                                                    | 3 / 3                 |
| lind-jepa (18 p.)          | 5.3 s | 5.5 s (+4%)                                                    | 5 / 5                 |
| dawn-thermal (16 p.)       | 3.6 s | 4.8 s (+33%)                                                   | 3 / 4                 |
| adenkf (39 p.)             | 7.6 s | failed after 1 pass (7.8 s, 4 passes, in the diagnostic build) | 4 / –                 |

So the background build costs one more full build, 5 to 8 s on these papers, with an extra pass on 2 of the 5 that built. After it: pdf.js text extraction 0.1 to 0.7 s per PDF, page comparison 6 ms for 107 pages, reading the marks 6 ms, one lookup 0.2 ms median and 0.8 ms at the 95th percentile. Edit affordances appear about one build time after the preview; clicks are not a cost.

## Sentence fix and jump-to-source

Spike-1 hand labels (10 papers, 326 clicks, same-piece score), re-run with the current `resolve.ts` through `eval.ts` in a scratch directory:

|                                                | before (spike 1)                        | after                           |
| ---------------------------------------------- | --------------------------------------- | ------------------------------- |
| all kinds, wrong                               | 15 / 326 (4.6%, 2.8–7.5%)               | 8 / 326 (2.5%, 1.3–4.8%)        |
| sentence                                       | 111 correct, 13 wrong, 8 refused of 132 | 118 correct, 6 wrong, 8 refused |
| sentence, tuning papers                        | 11 wrong of 98                          | 4 wrong of 98                   |
| sentence, held-out (`real-acm`, `real-natbib`) | 2 wrong of 34                           | 2 wrong of 34                   |

All 7 merged-sentence answers (failure class 1) are gone and nothing else changed: no kind lost a correct answer, refusals are the same 44. `resolve.sandbox.test.ts`, which failed in spike 1 on three merged sentences, passes (26 of 26 tests with `resolve.test.ts`). The 8 wrong answers left are spike 1's classes 2 and 3: four `\foreignlanguage` clicks, two footnotes returned with their host sentence, one wrong formula (`\DeclareMathOperator`), one `\ref` returned as its sentence. For jump-to-source the selection is now the right sentence in 118 of 124 answered sentence clicks (was 111 of 124). The resolver is still not an edit target: 2.5% wrong, interval above 1%.

## Remaining risks

1. **Wrong answers at glyph edges** (above). Fix 1. Until then inline math and cite are not "never wrong".
2. **The marked build can fail** where the plain one succeeds: 1 of 6 papers, 1 of 2 held-out. Fail-closed, but the feature is silently off. Fix 3: do not mark files read before `\begin{document}`; and report a failed marked build instead of showing nothing.
3. **Caption markers** move text in any paper that breaks the line after `\caption{`. Fix 2. Until then long papers lose a third of their pages (40 of 107).
4. **The page-match check passes pages that moved** by up to 1.5 pt. Compare widths or word boxes.
5. **Coverage.** No math in tables, no citation printed across two lines (most author-year citations with several keys), and only one text line's height of most multi-row displays. These are refusals, so they are safe, and they are the reason a user would call the feature unreliable.
6. **What the labels do not cover**: prose clicks, edge clicks, math with large delimiters, nested pieces, numbers like `(S13)`. The sweep suggests the only wrong answers among them are the line-overlap ones; that is not proven.
7. **Small corpus, correlated clicks.** Six papers; where the lookup ran, held-out evidence is one paper. All pdfLaTeX; no XeLaTeX or LuaLaTeX paper of realistic length. Display has 276 distinct pieces, fewer than 381.
8. **Not measured**: a stale map between an edit and the end of the background build; papers that need more than 1 GB or 180 s.

## Recommendation

**Go, conditionally, for all three kinds.** The marker map answered 1,986 labelled clicks on six realistic papers without one wrong span, held-out included, and refused all 234 generated numbers. The one class of wrong answer found has a single, local cause.

Before shipping, in this order:

1. **Lookup line check (safety, required).** Answer only when the glyph under the click is on the piece's own line: for a one-line piece, its baseline within the line; or make the band no taller than the line spacing. Then re-run `eval2.ts` on all six papers and the edge probe: 0 wrong in both, for each kind. If inline math or cite still shows a wrong answer, drop that kind.
2. **Caption markers.** Put the start marker after, and the end marker before, white space at the ends of the `\caption` argument. Expect `iclr-main` 107/107 and `lind-jepa` 18/18.
3. **Preamble files.** Do not mark a file that is read before `\begin{document}`. Expect `adenkf` to build.
4. **Page match.** Compare item widths or word boxes, so a page that moved is never used.

If fix 1 is not done, the answer is stop for inline math and cite; display alone is not worth a second build.

After that, what would make it feel reliable, by size of effect: the display box (use the display's real extent, not one line: 122 of 139 display refusals), citations on two lines (71 of 96 cite refusals), math in tables (316 of 356 inline-math refusals). Until those are done, tell the user why a click did nothing, or the feature will read as broken about a third of the time.

## What was run

All scripts are stored in `research/pdf-edit/results2/heldout.json` under `evaluatorScripts`; scratch outputs are not kept in the repo.

| Step                     | Command (in `rerun.sh`)                                                                                                              | Result                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Held-out scoring         | `heldout-wrapper.mjs`, then `node --experimental-strip-types eval2-heldout.ts`                                                       | `dawn-thermal` 16/16 pages, `adenkf` marked build failed; 0 wrong; numbers above               |
| Pooling                  | `analyze.mjs` over `results2/papers/*.json` and the held-out papers                                                                  | pooled table; refusal split                                                                    |
| Independent rebuilds     | `mybuild.ts` (6 papers, plain and marked; `adenkf` again with two files unmarked)                                                    | 13 of 14 builds exit 0; `adenkf` marked exit 12                                                |
| Layout                   | `layout.mjs` (`pdftotext -bbox`), `pm.ts` (pdf.js), `pagediff.mjs`                                                                   | page tables; first diverging words                                                             |
| Caption experiment       | `capfix.mjs` on `iclr-main`, `lind-jepa`, `adenkf`                                                                                   | 107/107, 18/18, 35/39 pages by word boxes                                                      |
| Rescoring and edge probe | `probe2.ts` with `NOSWEEP=1`, `edgesum.mjs`, `envs.mjs`                                                                              | label scores on my rebuilds equal `eval2.ts` for all five papers that built; 19 wrong at edges |
| Sweep                    | `probe2.ts` without `NOSWEEP` (slow, `SWEEP=1`)                                                                                      | 2,642 of 1,557,247                                                                             |
| Sentence fix             | `eval.ts --papers …` in a scratch working directory, `spike1sum.mjs`; `SANDBOX=1 vitest run resolve.sandbox.test.ts resolve.test.ts` | 15 → 8 wrong; 26 tests pass                                                                    |
| Label audit              | `sheets.mjs`, then looking at 35 sheets                                                                                              | 0/120 and 1/20                                                                                 |

Checks that failed or were left open: the marked build of `adenkf` (kept as a result); the cause of the 0.06–0.84 pt shifts on five `adenkf` pages (not found); the sweep count is not hand-checked; `eval2.ts`, `markmap.ts`, `markers.ts` and `resolve.ts` were not changed, so every defect listed is still there.

Rerun everything (from the repo root; needs Docker and the `paperweave-tex` image; about 6 minutes without the sweep; rewrites `results2/heldout.json`):

```
D=$(mktemp -d) && node -e 'const fs=require("fs"),j=JSON.parse(fs.readFileSync("research/pdf-edit/results2/heldout.json","utf8"));for(const[k,v]of Object.entries(j.evaluatorScripts))fs.writeFileSync(process.argv[1]+"/"+k,v)' "$D" && sh "$D/rerun.sh" "$D"
```
