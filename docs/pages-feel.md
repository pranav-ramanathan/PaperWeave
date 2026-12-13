# The feel check

The owner, 9 December 2026: "I just want the editing of the pdf to feel like I am editing the
actual pdf." This check measures that. It opens a paper in Pages, edits it the way a person does
(a click into the text, then the keyboard) and lets each edit's build land. While that happens it
writes down every line drawn on every frame. From those frames it counts the things a person would
see go wrong. Each count is a number on a scorecard, and 0 is the goal.

- The spec: `tests/e2e/pages-feel.spec.ts`. It runs in the pages CI job like the other
  `pages-*.spec.ts`.
- The counting: `scripts/pages/feel/`, with unit tests in `feel.test.ts`. The recorder's own test,
  on a page made by hand: `tests/e2e/pages-feel-recorder.spec.ts`.
- The scorecard: `tests/e2e/pages-feel.baseline.json`.

## How it works

1. **Recording.** A small recorder runs inside the page (`record.ts`). On every animation frame,
   after the page has laid itself out and before the frame is painted, it reads each drawn line.
   For each line it notes the line's words, its sheet, its baseline, its left and right edges in
   PDF points, its word spaces, and whether anything covers or clips it. A reference list drawn
   as the PDF prints it (P52) is read from its runs: each run is a box of its own, set on the
   PDF's baseline and narrowed or widened to the PDF's width, and its words and spaces are read
   as they are drawn. It also notes the caret and anything on a sheet that a PDF would not
   print. The page is never scrolled to look at it,
   and no screenshot is taken. When the frame looks the same as the one before, it is not kept.
2. **Builds.** Every request for a newer build (its PDF, line map, look and pictures) is held until
   that build has finished and the page has heard of it. Then the requests are answered one at a
   time, and the page is left to come to rest after each answer. That is how a slow network answers
   them. They are answered in a fixed order of what each is for (`answers.ts`): the look, the line
   maps, the labels, the picture feed's line map, the PDF and the bibliography, an older build's
   before a newer one's. The page itself asks in an order that changes from run to run. Two of its
   parts, the build pane and the picture feed, poll the builds list on their own, and either may
   hear of the build first. So the frames just before the build lands, and every step of the
   landing, are recorded the same way on every run and on any machine. (A local server answers the
   requests all at once, in any order, so what the page draws in between would change from run to
   run.)
3. **At rest.** After each edit, once the page has drawn the same thing for 30 frames in a row,
   every sheet is compared with the PDF of the build it is settled on. Lines are matched by their
   words, page by page and column by column.
4. **Breaks.** The page's own line breaker is run, without a browser, on each body paragraph of the
   first build. Its line ends are compared with TeX's (`breaks.ts`).

The browser draws at twice the usual pixel density, as the owner's screen does (`test.use` in the
spec). At density 1, Chrome on Linux rounds every letter's width to a whole pixel, so lines come
out wider or narrower than they would on that screen.

## The papers

- **article**: the article paper of `pages-settle.spec.ts` (`fixtures/pages-feel/article`). It
  has one column, three pages, three sections and plain paragraphs.
- **twocol**: a two-column paper written for this check in our own words, using ICML's lengths
  (`fixtures/pages-feel/twocol`). It has \parskip 6pt, a title across both columns, Times, an
  abstract, a list, headings, a citation and inline maths.
- **parts**: a two-column paper in our own words, in twocol's style, with the parts of a conference
  paper the two papers above lack and the owner's paper has (`fixtures/pages-feel/parts`): notes
  at the foot of a column and a notice set as a note without a mark, a figure and a table at the
  top of the right column, a definition, a lemma, a proof and a theorem, a heading in small
  capitals, a web address and inline code (`\url`, `\verb`), a list indented 2em with its label
  5pt from the text, as ICML's style sets lists, and an appendix in one column after `\onecolumn`.
  It is CI's stand-in for the owner's paper: a change that breaks these on the owner's paper is
  seen here.
- **icml2027-kit**: the official ICML 2027 kit. It runs only when `FEEL_ICML_KIT` names a folder
  that holds `example_paper.tex` and its files. The kit is not in the repo, because it carries no
  licence that lets us redistribute it, so it does not run in CI: a Pages PR runs it on its own
  machine, before and after, and pastes both rows.

## The edits

Each edit is made at a fixed place in the text, so a number means the same thing on every run.
Before the first key, the page is left to come to rest, so what a click or a selection drew is
not counted as typing.

| edit | what the person does                                                                                                           | papers               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------- |
| 1    | clicks inside a sentence and types a word (parts: in the paragraph with the first note's mark)                                 | all                  |
| 2    | types at the end of a paragraph near a column's foot until the words run into the next column (or page), then three words more | all                  |
| 2f1  | the same at the foot of page 1's right column, until the words reach page 2                                                    | twocol, kit          |
| 3    | selects a sentence (a click, then a shift-click) and deletes it                                                                | article, twocol, kit |
| 4    | presses Enter inside a paragraph, then Backspace                                                                               | all                  |
| 5    | adds a sentence to the abstract                                                                                                | twocol, kit          |
| 6    | adds words to a list item                                                                                                      | twocol, parts, kit   |
| 7    | double-clicks a heading's word and types another                                                                               | article, twocol, kit |
| 8    | retypes the title so that it fits on one line                                                                                  | twocol, kit          |
| 9    | types after a citation, then after inline maths                                                                                | twocol, kit          |
| 11   | types in a lemma, set in italic                                                                                                | parts                |
| 12   | types in the appendix, set in one column                                                                                       | parts                |
| 10   | presses undo four times                                                                                                        | all                  |

## The numbers

Every number counts something a person would see. A moment is one of these: the paper at rest,
the typing of one edit, or one build landing. Where a number is counted frame by frame, each
moment adds its worst frame, and the paper's number is the sum over all its moments.

| #   | counts                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | lines drawn into each other (their type overlaps by more than 0.5 pt), or text drawn over another block's picture                                                                                                       |
| 2   | lines clipped within the paper or covered by something inside the Pages view, including a note that stays at the top as the paper scrolls. The status indicator sits in the toolbar outside the view                    |
| 3   | lines that end more than 1.5 pt past their column, or that start in the gutter (a reference list's line, drawn from the PDF's runs: past where the PDF prints it, if that is past the column)                           |
| 4   | lines whose word spaces are under 2/3 or over twice the face's own space                                                                                                                                                |
| 5   | PDF lines that are not drawn within 0.5 pt of the PDF (baseline and left edge; 1.5 pt for the right edge), or that are drawn in letters more than 3% larger or smaller than the PDF's, counted at rest after every edit |
| 6   | columns that start with a different line than the PDF's, at rest (under a figure or a table drawn where the PDF has it)                                                                                                 |
| 7   | things on or over a sheet that the PDF does not print: LaTeX drawn as text, citation keys, notes, chips, strips, idle margin marks, or a box around the part being edited                                               |
| 8   | PDF lines whose words are nowhere on the sheet, at rest                                                                                                                                                                 |
| 9   | lines above the caret that move, break anew or vanish while typing (the worst frame of each edit; in a frame with no caret, the caret is where it was last drawn)                                                       |
| 10  | lines below the caret that move by something other than whole lines, vanish, or break anew while typing (a paragraph broken into other lines counts as many lines as it has)                                            |
| 11  | places where the caret was not at the character just typed (or just clicked after), or was out of the window                                                                                                            |
| 12  | new paragraphs (Enter) whose gap from the one before is more than 0.5 pt off the paper's                                                                                                                                |
| 13  | edits whose saved file is not exactly the edit                                                                                                                                                                          |
| 14  | lines outside the typed blocks that move, vanish or break anew when the build lands (a blank frame loses them all)                                                                                                      |
| 15  | lines that end up in another column or on another page when the build lands (each line held is followed to the nearest line with its words)                                                                             |
| 16  | body paragraphs that the page's line breaker breaks differently from TeX (they rebreak when the build lands)                                                                                                            |
| 17  | edits whose landing shows two builds at once (for example, new lines next to the old citations)                                                                                                                         |

## The scorecard

`tests/e2e/pages-feel.baseline.json` holds one number per criterion per paper. The check fails as
soon as any number is larger than its baseline. When a change makes a number smaller, the spec
prints the smaller number, and that change writes it into the baseline. That way an improvement
cannot quietly be lost later.

A number can also fall because less was measured: a PDF line not compared, a column not found, a
paragraph not broken. So the baseline also holds, under `measured`, how many PDF lines 5 compared,
how many columns 6 compared and how many body paragraphs 16 broke, per paper, and the check fails
when any of these is smaller than its baseline. It also fails when a rest is read before the page
has marked which build it is settled on and which is the newest, or when a landing is read from a
frame without that mark. A real-kit row is added only when the check is run with
`FEEL_ICML_KIT` set.

Each run writes its details to `test-results/feel/<paper>.json`. For each criterion and moment
it says where it happened, how many lines it counted on each page, and the first three of each
page by name (`kept` in `score.ts`), so that what is left on a late page is named and not only
counted. Lines that name no page, such as a caret or a paragraph, keep their first 12.
`FEEL_DEBUG=1` also writes every recorded frame and the first build's line map, look and PDF lines.

## Running it

```
CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=<image> pnpm exec playwright test tests/e2e/pages-feel.spec.ts --project=e2e
FEEL_ICML_KIT=/path/to/icml2027 ...   # adds the real kit's row
```

## Main's numbers

The first baseline is `main` at 2ed999f (9 December 2026), which has #569 (a settled two-column
paper stays on the PDF's lines).

| #   | article | twocol | icml2027-kit |
| --- | ------- | ------ | ------------ |
| 1   | 0       | 4      | 26           |
| 2   | 0       | 22     | 22           |
| 3   | 0       | 0      | 57           |
| 4   | 2       | 654    | 1221         |
| 5   | 77      | 439    | 2615         |
| 6   | 0       | 0      | 36           |
| 7   | 0       | 23     | 320          |
| 8   | 0       | 36     | 744          |
| 9   | 8       | 24     | 25           |
| 10  | 14      | 3      | 109          |
| 11  | 0       | 1      | 0            |
| 12  | 0       | 1      | 1            |
| 13  | 0       | 2      | 0            |
| 14  | 111     | 429    | 614          |
| 15  | 3       | 7      | 46           |
| 16  | 0       | 11     | 13           |
| 17  | 0       | 9      | 10           |

On `main` just before #569 (44aa903), eight of these numbers were higher. #569 brought them
down: article 10 from 131 to 14, 14 from 242 to 111 and 15 from 10 to 3; twocol 1 from 13 to 4,
10 from 695 to 3, 14 from 1031 to 429, 15 from 51 to 7 and 17 from 11 to 9.

The article and the two-column paper were each run ten times in a row (`--repeat-each=10`, two
workers, with other builds running on the machine). All 20 runs passed with the numbers above, and
each paper's builds were answered in the same order every time. Before the fixed order
(`answers.ts`), the two-column paper's 1 and 2 came out one lower in half of its runs.

### What the numbers show on main

The article (one column):

- **5.** On every rest, 11 lines are not where the PDF has them. The last line of a paragraph
  ends 2.2 to 3.8 pt short of the PDF's. Headings sit 1.4 to 4.2 pt off their baselines. Page
  numbers are 1.05 pt low.
- **9, 10.** While typing at a page's foot, the lines above the caret move by about 0.75 pt. When
  the typed words reach the next page, the lines after them jump by 13 to 15 pt.
- **14, 15.** Three of the six landings move or redraw lines outside the edited paragraph. After a
  sentence is deleted, 50 lines of page 1 are drawn anew; after the undos, 43 lines move by
  13.6 pt. A line that the page kept on one page while typing moves to another page when the build
  lands.

The two-column paper:

- **1, 2.** The list covers the line above it ("on while editing:") at rest and in every edit
  (2). While typing near it, its first item is drawn over that line (1). In one landing, the
  reference list is drawn over the last line before it (1, 2).
- **4.** In every moment, 26 to 30 lines have word spaces out of range. Most are the abstract's,
  whose spaces are 2.1 to 2.2 times the face's.
- **5, 8.** The running head ("Notes on Drawn Pages") is not drawn. The paragraph with the
  citation does not match the PDF, because the citation is drawn as its key.
- **7.** The citation is drawn as its key, "marlow2019", in every moment.
- **9, 10.** While typing, lines above the caret move by 6 to 14 pt (9). Below the caret, lines
  move by whole lines, except three headings, which move by 2.8, 7.9 and 33 pt (10).
- **11, 13.** A click right after the maths "8" at the end of a line puts the caret one line down,
  after "most.Here". The word typed there lands in the wrong place.
- **12, 13.** Enter in a paragraph draws the new paragraph 17.96 pt too close (over the line
  above it). Backspace then joins the lines, but the saved file has lost the line break between
  "most." and "Here", so it prints "most.Here".
- **14, 15.** Seven of the 11 landings move lines outside the edited paragraph: by 6 pt after
  typing at a column's foot, by 12 pt after a sentence is deleted, and by up to 16 pt (130 lines)
  after the title is retyped. Four landings move a line at a column's foot to another column.
- **16.** The page's line breaker breaks 11 of the 17 body paragraphs differently from TeX
  (`microtype` is on), so each of them rebreaks when the build lands.
- **17.** Nine of the 11 builds land in two steps: the new build's citations are drawn next to
  the old build's lines. Three parts of the page each ask for the build's line map on their own: the
  lines (`apps/web/lib/pages/settle.ts:351`), the citations (`printedfeed.ts:157`) and the
  pictures (`hardfeed.ts:102`). Each part is drawn when its own answer comes.

The ICML 2027 kit has the same kinds of problems, and more of them. While typing in its list,
the list's lines run 4.9 pt past their column (3). Its abstract has word spaces 2 to 3 times the
face's (4). Code, `\verb` and `\usepackage` lines are drawn as their LaTeX (7). The footnote
block, the running head and the code lines are not drawn where the PDF has them (5, 8). Columns
start on another line than the PDF's (6). Its pictures and citations are drawn at other moments
than its lines, so 10 of its 11 landings show two builds (17). The page's line breaker breaks 13
of its 21 body paragraphs differently from TeX (16).

On the kit, #569 brought 3, 5, 6, 8 and 10 down (5 from 4517 to 2615, 10 from 257 to 109), but
three numbers went up: 1 from 15 to 26, 9 from 4 to 25 and 14 from 474 to 614. Both kit runs used
this check, on `main` at 2ed999f, once with #569's five files set back to 44aa903. The largest
change: while typing in the list (edit 6), 15 lines above the caret move by 8 to 17 pt.

The kit's reference list, on page 6, was drawn blank: its runs were fitted to the PDF while their
block was out of sight, and were put off every sheet (`fitRuns`, nodes/hard.ts). The recorder also
read only the page's own lines, not the list's runs. With both fixed (BIB-FIT), the kit's 5 went
from 2615 to 2315 and its 8 from 744 to 444. On page 6 alone, 5 went from 336 to 36 (from 28 lines
to 3 at each of the 12 rests) and 8 from 312 to 12 (from 26 to 1). The list's lines that TeX hangs
1.6 to 1.7 pt past the column (a hyphen or a comma in the margin, from microtype) are drawn there,
and 3 counts a list's line only past where the PDF prints it.

What is left on page 6 is the same at all 12 rests, and none of it is in the reference list. In
the build's PDF the page starts with the end of the Impact Statement's quoted sample statement and
the paragraph after it, then the list.

- **5** (3 lines at each rest):
  - The running head, "Submission and Formatting Instructions for ICML 2027", is not drawn at all.
    Pages draws no running head on any page.
  - "specifically highlighted here.”", the last line of the quoted statement, is drawn 3.13 pt
    longer than the PDF's (the right edge may be off by 1.5 pt).
  - "be apparent if the paper is later flagged for ethics review.", the last line of the next
    paragraph, is drawn 2.00 pt longer.

  Both of these sit on the PDF's baseline and left edge. The PDF sets them at the face's own word
  space (2.49 pt in the kit's own PDF), and Pages draws them at its face's own space too, so the
  extra length is in the letters. A paragraph's full lines are fitted to the column, but its last
  line is drawn at its natural width (`pinnedLines` in `apps/web/lib/pages/settle.ts`).

- **8** (1 line at each rest): the same running head. Its words are nowhere on the sheet.

What Pages says (its status, its notes, the setup strip) was drawn on or over the sheet, and the
marks for things a PDF does not print were always shown, 30 px left of their block: on two columns,
over the ends of the left column's lines. QUIET-PAGE moved what Pages says to one indicator in the
toolbar's row, and shows a mark only on hover, focus or selection, in the gap between the columns.
Criteria 2 and 7 also count the status bar over the sheet, visible marks and strips. With that
counting, a historical comparison used `main` at `3b54b1c`. QUIET-PAGE measured article 7 from 1
to 0, twocol 2 from 30 to 22 and 7 from 31 to 23, and kit 2 from 38 to 12 and 7 from 498 to 320.
The kit's criterion 2 baseline was 22 at the time. QUIET-PAGE lowered it to 12.

After an undo or a redo the page shows the change (CARET-UNDO). The caret goes to the edit in
the file, and the window scrolls just enough to show it. The kit's edit 10 is four undos. Its
last undo restores the title.

In a historical CARET-UNDO run before #576 and #577, the fourth undo left page 1 in view. Main
at the time stayed on pages 2 and 3, where edit 9 had typed. For edit 10 the older run measured:

- 1 fell from 2 to 1, 14 from 166 to 147 and 15 from 18 to 12.
- 2 rose from 3 to 4 and 4 from 28 to 30.
- 5 rose from 192 to 194 and 8 from 36 to 39, both on page 5.

The recorder measures the sheets in view during typing and landing (1, 2, 4, 14 and 15) and
every sheet at rest (5 and 8). Pages more than two sheets below the window may use the quick
layout (`far.ts`). Those differences in coverage may account for the changes above. A comparison
at the same viewport is still pending. The combined changes need a fresh scorecard after
FEEL-CHECK lands, with any tighter baseline backed by that run.

### How long it takes

On this machine (4 cores, shared with other builds, load 5 to 11), with two workers:

- the article takes 1.5 to 2 minutes;
- the two-column paper takes 3 to 4 minutes;
- both together take about 4.5 minutes.

Most of an edit's time is its TeX build (5 to 10 s) and the one-at-a-time answers (15 to 20 s).
The ICML kit takes about 9 minutes, a minute and a half of it typing 55 words in its edit 2 until
they cross into the next column. It runs only where `FEEL_ICML_KIT` is set, so never in CI.
