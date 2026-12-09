# The feel check

The owner, 9 December 2026: "I just want the editing of the pdf to feel like I am editing the
actual pdf." This check measures that. It opens a paper in Pages, edits it the way a person does
(a click into the text, then the keyboard) and lets each edit's build land. While that happens it
writes down every line drawn on every frame. From those frames it counts the things a person would
see go wrong. Each count is a number on a scorecard, and 0 is the goal.

- The spec: `tests/e2e/pages-feel.spec.ts`. It runs in the pages CI job like the other
  `pages-*.spec.ts`.
- The counting: `scripts/pages/feel/`, with unit tests in `feel.test.ts`.
- The scorecard: `tests/e2e/pages-feel.baseline.json`.

## How it works

1. **Recording.** A small recorder runs inside the page (`record.ts`). On every animation frame,
   after the page has laid itself out and before the frame is painted, it reads each drawn line.
   For each line it notes the line's words, its sheet, its baseline, its left and right edges in
   PDF points, its word spaces, and whether anything covers or clips it. It also notes the caret
   and anything on a sheet that a PDF would not print. The page is never scrolled to look at it,
   and no screenshot is taken. When the frame looks the same as the one before, it is not kept.
2. **Builds.** Every request for a newer build (its PDF, line map, look and pictures) is held until
   that build has finished and the page has asked for it. Then the requests are answered one at a
   time, in the order the page asked, and the page is left to come to rest after each answer. That
   is how a slow network answers them. So the frames just before the build lands, and every step
   of the landing, are recorded the same way on every run and on any machine. (A local server
   answers them all at once, in any order, and what the page draws in between then changes from
   run to run.)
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
- **icml2027-kit**: the official ICML 2027 kit. It runs only when `FEEL_ICML_KIT` names a folder
  that holds `example_paper.tex` and its files. The kit is not in the repo, because it carries no
  licence that lets us redistribute it.

## The edits

Each edit is made at a fixed place in the text, so a number means the same thing on every run.

| edit | what the person does                                                                                                           | papers      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| 1    | clicks inside a sentence and types a word                                                                                      | all         |
| 2    | types at the end of a paragraph near a column's foot until the words run into the next column (or page), then three words more | all         |
| 2f1  | the same at the foot of page 1's right column, until the words reach page 2                                                    | twocol, kit |
| 3    | selects a sentence (a click, then a shift-click) and deletes it                                                                | all         |
| 4    | presses Enter inside a paragraph, then Backspace                                                                               | all         |
| 5    | adds a sentence to the abstract                                                                                                | twocol, kit |
| 6    | adds words to a list item                                                                                                      | twocol, kit |
| 7    | double-clicks a heading's word and types another                                                                               | all         |
| 8    | retypes the title so that it fits on one line                                                                                  | twocol, kit |
| 9    | types after a citation, then after inline maths                                                                                | twocol, kit |
| 10   | presses undo four times                                                                                                        | all         |

## The numbers

Every number counts something a person would see. A moment is one of these: the paper at rest,
the typing of one edit, or one build landing. Where a number is counted frame by frame, each
moment adds its worst frame, and the paper's number is the sum over all its moments.

| #   | counts                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | lines drawn into each other (their type overlaps by more than 0.5 pt), or text drawn over another block's picture                           |
| 2   | lines with something on top of them, or clipped                                                                                             |
| 3   | lines that end more than 1.5 pt past their column, or that start in the gutter                                                              |
| 4   | lines whose word spaces are under 2/3 or over twice the face's own space                                                                    |
| 5   | PDF lines that are not drawn within 0.5 pt of the PDF (baseline and left edge; 1.5 pt for the right edge), counted at rest after every edit |
| 6   | columns that start with a different line than the PDF's, at rest                                                                            |
| 7   | things on a sheet that a PDF does not print: LaTeX drawn as text, a citation drawn as its key, a note, a chip or a mark                     |
| 8   | PDF lines whose words are nowhere on the sheet, at rest                                                                                     |
| 9   | lines above the caret that move or break anew while typing (the worst frame of each edit)                                                   |
| 10  | lines below the caret that move by something other than whole lines while typing                                                            |
| 11  | places where the caret was not at the character just typed (or just clicked after), or was out of the window                                |
| 12  | new paragraphs (Enter) whose gap from the one before is more than 0.5 pt off the paper's                                                    |
| 13  | edits whose saved file is not exactly the edit                                                                                              |
| 14  | lines outside the edited blocks that move when the build lands                                                                              |
| 15  | lines that end up in another column or on another page when the build lands                                                                 |
| 16  | body paragraphs that the page's line breaker breaks differently from TeX (they rebreak when the build lands)                                |
| 17  | edits whose landing shows two builds at once (for example, new lines next to the old citations)                                             |

## The scorecard

`tests/e2e/pages-feel.baseline.json` holds one number per criterion per paper. The check fails as
soon as any number is larger than its baseline. When a change makes a number smaller, the spec
prints the smaller number, and that change writes it into the baseline. That way an improvement
cannot quietly be lost later. A real-kit row is added only when the check is run with
`FEEL_ICML_KIT` set.

Each run writes its details to `test-results/feel/<paper>.json`: for each criterion, where it
happened and which lines were involved. `FEEL_DEBUG=1` also writes every recorded frame and the
first build's line map and look.

## Running it

```
CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=<image> pnpm exec playwright test tests/e2e/pages-feel.spec.ts --project=e2e
FEEL_ICML_KIT=/path/to/icml2027 ...   # adds the real kit's row
```

BASELINE_NOTES
