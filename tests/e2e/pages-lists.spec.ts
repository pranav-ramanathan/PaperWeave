// Pages, nested lists (P28): Tab in a list item puts it under the item before, Shift+Tab takes it
// out again, and each is saved as only the `\begin` and `\end` lines that change. An item with a
// custom `\item[label]` moves with its label as written. The bytes checked are the paper's own, as
// its export gives them once the editor says they are saved. Runs only where the web server was
// started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, person, pointAfter, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;

const ITEMS = [
  '  \\item Kestrel counts rose at the site.',
  '  \\item Heron counts fell at the site.',
  '  \\item[Note] Plover counts held at the site.',
];
const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  'Birds were counted at the site on every visit.',
  '',
  '\\begin{itemize}',
  ...ITEMS,
  '\\end{itemize}',
  '',
  '\\end{document}',
  '',
].join('\n');

/** MAIN with the item `line` in a list of its own, as Tab writes it. */
const nested = (line: string) =>
  MAIN.replace(line, `  \\begin{itemize}\n  ${line}\n  \\end{itemize}`);

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

async function clickAfter(page: Page, word: string) {
  const at = await pointAfter(page, GALLEY, word);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(GALLEY)).toBeFocused();
}

test('Tab nests a list item and Shift+Tab takes it out, saving only those lines', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-lists');
  await signInWithPaper(page, email, `Pages lists ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toContainText('Plover');
  await atRest(page);
  expect(await exported(page)).toBe(MAIN);
  const items = page.locator(`${GALLEY} li`);
  await expect(items).toHaveCount(3);

  // Tab in the second item: it goes under the first, drawn one level in.
  await clickAfter(page, 'Heron');
  const flatLeft = (await items.nth(1).boundingBox())!.x;
  await page.keyboard.press('Tab');
  await savedAs(page, nested(ITEMS[1]));
  await expect(items.nth(1)).toHaveAttribute('data-depth', '1');
  expect((await items.nth(1).boundingBox())!.x).toBeGreaterThan(flatLeft + 10);
  // The keys went to the text: the focus is still there, and typing lands in the item.
  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.type('!');
  await savedAs(page, nested(ITEMS[1]).replace('Heron', 'Heron!'));
  await page.keyboard.press('Backspace');
  await savedAs(page, nested(ITEMS[1]));

  // Shift+Tab: out again, byte for byte.
  await page.keyboard.press('Shift+Tab');
  await savedAs(page, MAIN);
  await expect(items.nth(1)).not.toHaveAttribute('data-depth');

  // The labelled item moves with its label as written.
  await clickAfter(page, 'Plover');
  await page.keyboard.press('Tab');
  await savedAs(page, nested(ITEMS[2]));
  await expect(items.nth(2)).toHaveAttribute('data-label', 'Note');
  await page.keyboard.press('Shift+Tab');
  await savedAs(page, MAIN);

  // The first item has nothing to go under: Tab changes nothing and keeps the focus.
  await clickAfter(page, 'Kestrel');
  await page.keyboard.press('Tab');
  await expect(page.locator(GALLEY)).toBeFocused();
  expect(await exported(page)).toBe(MAIN);
});

test('Enter at the end of an item puts the caret in the new item, and typing fills it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-lists-enter');
  await signInWithPaper(page, email, `Pages list Enter ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toContainText('Plover');
  await atRest(page);
  const items = page.locator(`${GALLEY} li`);
  await expect(items).toHaveCount(3);

  // The new item takes what is typed; the item after it is untouched.
  await clickAfter(page, 'Kestrel');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Qw7');
  const filled = MAIN.replace(ITEMS[0], `${ITEMS[0]}\n  \\item Qw7`);
  await savedAs(page, filled);
  await expect(items).toHaveCount(4);
  await expect(items.nth(1)).toHaveText('Qw7');
  await expect(items.nth(2)).toContainText('Heron counts fell');

  // Enter again in an empty item in the middle of the list writes no second \item.
  await clickAfter(page, 'Heron');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Zq');
  await savedAs(page, filled.replace(ITEMS[1], `${ITEMS[1]}\n  \\item Zq`));
  await expect(items).toHaveCount(5);
  await expect(items.nth(3)).toHaveText('Zq');
});
