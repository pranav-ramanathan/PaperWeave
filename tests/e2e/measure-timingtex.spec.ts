// Pages, the breaker in the view (P17b): what may move while typing, and when (DESIGN 4.2, D1).
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
//
// - Typing 300 characters at the end of a paragraph never changes a line above the caret, with
//   either policy; once the caret leaves, the paragraph is broken whole again, as a fresh layout
//   of the same text breaks it.
// - The switch (Mod+Alt+Shift+B) changes the policy without a reload: every paragraph is broken
//   again at once, as a page opened with that policy breaks it, and switching back restores it.
// - Key to painted character, typing mid-paper on a long paper, with each policy (DESIGN 5's row;
//   its CI ceiling, 50 ms).
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { atRest, clickAfter, person, run, signIn, typingSaved } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;

const ROOT = `${VIEW} .pg-root`;

/**
 * The page is told that no build has a line map, and none is to come (404, as the server says
 * it). So it is never settled on TeX's lines: it stays as its own breaker and paginator set it,
 * which is what the timing row measures (settled, a build that lands part-way through would move
 * the lines under it; G1-F1, pages-settle.spec.ts). Not 202 ("not made yet"), which keeps the
 * page asking (as pages.spec.ts's `unsettled` does): with 202 the settler and the printed text
 * each asked again every 250 ms for a minute after every build (settle.ts, printedfeed.ts), and
 * the windows, which start after the first build, were full of those answers. In traces, every
 * frame in a window with no script and no rendering (45 to 149 ms, with under 2 ms of the main
 * thread's CPU) was a task delivering one of them: the rows timed the test's stand-in.
 */
const withoutLineMaps = (page: Page) =>
  page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 404, json: { error: 'This build has no line map.' } }),
  );
const SWITCH = 'ControlOrMeta+Alt+Shift+KeyB';

const VOCABULARY = (
  'the a measured signal of each run improves when its window is held steady and every ' +
  'sample is weighed against the noise floor that the instrument reports so that a ' +
  'reader can follow how one change in the method moves the result through the table ' +
  'below while the second experiment repeats it with fresh data from another site'
).split(' ');

/** Prose that reads as prose, the same every run. */
function prose(seed: number, words: number) {
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(VOCABULARY[Math.floor(rnd() * VOCABULARY.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}

/** A one-file `article` paper of about `pages` pages; paragraph 8 ends with "Quince." */
function article(pages: number) {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  const paras = Math.round(pages * 3.6);
  for (let i = 0; i < paras; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    let text = prose(i + 1, 70 + (i % 5) * 9);
    if (i === 8) text = text.replace(/\.$/, ' and ends with Quince.');
    parts.push(text, '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

async function openPaper(page: Page, name: string, main: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await settled(page, 'Quince.');
}

/** The file's text is in, the faces are loaded and no page is behind. */
async function settled(page: Page, text: string) {
  await expect(page.locator(GALLEY)).toContainText(text, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

/** Turn a policy on with the switch, from the keyboard, the caret in the text. */
async function switchTo(page: Page, policy: 'tex' | 'first-fit') {
  if ((await page.locator(ROOT).getAttribute('data-breaker')) === policy) return;
  if (!(await page.locator(GALLEY).evaluate((g) => g.contains(document.activeElement))))
    await clickAfter(page, GALLEY, 'Part 1');
  await page.keyboard.press(SWITCH);
  await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', policy);
}

type Shown = { text: string; left: number; top: number; right: number };

/**
 * The lines of the paragraph holding `marker`, each with its box from the view's root (the same
 * at any scroll), and which of them holds the caret (the last if the caret is in none).
 */
const linesOf = (page: Page, marker: string) =>
  page.evaluate(
    ({ root, marker }) => {
      const r = document.querySelector(root)!;
      const o = r.getBoundingClientRect();
      const p = [...r.querySelectorAll('.pg-galley p')].find((e) =>
        e.textContent!.includes(marker),
      );
      if (!p) return null;
      const spans = [...p.querySelectorAll<HTMLElement>('[data-line]')];
      const focus = document.getSelection()?.focusNode ?? null;
      const at = spans.findIndex((s) => focus && s.contains(focus));
      // A line as it is seen: its text without the spaces it ends in (which the element of a line
      // in a block split between pages holds, and another line's does not), and that text's box.
      const lines = spans.map((s) => {
        const text = s.textContent!.trimEnd();
        const nodes: Text[] = [];
        const walk = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text);
        const range = document.createRange();
        if (!nodes.length) return { text, left: 0, top: 0, right: 0 };
        range.setStart(nodes[0], 0);
        let left = text.length;
        for (const n of nodes) {
          if (left <= n.data.length) {
            range.setEnd(n, left);
            break;
          }
          left -= n.data.length;
        }
        const b = range.getBoundingClientRect();
        return { text, left: b.left - o.left, top: b.top - o.top, right: b.right - o.left };
      });
      return { lines, caret: at < 0 ? spans.length - 1 : at };
    },
    { root: ROOT, marker },
  );

/** Every paragraph's lines, as the text of each: what the policy decides. */
const allLines = (page: Page) =>
  page.evaluate(
    (galley) =>
      [...document.querySelectorAll(`${galley} :is(p, h2, h3, h4, li)`)].map((p) =>
        [...p.querySelectorAll('[data-line]')].map((s) => s.textContent!.trimEnd()),
      ),
    GALLEY,
  );

/** How many paragraphs are broken differently, and how many lines each layout has. */
function compare(a: string[][], b: string[][]) {
  let differ = 0;
  for (let i = 0; i < a.length; i++) if (a[i].join('\n') !== b[i]?.join('\n')) differ++;
  const count = (x: string[][]) => x.reduce((n, p) => n + p.length, 0);
  return { paragraphs: a.length, differ, linesA: count(a), linesB: count(b) };
}

const same = (a: Shown, b: Shown) =>
  a.text === b.text &&
  Math.abs(a.left - b.left) <= 0.5 &&
  Math.abs(a.top - b.top) <= 0.5 &&
  Math.abs(a.right - b.right) <= 0.5;

for (const policy of ['tex', 'first-fit'] as const) {
  test(`typing 300 characters at a paragraph's end never changes a line above the caret (${policy})`, async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    const { page, email } = await person(browser, `pages-typing-${policy}`);
    await page.goto('/sign-in');
    await signIn(page, email);
    await openPaper(page, `Typing ${policy}`, article(3));
    await switchTo(page, policy);

    await clickAfter(page, GALLEY, 'Quince.');
    const typed = ` ${prose(97, 60)}`.slice(0, 300).padEnd(300, ' x');
    expect(typed).toHaveLength(300);
    let before = (await linesOf(page, 'Quince'))!;
    const start = before.lines.length;
    const moved: string[] = [];
    let compared = 0;
    for (let k = 0; k < typed.length; k++) {
      await page.keyboard.type(typed[k]);
      const now = (await linesOf(page, 'Quince'))!;
      // The lines above the caret's line, before the key and after it.
      const above = Math.min(before.caret, now.caret);
      for (let i = 0; i < above; i++) {
        compared++;
        if (!same(before.lines[i], now.lines[i]))
          moved.push(
            `key ${k + 1}, line ${i + 1}: ${JSON.stringify([before.lines[i], now.lines[i]])}`,
          );
      }
      before = now;
    }
    const typedLines = before.lines;
    console.log(
      `pages typing (${policy}): ${JSON.stringify({ keys: typed.length, linesBefore: start, linesAfter: typedLines.length, comparisons: compared, moved: moved.length })}`,
    );
    expect(moved).toEqual([]);
    expect(typedLines.length).toBeGreaterThan(start + 2);
    await expect(page.locator(GALLEY)).toContainText(typed.slice(-20).trim());

    // The caret leaves: the paragraph is broken whole, as a fresh layout breaks the same text.
    await clickAfter(page, GALLEY, 'Part 1');
    // The editor hears of the click's caret from the browser a moment later; then a frame.
    await page.waitForFunction(
      () => !!document.getSelection()?.focusNode?.parentElement?.closest('h2'),
    );
    await page.evaluate(
      () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
    );
    const left = (await linesOf(page, 'Quince'))!.lines.map((l) => l.text);
    await typingSaved(page);
    await page.reload();
    await settled(page, typed.slice(-20).trim());
    await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', policy);
    const fresh = (await linesOf(page, 'Quince'))!.lines.map((l) => l.text);
    expect(left).toEqual(fresh);
    const whileTyping = typedLines.map((l) => l.text);
    console.log(
      `pages typing (${policy}), on leaving: ${JSON.stringify({ lines: fresh.length, changedFromTyped: fresh.filter((t, i) => t !== whileTyping[i]).length })}`,
    );
  });
}

test('the switch changes the policy without a reload, and back', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-switch');
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Pages switch', article(3));
  const root = page.locator(ROOT);
  // TeX's breaker is the default (decision D1; policy.ts).
  await expect(root).toHaveAttribute('data-breaker', 'tex');
  const tex = await allLines(page);
  const text = await page.locator(GALLEY).textContent();
  const url = page.url();

  await page.evaluate(() => ((window as unknown as { __here: boolean }).__here = true));
  await clickAfter(page, GALLEY, 'Quince.');
  const t0 = Date.now();
  await page.keyboard.press(SWITCH);
  await expect(root).toHaveAttribute('data-breaker', 'first-fit');
  const switchMs = Date.now() - t0;
  await expect(page.getByText('Line breaking: first fit')).toBeVisible();
  const firstFit = await allLines(page);
  // Not reloaded: the page's own state is still there, and so is the address.
  expect(await page.evaluate(() => (window as unknown as { __here?: boolean }).__here)).toBe(true);
  expect(page.url()).toBe(url);
  const hyphens = await page.locator(`${GALLEY} .pg-hy`).count();
  const c = compare(firstFit, tex);
  console.log(
    `pages switch, first-fit against tex: ${JSON.stringify({ ...c, hyphens, switchMs })}`,
  );
  expect(c.differ).toBeGreaterThan(0);
  // The text is the same, to the byte; only where its lines end is not.
  expect(await page.locator(GALLEY).textContent()).toBe(text);

  // And back: exactly the lines there were.
  await page.keyboard.press(SWITCH);
  await expect(root).toHaveAttribute('data-breaker', 'tex');
  await expect(page.getByText('Line breaking: TeX')).toBeVisible();
  expect(await allLines(page)).toEqual(tex);

  // What the switch drew is what a page opened with first fit draws.
  await page.goto(`${url}${url.includes('?') ? '&' : '?'}breaker=first-fit`);
  await settled(page, 'Quince.');
  await expect(root).toHaveAttribute('data-breaker', 'first-fit');
  expect(await allLines(page)).toEqual(firstFit);
  // Remembered in this browser.
  await page.goto(url);
  await settled(page, 'Quince.');
  await expect(root).toHaveAttribute('data-breaker', 'first-fit');
});

/**
 * The view drawn in the paper's own look and at rest, and that drawing painted: where a timed
 * window starts (pages.spec.ts's `inItsLook`, where the why is). The look comes with the paper's
 * first build, asked for once the paper has been still for a moment, as it is between the two
 * windows: it landed in a window, and its redraw was a long task timed as a key's. A switch of
 * policy breaks every paragraph again, the far ones between keys: at rest, those are done too.
 */
async function inItsLook(page: Page) {
  // At most a minute of asking for the look (PagesView.ts), after a build of a second or two.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page, { held: true });
  // Two frames: the first is painted once the second begins.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  // The view the window starts in, to see that no new look drew it again under the keys.
  const root = (await page.locator(`${VIEW} .pg-root`).elementHandle())!;
  return { sameView: () => root.evaluate((r) => r.isConnected) };
}

/**
 * Event Timing: each keydown's duration from the press to the next paint (16 ms and more). And
 * what each frame over 50 ms ran (Long Animation Frames), printed with the row: a long task in the
 * window says what it was, whether a key's handler or something that came in beside the keys.
 */
async function observeKeys(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[]; __frames: string[] };
    w.__keys = [];
    w.__long = [];
    w.__frames = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') w.__keys.push(e.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    }).observe({ type: 'longtask' });
    type Script = { invoker: string; sourceFunctionName: string; duration: number };
    type Frame = PerformanceEntry & {
      scripts: Script[];
      renderStart: number;
      blockingDuration: number;
    };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Frame[]) {
        if (e.duration <= 50) continue;
        const ran = e.scripts.map(
          (s) => `${s.invoker} ${s.sourceFunctionName || '?'} ${Math.round(s.duration)}`,
        );
        // Rendering (style, layout, paint) is the end of the frame from renderStart; 0: none.
        const render = e.renderStart ? e.startTime + e.duration - e.renderStart : 0;
        w.__frames.push(
          `${Math.round(e.duration)} ms (render ${Math.round(render)}, blocking ` +
            `${Math.round(e.blockingDuration)}): ${ran.join(', ') || 'no script'}`,
        );
      }
    }).observe({ type: 'long-animation-frame' });
  });
}

async function typeTimed(page: Page, n: number) {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[]; __frames: string[] };
    w.__keys.length = 0;
    w.__long.length = 0;
    w.__frames.length = 0;
  });
  const text = 'measured signal improves ';
  for (let i = 0; i < n; i++) {
    const k = text[i % text.length];
    await page.keyboard.press(k === ' ' ? 'Space' : k);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(200);
  const got = await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[]; __frames: string[] };
    return { keys: [...w.__keys], long: [...w.__long], frames: [...w.__frames] };
  });
  // A key that is not reported took under 16 ms; it is counted as 16.
  const times = [...got.keys, ...Array(Math.max(0, n - got.keys.length)).fill(16)].sort(
    (a, b) => a - b,
  );
  const at = (p: number) => times[Math.min(n - 1, Math.ceil(p * n) - 1)];
  return {
    keys: n,
    medianMs: at(0.5),
    p95Ms: at(0.95),
    maxMs: times[n - 1],
    over16: got.keys.filter((d) => d > 16).length,
    longTasks: got.long.length,
    longTaskMaxMs: Math.max(0, ...got.long),
    frames: got.frames,
  };
}

// Tagged @timing: it runs in the `timing` project, alone, after the others (playwright.config.ts).
test(
  'key to painted character, typing mid-paper: within the budget with either policy',
  { tag: '@timing' },
  async ({ browser }) => {
    test.setTimeout(300_000);
    const { page, email } = await person(browser, 'pages-typing-keys');
    await withoutLineMaps(page);
    await page.goto('/sign-in');
    await signIn(page, email);
    // In the paper's own look, with Latin Modern, 36 pages' worth of text set on 27 sheets, too few
    // for the wait below; 40 set on 30.
    await openPaper(page, 'Pages typing keys', article(40));
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
    await expect(page.locator(`${VIEW} .pg-sheet`).nth(27)).toBeAttached({ timeout: 30_000 });
    const sheets = await page.locator(`${VIEW} .pg-sheet`).count();
    await observeKeys(page);
    const rows: Record<string, Awaited<ReturnType<typeof typeTimed>>> = {};
    for (const [policy, nth] of [
      ['first-fit', 65],
      ['tex', 70],
    ] as const) {
      await switchTo(page, policy);
      // Mid-paper: a paragraph half way down.
      const para = page.locator(`${GALLEY} p`).nth(nth);
      await para.scrollIntoViewIfNeeded();
      await para.locator('[data-line]').first().click();
      const drawn = await inItsLook(page);
      const r = await typeTimed(page, 200);
      rows[policy] = r;
      console.log(
        `pages, key to painted character (${sheets} pages, ${policy}): ${JSON.stringify(r)}`,
      );
      await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
      expect(await drawn.sameView(), 'the view was not drawn again in the window').toBe(true);
    }
    for (const r of Object.values(rows)) {
      // DESIGN 5: the CI ceiling of the row (the target is one frame, 16 ms).
      expect(r.p95Ms).toBeLessThanOrEqual(50);
      expect(r.longTaskMaxMs).toBeLessThanOrEqual(50);
    }
  },
);

// ---- measuring only (never merged): which key is long on CI, and is there CPU behind it ----
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync as rf, writeFileSync as wf } from 'node:fs';
import { gzipSync } from 'node:zlib';

type Ev = {
  name: string;
  ph: string;
  pid: number;
  tid: number;
  ts: number;
  dur: number;
  tdur?: number;
  args?: { data?: { type?: string; functionName?: string }; type?: string; usedHeapSizeBefore?: number; usedHeapSizeAfter?: number };
};

/** Per key: the task that dispatched its `input`, wall and CPU (thread time), and what was in it. */
function analyse(buf: Buffer, k: number[][]) {
  const parsed = JSON.parse(buf.toString('utf8'));
  const ev: Ev[] = parsed.traceEvents ?? parsed;
  const cnt = new Map<string, number>();
  for (const e of ev)
    if (e.name === 'EventDispatch' && e.args?.data?.type === 'input')
      cnt.set(`${e.pid}:${e.tid}`, (cnt.get(`${e.pid}:${e.tid}`) ?? 0) + 1);
  const main = [...cnt].sort((a, b) => b[1] - a[1])[0][0];
  const mine = ev
    .filter((e) => `${e.pid}:${e.tid}` === main && e.ph === 'X')
    .sort((a, b) => a.ts - b.ts);
  const tasks = mine.filter((e) => e.name === 'RunTask');
  const inputs = mine.filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'input');
  const t0 = inputs[0].ts;
  const ms = (us: number | undefined) => Math.round((us ?? 0) / 100) / 10;
  const what = (task: Ev) => {
    const agg = new Map<string, number>();
    for (const e of mine) {
      if (e === task || e.ts < task.ts || e.ts + e.dur > task.ts + task.dur) continue;
      if (e.ts > task.ts + task.dur) break;
      if (e.name === 'RunTask' || e.name.startsWith('ThreadController') || e.name === 'v8.callFunction') continue;
      const n = e.name + (e.args?.data?.type ? `:${e.args.data.type}` : '') + (e.args?.data?.functionName ? `:${e.args.data.functionName}` : '');
      agg.set(n, (agg.get(n) ?? 0) + (e.tdur ?? e.dur));
    }
    return [...agg].filter(([, v]) => v > 1000).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([n, v]) => `${n} ${ms(v)}`).join(', ');
  };
  const keys = inputs.map((inp, i) => {
    const t = tasks.find((t) => t.ts <= inp.ts && inp.ts <= t.ts + t.dur)!;
    return { i, t, wall: ms(t.dur), cpu: ms(t.tdur), lines: k[i]?.[1], len: k[i]?.[2] };
  });
  const cpus = keys.map((x) => x.cpu).sort((a, b) => a - b);
  const q = (p: number) => cpus[Math.min(cpus.length - 1, Math.floor(p * cpus.length))];
  const keyTask = new Map(keys.map((x) => [x.t, x]));
  const long = tasks
    .filter((t) => t.dur > 35_000 || (t.tdur ?? 0) > 20_000)
    .filter((t, i, a) => !a.some((o) => o !== t && o.ts <= t.ts && t.ts + t.dur <= o.ts + o.dur))
    .map((t) => {
      const key = keyTask.get(t);
      return `@${Math.round((t.ts - t0) / 1000)}ms ${key ? `KEY ${key.i} (lines ${key.lines}, len ${key.len})` : 'not a key'} wall ${ms(t.dur)} cpu ${ms(t.tdur)}: ${what(t)}`;
    });
  const gcs = mine
    .filter((e) => e.name === 'MajorGC' || (e.name === 'MinorGC' && (e.tdur ?? e.dur) > 5000))
    .map((e) => `@${Math.round((e.ts - t0) / 1000)}ms ${e.name} cpu ${ms(e.tdur)} wall ${ms(e.dur)} heap ${Math.round((e.args?.usedHeapSizeBefore ?? 0) / 1e6)}>${Math.round((e.args?.usedHeapSizeAfter ?? 0) / 1e6)}MB`);
  const top = [...keys].sort((a, b) => b.cpu - a.cpu).slice(0, 5).map((x) => `key ${x.i}: cpu ${x.cpu} wall ${x.wall}`);
  const topWall = [...keys].sort((a, b) => b.wall - a.wall).slice(0, 5).map((x) => `key ${x.i}: wall ${x.wall} cpu ${x.cpu}`);
  const pid = Number(main.split(':')[0]);
  const stalls = tasks
    .filter((t) => t.dur - (t.tdur ?? 0) > 20_000)
    .filter((t, i, a) => !a.some((o) => o !== t && o.ts <= t.ts && t.ts + t.dur <= o.ts + o.dur))
    .map((t) => ({ at: Math.round((t.ts - t0) / 1000), key: keyTask.get(t)?.i ?? -1, ts: t.ts, end: t.ts + t.dur, wall: ms(t.dur), cpu: ms(t.tdur), pid }));
  return { stalls, keys: keys.length, cpuMedian: q(0.5), cpuP95: q(0.95), cpuMax: cpus[cpus.length - 1], top, topWall, long, gcs };
}

for (let rep = 1; rep <= (Number(process.env.M_REPS) || 1); rep++)
  test(`measure keys ${rep}`, { tag: '@measure' }, async ({ browser }) => {
    test.setTimeout(600_000);
    const OUT = process.env.M_OUT ?? 'test-results/measure';
    mkdirSync(OUT, { recursive: true });
    const rate = Number(process.env.M_THROTTLE) || 1;
    const prof = process.env.M_PROFILE === '1';
    const { page, email } = await person(browser, `pages-typing-keys-${rep}`);
    const checks = { started: 0, pending: 0, lastStart: 0 };
    page.on('request', (r) => {
      if (!/\/grammar\?file=/.test(r.url())) return;
      checks.started++;
      checks.pending++;
      checks.lastStart = Date.now();
    });
    const over = (r: { url(): string }) => {
      if (/\/grammar\?file=/.test(r.url())) checks.pending--;
    };
    page.on('requestfinished', over);
    page.on('requestfailed', over);
    let lastEdit = Date.now();
    await withoutLineMaps(page);
    await page.goto('/sign-in');
    await signIn(page, email);
    await openPaper(page, `Pages typing keys ${rep}`, article(40));
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
    await expect(page.locator(`${VIEW} .pg-sheet`).nth(27)).toBeAttached({ timeout: 30_000 });
    await observeKeys(page);
    await page.evaluate(() => {
      const w = window as unknown as { __k: unknown[] };
      w.__k = [];
      document.addEventListener(
        'beforeinput',
        () => {
          const n = document.getSelection()?.focusNode;
          const p = (n instanceof Element ? n : n?.parentElement)?.closest('p');
          w.__k.push([performance.now(), p?.querySelectorAll('[data-line]').length ?? -1, p?.textContent?.length ?? -1]);
        },
        true,
      );
    });
    const cdp = await page.context().newCDPSession(page);
    for (const [policy, nth] of [
      ['first-fit', 65],
      ['tex', 70],
    ] as const) {
      await switchTo(page, policy);
      const para = page.locator(`${GALLEY} p`).nth(nth);
      await para.scrollIntoViewIfNeeded();
      await para.locator('[data-line]').first().click();
      await inItsLook(page);
      if (process.env.M_QUIET === '1') {
        const t = Date.now();
        await expect
          .poll(() => checks.lastStart > lastEdit && checks.pending === 0, { timeout: 60_000, intervals: [100] })
          .toBe(true);
        console.log(`QUIET ${JSON.stringify({ rep, policy, waitedMs: Date.now() - t, checks: checks.started })}`);
      }
      await page.evaluate(() => ((window as unknown as { __k: unknown[] }).__k.length = 0));
      if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      const schedFile = `${OUT}/${rep}-${policy}.sched.json`;
      const sudo = process.env.M_SUDO === '1';
      const sampler = spawn(sudo ? 'sudo' : process.execPath, [...(sudo ? ['-n', process.execPath] : []), process.env.M_SCHED ?? 'tests/e2e/measure-sched.mjs', schedFile], { stdio: 'inherit' });
      await browser.startTracing(page, {
        categories: ['toplevel', 'mojom', 'ipc', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'disabled-by-default-v8.gc'],
      });
      if (prof) {
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
        await cdp.send('Profiler.start');
        await page.waitForTimeout(1500);
      }
      const r = await typeTimed(page, Number(process.env.M_KEYS) || 200);
      lastEdit = Date.now();
      console.log(`CHECKS ${JSON.stringify({ rep, policy, started: checks.started, pending: checks.pending })}`);
      let profile: unknown = null;
      if (prof) ({ profile } = await cdp.send('Profiler.stop'));
      const buf = await browser.stopTracing();
      if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const k = await page.evaluate(() => (window as unknown as { __k: number[][] }).__k);
      const a = analyse(buf, k);
      wf(`${schedFile}.stop`, '');
      if (!sudo) sampler.kill('SIGTERM');
      await new Promise((done) => sampler.on('exit', done));
      const sched = JSON.parse(rf(schedFile, 'utf8')) as {
        samples: [number, ...unknown[]][];
        hogs: [number, Record<string, [string, number]>][];
        stacks: [number, number, string][];
      };
      for (const st of a.stalls) {
        // The samples around the task: the last before it and the first after it.
        const i0 = Math.max(0, sched.samples.findIndex((x) => x[0] >= st.ts) - 1);
        let i1 = sched.samples.findIndex((x) => x[0] >= st.end);
        if (i1 < 0) i1 = sched.samples.length - 1;
        const s0 = sched.samples[i0];
        const s1 = sched.samples[i1];
        const of = (row: unknown[]) => (row.slice(1, -1) as number[][]).find((x) => x[0] === st.pid);
        const [c0, c1] = [of(s0), of(s1)];
        const [m0, m1] = [s0[s0.length - 1] as number[], s1[s1.length - 1] as number[]];
        let gap = 0;
        for (let i = i0 + 1; i <= i1; i++) gap = Math.max(gap, sched.samples[i][0] - sched.samples[i - 1][0]);
        const h0 = [...sched.hogs].reverse().find((h) => h[0] <= st.ts) ?? sched.hogs[0];
        const h1 = sched.hogs.find((h) => h[0] >= st.end) ?? sched.hogs[sched.hogs.length - 1];
        const used = Object.entries(h1[1])
          .map(([p, [comm, ticks]]) => [comm, p, ticks - (h0[1][p]?.[1] ?? 0)] as const)
          .filter((x) => x[2] > 0)
          .sort((x, y) => y[2] - x[2])
          .slice(0, 6)
          .map(([comm, p, d]) => `${comm}(${p}${Number(p) === st.pid ? ', the page' : ''}) ${d * 10}ms`);
        console.log(
          `STALL ${JSON.stringify({
            rep,
            policy,
            at: st.at,
            key: st.key,
            wall: st.wall,
            cpu: st.cpu,
            sampledMs: Math.round((s1[0] - s0[0]) / 100) / 10,
            // The kernel's account of the page's main thread over the samples around the task.
            onCpuMs: c0 && c1 ? Math.round((c1[1] - c0[1]) / 1e5) / 10 : null,
            waitingForCpuMs: c0 && c1 ? Math.round((c1[2] - c0[2]) / 1e5) / 10 : null,
            // The machine, in ticks of 10 ms summed over its CPUs: busy, idle, steal.
            machine: { busy: m1[0] + m1[1] + m1[2] + m1[5] + m1[6] - (m0[0] + m0[1] + m0[2] + m0[5] + m0[6]), idle: m1[3] - m0[3], iowait: m1[4] - m0[4], steal: m1[7] - m0[7] },
            // The kernel's stack of the page's main thread, each time it changed, from just before the task.
            kernel: [
              ...sched.stacks.filter((x) => x[1] === st.pid && x[0] < st.ts).slice(-1),
              ...sched.stacks.filter((x) => x[1] === st.pid && x[0] >= st.ts && x[0] <= st.end),
            ].slice(0, 6).map((x) => `@${Math.round((x[0] - st.ts) / 100) / 10}ms ${x[2]}`),
            majorFaults: c0 && c1 ? c1[4] - c0[4] : null,
            minorFaults: c0 && c1 ? c1[3] - c0[3] : null,
            dirtyKb: (h0 as unknown as unknown[])[2],
            samplerMaxGapMs: Math.round(gap / 100) / 10,
            hogsOverMs: Math.round((h1[0] - h0[0]) / 1000),
            hogs: used,
          })}`,
        );
      }
      console.log(`MEASURE ${JSON.stringify({ rep, policy, rate, prof, row: r, ...a })}`);
      if (process.env.M_KEEP === '1' || a.long.length) {
        wf(`${OUT}/${rep}-${policy}.trace.json.gz`, gzipSync(buf));
        wf(`${OUT}/${rep}-${policy}.keys.json`, JSON.stringify({ row: r, k }));
        if (profile) wf(`${OUT}/${rep}-${policy}.cpuprofile.gz`, gzipSync(JSON.stringify(profile)));
      }
    }
  });
