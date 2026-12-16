// Pages, the status (G1-F7): "Matches the PDF" only where the page is drawn as the PDF is. Every
// writing persona of the G1 run saw "Matches the PDF" over a page that did not: theorem markers
// drawn as raw LaTeX "after the next build" after a build, an equation drawn over the text, "ahead
// of the PDF" after a reload with no edit while Source said "up to date", "ahead" after an edit
// the page refused, and the refusal itself said in a toolbar that had scrolled away. Runs only
// where the web server was started with PAGES=1 (README.md, "Test slots").
//
// - (a) A paper with theorem environments, built and settled: each is drawn as the PDF prints it
//   (a picture of it from G1-F8, its own head and text since P32), and the list does not name
//   them; nothing says "Appears after the next build".
// - (b) A title made longer in Source, built and settled: the blocks after it are where the new
//   PDF has them (since G1-F22 the pages break where the build's do), and the status says so.
// - (c) article-basic, settled, as the fixture is (its `--` and quotes too): "Matches".
// - (d) Reloaded with no edit: Pages' status and Source's agree, and the status is a status.
// - (e) An edit the page refuses: not "ahead", and the refusal is on screen and read out.
// - (f) What the build printed catching up last (HARDFEED-POKE): the status is looked at again
//   then, not at the build pane's next poll, up to 5 s later.
// - (g) A tab behind others when its line map arrives: the page settles on the build and its
//   status says what it is, without waiting for the tab to be shown again.
// - (h) A tab behind others when its faces arrive: its estimated lines are broken and laid out,
//   and its status gets past "Built. Matching…", without waiting for the tab to be shown again.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { PAGES_STATUS, partsListed, person, run, showSource, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = PAGES_STATUS;
const MATCHES = 'Matches the PDF';
const AHEAD = 'Your text is ahead of the PDF.';
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string; stale: boolean };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
    lastGood: B | null;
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

/** A person, signed in, with a paper of these files imported and open in Pages. */
async function open(
  browser: Parameters<typeof person>[0],
  who: string,
  files: { path: string; text: string | Buffer }[],
) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(files.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  return page;
}

/**
 * The latest build has succeeded, its line map is made, and the page has settled on it, its status
 * past "Building…" and "Built. Matching…" (whatever it then says). Returns the build.
 */
async function settled(page: Page, after: string | null = null) {
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (!b || b.id === after) return 'waiting';
        if (b.status === 'succeeded' && !b.stale) build = b.id;
        return b.status;
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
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
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching|Not built yet/, {
    timeout: 90_000,
  });
  return build;
}

/**
 * What the status says, with the list the indicator's details hold (what "Show which" opened;
 * empty where there is none).
 */
async function said(page: Page) {
  const status = (await page.locator(STATUS).textContent()) ?? '';
  const parts = await partsListed(page);
  console.log(`pages status: ${JSON.stringify({ status, parts })}`);
  return { status, parts };
}

test('(a) a paper with theorem environments, built and settled, shows them as the PDF does', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-status-theorems', [
    {
      path: 'main.tex',
      text: [
        '\\documentclass[11pt]{article}',
        '\\usepackage{amsmath,amsthm}',
        '\\newtheorem{theorem}{Theorem}',
        '\\theoremstyle{definition}',
        '\\newtheorem{definition}{Definition}',
        '\\begin{document}',
        '',
        '\\section{Setting}',
        '',
        'Let the signal be observed through a noisy channel whose variance is known to the',
        'filter, and let every sample be drawn from the same stationary source.',
        '',
        '\\begin{definition}',
        'A pair is uniformly observable if its observability matrix has full rank for every',
        'window of a fixed length.',
        '\\end{definition}',
        '',
        '\\begin{theorem}',
        'For every time the spread of the ensemble stays below a bound that depends only on the',
        'noise of the model and on the constant of observability.',
        '\\end{theorem}',
        '',
        '\\begin{proof}',
        'Expand the square and use the tower property of the conditional expectation; the cross',
        'term vanishes because the noise is independent of the past.',
        '\\end{proof}',
        '',
        'The bound is uniform in time and holds for any ensemble of at least two members.',
        '',
        '\\end{document}',
        '',
      ].join('\n'),
    },
  ]);
  await settled(page);
  // Each environment is drawn as the PDF prints it, and is counted as drawn as in the PDF; none
  // is its LaTeX under a label. Until P32 each was the build's picture of it (G1-F8); now each is
  // its head as printed and its text (pages-theorem.spec.ts has the rest).
  await expect(page.locator(`${GALLEY} [data-crop]`)).toHaveCount(0);
  await expect(page.locator(`${GALLEY} .pg-thm-head`)).toHaveText([
    'Definition 1.',
    'Theorem 1.',
    'Proof.',
  ]);
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching/);
  const { parts } = await said(page);
  expect(parts.join('\n')).not.toMatch(/(theorem|definition|proof) is (not drawn|drawn from)/);
  await expect(page.locator(GALLEY)).not.toContainText('Appears after the next build');
  await expect(page.locator(GALLEY)).not.toContainText('\\begin{');
});

test('(b) a title made longer in Source, built and settled: the page follows the PDF and says "Matches the PDF"', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const main = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
  const page = await open(browser, 'pages-status-overlap', [
    { path: 'main.tex', text: main },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
  ]);
  const b0 = await settled(page);
  // As the PhD student did: the title made longer in Source, until it takes two lines.
  await showSource(page);
  const line = page.locator('.cm-line').filter({ hasText: '\\title{' }).first();
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type(
    ' in a Shared Editor, with Three Writers and a Network that Drops Packets',
  );
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }).click();
  await expect(page.locator(VIEW)).toBeVisible();
  await settled(page, b0);
  const { status, parts } = await said(page);
  // The PhD student's page said "Matches the PDF" here over text drawn on text (G1-F7); since
  // G1-F8 nothing was drawn over anything, but the blocks after the title were laid out again, off
  // the build's places, and the status said so. Since G1-F22 the pages break where the build's do,
  // whatever moved them: every block is where the new PDF has it, and the status may say so.
  // (pages-pagebreaks.spec.ts checks the places against the PDF itself, and the list's words.)
  expect(parts.join('\n')).not.toMatch(/is drawn over/);
  expect(parts.join('\n')).not.toMatch(/is not where the PDF has it/);
  expect(parts).toEqual([]);
  expect(status).toBe(MATCHES);
  // And it is the new PDF the page is drawn from: the title's picture is the longer title.
  await expect(page.locator(`${GALLEY} [data-crop="maketitle"] canvas`)).toHaveAttribute(
    'aria-label',
    /with Three Writers/,
  );
});

test('(c) a clean article-basic, settled, says "Matches the PDF"', async ({ browser }) => {
  test.setTimeout(360_000);
  // article-basic as the fixture is: its `--`, ``` `` ``` and `''` are drawn as the PDF has them (G1-F15).
  const main = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
  const page = await open(browser, 'pages-status-clean', [
    { path: 'main.tex', text: main },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
  ]);
  await settled(page);
  const { status, parts } = await said(page);
  expect(parts).toEqual([]);
  expect(status).toBe(MATCHES);
  await expect(page.locator(STATUS)).toHaveAttribute('role', 'status');
});

/** Pages' status and Source's (the build pane's, in the page though not shown in Pages). */
const both = (page: Page) =>
  page.evaluate((status) => {
    const pages = document.querySelector(status)?.textContent ?? '';
    const source = document.querySelector('.build [role="status"]')?.textContent ?? '';
    return { pages, source };
  }, STATUS);

test('(d) reloaded with no edit, Pages and Source agree about the PDF; the status is a status', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-status-reload', [
    { path: 'main.tex', text: readFileSync(join(FIXTURE, 'main.tex'), 'utf8') },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
  ]);
  const b0 = await settled(page);
  await page.reload();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', b0, { timeout: 90_000 });
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
  );
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching/, {
    timeout: 90_000,
  });
  const now = await both(page);
  console.log(`pages status after a reload: ${JSON.stringify(now)}`);
  // Nothing was typed: the PDF is the text, and both say so.
  expect(now.source).toBe('The PDF is up to date.');
  expect(now.pages).not.toBe(AHEAD);
  expect((await builds(page)).latest?.id).toBe(b0);
  // A status, read out when it changes: the same words as on screen.
  await expect(page.locator(STATUS)).toHaveAttribute('role', 'status');
  await expect(page.getByRole('status').filter({ hasText: now.pages })).toHaveCount(1);
});

test('(e) an edit the page refuses is not "ahead", and the refusal is on screen and read out', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const main = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
  const page = await open(browser, 'pages-status-refused', [
    { path: 'main.tex', text: main },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
  ]);
  const b0 = await settled(page);
  const before = await page.locator(STATUS).textContent();
  expect(before).not.toBe(AHEAD);
  // Typed on the table, as the reviewer did: scrolled to it, so the toolbar is out of sight.
  // (Its picture is named by the PDF's text since G1-F8: found by what it is.)
  const table = page.locator(
    `${GALLEY} .pg-hard-wrap:is([data-crop="table"], [data-crop="tabular"])`,
  );
  await table.first().scrollIntoViewIfNeeded();
  await table.first().click();
  await page.keyboard.type('x');
  // Not typed over the picture: the page says how to edit it instead (G1-F16).
  const refusal = page.getByText(/^Press Enter to edit Table\b/);
  await expect(refusal).toBeVisible();
  await expect(refusal).toBeInViewport();
  // Read out: in a live region.
  await expect(refusal).toHaveAttribute('aria-live', /polite|assertive/);
  // Nothing changed in the text: the PDF is still the text, and the status does not say "ahead".
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
  );
  await expect(page.locator(STATUS)).not.toHaveText(AHEAD);
  expect(await page.locator(STATUS).textContent()).toBe(before);
  expect((await builds(page)).latest?.id).toBe(b0);
});

test('(f) the status is looked at again when what the build printed catches up last', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-status-printed', [
    {
      path: 'main.tex',
      text: String.raw`\documentclass{article}
\begin{document}
A first paragraph, of plain words that print as they are written.

A second paragraph, also plain.
\end{document}
`,
    },
  ]);
  const b0 = await settled(page);
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', b0);
  // The printed feed (features/cites.ts) asks for a build's line map with no options, the settler
  // and the pictures' feed with `cache: 'no-store'`: the printed feed's answers are held, so that
  // what the build printed is the last thing the page takes from the build. And from `quiet` on,
  // the build pane's polls are never answered: none of them tells the page anything after. The
  // pictures' feed shares the pane's request (lib/shown.ts `together`), so no GET of the builds is.
  type Held = { held: (() => void)[]; quiet: boolean; polls: number };
  await page.evaluate(() => {
    const w = window as unknown as Held;
    const real = window.fetch.bind(window);
    Object.assign(w, { held: [], quiet: false, polls: 0 });
    window.fetch = (input, init) => {
      const url = String(input);
      if (!init && /\/builds\/[^/]+\/lines$/.test(url))
        return new Promise((ok, no) => w.held.push(() => void real(input).then(ok, no)));
      if (w.quiet && !init?.method && /\/builds$/.test(url)) {
        w.polls++;
        return new Promise(() => {});
      }
      return real(input, init);
    };
  });
  await page.locator(GALLEY).getByText('also plain').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Typed.');
  let b1 = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (!b || b.id === b0 || b.stale) return 'waiting';
        b1 = b.id;
        return b.status;
      },
      { message: 'the edit has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  await mapBuilds();
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', b1, { timeout: 90_000 });
  await expect(page.locator(STATUS)).toHaveAttribute('data-pdf', 'current', { timeout: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final');
  // Settled, but what the build printed is still to come: built, the page still being matched.
  expect(await page.evaluate(() => (window as unknown as Held).held.length)).toBeGreaterThan(0);
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', b0);
  await expect(page.locator(STATUS)).toHaveAttribute('data-state', 'built');
  await page.evaluate(() => void ((window as unknown as Held).quiet = true));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Held).polls), { timeout: 15_000 })
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    for (const go of (window as unknown as Held).held.splice(0)) go();
  });
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', b1);
  // With no poll to come, the status is past "Built. Matching…" all the same.
  await expect(page.locator(STATUS)).not.toHaveAttribute('data-state', 'built');
});

/**
 * Let `window.behind()` put this page behind others, as a browser hides a tab: Playwright keeps
 * every page shown, so what a hidden tab does is done here. `document.hidden` is true and a
 * `visibilitychange` is told; no animation frame runs, and no intersection or resize is told
 * (both are told as a frame is drawn); a timer waits at least a second (Chrome's throttling).
 */
async function behindOthers(tab: Page) {
  await tab.addInitScript(() => {
    let behind = false;
    Object.defineProperty(Document.prototype, 'hidden', { get: () => behind });
    Object.defineProperty(Document.prototype, 'visibilityState', {
      get: () => (behind ? 'hidden' : 'visible'),
    });
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) => frame((t) => void (behind || fn(t)));
    const timer = window.setTimeout.bind(window);
    window.setTimeout = ((fn: TimerHandler, ms = 0, ...a: unknown[]) =>
      timer(fn, behind ? Math.max(1000, ms) : ms, ...a)) as typeof setTimeout;
    for (const name of ['IntersectionObserver', 'ResizeObserver'] as const) {
      const Real = window[name] as unknown as new (
        fn: (...a: unknown[]) => void,
        o?: unknown,
      ) => object;
      Object.assign(window, {
        [name]: class extends Real {
          constructor(fn: (...a: unknown[]) => void, o?: unknown) {
            super((...a) => void (behind || fn(...a)), o);
          }
        },
      });
    }
    Object.assign(window, {
      behind: () => {
        behind = true;
        document.dispatchEvent(new Event('visibilitychange'));
      },
    });
  });
}

test('(g) a tab behind others settles on the build it has the line map of, and says so', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-status-behind', [
    { path: 'main.tex', text: readFileSync(join(FIXTURE, 'main.tex'), 'utf8') },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
  ]);
  const b0 = await settled(page);
  // The paper opened again in a fresh tab that is then put behind others (`behindOthers`).
  // The line maps are held until it is hidden, so that they arrive in a tab behind others.
  const tab = await page.context().newPage();
  await tab.setViewportSize({ width: 1280, height: 900 });
  await behindOthers(tab);
  let release = () => {};
  const held = new Promise<void>((go) => (release = go));
  await tab.route(/\/builds\/[^/]+\/lines$/, async (route) => {
    await held;
    await route.continue();
  });
  await tab.goto(page.url());
  await expect(tab.locator(STATUS)).toHaveAttribute('data-pdf', 'current', { timeout: 60_000 });
  await expect(tab.locator(STATUS)).toHaveAttribute('data-waiting', 'lines');
  await tab.evaluate(() => (window as unknown as { behind(): void }).behind());
  release();
  // Before, the settle waited for a frame that a hidden tab never draws: the map was fetched and
  // never applied, and the status said "Built. Matching the page to the PDF…" until the tab was
  // shown again.
  await expect(tab.locator(ROOT)).toHaveAttribute('data-settled', b0, { timeout: 30_000 });
  await expect(tab.locator(STATUS)).not.toHaveAttribute('data-waiting', 'lines');
  await expect(tab.locator(STATUS)).toHaveText(MATCHES, { timeout: 30_000 });
  expect(await tab.evaluate(() => document.hidden)).toBe(true);
});

test('(h) a tab behind others lays its lines out and reaches its status', async ({ browser }) => {
  test.setTimeout(360_000);
  // Long enough that the blocks far from the screen are first laid out on estimated lines, with
  // a formula in each, so that KaTeX's faces arrive after the first layout; a title block and,
  // far from the screen, a table, which are drawn from the build.
  const para = (i: number) =>
    `Paragraph ${i}: a chain with $h$ hydrophobic residues has at most $2h+1$ contacts, and the ` +
    `words around the formulas run on long enough to fill a few lines of the column each time.`;
  const page = await open(browser, 'pages-status-behind-layout', [
    {
      path: 'main.tex',
      text: [
        String.raw`\documentclass{article}`,
        String.raw`\title{Contacts in a chain}\author{A. Author}`,
        String.raw`\begin{document}\maketitle`,
        ...Array.from({ length: 120 }, (_, i) => para(i + 1)),
        String.raw`\begin{tabular}{lr}h & contacts \\ 1 & 3 \\ 2 & 5 \end{tabular}`,
        String.raw`\end{document}`,
      ].join('\n\n'),
    },
  ]);
  const b0 = await settled(page);
  // A fresh tab, hidden once it has heard the builds and before its faces have arrived: the faces
  // and the line maps are held until it is hidden.
  const tab = await page.context().newPage();
  await tab.setViewportSize({ width: 1280, height: 900 });
  await behindOthers(tab);
  let release = () => {};
  const held = new Promise<void>((go) => (release = go));
  const hold = async (route: import('@playwright/test').Route) => {
    await held;
    await route.continue();
  };
  await tab.route(/\/builds\/[^/]+\/lines$/, hold);
  await tab.route(/\.woff2?(\?|$)/, hold);
  await tab.goto(page.url(), { waitUntil: 'commit' });
  await expect(tab.locator(STATUS)).toHaveAttribute('data-pdf', 'current', { timeout: 60_000 });
  await tab.evaluate(() => (window as unknown as { behind(): void }).behind());
  release();
  // Before, a face that arrived in a hidden tab was laid out for in the next frame, which a hidden
  // tab never draws: until then the view was busy, its estimated lines were never broken, and the
  // status waited on the layout ("Built. Matching the page to the PDF…", data-waiting="layout").
  await expect(tab.locator(ROOT)).toHaveAttribute('data-settled', b0, { timeout: 30_000 });
  await expect(tab.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await expect(tab.locator(STATUS)).not.toHaveAttribute('data-waiting', /./, { timeout: 30_000 });
  await expect(tab.locator(STATUS)).toHaveText(/^(Matches the PDF|Approximate: )/);
  expect(await tab.evaluate(() => document.hidden)).toBe(true);
});
