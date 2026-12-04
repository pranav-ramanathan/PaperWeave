# Walkthrough: what a key costs in Pages

A key typed in Pages runs in one task of the page's main thread: ProseMirror reads the DOM, the
view lays the paper out again (`lay`, view.ts), the bridge writes the change to the shared text,
and everything that listens to that text runs before the task ends. The `timing` project holds
the longest task to 50 ms. On CI a key used 10 to 13 ms of CPU on an unsettled paper and 17 to
23 ms on a settled one, and up to 55 ms for the first keys; on a busy runner the clock reads more
than the CPU, and a key near the ceiling crossed it now and then.

This page explains each change that makes a key cheaper, why it is shaped the way it is, and what
would break if it changed. The numbers are CPU time per key from Chrome traces (`tdur`), taken on
CI's own runners by the measuring branch `wip/pages/key-cost-ci`.

## The pieces

| File                                                       | What changed                                                                                                            |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/web/app/projects/[id]/files/[fileId]/FileEditor.tsx` | The review's marks are placed only in an editor that is shown, and their places are decoded once.                       |
| `apps/web/app/next/editor.css`, `pages-view.css`           | No `:has()` with a descendant in it on the page's `<main>` or on the panes.                                             |
| `packages/latex/src/parse.ts`                              | `reparse` takes what the caller knows of where the edit is (`Unchanged`), and starts its comparison there.              |
| `packages/bridge/src/bridge.ts`                            | `unchangedOf` reads that from the Yjs change event; the bridge's observer passes it to `sync`, and `sync` to `reparse`. |
| `apps/web/lib/pages/anchors.ts`, `view.ts`                 | `settledFor`: `settledOf`'s answer for a block is kept while what it reads is the same.                                 |
| `apps/web/lib/pages/far.ts`                                | A step's budget counts everything the step does; a scroll of a box the view is not in is ignored.                       |
| `apps/web/app/projects/[id]/files/[fileId]/BuildPane.tsx`  | PDF.js is fetched and evaluated the first time the page is idle.                                                        |
| `apps/web/lib/note.ts`, `FileEditor.tsx` (`Note`)          | The toolbar's line of news is a store of its own, drawn by a component of its own.                                      |
| `apps/web/app/projects/[id]/files/[fileId]/Language.tsx`   | A check's findings are drawn 25 cards a frame.                                                                          |
| `tests/e2e/pages-typing.spec.ts`, `pages.spec.ts`          | The timing tests type once the paper's own look is in (`data-look=final`).                                              |

## 1. The review's marks (FileEditor.tsx)

**What it was.** Every change to the text queued `markThreads`: it decoded the base64 relative
position of both ends of every thread, proposal and checker finding, resolved each in Yjs, and
handed the ranges to the source editor and the visual editor. A long paper has hundreds of
checker findings. In a profile this was 5 to 7 ms of a key on the settled 30-page paper and 3 ms
on the timing tests' papers, most of it in `fromBase64` and `atob`.

**What it is now.** `remark` (the text's observer) places the marks only if an editor that draws
them is shown: the source editor when it is not parked, or the visual editor when its host is not
hidden (`marksShown`). In Pages neither is, so a key only sets `unmarked`. When an editor is shown
again, the marks are placed once, where the words stand then: the source by `parkSource` (which
already called `markThreads`), the visual editor by a `MutationObserver` on its host's `hidden`
attribute (`visualShown`). Decoded positions are kept in `decoded`, keyed by the encoded string;
each `markThreads` keeps only the ones it used, so the map does not grow with old findings.

**Why this shape.** The marks are drawn nowhere in Pages: the visual editor's `drawMarks` already
returns nothing while hidden, and the source editor is not dispatched to while parked. So placing
them at each key did work nobody saw. The count of open threads (`REVIEW_COUNT_EVENT`) does not
depend on where the text is; it is still sent by `onThreads` and `onProposals`, which call
`markThreads` directly, as do a new check (`onFindings`) and the assistant's `refreshMarks`.

**What would break.** If `remark` were left out entirely, the source would show the marks where
they were before the typing; `pages-marks.spec.ts` types before a finding in Pages and expects the
mark on the same word in Source. If `visualShown` were left out, the visual editor shown after
Pages would draw its marks from stale offsets (its `onShown` observer dispatches the marks it
has). If `decoded` kept every encoded string forever, it would grow with each check of a long
paper.

## 2. `:has()` on what holds the editors (CSS)

**What it was.** Two rules: `:root:has(.workspace)` (editor.css: the editor page is one screen
high) and `.panes[data-view='pages'] > [data-panel]:has(.build)` and its `:not()` (pages-view.css:
Pages hides the PDF pane). A `:has()` with a descendant in it is matched again, through the whole
element, when the DOM under it changes. The page's `<main>` and the text pane hold the Pages
galley, the hidden visual editor and the source editor, and every key changes the DOM there.
Chrome's selector stats put `:where([data-ui=next]):has(.workspace)` at 1.2 ms a match, about one
match a key.

**What it is now.** `:root.editor`: the editor's `<main>` has the class `editor`
(Workspace.tsx), and it is the one page with a workspace. The panes are known by their ids,
`#pane-pdf` and `#pane-text` (Panes.tsx gives them). A test in nextcss.test.ts compiles the sheet
and fails if a rule on the scope element or on a pane has a `:has()` that looks past its
children.

**What would break.** If Panes.tsx renamed its panel ids, Pages would show the PDF pane beside the
page again (pages-toggle.spec.ts checks the width and the hidden pane). If another page used the
class `editor` on its `<main>`, that page would be held to one screen.

## 3. The reparse starts where the change is (bridge.ts, parse.ts)

**What it was.** Two bridges listen to the file's text in Pages: the page's own and the hidden
visual editor's. At each key each one calls `reparse(prev, src)`, which found the edit by
comparing the old and the new text from each end, one character at a time. `src` comes from
`Y.Text.toString()`, a string built by concatenation. On the 170 KB perf paper this comparison
was about 1 ms of each reparse, and more than 15 ms for the first key of a page.

**What it is now.**

- `reparse(prev, src, known?)`. `known` is `{ same, tail }`: the first `same` and the last
  `tail` characters of the old and the new text are known to be equal. The two loops start at
  `same` and at `tail` (each clamped as before) instead of at 0, and run on until the first
  difference as before. Given a true lower bound, `p` and `s` come out the same as without it, so
  the result is the same blocks; everything after that line is unchanged.
- `unchangedOf(delta, before, after)` reads those bounds from a Yjs `YTextEvent.delta`: `same` is
  the first `retain`, and `tail` is what follows the end of the last `insert` or `delete` in the
  old text. It returns `null` when the delta is not of a text `before` long that became one
  `after` long, or when it inserts something that is not text; `sync` then compares the texts
  whole, as before.
- One character less at each end. When a change cuts an emoji's surrogate pair in two, Yjs turns
  each half into U+FFFD, including the half before the change, and the delta does not say so.
  The editors here never cut a pair (the bridge refuses such an edit), but another client can.
  The random-edits test found this; the emoji test holds it.
- The bridge's observer passes `unchangedOf(event.delta, model's src length, ytext.length)` to
  `sync`. `sync` and `visual.ts`'s first call still work with no argument.

**Why this shape.** The model's `src` is the text before each change: the observer runs after every
transaction that changes the text, and `sync` runs for each. So the delta describes exactly the
step from the model's text to the new one. The length check catches a model that is not of that
text. Keeping `reparse`'s own loops (only starting them later) means a bound that is too low costs
time, never correctness.

**What would break.** If the bounds were larger than the truth (for example without the one
character for the emoji case), `reparse` would not see a change at the edge of the edit, and the
model would disagree with the text: a block's source would be wrong. The tests in parse.test.ts
(random edits with random lower bounds give the same blocks as without) and bridge.test.ts (the
bounds are true for random multi-change transactions, an emoji cut in two, and a bridge kept in
step by events has the model a fresh parse gives) would fail.

## 4. A block's settled places, kept (anchors.ts `settledFor`)

**What it was.** On a settled paper `lay` called `settledOf` for every block at every key. For a
pinned block it builds a new array of anchors (one per line) and a new `Settled`; `unitOf` then
saw a new `at` and made a new paginator block. That is a few thousand small objects a key on a
30-page paper, each kept until the next key. On CI one key's task held a 170 ms collection.

**What it is now.** `settledFor(memo, node, parts, state, set)` returns the `Settled` it gave last
time for the block while everything `settledOf` reads is the same: each part's node, its lines
(the same array while its lines are cached), whether it is pinned, its pin, whether the build saw
it, the block itself for a box, and the frame, baseline and inset. Otherwise it calls `settledOf`
and keeps what it read. `NO_TEXT(f)` is the one setting object for blocks without text.

**What would break.** If a read input were left out of the comparison, a block whose pin changed
(a new build settled it) would keep its old places, and its lines would be drawn where the old
build put them. The unit test changes each input in turn and expects `settledOf`'s new answer.

## 5. far.ts: a step's budget is the whole step; other scrolls are ignored

**What it was.** A step that breaks estimated lines gave the line breaking all of `BUDGET_MS`
(8 ms), and the walk over every block, the decorations and the editor's update came on top:
steps of 10 to 22 ms, up to 41. The `scroll` listener hears every scroll in the document, and
each one read the layout and brought every slice before `near` up to date with no budget.

**What it is now.** `over` is a running estimate of how far a step went past what it gave the
breaking; the next step gives the breaking `max(1, BUDGET_MS - over)`. A step is timed to the end
of the microtasks it queued (`after`), so that what its DOM changes set off in the same task (the
workspace's mutation observer measures the panes) counts too. `scrolled` returns early when the
scroll's target is an element that does not contain the view's root (the PDF pane as a build's
pages are swapped in, a list in a panel); the document's own scroll and the panes the view is in
still bring slices up to date.

**What would break.** If the breaking were given 0, a step could break nothing and the page would
never finish (`lay` always breaks one block more than its budget, but only with a budget above
0); hence at least 1 ms. If `scrolled` ignored the editor's pane, a page scrolled to would be
painted from estimated lines. The unit tests drive `watchFar` on a stand-in page with a clock: the
steps' budgets fall until the whole step fits in `BUDGET_MS`, never below 1 ms, and a scroll of a
box elsewhere brings nothing up to date while the pane's and the page's do.

## 6. PDF.js when idle (BuildPane.tsx)

PDF.js is a 447 KB module. It was imported, and evaluated in one task, when the first PDF was
shown, which in Pages is often while the person types (the paper's first build landing). The
build pane now asks for it in `requestIdleCallback` once it is mounted, so it is in hand before the
first build. Nothing else changes: the three places that import it get the module already loaded.

## 7. The toolbar's line of news (note.ts)

**What it was.** `note` was state of `FileEditor`, so every message (Pages' switch says "Line
breaking: First fit.", the toolbar says why a tool did nothing) drew the whole editor again: its
toolbar, its panels. A message said in a key's handler is drawn in that task (React draws a
discrete event's update before the task ends). On CI that was half of the line breaker switch's
task: about 50 of 100 ms of CPU. The switch comes just before the timing tests' second pass.

**What it is now.** `noteStore()` holds the words and tells who listens when they change (and not
when the same words are said again); `Note` reads it with `useSyncExternalStore` and is the one
component drawn again. `setNote` is the store's `set`, the same function for the editor's life, so
every caller is unchanged.

**What would break.** Anything that read `note` as the editor's state would no longer see it: only
the toolbar's `Note` did.

## 8. The checker's findings, a slice a frame (Language.tsx)

**What it was.** A check's answer is drawn as a list of cards, one per finding, in the review
drawer (drawn even while the drawer is shut). On a long paper that is hundreds of cards, and React
put them in in one commit: 50 to 100 ms of one task on CI. The answer comes whenever the checker
answers, which in the timing tests was in the middle of the typing (CPU profiles of the timed
windows on CI, `SimpleWatcher::OnHandleReady` → React → `Language`).

**What it is now.** The list draws the first `CARDS_A_FRAME` (25) cards; each frame after a commit
adds 25 more, in a transition, until all are there. A card asked for (`useReviewFocus`) is drawn at
once with those before it. The cards, once all are drawn, are the ones drawn before.

**What would break.** A test or a person looking for a card in the first frames after a long
check might not find it yet; the cards arrive within a frame per 25. grammar.spec.ts passes.

## 9. The timing tests start once the look is in (tests)

The paper's own look arrives 20 to 30 s after the import, when the look job has read the first
build. Its arrival takes the view down and mounts it again in the new look (PagesView.ts): 50 to
80 ms of one task on CI, and then the new view's first scroll brings the screen's pages up to
date (25 to 60 ms, far.ts). It is not a key, but it landed in the TeX pass of pages-typing:323 and
in pages:466's window: the profiles put it in every one of 10 TeX passes. The two tests now wait
for `data-look="final"` (PagesView: the view is drawn in the look it keeps) before they type, as
pages-reflow waits on it to read the page at rest. Nothing about what they time or their ceilings
changes.

What would make this wrong: if the look could arrive more than once (a new look per build), the
tests would wait for the first only. Today a view learns the look once (`learn`).
