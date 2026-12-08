# Pages: handing the coordinator's job to the next agent

_Kept current by the coordinator at each merge and each hourly check-in. Last updated: 8 December
2026, 17:00 UTC._

This is for whoever carries Pages on after the current coordinating agent stops (usage limit,
container gone, or a new session). Part 1 is the state of the work. Part 2 is how the job is done.
Part 3 is a prompt to paste into a new agent session.

Read these first, in this order: [`../HANDOFF.md`](../HANDOFF.md) (where Pages stands, in flight,
what next, decisions waiting on the owner), [`../AGENT-RULES.md`](../AGENT-RULES.md) (how every
agent works), [`../ROADMAP.md`](../ROADMAP.md) (milestones M1–M5 and gates G1–G5),
[`../tasks/tasks-remaining.md`](../tasks/tasks-remaining.md) and `tasks-remaining.json` (every task
with its done test), [`followups.md`](followups.md) (the running list of smaller findings).

## Part 1: the state of the work

### The owner's brief (standing, do not re-ask)

- Build all of M1–M4 from `ROADMAP.md`, in task-graph order, end to end, without coming back to the
  owner. Run the gates G1 run 4, G2, G3 and G4 **at the end**, once everything is in. Each gate is a
  persona run by [`../gates/RUNBOOK.md`](../gates/RUNBOOK.md) plus the fidelity suite, with the call
  written in `gates/G<n>.md`; a gate that finds blockers gets one fix round, then a re-check.
- Tests lean ("ponytail": the smallest complete change; fail fast, fix fast). Each feature or fix
  still has a test that fails before it and passes after.
- Every PR gets auto-merge once its diff and every changed test line are read.
- Failing checks that are not required are not a blocker (see "Merging" for the exceptions).
- **No caps on agents or open PRs** (owner, 8 December, 16:55). The machine still has 4 cores: keep
  each agent in its own test slot and on files no other agent is changing.
- The owner wants the work finished as soon as possible. The realistic estimate on 8 December was
  M2 and G2 by end of 9 December, M3, M4, G3 and G4 about 5–7 days after that.

### Merged on 8 December

#525 P20a, #526 P20 (title block drawn and typed in place), #527 BOX-FIT, #528 P30 (simple tables,
cells typed in place), #529 docs, #530 REVIEW-SELECT, #531 (REVIEW-SELECT's listener only on
read-only pages; #530 had slowed the page-3 edit window), #532 CLAIMS-SUBJECT, #533 FIELDOPEN-PARTS,
#534 F29-PERCENT, #535 docs.

### In flight (agents, branches, test slots)

| Task                      | Branch               | Slot | PR   | State                                                                                                                                                                          |
| ------------------------- | -------------------- | ---- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P15c-VIEW (notes at foot) | `pages/p15c-view`    | C    | #536 | Required checks green; `repeat` failed once in its own new spec (a note's lines broke differently, 1 of 5): the agent is root-causing. No auto-merge until that is understood. |
| P32 (theorems and proofs) | `pages/p32-theorems` | E    | #537 | CI running. Changes 8 existing specs: read every changed line. Needs `main` merged in after #536 (both edit `pages-unsupported.spec.ts`).                                      |
| SYNC-COPY                 | `pages/sync-copy`    | D    | —    | Agent started 16:55. The stale-copy log line shows in 4 of 6 `main` runs.                                                                                                      |
| F27-SQUEEZE and F27-FIELD | `pages/f27-squeeze`  | B    | —    | Agent started 16:55. Must report fidelity before and after.                                                                                                                    |
| CITE-AUX                  | `pages/cite-aux`     | A    | —    | Agent started 16:55. Reads labels from the build's `.aux`; must prove the PDF is byte-identical if the build is touched.                                                       |

If the agents are gone (a new session cannot resume them), each branch is on GitHub: read its last
commits and its PR (if any), then start a new agent on the same branch with the same brief and "your
branch already has these commits; continue from them".

### Next, in order (as agents free up)

1. HEADING-ATOM-FACE and CELL-SELECTALL, after #536 merges (they touch `view.ts`, `feature.ts`,
   `footnote.ts`).
2. The rest of M2: P52 (hand-written `thebibliography`), QUOTES, F24-NORM, F18-NUMBERS, F27-INDENT,
   LINEMAP-FOOTNOTE. Each has its done test in `tasks-remaining.json`.
3. G2-SUITE, then M3 in task-graph order (`tasks/edges.txt`), then M4.
4. Gates at the end: G1 run 4, G2, G3, G4.

**Not to start:** UI-SHOTS-OFF (needs a new `ci.yml` job: the owner's call); SEC-BUILD-READS and
SEC-SYNC-ROLE (owner decisions); anything in M5 or the Deferred list.

## Part 2: how the coordinator's job is done

### Environment

- Repository `/home/user/PaperWeave`, GitHub `pranav-ramanathan/PaperWeave`. GitHub is `gh api`
  REST only: `gh pr`, `gh issue` and GraphQL are refused. Auto-merge:
  `gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/N/ccr/auto_merge -f merge_method=squash`.
  Where GitHub says the PR is "clean" or "unstable" and refuses, merge at the verified head:
  `gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/N/merge -f merge_method=squash -f sha=SHA`.
  Check runs: `gh api "repos/pranav-ramanathan/PaperWeave/commits/SHA/check-runs?per_page=50"`.
  Job logs: `gh api repos/pranav-ramanathan/PaperWeave/actions/jobs/ID/logs`.
- Watch each PR with `subscribe_pr_activity`; CI results and merges then arrive as events. Keep one
  hourly safety-net check-in (a scheduled task bound to the session) that re-reads this file.
- **Test slots** (one per agent, never shared):

  | Slot | Web port | Sync port | Database       |
  | ---- | -------- | --------- | -------------- |
  | A    | 3100     | 4100      | `paperweave_a` |
  | B    | 3200     | 4200      | `paperweave_b` |
  | C    | 3300     | 4300      | `paperweave_c` |
  | D    | 3400     | 4400      | `paperweave_d` |
  | E    | 3500     | 4500      | `paperweave_e` |

  Reset a database: `docker exec infra-postgres-1 dropdb -U paperweave --if-exists X && docker exec infra-postgres-1 createdb -U paperweave X`.
  Run e2e: `CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=… E2E_SYNC_PORT=… DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/… pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off`.

- **Docker after a container restart:** `rm -f /var/run/docker/containerd/containerd.pid`, then
  `containerd --config /var/run/docker/containerd/containerd.toml &`, wait for "containerd
  successfully booted" in its log (the socket file exists before it serves), then
  `dockerd --containerd=/var/run/docker/containerd/containerd.sock &`, then
  `docker compose -f infra/compose.yaml up -d --wait`.
- New worktrees: `git worktree add -b pages/<task> .claude/worktrees/<task> origin/main`, then
  `pnpm install --frozen-lockfile --prefer-offline`. Remove a worktree when its PR merges. Never a
  bare `git stash`; use WIP commits. Never rewrite pushed history.

### Required checks and how to read CI

- **Required:** `check`, `sandbox`, `sandbox-and-browser`, `browser (1)`–`(3)`, `browser-dark`,
  `pages`. **Not required:** `pages-perf`, `timing`, `repeat`, `slow`, `tex-image`.
- Read a non-required check anyway when it concerns the PR's own change:
  - `repeat` runs the PR's own new or changed specs several times. A failure there in the PR's own
    test is a real race until shown otherwise (#526, #536).
  - `pages-perf` red was once the PR's own regression (#530; fixed by #531). Compare its numbers
    with `main`'s before calling a row "known".
- `pages-part` shards stop at the first failure (`--max-failures=1`): "interrupted" means stopped by
  another test's failure, not failed.
- A push cancels the previous head's run; the gate jobs then report "failure" for the cancelled
  parts. Only the current head's results count.
- New fixtures need their sha256 in `fixtures/digests.json` (`parse.test.ts` checks it), and may
  change counts asserted in `parse.test.ts`.

### Briefing an agent

Every agent gets a written brief with: the task id and its done test (from
`tasks-remaining.json`), where to start reading, what is already known, its own slot, which files
other agents are changing, the rules (AGENT-RULES.md; test first; lean local runs; never loosen,
skip, fixme, retry or widen a test; root causes, no sleeps; lint and typecheck before each push; WIP
pushes every 20–30 minutes; no `ci.yml` changes), the commit trailers, the PR rules (REST only,
non-draft, **the agent does not enable auto-merge**), and "stop when the required checks are green
on your head and `repeat` has no failure in your own tests; then report". Use the strongest coding
model available for coding and for root-causing.

Commit messages end with:

```
Co-Authored-By: <the model> <noreply@anthropic.com>
Claude-Session: <the session URL>
```

PR bodies end with "🤖 Generated with [Claude Code](https://claude.com/claude-code)", a blank line
and the session URL. GitHub comments end with "---" and "_Generated by [Claude Code](https://claude.ai/code)_".
No model names in commits, PR titles or bodies.

### Merging (the coordinator only)

1. Read the whole diff and every changed line of every existing test. A test may change only for a
   stated reason that keeps or strengthens what it checks. A loosened test is sent back (P20's
   ICML test was; the agent then fixed `blockrects.ts` instead).
2. Required checks green on the exact head SHA; `repeat` clean in the PR's own tests.
3. Enable auto-merge, or merge at the SHA where GitHub refuses.
4. After the merge: remove the worktree and local branch, update `HANDOFF.md` ("In flight",
   "What next") in the next docs PR, and update this file's Part 1.

### Lessons that cost time before

- Open a PR as soon as one fix works; let CI do the rest. Hours of stacked local fixes produced no
  PR on 7 December.
- Local runs differ from CI in fonts and hinting; trust CI where they differ, and find out why.
- Two agents in the same file mean merge conflicts; schedule tasks that touch different files.
- A container restart kills agents and servers: worktrees and pushed branches survive.

## Part 3: a prompt for the next coordinator

Paste this into a new Claude Code session on this repository:

> You are taking over as the coordinating agent for **Pages** in the PaperWeave repository
> (`pranav-ramanathan/PaperWeave`). Pages is the editable view that looks like the compiled PDF,
> behind the `PAGES=1` switch. The owner has asked for milestones M1–M4 of
> `docs/pages/ROADMAP.md` to be built end to end, in task-graph order, without coming back to them,
> and for the gates (G1 run 4, G2, G3, G4) to be run at the end, once everything is in.
>
> 1. Read, in order: `docs/pages/handoff/NEXT-COORDINATOR.md` (this handoff: state, how the job is
>    done, rules), `docs/pages/HANDOFF.md`, `docs/pages/AGENT-RULES.md`, `docs/pages/ROADMAP.md`,
>    `docs/pages/tasks/tasks-remaining.md` and `docs/pages/handoff/followups.md`.
> 2. Check the environment: Docker answers (`docker ps`; if not, use the recipe in the handoff),
>    `git fetch origin`, list open PRs (`gh api "repos/pranav-ramanathan/PaperWeave/pulls?state=open"`)
>    and the branches in the handoff's "In flight" table (`git log origin/<branch>`).
> 3. For each open PR: subscribe to its activity, read its CI on its current head, its diff and
>    every changed test line; merge it by the rules in "Merging" or send it back to an agent with
>    the exact failure.
> 4. For each in-flight branch without a running agent: start an agent on that branch with a brief
>    built from the handoff ("Briefing an agent"), the task's done test from
>    `tasks-remaining.json`, and "your branch already has these commits; continue from them".
> 5. Then keep every free test slot busy with the next tasks in "Next, in order", choosing tasks
>    that do not change the same files at the same time. No caps on agents or open PRs, but one
>    agent per slot.
> 6. Keep `docs/pages/HANDOFF.md` and Part 1 of `docs/pages/handoff/NEXT-COORDINATOR.md` current
>    (a small docs PR every few merges), and keep an hourly safety-net check-in that re-reads the
>    handoff after a restart.
> 7. When M2–M4 are in, run the gates by `docs/pages/gates/RUNBOOK.md`, write each call in
>    `docs/pages/gates/G<n>.md`, do one fix round per gate, and finish with one report to the owner
>    with the evidence for each gate.
>
> Never: change required checks or `.github/workflows/ci.yml` without the owner's yes; work on
> SEC-BUILD-READS, SEC-SYNC-ROLE, M5 or the Deferred list; loosen, skip or retry a test to get green;
> rewrite pushed history; use a bare `git stash`; include model names in commits or PRs; enable
> auto-merge without reading the diff and every changed test line.
