export const meta = {
  name: 'pdf-feel-reviews-569-573',
  description:
    "the advisor's reviews of the two merged wave-1 PRs that never ran because of the restart (#569 rest-in-step, #573 feel-check); a coder skeptic checks each serious finding; upheld ones fixed in follow-up PRs from main, browser runs through the shared gate",
  phases: [
    {
      title: 'Review',
      detail: 'the advisor reviews the merged PR against the plan and the feel criteria',
    },
    { title: 'Verify', detail: 'a coder skeptic tries to refute each blocker or should-fix' },
    { title: 'Fix', detail: 'upheld findings fixed in a follow-up PR from main, with auto-merge' },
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
The machine has 4 cores and several builders. EVERY browser run of yours goes through the shared gate, which waits until no other gated run is going and the load is under 8: ${S}/browser-turn.sh env CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=${t.web} E2E_SYNC_PORT=${t.sync} DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${t.db} pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off --workers=1. Start it in the background (it may wait its turn) and wait on its output; keep each run to the specs you need; think, code and run unit tests while you wait. Never build a TeX image.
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

const RESUMING = `RESUMING AFTER A CONTAINER RESTART (about 00:58 UTC, 10 Dec). You are picking up your own step; an earlier builder did most of it and was stopped mid-way. Docker is back (all infra services healthy, the TeX image pw-probe165-tex present, the slot databases kept); every dev server, browser run and background shell is gone, so start servers fresh. Read your branch's own log (git log origin/main..HEAD) and your earlier scratch notes before doing anything; do not redo work that is committed. First, commit and push anything uncommitted that is good work (as WIP if unfinished).`;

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
    name: 'rest-in-step',
    id: 'REST-IN-STEP',
    pr: 569,
    slot: 'C',
    web: 3300,
    sync: 4300,
    db: 'paperweave_c',
  },
  {
    name: 'feel-check',
    id: 'FEEL-CHECK',
    pr: 573,
    slot: 'E',
    web: 3500,
    sync: 4500,
    db: 'paperweave_e',
  },
];

const results = await pipeline(
  STEPS,
  async (t) => {
    const review = await agent(
      `${GOAL}\n\nYou are the advisor (a frontier reasoning model), reviewing PR #${t.pr} (branch pages/${t.name}) for the step "${t.name}" of your own plan. It has merged already; its review was due before it merged but a container restart stopped it. Read-only: do not edit, commit, push or comment on GitHub. Read the PR body (the builder's report: gh api repos/pranav-ramanathan/PaperWeave/pulls/${t.pr} --jq .body) and its diff (gh api repos/pranav-ramanathan/PaperWeave/pulls/${t.pr} --jq .merge_commit_sha, then git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave show <sha>). Read what has merged since (git log <sha>..origin/main) so you do not report what a later PR already changed. For unit tests use a throwaway worktree under ${S}/review-${t.name}/ (removed after); no browser runs.\nJudge: did it do the step and move the owner closer to "feels like editing the actual PDF" by the criteria? Is the cause the real one? Does each new test fail on main for that cause? Regressions on papers it does not target (article papers, footnotes, floats, the one-column appendix pages, lists, one-column papers)? For the feel check: is anything it measures wrong, blind, or easy to game, so that a later PR could pass it while the page looks worse? "icml" in product code? Anything from your stopDoing list? Report only problems you can show, as they stand on main today.`,
      { label: `review:${t.name}`, phase: 'Review', schema: FINDINGS, model: ADVISOR_MODEL },
    );
    return { step: t.name, built: { pr: t.pr, branch: `pages/${t.name}` }, review };
  },
  async (r, t) => {
    if (!r || !r.review) return r;
    const serious = (r.review.findings || []).filter((f) => f.severity !== 'minor');
    const checked = await parallel(
      serious.map(
        (f) => () =>
          agent(
            `${GOAL}\n\nYou are a skeptic checking a review finding on the merged PR #${t.pr} (step ${t.name}) as it stands on origin/main in /home/user/PaperWeave. Read-only; a throwaway worktree under ${S}/skeptic-${t.name}/ from origin/main for unit tests (removed after); no browser. The finding: ${JSON.stringify(f)}\nTry to REFUTE it: reproduce it from the code on main and re-run any test it cites. Refuted if false, not reproducible, already changed on main by a later PR, or irrelevant to the goal. If unsure, refuted=true.`,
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
    if (!r || !r.review || !((r.upheld || []).length || (r.minors || []).length)) return r;
    const fix = await agent(
      `${GOAL}\n${RULES(t)}\nPR #${t.pr} (step ${t.name}) has merged, so ignore the "Your worktree" line above: make a new branch pages/${t.name}-review from origin/main in a new worktree (git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave worktree add .claude/worktrees/${t.name}-review -b pages/${t.name}-review origin/main, then pnpm install --frozen-lockfile --prefer-offline) and open a follow-up PR for the fixes (title starting "Pages ${t.id}, after review: ", with auto-merge on).\nThe advisor's review, with a coder skeptic's check on each serious finding:\n${JSON.stringify({ upheld: r.upheld, minors: r.minors, refuted: r.refuted, advice: r.review.nextAdvice }, null, 1)}\nFix every upheld finding, and each minor where it is small, each with a test that fails without the fix first. Where you are sure a finding is wrong, give the proof instead. Other builders are changing view.ts, lines.ts, settle.ts, the feel baseline, PagesView.ts and nodes/*: keep your change small, and merge main in before opening the PR. The PR body says what each fix is, with its evidence, and ends with exactly:\n${PR_END}`,
      { label: `fix:${t.name}`, phase: 'Fix', schema: FIXED, model: CODER_MODEL },
    );
    return { ...r, fix };
  },
);
return results;
