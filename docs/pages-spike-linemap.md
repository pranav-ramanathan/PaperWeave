# Pages spike P02: TeX's lines as source offsets (the line map)

Question: after a build, can we say for each prose paragraph where in the **source** each of TeX's lines ends, from the PDF's text, SyncTeX and the parser's pieces, without ever getting a line end wrong in a paragraph we would pin?

This is the second spike of the Pages plan (design section 4.5, risk R2). It is written to be read on its own.

## Decision

**Go.** Pin only blocks the line map calls `exact`.

| Measure                                          | Tuning (4 papers)      | Held-out (2 papers)    | All six                  |
| ------------------------------------------------ | ---------------------- | ---------------------- | ------------------------ |
| Prose blocks                                     | 1,075                  | 256                    | 1,331                    |
| `exact` (coverage)                               | 923 (85.9%, 83.6–87.8) | 198 (77.3%, 71.8–82.0) | 1,121 (84.2%, 82.2–86.1) |
| Lines in `exact` blocks, of all lines found      | 5,353 of 6,538         | 1,241 of 1,502         | 6,594 of 8,040 (82.0%)   |
| Hand-checked lines of `exact` blocks: wrong / n  | 0 / 320 (UB 1.19%)     | 0 / 160 (UB 2.34%)     | **0 / 480 (UB 0.79%)**   |
| Marker check, lines of `exact` blocks: wrong / n | 0 / 5,353 (UB 0.07%)   | 0 / 1,241 (UB 0.31%)   | **0 / 6,594 (UB 0.06%)** |

Intervals are Wilson 95%; UB is the upper bound on the share that is wrong. A block is a paragraph or a list item as `parse()` sees it (1,309 paragraphs, 22 list items).

Proposed ship rule, met here: **0 wrong line ends among `exact` blocks in at least 400 hand-checked lines pooled over the six corpus papers, two of them held out, and 0 contradicted lines in the marker check on every paper.**

Caveats that belong to the decision:

- **The held-out papers alone do not reach the bound.** 0 of 160 by hand gives an upper bound of 2.3%; the marker check gives 0 of 1,241 there. The rule as written (pooled) is met.
- **Coverage is lower on the held-out papers** (77% against 86%). `adenkf` (74%) is the most formula-heavy paper of the six, and a line that breaks inside a formula cannot be said as a source offset. Expect 75 to 90% a paper, not 86%.
- **The hand check was done by the agent that wrote the code**, by reading, not by a second person. The marker check is the independent one: it asks TeX.
- **The sample is stratified, not proportional** (more hyphenated and formula-adjacent line ends than their share), so 0 of 480 is not a plain random sample of lines.
- **Six pdfLaTeX papers, one TeX Live (2022, the `pw-probe165-tex` image).** XeLaTeX and LuaLaTeX were not tried.
- **Lines are not independent** (up to 29 in one paragraph, six papers), so the intervals are optimistic.

## What was built

`scripts/pages/linemap-spike.ts` (one file, no new dependency). For every prose block it gives the design's `BlockLines`: the block's source range and hash, its lines (page, x, baseline y, width, `to`, `hyphen`) and a confidence. Two fields are added to each line: `next`, the offset where the next line begins (after the space the break ate), and `how`, the rule that proved the line end.

### Method

1. **The PDF's lines come from SyncTeX's nesting.** A line is the outermost horizontal box around a record that holds characters itself. A column or a wrapper holds only boxes; a sub- or superscript is a box inside a line that has characters of its own. `parseSyncTeX()` keeps no nesting, so the script walks the file a second time. Choosing boxes by size instead (the first attempt) took scripts for lines and merged two-line boxes into one.
2. **The words on a line come from pdf.js**: the text items whose baseline is in the line's box, left to right. White space is dropped; ligatures, accents, quotes and dashes are brought to one spelling on both sides.
3. **The block's candidate lines** are those holding a SyncTeX record of one of its source lines, or of the line after its last (SyncTeX names a word by the line TeX was reading when it finished with it, so a block's last words carry the next line). Lines that are not the block's are cut: a page's head and foot set when the block was over; what precedes the earliest place the block's first text can be read; what follows its last text, but only among lines that carry no line of the block and only if the last text ends exactly one line.
4. **The source side** is the parser's pieces: text and escapes are literal characters with their offsets; every atom (formula, citation, reference, any other command or group, an `\item` label) may print anything.
5. **Alignment.** The literal runs between atoms must each be found in the PDF's characters, in order. A hyphen that ends a line and is not in the source is stepped over. Each run is placed twice, as early as it can be and as late as it can be; it is **pinned** only if both give the same place. The block's first text at the start of its first line and its last text at the end of its last line are pinned there.
6. **A line end is proven** in one of four ways, and not otherwise:
   - `text`: the characters on both sides are pinned and next to each other in the source;
   - `hyphen`: the same, with TeX's hyphen between and no space in the source;
   - `after-atom`: the line ends with what atoms printed, the print began on this same line after pinned text, and the next line begins with the pinned text that follows the atoms in the source;
   - `before-atom`: the mirror of it.
     The "same line" condition is what keeps a foreign line (a footnote, a page number) from being taken for an atom's print.
7. **`exact`** = every line end proven, no text item running past its line, and SyncTeX's own source lines for each line agree with the map (±1 line). Anything else is `partial` (the block was found) or `none`.

### Rules found on the tuning papers

Each of these was a wrong first version; the marker check or the coverage showed it:

| Finding                                                                                      | Consequence for the real `linemap.ts`                             |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Scripts have their own SyncTeX boxes; some wrappers are two lines tall.                      | Keep the nesting when reading SyncTeX; do not pick lines by size. |
| The last line of a paragraph is tagged with the source line _after_ the paragraph.           | Look one source line further, then cut what is not the block's.   |
| Page heads and feet are tagged with the source line TeX was reading at the page break.       | They turn up among a block's lines and must be cut.               |
| A short last text ("." after a reference) can be read in several places.                     | Pin the end of the block to the end of its last line.             |
| Run-in headings (`\paragraph{...}`) and item labels share the first line with the block.     | Allow printed characters before the block's first text (`lead`).  |
| A marked build moves text by up to 0.8 pt on pages with `microtype`, without moving a break. | For the cross-check compare lines, not positions to 0.05 pt.      |

## How it was measured

- **Corpus**: the six arXiv papers of `research/pdf-edit/corpus2.json` (CC BY 4.0, pdfLaTeX, 16 to 107 pages, three of them two-column, one with its own `acmart.cls` and `microtype`, one SIAM class). Tuning: `iclr-main`, `amortized-evidence`, `copied-perturbed`, `lind-jepa`. Held out: `dawn-thermal`, `adenkf`.
- **Builds**: `docker run --rm --network none --read-only … pw-probe165-tex latexmk -norc -cd -pdf -no-shell-escape -bibtex-cond -interaction=nonstopmode -file-line-error -synctex=1`, as `compile.ts` `sandbox()` does. Not through the app.
- **Held-out protocol**: the script refuses the two held-out papers without `--heldout`. The rules were committed (`10b1ee1`) before either was built or read; then they were built and scored once. After that commit only the evaluation changed (a first-pass comparison in the sample rows, debug output removed); the maps of all six papers were compared before and after and are identical.
- **Hand check** (`research/pages/linemap/sample/`, `labels/`): 80 lines a paper from `exact` blocks, drawn with a seeded generator: 32 `text`, 16 `hyphen`, 12 `after-atom`, 12 `before-atom`, 8 last lines. Each row shows the source on both sides of the claimed line end, and the line and the next line as **poppler** reads them from the page (`pdftotext` on the line's box: a second reader, not pdf.js). I read all 480 rows. For 54 of them, including every row where poppler's text was unclear, I also looked at the page itself (a crop of the two lines).
- **Marker check** (`research/pages/linemap/truth/`): a second build with `\pwmark{id}{e}` (the marker of `packages/latex/src/markers.ts`: a `\pdfsavepos` and a `\write`) after every word that a space follows and after every formula, citation and reference of every prose block: 85,842 markers. TeX then says on which page and baseline each one is. A page counts only if every text item has the same text, in the same order, on the same baseline as in the plain PDF, at most 2 pt along it. A line is contradicted if the last thing the map puts on it, or the first thing it puts on the next line, is somewhere else.

## Results per paper

| Paper                   | Columns | Blocks | `exact`     | `partial` | `none` | Lines in `exact` / all |
| ----------------------- | ------- | ------ | ----------- | --------- | ------ | ---------------------- |
| iclr-main               | 1       | 426    | 359 (84.3%) | 67        | 0      | 2,055 / 2,555          |
| amortized-evidence      | 1       | 377    | 334 (88.6%) | 41        | 2      | 1,348 / 1,590          |
| copied-perturbed        | 2       | 166    | 147 (88.6%) | 18        | 1      | 1,303 / 1,481          |
| lind-jepa               | 2       | 106    | 83 (78.3%)  | 23        | 0      | 647 / 912              |
| dawn-thermal (held-out) | 2       | 57     | 51 (89.5%)  | 6         | 0      | 672 / 708              |
| adenkf (held-out)       | 1       | 199    | 147 (73.9%) | 48        | 4      | 569 / 794              |

How the 6,594 lines of `exact` blocks were proven: `text` 4,488, `hyphen` 481, `before-atom` 310, `after-atom` 194, last line 1,121.

### Hand check

| Paper                   | n       | right   | wrong | text | hyphen | after-atom | before-atom | last line | seen on the page |
| ----------------------- | ------- | ------- | ----- | ---- | ------ | ---------- | ----------- | --------- | ---------------- |
| iclr-main               | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 8                |
| amortized-evidence      | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 12               |
| copied-perturbed        | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 8                |
| lind-jepa               | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 8                |
| dawn-thermal (held-out) | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 8                |
| adenkf (held-out)       | 80      | 80      | 0     | 32   | 16     | 12         | 12          | 8         | 10               |
| **all**                 | **480** | **480** | **0** | 192  | 96     | 72         | 72          | 48        | 54               |

The script's first pass (ten plain characters of source on each side against poppler's line) agrees on every side it can compare in 479 rows; in 213 of them both sides are plain text and both agree. One row differs (`amortized-evidence:75`): poppler read accents of the line above into the line. The page shows the map is right.

### Marker check

| Paper                   | Pages with the same lines (nothing moved > 0.05 pt) | Line ends of `exact` blocks: checked | of them tight | wrong | Last lines: checked | wrong | Proven line ends in `partial` blocks: checked | wrong |
| ----------------------- | --------------------------------------------------- | ------------------------------------ | ------------- | ----- | ------------------- | ----- | --------------------------------------------- | ----- |
| iclr-main               | 107 of 107 (104)                                    | 1,696 of 1,696                       | 1,669         | 0     | 359                 | 0     | 163                                           | 0     |
| amortized-evidence      | 68 of 68 (67)                                       | 1,014 of 1,014                       | 983           | 0     | 334                 | 0     | 90                                            | 0     |
| copied-perturbed        | 28 of 28 (15)                                       | 1,156 of 1,156                       | 1,130         | 0     | 147                 | 0     | 90                                            | 0     |
| lind-jepa               | 18 of 18 (18)                                       | 564 of 564                           | 539           | 0     | 83                  | 0     | 112                                           | 0     |
| dawn-thermal (held-out) | 16 of 16 (16)                                       | 621 of 621                           | 599           | 0     | 51                  | 0     | 4                                             | 0     |
| adenkf (held-out)       | 39 of 39 (30)                                       | 422 of 422                           | 384           | 0     | 147                 | 0     | 50                                            | 0     |
| **all**                 | 276 of 276 (250)                                    | 5,473                                | 5,304         | 0     | 1,121               | 0     | 509                                           | 0     |

"Tight": the two markers on either side of the line end are one word apart, so TeX's answer leaves no other place for the break (inside that word aside). The 169 that are not tight have a formula or a command between the two markers.

What the marker check cannot see: where inside a word a hyphenated break is. That rests on the alignment (the PDF line ends with the word's first letters and a hyphen), and on the 96 hyphenated lines checked by hand (poppler's text agrees on every side that could be compared, at least one in 95 of the 96).

**Does the check catch a wrong line end?** With `LINEMAP_SABOTAGE=1` every `text` line end is moved one word on before the check. 4,045 were moved over the six papers; 4,037 came out wrong (99.8%).

## Why blocks are not `exact`

210 blocks are not. The first reason found for each:

| Reason                                                      | Blocks | Fix or limit                                                                                                     |
| ----------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------- |
| A line end is not proven                                    | 150    | Mostly a limit, see below.                                                                                       |
| The block's first text is not on its first line as expected | 19     | Fix, probably: lines of other blocks that the trimming does not cut. Not looked at one by one.                   |
| The block's last text is not at the end of its last line    | 15     | Fix in part: a proof's end mark, or text of the next block, follows on the same line and the last text is short. |
| An atom ends or starts the block on another line            | 14     | Limit: a brace group or a long formula at the edge of the block spans lines.                                     |
| No line found in the PDF                                    | 7      | Limit: text that is not printed where it is written (inside a macro's argument, a conditional).                  |
| Text not found in the PDF                                   | 4      | Fix: a stray character from a tall formula sorted into the text; an accent form not yet handled.                 |
| A text item runs past its line                              | 1      | Limit, rare.                                                                                                     |

The 188 line ends that were not proven, by what the break is inside of or next to:

| Inside                                                        | Line ends |
| ------------------------------------------------------------- | --------- |
| A formula                                                     | 107       |
| Another command or group (a text macro such as `\method`)     | 29        |
| A citation                                                    | 16        |
| A reference                                                   | 8         |
| Several atoms with a short text between that cannot be pinned | 28        |

So the main limit is real: **TeX broke the line inside something the source writes as one piece**, and `to: number` cannot say where. Two ways to raise coverage later, neither tried here: pin the lines of a `partial` block up to its first unproven end; or let a line end be "inside this atom" and take the atom's printed halves from the PDF. In 509 proven line ends of `partial` blocks the marker check found none wrong, which supports the first.

## Cost

Node, one core, not optimised, per paper (16 to 107 pages): reading the PDF's text and SyncTeX 0.4 to 2.4 s, the map itself 0.1 to 0.8 s (about twice that when the machine was busy). The reading is shared with the edit map job. A map is 80 to 300 kB of JSON before gzip.

## For the tasks that follow

- `packages/latex/src/synctex.ts` needs the nesting (which box a record is in). The spike re-reads the file; the real reader should keep it.
- The map needs the parser's pieces with their kinds. It treats every atom as "may print anything"; the list of text macros is not needed.
- A marker map, where a build has one, can run the same cross-check as here (every marked piece on the line the map says). It is not needed for the ship rule: plain builds have none.
- Worth recording per build, as the status line's source: blocks `exact` / all.
- Any further tuning of the rules needs new held-out papers; these two are used up.

## Checks run

| What                   | How                                                                | Result                                |
| ---------------------- | ------------------------------------------------------------------ | ------------------------------------- |
| Builds                 | six plain, six marked, in `pw-probe165-tex`                        | 12 of 12 exit 0, 4.5 to 12.3 s        |
| Marked build           | every page compared with the plain one                             | 276 of 276 pages have the same lines  |
| Maps before/after      | maps of all six papers before and after the clean-up of the script | identical                             |
| Self-test of the check | `LINEMAP_SABOTAGE=1 … truth`                                       | 4,037 of 4,045 moved line ends caught |
| Script                 | `eslint`, `prettier --check`, `tsc --strict` on the file           | clean                                 |

Not done: no unit test (a spike script; its evidence is the data), no XeLaTeX or LuaLaTeX paper, no second human reader, the 210 non-exact blocks were classified by the script's reason and by reading examples, not one by one.

## Rerun

From the repo root; needs Docker with the TeX image and `pdftotext`. About two minutes.

```
export PAPERWEAVE_TEX_IMAGE=pw-probe165-tex
R="node --experimental-strip-types scripts/pages/linemap-spike.ts"
ALL="iclr-main amortized-evidence copied-perturbed lind-jepa dawn-thermal adenkf"
$R build $ALL --heldout && $R build $ALL --heldout --marked
$R map $ALL --heldout && $R truth $ALL --heldout && $R sample $ALL --heldout
$R score $ALL --heldout        # writes research/pages/linemap/summary.json
```

Data: `research/pages/linemap/maps/` (the line maps), `truth/` (marker check), `sample/` and `labels/` (hand check), `summary.json`. Builds go to `research/pages/linemap/builds/`, which is git-ignored.
