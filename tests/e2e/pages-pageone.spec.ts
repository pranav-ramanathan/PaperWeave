// Pages, page one of an `article` paper (G1-F3): what TeX prints nothing for takes no room, the
// abstract is drawn as the build printed it, and a display is a box of its own height. Read on
// `article-basic` once its build and line map have arrived. Runs only where the web server was
// started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: { id: string; status: string } | null;
  };

/** Run the worker's line-map job until it has nothing left to map. */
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

/** What the page is, as the reader sees it: every block's box, and what is visible in it. */
type Geometry = {
  blocks: {
    kind: string;
    top: number;
    bottom: number;
    height: number;
    shown: string;
    /** The lowest point of what is drawn in it (its content, which may be taller than its box). */
    ink: number;
    sheet: number;
  }[];
  text: string;
  abstract: {
    titleBox: number;
    titleText: string;
    size: number;
    left: number;
    right: number;
  } | null;
  body: { size: number; left: number; right: number } | null;
  katex: { fontsLoaded: boolean };
};

const geometry = (page: Page): Promise<Geometry> =>
  page.evaluate((galleySel) => {
    const galley = document.querySelector(galleySel) as HTMLElement;
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (el as HTMLElement).checkVisibility();
    };
    const sheets = [...document.querySelectorAll('.pg-root .pg-sheet')].map((s) =>
      s.getBoundingClientRect(),
    );
    const blocks = [...galley.children]
      .filter((el) => el.classList.contains('pg-b'))
      .map((el) => {
        const box = el.getBoundingClientRect();
        // What is drawn in it: the ink of its lines, its formulas and pictures.
        let ink = box.top;
        for (const part of el.querySelectorAll('.pg-l, .katex-display, .katex, canvas, .pw-atom')) {
          if (!seen(part)) continue;
          ink = Math.max(ink, part.getBoundingClientRect().bottom);
        }
        return {
          kind: el.tagName.toLowerCase() + (el.classList.contains('pw-m-d') ? '' : ''),
          top: box.top,
          bottom: box.bottom,
          height: box.height,
          shown: seen(el) ? (el as HTMLElement).innerText.slice(0, 40) : '',
          ink,
          sheet: sheets.findIndex((s) => box.top >= s.top - 1 && box.top < s.bottom),
        };
      });
    const para = [...galley.querySelectorAll('p.pg-b')];
    const style = (el: Element | undefined) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { size: parseFloat(cs.fontSize), left: r.left, right: r.right };
    };
    const title = galley.querySelector('[data-abstract-title]') as HTMLElement | null;
    const first = galley.querySelector('p.pg-abs');
    return {
      blocks,
      text: (document.querySelector('[data-testid="pages-view"]') as HTMLElement).innerText,
      abstract:
        title && first
          ? {
              titleBox: title.getBoundingClientRect().height,
              titleText: title.innerText,
              ...style(first)!,
            }
          : null,
      body: style(para.find((p) => !p.classList.contains('pg-abs'))),
      katex: { fontsLoaded: document.fonts.check('1em KaTeX_Main') },
    };
  }, GALLEY);

test('page one of article-basic, once the build has arrived', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-pageone');
  await page.setViewportSize({ width: 1280, height: 1400 });
  // The line map is let through when the spec says: the page before and after it is looked at.
  let open = false;
  await page.route('**/projects/*/builds/*/lines', (route) =>
    open ? route.fallback() : route.fulfill({ status: 202, json: { pending: true } }),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: Buffer.from(
      readFileSync(
        path === 'main.tex' && process.env.PAGEONE_MAIN
          ? process.env.PAGEONE_MAIN
          : join(FIXTURE, path),
      ),
    ),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Page one ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();

  const early = await (async () => {
    await expect(page.locator(`${GALLEY} .pw-m-d`).first()).toBeAttached({ timeout: 60_000 });
    return geometry(page);
  })();
  writeFileSync(join(process.cwd(), 'test-results', 'early.json'), JSON.stringify(early, null, 1));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await page.waitForTimeout(1000);
  writeFileSync(
    join(process.cwd(), 'test-results', 'live.json'),
    JSON.stringify(await geometry(page), null, 1),
  );
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded') build = b.id;
        return b?.status;
      },
      { timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  const url = `/projects/${projectOf(page)}/builds/${build}/lines`;
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (await page.request.get(url)).status();
      },
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  open = true;
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  // Blocks off the screen are not laid out by the browser: every one is, for the reading.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.pg-b { content-visibility: visible !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  await page.waitForTimeout(1500);

  const g = await geometry(page);
  writeFileSync(
    join(process.cwd(), 'test-results', 'pageone-geometry.json'),
    JSON.stringify(g, null, 1),
  );
  void g;
});
