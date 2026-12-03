# Feasibility probe: can a paper's look be learned from its compiled PDF?

> The probe was run once on a development machine. The scripts named below and the papers they compiled are not kept in the repository; this file keeps the method and the results.

Short answer: **the geometry and the type, yes, to a tenth of a point; TeX's line-breaking
habits, no: those come from one line TeX prints for us; and the browser's own line breaking is not
close enough to TeX's, so the page needs its own.** Numbers below. Everything was run on
2026-12-03 in this folder; nothing in the repository or the running app was changed.

## How it was run

- **Papers.** Copies of `fixtures/ieee-multifile` (IEEEtran conference, 1 page),
  `fixtures/ams-multifile` (amsart, 1 page), `fixtures/article-basic` (article 11pt, 2 pages),
  `fixtures/real-tikz` (article with TikZ, 2 pages) and two real arXiv papers from
  `research/pdf-edit/corpus2`: `lind-jepa` (article + the paper's own `cvpr.sty`, two columns,
  18 pages) and `copied-perturbed` (the paper's own `acmart.cls`, two columns, 29 pages).
- **Compiled with** the machine's own `latexmk -pdf -synctex=1` (TeX Live 2023), in `build/`,
  **not through the app at localhost:3100**. The app was up (HTTP 200) but nothing was sent to it:
  a local build gives the same PDF, the log and the SyncTeX file directly, and puts no load on a
  shared instance. `fixtures/real-acm` did not build here (pdfTeX font expansion with bitmap
  fonts), and `real-tikz` needed `\usepackage{lmodern}` removed from my copy (package not
  installed locally), which makes its text fonts Type 3 bitmaps: kept, as a hard case.
- **Read with** the repository's pdf.js (`node_modules/.pnpm/pdfjs-dist@6.5.438`, the legacy
  build, as `apps/workers/src/editmap.ts` does) and the repository's SyncTeX reader
  (`packages/latex/src/synctex.ts`, imported as it is).
- **Checked against TeX itself**: `truth.sh` and `params.sh` run pdfLaTeX once more with a prelude
  given on the command line (`\AtBeginDocument{\typeout{...}}`), which prints `\textwidth`,
  `\columnsep`, `\baselineskip`, `\tolerance`, the body font's `\fontdimen`s and so on. No file of
  the paper is touched and the PDF is not changed by a `\typeout`.

| Script         | What it does                                                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `look.mjs`     | PDF → page size, columns, margins, body font and size, line spacing, paragraph indent, heading styles, fonts. Compares with `truth.txt`. Writes `build/*/*.look.json`.                                                            |
| `fontdata.mjs` | Takes the PDF's embedded fonts out through pdf.js as OpenType files a browser loads (`fonts/`).                                                                                                                                   |
| `breaks.mjs`   | Takes plain-prose paragraphs from the PDF, sets the same words in headless Chromium with the PDF's own fonts, same column, size and leading, and compares line ends. Also word widths, browser against PDF.                       |
| `kp.mjs`       | The same paragraphs through a Knuth–Plass line breaker written for the probe (280 lines), with TeX's parameters (`params.txt`), the `.tfm` metrics TeX used (`tftopl`) and TeX's hyphenation patterns (`hyphen.tex`). No browser. |
| `crop.mjs`     | A hard block's rectangle on the page from SyncTeX alone, cut from the PDF.                                                                                                                                                        |

Raw output: `look-results.txt`, `build/*/*.look.json`, `*.breaks.json`, `*.kp.json`,
`*.crops.json`.

## 1. Geometry and type: recovered from the PDF alone

Error = PDF value minus TeX's own value, in PDF points. "n/a": not recoverable (see below).

|                               | IEEEtran (1 p.)     | amsart (1 p.) | article 11pt (2 p.) | CVPR style, own `.sty` (18 p.) | acmart, own `.cls` (29 p.)                     |
| ----------------------------- | ------------------- | ------------- | ------------------- | ------------------------------ | ---------------------------------------------- |
| Page size                     | Letter, 0           | A4, 0         | A4, 0               | Letter, 0                      | Letter, 0                                      |
| Left margin                   | +0.04               | +0.08         | −0.05               | 0.00                           | −0.05                                          |
| Text width                    | −0.02               | −0.06         | +0.04               | 0.00                           | +0.05                                          |
| Column width                  | −0.06               | −0.06         | +0.04               | 0.00                           | +0.05                                          |
| Column gap                    | +0.04               | (one column)  | (one column)        | 0.00                           | +0.04                                          |
| Columns                       | 2 ✓                 | 1 ✓           | 1 ✓                 | 2 ✓                            | **2; TeX's flag at `\begin{document}` says 1** |
| Line spacing                  | −0.01               | −0.01         | 0.00                | −0.01                          | −0.01                                          |
| Paragraph indent              | −0.06               | −0.06         | +0.06               | +0.04                          | +0.04                                          |
| Body font and size            | Nimbus Roman 9.96 ✓ | CMR10 9.96 ✓  | CMR10 10.91 ✓       | Nimbus Roman 9.96 ✓            | CMR9 8.97 ✓                                    |
| Top of page to first baseline | n/a                 | n/a           | **+24.4**           | −0.31                          | 0.00                                           |
| First to last baseline        | n/a                 | n/a           | **+5.5**            | +0.31                          | 0.00                                           |
| Time (Node, one core)         | 0.27 s              | 0.30 s        | 0.21 s              | 1.33 s                         | 1.56 s                                         |

Heading styles, found by matching the source's `\section` titles to printed lines:

| Paper        | `\section`                                                      | `\subsection`                             | `\paragraph`                 |
| ------------ | --------------------------------------------------------------- | ----------------------------------------- | ---------------------------- |
| IEEEtran     | Nimbus Roman, small capitals (9.96 / 7.97), centred, "I." "II." | Nimbus Roman Italic 9.96, left, "A." "B." |                              |
| amsart       | CMCSC10 9.96 (small capitals), centred, "1."                    |                                           |                              |
| article 11pt | CMBX12 14.35, left                                              | CMBX12 11.96, left                        |                              |
| CVPR style   | Nimbus Roman Bold 11.96, left, "1." (9 of 9 found)              | Bold 10.96, "4.1." (11 found)             | Bold 9.96, run-in (22 found) |
| acmart       | CMBX10 10.91, left (11 found)                                   | CMBX10 10.91 (9 found)                    | run-in (32 found)            |

What this shows:

- **Horizontal geometry, line spacing, indent, body type: recovered within 0.1 pt on all five**,
  including the two papers that bring their own class or style file. Nothing was read from a
  class file.
- **The PDF knows things TeX's registers do not.** `article` and `amsart` say `\paperwidth` is
  Letter; the PDF that was made is A4 (pdfTeX's default page). acmart is one column at
  `\begin{document}` and two after `\maketitle`. The page the author sees is the PDF's.
- **Vertical extent needs pages.** A one-page paper starts with its title block, so the top of
  the text block cannot be seen; on the two-page article the estimate is 24 pt off (page 2
  starts with a heading). On 18 and 29 pages it is within 0.3 pt. TeX's own numbers (the
  prelude) give it exactly for every paper.
- **Space above and below headings is noisy** (agreement 9% to 67% between headings of one
  paper: TeX stretches it). The mode is a starting value; settled pages use the real positions.
- **A hard case fails loudly, not quietly.** `real-tikz` with bitmap (Type 3) fonts and nine
  short lines of prose: no line spacing, three "columns". The look must carry a confidence and
  fall back to the prelude's numbers; this one would.

## 2. What cannot be learned from the PDF: how TeX breaks paragraphs

One `\typeout` at `\begin{document}` (`params.sh`) printed, for example:

|              | `\tolerance` | `\hyphenpenalty` | `\emergencystretch` | word space (width + stretch − shrink) | space after a full stop            |
| ------------ | ------------ | ---------------- | ------------------- | ------------------------------------- | ---------------------------------- |
| IEEEtran     | 9999         | **750**          | 30 pt               | **3.5** + 1.5 − 1.2 pt                | as other spaces (`\frenchspacing`) |
| CVPR style   | 9999         | 50               | 30 pt               | 2.5 + 1.5 − 0.6 pt                    | wider                              |
| acmart       | 200          | 50               | 0                   | 3.08 + 1.54 − 1.03 pt                 | (1006)                             |
| article 11pt | 200          | 50               | 0                   | 3.65 + 1.83 − 1.22 pt                 | wider                              |

Same font (Times) in IEEEtran and the CVPR style, different word space and a hyphen penalty 15
times higher. None of this is visible in a PDF except as its consequences.

## 3. The PDF's own fonts in the browser

pdf.js converts each embedded Type 1 font to OpenType to draw the PDF; `fontdata.mjs` saves those
files and Chromium loads them (the mockups in `../mockups` are set in them).

- **Widths agree.** 98 single words of the CVPR paper, measured in Chromium against the PDF:
  median difference **0.04 pt** (0.13%), 62% within 0.05 pt, 95th percentile 0.72 pt.
- **The misses are kerns.** The worst eight are `Variant`, `TwoRoom`, `World`, `Tobias`: pairs TeX
  kerns (Va, Tw, Wo, To). A PDF font carries no kerning table; TeX applied the kerns itself.
- **A subset is a subset.** The CVPR paper's Nimbus Roman has no `@`: it showed as a gap in the
  first mockup. Typing needs the whole font.
- **Computer Modern did not work this way**: words in CMR9 measured 18% off in Chromium, i.e. the
  converted font was not used for ordinary characters (its encoding is the font's own). Not
  investigated further.

So the embedded fonts are a good first paint and a bad font to type in. The page needs the full
font with its kerns: a font service (the TeX image already has TeX Gyre and Latin Modern as
OpenType, `infra/tex/Dockerfile:17-18`), sized in DESIGN.md.

## 4. Line breaks: browser against TeX, and a breaker of our own against TeX

Plain-prose paragraphs (no maths, body size, three lines or more), as TeX broke them in the PDF.
"Identical" = every line of the paragraph ends where TeX's does.

| Paper                          | Paragraphs (line ends) | Chromium, greedy, no hyphenation    | Chromium, greedy, offered TeX's hyphenation points | Chromium `text-wrap: pretty`, same | Own Knuth–Plass, TeX's parameters and metrics |
| ------------------------------ | ---------------------- | ----------------------------------- | -------------------------------------------------- | ---------------------------------- | --------------------------------------------- |
| CVPR style, two columns, Times | 27 (141)               | 2 identical (7%) · 19% of line ends | 8 (30%) · 53%                                      | 7 (26%) · 51%                      | **24 of 26 (92%) · 87%**                      |
| acmart, two columns            | 45 (159)               |                                     | 22 (49%) · 62%                                     | 20 (44%) · 61%                     | 26 (58%) · 63%                                |
| IEEEtran, one page             | 3 (6)                  |                                     | 2 of 3                                             | 1 of 3                             | 3 of 3                                        |

**The figures in this table were measured before a kerning fix; to be re-measured in P14.**
`kp.mjs` cleared its label list when a `(LABEL)` followed kern steps in the `.tfm` ligature
table, which dropped kerns such as A+V (found by the P12 metrics work: `AVAWAY` came out 4.1 pt
off). `kp.mjs` now keeps labels until `(STOP)`. The table above is as first reported. Re-run
with the fix on 2026-12-03, same paragraph sets and parameters (old results kept as
`build/*/*.kp.before-kern-fix.json`, new ones in `build/*/*.kp.json`):

| Paper              | Own Knuth–Plass, before the fix             | With the fix                                 |
| ------------------ | ------------------------------------------- | -------------------------------------------- |
| CVPR style         | 24 of 26 (92%) · 115 of 132 line ends (87%) | 24 of 26 (92%) · 115 of 132 (87%): unchanged |
| acmart             | 26 of 45 (58%) · 100 of 159 (63%)           | 28 of 45 (62%) · 106 of 159 (67%)            |
| IEEEtran, one page | 3 of 3                                      | 3 of 3                                       |

The Chromium columns come from `breaks.mjs`, which measures in the browser with the PDF's
fonts and does not use `kp.mjs` or the `.tfm` kerns, so they were not re-run; they stand
marked until P14 measures everything again.

- **The browser's breaker is the wrong tool for a two-column page.** Even given the exact
  hyphenation points TeX used (which flatters it), it reproduces 30% to 49% of paragraphs. With
  "instant by the browser, then corrected" as literally stated, more than half of the paragraphs
  an author types in would visibly re-break when the build lands.
- **A breaker with TeX's rules gets most of them right before the build.** 92% on the CVPR paper,
  at 1 to 3 ms a paragraph in unoptimised JavaScript (the time includes building the items).
  The two misses there are long paragraphs where one early difference carried through.
- **acmart is the warning.** 58%: acmart loads `microtype` (margin kerning and font expansion
  change what fits on a line), which the probe's breaker does not model. For such papers the
  build's correction stays visible; DESIGN.md lists it as a risk with a way down.
- Limits of this measurement: paragraphs came from the PDF's text, so ties (`~`) were guessed
  (before `[12]` and after `Fig.`), of the 73 paragraphs found in the CVPR paper 20 with maths or
  another font and 26 of fewer than three lines were left out, and the sample is small. It is a direction, not a
  benchmark. The settled picture in `../mockups/08-settling.png` is real: the same sentence was
  added to the fixture and compiled (`build/ieee-typed`).

## 5. Hard blocks: rectangles from SyncTeX

`crop.mjs` on `real-tikz`: both `figure` environments were found on the right page with the right
top and bottom (37.5 pt and 213 pt tall: `build/real-tikz/main.figure1.png`, `main.figure2.png`,
used in the TikZ mockup). Two faults:

- the rectangles are **81 pt wider than the text block** (a box TeX reports beyond the right
  margin), and
- the `lstlisting` gave one stray record at the page origin, i.e. a page-sized rectangle on the
  page before the listing.

SyncTeX finds the block; it does not bound it. The rectangle has to be clamped to the column and
outliers dropped, or better, measured with a pair of position markers as `markers.ts` does for
formulas (new marker kind, in the task graph).

## What could and could not be recovered

| Recovered from the PDF                                                       | With what confidence                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Page size as shipped, column count as shipped                                | exact                                                                           |
| Margins left and right, column width and gap, line spacing, paragraph indent | ±0.1 pt on 5 of 5                                                               |
| Body font and size; every font with its sizes                                | exact names; nominal size −0.04 pt (bp against pt)                              |
| Heading font, size, alignment, capitals, numbering style                     | found for every heading level present; 63–100% agreement inside a paper         |
| Fonts a browser can draw with                                                | Type 1 text fonts yes (subset, no kerns); CM not typeable; Type 3 no            |
| TeX's line ends, paragraph by paragraph                                      | yes for prose (this is how section 4 was scored); to source offsets: not probed |
| Top and bottom of the text block                                             | ±0.3 pt from 18+ pages; wrong or unknown on 1–2 pages                           |

| Not recoverable from the PDF                                                          | Where it comes from instead                                            |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Line-breaking parameters, word-space glue, `\frenchspacing`, club and widow penalties | one `\typeout` at `\begin{document}` (measured here)                   |
| Kerning and ligature tables, glyphs not yet used                                      | the font files TeX used (named at the end of the log), or their `.tfm` |
| Vertical geometry on short papers                                                     | the same `\typeout`                                                    |
| Exact rectangles of floats and unknown environments                                   | position markers (extension of `packages/latex/src/markers.ts`)        |
| Effects of `microtype`                                                                | not modelled; the build corrects                                       |
