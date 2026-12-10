export const meta = {
  name: 'pdf-feel-wave-1',
  description:
    'the advisor\'s wave 1 for "editing feels like the actual PDF": the feel check first, then the paper\'s spacing, the settled page in step with TeX, and no crushed word spaces; each built test-first by coder, reviewed by the advisor, findings verified and fixed',
  phases: [
    {
      title: 'Build',
      detail: 'one coder builder per step, own worktree and slot, PR with auto-merge',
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

const GOAL = `THE OWNER'S GOAL (their words, 9 Dec): "I just want the editing of the pdf to feel like I am editing the actual pdf. Focus and worry about nothing else; we can fix the performance later." Pages (apps/web/lib/pages, behind PAGES=1) draws a LaTeX paper as its compiled PDF's pages and lets the person type in them. The owner's paper is ICML (the official ICML 2027 kit, read-only at ${S}/icml2027-upload/x; zip ${S}/feel/icml2027.zip). The advisor (a frontier reasoning model) measured main and wrote a plan: read ${PLAN} (the entry with "steps": its "definition" is the acceptance criteria 1-17, "acceptance" is the feel check, "steps" the work, "stopDoing" and "risks"; the entry with "breakers" is the measurement it used, with screenshots under ${S}/feel/shots/).`;

const RULES = (t) => `
Repo: /home/user/PaperWeave (GitHub pranav-ramanathan/PaperWeave). Read docs/pages/AGENT-RULES.md and follow it, with two owner decisions that override it for this work: performance budgets (pages.perf, timing) are recorded, not enforced ("we can fix the performance later"); and new structure is allowed where the step needs it.
Your worktree and branch: git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave worktree add .claude/worktrees/${t.name} -b pages/${t.name} origin/main, then pnpm install --frozen-lockfile --prefer-offline there. Work only there.
Your test slot: ${t.slot} (web ${t.web}, sync ${t.sync}, database ${t.db}). Reset its database before each browser run: docker exec infra-postgres-1 dropdb --if-exists -U paperweave ${t.db} && docker exec infra-postgres-1 createdb -U paperweave ${t.db}. Check ports with (echo > /dev/tcp/127.0.0.1/<port>) 2>/dev/null && echo busy. Slot D is taken by another workflow; never use it.
A browser run: CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=${t.web} E2E_SYNC_PORT=${t.sync} DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${t.db} pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off --workers=1. Never build a TeX image. The machine has 4 cores and other builders: one spec at a time; prefer unit tests while you work and browser runs to confirm.
The ICML kits are NOT in the repo and must not be committed: the kit states no licence for redistribution (see tests/e2e/pages-accept.spec.ts, ACCEPT_ICML_KIT). Real-kit runs read a folder named by an environment variable and are skipped when it is unset; for CI, use checked-in fixtures written in our own words that set the same lengths (e.g. \\setlength\\parskip{6pt}, \\twocolumn[...] header, Times).
Once tests/e2e/pages-feel.spec.ts is on main (the feel-check step), run it on your slot before and after your change, with FEEL_ICML_KIT=${S}/icml2027-upload/x if it reads that variable (check its header). Its numbers may only go down: commit the lowered baseline with your change, never raise one.
Never put "icml" in product code: the cause is a number the build already prints.
Test first: write the test, show it failing on origin/main for the right reason, then passing; deterministic, no sleeps. Never loosen, skip or retry a test. Never a bare git stash. No rebase, amend or force-push once pushed; if main moves, merge it in. Push work in progress every 20-30 minutes.
Files: in this wave only your step's files are yours (see its "files"); apps/web/lib/pages/nodes/hardview.ts and slices.ts belong to the title-overlap work; packages/layout/src/settled.ts belongs to rest-in-step only; apps/web/lib/pages/view.ts belongs to paper-spacing only. If you truly need another step's file, make the smallest change and say so in the PR.
Commit messages start "Pages ${t.id}: " in plain words and end with these two trailer lines:
${TRAILERS}
No model names anywhere in commits, code or the PR.
Before opening the PR: pnpm lint, pnpm typecheck, the unit tests of the packages you touched, and the specs your change touches (and pages-feel once it exists), all clean.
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

const STEPS = [
  {
    name: 'feel-check',
    id: 'FEEL-CHECK',
    slot: 'E',
    web: 3500,
    sync: 4500,
    db: 'paperweave_e',
    task: `Your step is "feel-check" in ${PLAN}: commit the acceptance check and its scorecard, with no product code. Start from the throwaway harness ${S}/feel/zz-feel.spec.ts and its analysis ${S}/feel/analyze.py (and frames.py, pagestarts.py); port the analysis to TypeScript under scripts/pages/feel/ next to scripts/pages/fidelity.ts. Make every change the plan's "acceptance" lists before the check is trusted (line boxes recorded every animation frame from inside the page, no scrolling for snapshots, PDF lines matched by words per page and column, the sheet scanned for anything a PDF does not print, the break-agreement count as a unit-level script). Two corrections to the plan: the ICML kit cannot be committed (no licence), so the real-kit rows read FEEL_ICML_KIT (the 2027 kit folder) and are skipped when unset, and CI runs the article paper plus a checked-in two-column fixture in our own words with ICML's lengths (\\parskip 6pt, \\twocolumn[...] title block, Times, an itemize, a heading, a citation); and use deviceScaleFactor 2 inside the spec (test.use) rather than a new project, so no CI file changes. The scorecard: tests/e2e/pages-feel.baseline.json (one number per criterion per paper, including the real kit when present) and docs/pages-feel.md in plain words; the spec fails when any number is worse than the baseline. Record main's numbers as the first baseline. It must pass on main and fail if a baseline number is lowered by hand (show both). Keep it fast enough for the pages CI job (say how long it takes).`,
  },
  {
    name: 'rest-in-step',
    id: 'REST-IN-STEP',
    slot: 'C',
    web: 3300,
    sync: 4300,
    db: 'paperweave_c',
    task: `Your step is "rest-in-step" in ${PLAN}: find and fix why the settled ICML sheet is not at TeX's positions (on pages 1 to 3 the offset to the PDF grows 6.0 pt at every paragraph break, measured from ${S}/feel/shots/run-a/0-start/01-settled.json against pdf-start.json in the same folder). Your FIRST deliverable is the logged cause: before changing code, show with a probe which code puts the settled lines where they are and why they are not TeX's positions (the plan's cause is a hypothesis; the risk notes say it could be anchors missing because few page-1 blocks are exact). Then fix it in packages/layout/src/settled.ts with unit tests in settled.test.ts that fail on main (a two-column page with a 6 pt \\parskip whose settled lines must equal the line map's positions), plus the settled-versus-from-scratch property tests still passing. Check floats, footnotes and the one-column appendix pages (ICML pages 4 and 7) by eye and by the feel numbers. Only you touch settled.ts in this wave.`,
  },
  {
    name: 'paper-spacing',
    id: 'PAPER-SPACING',
    slot: 'F',
    web: 3600,
    sync: 4600,
    db: 'paperweave_f',
    task: `Your step is "paper-spacing" in ${PLAN}: use the paper's own vertical spacing wherever Pages stacks blocks (between paragraphs, around lists and their items, around headings, display maths), read from what the build already prints (packages/latex/src/prelude.ts prints parskip, flushbottom, display skips; look.headings has above/below), carried through the look (packages/latex/src/look.ts) and styles.ts's reportOf into sheets.ts and view.ts (view.ts:853-862 sets 0 between paragraphs today; sheets.ts:154-163 hard-codes article's heading gaps). Older stored looks without the new numbers must fall back to today's values exactly (a test for that). Article papers (parskip 0pt plus 1pt) must not change: show their feel and fidelity numbers unchanged. Tests that fail on main: unit tests for the numbers carried from prelude to look to styles; a view-level test that a 6 pt parskip paper stacks paragraphs 6 pt apart and that Enter makes a visibly separate paragraph.`,
  },
  {
    name: 'line-fit',
    id: 'LINE-FIT',
    slot: 'B',
    web: 3200,
    sync: 4200,
    db: 'paperweave_b',
    task: `Your step is "line-fit" in ${PLAN}: stop crushing word spaces on TeX's lines when a build lands (evidence ${S}/feel/shots/evidence/e1-land.png; the plan names lines.ts:607, which lets a space shrink to 3/4, and settle.ts). Fit a TeX line to its width the way TeX did (stretch or shrink spaces within TeX's own limits: never below 2/3 of the face's space, never above 2x) and, where the drawn glyphs are wider than TeX's (browser rounding, microtype), take the difference out of letters, not spaces, within a small bound. Stay in apps/web/lib/pages/lines.ts, settle.ts and apps/web/app/next/pages-view.css (view.ts belongs to paper-spacing). Risks from the plan: narrowing glyphs changes caret and selection geometry on that line, and letter-spacing disables ligatures in Chrome: add a caret-position test on a narrowed line (click and arrow keys land between the right letters) and check ligatures. Tests that fail on main: a unit test that no word space on a fitted line goes below 2/3 of the face's space; a browser test on the landed line.`,
  },
];

const results = await pipeline(
  STEPS,
  (t) =>
    agent(
      `${GOAL}\n${RULES(t)}\n${t.task}\n\nReturn the PR you opened (with auto-merge on) and its evidence.`,
      { label: `build:${t.name}`, phase: 'Build', schema: BUILT, model: CODER_MODEL },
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
    const fix = await agent(
      `${GOAL}\n${RULES(t)}\nYou continue PR #${r.built.pr} (branch pages/${t.name}, worktree /home/user/PaperWeave/.claude/worktrees/${t.name}; if it is gone, add it again from origin/pages/${t.name} without -b). First: git fetch, and check whether the PR has merged (gh api repos/pranav-ramanathan/PaperWeave/pulls/${r.built.pr} --jq .merged). If it has, make a new branch pages/${t.name}-review from origin/main in a new worktree .claude/worktrees/${t.name}-review and open a follow-up PR for the fixes (with auto-merge on). If not, push to the same branch.\nThe advisor's review, with a coder skeptic's check on each serious finding:\n${JSON.stringify({ upheld: r.upheld, minors: r.minors, advice: r.review.nextAdvice }, null, 1)}\nFix every upheld finding, and each minor where it is small, each with a test that fails without the fix first. Where you are sure a finding is wrong, give the proof instead. Add an "After review" section to the PR body (gh api -X PATCH .../pulls/<n> -F body=@<file>, keeping the ending lines).`,
      { label: `fix:${t.name}`, phase: 'Fix', schema: FIXED, model: CODER_MODEL },
    );
    return { ...r, fix };
  },
);
return results;
