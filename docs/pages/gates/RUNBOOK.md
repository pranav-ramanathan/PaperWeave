# How any agent runs a gate

A gate passes or holds on evidence: CI's numbers and a persona run, judged against a bar written
down before the run starts. Any agent with a shell, git, Docker and a headless browser
(Playwright) can run one. The coordinator needs no special model; `docs/pages/HANDOFF.md` says
which class of model suits each job. The steps below are G1's. The later gates reuse them with
their own bar and personas.

## Before the run

1. **Everything on the gate's list is on `main`.** For G1 that means every item in
   `docs/pages/HANDOFF.md`, "In flight". Record the `main` SHA the run will test.
2. **`main` is green on that SHA.** That means every required check (`check`, `sandbox`,
   `browser (1)`–`(3)`, `browser-dark`, `pages`, `sandbox-and-browser`), plus `pages-perf`,
   `timing` and `repeat`. The invariant suite (`tests/e2e/pages-invariants.spec.ts`) has no
   `fixme` that names a gate finding.
3. **The bar is written** in `docs/pages/gates/G<n>.md` before anyone tests. G1's bar: no blocker,
   and no typed text saved or shown somewhere other than where the user put it without saying so.
4. **The machine is quiet.**
   - No other agent runs browser tests.
   - At least 10 GB of disk is free (`df -h /`). The object store stops accepting writes below
     about 1% free.
   - `docker ps` shows postgres, the object store, mail and the grammar service as healthy.

## Set up the instance

5. Copy `persona-kit/env.example.sh` to a run folder outside the repo, fill in the secrets, then run
   `persona-kit/start-instance.sh` with the SHA, a free slot's ports and a fresh database name. It
   builds the web app, migrates, and starts sync, two build workers and `next start` with
   `PAGES=1`.
6. Check that web, sync and the mail catcher (localhost:8025) answer. Build one sample paper end to
   end before any persona starts.

## Run the personas

7. **Write the run sheet**, starting from the last one (`g1-run3/RUN-SHEET.md`). It covers:
   - what the app is and how to reach it;
   - what changed since the last run;
   - the gate's questions;
   - the house rules: suggestions only; change nothing outside your folder; localhost only;
     `@example.org` addresses only; report refusals, never work around them;
   - the report format.
8. **One agent per persona, in parallel, each in its own folder** with a copy of
   `persona-kit/kit.cjs`. `PW_BASE` and `PW_MAIL` set the URLs.
   - G1's six personas: `phd-student`, `mathematician`, `overleaf-power`, `keyboard-sr` (screen
     reader), `pi-reviewer` and `hostile-outsider`. Their last reports are in `g1-run3/`.
   - Keep the same personas from run to run, and give each one its previous report.
   - Each persona first re-checks every earlier finding (fixed / still there / changed), then
     works for 30–45 minutes as that person.
9. **Every claim about saved bytes** comes from Download Source plus a `diff`, never from what the
   page shows.
10. If an agent cannot write its report file, the coordinator saves it from the agent's final
    message.

## Decide and record

11. **Tally:**
    - re-check counts (fixed / still there / changed);
    - new findings by severity (blocker, major, minor, polish);
    - each persona's answers to the gate's questions.
12. **Judge against the written bar only.**
    - On a pass, majors and minors become tasks for the next milestone.
    - On a hold, each blocker becomes a fix task (`G<n>-F<k>`). Its done-test does what the tester
      did and diffs the file.
13. **Write the call** in `G<n>.md`:
    - the call and why;
    - the verdicts table and the re-check counts;
    - the fix tasks;
    - what is not blocking;
    - anything for the owner.

    Copy the reports into `gates/g<n>-run<k>/`, add a row to `docs/pages/ROADMAP.md`, and put it
    all in one PR.

14. **Stop rule.** If a run after the third still finds a new trust blocker, stop and hand the
    choice to the owner: narrow the milestone, or change the approach. Do not start another fix
    round on your own.
15. **Tear down:** stop the servers, drop the database, remove the worktree (see the end of
    `start-instance.sh`).

## The later gates

| Gate                                 | What it adds to the persona run                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| **G2** real one-column papers        | The fidelity suite on papers that use theorems, figures, tables, footnotes and the title block                     |
| **G3** together on the page          | Personas working in pairs at the same time                                                                         |
| **G4** two columns and other classes | The IEEEtran fidelity pass, plus the live-agreement bar moved from G1 (≥ 85% of live paragraphs break as TeX does) |
| **G5** Pages by default              | The owner tries it                                                                                                 |
