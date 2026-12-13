// Pages, citation labels from the build's .aux (CITE-AUX; phd-student 6 in the third G1 persona
// run). Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
//
// "The PDF prints 'in cities [2]'. The page keeps drawing a grey 'larson2014', even after a reload
// and with 'The PDF is up to date'." Her paper, as she had it (tests/e2e/fixtures/phd-student):
// `\cite{larson2014}` stands in a paragraph with a footnote, which the line map could not prove, so
// the PDF was never read there. Now the build's .aux gives each key its label, and the page draws
// it in the brackets the PDF printed a proven citation in. Since LINEMAP-FOOTNOTE the map proves
// her paragraph too, and the citation is read from the PDF there as any proven one is.
//
// The page's ask for the line map waits until the spec lets it through, so that the page is seen
// before the build's word and after it; the spec runs the worker's line-map job itself, as
// pages-cite.spec.ts does.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const CITES = `${GALLEY} .pw-cite`;
/** The colour of an atom drawn by its key, muted (pages-cite.spec.ts). */
const MUTED = 'rgb(89, 89, 89)';

const DIR = join(import.meta.dirname, 'fixtures', 'phd-student');
const FILES = readdirSync(DIR).map((path) => ({ path, text: readFileSync(join(DIR, path)) }));

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The first build, once it has succeeded. */
async function firstBuild(page: Page) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = (await (
          await page.request.get(`/projects/${projectOf(page)}/builds`)
        ).json()) as { latest: { id: string; status: string } | null };
        if (!b.latest) return 'waiting for a build';
        if (b.latest.status !== 'succeeded') return b.latest.status;
        id = b.latest.id;
        return 'succeeded';
      },
      { timeout: 150_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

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

test("a citation in a paragraph with a footnote is drawn as the PDF prints it, from the build's .aux", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-cite-aux');
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    await open;
    await route.fallback();
  });
  await signInWithPaper(page, email, `Vaccine uptake ${run}`, FILES);
  await expect(page.locator(GALLEY)).toContainText('distance matters most', { timeout: 30_000 });

  // Before the build's word: each citation is a placeholder in the text's colour (PRINTED-INLINE:
  // it was its key, muted), named by its key to a reader.
  await expect(page.locator(CITES)).toHaveText(['…', '…', '…']);
  const larson = page.locator(CITES).nth(1);
  await expect(larson).toHaveAttribute('aria-label', 'citation, not built yet: larson2014');
  const textColor = await larson.evaluate((el) => getComputedStyle(el.parentElement!).color);
  await expect(larson).toHaveCSS('color', textColor);

  const build = await firstBuild(page);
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

  // After it: "[2]", as the PDF prints it in "in cities [2]", and no longer muted. (On main the
  // middle one stayed "larson2014": its paragraph is not one the line map proves.)
  release();
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 30_000 });
  await expect(page.locator(CITES)).toHaveText(['[1]', '[2]', '[1]']);
  await expect(larson).not.toHaveCSS('color', MUTED);
  // The status no longer says of her paragraph that a citation is shown by its key.
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  // Her paragraph is not listed (LINEMAP-FOOTNOTE: the line map proves it, on its own lines; on
  // main it was listed, not proven). Another of hers is, so "Show which" is shown once the status
  // has what the page takes from the build (the pictures come on their own clock, hardfeed.ts):
  // read it at rest, not while it still says "Building…".
  await atRest(page);
  const which = page.getByRole('button', { name: 'Show which' });
  await expect(which).toBeVisible();
  if ((await which.getAttribute('aria-expanded')) !== 'true') await which.click();
  const list = page.locator(`${VIEW} .pg-unlike`);
  await expect(list).toContainText('Nurses said parents');
  await expect(list).not.toContainText('Rural parents travel far');
  await expect(list).not.toContainText('shown by its key');
});
