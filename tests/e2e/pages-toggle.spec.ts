// Pages and Source swap at the same place (Mod+Shift+L, DESIGN 2.9): the caret on a word in Pages
// is in that word in the source, with the PDF pane beside the code; and back, to the full-width
// page with the caret in the same word. From the keyboard only. Runs only where the web server
// was started with PAGES=1.
import { expect, test } from '@playwright/test';
import { newPaper, person, signIn } from './helpers';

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
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' zyzzyva');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');

  // To Source: the caret is in that word, the PDF pane is beside the code.
  await page.keyboard.press('Control+Shift+L');
  const code = page.locator('.editor .cm-content');
  await expect(code).toBeVisible();
  await expect(pagesView).toHaveCount(0);
  await expect(pdfPane).toBeVisible();
  await expect(handle).toBeVisible();
  await expect(code).toBeFocused();
  const inWord = () =>
    page.evaluate(() => {
      const sel = getSelection();
      const text = sel?.anchorNode?.textContent ?? '';
      const at = sel?.anchorOffset ?? 0;
      const [before, after] = [
        text.slice(0, at).match(/\w*$/)![0],
        text.slice(at).match(/^\w*/)![0],
      ];
      return before + after;
    });
  await expect.poll(inWord).toBe('zyzzyva');
  const [box, pdf] = [await code.boundingBox(), await pdfPane.boundingBox()];
  expect(box!.x + box!.width).toBeLessThanOrEqual(pdf!.x);

  // And back: full width, no PDF pane, the caret in the same word.
  await page.keyboard.press('Control+Shift+L');
  await expect(pagesView).toBeVisible();
  await expect(pdfPane).toBeHidden();
  await expect(handle).toBeHidden();
  await expect.poll(inWord).toBe('zyzzyva');
  await expect(galley).toBeFocused();
});
