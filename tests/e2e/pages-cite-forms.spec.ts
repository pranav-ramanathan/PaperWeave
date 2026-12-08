// Pages, citations of several keys, with a note, and natbib's, drawn from the build's .aux where
// the line map cannot prove their paragraph (CITE-AUX, the part #510 left open). Runs only where
// the web server was started with PAGES=1 (README.md, "Test slots").
//
// Each paper has a paragraph the line map proves and one it cannot: "clinic\_survey.csv", whose
// \_ the PDF sets as a rule and not a character, as in phd-student's "Nurses said parents"
// paragraph. The second also has a footnote. On main a citation there was drawn from the .aux only
// when it was LaTeX's \cite of one key with no note; every other one stayed its key. Now the page
// learns how each command prints its keys' labels and notes from the citations the PDF proved
// (lib/pages/citeform.ts), and draws the others the same way: "[1, 3, p. 3]", "(Knuth, 1984;
// Larson et al., 2014, p. 3)", "Larson et al. (2014)".
//
// The spec runs the worker's line-map job itself, as pages-cite-aux.spec.ts does.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const CITES = `${GALLEY} .pw-cite`;
/** The colour of an atom drawn by its key, muted (pages-cite.spec.ts). */
const MUTED = 'rgb(89, 89, 89)';

const filesOf = (name: string) => {
  const dir = join(import.meta.dirname, 'fixtures', name);
  return readdirSync(dir).map((path) => ({ path, text: readFileSync(join(dir, path)) }));
};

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

/** Open the paper, wait for its build and line map, and for the page to take the build's word. */
async function built(page: Page, email: string, name: string, fixture: string, text: string) {
  await signInWithPaper(page, email, `${name} ${run}`, filesOf(fixture));
  await expect(page.locator(GALLEY)).toContainText(text, { timeout: 30_000 });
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
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 30_000 });
}

test("LaTeX's \\cite with several keys and a note, in a paragraph the map cannot prove", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-cite-forms');
  await built(page, email, 'Cite forms', 'cite-plain', 'clinic');
  // The first three are read from the PDF (their paragraph is proven); the last two from the
  // .aux. On main the fourth, `\cite[p.~3]{knuth1984,larson2014}`, stayed its keys.
  await expect(page.locator(CITES)).toHaveText([
    '[1]',
    '[1, 3]',
    '[2, p. 3]',
    '[1, 3, p. 3]',
    '[2]',
  ]);
  for (const i of [3, 4]) await expect(page.locator(CITES).nth(i)).not.toHaveCSS('color', MUTED);
});

test('natbib author-year: \\citep and \\citet, with several keys and a note', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-cite-natbib');
  await built(page, email, 'Cite natbib', 'cite-natbib', 'clinic');
  // On main the last three stayed their keys: natbib's \bibcite was not read.
  await expect(page.locator(CITES)).toHaveText([
    '(Knuth, 1984)',
    'Lamport (1978)',
    '(Knuth, 1984; Lamport, 1978)',
    '(Lamport, 1978, p. 3)',
    'Larson et al. (2014)',
    'Knuth (1984)',
    '(Knuth, 1984; Larson et al., 2014, p. 3)',
  ]);
  for (const i of [4, 5, 6]) await expect(page.locator(CITES).nth(i)).not.toHaveCSS('color', MUTED);
});
