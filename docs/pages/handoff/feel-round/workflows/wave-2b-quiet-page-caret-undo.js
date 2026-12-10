export const meta = {
  name: 'pdf-feel-wave-2b',
  description:
    "Two more of the advisor's steps that depend on nothing still being built, started now to go wider: status and notes off the sheet (quiet-page) and the caret where you clicked with undo you can see (caret-undo); built test-first in parallel with a shared browser gate, the advisor review, skeptic check, fixes",
  phases: [
    {
      title: 'Build',
      detail:
        'one coder builder per step, own worktree and slot (G, H), browser runs through the shared gate, PR with auto-merge',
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
const GATE = `${S}/browser-turn.sh`;
const TRAILERS = (args && args.trailers) || '<your commit trailers>';
const PR_END =
  '🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nhttps://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3';

const GOAL = `THE OWNER'S GOAL (their words, 9 Dec): "I just want the editing of the pdf to feel like I am editing the actual pdf. Focus and worry about nothing else; we can fix the performance later." Pages (apps/web/lib/pages; on by default since #570, PAGES=0 only keeps the old view for its tests) draws a LaTeX paper as its compiled PDF's pages and lets the person type in them. The owner's paper is ICML (the official ICML 2027 kit, read-only at ${S}/icml2027-upload/x; zip ${S}/feel/icml2027.zip). The advisor (a frontier reasoning model) measured main and wrote a plan: read ${PLAN} (the entry with "steps": its "definition" is the acceptance criteria 1-17, "acceptance" is the feel check, "steps" the work, "stopDoing" and "risks"; the entry with "breakers" is the measurement it used, with screenshots under ${S}/feel/shots/). Merged so far from it: #569 rest-in-step (settled pages on TeX's lines) and #573 feel-check (tests/e2e/pages-feel.spec.ts, its baseline tests/e2e/pages-feel.baseline.json and docs/pages-feel.md). Being built in parallel by others right now: paper-spacing (owns packages/latex/src/prelude.ts, look.ts, apps/web/lib/pages/styles.ts, sheets.ts, view.ts), line-fit (owns apps/web/lib/pages/lines.ts, settle.ts, apps/web/app/next/pages-view.css), bib-fit (owns apps/web/lib/pages/nodes/hard.ts) and printed-inline (owns apps/web/lib/pages/nodes/rawcmd.ts, nodes/cite.ts, macro.ts).`;

const RULES = (t) => `
Repo: /home/user/PaperWeave (GitHub pranav-ramanathan/PaperWeave). Read docs/pages/AGENT-RULES.md and follow it, with two owner decisions that override it for this work: performance budgets (pages.perf, timing) are recorded, not enforced ("we can fix the performance later"); and new structure is allowed where the step needs it.
Your worktree and branch: git -C /home/user/PaperWeave fetch -q origin && git -C /home/user/PaperWeave worktree add .claude/worktrees/${t.name} -b pages/${t.name} origin/main, then pnpm install --frozen-lockfile --prefer-offline there. Work only there.
Your test slot: ${t.slot} (web ${t.web}, sync ${t.sync}, database ${t.db}). It is not in the README's table, which only lists A to F; it works the same way with these ports and database. Create or reset its database before each browser run: docker exec infra-postgres-1 dropdb --if-exists -U paperweave ${t.db} && docker exec infra-postgres-1 createdb -U paperweave ${t.db}. Check ports with (echo > /dev/tcp/127.0.0.1/<port>) 2>/dev/null && echo busy. Slots A to F belong to other builders; never use them.
The machine has 4 cores and five builders. EVERY browser run goes through the shared gate, which waits until no other gated run is going and the load is under 8: ${GATE} env CI=1 PAGES=1 PAPERWEAVE_TEX_IMAGE=pw-probe165-tex E2E_WEB_PORT=${t.web} E2E_SYNC_PORT=${t.sync} DATABASE_URL=postgres://paperweave:paperweave@localhost:5432/${t.db} pnpm exec playwright test <spec> --project=e2e --retries=0 --trace off --workers=1. Start it in the background (it may wait its turn) and wait on its output; keep each run to the specs you need. Do your thinking, coding and unit tests while you wait. Never build a TeX image.
Disk is tight (about 3.5 GB free; the S3 store refuses writes under about 2.5 GB). Do not copy large folders; remove your own scratch output when done.
The ICML kits are NOT in the repo and must not be committed: the kit states no licence for redistribution (see tests/e2e/pages-accept.spec.ts, ACCEPT_ICML_KIT). Real-kit runs read a folder named by an environment variable and are skipped when it is unset; for CI, use checked-in fixtures written in our own words (fixtures/pages-feel/twocol is one: ICML's lengths, \\twocolumn[...] title block, Times).
The feel check is on main: run tests/e2e/pages-feel.spec.ts (through the gate) before and after your change, with FEEL_ICML_KIT=${S}/icml2027-upload/x (read its header for how). Its numbers may only go down: commit the lowered baseline with your change, never raise one. If main moves and the baseline conflicts, take the lower number of each.
Never put "icml" in product code: the cause is something the build already prints or a general rule, not a class case.
Test first: write the test, show it failing on origin/main for the right reason, then passing; deterministic, no sleeps. Never loosen, skip or retry a test. Never a bare git stash. No rebase, amend or force-push once pushed; if main moves, merge it in. Push work in progress every 20-30 minutes.
Files: your step's "files" in the plan are yours. The files listed above for the other builders are theirs: if you truly need one, make the smallest change, say so in the PR, and expect to merge main in when theirs lands.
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

const STEPS = [
  {
    name: 'quiet-page',
    id: 'QUIET-PAGE',
    slot: 'G',
    web: 3700,
    sync: 4700,
    db: 'paperweave_g',
    task: `Your step is "quiet-page" in ${PLAN}: a PDF has no banners, so the page area shows only the page. Move every status, note, pill and strip off the sheet: the class note (styles.ts:426-431), "Approximate: N parts" (honest.ts:61-65), the reload pill (covered.ts:104-113 with features/settle.ts:173-205), the setup strip and the margin % mark. Show status as one quiet indicator in the toolbar row outside the sheet area, with the details on click. The margin % mark and the title focus box show only on hover, or not at all. Keep the covered-line detector running and expose what it finds as a data attribute so tests fail on it, but never tell the person to reload (stopDoing). This was a recorded product decision (D7 in docs/pages/DESIGN.md, notes on the page) that the owner's goal overrides: the owner's decision is "notes leave the sheet; one indicator stays outside the sheet"; say so in the PR and update D7's text in DESIGN.md to match. Comments (nodes/comment.ts) stay reachable but drawn outside the sheet's text area. Tests that fail on main: the feel check's criterion 7 (nothing in the sheet rectangle but the galley, caret and selection) goes down on the fixture and the real kit; an e2e that the indicator shows the same states the old notes did (with their wording, now in the indicator) and that the hidden-line detector still marks a hidden line. Existing status specs: assert the new place and the same meaning; never delete what they check.`,
  },
  {
    name: 'caret-undo',
    id: 'CARET-UNDO',
    slot: 'H',
    web: 3800,
    sync: 4800,
    db: 'paperweave_h',
    task: `Your step is "caret-undo" in ${PLAN}: the caret is where you clicked, and undo shows you what it undid. Two problems measured in the feel check's edit 3 and edit 10: a click at the start of a line puts the caret at the end of the line before (soft line end affinity; selection.ts, anchors.ts); after Mod+Z the change that was undone can be off-screen and the view does not scroll to it, and focus can stay in the title field (keys.ts, mini-editor.ts). Fix: caret affinity to the clicked line at soft line ends (drawn at that line's left edge, typing lands there); after an undo or redo, focus returns to the main editor and the change is scrolled into view the way an editor does (only if it is not already visible). Tests that fail on main: e2e on the fixture, clicking just before the first word of a wrapped line puts the caret at that line's left edge and the typed letter lands before that word; undo after an edit on page 3 while looking at page 1 brings page 3's change into the window; undo after retyping the title leaves focus in the main editor. The feel check's criterion 11 must not rise; say what it does.`,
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
