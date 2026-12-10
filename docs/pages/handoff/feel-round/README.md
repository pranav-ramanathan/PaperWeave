# Feel round: the workflow scripts and unsent PR bodies

These files go with [`../FEEL-ROUND.md`](../FEEL-ROUND.md). They are reference, not code that runs
in CI.

## `workflows/`

These are the Workflow-tool scripts the coordinator ran in this round. Each one runs one step's
pipeline: a coder build, then a read-only the advisor review, then coder skeptics on each blocker or
should-fix, then a coder fix. The `RULES` constant at the top of each is the builder brief.

| File                                        | What it ran                                                                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wave-1-feel-check-spacing-rest-linefit.js` | Wave 1: feel-check, paper-spacing, rest-in-step and line-fit.                                                                                              |
| `wave-2a-bibfit-printed-inline.js`          | bib-fit, then printed-inline.                                                                                                                              |
| `wave-2b-quiet-page-caret-undo.js`          | quiet-page and caret-undo.                                                                                                                                 |
| `reviews-569-573.js`                        | The advisor's reviews of the merged #569 and #573, the skeptics, and follow-up fixes.                                                                      |
| `example-continuation-after-restart.js`     | A continuation script written after a container restart. Each step gets a "RESUMING" note and a "WHERE YOU ARE" paragraph instead of resuming the old run. |

Before reusing one:

- **Paths.** They point at the old session's scratch folder
  (`/tmp/claude-0/-home-user/9ccad506-…/scratchpad`). Change `S` and the kit path to yours.
- **The "WHERE YOU ARE" notes are stale.** Write new ones from FEEL-ROUND.md Part 4.
- **Concurrency.** At most two agents run at once per workflow. Run several workflows to run more
  builders at once.

## `pr-drafts/`

These are the PR bodies the paused builders had drafted, for the branches that have no PR yet.
Each is the draft as it was at the pause, so its numbers and "Left open" sections may be out of
date. Refresh them from a new run before opening the PR. `feel-check-review.md` still has
placeholders to fill.
