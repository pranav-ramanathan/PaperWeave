// Measuring only (wip/pages/key-cost-ci): what ran in each long frame of a timing test, from the
// browser's own Long Animation Frame entries, named through the build's source maps.
import type { Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

/** Before the timing starts: keep every long frame and long task, with when. */
export const watchFrames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __loaf: unknown[]; __lt: unknown[]; __kd: number[] };
    w.__loaf = [];
    w.__lt = [];
    w.__kd = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as {
        startTime: number;
        duration: number;
        renderStart: number;
        styleAndLayoutStart: number;
        blockingDuration: number;
        scripts: {
          invoker: string;
          sourceURL: string;
          sourceFunctionName: string;
          sourceCharPosition: number;
          duration: number;
          forcedStyleAndLayoutDuration: number;
        }[];
      }[])
        if (e.duration >= 40)
          w.__loaf.push({
            start: Math.round(e.startTime),
            dur: Math.round(e.duration),
            render: e.renderStart ? Math.round(e.startTime + e.duration - e.renderStart) : 0,
            scripts: e.scripts.map((s) => ({
              inv: s.invoker,
              url: s.sourceURL,
              fn: s.sourceFunctionName,
              at: s.sourceCharPosition,
              dur: Math.round(s.duration),
              forced: Math.round(s.forcedStyleAndLayoutDuration),
            })),
          });
    }).observe({ type: 'long-animation-frame' } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        w.__lt.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) });
    }).observe({ type: 'longtask' });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') w.__kd.push(e.startTime);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  });

/** Print the long frames since `from` (performance.now()), their scripts named. */
export async function tellFrames(page: Page, label: string, from: number) {
  const got = await page.evaluate(() => {
    const w = window as unknown as { __loaf: unknown[]; __lt: unknown[] };
    return { loaf: w.__loaf, lt: w.__lt };
  });
  const { SourceMapConsumer } = require(
    require.resolve('source-map-js', {
      paths: [join(process.cwd(), 'node_modules/.pnpm/node_modules')],
    }),
  );
  const maps = new Map<string, unknown>();
  const lineStarts = new Map<string, number[]>();
  const name = async (url: string, at: number, fn: string) => {
    if (!url.includes('/_next/')) return `${fn} ${url.split('/').pop()}`;
    if (!maps.has(url)) {
      maps.set(url, null);
      try {
        const js = await (await page.request.get(url)).text();
        lineStarts.set(url, [0, ...[...js.matchAll(/\n/g)].map((m) => m.index! + 1)]);
        const ref = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(js)?.[1];
        const res = ref ? await page.request.get(new URL(ref, url).toString()) : null;
        if (res?.ok()) maps.set(url, new SourceMapConsumer(await res.json()));
      } catch {
        /* none */
      }
    }
    const m = maps.get(url) as {
      originalPositionFor(p: { line: number; column: number }): {
        source: string | null;
        line: number | null;
        name: string | null;
      };
    } | null;
    if (!m) return `${fn} ${url.split('/').pop()}:${at}`;
    // The script's character offset, as a line and column of the file.
    const starts = lineStarts.get(url) ?? [0];
    let line = 0;
    while (line + 1 < starts.length && starts[line + 1] <= at) line++;
    const o = m.originalPositionFor({ line: line + 1, column: at - starts[line] });
    return `${o.name ?? fn} ${(o.source ?? '?').replace(/^.*?(apps\/|packages\/|node_modules\/)/, '$1')}:${o.line}`;
  };
  type Loaf = {
    start: number;
    dur: number;
    render: number;
    scripts: { inv: string; url: string; fn: string; at: number; dur: number; forced: number }[];
  };
  const loaf = (got.loaf as Loaf[]).filter((l) => l.start >= from);
  for (const l of loaf)
    for (const s of l.scripts) (s as { name?: string }).name = await name(s.url, s.at, s.fn);
  console.log(
    `timing-detail ${label}: ${JSON.stringify({
      longTasks: (got.lt as { start: number; dur: number }[])
        .filter((t) => t.start >= from)
        .map((t) => ({ at: t.start - from, dur: t.dur })),
      frames: loaf.map((l) => ({
        at: l.start - from,
        dur: l.dur,
        render: l.render,
        scripts: l.scripts.map(
          (s) => `${s.dur}ms(${s.forced}) ${s.inv} ${(s as { name?: string }).name}`,
        ),
      })),
    })}`,
  );
}

/** A light trace of the renderer while `body` runs: for each task of 45 ms or more, what was in it. */
export async function traced<T>(page: Page, label: string, body: () => Promise<T>): Promise<T> {
  if (process.env.KEYCOST_TRACE !== '1') return body();
  const cdp = await page.context().newCDPSession(page);
  type Ev = {
    name: string;
    ph: string;
    ts: number;
    dur?: number;
    tdur?: number;
    pid: number;
    tid: number;
    args?: { name?: string; data?: { type?: string } };
  };
  const events: Ev[] = [];
  cdp.on('Tracing.dataCollected', (e) => events.push(...(e.value as unknown as Ev[])));
  await cdp.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: {
      includedCategories: [
        'toplevel',
        'devtools.timeline',
        'disabled-by-default-v8.gc',
        'v8.execute',
        '__metadata',
      ],
      excludedCategories: ['*'],
    },
  });
  const profiling = process.env.KEYCOST_PROFILE === '1';
  if (profiling) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  const out = await body();
  type Prof = {
    nodes: {
      id: number;
      callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number };
      children?: number[];
    }[];
    startTime: number;
    samples: number[];
    timeDeltas: number[];
  };
  const profile: Prof = profiling
    ? ((await cdp.send('Profiler.stop')) as unknown as { profile: Prof }).profile
    : { nodes: [], startTime: 0, samples: [], timeDeltas: [] };
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
  await cdp.send('Tracing.end');
  await done;
  await cdp.detach();
  const mains = new Set(
    events
      .filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
      .map((e) => `${e.pid}:${e.tid}`),
  );
  const key = events.find(
    (e) =>
      e.name === 'EventDispatch' &&
      e.args?.data?.type === 'keydown' &&
      mains.has(`${e.pid}:${e.tid}`),
  );
  if (!key) return out;
  const mine = events
    .filter((e) => e.pid === key.pid && e.tid === key.tid && e.ph === 'X')
    .sort((a, b) => a.ts - b.ts);
  const isTask = (e: Ev) => e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask';
  const long = mine.filter((e) => isTask(e) && (e.dur ?? 0) >= 45_000);
  // Source-mapped names for the profile's frames.
  const { SourceMapConsumer } = require(
    require.resolve('source-map-js', {
      paths: [join(process.cwd(), 'node_modules/.pnpm/node_modules')],
    }),
  );
  const smaps = new Map<string, unknown>();
  for (const n of profile.nodes) {
    const url = n.callFrame.url;
    if (!url.includes('/_next/') || smaps.has(url)) continue;
    smaps.set(url, null);
    try {
      const js = await (await page.request.get(url)).text();
      const ref = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(js)?.[1];
      const res = ref ? await page.request.get(new URL(ref, url).toString()) : null;
      if (res?.ok()) smaps.set(url, new SourceMapConsumer(await res.json()));
    } catch {
      /* none */
    }
  }
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const nameOf = (id: number) => {
    const cf = byId.get(id)!.callFrame;
    const m = smaps.get(cf.url) as {
      originalPositionFor(p: { line: number; column: number }): {
        source: string | null;
        line: number | null;
        name: string | null;
      };
    } | null;
    if (!m) return `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}`;
    const o = m.originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber });
    return `${o.name ?? cf.functionName} ${(o.source ?? '?').replace(/^.*?(apps\/|packages\/|node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?)/, '')}:${o.line}`;
  };
  const sampleTimes: number[] = [];
  let st = profile.startTime;
  for (const d of profile.timeDeltas) sampleTimes.push((st += d));
  const tasks = long.map((t) => {
    const end = t.ts + (t.dur ?? 0);
    const incl = new Map<string, number>();
    for (let i = 0; i < profile.samples.length; i++) {
      if (sampleTimes[i] < t.ts || sampleTimes[i] >= end) continue;
      const seen = new Set<string>();
      for (let id: number | undefined = profile.samples[i]; id !== undefined; id = parent.get(id)) {
        const l = nameOf(id);
        if (seen.has(l)) continue;
        seen.add(l);
        incl.set(l, (incl.get(l) ?? 0) + 0.5);
      }
    }
    const inside = new Map<string, number>();
    for (const e of mine)
      if (e !== t && e.ts >= t.ts && e.ts < end && !isTask(e)) {
        const k = e.name === 'EventDispatch' ? `event:${e.args?.data?.type}` : e.name;
        inside.set(k, (inside.get(k) ?? 0) + (e.dur ?? 0) / 1000);
      }
    return {
      dur: Math.round((t.dur ?? 0) / 1000),
      cpu: Math.round((t.tdur ?? 0) / 1000),
      inside: [...inside]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([k, v]) => `${k} ${v.toFixed(1)}`),
      js: [...incl]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 40)
        .map(([k, v]) => `${v.toFixed(1)} ${k}`),
    };
  });
  console.log(`timing-trace ${label}: ${JSON.stringify(tasks)}`);
  return out;
}
