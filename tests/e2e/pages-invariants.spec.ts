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
import { expect, test } from '@playwright/test';
import { type ChildProcess, spawn } from 'node:child_process';
import {
  generate,
  type Invariant,
  type Paper,
  paperOf,
  printed,
  runSteps,
  Session,
  shrink,
  type Step,
  TABLE,
  VIEW,
} from './pages-invariants';
import { GALLEY } from './pages-drawn';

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
  // Red on main at 5a577e7 for INV-1, which is fixed (its reproductions run in FIXED below).
  { seed: 1 },
  // Red on main at 0d590ca for INV-2/INV-3, which are fixed.
  { seed: 6 },
  // Seed 9 found INV-5, and then hit INV-1 on the top paper. Both are fixed.
  { seed: 9 },
  // Seed 10 exposed INV-7; it now catches INV-10 later in the session.
  {
    seed: 10,
    fixme:
      'INV-10: after Insert Equation from the toolbar the keyboard stays on the button, so the next keys go nowhere',
  },
];

/**
 * The reproductions of findings that are fixed, each as it was shrunk (PR #481), run in CI mode
 * with the seeds: each failed on main at 0d590ca. `only`: the session looks for the one invariant
 * (on the `top` paper INV-1 broke first while it was open).
 */
type Fixed = { name: string; paper: Paper; only?: Invariant; steps: Step[] };
const FIXED: Fixed[] = [
  {
    name: 'clicking back into prose keeps the caret when an inline formula closes or parks',
    paper: 'top',
    steps: [
      { k: 'click', anchor: 'Plover' },
      { k: 'formula', anchor: 'Wren' },
      { k: 'leave', how: 'click', anchor: 'Wren' },
      { k: 'formula', anchor: 'Wren' },
      { k: 'formulaEdit', how: 'break' },
      { k: 'leave', how: 'click', anchor: 'Wren' },
      { k: 'type', chunk: 'prose', delay: 50 },
    ],
  },
  {
    name: 'INV-1: the [t] table the PDF floats to the top of page 1 does not cover “1 Introduction”',
    paper: 'top',
    steps: [{ k: 'click', anchor: 'Kestrel' }, { k: 'rest' }],
  },
  {
    name: 'INV-1: nor after a click in the second paragraph',
    paper: 'top',
    steps: [{ k: 'click', anchor: 'Heron' }],
  },
  {
    name: 'INV-2: Backspace at the start of the paragraph after a figure selects it, and deletes nothing',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Gannet' },
      { k: 'picture', env: 'figure', then: 'Enter-Escape' },
      { k: 'key', key: 'Backspace', n: 1 },
    ],
  },
  {
    name: 'INV-2: a second Backspace there deletes the figure and says so, and a third selects the table',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Gannet' },
      { k: 'picture', env: 'figure', then: 'Enter-Escape' },
      { k: 'key', key: 'Backspace', n: 3 },
    ],
  },
  {
    name: 'INV-2: Delete at the end of the paragraph before a table selects it, then deletes it',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'families.' },
      { k: 'key', key: 'Delete', n: 2 },
    ],
  },
  {
    // Found by the long run on this branch (seed 29): the editor's own key removed the empty
    // paragraph and selected the table with nothing said, and the next press deleted it.
    name: 'INV-2: Backspace in the paragraph opened after a table just put in selects the table, and says so',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Plover' },
      { k: 'insert', what: 'Table', via: 'toolbar' },
      { k: 'key', key: 'Backspace', n: 2 },
    ],
  },
  {
    name: 'INV-3: keys typed after Enter, Escape on a table that a figure follows are refused in words',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Gannet' },
      { k: 'picture', env: 'table', then: 'Enter-Escape' },
      { k: 'type', chunk: 'prose', delay: 120 },
    ],
  },
  {
    name: 'INV-3: keys typed after Escape on a selected figure are refused in words',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Osprey' },
      { k: 'picture', env: 'figure', then: 'Escape' },
      { k: 'type', chunk: 'prose', delay: 50 },
    ],
  },
  {
    name: 'INV-3 with INV-2 (seed 6): a burst of keys and Backspaces on a selected figure changes nothing',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Osprey' },
      { k: 'picture', env: 'figure', then: 'none' },
      { k: 'burst', typed: 7, back: 7, delay: 20 },
    ],
  },
  {
    name: 'INV-4: Backspace just after a footnote selects it, and deletes nothing',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Swift' },
      { k: 'insert', what: 'Footnote', via: 'shortcut' },
      { k: 'key', key: 'Backspace', n: 1 },
    ],
  },
  {
    name: 'INV-4: a second Backspace deletes the footnote and says so',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Swift' },
      { k: 'insert', what: 'Footnote', via: 'shortcut' },
      { k: 'key', key: 'Backspace', n: 2 },
    ],
  },
  {
    name: 'INV-5 (seed 9): a footnote asked for on a selected figure is refused, and a citation after Enter, Escape goes in at the caret',
    paper: 'top',
    only: 'saved file',
    steps: [
      { k: 'click', anchor: 'Heron' },
      { k: 'burst', typed: 6, back: 6, delay: 20 },
      { k: 'picture', env: 'figure', then: 'none' },
      { k: 'insert', what: 'Footnote', via: 'shortcut' },
      { k: 'picture', env: 'figure', then: 'Enter-Escape' },
      { k: 'insert', what: 'Citation', via: 'shortcut' },
    ],
  },
  {
    name: 'INV-6: a table asked for with the caret in a heading goes after the heading',
    paper: 'top',
    only: 'saved file',
    steps: [
      { k: 'click', anchor: 'Plover' },
      { k: 'picture', env: 'table', then: 'Enter-Escape' },
      { k: 'type', chunk: 'prose', delay: 50 },
      { k: 'insert', what: 'Table', via: 'toolbar' },
    ],
  },
  {
    name: 'INV-6: and the paper still builds',
    paper: 'top',
    only: 'build',
    steps: [
      { k: 'click', anchor: 'Plover' },
      { k: 'picture', env: 'table', then: 'Enter-Escape' },
      { k: 'type', chunk: 'prose', delay: 50 },
      { k: 'insert', what: 'Table', via: 'toolbar' },
      { k: 'rest' },
    ],
  },
  {
    // Failed on main at 25f7fb6: "Matches the PDF", but 1 of the PDF's 10 proven paragraphs are
    // not found on the page.
    name: 'INV-7: a short paragraph with a formula, drawn on the PDF’s line, is found there',
    paper: 'inline',
    only: 'matches',
    steps: [
      { k: 'click', anchor: 'Osprey' },
      { k: 'picture', env: 'figure', then: 'Enter-Escape' },
      { k: 'type', chunk: 'integral', delay: 50 },
      { k: 'key', key: 'Enter', n: 1 },
      { k: 'key', key: 'Enter', n: 1 },
      { k: 'click', anchor: 'Heron' },
    ],
  },
  {
    // Failed on main at 5a577e7 ("Matches the PDF" with the paragraph on one more line than
    // TeX made); since G1-F27 (#476) counts a squeezed line, the status has said "Approximate".
    name: 'INV-8: a formula open in its box with a draft that is not valid LaTeX is not "Matches"',
    paper: 'inline',
    steps: [
      { k: 'click', anchor: 'Osprey' },
      { k: 'formula', anchor: 'Wren' },
      { k: 'formulaEdit', how: 'break' },
      { k: 'rest' },
    ],
  },
];

const long = Number(process.env.INVARIANTS) || 0;
const from = Number(process.env.INVARIANTS_SEED) || 1;
const replay = process.env.INVARIANTS_REPLAY;
/** INVARIANTS_GO_ON=1: after a broken invariant, go on with the file as saved, to find more. */
const goOn = process.env.INVARIANTS_GO_ON === '1';
/** INVARIANTS_ONLY=matches (say): look for that invariant alone, and shrink to it. */
const sought = process.env.INVARIANTS_ONLY as Invariant | undefined;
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
  only = sought,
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
else {
  for (const { seed, fixme } of CI)
    test(`seed ${seed}: ${lengthOf(seed)} steps, every invariant after every step`, async ({
      browser,
    }) => {
      test.fixme(!!fixme, fixme);
      test.setTimeout(20 * 60_000);
      await session(browser, seed, paperOf(seed), generate(seed, lengthOf(seed)));
    });

  FIXED.forEach(({ name, paper, only, steps }, i) =>
    test(`fixed: ${name}`, async ({ browser }) => {
      test.setTimeout(10 * 60_000);
      await session(browser, 1000 + i, paper, steps, only);
    }),
  );

  // INV-5 as it was found had a footnote at the start of the paragraph after the figure, put
  // there by an insert on the selected figure, which is refused now. Here the footnote is put
  // there with the caret, so that the place is still tested: after Enter, Escape on the figure
  // the caret is at the paragraph's start, before the footnote's mark, on the screen and in the
  // editor, and a citation goes in right there. (The suite read the caret from the screen as at
  // the paragraph's end: beside a mark with no text to read it counted every word as before the
  // caret. That reading is fixed in pages-invariants.ts `caretSeen`.)
  test('fixed: INV-5: after Enter, Escape on a picture the caret drawn, the keys and an insert are at one place', async ({
    browser,
  }) => {
    test.setTimeout(10 * 60_000);
    const s = await Session.open(browser, 'pages-inv-caret', 'inline');
    try {
      await s.step({ k: 'click', anchor: 'Gannet' });
      await s.step({ k: 'picture', env: 'figure', then: 'Enter-Escape' });
      // The caret is at the start of "Distance, not distrust…": the footnote goes in there.
      await s.step({ k: 'insert', what: 'Footnote', via: 'shortcut' });
      const start = s.model.indexOf('\\footnote{note zq1}Distance, not distrust');
      expect(
        start,
        'the footnote is at the start of the paragraph after the figure',
      ).toBeGreaterThan(0);
      await s.step({ k: 'picture', env: 'figure', then: 'Enter-Escape' });
      // On the screen: nothing of the paragraph is before the caret, not even the footnote's mark.
      const drawn = await s.page.evaluate((view) => {
        const sel = getSelection()!;
        const galley = document.querySelector(`${view} .pg-galley:not(.pg-probe)`)!;
        const node = sel.focusNode!;
        const block = (node instanceof Element ? node : node.parentElement)!.closest('p')!;
        const before = document.createRange();
        before.setStart(block, 0);
        before.setEnd(node, sel.focusOffset);
        const mark = block.querySelector('.pw-raw_inline')!;
        const marked = document.createRange();
        marked.selectNode(mark);
        return {
          inText: document.activeElement === galley && sel.isCollapsed,
          paragraph: block.textContent!.slice(0, 24),
          before: before.toString(),
          // 1: the mark is after the caret's place.
          markBeforeEnd: before.comparePoint(mark, 0),
        };
      }, VIEW);
      expect(drawn.inText, 'the keyboard is in the text, with a caret').toBe(true);
      expect(drawn.paragraph).toContain('Distance, not distrust');
      expect(drawn.before, 'the text of the paragraph before the drawn caret').toBe('');
      expect(drawn.markBeforeEnd, "the footnote's mark is after the drawn caret").toBe(1);
      // A citation from Alt+C goes in there: before the footnote, at the paragraph's start.
      await s.page.keyboard.press('Alt+c');
      const box = s.page.getByRole('dialog', { name: 'Insert a citation' });
      await box.getByLabel(/^Find an entry/).fill('knuth');
      await expect(box.getByRole('option')).toHaveText([/^knuth1984: /]);
      await s.page.keyboard.press('Enter');
      await expect(box).toBeHidden({ timeout: 10_000 });
      const m = s.model;
      await s.saved(
        { exact: [`${m.slice(0, start)}\\cite{knuth1984}${m.slice(start)}`] },
        'the citation goes in where the caret is drawn, at the start of the paragraph',
      );
      // And what is typed next goes in just after it, where the caret is drawn now.
      await s.page.keyboard.type('Zq', { delay: 50 });
      await s.saved(
        { exact: [`${m.slice(0, start)}\\cite{knuth1984}Zq${m.slice(start)}`] },
        'typed text goes in after the citation',
      );
    } finally {
      await s.close();
    }
  });

  test('fixed: Escape from a figure leaves a writable caret before damaged LaTeX', async ({
    browser,
  }) => {
    test.setTimeout(10 * 60_000);
    const s = await Session.open(browser, 'pages-inv-frozen-figure', 'inline');
    try {
      await s.step({ k: 'breakBuild', anchor: 'Gannet' });
      const before = s.model;
      const end = before.indexOf('\\end{figure}') + '\\end{figure}'.length;
      expect(before.slice(end)).toMatch(/^\n\nDistance, not distrust[\s\S]*Gannet}/);

      await s.step({ k: 'picture', env: 'figure', then: 'Enter-Escape' });
      await s.page.keyboard.type('Fresh prose.', { delay: 50 });
      await s.saved(
        { exact: [`${before.slice(0, end)}\n\nFresh prose.${before.slice(end)}`] },
        'the keys are saved between the figure and the damaged paragraph',
      );
    } finally {
      await s.close();
    }
  });

  test('fixed: choosing the selected citation again preserves the saved file', async ({
    browser,
  }) => {
    const s = await Session.open(browser, 'pages-inv-citation-selection', 'inline');
    try {
      await s.step({ k: 'click', anchor: 'found' });
      await s.step({ k: 'key', key: 'Delete', n: 2 });
      const cite = s.page.locator(`${GALLEY} .pw-cite.ProseMirror-selectednode`);
      await expect(cite).toHaveAttribute('title', '\\cite{knuth1984}');
      const before = s.model;

      await s.step({ k: 'insert', what: 'Citation', via: 'shortcut' });
      await expect(cite).toHaveCount(0);
      expect(s.model).toBe(before);
      await s.page.keyboard.type(' more');
      await s.saved(
        { exact: [before.replace('\\cite{knuth1984};', '\\cite{knuth1984} more;')] },
        'the next keys go immediately after the replaced citation',
      );
    } finally {
      await s.close();
    }
  });

  test('fixed: double-click on a frozen word selects its source block', async ({ browser }) => {
    const s = await Session.open(browser, 'pages-inv-double-frozen', 'top');
    try {
      await s.step({ k: 'breakBuild', anchor: 'Heron' });
      await s.step({ k: 'coauthor', anchor: 'Heron' });
      const before = s.model;
      expect(before).toMatch(/Heron zq\d+ co}/);

      expect(await s.step({ k: 'double', anchor: 'Heron' })).toBeUndefined();
      await expect(
        s.page
          .locator(`${GALLEY} .pw-frozen.ProseMirror-selectednode`)
          .filter({ hasText: 'Heron' }),
      ).toBeVisible();
      await s.saved({ exact: [before] }, 'the damaged source is unchanged after a double-click');
    } finally {
      await s.close();
    }
  });

  // INV-6 for the other insert that needs lines of its own: a display equation asked for with
  // the caret in a heading goes after the heading (and the `\\label` that is the heading's), the
  // caret after it in a paragraph of its own, and the paper still builds.
  test('fixed: INV-6: a display equation asked for with the caret in a heading goes after the heading', async ({
    browser,
  }) => {
    test.setTimeout(10 * 60_000);
    const s = await Session.open(browser, 'pages-inv-display', 'inline');
    try {
      const page = s.page;
      const heading = page.locator(`${VIEW} .pg-galley:not(.pg-probe) h2`, { hasText: 'Method' });
      await heading.scrollIntoViewIfNeeded();
      const box = (await heading.boundingBox())!;
      // A press in the heading's last word: the caret is inside "Method".
      await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
      await expect
        .poll(() =>
          page.evaluate(() => {
            const n = getSelection()?.focusNode;
            return (n instanceof Element ? n : n?.parentElement)?.closest('h2')?.textContent;
          }),
        )
        .toContain('Method');
      await page
        .getByRole('toolbar', { name: 'Editor tools' })
        .getByRole('button', { name: 'Equation', exact: true })
        .click();
      const ask = page.getByRole('dialog', { name: 'Insert an equation' });
      await ask.getByLabel('On a line of its own, numbered').check();
      await ask.getByLabel('LaTeX').fill('a = b');
      await ask.getByRole('button', { name: 'Insert' }).click();
      await expect(ask).toBeHidden({ timeout: 10_000 });
      const m = s.model;
      const at = m.indexOf('\\label{sec:method}') + '\\label{sec:method}'.length;
      const display = '\\begin{equation}\n  a = b\n\\end{equation}';
      const want = `${m.slice(0, at)}\n\n${display}${m.slice(at)}`;
      expect(want).toContain(`\\section{Method}\n\\label{sec:method}\n\n${display}\n\nEach answer`);
      await s.saved({ exact: [want] }, 'the display goes in after the heading and its label');
      // The caret is after it, in a paragraph of its own: what is typed next starts one there.
      await page.keyboard.type('Zq then', { delay: 50 });
      const end = at + 2 + display.length;
      await s.saved(
        {
          exact: [
            `${want.slice(0, end)}\n\nZq then${want.slice(end)}`,
            `${want.slice(0, end)}\n\nZq then\n${want.slice(end)}`,
          ],
        },
        'typed text starts a paragraph after the display',
      );
      // Built and settled: the build succeeds (the `rest` step checks it).
      await s.step({ k: 'rest' });
    } finally {
      await s.close();
    }
  });

  // INV-8 as the status says it: while a formula's box is open and the line it is on is drawn
  // otherwise than TeX made it (the field is wider than the formula), the page is "Approximate"
  // and the list names the paragraph by the open box; once the box is left the page matches
  // again, and the fidelity measure agrees each time.
  test('fixed: INV-8: an open formula box that changes its line is "Approximate", named by the box, and "Matches" again once it is left', async ({
    browser,
  }) => {
    test.setTimeout(10 * 60_000);
    const s = await Session.open(browser, 'pages-inv-open', 'inline');
    try {
      const page = s.page;
      const status = page.locator(`${VIEW} .pg-status`);
      /** What "Show which" lists, read without taking the keyboard from the box. */
      const listed = () =>
        page.evaluate(() => {
          const which = document.querySelector<HTMLButtonElement>('.pg-which');
          if (!which || which.hidden) return [];
          const open = which.getAttribute('aria-expanded') === 'true';
          if (!open) which.click();
          const out = [...document.querySelectorAll('.pg-unlike li')].map(
            (li) => li.textContent ?? '',
          );
          if (!open) which.click();
          return out;
        });
      await s.step({ k: 'rest' });
      await expect(status).toHaveText('Matches the PDF');
      await s.step({ k: 'click', anchor: 'Osprey' });
      await s.step({ k: 'formula', anchor: 'Wren' });
      const field = page.getByRole('textbox', { name: 'LaTeX of formula' });
      await expect(field).toBeFocused();
      await expect(status).toHaveText(
        'Approximate: 1 part of this page isn’t drawn as in the PDF yet.',
      );
      await expect
        .poll(listed)
        .toEqual([
          expect.stringMatching(
            /^Page 1: the paragraph “Each answer was written…” has a formula open for editing: its line is (drawn tighter than in the PDF while the box is open|too wide for the column while the box is open, and runs onto a line the PDF does not have)\.$/,
          ),
        ]);
      // The same with a draft that is not valid LaTeX in the box.
      await s.step({ k: 'formulaEdit', how: 'break' });
      await expect(field).toBeFocused();
      await expect(status).toHaveText(
        'Approximate: 1 part of this page isn’t drawn as in the PDF yet.',
      );
      expect(await listed()).toEqual([expect.stringContaining('has a formula open for editing')]);
      // Put right and left: the paragraph is on TeX's lines again, and the page says so.
      await page.keyboard.press('End');
      await page.keyboard.type('}', { delay: 80 });
      await expect(field).toHaveValue('\\sqrt{n}');
      await page.keyboard.press('Escape');
      await expect(field).toBeHidden();
      await expect(status).toHaveText('Matches the PDF');
      expect(await s.honest('the formula box is left'), 'the measure agrees').toBe(
        'Matches the PDF',
      );
    } finally {
      await s.close();
    }
  });

  test('a click after Heron takes the arrow keys from a selected picture', async ({ browser }) => {
    const s = await Session.open(browser, 'pages-inv-picture-to-formula', 'inline');
    try {
      const { page, model } = s;
      expect(await s.picture('figure', 'none')).toBeUndefined();
      expect(await s.openFormula('Heron')).toBeUndefined();
      const field = page.getByRole('textbox', { name: 'LaTeX of formula' });
      await expect(field).toHaveValue('\\bar{x} = 0.7');
      await s.saved({ exact: [model] }, 'moving from the picture into the formula saves no edits');
      await field.fill('\\bar{x} = 0.8');
      await field.press('Escape');
      await expect(field).toBeHidden();
      await expect(page.locator(GALLEY)).toBeFocused();
      await s.saved(
        { exact: [model.replace('$\\bar{x} = 0.7$ Heron', '$\\bar{x} = 0.8$ Heron')] },
        'only the formula beside Heron changes',
      );
    } finally {
      await s.close();
    }
  });

  test('INV-10: toolbar Equation returns focus after a table and two Deletes', async ({
    browser,
  }) => {
    test.setTimeout(10 * 60_000);
    const s = await Session.open(browser, 'pages-inv-equation-focus', 'inline');
    try {
      const { page } = s;
      const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
      const equation = toolbar.getByRole('button', { name: 'Equation', exact: true });
      const box = page.getByRole('dialog', { name: 'Insert an equation' });
      expect(await s.click('Swift')).toBeUndefined();
      await page.keyboard.press('ControlOrMeta+Alt+t');
      const table = page.getByRole('dialog', { name: 'Insert a table' });
      await expect(table).toBeVisible();
      await table.getByLabel('Caption').fill('Tally zq1.');
      await table.getByRole('button', { name: 'Insert' }).click();
      await expect(table).toBeHidden();
      await expect(page.locator(GALLEY)).toBeFocused();
      const before = s.model.split('\n\n\\section{Results}');
      expect(before).toHaveLength(2);
      const throughTable = `${before[0]}\n\n${TABLE(1)}`;
      const afterTable = `\n\n\\section{Results}${before[1]}`;
      const withTable = throughTable + afterTable;
      await s.saved({ exact: [withTable] }, 'Table goes after the Swift paragraph');
      await page.keyboard.press('Delete');
      await page.keyboard.press('Delete');
      await s.saved({ exact: [withTable] }, 'Delete at the empty paragraph leaves the file intact');

      await equation.click();
      await expect(toolbar.locator('.note')).toHaveText(
        'The new paragraph is not in the paper until something is typed in it. Type in it first, then try again.',
      );
      await expect(box).toBeHidden();
      expect(
        await page.locator(GALLEY).evaluate((galley) => {
          const active = document.activeElement;
          return active === galley ? 'Pages text' : active?.textContent?.trim();
        }),
      ).toBe('Pages text');
      await page.keyboard.type('Fresh words');
      const paragraph = `${throughTable}\n\nFresh words`;
      await s.saved(
        { exact: [paragraph + afterTable] },
        'typing opens a paragraph after the table',
      );

      await equation.click();
      await expect(box.getByLabel('In the line')).toBeChecked();
      await box.getByLabel('LaTeX').fill('x^2');
      await box.getByRole('button', { name: 'Insert' }).click();
      await expect(box).toBeHidden();
      await page.keyboard.type(' kept.');
      await s.saved(
        { exact: [`${paragraph}$x^2$ kept.${afterTable}`] },
        'the equation and the next keystrokes are saved where the caret was',
      );
    } finally {
      await s.close();
    }
  });
}
