// Pages, the performance budget of DESIGN 5 (docs/benchmarks.md has the rows and their ceilings).
// Every row that is measured in the browser is a test here that prints its number as
// `pages perf, <row>: {...}` and fails above the row's CI ceiling. The ceilings are the table's,
// not tighter and not looser. A row whose feature is not built yet is `test.fixme`, named by its
// row and by the task that builds it; the body is written out, so that the task only removes
// `fixme` (and fixes what the number says). Rows measured elsewhere (the breaker, the layout from
// nothing, the line map on the worker) are listed in docs/benchmarks.md with the file that has them.
//
// The rows that time typing and scrolling are about a paper that is open, not one being opened
// (the "first page readable" rows time that): they start once the page is settled (`settled`),
// and a row that one slow frame decides (a key's time, the longest task, the slowest frame) is
// measured in PASSES (five) passes and is the median pass. Every pass is printed.
//
// Run alone on its slot with nothing else building (TASKGRAPH "Running it in parallel"), with the
// web server started with PAGES=1. Without it the Pages rows are not run: the one test that is
// not about the view (the paper builds to 30 pages) is.
import { expect, type Page, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { choosePages, person, showSource, signIn } from './helpers';
import { importZip } from './start';
import { fixtureZip, generatePaper } from './pages-fixture';

/** The CI ceilings of DESIGN 5. */
export const CEILING = {
  keyMs: 50,
  longTaskMs: 50,
  windowMs: 50,
  otherPagesMs: 500,
  firstPageWarmMs: 2000,
  firstPageColdMs: 4000,
  frameMs: 100,
  heapMB: 300,
  domNodes: 50_000,
  bitmapMB: 150,
  settleMs: 2000,
  remoteKeyMs: 250,
} as const;

const results: Record<string, unknown> = {};
/** Print a row's number, and keep it for `test-results/pages-perf.json`. */
function tell(row: string, numbers: Record<string, number | string>) {
  results[row] = numbers;
  console.log(`pages perf, ${row}: ${JSON.stringify(numbers)}`);
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/pages-perf.json', JSON.stringify(results, null, 2));
}

const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
};
const round = (n: number) => +n.toFixed(2);

declare global {
  interface Window {
    __perf?: { keys: number[]; long: number[]; frames: number[]; pass?: number };
  }
}

/**
 * Before the page's scripts: collect the browser's own numbers. Event Timing reports only events
 * of 16 ms or more (its floor), so a key that is not reported took less, and is counted as 16.
 */
async function observe(page: Page) {
  await page.addInitScript(() => {
    const perf = { keys: [] as number[], long: [] as number[], frames: [] as number[] };
    window.__perf = perf;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') perf.keys.push(e.duration);
    }).observe({ type: 'event', durationThreshold: 16, buffered: true } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) perf.long.push(e.duration);
    }).observe({ type: 'longtask', buffered: true });
  });
}

/** `n` keys of the text, 70 ms apart, and each key's time (16 for one under the floor). */
async function typeKeys(page: Page, n: number, text = 'measured signal improves ') {
  await page.evaluate(() => {
    window.__perf!.keys.length = 0;
    window.__perf!.long.length = 0;
  });
  const keys = Array.from({ length: n }, (_, i) => text[i % text.length]);
  for (const k of keys)
    await page.keyboard
      .press(k === ' ' ? 'Space' : k, { delay: 0 })
      .then(() => page.waitForTimeout(70));
  await page.waitForTimeout(100);
  const got = await page.evaluate(() => ({
    keys: [...window.__perf!.keys],
    long: [...window.__perf!.long],
  }));
  const times = [...got.keys, ...Array(Math.max(0, n - got.keys.length)).fill(16)];
  return {
    keys: n,
    medianMs: round(percentile(times, 0.5)),
    p95Ms: round(percentile(times, 0.95)),
    maxMs: round(Math.max(...times)),
    reported: got.keys.length,
    longTasks: got.long.length,
    longTaskMaxMs: round(Math.max(0, ...got.long)),
  };
}

/** Frame times of `rAF` while the page is scrolled by the wheel from top to bottom. */
async function scrollFrames(page: Page, steps = 120) {
  await page.evaluate(() => {
    const frames = window.__perf!.frames;
    frames.length = 0;
    // Each pass its own loop, which stops when the pass ends (a pass after it starts another).
    const pass = (window.__perf!.pass = (window.__perf!.pass ?? 0) + 1);
    let last = performance.now();
    const tick = (now: number) => {
      if (window.__perf!.pass !== pass) return;
      frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(16);
  }
  return page.evaluate(() => {
    window.__perf!.pass! += 1;
    return [...window.__perf!.frames];
  });
}

/** Heap, DOM nodes and the area of canvases and bitmaps (4 bytes a pixel), as the page holds them now. */
const memory = (page: Page) =>
  page.evaluate(async () => {
    const m = (
      performance as unknown as {
        measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>;
      }
    ).measureUserAgentSpecificMemory;
    // It needs a cross-origin isolated page; where the page is not, the JS heap is what there is.
    let heap =
      (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ??
      0;
    if (m && window.crossOriginIsolated) heap = (await m.call(performance)).bytes;
    let pixels = 0;
    for (const c of document.querySelectorAll('canvas')) pixels += c.width * c.height;
    for (const i of document.querySelectorAll('img')) pixels += i.naturalWidth * i.naturalHeight;
    return {
      heapMB: heap / 1e6,
      domNodes: document.getElementsByTagName('*').length,
      bitmapMB: (pixels * 4) / 1e6,
    };
  });

/**
 * How many passes a row that one slow frame decides is measured in; the row is the median pass.
 * On CI's runners a key that takes 10 ms of the renderer's CPU has taken 50 to 80 ms on the clock
 * now and then, the renderer waiting for a CPU, and a busy runner does it in more than one pass:
 * with five, three would have to be hit. The row's number is what the page does, not what the
 * runner did once; work the page does in every pass is in every pass, and so in the median.
 */
const PASSES = 5;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const pagesOn = process.env.PAGES === '1';
const open = async (browser: Parameters<typeof person>[0], who: string) => {
  const { page, email } = await person(browser, who);
  await observe(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await fixtureZip());
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  // IEEEtran, in two columns, opens in Source (lib/pages/opens.ts): Pages, chosen for the file.
  if (pagesOn) await choosePages(page);
  return page;
};

/**
 * The paper as it is once open: its lines drawn, the build the import asked for done, its faces
 * loaded, no page behind (far.ts), and then a second with no long task. Before it, the first sync
 * of the text (60 to 80 ms in one task on CI), the faces arriving (a layout again), the far pages'
 * first steps and a TeX build on the same runner were still landing, and a row timed them with
 * its own keys.
 */
async function settled(page: Page) {
  const view = page.getByTestId('pages-view');
  await expect(view).toBeVisible();
  await page.locator('[data-testid="pages-view"] [data-line]').first().waitFor();
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 200_000 },
  );
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(view).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await quiet(page);
}

/** A second with no long task (at most 20 seconds of waiting for one). */
const quiet = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const end = performance.now() + 20_000;
        let last = performance.now();
        const seen = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) last = Math.max(last, e.startTime + e.duration);
        });
        seen.observe({ type: 'longtask' });
        const look = () => {
          const now = performance.now();
          if (now - last >= 1000 || now > end) {
            seen.disconnect();
            done();
          } else setTimeout(look, 100);
        };
        look();
      }),
  );

// In order, in one worker, and nothing else at the same time; but each row imports its own paper
// and depends on no other, so a row over its ceiling does not stop the rows after it from being
// measured (the job shows every row's number).
test.describe.configure({ mode: 'default' });
test.setTimeout(240_000);

test('the generated paper has its shape and builds to 30 pages', async ({ browser }) => {
  const shape = generatePaper();
  expect(shape.hard).toBe(15);
  expect(shape.blocks).toBeGreaterThanOrEqual(580);
  expect(shape.blocks).toBeLessThanOrEqual(640);
  expect(generatePaper().main).toBe(shape.main);

  const page = await open(browser, 'perf-fixture');
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await showSource(page);
  const pdf = page.locator('.build');
  await expect(pdf.getByRole('status')).toHaveText('The PDF is up to date.', { timeout: 200_000 });
  await expect(pdf.locator('.pdf-page[data-page="1"]')).toHaveAttribute(
    'aria-label',
    'Page 1 of 30',
    {
      timeout: 30_000,
    },
  );
  // The helpers are exercised on what exists (the source editor), so that a fault in them shows
  // here and not first in a row; the number is printed for reference and is not a row.
  await page.locator('.editor .cm-content').click();
  tell('reference: 40 keys in the source editor (not a row)', await typeKeys(page, 40));
  tell('fixture', {
    blocks: shape.blocks,
    paragraphs: shape.paragraphs,
    hard: shape.hard,
    bytes: shape.main.length,
  });
});

test.describe('the Pages view', () => {
  test.skip(!pagesOn, 'needs the web server started with PAGES=1');

  test('key to painted character, typing mid-paper (P17)', async ({ browser }) => {
    test.setTimeout(360_000);
    const page = await open(browser, 'perf-key');
    const view = page.getByTestId('pages-view');
    await settled(page);
    // Mid-paper: scroll to the middle; each pass types in a paragraph there of its own.
    await view.evaluate((el) => el.scrollIntoView());
    await page.mouse.wheel(0, 14_000);
    const passes = [];
    for (let i = 0; i < PASSES; i++) {
      const para = page.locator('[data-testid="pages-view"] p').nth(300 + 10 * i);
      // The box of a split paragraph can span both columns. Click its text, even when the
      // middle of the box is blank paper.
      await para.locator('[data-line]').first().click();
      await expect(view).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
      await quiet(page);
      passes.push(await typeKeys(page, 200));
    }
    const r = {
      p95Ms: median(passes.map((p) => p.p95Ms)),
      longTaskMaxMs: median(passes.map((p) => p.longTaskMaxMs)),
      passes: JSON.stringify(passes),
    };
    tell('key to painted character', r);
    expect(r.p95Ms).toBeLessThanOrEqual(CEILING.keyMs);
    expect(r.longTaskMaxMs).toBeLessThanOrEqual(CEILING.longTaskMs);
  });

  /**
   * Type into the paragraph (page 3) until a key adds a line to it, and time that key: from the
   * press to the frame painted after it, by the browser's clock (Event Timing), and (`others`) to
   * the view having no page behind (`data-pending` false), by the test's. The keys before it are
   * not in the number.
   */
  async function keyThatAddsALine(page: Page, others: boolean) {
    const view = page.getByTestId('pages-view');
    const para = page.locator('[data-testid="pages-view"] p').nth(20);
    await para.click();
    await page.keyboard.press('End');
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="pages-view"]')?.getAttribute('data-pending') ===
        'false',
      null,
      { timeout: 30_000 },
    );
    const before = await view.screenshot();
    const lines = () => para.locator('[data-line]').count();
    const n = await lines();
    for (let i = 0; i < 400; i++) {
      await page.evaluate(() => void (window.__perf!.keys.length = 0));
      const t0 = Date.now();
      await page.keyboard.press(i % 6 === 5 ? 'Space' : 'x');
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
      // By the test's clock: the key's round trips to the browser and back are in it, which on a
      // busy runner were most of it (a key of 20 to 44 ms of the renderer's CPU read 46 to 115).
      const clockMs = Date.now() - t0;
      if ((await lines()) > n) {
        if (others)
          await page.waitForFunction(
            () =>
              document.querySelector('[data-testid="pages-view"]')?.getAttribute('data-pending') ===
              'false',
            null,
            { timeout: 5000 },
          );
        // The window: the browser's own time for this key, from the press to the frame painted
        // after it (Event Timing, as the key row times keys; under 16 ms it is not reported, and
        // counts as 16). Its entry is reported after that frame: two frames later it is in.
        const keyMs = await page.evaluate(
          () =>
            new Promise<number>((done) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                  setTimeout(() => done(Math.max(16, ...window.__perf!.keys)), 50),
                ),
              ),
            ),
        );
        return {
          keys: i + 1,
          ms: others ? Date.now() - t0 : keyMs,
          clockMs,
          changed: String(!(await view.screenshot()).equals(before)),
        };
      }
      await page.waitForTimeout(40);
    }
    throw new Error('no key added a line');
  }

  test('an edit on page 3 that adds a line: window correct (P17)', async ({ browser }) => {
    test.setTimeout(360_000);
    const page = await open(browser, 'perf-window');
    await settled(page);
    // Each pass types on at the end of the same paragraph until it has one line more.
    const passes = [];
    for (let i = 0; i < PASSES; i++) {
      await quiet(page);
      passes.push(await keyThatAddsALine(page, false));
    }
    const r = { ms: median(passes.map((p) => p.ms)), passes: JSON.stringify(passes) };
    tell('edit on page 3: window', r);
    expect(r.ms).toBeLessThanOrEqual(CEILING.windowMs);
  });

  test('an edit on page 3: the other 27 pages correct (P16)', async ({ browser }) => {
    const page = await open(browser, 'perf-others');
    await settled(page);
    const r = await keyThatAddsALine(page, true);
    tell('edit on page 3: other pages', r);
    expect(r.ms).toBeLessThanOrEqual(CEILING.otherPagesMs);
  });

  for (const [name, warm, ceiling] of [
    ['first page readable, warm (P17)', true, CEILING.firstPageWarmMs],
    ['first page readable, cold (P17)', false, CEILING.firstPageColdMs],
  ] as const) {
    test(name, async ({ browser }) => {
      // Cold: the paper was imported a moment ago, with no build for its revision. Warm: the build
      // is done and the page has been open once, so the look, line map and fonts are cached.
      const page = await open(browser, `perf-first-${warm ? 'warm' : 'cold'}`);
      // The link was only clicked: the address is the file's once the view is up.
      await expect(page.getByTestId('pages-view')).toBeVisible();
      const url = page.url();
      if (warm) {
        await expect(
          page.locator('.build').getByRole('status', { includeHidden: true }),
        ).toHaveText('The PDF is up to date.', { timeout: 200_000 });
      }
      await page.goto('about:blank');
      const t0 = Date.now();
      await page.goto(url);
      await page.locator('[data-testid="pages-view"] [data-line]').first().waitFor();
      const ms = Date.now() - t0;
      tell(`first page, ${warm ? 'warm' : 'cold'}`, { ms });
      expect(ms).toBeLessThanOrEqual(ceiling);
    });
  }

  test('scrolling through 30 pages (P17)', async ({ browser }) => {
    const page = await open(browser, 'perf-scroll');
    const view = page.getByTestId('pages-view');
    await settled(page);
    const passes = [];
    for (let i = 0; i < PASSES; i++) {
      // From the top each time.
      await view.evaluate((el) => el.scrollIntoView());
      await page.mouse.wheel(0, -100_000);
      await quiet(page);
      const frames = await scrollFrames(page);
      passes.push({
        frames: frames.length,
        p95Ms: round(percentile(frames, 0.95)),
        maxMs: round(Math.max(...frames)),
      });
    }
    const r = {
      p95Ms: median(passes.map((p) => p.p95Ms)),
      maxMs: median(passes.map((p) => p.maxMs)),
      passes: JSON.stringify(passes),
    };
    tell('scrolling', r);
    expect(r.maxMs).toBeLessThanOrEqual(CEILING.frameMs);
  });

  test('memory, 30 pages open (P17, P28)', async ({ browser }) => {
    const page = await open(browser, 'perf-memory');
    await expect(page.getByTestId('pages-view')).toBeVisible();
    await scrollFrames(page, 60);
    const m = await memory(page);
    tell('memory', { heapMB: round(m.heapMB), domNodes: m.domNodes, bitmapMB: round(m.bitmapMB) });
    expect(m.heapMB).toBeLessThanOrEqual(CEILING.heapMB);
    expect(m.domNodes).toBeLessThanOrEqual(CEILING.domNodes);
    expect(m.bitmapMB).toBeLessThanOrEqual(CEILING.bitmapMB);
  });

  test.fixme('build finished to page settled (P21)', async ({ browser }) => {
    const page = await open(browser, 'perf-settle');
    const view = page.getByTestId('pages-view');
    await page.locator('[data-testid="pages-view"] p').nth(20).click();
    await page.keyboard.type('x');
    // From the build's ready (the PDF pane's own status, in the DOM though hidden) to the status.
    await page
      .locator('.build')
      .getByRole('status', { includeHidden: true })
      .filter({ hasText: 'The PDF is up to date.' })
      .waitFor({ state: 'attached', timeout: 90_000 });
    const t0 = Date.now();
    await expect(page.getByRole('status').filter({ hasText: 'Matches the PDF' })).toBeVisible({
      timeout: CEILING.settleMs,
    });
    const ms = Date.now() - t0;
    await view.waitFor();
    tell('settle', { ms });
    expect(ms).toBeLessThanOrEqual(CEILING.settleMs);
  });

  // Row "another person's keystroke to my page": today's test is tests/e2e/spike.spec.ts (a second
  // person on the same file, 250 ms); P17 points a copy of it at the Pages view and keeps the limit.
  test.fixme("another person's keystroke reaches my page (P17)", async () => {
    expect(CEILING.remoteKeyMs).toBe(250);
  });
});
