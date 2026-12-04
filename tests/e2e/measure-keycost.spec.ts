// Measuring only (wip/pages/key-cost-ci, never merged): what a key costs in the Pages view, by
// the renderer's CPU (Chrome trace events: `dur` is wall time, `tdur` the thread's CPU time),
// and what runs in it (a CDP sampling profile, mapped through the production build's source
// maps). Three scenarios: pages-typing:323 and pages:465 (unsettled, the @timing tests), and the
// pages-perf key row (a settled paper). Writes test-results/keycost-<scenario>.json.
import { type CDPSession, expect, type Page, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { clickAfter, person, run, signIn } from './helpers';
import { importZip } from './start';
import { fixtureZip } from './pages-fixture';

const require = createRequire(import.meta.url);

test.skip(process.env.PAGES !== '1', 'needs PAGES=1');
test.describe.configure({ mode: 'default' });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const ROOT = `${VIEW} .pg-root`;
const PROFILE = process.env.KEYCOST_PROFILE !== '0';

const VOCABULARY = (
  'the a measured signal of each run improves when its window is held steady and every ' +
  'sample is weighed against the noise floor that the instrument reports so that a ' +
  'reader can follow how one change in the method moves the result through the table ' +
  'below while the second experiment repeats it with fresh data from another site'
).split(' ');
function prose(seed: number, words: number) {
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(VOCABULARY[Math.floor(rnd() * VOCABULARY.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}
function article(pages: number, extra: number) {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  const paras = Math.round(pages * 3.6) + extra;
  for (let i = 0; i < paras; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    let text = prose(i + 1, 70 + (i % 5) * 9);
    if (i === 4 && extra) text = text.replace(/\.$/, ' Marmalade sits here.');
    if (i === 8) text = text.replace(/\.$/, ' and ends with Quince.');
    parts.push(text, '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}
const unsettled = (page: Page) =>
  page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 202, json: { pending: true } }),
  );
async function openArticle(page: Page, name: string, main: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(GALLEY)).toContainText('Quince.', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  // The paper's own look in: its arrival draws the view again (a remount, not a key).
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
}
async function switchTo(page: Page, policy: 'tex' | 'first-fit') {
  if ((await page.locator(ROOT).getAttribute('data-breaker')) === policy) return;
  if (!(await page.locator(GALLEY).evaluate((g) => g.contains(document.activeElement))))
    await clickAfter(page, GALLEY, 'Part 1');
  await page.keyboard.press('ControlOrMeta+Alt+Shift+KeyB');
  await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', policy);
}
async function observeKeys(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys = [];
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') w.__keys.push(e.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    }).observe({ type: 'longtask' });
  });
}

/* ------------------------------------------------------------------ the probe */

type TraceEvent = {
  name: string;
  cat: string;
  ph: string;
  ts: number;
  dur?: number;
  tdur?: number;
  pid: number;
  tid: number;
  args?: { name?: string; data?: { type?: string } };
};
type CpuProfile = {
  nodes: {
    id: number;
    callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
    children?: number[];
  }[];
  startTime: number;
  samples: number[];
  timeDeltas: number[];
};

async function probe(page: Page) {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const events: TraceEvent[] = [];
  cdp.on('Tracing.dataCollected', (e) => events.push(...(e.value as unknown as TraceEvent[])));
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      recordMode: 'recordAsMuchAsPossible',
      includedCategories: [
        'toplevel',
        'devtools.timeline',
        '__metadata',
        ...(process.env.KEYCOST_LAYOUT === '1' ? ['disabled-by-default-devtools.timeline'] : []),
      ],
      excludedCategories: ['*'],
    },
  });
  if (PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 250 });
    await cdp.send('Profiler.start');
  }
  return async () => {
    const profile = PROFILE
      ? ((await cdp.send('Profiler.stop')) as { profile: CpuProfile }).profile
      : null;
    const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
    await cdp.send('Tracing.end');
    await done;
    await cdp.detach();
    return { events, profile };
  };
}

/** Source-mapped names for the profile's frames. */
async function namer(page: Page, profile: CpuProfile) {
  const { SourceMapConsumer } = require(
    require.resolve('source-map-js', {
      paths: [join(process.cwd(), 'node_modules/.pnpm/node_modules')],
    }),
  );
  const maps = new Map<string, InstanceType<typeof SourceMapConsumer> | null>();
  for (const n of profile.nodes) {
    const url = n.callFrame.url;
    if (!url.includes('/_next/') || maps.has(url)) continue;
    maps.set(url, null);
    try {
      const js = await (await page.request.get(url)).text();
      const ref = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(js)?.[1];
      const res = ref ? await page.request.get(new URL(ref, url).toString()) : null;
      if (res?.ok()) maps.set(url, new SourceMapConsumer(await res.json()));
    } catch {
      /* none */
    }
  }
  return (cf: CpuProfile['nodes'][number]['callFrame']) => {
    const m = maps.get(cf.url);
    if (!m) return `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`;
    const o = m.originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber });
    const src = (o.source ?? '?').replace(/^.*?(apps\/|packages\/|node_modules\/)/, '$1');
    const short = src.replace(/^.*node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?/, '');
    return `${o.name ?? cf.functionName ?? '(anon)'} ${short}:${o.line}`;
  };
}

type Task = { ts: number; end: number; dur: number; tdur: number; kinds: Set<string> };

async function analyse(
  page: Page,
  scenario: string,
  got: { events: TraceEvent[]; profile: CpuProfile | null },
  window: { from: number; to: number },
) {
  const { events, profile } = got;
  // The page's renderer main thread: the CrRendererMain that dispatched keydowns.
  const mains = new Set(
    events
      .filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
      .map((e) => `${e.pid}:${e.tid}`),
  );
  const keyThread = events.find(
    (e) =>
      e.name === 'EventDispatch' &&
      e.args?.data?.type === 'keydown' &&
      mains.has(`${e.pid}:${e.tid}`),
  );
  if (!keyThread) throw new Error('no keydown on a renderer main thread');
  const thread = `${keyThread.pid}:${keyThread.tid}`;
  const mine = events
    .filter((e) => `${e.pid}:${e.tid}` === thread && e.ph === 'X')
    .sort((a, b) => a.ts - b.ts);
  const tasks: Task[] = [];
  for (const e of mine) {
    if (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') {
      const last = tasks.at(-1);
      if (last && e.ts < last.end) continue; // nested
      tasks.push({
        ts: e.ts,
        end: e.ts + (e.dur ?? 0),
        dur: (e.dur ?? 0) / 1000,
        tdur: (e.tdur ?? 0) / 1000,
        kinds: new Set(),
      });
    }
  }
  // What each task ran: its top-level timeline events.
  let i = 0;
  for (const e of mine) {
    if (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') continue;
    while (i < tasks.length && tasks[i].end <= e.ts) i++;
    const t = tasks[i];
    if (!t || e.ts < t.ts) continue;
    const kind =
      e.name === 'EventDispatch'
        ? `event:${e.args?.data?.type}`
        : [
              'TimerFire',
              'FireAnimationFrame',
              'FunctionCall',
              'XHRReadyStateChange',
              'FireIdleCallback',
              'ParseHTML',
              'EvaluateScript',
              'v8.compile',
              'v8.evaluateModule',
              'RunMicrotasks',
              'Layout',
              'UpdateLayoutTree',
              'Paint',
              'ScheduleStyleRecalculation',
            ].includes(e.name)
          ? e.name
          : null;
    if (kind) t.kinds.add(kind);
  }
  const inWin = tasks.filter((t) => t.ts >= window.from && t.end <= window.to);
  // Layout and style work inside each task (forced, in a key's task), with the objects laid out.
  const layoutIn = new Map<
    Task,
    { layout: number; style: number; dirty: number; total: number; n: number }
  >();
  {
    let j = 0;
    for (const e of mine) {
      if (e.name !== 'Layout' && e.name !== 'UpdateLayoutTree') continue;
      while (j < inWin.length && inWin[j].end <= e.ts) j++;
      const t = inWin[j];
      if (!t || e.ts < t.ts) continue;
      const l =
        layoutIn.get(t) ??
        layoutIn.set(t, { layout: 0, style: 0, dirty: 0, total: 0, n: 0 }).get(t)!;
      if (e.name === 'Layout') {
        l.layout += (e.tdur ?? e.dur ?? 0) / 1000;
        l.n++;
        const b = (
          e.args as { beginData?: { dirtyObjects?: number; totalObjects?: number } } | undefined
        )?.beginData;
        l.dirty += b?.dirtyObjects ?? 0;
        l.total = Math.max(l.total, b?.totalObjects ?? 0);
      } else l.style += (e.tdur ?? e.dur ?? 0) / 1000;
    }
  }
  const isKey = (t: Task) =>
    t.kinds.has('event:keydown') ||
    t.kinds.has('event:keypress') ||
    t.kinds.has('event:input') ||
    t.kinds.has('event:beforeinput');
  const keys = inWin.filter(isKey);
  const pct = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? +s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)].toFixed(1) : 0;
  };
  const cpu = keys.map((t) => t.tdur);
  const summary = {
    scenario,
    tasks: inWin.length,
    keyTasks: keys.length,
    keyCpu: {
      median: pct(cpu, 0.5),
      p95: pct(cpu, 0.95),
      max: pct(cpu, 1),
      sum: +cpu.reduce((a, b) => a + b, 0).toFixed(0),
    },
    keyWall: {
      median: pct(
        keys.map((t) => t.dur),
        0.5,
      ),
      p95: pct(
        keys.map((t) => t.dur),
        0.95,
      ),
      max: pct(
        keys.map((t) => t.dur),
        1,
      ),
    },
    allCpuSum: +inWin.reduce((a, t) => a + t.tdur, 0).toFixed(0),
    longestWall: pct(
      inWin.map((t) => t.dur),
      1,
    ),
    longestCpu: pct(
      inWin.map((t) => t.tdur),
      1,
    ),
    over30cpu: inWin.filter((t) => t.tdur > 30).length,
    over50wall: inWin.filter((t) => t.dur > 50).length,
    top: [...inWin]
      .sort((a, b) => b.tdur - a.tdur)
      .slice(0, 12)
      .map((t) => ({
        at: +((t.ts - window.from) / 1e6).toFixed(2),
        dur: +t.dur.toFixed(1),
        tdur: +t.tdur.toFixed(1),
        kinds: [...t.kinds].join(','),
      })),
    keyLayout: (() => {
      const ls = keys.map(
        (t) => layoutIn.get(t) ?? { layout: 0, style: 0, dirty: 0, total: 0, n: 0 },
      );
      return {
        layoutMedian: pct(
          ls.map((l) => l.layout),
          0.5,
        ),
        layoutP95: pct(
          ls.map((l) => l.layout),
          0.95,
        ),
        styleMedian: pct(
          ls.map((l) => l.style),
          0.5,
        ),
        styleP95: pct(
          ls.map((l) => l.style),
          0.95,
        ),
        layoutsPerKey: pct(
          ls.map((l) => l.n),
          0.5,
        ),
        dirtyMedian: pct(
          ls.map((l) => l.dirty),
          0.5,
        ),
        totalObjects: pct(
          ls.map((l) => l.total),
          0.5,
        ),
      };
    })(),
    // The first keys: cold code.
    firstKeys: keys.slice(0, 8).map((t) => +t.tdur.toFixed(1)),
    attribution: {} as Record<string, unknown>,
  };
  const longOnes: unknown[] = [];
  if (profile) {
    const name = await namer(page, profile);
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const parent = new Map<number, number>();
    for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const labels = new Map<number, string>();
    const label = (id: number) => {
      let l = labels.get(id);
      if (l === undefined) labels.set(id, (l = name(byId.get(id)!.callFrame)));
      return l;
    };
    const agg = {
      key: { incl: new Map<string, number>(), self: new Map<string, number>(), total: 0 },
      other: { incl: new Map<string, number>(), self: new Map<string, number>(), total: 0 },
      long: { incl: new Map<string, number>(), self: new Map<string, number>(), total: 0 },
    };
    let t = profile.startTime;
    let ti = 0;
    const sorted = inWin;
    for (let s = 0; s < profile.samples.length; s++) {
      t += profile.timeDeltas[s];
      const dt = (profile.timeDeltas[s + 1] ?? 250) / 1000;
      while (ti < sorted.length && sorted[ti].end <= t) ti++;
      const task = sorted[ti];
      if (!task || t < task.ts) continue;
      const leaf = profile.samples[s];
      const leafName = label(leaf);
      if (leafName.startsWith('(idle)') || (leafName.startsWith('(program)') && false)) continue;
      const buckets = [isKey(task) ? agg.key : agg.other];
      if (task.tdur > 25) buckets.push(agg.long);
      for (const b of buckets) {
        b.total += dt;
        b.self.set(leafName, (b.self.get(leafName) ?? 0) + dt);
        const seen = new Set<string>();
        for (let id: number | undefined = leaf; id !== undefined; id = parent.get(id)) {
          const l = label(id);
          if (seen.has(l)) continue;
          seen.add(l);
          b.incl.set(l, (b.incl.get(l) ?? 0) + dt);
        }
      }
    }
    // Each task over 25 ms of CPU on its own.
    t = profile.startTime;
    ti = 0;
    const per = new Map<Task, Map<string, number>>();
    for (let s = 0; s < profile.samples.length; s++) {
      t += profile.timeDeltas[s];
      const dt = (profile.timeDeltas[s + 1] ?? 250) / 1000;
      while (ti < sorted.length && sorted[ti].end <= t) ti++;
      const task = sorted[ti];
      if (!task || t < task.ts || task.tdur <= 25) continue;
      const m = per.get(task) ?? per.set(task, new Map()).get(task)!;
      const seen = new Set<string>();
      for (let id: number | undefined = profile.samples[s]; id !== undefined; id = parent.get(id)) {
        const l = label(id);
        if (seen.has(l)) continue;
        seen.add(l);
        m.set(l, (m.get(l) ?? 0) + dt);
      }
    }
    for (const [task, m] of per)
      longOnes.push({
        at: +((task.ts - window.from) / 1e6).toFixed(2),
        dur: +task.dur.toFixed(1),
        tdur: +task.tdur.toFixed(1),
        kinds: [...task.kinds].join(','),
        incl: [...m]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 45)
          .map(([k, v]) => `${v.toFixed(1).padStart(7)} ${k}`),
      });
    const top = (m: Map<string, number>, n: number) =>
      [...m]
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([k, v]) => `${v.toFixed(1).padStart(8)} ms  ${k}`);
    for (const [k, b] of Object.entries(agg))
      summary.attribution[k] = {
        totalMs: +b.total.toFixed(0),
        inclusive: top(b.incl, 70),
        self: top(b.self, 35),
      };
  }
  mkdirSync('test-results', { recursive: true });
  // The long tasks, each with what ran in it (inclusive, the top frames).
  summary.attribution.longTasks = longOnes;
  writeFileSync(`test-results/keycost-${scenario}.json`, JSON.stringify(summary, null, 2));
  const { attribution, ...short } = summary;
  console.log(`keycost ${scenario}: ${JSON.stringify(short)}`);
  void attribution;
  return summary;
}

async function typed(page: Page, n: number) {
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys.length = 0;
    w.__long.length = 0;
  });
  const text = 'measured signal improves ';
  for (let i = 0; i < n; i++) {
    const k = text[i % text.length];
    await page.keyboard.press(k === ' ' ? 'Space' : k);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(200);
  return page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    return {
      over16: w.__keys.length,
      keyMax: Math.max(0, ...w.__keys),
      longTasks: w.__long.length,
      longTaskMaxMs: Math.max(0, ...w.__long),
    };
  });
}

/** The trace clock (µs, the same as the profile's) now. */
const traceNow = async (page: Page) => {
  // performance.timeOrigin + now() is wall-ish; mark the window with a trace event instead.
  return page.evaluate(() => performance.now());
};

async function timed(page: Page, scenario: string, body: () => Promise<unknown>) {
  const stop = await probe(page);
  await page.evaluate(() => console.timeStamp('keycost-start'));
  await traceNow(page);
  const result = await body();
  await page.evaluate(() => console.timeStamp('keycost-end'));
  const got = await stop();
  const marks = got.events.filter((e) => e.name === 'TimeStamp');
  const from = marks.find((e) => JSON.stringify(e.args).includes('keycost-start'))?.ts ?? 0;
  const to = marks.find((e) => JSON.stringify(e.args).includes('keycost-end'))?.ts ?? Infinity;
  const s = await analyse(page, scenario, got, { from, to });
  console.log(`keycost ${scenario} (page's own): ${JSON.stringify(result)}`);
  return s;
}

test(
  'typing-323 (unsettled, 40 pages, both policies)',
  { tag: '@keycost' },
  async ({ browser }) => {
    test.setTimeout(400_000);
    const { page, email } = await person(browser, 'keycost-typing');
    await unsettled(page);
    await page.goto('/sign-in');
    await signIn(page, email);
    await openArticle(page, 'Keycost typing', article(40, 0));
    await expect(page.locator(`${VIEW} .pg-sheet`).nth(27)).toBeAttached({ timeout: 30_000 });
    await observeKeys(page);
    for (const [policy, nth] of [
      ['first-fit', 65],
      ['tex', 70],
    ] as const) {
      // The switch itself (every paragraph broken again) is not a key typed: before the window.
      await switchTo(page, policy);
      await page.waitForTimeout(500);
      await timed(page, `typing-323-${policy}`, async () => {
        const para = page.locator(`${GALLEY} p`).nth(nth);
        await para.scrollIntoViewIfNeeded();
        await para.locator('[data-line]').first().click();
        return typed(page, 200);
      });
    }
  },
);

test('pages-465 (unsettled, 38 pages)', { tag: '@keycost' }, async ({ browser }) => {
  test.setTimeout(400_000);
  const { page, email } = await person(browser, 'keycost-pages');
  await unsettled(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await openArticle(page, 'Keycost pages', article(38, 2));
  await expect(page.locator(`${VIEW} .pg-sheet`).nth(27)).toBeAttached({ timeout: 30_000 });
  await observeKeys(page);
  await timed(page, 'pages-465', async () => {
    const para = page.locator(`${GALLEY} p`).nth(65);
    await para.scrollIntoViewIfNeeded();
    await para.locator('[data-line]').first().click();
    return typed(page, 200);
  });
});

test('perf key row (settled fixture)', { tag: '@keycost' }, async ({ browser }) => {
  test.setTimeout(500_000);
  const { page, email } = await person(browser, 'keycost-perf');
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await fixtureZip());
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  const view = page.getByTestId('pages-view');
  await expect(view).toBeVisible();
  await page.locator(`${VIEW} [data-line]`).first().waitFor();
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 200_000 },
  );
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(view).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await observeKeys(page);
  await page.waitForTimeout(3000);
  await view.evaluate((el) => el.scrollIntoView());
  await page.mouse.wheel(0, 14_000);
  for (let i = 0; i < 2; i++) {
    const para = page.locator(`${VIEW} p`).nth(300 + 10 * i);
    await para.scrollIntoViewIfNeeded();
    await para.click();
    await expect(view).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
    await page.waitForTimeout(1500);
    await timed(page, `perf-key-${i}`, () => typed(page, 200));
  }
});
