# Rules every agent follows on Pages

These rules kept `main` releasable through three gate rounds. Every agent brief should link this
file. A PR that breaks one of them is not merged.

## Setup

- GitHub: `pranav-ramanathan/PaperWeave`. Where GraphQL is refused, use `gh api` REST.
- Pages code lives in `apps/web/lib/pages/`, `packages/layout`, `packages/bridge` (byte-exact
  edits) and `packages/latex` (the line map).
- Read `docs/pages/HANDOFF.md` and the gate note (`docs/pages/gates/G1.md`) first. Then read the
  tester reports your task names, in `docs/pages/gates/g1-run<k>/`.

## Work

- **One task, one worktree, one PR.**
  - Make the worktree off `origin/main`: `git worktree add .claude/worktrees/<task> origin/main -b pages/<task>`.
  - Open one non-draft PR.
  - Scratch files go in a per-task folder outside the repo.
- **One test slot per agent:** its own web and sync ports and its own database (README,
  "Test slots").
  - Check both ports are free first.
  - Never touch another slot's servers, worktree or database.
  - When you stop servers, kill the node processes, not only the pnpm wrappers.
- **The shared Docker services** (`infra-*`: postgres, the object store, grammar, mail): start them
  if they are down. Never restart or reconfigure them.
- e2e environment: `CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=<image>`.
- **At most three agents run browser tests at once** on a 4-core machine. Unit-only work can run
  alongside them.
- **Push work in progress** every 20–30 minutes.

## Fixing

- **Cause first.** Write down why the bug happens before you change code. Back it with evidence: a
  log of the sequence, a profile, or a byte diff.
- **Test first.** Every fix has a test that fails on `main` and passes after it.
  - Use an e2e test where a person saw the bug, and a unit test where it can be isolated.
  - Anything about saved text diffs the saved file.
- **Never loosen a test.**
  - None of these, to get green: sleep, retry, skip, a wider tolerance, a longer time budget, or
    a new `fixme`.
  - Waits are on real conditions (`data-settled`, `atRest`, …).
  - A changed message is asserted exactly in its new form.
- **No new behaviour beyond the task** in gate-fix rounds. If a fix needs new structure, stop and
  ask.
- **Debugging and root-cause fixes** go to the frontier-reasoning class of model; all other coding
  goes to the strong-coder class (`HANDOFF.md`, "Which kind of model for which job").

## Before every push

- `pnpm lint`, `pnpm typecheck` and `pnpm test`.
- **The complete `pages*.spec.ts` set** on your slot with `--retries=0`, including
  `pages-invariants` and `pages.perf`, run to the end.
  - Report the full count in the PR ("167 of 167").
  - A stopped run does not count. Use `--workers=1` if the machine is slow.
- New specs with `--repeat-each=10` under load.
- `pages.perf` within budget.
- The fidelity numbers unchanged or better. Do not commit a regenerated `docs/pages-fidelity.md`
  unless it changed for your reason.
- **A failure you believe is not yours** must be shown failing on `main` on the same machine, and
  named as such in the PR.

## The PR

The body has four parts:

1. what the testers saw (quote them);
2. the cause;
3. what changed;
4. the evidence: the before and after test, and the numbers.

If another open task touches the same file, keep your change there minimal and name the lines.

## Merging (the coordinator)

- **Merge only when** every required check is green on the exact PR head and the PR is mergeable
  with no blockers. The head may be behind `main` to avoid rerunning checks after unrelated merges.
- **After merging**, check CI on the resulting `main` commit for integration failures. If failures
  caused by merging behind `main` recur, revisit the rule with the owner.
- **Re-runs:** at most one per job, and never one to wash out a real failure.
- **Read every changed test line before merging.** A removed or widened assertion needs a reason
  in the PR, or the PR goes back.
- **A new random failure on `main`** gets a root-cause fix in its own PR. Until then it blocks only
  the PRs it hits.
- **After a squash-merge,** remove the task's worktree and scratch at once. A full disk stopped
  the object store on 6 December 2026.
- **At most about four open PRs.**

## Final report from an agent

1. the cause of each finding;
2. what changed;
3. the PR number and head SHA;
4. the test results, in full counts;
5. anything left open;
6. any random failure seen that was not yours.
