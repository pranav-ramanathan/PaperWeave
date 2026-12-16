// Pages, tables and figures without false alarms (G1-F29). The third G1 run (keyboard-sr F1 and
// F7, phd-student 5) found that a table or figure box raised alarms over edits that were fine:
//
// - Leaving an edited table or figure, alone in the paper, said "This block was changed by
//   someone else while it was open. What you type is not applied over it." and then "Table 1
//   saved." (3 tables and 1 figure out of 4). The edit was saved; the tester nearly typed the row
//   twice. The box took its own edit, arriving while it was being written, for a co-author's.
// - While typing in the box, the save status said "1 edit not saved: your table is not in the
//   paper." It is an edit that applies on leaving the box, not one that failed.
// - Just opening an unchanged figure or theorem box flipped "Matches the PDF" to "Approximate:
//   7–8 parts…", and closing it flipped it back.
// - A bare `%` in a table cell (`82% \\`) commented out the rest of the row, and the build failed
//   with five TeX errors on the wrong lines. Nothing in the box said so.
//
// Here, on article-basic with a figure added (the table and the figure are pictures from the
// PDF), every live region of the page is recorded from the moment the page is open, so that an
// alarm said for a moment and gone is still caught. The saved file is diffed after each edit.
// The real co-author case is kept: B, in Source, changes the table while A's box is open, and A's
// box still says so and does not write over B. Waits are on what the page says it is doing
// (`data-settled`, `atRest`, the field and the status), never on a clock. Runs only where the web
// server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, PAGES_SAID, PAGES_STATUS, person, run, showSource } from './helpers';
import { inviteAndJoin, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = PAGES_STATUS;
const SAID = PAGES_SAID;
const MINI = `${GALLEY} .pg-hard-wrap .pw-mini`;
const NOTE = `${GALLEY} .pg-hard-note`;
const SOURCE = '.editor .source .cm-content';
const MATCHES = 'Matches the PDF';

const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const BASIC = readFileSync(join(FIXTURES, 'main.tex'), 'utf8');
const REFS = readFileSync(join(FIXTURES, 'refs.bib'), 'utf8');

/** article-basic with a figure after the table: a box drawn from the PDF, as the table is. */
const FIGURE = String.raw`\begin{figure}[h]
  \centering
  \fbox{Replica A \quad merges \quad Replica B}
  \caption{Two replicas exchange their edits.}
  \label{fig:replicas}
\end{figure}`;
const WITH_FIGURE = BASIC.replace(
  'Latency grows with the number of writers',
  `${FIGURE}\n\nLatency grows with the number of writers`,
);

/** The row the keyboard-sr tester added, and the cell the PhD student typed. */
const ROW = String.raw`    5 & 19 & 61 \\`;
const END_TABULAR = '  \\end{tabular}';

/** The false alarm, in any of its words. */
const FALSE_ALARM = /changed by someone else|not applied/;

type B = { id: string; status: string; stale: boolean };
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
async function mapBuilds() {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const store = blobStore({
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
      S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
    });
    while (await lineMapNext(pool, store));
  } finally {
    await pool.end();
  }
}

/**
 * The paper on `page` has built, the worker has mapped the build, and the page is settled on it,
 * in the paper's own look, at rest, with `pictures` pictures painted.
 */
async function settledOn(page: Page, pictures: number) {
  await expect(page.locator(GALLEY)).toBeVisible({ timeout: 30_000 });
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status === 'succeeded' && !b.stale ? 'built' : (b?.status ?? 'waiting');
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('built');
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (
          await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`)
        ).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching|Not built yet/, {
    timeout: 90_000,
  });
  await expect
    .poll(
      () =>
        page
          .locator(`${GALLEY} .pg-hard-wrap[data-state="fresh"] canvas`)
          .evaluateAll(
            (cs) =>
              cs.filter((c) => (c as HTMLCanvasElement).width > 0 && c.getAttribute('aria-label'))
                .length,
          ),
      { message: 'every picture is painted', timeout: 60_000 },
    )
    .toBeGreaterThanOrEqual(pictures);
}

/**
 * Record, from now on, everything any live region of the page says (the page's own `.pg-said`,
 * the box's note, the save status, Pages' status), in order. `heard` reads it back.
 */
async function listen(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __heard: string[] };
    w.__heard = [];
    const last = new Map<Element, string>();
    const take = (said: boolean) => {
      for (const el of document.querySelectorAll('[role="status"], [aria-live], [role="alert"]')) {
        const text = (el.textContent ?? '').trim();
        if (said && text && last.get(el) !== text) w.__heard.push(text);
        last.set(el, text);
      }
    };
    // What is on screen already was said before: only what changes from now on is heard.
    take(false);
    new MutationObserver(() => take(true)).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
}
const heard = (page: Page) =>
  page.evaluate(() => (window as unknown as { __heard: string[] }).__heard.splice(0));

/** The whole text of the file, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** The editor's save status (not Pages' own status chip). */
const saveStatus = (page: Page) =>
  page
    .getByRole('region', { name: /^Editor for/ })
    .locator('.editor-bar')
    .getByRole('status');

/** Select a picture by a click on its middle, then open its LaTeX with Enter. */
async function openBox(page: Page, env: string) {
  const c = page.locator(`${GALLEY} .pg-hard-wrap[data-crop="${env}"] canvas`).first();
  await c.scrollIntoViewIfNeeded();
  await atRest(page);
  const box = (await c.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(`${GALLEY} .pg-hard-wrap.ProseMirror-selectednode`)).toHaveAttribute(
    'data-crop',
    env,
  );
  await page.keyboard.press('Enter');
  await expect(page.locator(MINI)).toBeFocused();
}

/** Put the field's caret just before `text` (the first place it is), as a click there would. */
const caretBefore = (page: Page, text: string) =>
  page.locator(MINI).evaluate((el, text) => {
    const t = el as HTMLTextAreaElement;
    const at = t.value.indexOf(text);
    if (at < 0) throw new Error(`${text} is not in the field`);
    t.setSelectionRange(at, at);
  }, text);

/** The edit of `env` is built, its picture is the new build's, and the page is at rest on it. */
async function redrawn(page: Page, env: string) {
  await expect(page.locator(`${GALLEY} .pg-hard-wrap[data-crop="${env}"]`)).toHaveAttribute(
    'data-state',
    'fresh',
    { timeout: 120_000 },
  );
  await atRest(page);
}

/** Two frames from now: Pages looks at its status once a frame (settle.ts `later`). */
const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

test.describe('tables and figures without false alarms (G1-F29)', () => {
  test('leaving an edited table or figure, alone in the paper, says "saved" and nothing of anyone else; while typing, "Editing"', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const { page, email } = await person(browser, 'pages-box-alone');
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(page, email, `Box alarms ${run}`, [
      { path: 'main.tex', text: WITH_FIGURE },
      { path: 'refs.bib', text: REFS },
    ]);
    await settledOn(page, 3);
    await listen(page);

    // Table 1: the keyboard-sr tester's row.
    await openBox(page, 'table');
    await caretBefore(page, END_TABULAR);
    await page.keyboard.type(ROW);
    await page.keyboard.press('Enter');
    // While the box holds the edit, it applies on leaving: no "not saved" alarm. (Soft: what
    // leaving says is looked at too, whatever this says.)
    await expect
      .soft(saveStatus(page))
      .toHaveText('Editing Table 1; changes apply when you leave the box.');
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    let want = WITH_FIGURE.replace(END_TABULAR, `${ROW}\n${END_TABULAR}`);
    await expect.poll(() => fileText(page)).toBe(want);
    await expect(page.locator(SAID)).toHaveText(/^Table 1 saved\./);
    await expect(saveStatus(page)).toHaveText('All edits saved.', { timeout: 15_000 });
    let said = await heard(page);
    expect(said.filter((s) => FALSE_ALARM.test(s))).toEqual([]);
    expect(said.filter((s) => /not saved/.test(s))).toEqual([]);
    await redrawn(page, 'table');

    // Figure 1: one space added.
    await openBox(page, 'figure');
    await caretBefore(page, '\\caption');
    await page.keyboard.type(' ');
    await expect(saveStatus(page)).toHaveText(
      'Editing Figure 1; changes apply when you leave the box.',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    want = want.replace('  \\caption{Two replicas', '   \\caption{Two replicas');
    await expect.poll(() => fileText(page)).toBe(want);
    await expect(page.locator(SAID)).toHaveText(/^Figure 1 saved\./);
    await expect(saveStatus(page)).toHaveText('All edits saved.', { timeout: 15_000 });
    said = await heard(page);
    expect(said.filter((s) => FALSE_ALARM.test(s))).toEqual([]);
    expect(said.filter((s) => /not saved/.test(s))).toEqual([]);
  });

  test('a co-author who changes the table in Source while the box is open is still told, and not written over', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const a = await person(browser, 'pages-box-a');
    const b = await person(browser, 'pages-box-b');
    for (const p of [a.page, b.page]) await p.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(a.page, a.email, `Box co-author ${run}`, [
      { path: 'main.tex', text: BASIC },
      { path: 'refs.bib', text: REFS },
    ]);
    await inviteAndJoin(a.page, b.page, b.email, 'editor');
    await settledOn(a.page, 1);
    await showSource(b.page);
    await expect(b.page.locator(SOURCE)).toContainText('Median (ms)');
    await listen(a.page);

    // A opens Table 1 and adds a row; B changes a cell of the same table in Source meanwhile.
    await openBox(a.page, 'table');
    await caretBefore(a.page, END_TABULAR);
    await a.page.keyboard.type(ROW);
    await a.page.keyboard.press('Enter');
    await b.page.locator(SOURCE).evaluate((content) => {
      type View = {
        state: { doc: { toString(): string } };
        dispatch(tr: { changes: { from: number; to: number; insert: string } }): void;
      };
      const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile!.root!
        .view!;
      const at = view.state.doc.toString().indexOf('3 & 11 & 38');
      view.dispatch({
        changes: { from: at, to: at + '3 & 11 & 38'.length, insert: '3 & 12 & 38' },
      });
    });
    const theirs = BASIC.replace('3 & 11 & 38', '3 & 12 & 38');
    await expect.poll(() => fileText(a.page)).toBe(theirs);
    // A's box says so at once, while it is open.
    await expect(a.page.locator(NOTE)).toHaveText(/changed by someone else while it was open/);
    // Leaving does not write over B's change, and does not say "saved".
    await a.page.keyboard.press('Escape');
    await expect(saveStatus(a.page)).toHaveText(/^1 edit not saved: conflict/);
    expect(await fileText(a.page)).toBe(theirs);
    const said = await heard(a.page);
    expect(said.filter((s) => /\bsaved\./.test(s) && !/not saved/.test(s))).toEqual([]);
  });

  test('opening an unchanged box is not counted as a difference: "Matches the PDF" stays', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const { page, email } = await person(browser, 'pages-box-matches');
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(page, email, `Box matches ${run}`, [
      { path: 'main.tex', text: BASIC },
      { path: 'refs.bib', text: REFS },
    ]);
    await settledOn(page, 1);
    await expect(page.locator(STATUS)).toHaveText(MATCHES);
    await listen(page);
    await openBox(page, 'table');
    // The page is laid out again with the box open, and has looked at its status since.
    await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
    await frames(page);
    await expect(page.locator(STATUS)).toHaveText(MATCHES);
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
    await frames(page);
    await expect(page.locator(STATUS)).toHaveText(MATCHES);
    // Never said otherwise for a moment either.
    expect((await heard(page)).filter((s) => /^Approximate/.test(s))).toEqual([]);
    expect(await fileText(page)).toBe(BASIC);
  });

  test('a bare % in a table cell is flagged in the box, and one key writes \\% instead', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const { page, email } = await person(browser, 'pages-box-percent');
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(page, email, `Box percent ${run}`, [
      { path: 'main.tex', text: BASIC },
      { path: 'refs.bib', text: REFS },
    ]);
    await settledOn(page, 1);
    await openBox(page, 'table');
    await caretBefore(page, END_TABULAR);
    // The PhD student's cell: a percent sign written as a bare %.
    await page.keyboard.type('    5 & 82%');
    await expect(page.locator(NOTE)).toBeVisible();
    await expect(page.locator(NOTE)).toContainText('Write \\% for a percent sign');
    await page.keyboard.type(' & 61 \\\\');
    await expect(page.locator(NOTE)).toContainText('Write \\% for a percent sign');
    // A comment of its own (a whole line, or after the row's end) is not a percent sign.
    await page.keyboard.press('Enter');
    // One key puts it right: the % becomes \%, the note goes, and the caret stays where it was.
    await page.keyboard.press('ControlOrMeta+.');
    await expect(page.locator(MINI)).toHaveValue(/5 & 82\\% & 61 \\\\\n {2}\\end\{tabular\}/);
    await expect(page.locator(NOTE)).toBeHidden();
    await page.keyboard.type('% a comment of mine');
    await page.keyboard.press('Enter');
    await expect(page.locator(NOTE)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect
      .poll(() => fileText(page))
      .toBe(
        BASIC.replace(END_TABULAR, `    5 & 82\\% & 61 \\\\\n% a comment of mine\n${END_TABULAR}`),
      );
    await expect(page.locator(SAID)).toHaveText(/^Table 1 saved\./);
  });

  test('a bare % still in a table box as it is left is saved as \\%, and said', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const { page, email } = await person(browser, 'pages-box-percent-left');
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(page, email, `Box percent left ${run}`, [
      { path: 'main.tex', text: BASIC },
      { path: 'refs.bib', text: REFS },
    ]);
    await settledOn(page, 1);
    await openBox(page, 'table');
    await caretBefore(page, END_TABULAR);
    // Saved as typed, the % hides the row's end, the next row runs into it, and the build fails.
    await page.keyboard.type('    5 & 82% & 61 \\\\');
    await page.keyboard.press('Enter');
    await expect(page.locator(NOTE)).toContainText('Write \\% for a percent sign');
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect
      .poll(() => fileText(page))
      .toBe(BASIC.replace(END_TABULAR, `    5 & 82\\% & 61 \\\\\n${END_TABULAR}`));
    await expect(page.locator(SAID)).toHaveText(
      /^Table 1 saved\. Its picture is redrawn after the next build\. \\% was written for the percent sign on line \d+\./,
    );
  });
});
