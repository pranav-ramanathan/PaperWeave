// Pages' trust invariants after every step of a seeded random session (G1-INV). Gate G1 was held
// three times on new cases of the same three failures, each found by a persona tester in a state
// nobody had tested: text saved in the wrong place, text hidden under a picture, and "Matches the
// PDF" said over a page that differs. This runs the testers' search in CI: sessions of 30 to 80
// steps drawn from what they did, with the saved file, the pictures, the status and the caret
// checked after every step (the driver and the invariants: tests/e2e/pages-invariants.ts).
//
// Two modes:
// - CI: the fixed seeds below, small enough for the `pages` job.
// - Long, on a machine of your own: INVARIANTS=500 runs 500 sessions from INVARIANTS_SEED
//   (default 1). INVARIANTS_REPLAY='[…]' replays one printed session as it is.
//
// A failing session is shrunk to a short reproduction (INVARIANTS_SHRINK fresh papers at most:
// 4 in CI, 30 otherwise), and the seed and the steps are printed. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { test } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import {
  generate,
  type Invariant,
  type Paper,
  paperOf,
  printed,
  runSteps,
  shrink,
  type Step,
} from './pages-invariants';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

// INVARIANTS_BUSY=3: three busy loops on the machine while the sessions run (CPU load, as two
// agents had when keys of a quick run went missing). INVARIANTS_THROTTLE=4 slows the page's own
// CPU (pages-invariants.ts).
const busy: ChildProcess[] = [];
test.beforeAll(() => {
  for (let i = 0; i < (Number(process.env.INVARIANTS_BUSY) || 0); i++)
    busy.push(spawn(process.execPath, ['-e', 'for (;;);'], { stdio: 'ignore' }));
});
test.afterAll(() => {
  for (const p of busy.splice(0)) p.kill('SIGKILL');
});

/** A session's length: 30 to 80 steps, by its seed (the same in both modes). */
const lengthOf = (seed: number) => 30 + (seed % 51);

/** A seed of CI mode, and the issue it is held by while that is open (fixme). */
type Seeded = { seed: number; fixme?: string };

const CI: Seeded[] = [
  { seed: 2 },
  { seed: 104 },
  // Red at 5a577e7 for INV-1 (the [t] table the PDF floats to the top of page 1 hid
  // "1 Introduction"); fixed in packages/layout/src/settled.ts (`between`).
  { seed: 1 },
  // Red on main at 5a577e7, each for a finding of this suite with its reproduction in PR #481.
  {
    seed: 6,
    fixme:
      'INV-2/INV-3: keys typed on a selected picture are dropped, and one Backspace deletes the unselected table before the caret',
  },
  {
    seed: 9,
    fixme:
      'INV-5: after Escape from a picture, the caret is drawn at the end of the next paragraph but an insert goes in at its start',
  },
  {
    seed: 10,
    fixme:
      'INV-7: "Matches the PDF" while a paragraph the PDF has is not found on the page (after Enter, Enter)',
  },
];

const long = Number(process.env.INVARIANTS) || 0;
const from = Number(process.env.INVARIANTS_SEED) || 1;
const replay = process.env.INVARIANTS_REPLAY;
/** INVARIANTS_GO_ON=1: after a broken invariant, go on with the file as saved, to find more. */
const goOn = process.env.INVARIANTS_GO_ON === '1';
/** INVARIANTS_ONLY=matches (say): look for that invariant alone, and shrink to it. */
const only = process.env.INVARIANTS_ONLY as Invariant | undefined;
const tries =
  process.env.INVARIANTS_SHRINK !== undefined
    ? Number(process.env.INVARIANTS_SHRINK)
    : long || replay
      ? 30
      : 4;

/** Run a session; on a broken invariant, shrink it and fail with the reproduction. */
async function session(
  browser: Parameters<typeof runSteps>[0],
  seed: number,
  paper: Paper,
  steps: Step[],
) {
  const name = `pages-inv-${seed}`;
  const out = await runSteps(browser, name, paper, steps, goOn, only);
  const log = out.log
    .map(
      (d, i) =>
        `  ${String(i + 1).padStart(2)}. ${d.said}${d.skipped ? ` (skipped: ${d.skipped})` : ''}`,
    )
    .join('\n');
  console.log(
    `seed ${seed}: ${out.ok ? 'every invariant held' : `${out.invariant} broken at step ${out.at + 1}`}\n${log}`,
  );
  for (const f of out.more)
    console.log(`seed ${seed}: also ${f.invariant} broken at step ${f.at + 1}: ${f.message}`);
  if (out.ok) return;
  if (!tries)
    throw new Error(`${out.message}\n\n${printed(seed, paper, steps.slice(0, out.at + 1))}`);
  const small = await shrink(
    browser,
    name,
    paper,
    steps.slice(0, out.at + 1),
    out.invariant,
    tries,
    (l) => console.log(`seed ${seed}: ${l}`),
    only,
  );
  const report = [
    `${out.message}`,
    '',
    `Shrunk to ${small.steps.length} of ${out.at + 1} steps:`,
    printed(seed, paper, small.steps),
    ...(small.message && small.message !== out.message ? ['', `There: ${small.message}`] : []),
  ].join('\n');
  console.log(`seed ${seed}: FAILED\n${report}`);
  throw new Error(report);
}

if (replay) {
  // One printed session, or several ([[…], […]]), each a test of its own.
  const parsed = JSON.parse(replay) as Step[] | Step[][];
  const sessions = Array.isArray(parsed[0]) ? (parsed as Step[][]) : [parsed as Step[]];
  sessions.forEach((steps, i) =>
    test(`replay ${i + 1}`, async ({ browser }) => {
      test.setTimeout(60 * 60_000);
      await session(browser, i, (process.env.INVARIANTS_PAPER ?? 'inline') as Paper, steps);
    }),
  );
} else if (long)
  for (let seed = from; seed < from + long; seed++)
    test(`seed ${seed}`, async ({ browser }) => {
      test.setTimeout(60 * 60_000);
      await session(browser, seed, paperOf(seed), generate(seed, lengthOf(seed)));
    });
else
  for (const { seed, fixme } of CI)
    test(`seed ${seed}: ${lengthOf(seed)} steps, every invariant after every step`, async ({
      browser,
    }) => {
      test.fixme(!!fixme, fixme);
      test.setTimeout(20 * 60_000);
      await session(browser, seed, paperOf(seed), generate(seed, lengthOf(seed)));
    });
