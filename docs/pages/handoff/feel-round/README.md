# Feel round: the workflow scripts and unsent PR bodies

These files go with [`../FEEL-ROUND.md`](../FEEL-ROUND.md). They are reference, not code that runs
in CI.

## `workflows/`

These are the Workflow-tool scripts the coordinator ran in this round. Each one runs one step's
pipeline: a coder build, then the advisor's read-only review, then coder skeptics on each blocker
or should-fix, then a coder fix. The `RULES` constant at the top of each is the builder brief.

| File                                        | What it ran                                                                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wave-1-feel-check-spacing-rest-linefit.js` | Wave 1: feel-check, paper-spacing, rest-in-step and line-fit.                                                                                              |
| `wave-2a-bibfit-printed-inline.js`          | bib-fit, then printed-inline.                                                                                                                              |
| `wave-2b-quiet-page-caret-undo.js`          | quiet-page and caret-undo.                                                                                                                                 |
| `reviews-569-573.js`                        | The advisor's reviews of the merged #569 and #573, the skeptics, and follow-up fixes.                                                                      |
| `example-continuation-after-restart.js`     | A continuation script written after a container restart. Each step gets a "RESUMING" note and a "WHERE YOU ARE" paragraph instead of resuming the old run. |

Before reusing one, change:

- **`S`** (the old session's scratch folder, `/tmp/claude-0/-home-user/9ccad506-…/scratchpad`) to
  yours, and the kit path to where you unzipped the kit.
- **`PLAN`.** The advisor's plan JSON is gone (it quoted the kit). Point the prompts that say
  "Your step is ... in ${PLAN}" at FEEL-ROUND.md instead: Part 3 for the criteria, Part 4 or 5 for
  the step.
- **`GATE`** to where you saved the gate script from FEEL-ROUND.md Part 7.
- **The TeX image.** Replace `pw-probe165-tex` with the tag you built, and delete "Never build a TeX
  image".
- **Stale lines in `RULES`.** Delete the disk figure ("about 3.5 GB free"; it is 9–11 GB) and
  "Slots A to F belong to other builders"; use the slots in FEEL-ROUND.md Part 7.
- **`PR_END`** ends with the old session's URL. Use your session's.
- **`args`.** Pass `{advisorModel, coderModel, trailers}`: the advisor's model, the coder's model,
  and your session's commit trailer lines. The review agents take `advisorModel`; the build,
  skeptic and fix agents take `coderModel`. Left unset, they run on the coordinator's own model.
- **The worktree line in `RULES`.** The three wave scripts and `reviews-569-573.js` tell the
  builder `git worktree add .claude/worktrees/<name> -b pages/<name> origin/main`. For a paused
  branch that makes a new branch from `main` without the branch's commits, and its push is
  refused. Use the continuation script's line instead (`worktree add ... origin/pages/<name>`,
  without `-b`; FEEL-ROUND.md Part 7, "Worktrees"). Keep `-b ... origin/main` only for a new
  branch, such as the line-fit follow-up.
- **AGENT-RULES exceptions.** After "Read docs/pages/AGENT-RULES.md and follow it" in `RULES`, add
  the four lines under FEEL-ROUND.md Part 7, "Where AGENT-RULES does not apply in this round", and
  "Pages specs skip themselves without PAGES=1". Without them a builder follows AGENT-RULES' Setup
  reading list and its "Before every push" set, and leaves root-cause fixes to the advisor's class.
- **The `RESUMING` note, the slot line in `RULES` and the "WHERE YOU ARE" notes** in the
  continuation script are stale. `RESUMING` names #576 as the latest merge and says nothing on disk
  was lost; the slot line is as it was at 05:05 UTC on 10 Dec. Write new ones from FEEL-ROUND.md
  Part 0, Part 4 and Part 7 ("Test slots").

At most two agents run at once per workflow. Run several workflows to run more builders at once.

## `pr-drafts/`

These are the PR bodies the paused builders had drafted, for the branches that have no PR yet.
Each is the draft as it was at the pause, so its numbers and "Left open" sections may be out of
date. Refresh them from a new run before opening the PR. Several still have placeholders to fill
(FEEL-ROUND.md Part 4 lists them per branch; `printed-inline.md` writes them in double braces).
Every draft ends with the old session's URL; replace it with yours. Their file:line references are from
db2442c, before #577 moved lines in `lines.ts`, `view.ts`, `settled.ts` and `pages-view.css`; check
each against the merged head.

## `probes.md`

The probe and the two replay scripts the builders wrote and never committed, with how to run them.
