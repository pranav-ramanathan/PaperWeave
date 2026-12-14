# Pages roadmap: cut to what ships

**Decided 14 December 2026 by the owner.** The plan of 4 December (milestones M1 to M5, gates G1
to G6, 78 tasks) is cut to what is left to ship. Most of it is already on `main`:

- Pages is on by default, and the old visual view is offered to no one (#570, #571). `PAGES=0`
  stays only for that view's tests.
- Two-column papers open in Pages with each line in its PDF column (#554).
- M1's fixes, and M2's parts (lists, footnotes, title block, figures, tables, theorems, the
  reference list), are merged.
- Multi-file papers are one document in Pages (#540, #543).
- The 9–14 December "feels like editing the PDF" round fixed what was found on real two-column
  papers (#596 to #627).

## One gate: Ship

G2 to G6 are retired. One gate replaces them. Ship passes when all three hold:

1. **CI.** Every required check is green on `main`. `pages-perf` is optional and logged in
   [the deferred-tests log](handoff/DEFERRED-TESTS.md).
2. **A real paper.** On a fresh import of a real paper: typing, caret, selection, undo and redo,
   citations, maths, figures, tables, lists, paste, and saving all leave the saved source as
   typed, and undo restores it byte for byte. The 14 December run on the owner's ICML paper is
   the template (see its [round handoff](handoff/FEEL-ROUND.md)).
3. **The owner's look.** The owner opens their own paper on their Mac and signs off.

A fourth persona run is no longer required; run one only if the owner asks.

## Left before Ship

These are kept because they touch security, data loss or accessibility, which are never cut.

| Task            | Why it stays                                                                        |
| --------------- | ----------------------------------------------------------------------------------- |
| SEC-BUILD-READS | Owner decision: the build must not read absolute or `/proc` paths. Security.        |
| SEC-SYNC-ROLE   | Owner decision: put the role in the sync ticket; refuse writes with 4401. Security. |
| SYNC-COPY       | Root-cause the sync server's "copy that is not the open one". Possible lost edits.  |
| P44             | Accessibility pass: roles, names, announcements, keyboard walk.                     |

## Cut: built only when evidence asks for it

Each row says what brings it back. Nothing here is lost: the task's full entry stays in
[`tasks/tasks-remaining.json`](tasks/tasks-remaining.json).

| Tasks                                                                                                                                                                 | Bring back when                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| P35 (paste from Word and the web)                                                                                                                                     | A user pastes rich text and loses formatting they need. Plain-text paste works now.                                                   |
| P39a, P39b, P40a, P40b, P38                                                                                                                                           | Co-authors ask for comments, suggestions or carets on the page itself. The review drawer has comments and proposals now (#483, #530). |
| P37, P36a                                                                                                                                                             | A multi-file paper loses an edit or a deletion across files.                                                                          |
| P33, P34                                                                                                                                                              | A real paper's macros or source comments get in the way of editing.                                                                   |
| P47, P48a, P48b, P49, P50, P11, P08b                                                                                                                                  | A class other than the checked-in looks draws badly; the "approximate" note already says so honestly.                                 |
| G1-F13a, G1-F13b                                                                                                                                                      | Live line breaks visibly disagree with the settled page while typing.                                                                 |
| F27-FIELD, F27-SQUEEZE, CLAIMS-SUBJECT                                                                                                                                | Seen on a real paper.                                                                                                                 |
| Command-only paragraphs report "line ends could not be read" (the last 4 "Approximate" parts on the ICML template; branch `pages/unmapped-not-changed-2`, unfinished) | The note misleads a user, or the paragraph is drawn wrong.                                                                            |
| REVIEW-SPECS, UI-SHOTS-OFF, G2-SUITE, P53-SPECS-1, P53-SPECS-2                                                                                                        | A regression gets through that these would have caught.                                                                               |
| P54 (delete the old visual view)                                                                                                                                      | Its own tests are the last thing that needs it.                                                                                       |
| P56a, P46, P56b, P51, P42, P41, P57                                                                                                                                   | A user needs screen readers, input methods, XeLaTeX, page spelling, the Assistant on the page, or the docs.                           |

## What does not change

- The decisions D1 to D10 stand.
- Every random failure on `main` gets a root-cause fix, or a row in the deferred-tests log if it
  does not block a merge.
