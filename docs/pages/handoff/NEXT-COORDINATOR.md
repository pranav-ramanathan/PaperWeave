# Pages: handing the coordinator's job to the next agent

_Kept current by the coordinator at each merge and each hourly check-in. Last updated: 8 December
2026, 19:05 UTC._

This is for whoever carries Pages on after the current coordinating agent stops (usage limit,
container gone, or a new session). Part 1 is the state of the work. Part 2 is how the job is done.
Part 3 is a prompt to paste into a new agent session.

Read these first, in this order: [`../HANDOFF.md`](../HANDOFF.md) (where Pages stands, in flight,
what next, decisions waiting on the owner), [`../AGENT-RULES.md`](../AGENT-RULES.md) (how every
agent works), [`../ROADMAP.md`](../ROADMAP.md) (the old milestones; **replaced by the simplified plan below**),
[`../tasks/tasks-remaining.md`](../tasks/tasks-remaining.md) and `tasks-remaining.json` (**stale**:
several listed tasks are already merged, so check `main` before briefing any of them), [`followups.md`](followups.md) (the running list of smaller findings).

## Part 1: the state of the work

### The owner's brief (standing, do not re-ask)

**Simplified on 8 December, 17:10 UTC; this replaces "build M1–M4, gates at the end".** The owner
wants "a good, decent working product for any paper, ideally; it's fine if it's slow". They are
writing an ICML paper (two columns, often split into `\input` files).

The goal, in one sentence: **open any LaTeX paper (any class, one or two columns, one file or
many), edit it in Pages, never corrupt or lose a source byte, and see the real PDF.**

- Tests lean ("ponytail": the smallest complete change; fail fast, fix fast). Each feature or fix
  still has a test that fails before it and passes after.
- Every PR gets auto-merge once its diff and every changed test line are read.
- Failing checks that are not required are not a blocker (see "Merging" for the exceptions).
- **No caps on agents or open PRs.** The machine has 4 cores and runs at a load of about 10: only
  agents with a test slot run browser tests locally; the rest run unit tests and let CI run e2e.

### The whole remaining plan (five items)

1. **Finish what is in flight:** footnotes at the page foot (#536), theorems (#537), CITE-AUX's follow-ups
   (natbib labels and the rest; the first part merged as #510), and the stale-copy sync bug (SYNC-COPY, which
   protects the user's text).
2. **Two columns:** P15b-cols, once #536 merges (both change `packages/layout/src/paginate.ts`).
   Wide floats (`figure*`, `table*`) are drawn as their PDF pictures in their printed place: no
   float-placement engine.
3. **Several files:** P36-core (running), then P36a (after SYNC-COPY; both touch sync), then
   P36-view.
4. **Safety net (SAFETY-NET, running):** a paper Pages can't handle well opens in Source mode with
   the PDF, which works for every paper today, and says why in one line. Each condition (two
   columns, several files) is one line, removed when items 2 and 3 land.
5. **One acceptance check instead of all the gates (ACCEPT, running):** `tests/e2e/pages-accept.spec.ts`
   over every paper in `research/pdf-edit/corpus2/` (amsart, acmart two-column, article, two
   multi-file papers, article two-column) plus an ICML-style fixture: open in Pages, type in each
   section, build; the source bytes must equal the original plus exactly those insertions, and the
   build must succeed. Papers waiting on items 2 or 3 are expected failures with the missing piece
   named, so they flip to passing as those land. Then the owner tries it on their own paper.

**Dropped (do not start):** comments, suggestions and co-authors' carets (P38–P40, P34); paste
(P35); the accessibility pass (P44, P56a); the IEEE, acmart and amsart fidelity passes (P47–P49);
P08b; P11; G1-F13; speed budgets; the G1 run 4, G2, G3 and G4 persona gates; F27-SQUEEZE (a WIP
test commit is parked on `pages/f27-squeeze`); F27-INDENT (already fixed by #506; small gaps are in
the agent's report); HEADING-ATOM-FACE; CELL-SELECTALL; F18-NUMBERS; LINEMAP-FOOTNOTE; A11Y-WORDS;
UI-SHOTS-OFF. QUOTES (#504), F24-NORM (#512), P52 (#511) and the first part of CITE-AUX (#510)
were already merged.

### Merged on 8 December

#525 P20a, #526 P20 (title block drawn and typed in place), #527 BOX-FIT, #528 P30 (simple tables,
cells typed in place), #529 docs, #530 REVIEW-SELECT, #531 (REVIEW-SELECT's listener only on
read-only pages; #530 had slowed the page-3 edit window), #532 CLAIMS-SUBJECT, #533 FIELDOPEN-PARTS,
#534 F29-PERCENT, #535 docs, #538 and #539 this handoff, #540 P36-core (the paper as one document,
`packages/bridge/src/paper.ts`), #541 SAFETY-NET (`apps/web/lib/pages/opens.ts`), #536 P15c
(footnotes at the page foot), #542 CITE-AUX (natbib labels, several keys, notes), #544 SYNC-COPY (a
late unload no longer takes the open copy away; it could cut one person off from everyone's typing),
#545 (P15c's status said "caught up" before the notes were drawn from the build).

### What the acceptance check found (#546, run on main before #541)

Six of the seven papers take a typed word in every section with every source byte exact, and build:
amortized-evidence (amsart), iclr-main, lind-jepa (two columns, an algorithm `\input` in the body),
adenkf (`\input`s in the preamble), dawn-thermal (two columns) and the ICML-style fixture ("Matches
the PDF"). 75 words typed, none lost or misplaced. **Two columns do not break editing or saving**;
they cost fidelity ("Approximate"). The one failure is copied-perturbed (acmart): its sections are
all in `\input` files (needs P36-view) and the import picks XeLaTeX for it (ENGINE-PICK).

### In flight: stopped at 19:04 UTC by the weekly usage limit (resets 13 December, 01:00 UTC)

Every agent and workflow stopped at the limit. Their work is pushed (unfinished work as WIP commits).
After the reset, resume each agent with SendMessage if this session still exists; otherwise start a
new agent on the branch with its brief and "your branch already has these commits".

| Task                              | Branch (head)                           | Slot | PR   | State                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | --------------------------------------- | ---- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P32 (theorems and proofs)         | `pages/p32-theorems` (4047a0b)          | E    | #537 | Done: review blocker fixed, main merged in, auto-merge on. Merges when CI is green.                                                                                                                                                                                                                                              |
| CITE-AUX review follow-ups        | `pages/cite-aux-review` (0193bfc)       | A    | #547 | Done; auto-merge on.                                                                                                                                                                                                                                                                                                             |
| P36-view (several files)          | `pages/p36-view` (aeefaaa)              | H    | #543 | All checks green. Its review round (bytes, tests, scope) did not finish: run it, fix what it confirms, then auto-merge. Then delete the multi-file rule in `opens.ts` and flip copied-perturbed's expected failure.                                                                                                              |
| P15b-cols (two columns)           | `pages/p15b-cols` (c0a9c03 WIP)         | F    | —    | Being built; `tests/e2e/pages-columns.spec.ts` and the layout changes are WIP.                                                                                                                                                                                                                                                   |
| Two-column rule out of `opens.ts` | `pages/opens-two-columns` (a35b9d6 WIP) | B    | —    | The fix is one deletion plus its tests. The WIP holds copies of #546's files (merged since): merge main in and drop the copies. Evidence: #546's table.                                                                                                                                                                          |
| SYNC leave race                   | `pages/sync-leave-race` (3f16aba)       | D    | —    | A structural edit sent just before its author leaves reaches only the unloaded copy. Reproduced by #544's reviewers (`rv544-command-split-probe.patch` in the coordinator's scratchpad, and the fix idea: apply `done.update` to `documents.get(name)` too, or `catchUp`). Saved bytes are right; the open copy doesn't show it. |
| ENGINE-PICK                       | `pages/engine-pick` (5a239f1)           | G    | —    | acmart's own class loads unicode-math inside `\ifxetex`; the import counts it and picks XeLaTeX, and the build fails. The agent had committed its fix and was running tests: check, open the PR.                                                                                                                                 |
| ICML-REAL                         | `pages/icml-real` (1eb1b6d)             | A    | —    | The real ICML 2026 template (https://media.icml.cc/Conferences/ICML2026/Styles/icml2026.zip) as acceptance rows: as shipped, and split into `\input` files. Check its licence before committing the kit.                                                                                                                         |

The #537 review (4 lenses) confirmed only the blocker now fixed; 7 of its other findings were not
verified before the limit (LOOK_VERSION not bumped; `\emph` in an italic head; missing theorem
numbers; heads drawn as raw LaTeX with an optional argument; matchTheorems taking a body; proofs
ending in a display; matchTheorems' cost). See `wf_c5780e79-c4b` in the coordinator's session, or
review #537 again after it merges and fix what holds in a follow-up.

If the agents are gone (a new session cannot resume them), each branch is on GitHub: read its last
commits and its PR (if any), then start a new agent on the same branch with the same brief and "your
branch already has these commits; continue from them".

### Next, in order (as agents free up)

1. Merge #537, #546, #547 as CI goes green; then the two-column rule's removal; then #543 after its
   review; then P15b-cols.
2. As items 2 and 3 land, flip their expected failures in `pages-accept.spec.ts`.
3. When ACCEPT is green with no expected failures left, and the real ICML template rows pass, ask
   the owner to try their own paper.

**Not to start:** anything in "Dropped" above; SEC-BUILD-READS and SEC-SYNC-ROLE (owner decisions);
anything that changes required checks or `ci.yml`.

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
> behind the `PAGES=1` switch. The owner simplified the goal on 8 December: "a good, decent working
> product for any paper; fine if slow". Part 1 of the handoff lists the five items left; nothing
> else is in scope.
>
> 1. Read, in order: `docs/pages/handoff/NEXT-COORDINATOR.md` (this handoff: state, how the job is
>    done, rules), `docs/pages/HANDOFF.md`, `docs/pages/AGENT-RULES.md` and `docs/pages/handoff/followups.md`.
> 2. Check the environment: Docker answers (`docker ps`; if not, use the recipe in the handoff),
>    `git fetch origin`, list open PRs (`gh api "repos/pranav-ramanathan/PaperWeave/pulls?state=open"`)
>    and the branches in the handoff's "In flight" table (`git log origin/<branch>`).
> 3. For each open PR: subscribe to its activity, read its CI on its current head, its diff and
>    every changed test line; merge it by the rules in "Merging" or send it back to an agent with
>    the exact failure.
> 4. For each in-flight branch without a running agent: start an agent on that branch with a brief
>    built from the handoff ("Briefing an agent"), the task's done test, and "your branch already has these commits; continue from them".
> 5. Then keep every free test slot busy with the next tasks in "Next, in order", choosing tasks
>    that do not change the same files at the same time. No caps on agents or open PRs, but one
>    agent per slot.
> 6. Keep `docs/pages/HANDOFF.md` and Part 1 of `docs/pages/handoff/NEXT-COORDINATOR.md` current
>    (a small docs PR every few merges), and keep an hourly safety-net check-in that re-reads the
>    handoff after a restart.
> 7. When `pages-accept.spec.ts` passes with no expected failures left, tell the owner it is ready
>    to try on their own paper, with the per-paper table as evidence.
>
> Never: change required checks or `.github/workflows/ci.yml` without the owner's yes; work on
> SEC-BUILD-READS, SEC-SYNC-ROLE, M5, the Deferred list or anything Part 1 lists as dropped;
> brief a task from `tasks-remaining.json` without checking `main` for it first; loosen, skip or retry a test to get green;
> rewrite pushed history; use a bare `git stash`; include model names in commits or PRs; enable
> auto-merge without reading the diff and every changed test line.
