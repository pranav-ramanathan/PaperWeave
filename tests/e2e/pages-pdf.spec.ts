// The PDF button of Pages and its overlay (design 3.5). Runs only where the web server was started
// with the switch on.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, newPaper, PAGES_STATUS, person, run, signIn } from './helpers';
import { settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

test('reopening the PDF overlay reuses a large build from the store', async ({ browser }) => {
  test.setTimeout(420_000);
  const fixture = (file: string) =>
    readFileSync(join(import.meta.dirname, '../../fixtures/article-basic', file), 'utf8');
  // An uncompressed, unreferenced PDF stream makes the build large without changing the page.
  const main = fixture('main.tex').replace(
    '\\begin{document}',
    '\\pdfcompresslevel=0\\immediate\\pdfobj stream file {padding.dat}\n\\begin{document}',
  );
  const { page } = await settledPaper(browser, {
    name: 'large-pdf',
    files: [
      { path: 'main.tex', text: main },
      { path: 'refs.bib', text: fixture('refs.bib') },
      { path: 'padding.dat', text: Buffer.alloc(4_500_000) },
    ],
  });

  // Routing disables the HTTP cache. Observe Chromium directly, starting cold after Pages drew.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.clearBrowserCache');
  const opens: { signed: string | null; cached: boolean }[] = [];
  cdp.on('Network.responseReceived', ({ response }) => {
    if (response.mimeType !== 'application/pdf' || !response.url.includes('/sha256/')) return;
    opens.push({
      signed: new URL(response.url).searchParams.get('X-Amz-Date'),
      cached: !!response.fromDiskCache,
    });
  });
  const dialog = page.getByRole('dialog', { name: 'Compiled PDF' });
  // Three opens include a pair in the same signing window even across a boundary.
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(dialog.locator('.pdf-page canvas').first()).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
  expect(opens).toHaveLength(3);
  expect(opens.some((o) => o.cached)).toBe(true);
  expect(opens.filter((o) => !o.cached)).toHaveLength(new Set(opens.map((o) => o.signed)).size);
});

test('the PDF button opens the latest PDF in an overlay; Esc closes it and focus returns to the text', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'pages-pdf');
  await page.goto('/sign-in');
  await signIn(page, email);
  // Not yet built, or built: either way the first look is checked before the build is waited for.
  const builds = /\/projects\/[^/]+\/builds$/;
  let hold = true;
  await page.route(builds, async (route) => {
    if (!hold || route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: { latest: null, lastGood: null, edits: '', review: '' } });
  });
  await newPaper(page, `Pages PDF ${run}`, 'article');

  const button = page.getByRole('button', { name: 'PDF', exact: true });
  // Closed, it gives the keyboard back to the text, at its caret (G1-F17): given back to the
  // button, the next keys typed went nowhere.
  const text = page.locator('[data-testid="pages-view"] .pg-galley.ProseMirror');
  const dialog = page.getByRole('dialog', { name: 'Compiled PDF' });
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');

  // Before the first build: no PDF, and it says so. (Opened once the page is drawn: before
  // that there is no text to give the keyboard back to, and it goes back to the button.)
  await expect(text).toBeVisible();
  await button.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('No PDF yet. The first build is running.');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(text).toBeFocused();

  // The real build: the pane's own status (not drawn in Pages) says when the PDF is there.
  hold = false;
  await page.reload();
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 120_000 },
  );
  // The overlay says what the page's status says of the page against this PDF (G1-F7): before,
  // it said "Matches the PDF" from the builds alone, whatever the page showed. This paper's page
  // is the Blank Article's: where Pages draws it as the PDF has it (since G1-F22 its pages break
  // where the PDF's do), the overlay says so of this PDF (G1-F14); where it does not, the same
  // words as the page.
  const chip = page.locator(PAGES_STATUS);
  await expect(chip).not.toHaveText(/^$|Building…|Built\. Matching/, { timeout: 90_000 });
  const pageSays = (await chip.textContent())!;
  await button.click();
  await expect(dialog.getByRole('status')).toHaveText(
    pageSays === 'Matches the PDF' ? 'The page matches this PDF' : pageSays,
  );
  await expect(dialog).toContainText(/Built at \d/);
  await expect(dialog.getByRole('region', { name: 'Pages of the PDF' })).toBeVisible();
  await expect(dialog.locator('.pdf-page canvas').first()).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toHaveAccessibleDescription(/Built at \d/);

  // Focus is inside, and stays inside through a full turn of Tab.
  for (let i = 0; i < 6; i++) {
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
  }

  await audit(page, 'pages PDF overlay, light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.context().addCookies([{ name: 'pw_theme', value: 'dark', url: page.url() }]);
  await page.reload();
  await expect(text).toBeVisible();
  await button.click();
  await expect(dialog.locator('.pdf-page canvas').first()).toBeVisible({ timeout: 30_000 });
  await audit(page, 'pages PDF overlay, dark');

  // Close button and Esc both close it; focus goes back to the text.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(text).toBeFocused();
  await button.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(text).toBeFocused();

  // The text ahead of the PDF is said so.
  await page.route(builds, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    if (body.lastGood) body.lastGood.stale = true;
    return route.fulfill({ response: res, json: body });
  });
  await button.click();
  await expect(dialog).toContainText('Your text is ahead of this PDF. Building…');
});
