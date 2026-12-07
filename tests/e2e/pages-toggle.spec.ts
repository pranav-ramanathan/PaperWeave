// Pages and Source swap at the same place (Mod+Shift+L, DESIGN 2.9): the caret on a word in Pages
// is in that word in the source, with the PDF pane beside the code; and back, to the full-width
// page with the caret in the same word. From the keyboard only. Runs only where the web server
// was started with PAGES=1.
import { expect, type Page, type Route, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { newPaper, paperId, person, signIn, typingSaved } from './helpers';

/** The word the caret is in, as the page shows it. */
const inWord = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection();
    const text = sel?.anchorNode?.textContent ?? '';
    const at = sel?.anchorOffset ?? 0;
    const [before, after] = [text.slice(0, at).match(/\w*$/)![0], text.slice(at).match(/^\w*/)![0]];
    return before + after;
  });

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

test('Mod+Shift+L swaps Pages and Source with the caret in the same word', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-toggle');
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages toggle', 'article');

  const pagesView = page.getByTestId('pages-view');
  const pdfPane = page.locator('.build');
  const handle = page.getByRole('separator', { name: 'Resize the editor and the PDF' });
  await expect(pagesView.locator('.pg-sheet').first()).toBeVisible();

  // Type a distinctive word into the page, with the keyboard only, and leave the caret in it.
  const galley = pagesView.locator('.pg-galley');
  await galley.locator('p').first().click();
  await page.keyboard.type(' zyzzyva ');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');

  // To Source: the caret is in that word, the PDF pane is beside the code.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  const code = page.locator('.editor .cm-content');
  await expect(code).toBeVisible();
  await expect(pagesView).toHaveCount(0);
  await expect(pdfPane).toBeVisible();
  await expect(handle).toBeVisible();
  await expect(code).toBeFocused();
  await expect.poll(() => inWord(page)).toBe('zyzzyva');
  const [box, pdf] = [await code.boundingBox(), await pdfPane.boundingBox()];
  expect(box!.x + box!.width).toBeLessThanOrEqual(pdf!.x);

  // And back: full width, no PDF pane, the caret in the same word.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(pagesView).toBeVisible();
  await expect(pdfPane).toBeHidden();
  await expect(handle).toBeHidden();
  await expect.poll(() => inWord(page)).toBe('zyzzyva');
  await expect(galley).toBeFocused();
});

// The browser says that an arrow key moved the caret in a task of its own (`selectionchange`),
// and a key pressed just after can be handled first. Here the caret is moved and Mod+Shift+L
// pressed in one task, so the key always comes first: what it carries to Source is the caret as
// the page shows it, not the one from before the move.
test('Mod+Shift+L at once after the caret moved carries the caret as shown', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-toggle-moved');
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages toggle moved', 'article');

  const pagesView = page.getByTestId('pages-view');
  await expect(pagesView.locator('.pg-sheet').first()).toBeVisible();
  await pagesView.locator('.pg-galley p').first().click();
  await page.keyboard.type(' zyzzyva ');
  // Back into the word as ArrowLeft does, and the toggle's key in the same task.
  await page.evaluate(() => {
    const sel = getSelection()!;
    for (let i = 0; i < 3; i++) sel.modify('move', 'backward', 'character');
    const key = { key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true };
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
    );
  });
  const code = page.locator('.editor .cm-content');
  await expect(code).toBeFocused();
  await expect.poll(() => inWord(page)).toBe('zyzzyva');
});

// Pages is drawn in the class's look until the paper's own arrives, and then drawn again in it.
// The place the toggle carried, and the keyboard, stay through that: here the paper's look is
// held back (answered "still being made") until the toggle is done, so it arrives after.
test('the caret the toggle carried stays when the paper’s own look arrives', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-toggle-look');
  let held = true;
  await page.route(/\/projects\/[0-9a-f-]+\/builds\/[0-9a-f-]+\/look$/, (route) =>
    held ? route.fulfill({ status: 202, json: {} }) : route.fallback(),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages toggle look', 'article');

  const pagesView = page.getByTestId('pages-view');
  await expect(pagesView.locator('.pg-sheet').first()).toBeVisible();
  const galley = pagesView.locator('.pg-galley');
  await galley.locator('p').first().click();
  await page.keyboard.type(' zyzzyva ');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(page.locator('.editor .cm-content')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(galley).toBeFocused();
  await expect.poll(() => inWord(page)).toBe('zyzzyva');

  // The paper's look comes (once its build is done): the page is drawn again, in a new galley.
  const before = await galley.elementHandle();
  held = false;
  await expect
    .poll(() => before!.evaluate((node) => node.isConnected), { timeout: 60_000 })
    .toBe(false);
  await expect(galley).toBeFocused();
  await expect.poll(() => inWord(page)).toBe('zyzzyva');
});

// The paper's look arrives while a word is being typed: the view is drawn again, the caret
// carried over, and every key lands, in the order typed. The view brought the carried caret into
// view again two frames after the redraw, by putting it back where it was carried to: a key typed
// in those two frames was left behind it, and the rest typed in front of it (pages-reflow's
// "reflowed words" came out as "eflowed words ... r").
test('keys typed as the paper’s own look arrives all land, in the order typed', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-toggle-look-keys');
  // The view's first ask for the paper's look is held until the test lets it through.
  let held: Route | null = null;
  let letThrough = false;
  await page.route(/\/projects\/[0-9a-f-]+\/builds\/[0-9a-f-]+\/look$/, (route) => {
    if (letThrough) return route.fallback();
    held = route;
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages look keys', 'article');
  const id = paperId(page);
  const exported = async () => {
    const res = await page.request.get(`/projects/${id}/export`);
    expect(res.ok()).toBe(true);
    const { entries } = await readZip(new Uint8Array(await res.body()));
    return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
  };

  const pages = page.getByTestId('pages-view');
  const galley = pages.locator('.pg-galley');
  const first = galley.locator('p').first();
  await expect(first).toBeVisible();
  // The build is done and the view has asked for its look.
  await expect.poll(() => held !== null, { timeout: 60_000 }).toBe(true);
  const original = await exported();
  const before = await galley.elementHandle();
  await first.click();

  // Let the look through, and keep typing through the redraw, in runs of keys, so that some fall
  // in the frames just after it.
  letThrough = true;
  await held!.fallback();
  let typed = '';
  // Stop on the look handoff. A fixed key count can run out while the view is still preparing.
  const pending = () =>
    before!.evaluate(
      (n) =>
        n.isConnected &&
        n.closest('[data-testid="pages-view"]')?.getAttribute('data-look') === 'pending',
    );
  for (let i = 0; await pending(); i++) {
    const run = ` ${String.fromCharCode(97 + (i % 26))}abcdefghijklmnopqrstuvwxyz`;
    await page.keyboard.type(run);
    typed += run;
  }
  expect(await before!.evaluate((n) => n.isConnected), 'the view was drawn again').toBe(false);
  await page.keyboard.type(' zyzzyva ');
  typed += ' zyzzyva ';

  await expect(galley).toBeFocused();
  await expect(first).toContainText(typed);
  await typingSaved(page);
  const saved = await exported();
  expect(saved).toContain(typed);
  expect(saved.replace(typed, '')).toBe(original);
});
