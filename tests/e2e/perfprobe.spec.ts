// Measuring only (never merged): the perf rows' scenarios with a CPU profile and the long animation
// frames' scripts, written to test-results/probe/ for reading elsewhere.
import { expect, type Page, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { person, signIn } from './helpers';
import { importZip } from './start';
import { fixtureZip } from './pages-fixture';

const OUT = 'test-results/probe';
test.describe.configure({ mode: 'default' });
test.setTimeout(240_000);
test.skip(process.env.PAGES !== '1', 'PAGES=1');

async function loaf(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__loaf = [];
    w.__frames = [];
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push({ start: e.startTime, duration: e.duration });
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as any[])
        w.__loaf.push({
          start: e.startTime,
          duration: e.duration,
          blocking: e.blockingDuration,
          render: e.renderStart ? e.startTime + e.duration - e.renderStart : 0,
          style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
          scripts: e.scripts.map((s: any) => ({
            inv: s.invoker,
            type: s.invokerType,
            dur: Math.round(s.duration),
            layout: Math.round(s.forcedStyleAndLayoutDuration),
            src: (s.sourceFunctionName || '') + '@' + (s.sourceURL || '').split('/').pop() + ':' + s.sourceCharPosition,
          })),
        });
    }).observe({ type: 'long-animation-frame', buffered: true });
  });
}

async function profiled(page: Page, name: string, body: () => Promise<unknown>) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await page.evaluate(() => {
    const w = window as any;
    w.__loaf.length = 0;
    w.__long.length = 0;
  });
  await cdp.send('Profiler.start');
  const mark = await page.evaluate(() => {
    const t = performance.now();
    (function __pwMarker() {
      while (performance.now() - t < 3);
    })();
    return t;
  });
  const extra = await body();
  const { profile } = await cdp.send('Profiler.stop');
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}.cpuprofile`, JSON.stringify(profile));
  const got = await page.evaluate(() => ({ loaf: (window as any).__loaf, long: (window as any).__long }));
  writeFileSync(`${OUT}/${name}.loaf.json`, JSON.stringify({ mark, extra, ...got }, null, 1));
  for (const e of got.loaf.filter((e: any) => e.duration > 50))
    console.log(`probe ${name}: LoAF ${Math.round(e.start)} ${Math.round(e.duration)} ms (render ${Math.round(e.render)}): ${e.scripts.map((s: any) => `${s.inv.slice(-30)} ${s.dur}/${s.layout} ${s.src}`).join(' | ')}`);
  console.log(`probe ${name}: long tasks ${JSON.stringify(got.long.map((l: any) => Math.round(l.duration)))}`);
}

async function open(browser: any, who: string) {
  const { page, email } = await person(browser, who);
  await loaf(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await fixtureZip());
  return page;
}

test('probe: scrolling from the paper\'s arrival', async ({ browser }) => {
  const page = await open(browser, 'probe-scroll');
  await profiled(page, 'scroll', async () => {
    await page.getByRole('link', { name: 'main.tex' }).first().click();
    await expect(page.getByTestId('pages-view')).toBeVisible();
    await page.evaluate(() => {
      const frames = (window as any).__frames;
      let last = performance.now();
      const tick = (now: number) => {
        frames.push([Math.round(last), Math.round(now - last)]);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    for (let i = 0; i < 120; i++) {
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(16);
    }
    const frames = await page.evaluate(() => (window as any).__frames as [number, number][]);
    const long = frames.filter(([, d]) => d > 50);
    console.log(`probe scroll: frames over 50 ms (start, ms): ${JSON.stringify(long)}`);
    return { long };
  });
});

test('probe: the key that adds a line', async ({ browser }) => {
  const page = await open(browser, 'probe-window');
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  const para = page.locator('[data-testid="pages-view"] p').nth(20);
  await para.click();
  await page.keyboard.press('End');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="pages-view"]')?.getAttribute('data-pending') === 'false',
    null,
    { timeout: 30_000 },
  );
  await page.waitForTimeout(500);
  await profiled(page, 'window', async () => {
    const lines = () => para.locator('[data-line]').count();
    const n = await lines();
    const times: number[] = [];
    for (let i = 0; i < 400; i++) {
      const t0 = Date.now();
      await page.keyboard.press(i % 6 === 5 ? 'Space' : 'x');
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
      times.push(Date.now() - t0);
      if ((await lines()) > n) break;
      await page.waitForTimeout(40);
    }
    console.log(`probe window: key times ${JSON.stringify(times)}`);
    return { times };
  });
});

test('probe: typing mid-paper', async ({ browser }) => {
  const page = await open(browser, 'probe-keys');
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  const view = page.getByTestId('pages-view');
  await expect(view).toBeVisible();
  await view.evaluate((el) => el.scrollIntoView());
  await page.mouse.wheel(0, 14_000);
  await page.locator('[data-testid="pages-view"] p').nth(300).click();
  await profiled(page, 'keys', async () => {
    const text = 'measured signal improves ';
    for (let i = 0; i < 120; i++) {
      const k = text[i % text.length];
      await page.keyboard.press(k === ' ' ? 'Space' : k, { delay: 0 });
      await page.waitForTimeout(70);
    }
  });
});

test('probe: trace of the paper\'s arrival', async ({ browser }) => {
  const page = await open(browser, 'probe-trace');
  await browser.startTracing(page, {
    categories: [
      'devtools.timeline',
      'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.stack',
      'blink.user_timing',
    ],
  });
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByTestId('pages-view')).toBeVisible();
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(16);
  }
  const buf = await browser.stopTracing();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/arrive.trace.json`, buf);
});

test('probe noprof: scrolling, long frames and what ran in them', async ({ browser }) => {
  const page = await open(browser, 'probe-noprof');
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByTestId('pages-view')).toBeVisible();
  await page.evaluate(() => {
    const w = window as any;
    w.__loaf.length = 0;
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push([Math.round(last), Math.round(now - last)]);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  for (let i = 0; i < 120; i++) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(16);
  }
  const got = await page.evaluate(() => ({ frames: (window as any).__frames, loaf: (window as any).__loaf }));
  const long = got.frames.filter(([, d]: [number, number]) => d > 50);
  console.log(`noprof scroll: max ${Math.max(...got.frames.map((f: number[]) => f[1]))}, frames over 50 ms: ${JSON.stringify(long)}`);
  for (const e of got.loaf.filter((e: any) => e.duration > 50))
    console.log(`noprof scroll: LoAF ${Math.round(e.start)} ${Math.round(e.duration)} ms (render ${Math.round(e.render)}, style ${Math.round(e.style)}): ${e.scripts.map((s: any) => `${s.inv.slice(-30)} ${s.dur}/${s.layout} ${s.src}`).join(' | ')}`);
});
