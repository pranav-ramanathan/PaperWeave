The feel check (#573) is meant to see what a person sees when they edit a paper in Pages. The review found four places where it did not, and two where a number could fall because less was looked at. This PR fixes all six. It changes what the check counts, not Pages, so some of main's numbers go up: Pages is the same, but the check now sees more of what is wrong with it.

## What the owner will notice

- CI now edits a third paper, `parts`. It is written in our own words and has the parts of an ICML paper that the two CI papers lacked: footnotes, a notice set as a footnote, a figure and a table at the top of a column, a lemma, a proof and a theorem, a small-caps heading, `\url` and `\verb`, a list set the way ICML sets lists, and a one-column appendix after `\onecolumn`. Until now, a change that broke any of these on the owner's paper passed CI.
- A line drawn in smaller letters than the PDF's, with its word spaces stretched to reach the PDF's right edge, now counts as not in place (5). On the ICML kit, this is the abstract: drawn at 9 pt against the PDF's 9.96 pt.
- A line that vanishes, a frame drawn blank, and a paragraph below the caret broken into other lines while typing now count (9, 10, 14).
- Pages' status bar over a line, a note held at the window's top, a mark in the margin and the box drawn round a title being typed in now count (2, 7).

## Causes and fixes

1. **No CI paper had the owner's parts.** `PAPERS` in `tests/e2e/pages-feel.spec.ts:490` had only `article` and `twocol`. The kit runs only where `FEEL_ICML_KIT` is set, which CI never does. Fix: `fixtures/pages-feel/parts/main.tex`, in twocol's style, with seven edits (in a paragraph with a footnote mark, at a column's foot over the footnotes until the words flow on under the figure, Enter and Backspace before the list, in a list item, in a lemma set in italic, in the one-column appendix, and undo).
2. **Letter size was not compared.** `scripts/pages/feel/rest.ts:198` compared a line's baseline and edges, but not its size. A line drawn smaller and spread out to the PDF's right edge passed. Fix: each PDF line has a `body` size (the size of most of its width, so a superscript does not count). A drawn line more than 3% larger or smaller counts in 5, and the message names both sizes.
3. **Lines that vanish, blank frames and paragraphs rebroken below the caret were counted nowhere.**
   - `typing` skipped every frame without a caret (`frames.ts:270`). A frame drawn blank has no caret, so it was skipped. Now such a frame is read against the caret's last place.
   - Below the caret, a line with no earlier match was skipped (`frames.ts:302`), and a line that vanished was never looked for. Now both are counted. A paragraph broken into other lines counts as many lines as the larger of its new and lost lines. A line drawn now that was on a sheet out of the window is found in the page at rest before the edit, so it does not count as new.
   - In `landing`, a line that vanished was not looked for (`frames.ts:405-445`), so a blank frame counted 0. Now it is. The lines the edit pushes past the last sheet in the window are not counted.
   - The landing's edited blocks were every block that changed between the last rest and the last held frame (`pages-feel.spec.ts:1027`, `editedBlocks`). A paragraph the page rebroke below the caret while typing was then counted as part of the edit. Now they are the blocks where the caret was when typing started and ended (`typedBlocks`). Undo still uses `editedBlocks`.
4. **The status bar, sticky and fixed elements, margin marks and focus rings were exempt.** `record.ts:225` skipped `.pages-bar` in the hit test, and `record.ts:710` skipped anything sticky or fixed. Marks and rings in the galley were never looked at. Fix: the same recorder change as the quiet-page work, line for line, so the two merge cleanly. `tests/e2e/pages-feel-recorder.spec.ts` checks the recorder on a page made by hand, with no server.

Minor ones:

- **m1: a repeated line on a far sheet counted as jumped (15).** `frames.ts:459` followed each landed line back to the held lines. At rest, the page has every sheet, so a line on sheet 6 with the same words as a held line on sheet 1 was paired with it. Fix: each held line is followed to the nearest landed line with its words.
- **m2: numbers could fall because less was measured.** Fix: the baseline now has `measured`, holding how many PDF lines 5 compared, how many columns 6 compared, and how many body paragraphs 16 broke, per paper. Fewer fails. Every rest must say which build it is settled on and which is newest, and every landing frame that draws lines must say which build they come from. Without these, 17 and the landing would count nothing.
- **6 on `parts`:** a column whose PDF starts with a figure or a table now starts under it, when the picture is drawn where the PDF has it (`rest.ts:206`). Without this, every rest of `parts` counted the right column as starting wrong because the figure's labels came first.

## Evidence

Each new unit test fails on main and passes here (`scripts/pages/feel/feel.test.ts`, 38 tests, run with main's `frames.ts`, `rest.ts` and `score.ts`):

TESTS_TABLE

The recorder spec, on main's `record.ts` and on this branch:

RECORDER_RESULT

The feel check, before (main at fa9984e, this PR's spec not applied) and after (this branch), each with the ICML kit (`FEEL_ICML_KIT`, on this machine):

FEEL_TABLE

WHY_ROSE

Specs run on this head: SPECS_RUN

`pnpm lint`, `pnpm typecheck`, `pnpm --filter @paperweave/latex test` and the feel unit tests are clean.

## Not checked

NOT_CHECKED

## Left open

LEFT_OPEN

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3
