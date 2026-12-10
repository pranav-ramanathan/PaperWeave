## What you will notice

- **The caret is where you clicked.** In a paragraph you have just typed in, a click just before the first word of one of its lines puts the caret at the start of that line, and the next letter you type appears there. Before, the caret was drawn at the end of the line above, past its last space, at the column's right edge. The caret also stays put when the build lands and the paragraph is drawn again.
- **Undo shows you what it undid.** After Mod+Z or a redo, the caret goes to the change, the text has the keyboard, and the page scrolls to the change if it is out of sight (the least scroll, as for any caret). Before, an undo of something on page 3 while you looked at page 1 changed the text out of sight and left the caret where it was. Pressed in the title's field, it left the keyboard in that field.

## Cause

**Caret.**

- Where the browser may wrap a line by itself after its spaces, no element is put at the line's end (`apps/web/lib/pages/lines.ts:762`). That is so for a paragraph being typed in: its lines are the browser's until its build lands. Only a paragraph whose every row the build set gets its line-end elements (`pg-set`, `apps/web/lib/pages/view.ts:1151`).
- At such a wrap, one place in the text is two places on the screen: after the last space of the line above, and before the first letter of the line below. The editor writes a caret at that place as the first one (prosemirror-view's `selectionToDOM`, `domFromPos(pos, -1)`).
- A click before the first word of such a line ended up there. The page's own press handler (`beside`, `apps/web/lib/pages/view.ts:1831`) takes the place from the layout and dispatches the selection itself (`view.ts:1850`), and the editor writes it at the end of the line above.
- On `main`, the new test sees it: after the click the caret is drawn at x 1140.0, y 559.6 (the column's right edge, on the line above), while the line clicked starts at x 825.0, y 575.5.
- When the build lands, the paragraph is drawn again under the caret. Chrome then loses the selection, and prosemirror-view writes its own (`chromeKludge` in `updateStateInner`): after the element that ends the line above, a place with no box.

**Undo.**

- Undo and redo (`view.ts:1993` and `view.ts:1996`; in a field, `nodes/footnote.ts:120` with `features/hard.ts:47`) take a step of the history shared with the source view (Yjs, `PagesSource.undo`).
- The step reaches the view as a projection from the bridge (`packages/bridge/src/bridge.ts:436`). The projection sets no selection and asks for no scroll, so the view stays where it is and the keyboard stays wherever the key was pressed.

## Fix

- `keepSide` (`apps/web/lib/pages/selection.ts`) is a plugin mounted by the keys feature (`features/keys.ts`).
  - It hears each press on the document before the editor and the page do.
  - Take a press that has just put a collapsed caret at a place where the start of what follows is another text node. If the press was on that line, the caret is put before that line's first letter.
  - It is kept there while it stays at that place. Whenever the selection is written elsewhere and is not drawn on that line (at the end of the line above, or at a place with no box), it is put back, without the editor hearing of it as a new selection.
  - A key, another press or any selection set ends it, and a change of the text carries it along. It measures only after a press or while a caret is kept, never on each key.
- `showChange` (`selection.ts`) runs through the keys feature's `applied` hook.
  - While the history says it is taking a step (`undoing` or `redoing`), it collects what the step's transactions changed.
  - Once the step is over, the caret goes to the end of the change. A block the step changed whole (the title block, say) is selected whole.
  - The text takes the keyboard, unless the keyboard is in another editor outside the pages (the source view, which takes steps of the same history).
  - The editor's own scroll brings the change into view (`handleScrollToSelection`, then `revealCaret`, `view.ts:1351`: the least scroll that shows it).
- `PaperUndo` (`apps/web/lib/pages/paper.ts`, the history of a paper of several files) now says `undoing` and `redoing` while it takes a step, as Yjs's own `UndoManager` does.
- view.ts and lines.ts are unchanged.

## Evidence

All on slot H, on the branch merged with `main` at fa9984e (#574). "Main" below is the same head with `main`'s `features/keys.ts` (neither plugin mounted); nothing else of the change does anything without them.

**New tests:** `tests/e2e/pages-caret-undo.spec.ts`, three tests, at twice the pixel density, on the feel check's papers (fixtures/pages-feel, our own words).

CLICK_EVIDENCE

| test                                                                                 | main                                                       | this branch  |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------- | ------------ |
| a click just before the first word of a wrapped line puts the caret there            | fails: the caret at x 1140.0, the line at x 825.0          | CLICK_BRANCH |
| undo of a change on page 3, looked at from page 1, brings the change into the window | fails: the caret at y 2813, out of the window              | passes       |
| undo after retyping the title leaves the keyboard in the text, and shows each change | fails: the keyboard is in the title's field after the undo | passes       |

**Unit test:** `apps/web/lib/pages/selection.test.ts`, 7 tests. A step is shown once it is over, and once only for a step made of two changes. The caret goes after the change, and a block changed whole is selected whole. Typing and co-authors' changes move nothing. A step taken while the source view has the keyboard is left to it.

**The feel check** (`pages-feel.spec.ts`, with `FEEL_ICML_KIT`):

- article and twocol: every number as in the baseline, before and after.
- The ICML kit, before (main) and after (this branch):

|             | 1   | 2   | 4    | 5    | 8   | 14  | 15  | 17  | the rest        |
| ----------- | --- | --- | ---- | ---- | --- | --- | --- | --- | --------------- |
| main        | 26  | 22  | 1221 | 2315 | 444 | 614 | 46  | 10  | as the baseline |
| this branch | 25  | 23  | 1223 | 2317 | 447 | 595 | 40  | 9   | the same        |

Criterion 11 is 0 before and after on the kit, and 0 and 1 on the article and twocol, as before.

**Why four of the kit's numbers are higher.** All the differences are in edit 10, four undos. The last one puts the title back, so with this change the window ends on page 1, where on `main` it stayed on pages 2 and 3, where edit 9 typed. Nothing is drawn differently:

- While typing and landing, the check reads only the sheets in the window (`scripts/pages/feel/record.ts`, its head). So 2 (3 to 4: on page 1 the box of `dvips` commands covers its own lines) and 4 (28 to 30: page 1's abstract, not page 2's lines) count other lines, as 1, 14 and 15 do, which went down.
- At rest, the check reads every sheet. A page more than two pages below the window is drawn in the quick form until it is scrolled to (`apps/web/lib/pages/far.ts`, `NEAR_PAGES`). With the window on page 1, page 5 is such a page: 5 (192 to 194) and 8 (36 to 39) differ on page 5 only. Every other page has the same numbers.
- 17 came out one lower (edit 7) in this run and as the baseline in an earlier run with the change, so it is not lowered.

The baseline is lowered for the kit's 1 (26 to 25), 14 (614 to 595) and 15 (46 to 40), the same in both runs with the change. 2, 4, 5 and 8 are not raised, so with `FEEL_ICML_KIT` set the kit's check fails on them by 1, 2, 2 and 3. That needs the owner's decision; docs/pages-feel.md says so. CI does not run the kit.

**Also run, with the change:** SPECS_RUN. `pnpm lint`, `pnpm typecheck` and the web unit tests (UNIT_COUNT) are clean.

## Not checked

- Firefox and Safari: the browser tests run in Chromium only. How a caret at a wrap is drawn differs between browsers.
- A wrapped line that starts with something other than text (a citation, maths): the caret is kept only where the line starts with text.
- Touch.
- The whole `pages*.spec.ts` set: the specs near the change were run (above), not every one.

## Left open

- Down, Up, Home and End to the start of a line in a paragraph just typed in still draw the caret at the end of the line above. The keys put the caret through the editor, not with a press, and this change is only about presses.
- **Ctrl+End, then Down onto the reference list, on `fixtures/pages-bib/far`: the caret still leaves the window.** This happens on `main` and on this branch alike, with the same numbers. It is not the undo's cause, so it is not fixed here. The undo asked for no scroll. Here each key asks for one, and still nothing scrolls:
  - Ctrl+End (`textEdge`, `apps/web/lib/pages/keys.ts:409`, through `go`, `keys.ts:186`, with `scrollIntoView`) puts the caret in the last place of the text. That place is the paragraph of `\nocite{*}`, which prints nothing. The caret there has no box (0×0 at 0,0), and the window does not move.
  - Down from there selects the reference list whole (`arriveAt`, `apps/web/lib/pages/nodes/hardview.ts:1910`, with `scrollIntoView`). The list is drawn about 2950 px down, in a window 1000 px high, and the window does not move.
  - A probe logged every scroll of the pane. It saw no `scrollBy` for either key. For the second Up after them, a move the browser made itself, it saw the editor's reveal scroll (`handleScrollToSelection`, then `revealCaret`, `view.ts:1351`). So the scroll is asked for, but lost before the reveal scrolls. Where it is lost was not found in this step.
- Criterion 11 of the feel check does not count a click before a line's first character, nor an undo (its edit 10 is not a typed edit). So its numbers do not move with this change; the new tests are what check it.
- The kit's 2, 4, 5 and 8 (above): raising them is the owner's call.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3
