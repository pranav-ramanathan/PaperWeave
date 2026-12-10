Follow-up to #569 (REST-IN-STEP), after the advisor's review. It fixes the two should-fix findings. The third finding was judged minor, and this PR does not fix it; the reasons are at the end.

## What the owner will notice

- **Deleting text next to a heading, a display or a picture.** Say you delete a sentence from the first paragraph under a heading, or from the paragraph just above a heading, a display or a picture. The text below now moves up at once, by the lines deleted, as TeX will set it. Since #569, the paragraph after the heading stayed where the build had put it. That left a hole the height of the deleted lines until the build landed, and then everything below jumped up.
- **Typing a line above a display.** When a paragraph grows by a line above a display, the display and the text under it now move down by that line. Since #569, the new line was squeezed into TeX's old room instead. The display lost the space around it and up to a third of its own height, and the text under it did not move. On a paper whose paragraph gap the page did not draw, a row could also be drawn over the row above it.
- **Everywhere else, lines below the caret move by whole lines or not at all.** The text below moves by the lines gained or lost, or by a whole line more where the page's glue above it is more than TeX's. It never moves by a fraction of a line.

## The cause

The cause is in `rejoins`, packages/layout/src/settled.ts:743-777 on main. Out of step after an edit, `rejoins` decides whether the walk goes back to the build's places.

1. **The hole (finding 1).** Whether the text got shorter was judged from the room left above the next block the build had placed. That judgement was switched off whenever a heading or a box sat among the blocks laid out since the edit (`known`, settled.ts:770). TeX's room around a heading or box is something the page only guesses at. With the judgement off, the walk always went back to the build's places, however many lines had been deleted.
2. **The squeeze (finding 2).** When the edited paragraph got taller, going back to the build's places went through `between` (settled.ts:776). `between` fits the blocks still waiting into TeX's old room. It lets the glue go, gives a display up to a third of its height (`fit`, :579), and accepts rows set a quarter of a row over the next placed row (`over`, :610). That squeezing was meant for a paper at rest, but it was also applied to a line that had just been typed.

Both come down to one missing fact: how many lines the build set the edited paragraph in. The page had that number in the paragraph's pin until the first key. The edit makes a new node, which has no pin, so the number was lost.

## The fix

**The view keeps the count** (apps/web/lib/pages/view.ts):

- It stores how many lines the build set the caret's paragraph in (`Ctx.carried`, from the pin before the first key).
- It hands the count on from key to key, for as long as the paragraph starts where it did (`Typing.from`). A split or a join does not hand it on.
- It passes the count to the paginator as `Block.built`.
- A settle on a newer build forgets the count, because that build may have seen some of the keys.

**`rejoins` uses the count** when it is known for every edited block since the walk went out of step (settled.ts, `rejoins` and the `Snap` it returns to `flow`):

- **The same number of lines:** back in the build's places, whatever room is left. This is unchanged.
- **More or fewer lines:** the next block the build proved is set by the lines gained or lost from its place (`by = grown`). Where what waits above it cannot be set as it is in that room, it goes as many whole lines further down as it needs. That happens where the page's glue above it is more than TeX's, or where the edited paragraph starts lower than TeX had it. Nothing is fitted into less room and nothing is set over anything. Where that place is the build's own, the walk is back in step. Otherwise the block is set there (`Place.set`), and the page builder goes on from it.
- **On a later slice** (the text typed has run on into it): whole lines from the build's place, as many as the page builder needs.

**Where the count is not known, nothing changes:** a paragraph TeX printed nothing for, a new paragraph, a split or a join, a co-author's edit. #569's room test still decides those.

The first version of this fix (32e6f4a) only stayed out of step after a known change. Everything after the edit was then laid out with the page's own glue, which is not TeX's around a heading, a list, the abstract, or at a column head under the title. On the merged head, the feel check caught it: lines below moved 5 to 33 pt on the two-column paper and 18 to 67 pt on the kit, by no whole number of lines (twocol criterion 10: 135 against main's 3; kit: 143 against 86). The whole-line rule (efc9c11) replaces it.

## Evidence

**Unit tests** (packages/layout/src/settled.test.ts, describe block 'a paragraph typed in, whose lines the build counted'):

- 12 tests. 11 of them fail with main's settled.ts.
- The 12th, 'a sentence deleted from a paragraph the page sets lower than TeX did', passes on main, because main keeps the build's places there. It fails on 32e6f4a, where `q` drifted 5 up. It guards the whole-line rule.
- Five of them fail on 32e6f4a's settled.ts.
- On this head: all 57 tests in the file pass, and 185 of 185 in packages/layout.

Places in rows of 10:

| Case                                                                      | This PR                            | Main                            |
| ------------------------------------------------------------------------- | ---------------------------------- | ------------------------------- |
| A sentence deleted from the first paragraph under a heading               | q@66, r@86 (closed up)             | q@86, r@106 (a hole of 20)      |
| Deleted from the paragraph above a heading                                | q@66, r@86                         | q@86, r@106                     |
| Deleted from the paragraph above a 30-high display                        | q@80, r@100                        | q@100, r@120                    |
| Deleted from the first paragraph under a picture                          | q@65, r@85                         | q@85, r@105                     |
| Deleted under a heading, 6 between paragraphs that the page does not draw | q@40, r@66, s@92 (each a line up)  | q@50, r@76, s@102               |
| Deleted from a paragraph the page sets 5 lower than TeX                   | q@77, r@97 (the build's places)    | the same                        |
| Edited, the same lines, with a large room left                            | q@56, r@84                         | q@40, r@60                      |
| A line typed above a 30-high display                                      | disp@45, q@80, r@100, no `room`    | disp@40, q@70, r@90             |
| A line typed above a 40-high display                                      | disp@55, q@100, no `room`          | disp@50, q@80 (in 30 of room)   |
| Grown 2 to 4 lines, 6 between paragraphs not drawn                        | q@72, r@98, s@124 (two lines down) | q and r overlap                 |
| A line typed above a heading whose page glue is 5 more than TeX's         | q@61, r@81 (two lines down)        | q@41 (the heading's glue taken) |
| Lines typed past the foot of the slice                                    | r@10, s@61, t@81 (whole lines)     | s squeezed back to 41           |

**Browser test** (tests/e2e/pages-settle.spec.ts, 'text deleted above a heading…'):

- Text is deleted above a heading. The paragraph under the heading goes up with it, with no hole.
- Every paragraph under the heading moves by a whole number of lines (within 2/3 px).
- RESULT_SETTLE

**The feel check with the ICML kit** (FEEL_ICML_KIT set), on db2442c (main) and on this head, slot C, through the gate:

FEEL_TABLE

**Specs run on this head:** SPECS

**Other checks:**

- `pnpm lint` and `pnpm typecheck`: clean.
- packages/layout: 185 of 185.
- apps/web/lib/pages: 539 of 540 under load. The one that failed, lines.test.ts 'frozen: typing at a paragraph's end…', timed out at 5 s with load 10. It passes alone (16 of 16), and this PR does not touch lines.ts.
- packages/layout's cache.bench.test.ts timed out the same way under load and passes alone.

## What I did not check

- **Undo and redo.** Undo makes a new node. If it starts where the old one did, the count is handed on. No test covers this.
- **An input method composing.** It goes through the same `typingOf` as a key. Not tested.
- **A paste of several paragraphs.** It splits the block, so the count is not handed on and #569's room test decides. Not tested in the browser.
- **Speed.** It was not measured beyond the feel check's own numbers, since budgets are recorded, not enforced. Out of step after a known change, each block the build proved is checked once more. When one has to move, its slice is laid out again from it.

## Left open

- **Where the count is not known, #569's room test still decides.** That covers:
  - a paragraph made by Enter or joined by Backspace;
  - a co-author's edit;
  - a paragraph TeX printed nothing for, or one the page cannot match line by line.

  There, a hole next to a heading or a box can still appear until the build lands.

- **A heading or a display waiting between the edit and the next proven block is set from above, with the page's glue.** Where that glue is not TeX's, the heading moves by other than whole lines, while the text under it moves by whole lines. One example is the twocol abstract, where "1 Introduction" moves 33 pt on main too.
- **The edited paragraph's own top still moves where the walk goes out of step at a column head under the title** (criterion 9). One example is "1.1 Preparing Papers" on twocol, which moves 5 pt. The same happens on main. Because of it, after a deletion there the text below stays where the build set it, a whole number of lines from TeX's place.
- **Finding 3 (plan part (b)) is not fixed.** The heading test ('a heading with less room than its line…', settled.test.ts) places p2 to p4 18, 12 and 6 below the PDF.
  - **Setting the heading inside TeX's room:** its line is 14 high and the room is 12, so it would be drawn over p1 or p2. That breaks criterion 1 (no two lines overlap), which the page keeps over being on the PDF.
  - **Marking a block TeX printed nothing for as built with 0 rows:** under this PR's rule, such a block would count as grown by its whole height and push the rest of the paper down. It helps only once the page also stops drawing what TeX did not print. That needs the line map to report such blocks, which is not a small change.
  - **The claim that paper-spacing changes this test:** this is not so. The test's inputs are fixed numbers, and paper-spacing (#576) did not touch settled.ts or settled.test.ts.
  - **Impact:** the case is not a regression from #569, and the owner's paper does not hit it.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3
