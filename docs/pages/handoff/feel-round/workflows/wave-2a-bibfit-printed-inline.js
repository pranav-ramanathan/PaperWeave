export const meta = {
  name: 'pdf-feel-wave-2a',
  description:
    "Two of the advisor's wave-2 steps that depend on nothing in wave 1, started early so the owner can try sooner: the reference list drawn (bib-fit) and commands and citations drawn as printed (printed-inline, includes the owner's sheet-3 overlap); built test-first one at a time, the advisor review, skeptic check, fixes",
  phases: [
    {
      title: 'Build',
      detail:
        'one coder builder at a time (machine cap), own worktree and slot, PR with auto-merge',
    },
    {
      title: 'Review',
      detail: 'the advisor reviews the PR against its plan and the feel criteria',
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

const GOAL = `THE OWNER'S GOAL (their words, 9 Dec): "I just want the editing of the pdf to feel like I am editing the actual pdf. Focus and worry about nothing else; we can fix the performance later." Pages (apps/web/lib/pages; on by default since #570, PAGES=0 only keeps the old view for its tests) draws a LaTeX paper as its compiled PDF's pages and lets the person type in them. The owner's paper is ICML (the official ICML 2027 kit, read-only at ${S}/icml2027-upload/x; zip ${S}/feel/icml2027.zip). The advisor (a frontier reasoning model) measured main and wrote a plan: read ${PLAN} (the entry with "steps": its "definition" is the acceptance criteria 1-17, "acceptance" is the feel check, "steps" the work, "stopDoing" and "risks"; the entry with "breakers" is the measurement it used, with screenshots under ${S}/feel/shots/). Merged so far from it: #569 rest-in-step (settled pages on TeX's lines) and #573 feel-check (tests/e2e/pages-feel.spec.ts, its baseline tests/e2e/pages-feel.baseline.json and docs/pages-feel.md). Still being built in parallel by others: paper-spacing (owns packages/latex/src/prelude.ts, look.ts, apps/web/lib/pages/styles.ts, sheets.ts, view.ts) and line-fit (owns apps/web/lib/pages/lines.ts, settle.ts, apps/web/app/next/pages-view.css).`;

const RULES = (t) => `
Repo: /home/user/PaperWeave (GitHub pranav-ramanathan/PaperWeave). Read docs/pages/AGENT-RULES.md and follow it, with two owner decisions that override it for this work: performance budgets (pages.perf, timing) are recorded, not enforced ("we can fix the performance later"); and new structure is allowed where the step needs it.
Your worktree and branch: git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave worktree add .claude/worktrees/${t.name} -b pages/${t.name} origin/main, then pnpm install --frozen-lockfile --prefer-offline there. Work only there.
Your test slot: ${t.slot} (web ${t.web}, sync ${t.sync}, database ${t.db}). Reset its database before each browser run: docker exec infra-postgres-1 dropdb --if-exists -U paperweave ${t.db} && docker exec infra-postgres-1 createdb -U paperweave ${t.db}. Check ports with (echo > /dev/tcp/127.0.0.1/<port>) 2>/dev/null && echo busy. Slots B, E and F belong to other builders; never use them.
A browser run: CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=${t.web} E2E_SYNC_PORT=${t.sync} DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${t.db} pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off --workers=1. Never build a TeX image. The machine has 4 cores and two other builders: one spec at a time; prefer unit tests while you work and browser runs to confirm.
Disk is tight (about 3.5 GB free; the S3 store refuses writes under about 2.5 GB). Do not copy large folders; remove your own scratch output when done.
The ICML kits are NOT in the repo and must not be committed: the kit states no licence for redistribution (see tests/e2e/pages-accept.spec.ts, ACCEPT_ICML_KIT). Real-kit runs read a folder named by an environment variable and are skipped when it is unset; for CI, use checked-in fixtures written in our own words that set the same lengths (fixtures/pages-feel/twocol is one: ICML's lengths, \\twocolumn[...] title block, Times).
The feel check is on main: run tests/e2e/pages-feel.spec.ts on your slot before and after your change, with FEEL_ICML_KIT=${S}/icml2027-upload/x (read its header for how). Its numbers may only go down: commit the lowered baseline with your change, never raise one. If main moves and the baseline conflicts, take the lower number of each.
Never put "icml" in product code: the cause is something the build already prints or a general rule, not a class case.
Test first: write the test, show it failing on origin/main for the right reason, then passing; deterministic, no sleeps. Never loosen, skip or retry a test. Never a bare git stash. No rebase, amend or force-push once pushed; if main moves, merge it in. Push work in progress every 20-30 minutes.
Files: your step's "files" in the plan are yours. The files listed above for paper-spacing and line-fit are theirs: if you truly need one, make the smallest change, say so in the PR, and expect to merge main in when theirs lands.
Commit messages start "Pages ${t.id}: " in plain words and end with these two trailer lines:
${TRAILERS}
No model names anywhere in commits, code or the PR.
Before opening the PR: pnpm lint, pnpm typecheck, the unit tests of the packages you touched, and the specs your change touches plus pages-feel, all clean.
Open the PR with gh api REST only (gh pr is refused): gh api repos/pranav-ramanathan/PaperWeave/pulls -f title='<title>' -f head=pages/${t.name} -f base=main -F body=@<file>. Not a draft. Then turn on auto-merge (the owner asked for it): gh api -X PUT repos/pranav-ramanathan/PaperWeave/pulls/<n>/ccr/auto_merge -f merge_method=squash. The body in plain words: what the owner will notice, the cause (file:line), the fix, the evidence (each new test failing on main and passing; the feel numbers before and after; the specs run), what you did not check, what is left open. It ends with exactly:
${PR_END}
`;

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
    verdict: {
      type: 'string',
      description: 'does the PR do its step and move the owner closer to the goal; one paragraph',
    },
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
          proof: { type: 'string', description: 'the concrete input, steps or run that shows it' },
          fix: { type: 'string' },
        },
        required: ['title', 'severity', 'file', 'problem', 'proof', 'fix'],
      },
    },
    nextAdvice: {
      type: 'string',
      description: 'what this PR teaches about the next steps of the plan',
    },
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
    pr: {
      type: 'integer',
      description: 'the PR the fixes went to (the same one, or a follow-up if it had merged)',
    },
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

// Only one browser-running agent from this workflow at a time (the machine runs at most three).
let lock = Promise.resolve();
const browser = (fn) => {
  const p = lock.then(fn);
  lock = p.catch(() => {});
  return p;
};

const STEPS = [
  {
    name: 'bib-fit',
    id: 'BIB-FIT',
    slot: 'D',
    web: 3400,
    sync: 4400,
    db: 'paperweave_d',
    task: `Your step is "bib-fit" in ${PLAN}: the reference list on the ICML paper's last page is blank in Pages. The plan's cause: apps/web/lib/pages/nodes/hard.ts:250-272, fitRuns reads offsetWidth while content-visibility skips the block, gets 0, and never runs again (610-611). Confirm the cause with a probe first. Fix it so the references are drawn whenever their page is shown, however the person gets there (scrolling, Page Down, a jump), and they line up with the PDF's lines; also remove the stray "." line the plan mentions from the \\nocite paragraph if it is real. Tests that fail on main: an e2e on a checked-in fixture in our own words where the reference list starts off-screen (a few pages down, as in ICML), scroll to it, and the reference lines have ink and sit on the PDF's lines; plus the feel numbers on the real kit for its last page.`,
  },
  {
    name: 'printed-inline',
    id: 'PRINTED-INLINE',
    slot: 'A',
    web: 3100,
    sync: 4100,
    db: 'paperweave',
    task: `Your step is "printed-inline" in ${PLAN}: no LaTeX source in the page. Commands and citations are drawn as the PDF prints them, also while typing: \\url and \\verb in the mono face, \\textsuperscript, \\yrcite/\\citet/\\citep and friends from the citation data; for anything else, the build's printed text for that span where the line map has the line. A citation not built yet shows its last printed form or a neutral placeholder of similar width in the text colour. A line whose content is still wider than TeX's wraps instead of being clipped. A concrete case the owner hit: on the owner's ICML paper, sheet 3, a \\textsuperscript{*} drawn as its LaTeX source makes its line wider than TeX's, the paragraph wraps to 12 rows instead of 11, and it overlaps the next block that the page builder placed at TeX's position (criterion: never broken). Reproduce that first on the real kit, then put the same shape into a fixture in our own words. Start from apps/web/lib/pages/nodes/rawcmd.ts, nodes/cite.ts and macro.ts. Tests that fail on main: no backslash text in any drawn line of the fixture (and of the real kit when FEEL_ICML_KIT is set); the superscript paragraph takes TeX's number of rows and overlaps nothing; a \\url line stays inside its column; typing next to a citation keeps it printed.`,
  },
];

const results = await pipeline(
  STEPS,
  (t) =>
    browser(() =>
      agent(
        `${GOAL}\n${RULES(t)}\n${t.task}\n\nReturn the PR you opened (with auto-merge on) and its evidence.`,
        { label: `build:${t.name}`, phase: 'Build', schema: BUILT, model: CODER_MODEL },
      ),
    ),
  async (built, t) => {
    if (!built || !built.pr) return { step: t.name, built };
    const review = await agent(
      `${GOAL}\n\nYou are the advisor (a frontier reasoning model), reviewing PR #${built.pr} (branch ${built.branch}) for the step "${t.name}" of your own plan. Read-only: do not edit, commit, push or comment on GitHub. Read the diff: git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave diff origin/main...origin/${built.branch} (if it has merged already, diff its merge commit). For unit tests use a throwaway worktree under ${S}/review-${t.name}/ (removed after); no browser runs.\nThe builder's report: ${JSON.stringify(built, null, 1)}\nJudge: does it do the step and move the owner closer to "feels like editing the actual PDF" by the criteria? Is the cause the real one (check it against the code and the evidence)? Does each new test fail on main for that cause? Regressions on papers it does not target (article papers, footnotes, floats, the one-column appendix pages, lists, one-column papers)? A feel or fidelity number made worse, or a baseline raised? "icml" in product code? Anything from your stopDoing list? Report only problems you can show.`,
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
    const fix = await browser(() =>
      agent(
        `${GOAL}\n${RULES(t)}\nYou continue PR #${r.built.pr} (branch pages/${t.name}, worktree /home/user/PaperWeave/.claude/worktrees/${t.name}; if it is gone, add it again from origin/pages/${t.name} without -b). First: git fetch, and check whether the PR has merged (gh api repos/pranav-ramanathan/PaperWeave/pulls/${r.built.pr} --jq .merged). If it has, make a new branch pages/${t.name}-review from origin/main in a new worktree .claude/worktrees/${t.name}-review and open a follow-up PR for the fixes (with auto-merge on). If not, push to the same branch.\nThe advisor's review, with a coder skeptic's check on each serious finding:\n${JSON.stringify({ upheld: r.upheld, minors: r.minors, advice: r.review.nextAdvice }, null, 1)}\nFix every upheld finding, and each minor where it is small, each with a test that fails without the fix first. Where you are sure a finding is wrong, give the proof instead. Add an "After review" section to the PR body (gh api -X PATCH .../pulls/<n> -F body=@<file>, keeping the ending lines).`,
        { label: `fix:${t.name}`, phase: 'Fix', schema: FIXED, model: CODER_MODEL },
      ),
    );
    return { ...r, fix };
  },
);
return results;
