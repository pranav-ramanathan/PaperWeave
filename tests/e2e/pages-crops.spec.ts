// Pages crops (P22, DESIGN 4.6): the hard blocks of the TikZ fixture drawn as rectangles of the
// build's own PDF, by the real modules (lib/pages/crops.ts, pdfdoc.ts, nodes/hard.ts) in a real
// browser, against a real build and its stored block rectangles. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
//
// The Pages view does not mount the node yet (that is view.ts, not P22's), so the modules are
// mounted on a bare page of the same origin: the sources are stripped of their types and served
// at /__crops/ by the test, with pdf.js from node_modules. Nothing of the modules is replaced but
// the pdf.js loader, which in the app is the bundler's.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { blockHash } from '../../packages/latex/src/linemap.ts';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { GALLEY, ROOT, settledPaper } from './pages-drawn';
import { fixtureZip } from './pages-fixture';
import {
  atRest,
  clickAfter,
  ORIGIN,
  person,
  run,
  showSource,
  signIn,
  typingSaved,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

type Rect = {
  file: string;
  from: number;
  to: number;
  hash: string;
  env: string;
  n: number;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
};
type Shown = {
  state: string;
  canvases: { cssW: number; cssH: number; w: number; h: number; ink: number; sum: number }[];
  line: string;
  lineRole: string | null;
  linkHref: string | null;
  source: string | null;
};

const PX_PER_PT = 1.5;
const pdfjs = join(
  dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')),
  'build',
);

/** Our modules, as the browser can load them: types stripped, imports pointed at /__crops/. */
function served(name: string) {
  const file = join(process.cwd(), 'apps/web/lib/pages', name);
  const js = stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'strip' });
  return js.replace(/from '(?:\.\.?\/)+([a-z-]+)'/g, "from '/__crops/$1.js'");
}

const HTML = `<!doctype html><meta charset="utf-8"><title>crops</title><body style="margin:0;background:#ccc">
<div id="root"></div>
<script type="module">
import { Crops, matchRects } from '/__crops/crops.js';
import { PdfDocs } from '/__crops/pdfdoc.js';
import { drawHard } from '/__crops/hard.js';
const loader = (src) => {
  let task;
  const promise = (async () => {
    const lib = await import('/__crops/pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = '/__crops/pdf.worker.min.mjs';
    task = lib.getDocument({ url: src });
    return task.promise;
  })();
  return { promise, destroy: () => task?.destroy() };
};
const docs = new PdfDocs(loader);
const crops = new Crops();
let hards = [];
const root = document.getElementById('root');
window.h = {
  // opts: { build, src, rects, blocks, buildNow, logUrl, near }
  async set(o) {
    const doc = docs.open(o.build, o.src);
    await doc;
    const pieces = matchRects(o.blocks, o.rects);
    // \`extra\`: more drawings of a block already there, at another zoom (to hold more crops).
    const all = [...o.blocks.map((b, i) => [b, i, ${PX_PER_PT}]), ...(o.extra ?? []).map((e) => [o.blocks[e.of], e.of, e.pxPerPt])];
    all.forEach(([b, p, zoom], i) => {
      const props = { build: o.build, doc, pieces: pieces[p], hash: b.hash, source: b.source,
        build_now: o.buildNow, logUrl: o.logUrl ?? null, pxPerPt: zoom, near: o.near !== false, env: b.env };
      if (hards[i]) hards[i].update(props);
      else { hards[i] = drawHard(crops, props); root.append(hards[i].el); }
    });
  },
  shown() {
    return hards.map((hd) => {
      const canvases = [...hd.el.querySelectorAll('canvas')].map((c) => {
        let ink = 0, sum = 0;
        if (c.width) {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) ink++;
          for (let i = 0; i < d.length; i += 97) sum = (sum * 31 + d[i]) >>> 0;
        }
        const r = c.getBoundingClientRect();
        return { cssW: r.width, cssH: r.height, w: c.width, h: c.height, ink, sum };
      });
      const a = hd.el.querySelector('.pg-hard-line a');
      return { state: hd.state(), canvases, line: hd.el.querySelector('.pg-hard-line')?.textContent ?? '',
        lineRole: hd.el.querySelector('.pg-hard-line')?.getAttribute('role'),
        linkHref: a ? a.getAttribute('href') : null, source: hd.el.querySelector('pre')?.textContent ?? null };
    });
  },
  cache: () => ({ size: crops.cache.size, limit: crops.cache.limit, bytes: crops.cache.bytes }),
};
window.ready = true;
</script>`;

async function mountHarness(page: Page) {
  await page.route('**/__crops/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    const type = { 'content-type': 'text/javascript' };
    if (name === 'index.html' || name === '')
      return route.fulfill({ body: HTML, contentType: 'text/html' });
    if (name.startsWith('pdf') && name.endsWith('.mjs'))
      return route.fulfill({ body: readFileSync(join(pdfjs, name)), headers: type });
    const ts = {
      'crops.js': 'crops.ts',
      'pdfdoc.js': 'pdfdoc.ts',
      'pdf-rules.js': 'pdf-rules.ts',
      'hard.js': 'nodes/hard.ts',
      'biblist.js': 'biblist.ts',
    }[name];
    if (!ts) return route.fulfill({ status: 404 });
    return route.fulfill({ body: served(ts), headers: type });
  });
  await page.goto(`${ORIGIN}/__crops/index.html`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
}

test('a far PDF picture keeps its measured box before its pixels are drawn', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1500 });
  await mountHarness(page);
  await page.addStyleTag({ path: join(process.cwd(), 'apps/web/app/next/pages-view.css') });
  const boxes = await page.evaluate(
    async ({ cropsPath, hardPath }) => {
      const { Crops } = (await import(
        cropsPath
      )) as typeof import('../../apps/web/lib/pages/crops');
      const { drawHard, watchNear } = (await import(
        hardPath
      )) as typeof import('../../apps/web/lib/pages/nodes/hard');
      document.body.innerHTML = `
        <section style="position:relative;height:96vh;overflow:auto">
          <main class="pages-view" style="--pg-col:312px">
            <div class="pages-scroll">
              <div class="pg-root" style="width:816px;height:7560px">
                <div class="pg-galley ProseMirror" contenteditable="true">
                  <div class="pg-b pg-hard-wrap" data-crop="picture"
                       style="left:74px;top:3722px;width:312px;height:185px;overflow:hidden"></div>
                  <p class="pg-b" style="top:3722px;height:16px"><span>Offscreen text</span></p>
                  <div class="pg-b pg-hard-wrap" data-crop="cold-picture"
                       style="left:74px;top:3722px;width:312px;height:185px;overflow:hidden"></div>
                </div>
              </div>
            </div>
          </main>
        </section>`;
      const pane = document.querySelector('section')!;
      const host = document.querySelector<HTMLElement>('[data-crop="picture"]')!;
      const coldHost = document.querySelector<HTMLElement>('[data-crop="cold-picture"]')!;
      const prose = document.querySelector('.pg-b span')!;
      let seen!: (near: boolean) => void;
      let markPainted!: () => void;
      const initialNear = new Promise<boolean>((resolve) => (seen = resolve));
      const painted = new Promise<void>((resolve) => (markPainted = resolve));
      const props: import('../../apps/web/lib/pages/nodes/hard').HardProps = {
        build: 'compiled',
        doc: Promise.resolve({
          numPages: 4,
          getPage: async () => ({
            getViewport: () => ({ width: 312, height: 185 }),
            render: ({ canvas }) => {
              const context = canvas.getContext('2d')!;
              context.fillStyle = '#31436d';
              context.fillRect(0, 0, canvas.width, canvas.height);
              return { promise: Promise.resolve() };
            },
          }),
        }),
        pieces: [
          {
            file: 'main.tex',
            from: 0,
            to: 7,
            hash: 'picture',
            env: 'picture',
            n: 1,
            page: 4,
            x: 55.5,
            y: 350,
            w: 234,
            h: 138.75,
          },
        ],
        hash: 'picture',
        source: 'Picture',
        build_now: 'done',
        near: false,
        pxPerPt: 4 / 3,
        env: 'picture',
        logUrl: null,
        painted: markPainted,
      };
      const crops = new Crops();
      const hard = drawHard(crops, props);
      const cold = drawHard(crops, { ...props, pieces: null });
      host.append(hard.el);
      coldHost.append(cold.el);
      const stop = watchNear(host, (near) => {
        hard.update({ ...props, near });
        seen(near);
      });
      const measure = (rect: DOMRectReadOnly) => [rect.x, rect.y, rect.width, rect.height];
      const near = await initialNear;
      // Let Chromium settle its offscreen layout after the initial observer notification.
      for (let frame = 0; frame < 4; frame++)
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      // Read as the recorder does. Another read inside the box can make a skipped canvas lay out.
      const canvas = host.querySelector('canvas')!;
      const wrapper = measure(host.getBoundingClientRect());
      const first = measure(canvas.getBoundingClientRect());
      const auto = canvas.checkVisibility({ contentVisibilityAuto: true });
      const proseAuto = prose.checkVisibility({ contentVisibilityAuto: true });
      const backing = [canvas.width, canvas.height];
      const sourceAuto = coldHost
        .querySelector('.pg-hard-source')!
        .checkVisibility({ contentVisibilityAuto: true });
      // The first build swaps in a canvas while the far wrapper is still skipped. Read it in that
      // same task, before any later frame or visibility check can lay out the new descendant.
      cold.update(props);
      const coldCanvas = coldHost.querySelector('canvas')!;
      const coldWrapper = measure(coldHost.getBoundingClientRect());
      const coldFirst = measure(coldCanvas.getBoundingClientRect());
      const coldAuto = coldCanvas.checkVisibility({ contentVisibilityAuto: true });
      const coldBacking = [coldCanvas.width, coldCanvas.height];
      pane.scrollTop = 3320;
      await painted;
      const after = measure(canvas.getBoundingClientRect());
      const ink = [...canvas.getContext('2d')!.getImageData(1, 1, 1, 1).data];
      stop();
      return {
        near,
        wrapper,
        first,
        auto,
        proseAuto,
        backing,
        after,
        ink,
        sourceAuto,
        coldWrapper,
        coldFirst,
        coldAuto,
        coldBacking,
      };
    },
    { cropsPath: '/__crops/crops.js', hardPath: '/__crops/hard.js' },
  );
  expect(boxes.sourceAuto).toBe(false);
  expect(boxes.coldWrapper[1]).toBeGreaterThan(1500);
  expect(boxes.coldFirst).toEqual(boxes.coldWrapper);
  expect(boxes.coldFirst.slice(2)).toEqual([312, 185]);
  expect(boxes.coldAuto).toBe(true);
  expect(boxes.coldBacking).toEqual([0, 0]);
  expect(boxes.near).toBe(false);
  expect(boxes.wrapper[1]).toBeGreaterThan(1500);
  expect(boxes.first).toEqual(boxes.wrapper);
  expect(boxes.first.slice(2)).toEqual([312, 185]);
  expect(boxes.auto).toBe(true);
  expect(boxes.proseAuto).toBe(false);
  expect(boxes.backing).toEqual([0, 0]);
  expect(boxes.after[1]).toBeGreaterThanOrEqual(0);
  expect(boxes.after[1]).toBeLessThan(1500);
  expect(boxes.after.slice(2)).toEqual([312, 185]);
  expect(boxes.ink).toEqual([49, 67, 109, 255]);
});

/** The ids of the paper and of what its builds are now. */
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type Builds = { latest: { id: string; status: string } | null; lastGood: { id: string } | null };
const builds = async (page: Page, id: string) =>
  (await (await page.request.get(`/projects/${id}/builds`)).json()) as Builds;

/**
 * The worker's line-map job (apps/workers/src/linemap.ts, P09) is not in the worker's loop yet
 * (main.ts), so no build gets a map by itself. The spec runs the job as the worker will: it maps
 * the latest successful build of each paper, which stores the rectangles.
 */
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

/** The build after `after` (or the first), once it has succeeded and its rectangles are stored. */
async function rectsOfNext(page: Page, id: string, after: string | null) {
  let found: { build: string; rects: Rect[] } | undefined;
  await expect
    .poll(
      async () => {
        const b = await builds(page, id);
        const last = b.latest;
        if (!last || last.status !== 'succeeded' || last.id === after) return 'waiting for a build';
        await mapBuilds();
        const res = await page.request.get(`/projects/${id}/builds/${last.id}/lines`);
        if (res.status() !== 200) return `lines ${res.status()}`;
        found = { build: last.id, rects: ((await res.json()) as { rects: Rect[] }).rects };
        return 'ready';
      },
      { timeout: 150_000, intervals: [1000] },
    )
    .toBe('ready');
  return found!;
}

/** Each hard block of the text, as the harness takes it: the environment and the text it has now. */
function blocksOf(text: string, rects: Rect[]) {
  // The figures of the fixture, found as the build found them: by the environment's own text.
  const out: { file: string; from: number; env: string; hash: string; source: string }[] = [];
  const pattern = /\\begin\{(figure|lstlisting|algorithm)\}[\s\S]*?\\end\{\1\}/g;
  for (const m of text.matchAll(pattern)) {
    if (!rects.some((r) => r.env === m[1]) && m[1] === 'figure') continue;
    out.push({
      file: 'main.tex',
      from: m.index!,
      env: m[1]!,
      hash: blockHash(m[0]),
      source: m[0],
    });
  }
  return out;
}

const shown = (page: Page) =>
  page.evaluate(() => (window as unknown as { h: { shown(): Shown[] } }).h.shown());
type Opts = {
  build: string;
  src: string;
  rects: Rect[];
  blocks: unknown[];
  extra?: { of: number; pxPerPt: number }[];
  buildNow: string;
};
const set = (page: Page, o: Opts & { logUrl?: string; near?: boolean }) =>
  page.evaluate(
    (o) => (window as unknown as { h: { set(o: unknown): Promise<void> } }).h.set(o),
    o,
  );
const cache = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as { h: { cache(): { size: number; limit: number; bytes: number } } }
    ).h.cache(),
  );

async function importTikz(page: Page, email: string) {
  await page.goto('/sign-in');
  await signIn(page, email);
  const dir = 'fixtures/real-tikz';
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Crops ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(
      ['main.tex', 'aaa-icon.tex'].map((f) => ({ path: f, bytes: readFileSync(join(dir, f)) })),
    ),
  );
  await importZip(page, zip);
  // The editor is where builds are asked for; one is asked for here too, in case it is slow to.
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await page.request.post(`/projects/${projectOf(page)}/builds`, { headers: { origin: ORIGIN } });
}

test('both figures are shown at their size; an edit keeps the old picture until the new build, then swaps', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-crops');
  await importTikz(page, email);
  const id = projectOf(page);
  const main = readFileSync('fixtures/real-tikz/main.tex', 'utf8');

  // The first build and the rectangles it stored.
  const first = await rectsOfNext(page, id, null);
  const figures = first.rects.filter((r) => r.env === 'figure');
  expect(new Set(figures.map((r) => r.n)).size).toBe(2);

  const harness = await page.context().newPage();
  await mountHarness(harness);
  const blocks = blocksOf(main, first.rects).filter((b) => b.env === 'figure');
  expect(blocks).toHaveLength(2);
  // The text the build read is the text the blocks are made from: the hashes agree.
  expect(blocks.map((b) => b.hash).sort()).toEqual([...new Set(figures.map((r) => r.hash))].sort());
  const pdf = (build: string) => `/projects/${id}/builds/${build}/pdf`;
  await set(harness, {
    build: first.build,
    src: pdf(first.build),
    rects: first.rects,
    blocks,
    buildNow: 'done',
  });

  // Both figures, fresh, at the size the build gave them.
  await expect.poll(async () => (await shown(harness)).every((s) => s.canvases[0]?.ink)).toBe(true);
  const before = await shown(harness);
  before.forEach((s, i) => {
    const r = figures.filter((f) => f.hash === blocks[i]!.hash)[0]!;
    expect(s.state).toBe('fresh');
    expect(s.line).toBe('');
    expect(s.canvases).toHaveLength(1);
    expect(s.canvases[0]!.cssW).toBeCloseTo(r.w * PX_PER_PT, 1);
    expect(s.canvases[0]!.cssH).toBeCloseTo(r.h * PX_PER_PT, 1);
    expect(s.canvases[0]!.ink).toBeGreaterThan(50); // there is a drawing in it, not a white box
  });

  // An edit to the first figure's TikZ source, typed in the Source view.
  await showSource(page);
  await clickAfter(page, '.editor .cm-content', '(q) -- (out);');
  const added = ' \\fill[red] (1,1) circle (0.6);';
  await page.keyboard.type(added);
  const edited = main.replace('\\draw[->] (q) -- (out);', `\\draw[->] (q) -- (out);${added}`);
  expect(edited).not.toBe(main);
  await expect
    .poll(async () => (await page.locator('.editor .cm-line').allTextContents()).join('\n'), {
      timeout: 15_000,
    })
    .toBe(edited);

  // While the new build is made: the old picture stays, with a progress line under it.
  const nowBlocks = blocksOf(edited, first.rects).filter((b) => b.env === 'figure');
  await set(harness, {
    build: first.build,
    src: pdf(first.build),
    rects: first.rects,
    blocks: nowBlocks,
    buildNow: 'building',
  });
  const during = await shown(harness);
  expect(during.map((s) => s.state)).toEqual(['stale', 'fresh']);
  expect(during[0]!.lineRole).toBe('progressbar');
  expect(during[0]!.canvases[0]).toEqual(before[0]!.canvases[0]); // the old picture, untouched
  expect(during[1]).toEqual(before[1]);

  // The build that did not compile: the picture stays, the line links to the log.
  await set(harness, {
    build: first.build,
    src: pdf(first.build),
    rects: first.rects,
    blocks: nowBlocks,
    buildNow: 'failed',
    logUrl: `/projects/${id}/builds/${first.build}/log`,
  });
  const failed = (await shown(harness))[0]!;
  expect(failed.state).toBe('failed');
  expect(failed.line).toBe('This did not compile');
  expect(failed.linkHref).toBe(`/projects/${id}/builds/${first.build}/log`);
  expect(failed.canvases[0]).toEqual(before[0]!.canvases[0]);

  // The build that includes the edit.
  await typingSaved(page);
  await page.request.post(`/projects/${id}/builds`, { headers: { origin: ORIGIN } });
  const next = await rectsOfNext(page, id, first.build);
  await set(harness, {
    build: next.build,
    src: pdf(next.build),
    rects: next.rects,
    blocks: nowBlocks,
    buildNow: 'done',
  });
  await expect.poll(async () => (await shown(harness))[0]!.state).toBe('fresh');
  await expect
    .poll(
      async () => {
        const c = (await shown(harness))[0]!.canvases[0]!;
        return c.ink > 0 && c.sum !== before[0]!.canvases[0]!.sum;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  const after = await shown(harness);
  expect(after[0]!.line).toBe('');
  expect(after[0]!.canvases[0]!.ink).toBeGreaterThan(before[0]!.canvases[0]!.ink); // the filled disc
  // The other figure is the same drawing: the figure above it grew, so it sits a fraction of a
  // point lower on the page and its edges fall on other pixels; the ink agrees within 2%.
  expect(after[1]!.state).toBe('fresh');
  expect(after[1]!.canvases[0]!.cssH).toBeCloseTo(before[1]!.canvases[0]!.cssH, 1);
  expect(Math.abs(after[1]!.canvases[0]!.ink / before[1]!.canvases[0]!.ink - 1)).toBeLessThan(0.02);

  // A block no build has seen shows its source.
  await set(harness, {
    build: next.build,
    src: pdf(next.build),
    rects: [],
    blocks: nowBlocks,
    buildNow: 'done',
  });
  const never = await shown(harness);
  expect(never.map((s) => s.state)).toEqual(['source', 'source']);
  expect(never[0]!.source).toContain('\\begin{figure}');
  expect(never[0]!.canvases).toHaveLength(0);
});

/** A promise and its resolve, without ES2024's `Promise.withResolvers`. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

test('a taller old figure stays whole until its shorter replacement is drawn', async ({
  browser,
}) => {
  const main = String.raw`\documentclass{article}
\begin{document}
The figure shows the sample.

\begin{figure}[h]
\centering
\rule{60pt}{90pt}
\caption{The entire sample.}
\end{figure}

The text below the figure stays visible.
\end{document}
`;
  const { page, build } = await settledPaper(browser, {
    name: 'crop-shrinks',
    files: [{ path: 'main.tex', text: main }],
  });
  const block = page.locator(`${GALLEY} > [data-crop="figure"]`);
  const geometry = () =>
    block.evaluate((el) => {
      const canvas = el.querySelector('canvas')!.getBoundingClientRect();
      return {
        height: canvas.height,
        spaceBelow: el.getBoundingClientRect().bottom - canvas.bottom,
      };
    });
  const before = await geometry();
  const release = deferred();
  const requested = deferred();
  await page.route('**/builds/*/pdf', async (route) => {
    if (!new URL(route.request().url()).pathname.endsWith(`/${build}/pdf`)) {
      requested.resolve();
      await release.promise;
    }
    await route.continue();
  });
  try {
    await showSource(page);
    await clickAfter(page, '.editor .source .cm-content', '90pt');
    for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.type('30pt');
    await typingSaved(page);
    await page.getByRole('button', { name: 'Pages', exact: true }).click();
    const next = await rectsOfNext(page, projectOf(page), build);
    await requested.promise;
    await expect(page.locator(ROOT)).toHaveAttribute('data-settled', next.build);
    await expect(block).toHaveAttribute('data-state', 'fresh');
    await atRest(page);

    const waiting = await geometry();
    expect(waiting.height).toBe(before.height);
    expect(
      waiting.spaceBelow,
      'the old crop fits while the new PDF is held',
    ).toBeGreaterThanOrEqual(-0.1);
    release.resolve();
    await expect.poll(async () => (await geometry()).height).toBeLessThan(before.height);
    await expect.poll(async () => Math.abs((await geometry()).spaceBelow)).toBeLessThan(1);
  } finally {
    release.resolve();
  }
});

test('15 crops of a 30-page paper: drawn, within the cache and the bitmap budget, freed when far', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-crops-memory');
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await fixtureZip());
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await page.request.post(`/projects/${projectOf(page)}/builds`, { headers: { origin: ORIGIN } });
  const id = projectOf(page);
  const built = await rectsOfNext(page, id, null);
  const hard = built.rects;
  const harness = await page.context().newPage();
  await mountHarness(harness);
  // One block for each rectangle group; their text is the build's own (hash from the rectangle).
  const groups = [...new Map(hard.map((r) => [r.n, r])).values()];
  const blocks = groups.map((r) => ({
    file: r.file,
    from: r.from,
    env: r.env,
    hash: r.hash,
    source: '',
  }));
  console.log(`crops memory: ${groups.length} hard blocks, ${hard.length} rectangles`);
  // The paper holds 11 blocks the build cuts out (5 figures, 5 tables, the title block); the
  // other 4 of its 15 hard blocks are display equations, which Pages draws itself (P25). So
  // that 15 crops are held, the first 4 are drawn again at another zoom, as a reader's would be.
  const extra = [0, 1, 2, 3].map((of) => ({ of, pxPerPt: 2.25 }));
  expect(groups.length + extra.length).toBe(15);
  await set(harness, {
    build: built.build,
    src: `/projects/${id}/builds/${built.build}/pdf`,
    rects: hard,
    blocks,
    extra,
    buildNow: 'done',
  });
  await expect
    .poll(async () => (await shown(harness)).every((s) => s.canvases.every((c) => c.w > 0)), {
      timeout: 120_000,
    })
    .toBe(true);
  const all = await shown(harness);
  const canvasMB = all.flatMap((s) => s.canvases).reduce((n, c) => n + c.w * c.h * 4, 0) / 1e6;
  const held = await cache(harness);
  console.log(
    `crops memory: ${all.length} crops drawn, canvases ${canvasMB.toFixed(2)} MB, cache ${held.size}/${held.limit} bitmaps ${(held.bytes / 1e6).toFixed(2)} MB`,
  );
  expect(all.every((s) => s.state === 'fresh')).toBe(true);
  expect(held.size).toBeLessThanOrEqual(held.limit);
  expect(canvasMB + held.bytes / 1e6).toBeLessThanOrEqual(60); // DESIGN 5: canvases and bitmaps
  // Out of the window: the canvases are emptied, their sizes stay.
  await set(harness, {
    build: built.build,
    src: `/projects/${id}/builds/${built.build}/pdf`,
    rects: hard,
    blocks,
    extra,
    buildNow: 'done',
    near: false,
  });
  const far = await shown(harness);
  expect(far.flatMap((s) => s.canvases).every((c) => c.w === 0 && c.cssH > 0)).toBe(true);
});
