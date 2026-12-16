# Walkthrough: an honest status for Pages (G1-F7)

Pages has a status chip above the sheets. In the G1 persona run all five writing personas saw it
say "Matches the PDF" while the page was plainly not the PDF. This change makes the claim come from
what the page shows, makes Source and Pages read one answer about the PDF, and makes the chip and
the page's messages accessible and on screen.

## Why each lie happened

| What the personas saw                                                                                          | Cause                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Matches the PDF" over overlapping blocks, raw `\begin{lemma}` markers, clipped abstract, old `\E`, `--` for – | `statusOf` (settle.ts) looked only at the builds: latest build succeeded, not stale, page settled on it. It never looked at the page.                                                                                                                                                                                                                                 |
| "Your text is ahead of the PDF." after a reload with no edit, while Source said "up to date"                   | The settle feature called `changed()` on every transaction that changed the editor's document. After a reload the file's text arrives over the socket after Pages has mounted: that arrival was taken for an edit, and "ahead" stayed until a newer build, which never came because nothing had changed. Source read only the server's `stale`, so the two disagreed. |
| "ahead" after an edit the page refused (typing on a table)                                                     | The same: a transaction that changed the editor's document (the refused edit is drawn back) counted as an edit, though the shared text never changed.                                                                                                                                                                                                                 |
| The chip not read out                                                                                          | It was a `<p>` with no role; the comment said on purpose ("settling says nothing").                                                                                                                                                                                                                                                                                   |
| The refusal in a toolbar line scrolled off screen                                                              | Pages' `say` was FileEditor's `setNote`, which writes into the toolbar.                                                                                                                                                                                                                                                                                               |
| "Appears after the next build" under a theorem marker after a successful build                                 | The hard block's label only knew "no picture yet". A build that read the text as it is and drew no picture of it will not draw one next time either.                                                                                                                                                                                                                  |
| The PDF overlay said "Matches the PDF"                                                                         | `pdfSaid` worked it out from the builds alone, like `statusOf`.                                                                                                                                                                                                                                                                                                       |

## The pieces

### `apps/web/lib/pdfstate.ts`: one answer to "is the PDF the text?"

`pdfState(builds, edited)` is pure: `unknown`, `none`, `building`, `failed`, `ahead` or `current`.
Source's status (`buildStatus`, BuildPane), Pages' chip and the PDF overlay all go through it, so
they cannot disagree. There is a unit test that runs every combination through both Source's
words and Pages' words and checks that they agree.

The store counts the build pane's polls. "edited" is true while this person has edits the server
does not hold (`onTyping`, from `watchSaved`) and until the second poll after the text last
changed or the server last confirmed the edits. Why the second: the first poll after an edit may
have been sent before the edit reached the server, and would report `stale: false`. The second
was sent after it, so from then on the server's `stale` is right. What breaks if this changes:
with "first poll" a fast typist sees "Matches" flash between keys; with no local signal at all,
Pages says "Matches" for up to one poll interval (0.5 to 5 s) after every key.

What counts as a change: FileEditor observes the shared `Y.Text` and calls `textChanged()` only
once the file has arrived (`arrived`, set on the first sync). So the text arriving after a reload
is not a change, and a refused edit, which never touches the `Y.Text`, is not one either. Both
causes of the false "ahead" are gone because the signal is now the text itself, not the editor's
document.

The old rule ("ahead until a build with another id") had a further trap: an edit made while build
X was queued, which X then read, left "ahead" for ever because no newer build would be asked for.
Clearing on the server's `stale` instead avoids it.

### `apps/web/lib/pages/honest.ts`: the criterion

`pageStatus(facts)` is pure. In order:

1. Where the build is: `pdf` other than `current` gives "Not built yet.", "Building…", "The last
   build failed." or "Your text is ahead of the PDF.". A build that has waited longer than the
   build pane allows (`facts` sets `stuck` from buildstatus.ts `waitedTooLong`) gets the build
   pane's own sentence, `STUCK`: no build worker may be running, and Pages hides that pane.
2. "Building…" until the page is settled on the latest build and everything it takes from a
   build has caught up with it (`caughtUp`): the look, the pictures of hard blocks, the printed
   text of citations and commands, and a layout with no estimated lines (far.ts).
3. The reading layout is not pages: it says so.
4. Any part not drawn as in the PDF: "Approximate: N parts of this page aren't drawn as in the PDF."
   with "Show which". It is said only once everything has caught up, so it does not say "yet".
5. Otherwise "Matches the PDF".

`overlaps(rows)` takes the layout's rows (block, slice, top, height) in reading order and keeps,
per slice, the lowest bottom so far. A row of another block that starts more than a quarter of the
smaller row above that bottom is drawn over it. The quarter is there because a line box is taller
than its ink: TeX's baselines a fraction closer than the look's line height, or a heading's
estimated glue, are not overlaps anyone can see. It is O(rows), reads no DOM, and runs again
whenever the layout changes. What breaks if the share changes: at 0 every clean paper with a
heading is "Approximate"; at 1 an equation half over a paragraph passes.

### `features/settle.ts`: the facts

`facts(env, settled)` reads `pdfNow()`, the latest build, the settled build and the reading layout.
Only when the PDF is current and the page is settled on it does it look at the page (so typing
costs nothing here). It then walks the layout's blocks (`env.layout.placed(b)`, added in
view.ts):

- a block that takes no room (preamble, `\label`) is skipped;
- each row goes into the overlap check;
- a block `changed` since the build; a paragraph or list not on pinned lines (`pinned`); one not
  where the build set it (`fixed`, the paginator's `Place.fixed`);
- each feature's own word (`unlike`, a new optional hook of `MountedFeature`): a hard block with no
  picture or an older one (hardview.ts), a formula the renderer could not draw or drawn with a
  macro the text has redefined since the page was made (maths.ts), a citation, reference or
  command shown by its key or its LaTeX (cites.ts);
- a raw LaTeX block no feature draws (an `\end{definition}` marker): shown as written;
- TeX's ligatures the page draws as typed (`--`, ` `` `, `''`);
- the look: not the latest build's own look, or a poor one (the D7 note).

Headings and displays are not in a line map; they count as placed when unchanged since the build,
and the overlap check is what catches them being set in the wrong place.

The check runs at most once a frame, on every transaction, every poll, every look change and the
reading layout's switch.

### The status line and the bar

PagesView makes a bar once per frame (`.pages-bar`, sticky at the top of the pane) and keeps it
across redraws, so a view drawn again in a new look does not announce its status again. The
horizontal scroll that `.pages-view` had moved to an inner `.pages-scroll`: a box that scrolls
sideways is a scroll container, and would have held the sticky bar.

The chip is `role="status"`, `aria-live="polite"`, `aria-atomic`, and its text is written only
when it changes. "Show which" opens a list; each item puts the caret on the part and scrolls to it.

The page's messages (`source.say`: an edit refused, a field opened, the breaker switched) go into
`.pg-said` in the same bar, a polite live region, cleared when the text next changes.

### The PDF overlay

`pdfSaid` keeps its PDF-level words (no PDF, failed, ahead of this PDF), and where the PDF is
current it shows the chip's words (`pageSays`), never its own "Matches".

### Looks follow the builds

PagesView read the paper's look once. It now reads the look of every new build with a PDF.

Looks are compared by the paper's setup (`setupOf`): page, columns, margins, text block, type and
TeX's own numbers. The statistics that move with the text are left out: how much of the text is in
each font, and the measured space around headings. On the generated 30-page paper these moved from
one build to the next (a section's space above went from 34.4 to 33.8 pt). Comparing the derived
frame and styles, as a first version did, drew the view again after such builds, under the person
typing. pages-perf's "edit on page 3" then never saw its line added.

A look with the same setup is kept as the same object, so nothing is drawn again. A changed setup
draws the page again, as the first look always did. While a build's look is still being made, the
page keeps the look it has and the status says the build is on its way. The look is asked for until
it comes (settle.ts `untilMade`): every half second for the first minute, then further apart, at
most every 10 s, until the server answers with it or says there is none (404). The line map and the
printed text are asked for the same way (`againIn`). Asking used to end after a minute, and a
worker that made them later (it was not running yet, or had a queue) was not seen until a reload.
`lookShown` tells the status which build's look the view on screen is drawn in.

What breaks if this changes: comparing the statistics redraws the view after ordinary builds;
comparing less than the setup leaves a page drawn in a class or option the paper no longer has,
while the status says it matches.

### The hard block's label

"Appears after the next build." while a build may still draw the block; "Not drawn in Pages yet.
Press Enter to edit its LaTeX." once the latest build read the text as it is (`pdfNow() ===
'current'`) and its pictures are here without one for the block. G1-F8 will draw those blocks as
their PDF region.

## What would break

- Removing `textChanged`'s `arrived` guard: every reload says "ahead" again (test (d)).
- Calling `textChanged` from the editor's transactions instead of the `Y.Text`: a refused edit says
  "ahead" again (test (e)).
- Dropping a feature's `unlike`: its blocks stop counting, and the status says "Matches" over them
  (tests (a), (b)).
- Making `caughtUp` true too early: "Matches" flashes over the class's look, before the pictures or
  the citations of the build arrive.
