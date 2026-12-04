# Pages fidelity

<!-- Written by tests/e2e/pages-fidelity.spec.ts (scripts/pages/fidelity.ts). Do not edit by hand. -->

Measured 2026-12-04. What the page Pages draws, against the PDF the build made of the same text,
per fixture and per line-breaking policy (`tex`: total fit with hyphenation; `first-fit`: as a
browser breaks), before the build's line map is applied ("live": the page as its own breaker set
it, as it is while typing) and after ("settled": blocks the build saw unchanged pinned to TeX's
lines). DESIGN 5 budgets: paragraphs whose live lines equal TeX's ≥ 85% without `microtype`;
100% of pinned pages within 0.5 pt of the PDF at every line; page count right before the build
right for ≥ 90% of edits in a replayed session.

How it is counted: only blocks the line map proves (`exact`) are measured, since only their line
ends are known. A PDF line is _equal_ when the page draws a line with the same characters and
breaks before and after it where the PDF does (aligned character by character; up to three
differing characters, such as a citation drawn as its key, are aligned around, more counts as
not equal). _On page_: the line is drawn on the sheet the PDF has it on. _dy_: baseline error
of equal lines of pinned blocks. A _pinned page_ is a PDF page whose proven lines are all drawn
by pinned blocks; it is _within 0.5 pt_ when every one is equal, on its page, and its baseline
and left edge are each within 0.5 pt. _Pinned blocks wrapped_: pinned on TeX's line ends, yet
drawn on more rows than TeX made lines (a line drawn wider than the column wraps). _Lines
showing LaTeX_: drawn lines with a backslash, where the page shows a command's source (a
citation, a reference, a macro) that the PDF prints as its result.

## Lines and pages

| Fixture                  | Policy    | Phase   | Exact blocks (of map) | Pinned | Paragraphs equal | Lines equal   | Lines on their page | Sheets / PDF pages | dy median / max (pt) | dx max (pt) | Pinned pages within 0.5 pt | Pinned blocks wrapped | Lines showing LaTeX |
| ------------------------ | --------- | ------- | --------------------- | ------ | ---------------- | ------------- | ------------------- | ------------------ | -------------------- | ----------- | -------------------------- | --------------------- | ------------------- |
| article-basic            | tex       | live    | 11 of 11 (found 11)   | 0      | 55% (6/11)       | 44% (8/18)    | 72% (13/18)         | 3 / 2              | – / –                | –           | none pinned                | 0                     | 7                   |
| article-basic            | tex       | settled | 11 of 11 (found 11)   | 11     | 73% (8/11)       | 72% (13/18)   | 72% (13/18)         | 2 / 2              | 146.72 / 186.78      | 27.28       | 0% (0/2)                   | 3                     | 6                   |
| article-basic            | first-fit | live    | 11 of 11 (found 11)   | 0      | 55% (6/11)       | 44% (8/18)    | 72% (13/18)         | 3 / 2              | – / –                | –           | none pinned                | 0                     | 6                   |
| article-basic            | first-fit | settled | 11 of 11 (found 11)   | 11     | 73% (8/11)       | 72% (13/18)   | 72% (13/18)         | 2 / 2              | 146.72 / 186.78      | 27.28       | 0% (0/2)                   | 3                     | 6                   |
| article-long (generated) | tex       | live    | 35 of 36 (found 35)   | 0      | 51% (18/35)      | 77% (291/378) | 89% (338/378)       | 11 / 11            | – / –                | –           | none pinned                | 0                     | 0                   |
| article-long (generated) | tex       | settled | 35 of 36 (found 35)   | 35     | 80% (28/35)      | 98% (371/378) | 90% (342/378)       | 11 / 11            | 55.35 / 82.47        | 3.75        | 0% (0/11)                  | 7                     | 0                   |
| article-long (generated) | first-fit | live    | 35 of 36 (found 35)   | 0      | 0% (0/35)        | 3% (11/378)   | 63% (239/378)       | 11 / 11            | – / –                | –           | none pinned                | 0                     | 0                   |
| article-long (generated) | first-fit | settled | 35 of 36 (found 35)   | 35     | 80% (28/35)      | 98% (371/378) | 90% (342/378)       | 11 / 11            | 55.35 / 82.47        | 3.75        | 0% (0/11)                  | 7                     | 0                   |
| real-tikz                | tex       | live    | 4 of 4 (found 4)      | 0      | 0% (0/4)         | 0% (0/6)      | 100% (6/6)          | 2 / 2              | – / –                | –           | none pinned                | 0                     | 5                   |
| real-tikz                | tex       | settled | 4 of 4 (found 4)      | 4      | 25% (1/4)        | 33% (2/6)     | 100% (6/6)          | 2 / 2              | 200.68 / 201.05      | 0.00        | 0% (0/2)                   | 2                     | 5                   |
| real-tikz                | first-fit | live    | 4 of 4 (found 4)      | 0      | 0% (0/4)         | 0% (0/6)      | 100% (6/6)          | 2 / 2              | – / –                | –           | none pinned                | 0                     | 5                   |
| real-tikz                | first-fit | settled | 4 of 4 (found 4)      | 4      | 25% (1/4)        | 33% (2/6)     | 100% (6/6)          | 2 / 2              | 200.68 / 201.05      | 0.00        | 0% (0/2)                   | 2                     | 5                   |

### Pinned pages, settled

| Fixture                  | Policy    | Page | Every line equal and on its page | Worst error (pt) |
| ------------------------ | --------- | ---- | -------------------------------- | ---------------- |
| article-basic            | tex       | 1    | no                               | 163.96           |
| article-basic            | tex       | 2    | yes                              | 186.78           |
| article-basic            | first-fit | 1    | no                               | 163.96           |
| article-basic            | first-fit | 2    | yes                              | 186.78           |
| article-long (generated) | tex       | 1    | no                               | 48.45            |
| article-long (generated) | tex       | 2    | no                               | 68.92            |
| article-long (generated) | tex       | 3    | no                               | 68.86            |
| article-long (generated) | tex       | 4    | no                               | 55.38            |
| article-long (generated) | tex       | 5    | no                               | 41.75            |
| article-long (generated) | tex       | 6    | no                               | 48.45            |
| article-long (generated) | tex       | 7    | no                               | 55.38            |
| article-long (generated) | tex       | 8    | no                               | 69.84            |
| article-long (generated) | tex       | 9    | no                               | 81.75            |
| article-long (generated) | tex       | 10   | no                               | 82.47            |
| article-long (generated) | tex       | 11   | yes                              | 62.16            |
| article-long (generated) | first-fit | 1    | no                               | 48.45            |
| article-long (generated) | first-fit | 2    | no                               | 68.92            |
| article-long (generated) | first-fit | 3    | no                               | 68.86            |
| article-long (generated) | first-fit | 4    | no                               | 55.38            |
| article-long (generated) | first-fit | 5    | no                               | 41.75            |
| article-long (generated) | first-fit | 6    | no                               | 48.45            |
| article-long (generated) | first-fit | 7    | no                               | 55.38            |
| article-long (generated) | first-fit | 8    | no                               | 69.84            |
| article-long (generated) | first-fit | 9    | no                               | 81.75            |
| article-long (generated) | first-fit | 10   | no                               | 82.47            |
| article-long (generated) | first-fit | 11   | yes                              | 62.16            |
| real-tikz                | tex       | 1    | no                               | 201.05           |
| real-tikz                | tex       | 2    | no                               | –                |
| real-tikz                | first-fit | 1    | no                               | 201.05           |
| real-tikz                | first-fit | 2    | no                               | –                |

## Fonts the page was drawn in

| Fixture                  | A paragraph                                                      | Its emphasis          |
| ------------------------ | ---------------------------------------------------------------- | --------------------- |
| article-basic            | LMRoman10-Italic (1), LMRoman10-Regular (125)                    | LMRoman10-Italic (28) |
| article-long (generated) | LMRoman10-Regular (832)                                          | LMRoman10-Italic (16) |
| real-tikz                | AtkinsonHyperlegibleMono-ExtraLight (14), LMRoman10-Regular (95) | –                     |

## Page count right before the build (replayed session)

| Fixture                  | Policy    | Edits with the page count right | Each edit: sheets / PDF pages                                                                                                                                                          |
| ------------------------ | --------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| article-long (generated) | tex       | 63% (5/8)                       | +12 words: 11/11; +40 words: 11/11; new paragraph, 80 words: 11/11; −150 characters: 11/11; +25 words: 11/11; new paragraph, 120 words: 12/11; −60 characters: 12/11; +70 words: 12/11 |
| article-long (generated) | first-fit | 63% (5/8)                       | +12 words: 11/11; +40 words: 11/11; new paragraph, 80 words: 11/11; −150 characters: 11/11; +25 words: 11/11; new paragraph, 120 words: 12/11; −60 characters: 12/11; +70 words: 12/11 |

## Not yet measured

- **ieee-multifile, pages-perf (P43, IEEEtran)**: two columns are M2 (P15b): the paginator lays out one column, so lines, pages and baselines would be measured against a layout Pages does not attempt yet.
- **real-acm (acmart), ams-multifile (amsart)**: acmart is two columns with `microtype` (M2, M4); ams-multifile is several files (M3, D3).
- **real-natbib, real-biblatex-subfiles, real-xelatex**: several files (M3, D3); real-xelatex is also XeLaTeX (M4).
- **real-elsevier, real-llncs**: one file and one column, but classes other than `article` are M4; to be added there.

## Where it falls short

- article-basic, tex: 6 of 11 paragraphs typed in equal TeX's (budget 85%).
- article-basic, tex: 2 of 2 pinned pages are not within 0.5 pt (worst line 186.8 pt off); on 1 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-basic, tex: 3 of 11 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-basic, tex: 6 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- article-basic, first-fit: 6 of 11 paragraphs typed in equal TeX's (budget 85%).
- article-basic, first-fit: 2 of 2 pinned pages are not within 0.5 pt (worst line 186.8 pt off); on 1 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-basic, first-fit: 3 of 11 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-basic, first-fit: 6 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- article-long (generated), tex: 18 of 35 paragraphs typed in equal TeX's (budget 85%).
- article-long (generated), tex: 11 of 11 pinned pages are not within 0.5 pt (worst line 82.5 pt off); on 10 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-long (generated), tex: 7 of 35 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-long (generated), first-fit: 0 of 35 paragraphs typed in equal TeX's (budget 85%).
- article-long (generated), first-fit: 11 of 11 pinned pages are not within 0.5 pt (worst line 82.5 pt off); on 10 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-long (generated), first-fit: 7 of 35 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- real-tikz, tex: 0 of 4 paragraphs typed in equal TeX's (budget 85%).
- real-tikz, tex: 2 of 2 pinned pages are not within 0.5 pt (worst line 201.1 pt off); on 2 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- real-tikz, tex: 2 of 4 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- real-tikz, tex: 5 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- real-tikz, first-fit: 0 of 4 paragraphs typed in equal TeX's (budget 85%).
- real-tikz, first-fit: 2 of 2 pinned pages are not within 0.5 pt (worst line 201.1 pt off); on 2 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- real-tikz, first-fit: 2 of 4 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- real-tikz, first-fit: 5 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- article-long (generated), tex: the page count was right before 5 of 8 builds (budget 90%).
- article-long (generated), first-fit: the page count was right before 5 of 8 builds (budget 90%).
