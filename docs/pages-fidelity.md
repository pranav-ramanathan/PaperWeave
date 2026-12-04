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
| article-basic            | tex       | live    | 11 of 11 (found 11)   | 0      | 64% (7/11)       | 50% (9/18)    | 94% (17/18)         | 2 / 2              | – / –                | –           | none pinned                | 0                     | 1                   |
| article-basic            | tex       | settled | 11 of 11 (found 11)   | 11     | 82% (9/11)       | 83% (15/18)   | 94% (17/18)         | 2 / 2              | 51.33 / 71.16        | 12.28       | 0% (0/2)                   | 2                     | 1                   |
| article-basic            | first-fit | live    | 11 of 11 (found 11)   | 0      | 64% (7/11)       | 50% (9/18)    | 94% (17/18)         | 2 / 2              | – / –                | –           | none pinned                | 0                     | 1                   |
| article-basic            | first-fit | settled | 11 of 11 (found 11)   | 11     | 82% (9/11)       | 83% (15/18)   | 94% (17/18)         | 2 / 2              | 51.33 / 71.16        | 12.28       | 0% (0/2)                   | 2                     | 1                   |
| article-long (generated) | tex       | live    | 35 of 36 (found 35)   | 0      | 51% (18/35)      | 77% (290/378) | 98% (370/378)       | 11 / 11            | – / –                | –           | none pinned                | 0                     | 0                   |
| article-long (generated) | tex       | settled | 35 of 36 (found 35)   | 35     | 80% (28/35)      | 98% (371/378) | 99% (373/378)       | 11 / 11            | 4.88 / 28.28         | 3.75        | 0% (0/11)                  | 7                     | 0                   |
| article-long (generated) | first-fit | live    | 35 of 36 (found 35)   | 0      | 0% (0/35)        | 3% (11/378)   | 64% (242/378)       | 11 / 11            | – / –                | –           | none pinned                | 0                     | 0                   |
| article-long (generated) | first-fit | settled | 35 of 36 (found 35)   | 35     | 80% (28/35)      | 98% (371/378) | 99% (373/378)       | 11 / 11            | 4.88 / 28.28         | 3.75        | 0% (0/11)                  | 7                     | 0                   |
| real-tikz                | tex       | live    | 4 of 4 (found 4)      | 0      | 75% (3/4)        | 67% (4/6)     | 67% (4/6)           | 2 / 2              | – / –                | –           | none pinned                | 0                     | 2                   |
| real-tikz                | tex       | settled | 4 of 4 (found 4)      | 4      | 75% (3/4)        | 67% (4/6)     | 67% (4/6)           | 2 / 2              | 48.71 / 70.22        | 0.00        | 0% (0/2)                   | 0                     | 2                   |
| real-tikz                | first-fit | live    | 4 of 4 (found 4)      | 0      | 50% (2/4)        | 33% (2/6)     | 67% (4/6)           | 2 / 2              | – / –                | –           | none pinned                | 0                     | 2                   |
| real-tikz                | first-fit | settled | 4 of 4 (found 4)      | 4      | 75% (3/4)        | 67% (4/6)     | 67% (4/6)           | 2 / 2              | 48.71 / 70.22        | 0.00        | 0% (0/2)                   | 0                     | 2                   |

### Pinned pages, settled

| Fixture                  | Policy    | Page | Every line equal and on its page | Worst error (pt) |
| ------------------------ | --------- | ---- | -------------------------------- | ---------------- |
| article-basic            | tex       | 1    | no                               | 71.16            |
| article-basic            | tex       | 2    | no                               | 47.83            |
| article-basic            | first-fit | 1    | no                               | 71.16            |
| article-basic            | first-fit | 2    | no                               | 47.83            |
| article-long (generated) | tex       | 1    | no                               | 4.88             |
| article-long (generated) | tex       | 2    | no                               | 28.28            |
| article-long (generated) | tex       | 3    | no                               | 28.22            |
| article-long (generated) | tex       | 4    | yes                              | 14.74            |
| article-long (generated) | tex       | 5    | no                               | 12.45            |
| article-long (generated) | tex       | 6    | no                               | 4.88             |
| article-long (generated) | tex       | 7    | no                               | 14.74            |
| article-long (generated) | tex       | 8    | no                               | 14.73            |
| article-long (generated) | tex       | 9    | no                               | 14.73            |
| article-long (generated) | tex       | 10   | yes                              | 14.73            |
| article-long (generated) | tex       | 11   | yes                              | 14.74            |
| article-long (generated) | first-fit | 1    | no                               | 4.88             |
| article-long (generated) | first-fit | 2    | no                               | 28.28            |
| article-long (generated) | first-fit | 3    | no                               | 28.22            |
| article-long (generated) | first-fit | 4    | yes                              | 14.74            |
| article-long (generated) | first-fit | 5    | no                               | 12.45            |
| article-long (generated) | first-fit | 6    | no                               | 4.88             |
| article-long (generated) | first-fit | 7    | no                               | 14.74            |
| article-long (generated) | first-fit | 8    | no                               | 14.73            |
| article-long (generated) | first-fit | 9    | no                               | 14.73            |
| article-long (generated) | first-fit | 10   | yes                              | 14.73            |
| article-long (generated) | first-fit | 11   | yes                              | 14.74            |
| real-tikz                | tex       | 1    | yes                              | 52.69            |
| real-tikz                | tex       | 2    | no                               | 70.22            |
| real-tikz                | first-fit | 1    | yes                              | 52.69            |
| real-tikz                | first-fit | 2    | no                               | 70.22            |

## Fonts the page was drawn in

| Fixture                  | A paragraph                                   | Its emphasis          |
| ------------------------ | --------------------------------------------- | --------------------- |
| article-basic            | LMRoman10-Italic (1), LMRoman10-Regular (125) | LMRoman10-Italic (28) |
| article-long (generated) | LMRoman10-Regular (832)                       | LMRoman10-Italic (16) |
| real-tikz                | LMRoman10-Regular (96)                        | –                     |

## Page count right before the build (replayed session)

| Fixture                  | Policy    | Edits with the page count right | Each edit: sheets / PDF pages                                                                                                                                                          |
| ------------------------ | --------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| article-long (generated) | tex       | 100% (8/8)                      | +12 words: 11/11; +40 words: 11/11; new paragraph, 80 words: 11/11; −150 characters: 11/11; +25 words: 11/11; new paragraph, 120 words: 11/11; −60 characters: 11/11; +70 words: 11/11 |
| article-long (generated) | first-fit | 100% (8/8)                      | +12 words: 11/11; +40 words: 11/11; new paragraph, 80 words: 11/11; −150 characters: 11/11; +25 words: 11/11; new paragraph, 120 words: 11/11; −60 characters: 11/11; +70 words: 11/11 |

## Not yet measured

- **ieee-multifile, pages-perf (P43, IEEEtran)**: two columns are M2 (P15b): the paginator lays out one column, so lines, pages and baselines would be measured against a layout Pages does not attempt yet.
- **real-acm (acmart), ams-multifile (amsart)**: acmart is two columns with `microtype` (M2, M4); ams-multifile is several files (M3, D3).
- **real-natbib, real-biblatex-subfiles, real-xelatex**: several files (M3, D3); real-xelatex is also XeLaTeX (M4).
- **real-elsevier, real-llncs**: one file and one column, but classes other than `article` are M4; to be added there.

## Where it falls short

- article-basic, tex: 7 of 11 paragraphs typed in equal TeX's (budget 85%).
- article-basic, tex: 2 of 2 pinned pages are not within 0.5 pt (worst line 71.2 pt off); on 2 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-basic, tex: 2 of 11 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-basic, tex: 1 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- article-basic, first-fit: 7 of 11 paragraphs typed in equal TeX's (budget 85%).
- article-basic, first-fit: 2 of 2 pinned pages are not within 0.5 pt (worst line 71.2 pt off); on 2 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-basic, first-fit: 2 of 11 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-basic, first-fit: 1 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- article-long (generated), tex: 18 of 35 paragraphs typed in equal TeX's (budget 85%).
- article-long (generated), tex: 11 of 11 pinned pages are not within 0.5 pt (worst line 28.3 pt off); on 8 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-long (generated), tex: 7 of 35 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- article-long (generated), first-fit: 0 of 35 paragraphs typed in equal TeX's (budget 85%).
- article-long (generated), first-fit: 11 of 11 pinned pages are not within 0.5 pt (worst line 28.3 pt off); on 8 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- article-long (generated), first-fit: 7 of 35 pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.
- real-tikz, tex: 3 of 4 paragraphs typed in equal TeX's (budget 85%).
- real-tikz, tex: 2 of 2 pinned pages are not within 0.5 pt (worst line 70.2 pt off); on 1 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- real-tikz, tex: 2 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
- real-tikz, first-fit: 2 of 4 paragraphs typed in equal TeX's (budget 85%).
- real-tikz, first-fit: 2 of 2 pinned pages are not within 0.5 pt (worst line 70.2 pt off); on 1 of them a pinned line is not drawn as TeX's or not on its page. Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.
- real-tikz, first-fit: 2 drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.
