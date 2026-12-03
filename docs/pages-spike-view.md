# Pages, spike 1: real text in slices inside prosemirror-view

Question: does `prosemirror-view` stay well-behaved when its text is broken into lines by widget decorations, justified by a word space per line, and shown as two-column pages by moving slices of one galley? This is risk R1 of the Pages design and the trick its section 4.2 rests on.

## Decision

**Go, with five changes to section 4.2.** None of the two ways back is needed. Every item of the pass list passes in Chromium once the changes are made; two of the changes replace a part of the design that does not work as written.

| #   | The design says                                                                           | What works instead                                                                                                                                                            | Why                                                                                                    |
| --- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | A paragraph split between columns: its later lines in an inline decoration with an offset | The paragraph's box is as wide as the text block; each line is set in to its column by a margin; the line end at the column's foot is a block whose margin moves the flow     | An inline with an offset breaks the caret and the selection's paint in Chromium (findings 1 and 2)     |
| 2   | A slice is `[top, bottom)`, of any length                                                 | Every slice is one column high in the galley. What makes a column hold less is room left in the galley                                                                        | A slice's offset is then a constant. Otherwise one short column moves every slice after it (finding 6) |
| 3   | A paragraph is `white-space: nowrap`; every line end is a `<br>` widget                   | `pre-wrap` on the paragraph, each line one element that does not wrap. A line that ends in a space needs no widget; a hyphenated one gets a hyphen and a `<wbr>`              | Find-in-page reads `<br>` as a new line; and the editor needs spaces kept (findings 4 and 5)           |
| 4   | Far blocks are drawn "in a cheap form" (later, as an optimisation)                        | Every block is told its height from the layout and has `content-visibility: auto`, from the start                                                                             | Without it a key on a 30-page paper costs 11 ms and misses 16 ms; with it 5 ms (finding 7)             |
| 5   | The view needs "nothing special" for the caret, arrows and the mouse                      | Four small handlers that ask the layout, not the browser: Up/Down at a column's edge, End, a press beside the text, and the line ends held while an input method is composing | Each is a place where the browser or the editor answers from the galley as laid out, not as shown      |

What this does not answer is listed under "Not tested". The largest gap: **only Chromium was measured.** Firefox and Safari need the same pass list before the first milestone ships, and findings 1 and 2 are Chromium's behaviour, so the other two may differ in either direction.

## What was built

`/spike/pages` (only where `SPIKE=1`, like `/spike`): 30 US Letter pages of generated text in IEEEtran's two-column shape (252 pt columns, 12 pt apart, 58 lines of 12 pt), in one `prosemirror-view` with a plain schema (paragraphs and headings). No bridge and no LaTeX: only the view is in question.

- `apps/web/lib/pages/spike/layout.ts`: a first-fit breaker with crude hyphenation, and a paginator. Pure.
- `apps/web/lib/pages/spike/view.ts`: the decorations, the slices, the four handlers, the timing.
- `tests/e2e/pages-spike.spec.ts`: the pass list, 12 tests.

The text is 306 blocks, 3,388 lines, 1,099 of them ending in a hyphen (a third, far more than a real paper: on purpose). 55 of the 59 column ends fall inside a paragraph. The DOM under the editor is 6,333 elements.

Switches in the address, used to measure what the browser does on its own: `?vertical=native`, `?mouse=native`, `?compose=free`, `?ends=hard`, `?far=now`, `?draw=all`, `?slices=off`, `?pages=N`.

Measured with Chromium 153.0.8010.12 (Playwright's headless build) and prosemirror-view 1.42.9, on a 4-core Xeon 2.1 GHz virtual machine that other jobs were using at the same time (load average 3 to 10), against a production build with the site's content security policy on.

## Pass list

`PAGES_SPIKE_STRICT=1 playwright test tests/e2e/pages-spike.spec.ts --project=e2e`: 12 passed.

| Item                                    | Result             | Measured                                                                                                                                                                                                                                                                            |
| --------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Forced line ends, a word space per line | pass               | 3,388 lines: every one starts at its column's left edge on its own row; every justified one ends within 0.016 px of the right edge. The DOM's text is the document's text                                                                                                           |
| Slices                                  | pass               | 60 slices on 30 sheets; pages 16 and 30, never on screen before, are drawn in both columns when scrolled to, and a click there lands on the line clicked                                                                                                                            |
| Caret at every line end and start       | pass               | By the editor's coordinates: all 3,388 lines. By the pixels the browser paints: 59 places in three paragraphs (ordinary, split between columns, split between pages), 0 misplaced. 206 more on page 1 in a one-off run, 0 misplaced                                                 |
| Left, Right, Home, End                  | pass               | 994 presses of Left and Right through a split paragraph: each moves one place, 0 wrong. Home and End on each of its lines land on that line's first and last place (End: handler, finding 3)                                                                                        |
| Up/Down across a column and a page      | pass               | With the handler: the next line in the text, within 8 px of the same distance from the column's edge, and back. Without it: fails (finding 3)                                                                                                                                       |
| Selection by mouse across the gutter    | pass               | A drag from column 1 to column 2 selects the text between; the paint is inside the two columns, none in the margins, none in the gutter beyond the space a line ends in                                                                                                             |
| Selection by Shift+arrows               | pass               | Shift+Right eight times over a column's foot: 8 places, painted at the foot of one column and the head of the next. Shift+Down over it keeps the anchor and the distance from the edge                                                                                              |
| Clicks                                  | pass               | 92 clicks on the lines of page 1: 0 on the wrong line. Five beside the text (after a short last line, gutter, both margins): right with the handler, 4 of 5 wrong without                                                                                                           |
| A composition next to a line end        | pass               | At a line's end, at a line's start, inside a word broken by a hyphen: one composition each (eight updates, then a commit), the text right, the paragraph re-broken after. Fails without the hold                                                                                    |
| Find-in-page                            | pass, with a limit | 60 of 60 phrases inside a line, 60 of 60 across a line end at a space, 60 of 60 across a hyphenated line end, 60 of 60 on the last page. 0 of 115 across the line ends that are still breaks, column ends among them (finding 4)                                                    |
| 200 keys, every key under 16 ms         | pass, see below    | Each key's own cost (least of five runs; two such measurements): median 4.9 and 5.8 ms, 95th 6.2 and 7.3 ms, worst 9.7 and 11.2 ms, 0 of 200 over 16 ms. The ten single runs on the busy machine: median 5.4 to 7.5 ms, worst 12.5 to 24.9 ms, 0 to 3 keys over (two runs had none) |
| The first way back (`?slices=off`)      | pass               | The same code with no slices is one right column; a key costs 3.2 ms there                                                                                                                                                                                                          |

**On the 16 ms.** A key is timed from `keydown` to the browser's layout being done after the editor has redrawn; painting is not in it (a trace puts paint, layerising and commit together at about 2 ms a key). The machine was shared, so a single run of 200 keys had up to three keys held up past 16 ms by other work, and two runs of the ten had none. The same 200 keys cost the same each time, so the least of five runs for each key is what the page needs for it: 9.7 ms at worst in one measurement, 11.2 ms in the other. Without `PAGES_SPIKE_STRICT` (as in CI) the test types the keys once and only guards against a gross regression. I read that as a pass, and as a number to measure again on a quiet machine, and on a slow laptop, before gate G1.

## Findings

### 1. The caret is kept inside its paragraph's box

Chromium paints the caret no further left or right than the box of the paragraph it is in. With the design as written (a split paragraph keeps a one-column box, its later lines moved by an inline offset), the caret on every moved line was painted at the edge of the wrong column: 17 px left of a line's start in the next column, and at the same place for the line's end. Up and down it was right.

A wider box with padding does not help (the limit is the content box). What works: the split paragraph's box is the whole text block wide, and each of its lines is set in to its own column. The box then overlaps the other column's text, so it takes no pointer events itself and only its lines do.

### 2. An inline moved up or down paints its selection wrongly

A selection inside a line that is moved vertically by `position: relative` is painted as a stripe from the line's shown place to the place it was laid out: a column high. Nothing can be done about it in CSS. So the lines of a split paragraph are not moved by an offset at all. The line end at the column's foot is a block inside the paragraph with a margin (minus one column's height to go to the head of the next column, plus the distance to the next sheet at a page's end), and the lines after it are laid out where they are shown. The paragraph's box keeps the height of its lines, so the galley's flow does not change. Caret, selection paint and hit-testing are then the browser's own, and right.

Blocks moved as a whole by a relative offset (the slices) have neither problem.

### 3. Where the browser answers from the galley, not from the page

- **Up and Down at a column's edge.** The browser goes to the right line but to its start, and from the last line of a page it skips a line. A handler takes the key when the next line is in another slice and finds the place from the layout. Inside a column the browser's own movement is kept, and is right.
- **`view.posAtCoords` is wrong for every line of a split paragraph.** It takes a point outside a paragraph's box to be before or after the paragraph. The spike has its own `posAtPoint`: sheet, column and line from the layout, then the letter from the text's boxes. `prosemirror-view` still uses its own in two places the spike did not replace: a click while a DOM change is pending, and where dragged text is dropped. The real view must replace both.
- **A press beside the text** (a margin, the gutter, after a short line) puts the caret in an unrelated paragraph, because the browser looks for the nearest text in the galley as it is laid out. A `mousedown` handler on the page places it from the layout. A drag that starts or ends beside the text is the same problem and is not handled in the spike: the real view should take the whole of mouse selection from the layout, as CodeMirror does.
- **End.** Where a line end is a widget, the browser's End puts the caret behind the line's last space, which is the next line's first place, and it is drawn there. A handler puts it before the space, where it is drawn at the line's end.
- **A line that ends inside a word has no caret place at its end.** The place after its last letter is the next line's start, and is drawn there. Left and Right pass it correctly; End on such a line goes to the next line's start. This is how soft hyphens behave in most editors, but it wants a decision.

### 4. Find-in-page and the kind of line end

Find-in-page reads a `<br>` as a new line, so with the design as written no phrase that runs over a line end can be found: 0 of 175 tried. With the paragraph `pre-wrap` and every line an element that does not wrap, the browser itself wraps at the one place it can, because two lines never fit one row. A line that ends in a space then needs no widget at all, and a hyphenated one gets a hyphen drawn by the style sheet (so it is in no text) and a `<wbr>`. 120 of 120 phrases across such line ends are found, with the match at the right place.

Still breaks, and so not found across: the line ends of a paragraph split between columns (its box is two columns wide, so two lines would fit a row), and a line followed by one short enough to fit beside it (mostly the line before a paragraph's last). In the spike 687 of the 3,122 line ends are of this kind (632 breaks and the 55 column ends). A filler after a short line would remove most of them; that is the real view's to do. The app's own find does not depend on any of this.

A plain `<wbr>` widget after a space, or an empty inline-block, restarts a composition begun at the line's start. Only the two shapes above passed.

### 5. `white-space`

The design's `nowrap` collapses spaces, and `prosemirror-view` needs them kept. `pre` (with `<br>`) or `pre-wrap` (finding 4) both work. The spaces a line ends in stay in the text: with `pre-wrap` they hang, in a split paragraph they stick out a few pixels into the gutter, which shows only as selection paint.

### 6. Slices of one length

In the spike a heading is kept with two lines after it, so a column can end early. Done as the design says (a shorter slice), that moves the top of every later slice whenever a line is added before it, so every later slice's rule is rewritten and the browser restyles the rest of the paper (the spike's text has 40 headings). Done as room in the galley (the heading sent on gets padding above), every slice starts a whole number of columns down and its rule is written once. Floats, footnotes and stretched glue can take their room the same way.

### 7. Cost of a key

Per key, least of four to six runs, 200 keys in a paragraph on page 1 of 30:

| Variant                                              | Median  | Worst   | Keys over 16 ms |
| ---------------------------------------------------- | ------- | ------- | --------------- |
| As built                                             | 5.1 ms  | 12.7 ms | 0               |
| Far blocks laid out and painted (`?draw=all`)        | 11.0 ms | 16.8 ms | 3               |
| Far pages brought up to date in the key (`?far=now`) | 5.3 ms  | 54.0 ms | 1               |
| `<br>` line ends (`?ends=hard`)                      | 5.0 ms  | 12.4 ms | 0               |
| No slices (`?slices=off`)                            | 3.2 ms  | 9.5 ms  | 0               |

- The cost grows with the size of the editable DOM, sliced or not: about 3 ms a key at 3 pages, 6 ms at 10 and 13 ms at 30 in single runs without `content-visibility`. Most of it is Chromium's own work on each change of the selection, not the editor's and not the decorations'. `content-visibility: auto` on every block that is not split, with its height set from the layout, halves it. Split paragraphs cannot have it (it clips what is outside the box), which is most of the 2 ms that slices cost over one column.
- A key that adds a line changes the decorations of two blocks in every later column. Done in the key, that is 54 ms on 30 pages. The spike does it in the key for the pages on screen and two on, and for the rest in steps between keys (two pages a step, 7.3 ms at worst), or at once when they are scrolled to.
- The state's own work (re-breaking one paragraph, paginating 306 blocks, mapping the decorations) is 0.4 ms a key.

### 8. Composition

With the paragraph re-broken on every change, a composition at a hyphenated line end restarts when a line end moves past the text being composed: the editor redraws that text, the input method starts again, and a stray letter is left in the document. Keeping the line ends where they are while composing (they move with the text; only the word spaces are worked out again) and re-breaking once after `compositionend` passes at all three places. The design's "freeze the lines above the caret" should say this too: while composing, freeze all of the paragraph's line ends.

## Not tested

- **Firefox and Safari.** Not installed here. The whole pass list, and findings 1 and 2 first.
- **Real input methods and screen readers.** The compositions were driven through the DevTools protocol (`Input.imeSetComposition`), which is the browser's own path but not a real IME. The accessibility tree was not looked at beyond: the text is in document order, the sheets and hyphens are `aria-hidden`.
- **Find-in-page itself.** A script cannot open it; `window.find` was used, which runs the same search.
- **Touch, drag and drop, copy and paste.**
- **Paint.** The 16 ms is to the end of layout. No dropped-frame count was taken.
- **Marks, atoms, maths, floats.** The schema is plain text. A line with an inline atom or a mark boundary at a line end is the first thing P17 should add to this spec.
- **A quiet machine.** See "On the 16 ms".

## For P17

1. Take `paginate`'s shape (slices of one length, `cross` with a jump per column end) and `decorate` from the spike as the model for `slices.ts` and `lines.ts`.
2. Take all pointer selection and the vertical keys from the layout (`posAtPoint`), and replace `posAtCoords` where `prosemirror-view` calls it.
3. Tell every block its height; `content-visibility: auto` on all but split paragraphs.
4. Keep `tests/e2e/pages-spike.spec.ts` passing against the real view's page, then delete the spike.
