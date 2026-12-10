export const meta = {
  name: 'pdf-feel-wave-1-resume2',
  description:
    'Resume after the interrupt: line-fit, the PR the owner waits on to try Pages, finishes its last spec batch and opens its PR with auto-merge, then the advisor review, skeptic check, fixes',
  phases: [
    {
      title: 'Build',
      detail: 'coder builder resumes from its pushed head, opens the PR with auto-merge',
    },
    {
      title: 'Review',
      detail: 'the advisor reviews the PR against the plan and the feel criteria',
    },
    { title: 'Verify', detail: 'a coder skeptic tries to refute each blocker or should-fix' },
    {
      title: 'Fix',
      detail: 'upheld findings fixed on the branch, or in a follow-up PR if it merged',
    },
  ],
};

/* eslint-disable -- a Workflow-tool script kept as reference; the tool provides agent, parallel, pipeline and phase */
// The advisor's model (the frontier reasoning class), passed as args.advisorModel when run.
const ADVISOR_MODEL = args && args.advisorModel;
// The coder's model (the strong coder class) for builds, skeptics and fixes, passed as args.coderModel.
const CODER_MODEL = args && args.coderModel;

const S = '/tmp/claude-0/-home-user/9ccad506-fb98-50eb-93c3-2042155a9fb3/scratchpad';
const PLAN = `${S}/feel/advisor-plan.json`;
const TRAILERS = (args && args.trailers) || '<your commit trailers>';
const PR_END =
  '🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nhttps://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3';

const GOAL = `THE OWNER'S GOAL (their words, 9 Dec): "I just want the editing of the pdf to feel like I am editing the actual pdf. Focus and worry about nothing else; we can fix the performance later." Pages (apps/web/lib/pages, on by default) draws a LaTeX paper as its compiled PDF's pages and lets the person type in them. The owner's paper is ICML (the official ICML 2027 kit, read-only at ${S}/icml2027-upload/x; zip ${S}/feel/icml2027.zip). The advisor (a frontier reasoning model) measured main and wrote a plan: read ${PLAN} (the entry with "steps": its "definition" is the acceptance criteria 1-17, "acceptance" is the feel check, "steps" the work, "stopDoing" and "risks").`;

const RULES = (t) => `
Repo: /home/user/PaperWeave (GitHub pranav-ramanathan/PaperWeave). Read docs/pages/AGENT-RULES.md and follow it, with two owner decisions that override it for this work: performance budgets (pages.perf, timing) are recorded, not enforced ("we can fix the performance later"); and new structure is allowed where the step needs it.
Your worktree: /home/user/PaperWeave/.claude/worktrees/${t.name} on branch pages/${t.name} (it exists; if it is gone, git -C /home/user/PaperWeave worktree add .claude/worktrees/${t.name} origin/pages/${t.name} without -b, then git switch -C pages/${t.name} --track origin/pages/${t.name}, then pnpm install --frozen-lockfile --prefer-offline). Work only there.
Your test slot: ${t.slot} (web ${t.web}, sync ${t.sync}, database ${t.db}). Slots in use by others now: A printed-inline, C and E review fixers, D bib-fit follow-up, G quiet-page, H caret-undo, and B/F (paper-spacing F, line-fit B); never use another's. Reset your database before each browser run: docker exec infra-postgres-1 dropdb --if-exists -U paperweave ${t.db} && docker exec infra-postgres-1 createdb -U paperweave ${t.db}. Check ports with (echo > /dev/tcp/127.0.0.1/<port>) 2>/dev/null && echo busy.
A browser run: CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=${t.web} E2E_SYNC_PORT=${t.sync} DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${t.db} pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off --workers=1. Never build a TeX image. The machine has 4 cores and other builders: one spec run at a time from you; unit tests while you wait.
The ICML kits are NOT in the repo and must not be committed (no licence for redistribution; tests/e2e/pages-accept.spec.ts, ACCEPT_ICML_KIT). Real-kit runs read FEEL_ICML_KIT=${S}/icml2027-upload/x and are skipped when it is unset; CI runs checked-in fixtures in our own words.
The feel check (tests/e2e/pages-feel.spec.ts) runs before and after your change with FEEL_ICML_KIT set. Its numbers may only go down: commit lowered baselines, never raise one. pages-feel.baseline.json is changed by several PRs: whenever you merge main and the baseline conflicts or main's numbers moved, re-run the feel check on the merged head and record what it measures; if any measured number is above main's, find out why before opening the PR.
If you add a fixture: node fixtures/digest.mjs, and if it has front matter, update the count in packages/latex/src/parse.test.ts ("front matter is found where its commands start their lines"); the CI 'check' job fails otherwise (it did on #574).
Never put "icml" in product code. Test first; deterministic, no sleeps. Never loosen, skip or retry a test. Never a bare git stash. No rebase, amend or force-push once pushed; if main moves, merge it in. Push work in progress every 20-30 minutes.
Commit messages start "Pages ${t.id}: " in plain words and end with these two trailer lines:
${TRAILERS}
No model names anywhere in commits, code or the PR.
Before opening the PR: pnpm lint, pnpm typecheck, the unit tests of the packages you touched, the specs your change touches and pages-feel, all clean on the head you open it with.
Open the PR with gh api REST only (gh pr is refused): gh api repos/pranav-ramanathan/PaperWeave/pulls -f title='<title>' -f head=pages/${t.name} -f base=main -F body=@<file>. Not a draft. Then turn on auto-merge (the owner asked for it): gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/<n>/ccr/auto_merge -f merge_method=squash. The body in plain words: what the owner will notice, the cause (file:line), the fix, the evidence (each new test failing on main and passing; the feel numbers before and after; the specs run), what you did not check, what is left open. It ends with exactly:
${PR_END}
`;

const RESUMING = `RESUMING AFTER AN INTERRUPT (about 05:05 UTC, 10 Dec). Your step was stopped mid-way when the coordinating session was interrupted; nothing on disk was lost. Docker and the infra services are up; none of your dev servers, browser runs or background shells survive, every port is free, so start servers fresh on your slot. Read git log origin/main..HEAD and your scratch notes first; do not redo committed work; commit and push anything good that is uncommitted before anything else. The shared browser gate now lets two gated runs go at once (plus the ungated line-fit builder).
MAIN MOVED: #576 PAPER-SPACING merged at 03:54 (the paper's own space between paragraphs, lists, headings, displays; it touched prelude.ts, look.ts, styles.ts, sheets.ts, view.ts and lowered numbers in tests/e2e/pages-feel.baseline.json). Two guards came with it: (1) packages/latex/src/look.fixtures/*.json.gz keep the build's PWLOOK1 prelude line, so a change to prelude.ts must rewrite them (LOOK_FIXTURES=write SANDBOX=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex pnpm exec vitest run apps/workers/src/pagesjobs.sandbox.test.ts -t 'look fixture') and show only the prelude changed; (2) look.test.ts pins what learnLook makes per LOOK_VERSION (now 3): a change to what learnLook makes adds a digest under 4 and bumps LOOK_VERSION, as the test's comment says. After merging main, re-measure the feel check on the merged head: a number above main's baseline is a regression to find and fix, never a baseline to raise.`;

const BUILT = {
  type: 'object',
  properties: {
    pr: { type: 'integer' },
    branch: { type: 'string' },
    head: { type: 'string' },
    title: { type: 'string' },
    summary: {
      type: 'string',
      description: 'for the reviewer: what changed and why, with key files',
    },
    cause: { type: 'string', description: 'the cause as found, with file:line and the evidence' },
    failsOnMain: { type: 'string' },
    feelBefore: { type: 'string' },
    feelAfter: { type: 'string' },
    testsRun: { type: 'array', items: { type: 'string' } },
    notChecked: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'pr',
    'branch',
    'head',
    'title',
    'summary',
    'cause',
    'failsOnMain',
    'feelBefore',
    'feelAfter',
    'testsRun',
    'notChecked',
  ],
};
const FINDINGS = {
  type: 'object',
  properties: {
    verdict: { type: 'string' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          severity: { type: 'string', enum: ['blocker', 'should-fix', 'minor'] },
          file: { type: 'string' },
          line: { type: 'integer' },
          problem: { type: 'string' },
          proof: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['title', 'severity', 'file', 'problem', 'proof', 'fix'],
      },
    },
    nextAdvice: { type: 'string' },
  },
  required: ['verdict', 'findings', 'nextAdvice'],
};
const VERDICT = {
  type: 'object',
  properties: {
    refuted: { type: 'boolean' },
    reason: { type: 'string' },
    severity: { type: 'string', enum: ['blocker', 'should-fix', 'minor', 'not-a-problem'] },
  },
  required: ['refuted', 'reason', 'severity'],
};
const FIXED = {
  type: 'object',
  properties: {
    pr: { type: 'integer' },
    head: { type: 'string' },
    fixed: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          commit: { type: 'string' },
          test: { type: 'string' },
        },
        required: ['title', 'commit', 'test'],
      },
    },
    notFixed: {
      type: 'array',
      items: {
        type: 'object',
        properties: { title: { type: 'string' }, why: { type: 'string' } },
        required: ['title', 'why'],
      },
    },
  },
  required: ['pr', 'head', 'fixed', 'notFixed'],
};

const STEPS = [
  {
    name: 'line-fit',
    id: 'LINE-FIT',
    slot: 'B',
    web: 3200,
    sync: 4200,
    db: 'paperweave_b',
    task: `Your step is "line-fit" in ${PLAN}: stop crushing word spaces on TeX's lines when a build lands. Fit a TeX line to its width the way TeX did (spaces within 2/3 to 2x of the face's space) and take any glyph excess out of letters within a small bound; caret and ligatures checked.
WHERE YOU ARE: the branch pages/line-fit is at 66330a8 (pushed, clean; main merged including #576 PAPER-SPACING; since 77f7af7 you added: a line kept on TeX's lines though too wide ends at its column and a display at a page's foot stays there (944f3b5); a line the page's own breaker keeps too wide gives its spaces as far as the page ever let them (556d229) and you backed out its squeeze (61e9016); the feel numbers measured after merging main lowered (66330a8)). Your PR body is drafted at ${S}/line-fit/pr-body.md (05:03). Run 6 on slot B, on 66330a8: ${S}/line-fit/r6-lint.log; r6-batch2.log 45 passed, 1 skipped; r6-batch3.log was just starting (pages-onscreen, pages-pagebreaks, pages-reflow, ...) when stopped, so it is empty. Steps: (1) git fetch; if origin/main moved past what you merged, merge it in. (2) See which of run 6's checks finished on 66330a8 (lint, typecheck, unit tests, batch 1, batch 2) and run what is missing, and batch 3 again, on slot B, one at a time (you run without the gate: you are the priority). (3) Update the PR body with the results and open the PR with auto-merge. The owner is waiting on this PR alone now to try Pages: finish without detours, and put anything new you notice in the PR's 'left open' list.`,
  },
];

const results = await pipeline(
  STEPS,
  (t) =>
    agent(
      `${GOAL}\n${RULES(t)}\n${RESUMING}\n\n${t.task}\n\nReturn the PR you opened (with auto-merge on) and its evidence.`,
      { label: `build:${t.name}`, phase: 'Build', schema: BUILT, model: CODER_MODEL },
    ),
  async (built, t) => {
    if (!built || !built.pr) return { step: t.name, built };
    const review = await agent(
      `${GOAL}\n\nYou are the advisor (a frontier reasoning model), reviewing PR #${built.pr} (branch ${built.branch}) for the step "${t.name}" of your own plan. Read-only: do not edit, commit, push or comment on GitHub. Read the diff: git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave diff origin/main...origin/${built.branch} (if it has merged already, diff its merge commit). For unit tests use a throwaway worktree under ${S}/review-${t.name}/ (removed after); no browser runs.\nThe builder's report: ${JSON.stringify(built, null, 1)}\nJudge: does it do the step and move the owner closer to "feels like editing the actual PDF" by the criteria? Is the cause the real one? Does each new test fail on main for that cause? Regressions on papers it does not target (article papers, footnotes, floats, the one-column appendix pages, lists, one-column papers)? A feel or fidelity number made worse, or a baseline raised? "icml" in product code? Anything from your stopDoing list? Report only problems you can show.`,
      { label: `review:${t.name}`, phase: 'Review', schema: FINDINGS, model: ADVISOR_MODEL },
    );
    return { step: t.name, built, review };
  },
  async (r, t) => {
    if (!r || !r.review) return r;
    const serious = (r.review.findings || []).filter((f) => f.severity !== 'minor');
    const checked = await parallel(
      serious.map(
        (f) => () =>
          agent(
            `${GOAL}\n\nYou are a skeptic checking a review finding on PR #${r.built.pr} (branch ${r.built.branch}) in /home/user/PaperWeave. Read-only; a throwaway worktree under ${S}/skeptic-${t.name}/ for unit tests (removed after); no browser. The finding: ${JSON.stringify(f)}\nTry to REFUTE it: reproduce it from the code and re-run any test it cites. Refuted if false, not reproducible, behaviour main already had, or irrelevant to the goal. If unsure, refuted=true.`,
            {
              label: `verify:${t.name}:${(f.title || '').slice(0, 24)}`,
              phase: 'Verify',
              model: CODER_MODEL,
              schema: VERDICT,
            },
          ).then((v) => ({ ...f, verdict: v })),
      ),
    );
    const upheld = checked.filter(Boolean).filter((f) => f.verdict && !f.verdict.refuted);
    const minors = (r.review.findings || []).filter((f) => f.severity === 'minor');
    return {
      ...r,
      upheld,
      minors,
      refuted: checked
        .filter(Boolean)
        .filter((f) => !f.verdict || f.verdict.refuted)
        .map((f) => ({ title: f.title, reason: f.verdict && f.verdict.reason })),
    };
  },
  async (r, t) => {
    if (!r || !r.built || !((r.upheld || []).length || (r.minors || []).length)) return r;
    const fix = await agent(
      `${GOAL}\n${RULES(t)}\nYou continue PR #${r.built.pr} (branch pages/${t.name}, worktree /home/user/PaperWeave/.claude/worktrees/${t.name}; if it is gone, add it again from origin/pages/${t.name} without -b). First: git fetch, and check whether the PR has merged (gh api repos/pranav-ramanathan/PaperWeave/pulls/${r.built.pr} --jq .merged). If it has, make a new branch pages/${t.name}-review from origin/main in a new worktree .claude/worktrees/${t.name}-review and open a follow-up PR for the fixes (with auto-merge on). If not, push to the same branch.\nThe advisor's review, with a coder skeptic's check on each serious finding:\n${JSON.stringify({ upheld: r.upheld, minors: r.minors, advice: r.review.nextAdvice }, null, 1)}\nFix every upheld finding, and each minor where it is small, each with a test that fails without the fix first. Where you are sure a finding is wrong, give the proof instead. Add an "After review" section to the PR body (gh api -X PATCH .../pulls/<n> -F body=@<file>, keeping the ending lines).`,
      { label: `fix:${t.name}`, phase: 'Fix', schema: FIXED, model: CODER_MODEL },
    );
    return { ...r, fix };
  },
);
return results;
