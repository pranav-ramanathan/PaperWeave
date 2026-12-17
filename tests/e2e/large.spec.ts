// Files larger than a function may take or send (4.5 MB on Vercel, docs/deploy.md), through the
// real pages: a ZIP imported, a file added, a PDF and two ZIPs downloaded. Locally nothing limits
// a request, so these tests look at where the bytes went: none may pass through the app in one
// piece. Needs the services in infra/compose.yaml.
import { expect, type Page, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { clickAfter, ORIGIN, person, run, showVisual, signIn } from './helpers';
import { importZipByDialog as importZip } from './start';

const FUNCTION_LIMIT = 4_500_000;
const STORE = process.env.S3_ENDPOINT ?? 'http://localhost:8333';
// A small valid PNG, 8 by 8. The large pictures below are this followed by padding, which a
// decoder ignores after the last chunk.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAFklEQVR4nGP4DwUMSAwGBgYGQgw0XQC54i/RD0GiIwAAAABJRU5ErkJggg==',
  'base64',
);
const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\begin{document}',
  'Big.',
  '\\begin{figure}[t]',
  '  \\includegraphics[width=2cm]{figs/noise}',
  '  \\caption{Large.}',
  '\\end{figure}',
  '\\end{document}',
  '',
].join('\n');

/** Every request a page makes to the app that carries a body, and every PUT to the store. */
function watch(page: Page) {
  const toApp: { url: string; bytes: number }[] = [];
  const toStore: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.origin === STORE && r.method() === 'PUT') toStore.push(r.url());
    else if (url.origin === new URL(page.url() || ORIGIN).origin)
      toApp.push({ url: r.url(), bytes: r.postDataBuffer()?.length ?? 0 });
  });
  return { toApp, toStore };
}

test('large uploads go to the store, and large downloads come from it or are streamed', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'large-owner');
  const page = owner.page;
  const sent = watch(page);
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  const noise = Buffer.concat([PNG, randomBytes(6_000_000)]);
  const name = `Large ${run}`;
  const zip = join(dir, `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'figs/noise.png', bytes: noise },
      { path: 'figs/dot.png', bytes: PNG },
      // The chart page shows a chart only if the paper holds both of its files.
      { path: 'charts/big.pdf', bytes: Buffer.from('%PDF-1.5\n') },
    ]),
  );
  expect(readFileSync(zip).length).toBeGreaterThan(FUNCTION_LIMIT);

  // Import: the ZIP is put in the store, and the app is told only where.
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  const paper = page.url();
  const projectId = /\/projects\/([0-9a-f-]{36})/.exec(paper)![1];
  expect(sent.toStore).toHaveLength(1);
  expect(Math.max(...sent.toApp.map((r) => r.bytes))).toBeLessThan(FUNCTION_LIMIT);
  await expect(page.getByRole('row', { name: /figs\/noise\.png/ })).toBeVisible();

  // The temporary object is gone once the paper exists.
  const tmp = await fetch(
    `${STORE}/${process.env.S3_BUCKET ?? 'paperweave'}?list-type=2&prefix=tmp/`,
  );
  const keys = [...(await tmp.text()).matchAll(/<Key>(tmp\/[^<]*)<\/Key>/g)].map((m) => m[1]);
  expect(keys.some((k) => sent.toStore[0].includes(k))).toBe(false);

  // Add a file over the limit.
  const big = randomBytes(5_000_000);
  writeFileSync(join(dir, 'big.dat'), big);
  await page.getByLabel('Name, with folders if you like').fill('data/big.dat');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'big.dat'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added data/big.dat.');
  expect(sent.toStore).toHaveLength(2);
  expect(Math.max(...sent.toApp.map((r) => r.bytes))).toBeLessThan(FUNCTION_LIMIT);

  // A small file is posted with the form, as it always was.
  writeFileSync(join(dir, 'small.txt'), 'small\n');
  await page.getByLabel('Name, with folders if you like').fill('data/small.txt');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'small.txt'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added data/small.txt.');
  expect(sent.toStore).toHaveLength(2);

  // A file over the limit of 50 MB is refused by the page, before anything is sent.
  writeFileSync(join(dir, 'huge.dat'), Buffer.alloc(50_000_001));
  await page.getByLabel('Name, with folders if you like').fill('data/huge.dat');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'huge.dat'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'too large' })).toBeVisible();
  expect(sent.toStore).toHaveLength(2);

  // A chart's picture over the limit, added as a file like any other.
  const bigChart = Buffer.concat([PNG, randomBytes(5_000_000)]);
  writeFileSync(join(dir, 'chart.png'), bigChart);
  await page.getByLabel('Name, with folders if you like').fill('charts/big.png');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'chart.png'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added charts/big.png.');
  expect(sent.toStore).toHaveLength(3);

  // The export is streamed: it has no length of its own, and holds every byte.
  const exported = await page.request.get(`/projects/${projectId}/export`);
  expect(exported.headers()['content-length']).toBeUndefined();
  const back = await readZip(new Uint8Array(await exported.body()));
  expect(
    Buffer.from(back.entries.find((e) => e.path === 'figs/noise.png')!.bytes).equals(noise),
  ).toBe(true);
  expect(Buffer.from(back.entries.find((e) => e.path === 'data/big.dat')!.bytes).equals(big)).toBe(
    true,
  );

  // A revision (the second: the export cut the first), with a built PDF of 5 MB (put there directly: building one takes a worker).
  await page.getByLabel('Name for the paper as it is now').fill('Large');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved as revision 2.');
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  const store = blobStore({
    S3_ENDPOINT: STORE,
    S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
    S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
  });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.5\n'), randomBytes(5_000_000)]);
  const small = Buffer.concat([Buffer.from('%PDF-1.5\n'), randomBytes(2_000)]);
  const revision = (
    await pool.query(
      'select id from revisions where project_id = $1 order by number desc limit 1',
      [projectId],
    )
  ).rows[0].id;
  const built = async (bytes: Buffer, revisionId: string | null) =>
    (
      await pool.query(
        `insert into builds (project_id, status, revision_id, pdf_digest, finished_at)
         values ($1, 'succeeded', $2, $3, now()) returning id`,
        [projectId, revisionId, await store.put(bytes)],
      )
    ).rows[0].id as string;
  const bigBuild = await built(pdf, revision);
  const smallBuild = await built(small, null);
  const chartId = (
    await pool.query(
      `insert into charts (project_id, name, dataset_file_id, spec, status, drawn_at)
       select $1, 'big', id, '{}', 'drawn', now() from files
       where project_id = $1 and path = 'main.tex' returning id`,
      [projectId],
    )
  ).rows[0].id as string;
  await pool.end();

  // The revision's PDF: a redirect to a signed address in the store, which sends it with the
  // paper's name.
  const asked = await page.request.get(`/projects/${projectId}/revisions/${revision}/pdf`, {
    maxRedirects: 0,
  });
  expect(asked.status()).toBe(303);
  const to = new URL(asked.headers().location);
  expect(to.origin).toBe(STORE);
  expect(to.searchParams.get('X-Amz-Signature')).toBeTruthy();
  const sentFromStore = await fetch(to);
  expect(Buffer.from(await sentFromStore.arrayBuffer()).equals(pdf)).toBe(true);
  expect(sentFromStore.headers.get('content-type')).toBe('application/pdf');
  expect(sentFromStore.headers.get('content-disposition')).toContain(`filename="${name} r2.pdf"`);
  // And a browser page follows it: the store answers its origin, and the page's policy allows it.
  const fetched = await page.evaluate(async (url) => {
    const res = await fetch(url);
    return { ok: res.ok, length: (await res.arrayBuffer()).byteLength };
  }, `/projects/${projectId}/revisions/${revision}/pdf`);
  expect(fetched).toEqual({ ok: true, length: pdf.length });

  // The build's PDF, which the pages show in place: inline.
  const buildPdf = await page.request.get(`/projects/${projectId}/builds/${bigBuild}/pdf`, {
    maxRedirects: 0,
  });
  expect(buildPdf.status()).toBe(303);
  expect(buildPdf.headers()['cache-control']).toBe('private, no-cache');
  const shown = await fetch(buildPdf.headers().location);
  expect(shown.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
  expect(shown.headers.get('content-disposition')).toMatch(/^inline;/);
  expect(Buffer.from(await shown.arrayBuffer()).equals(pdf)).toBe(true);

  // A small one is still sent from the app, and kept by the browser as it was.
  const direct = await page.request.get(`/projects/${projectId}/builds/${smallBuild}/pdf`, {
    maxRedirects: 0,
  });
  expect(direct.status()).toBe(200);
  expect(direct.headers()['cache-control']).toBe('private, no-cache');
  expect((await direct.body()).equals(small)).toBe(true);

  // A picture and a chart's picture over the limit are redirected the same way, as images.
  const stored = async (path: string, bytes: Buffer) => {
    const res = await page.request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers()['cache-control']).toBe('no-store');
    const at = new URL(res.headers().location);
    expect(at.origin).toBe(STORE);
    expect(at.searchParams.get('X-Amz-Signature')).toBeTruthy();
    expect(at.searchParams.get('X-Amz-Expires')).toBe('300');
    const got = await fetch(at);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await got.arrayBuffer()).equals(bytes)).toBe(true);
  };
  await stored(`/projects/${projectId}/picture?target=figs/noise`, noise);
  await stored(`/projects/${projectId}/charts/${chartId}/png`, bigChart);

  // The pages' policy lets an image come from the store.
  const listed = await page.request.get('/projects');
  expect(listed.headers()['content-security-policy']).toContain(
    `img-src 'self' data: blob: ${STORE}`,
  );

  // A small picture is still sent from the app, and kept by the browser as it was.
  const dot = await page.request.get(`/projects/${projectId}/picture?target=figs/dot`, {
    maxRedirects: 0,
  });
  expect(dot.status()).toBe(200);
  expect(dot.headers()['cache-control']).toBe('private, no-cache');
  expect(dot.headers()['x-content-type-options']).toBe('nosniff');
  expect(dot.headers()['content-security-policy']).toBe("default-src 'none'; sandbox");
  const etag = dot.headers().etag;
  expect(etag).toBeTruthy();
  const again = await page.request.get(`/projects/${projectId}/picture?target=figs/dot`, {
    headers: { 'if-none-match': etag },
    maxRedirects: 0,
  });
  expect(again.status()).toBe(304);

  // And the browser shows them: the editor's picture, and the chart page's.
  await page.goto(paper);
  await page.getByRole('link', { name: 'main.tex' }).click();
  const shownPicture = page.locator('.editor .visual .ProseMirror').locator('img');
  await expect
    .poll(() => shownPicture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(8);
  await page.goto(`/projects/${projectId}/charts/${chartId}`);
  await expect
    .poll(() => page.locator('img.chart').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(8);

  // Someone who is not on the paper is sent nowhere: no address is made for them.
  const outsider = await person(browser, 'large-outsider');
  await outsider.page.goto('/sign-in');
  await signIn(outsider.page, outsider.email);
  const refused = await outsider.page.request.get(
    `/projects/${projectId}/revisions/${revision}/pdf`,
    { maxRedirects: 0 },
  );
  expect(refused.status()).toBe(404);
  expect(refused.headers().location).toBeUndefined();
  for (const path of [`picture?target=figs/noise`, `charts/${chartId}/png`]) {
    const no = await outsider.page.request.get(`/projects/${projectId}/${path}`, {
      maxRedirects: 0,
    });
    expect(no.status()).toBe(404);
    expect(no.headers().location).toBeUndefined();
  }

  // The revision's ZIP is streamed too, and holds the same bytes.
  const revZip = await page.request.get(`/projects/${projectId}/revisions/${revision}/zip`);
  expect(revZip.headers()['content-length']).toBeUndefined();
  const revBack = await readZip(new Uint8Array(await revZip.body()));
  expect(
    Buffer.from(revBack.entries.find((e) => e.path === 'figs/noise.png')!.bytes).equals(noise),
  ).toBe(true);
});

// A long file in the visual view: blocks out of sight are not laid out until they come near (which
// keeps a key fast), without cutting off what is wider than the pane, and typing in a paragraph
// that has a marked finding after the caret leaves the mark on its own word. No timing is asserted
// (it would flake in CI); the speed is measured in docs/benchmarks.md.
test('typing in the visual view of a long file keeps its marks and its wide blocks', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'large-visual');
  const page = owner.page;
  const terms = Array.from({ length: 40 }, (_, i) => `x_{${i}}^{2}`).join(' + ');
  // Sentences that start alike one after the other are a finding of their own: vary them.
  const OPENERS = ['The', 'Our', 'Each', 'This', 'Every', 'That', 'Its', 'Both', 'Some'];
  const main = [
    '\\documentclass{article}',
    '\\usepackage{amsmath}',
    '\\begin{document}',
    'The first paragraph is short.',
    '',
    '\\begin{equation}',
    `  ${terms}`,
    '\\end{equation}',
    '',
  ];
  for (let i = 1; i <= 300; i++) {
    main.push(
      i === 150
        ? 'We saw a zebra near the river and counted it. The sentense is short.'
        : `${OPENERS[i % OPENERS.length]} flux over the whole run was consistent with the model of the earlier run, which is what the calibration allows for this kind of detector.`,
      '',
    );
  }
  main.push('\\end{document}', '');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Long ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main.join('\n')) }]));
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await expect(page.getByRole('heading', { name: `Long ${run}` })).toBeVisible();
  await page.getByRole('link', { name: 'main.tex', exact: true }).first().click();
  await showVisual(page);
  const visual = '.editor .visual .ProseMirror';
  const status = page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
  await expect(status).toHaveText('All edits saved.', { timeout: 60_000 });

  // Blocks of the document are drawn only when they come near.
  await expect(page.locator(`${visual} > p`).nth(250)).toHaveCSS('content-visibility', 'auto');
  // A formula wider than the pane scrolls in its own block; the pane itself does not. What scrolls
  // is the formula's KaTeX box, .katex-display (apps/web/app/next/text.css), inside the block.
  const formula = page.locator(`${visual} > div.pw-math`).first();
  await expect(formula.locator('.katex').first()).toBeVisible({ timeout: 30_000 });
  const scroller = formula.locator('.katex-display').first();
  await expect(scroller).toHaveCSS('overflow-x', 'auto');
  expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // And nothing of it is cut off: scrolled to its end, its last term is inside its box.
  const ends = await scroller.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    const terms = el.querySelectorAll('.katex-html > .katex-base');
    return {
      box: el.getBoundingClientRect().right,
      last: terms[terms.length - 1].getBoundingClientRect().right,
    };
  });
  expect(ends.last).toBeLessThanOrEqual(ends.box + 1);
  const pane = page.locator('.editor .visual');
  expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // The finding after the caret is marked; a word typed before it leaves the mark on its word.
  await expect(page.locator(`${visual} .finding-mark`)).toHaveText(['sentense'], {
    timeout: 30_000,
  });
  await clickAfter(page, visual, 'zebra');
  await page.keyboard.type(' big');
  await expect(page.locator(`${visual} > p`, { hasText: 'sentense' })).toContainText(
    'a zebra big near the river',
  );
  await expect(status).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(page.locator(`${visual} .finding-mark`)).toHaveText(['sentense']);
});
