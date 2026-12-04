// What the upload forms say while a large file goes to the store, and when it does not get there.
// Needs the services in infra/compose.yaml.
import { expect, type Page, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  dropOn,
  EDITOR,
  importPaperByDialog,
  person,
  run,
  showSource,
  signIn,
  sourceText,
  startImport,
} from './helpers';

const STORE = process.env.S3_ENDPOINT ?? 'http://localhost:8333';
const MAIN = '\\documentclass{article}\n\\begin{document}\nBig.\n\\end{document}\n';

/** A project ZIP of about 6 MB, over what a function takes. */
async function bigZip(name: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'figs/noise.png', bytes: randomBytes(6_000_000) },
    ]),
  );
  return zip;
}

async function signedIn(browser: Parameters<typeof person>[0], who: string) {
  const owner = await person(browser, who);
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  return owner.page;
}

/** The upload is what is tested: the dialog's form is sent, and the test watches what follows. */
const importZip = (page: Page, zip: string) => startImport(page, zip);

test('a large upload says it is uploading', async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await signedIn(browser, 'uploading');
  const name = `Uploading ${run}`;
  await page.route(`${STORE}/**`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await new Promise((r) => setTimeout(r, 3_000));
    await route.fallback();
  });
  await importZip(page, await bigZip(name));
  await expect(page.getByRole('progressbar', { name: 'Uploaded so far' })).toBeVisible();
  await expect(page.getByText(`Uploading ${name}.zip`)).toBeVisible();
  // Bytes are going, so the page is not "waiting for the server".
  await expect(page.locator('#waiting')).toHaveText('');
  await expect(page.getByRole('heading', { name })).toBeVisible();
});

test('a large upload asks for an address of its own size, and one without a size is refused', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await signedIn(browser, 'uploadsize');
  const name = `Sized ${run}`;
  const zip = await bigZip(name);
  const asked = page.waitForRequest('**/api/uploads');
  await importZip(page, zip);
  const body = (await asked).postDataJSON() as { kind: string; size: number };
  expect(body.kind).toBe('zip');
  expect(body.size).toBe(statSync(zip).size);
  // Put in the store and imported, end to end.
  await expect(page.getByRole('heading', { name })).toBeVisible();
  // An address without a size, or over the limit, is not given.
  const post = (data: object) =>
    page.request.post('/api/uploads', { data, headers: { origin: new URL(page.url()).origin } });
  expect((await post({ kind: 'zip' })).status()).toBe(400);
  expect((await post({ kind: 'zip', size: 1e12 })).status()).toBe(400);
});

test("an upload that does not reach the store, or is not started, says so in the page's words", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await signedIn(browser, 'uploadfails');
  const name = `Upload fails ${run}`;
  const zip = await bigZip(name);
  const alert = (hasText: string) => page.getByRole('alert').filter({ hasText });

  await page.route(`${STORE}/**`, (route) =>
    route.request().method() === 'PUT' ? route.abort('connectionfailed') : route.fallback(),
  );
  await importZip(page, zip);
  await expect(alert('did not reach the store')).toBeVisible();
  await expect(alert('Failed to fetch')).toHaveCount(0);
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await page.unroute(`${STORE}/**`);

  await page.route('**/api/uploads', (route) => route.abort('connectionfailed'));
  await page.getByRole('button', { name: 'Import ZIP' }).click();
  await expect(alert('The server did not answer')).toBeVisible();
  await page.unroute('**/api/uploads');

  // The button is free again.
  await page.getByRole('button', { name: 'Import ZIP' }).click();
  await expect(page).toHaveURL(EDITOR);
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible({ timeout: 15_000 });
});

test('an upload that stops is given up', async ({ browser }) => {
  const page = await signedIn(browser, 'uploadstops');
  // The page's clock, moved by the test: the upload is given up after 30 seconds of it without a
  // byte leaving, not of the test's.
  await page.clock.install();
  await page.reload();
  let put: () => void = () => {};
  const putting = new Promise<void>((done) => (put = done));
  await page.route(`${STORE}/**`, (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    put();
    return new Promise<void>(() => {});
  });
  await importZip(page, await bigZip(`Upload stops ${run}`));
  await putting;
  const alert = page.getByRole('alert').filter({ hasText: 'did not reach the store' });
  // Within 45 seconds of the page's clock, as when this test waited them out.
  for (let s = 0; s < 45 && !(await alert.isVisible()); s += 5) await page.clock.fastForward(5_000);
  await expect(alert).toBeVisible();
});

test('a page restored after a large upload was posted is a form that can be used again', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await signedIn(browser, 'uploadback');
  // The post goes nowhere, so the page stays as it is when the person goes back to it.
  await page.evaluate(() => {
    HTMLFormElement.prototype.submit = () => {};
  });
  await importZip(page, await bigZip(`Back ${run}`));
  await expect(
    page.getByText(`Back ${run}.zip is uploaded. Waiting for the server to take it.`),
  ).toBeVisible({ timeout: 60_000 });
  const form = page.locator('form', { has: page.getByLabel('Archive file') });
  await expect(form.locator('input[type=hidden][name=key]')).toHaveCount(1);

  // What a browser does when it brings the page back from its cache.
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(page.getByText('is uploaded. Waiting for the server')).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: 'Uploaded so far' })).toHaveCount(0);
  await expect(page.locator('#waiting')).toHaveText('');
  await expect(page.getByLabel('Archive file')).toBeEnabled();
  await expect(
    form.locator('input[type=hidden][name=key], input[type=hidden][name=name]'),
  ).toHaveCount(0);
});

test('files dropped on the editor’s sidebar are uploaded into the paper; one of a name taken asks first', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const page = await signedIn(browser, 'uploaddrop');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Dropped ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await importPaperByDialog(page, zip);
  await expect(page).toHaveURL(EDITOR);
  const tree = page.getByRole('navigation', { name: 'Files' });
  const text = (words: string) => ({
    name: 'extra.tex',
    type: 'text/x-tex',
    base64: Buffer.from(words).toString('base64'),
  });

  // A picture and a text file, each dropped on the tree: taken by the page (the browser does not
  // open them in the tab), uploaded, and listed.
  const picture = {
    name: 'p.png',
    type: 'image/png',
    base64:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  };
  expect(await dropOn(tree, { file: picture })).toEqual({ over: true, drop: true });
  await expect(tree.getByRole('button', { name: 'p.png', exact: true })).toBeVisible();
  expect(await dropOn(tree, { file: text('First words.\n') })).toEqual({
    over: true,
    drop: true,
  });
  await expect(tree.getByRole('link', { name: 'extra.tex', exact: true })).toBeVisible();
  // The editor stayed where it was.
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();

  // The same name again: nothing is replaced until the person says so.
  const id = /\/projects\/([0-9a-f-]{36})/.exec(page.url())![1];
  const inPaper = async () => {
    const res = await page.request.get(`/projects/${id}/export`);
    expect(res.ok()).toBe(true);
    return Object.fromEntries(
      (await readZip(await res.body())).entries.map((e) => [
        e.path,
        Buffer.from(e.bytes).toString(),
      ]),
    );
  };
  await dropOn(tree, { file: text('Second words.\n') });
  const replace = tree.getByRole('button', { name: 'Replace', exact: true });
  await expect(replace).toBeVisible();
  expect((await inPaper())['extra.tex']).toBe('First words.\n');
  await replace.click();
  await expect(replace).toHaveCount(0);
  await expect.poll(async () => (await inPaper())['extra.tex']).toBe('Second words.\n');
  // Everything dropped is in the paper.
  expect(Object.keys(await inPaper())).toEqual(
    expect.arrayContaining(['main.tex', 'p.png', 'extra.tex']),
  );
  // And opens from the tree.
  await tree.getByRole('link', { name: 'extra.tex', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Editor for extra.tex' })).toBeVisible();
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain('Second words.');
});
