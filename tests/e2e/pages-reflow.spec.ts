// Pages' reading layout (DESIGN 3.4, WCAG 1.4.10): under 40rem of view width, at 400% zoom, or by
// the toolbar's choice, the sheets and slices are off and the text is one column that wraps to the
// window, still typed in. At 320 CSS pixels nothing scrolls sideways, and axe passes in light and
// dark. Runs only where the web server was started with PAGES=1.
import { expect, type Page, test } from '@playwright/test';
import { audit, newPaper, person, signIn, sticksOut } from './helpers';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const root = (page: Page) => page.locator('.pg-root');

/** The text is one column inside the window, wrapped by the browser, with no sheet drawn. */
async function reading(page: Page, on: boolean) {
  if (on) await expect(root(page)).toHaveAttribute('data-reading', '');
  else await expect(root(page)).not.toHaveAttribute('data-reading', '');
  await expect(page.locator('.pg-sheet').first())[on ? 'toBeHidden' : 'toBeVisible']();
}

/** The colours of the app, light or dark, and the desk behind the page proves they changed. */
const DESK = 'rgb(18, 22, 20)'; // --background, dark (as theme.spec reads it)
async function dark(page: Page, on: boolean) {
  await page.evaluate((d) => {
    document.documentElement.dataset.theme = d ? 'dark' : 'light';
  }, on);
  const desk = await page.evaluate(
    () => getComputedStyle(document.querySelector('main')!).backgroundColor,
  );
  if (on) expect(desk).toBe(DESK);
  else expect(desk).not.toBe(DESK);
}

test('slices are off at 320 px and at 400% zoom, and the text is still typed in', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-reflow');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages reflow', 'article');

  const view = page.getByTestId('pages-view');
  const galley = view.locator('.pg-galley');
  await expect(view.locator('.pg-sheet').first()).toBeVisible();
  await reading(page, false);

  // Wide: the toolbar's choice turns the pages off and back on, and says which it is.
  const choice = page.getByRole('button', { name: 'Reading layout' });
  await expect(choice).toHaveAttribute('aria-pressed', 'false');
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true');
  await reading(page, true);
  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'false');
  await reading(page, false);

  // 320 CSS pixels (what 1280 becomes at 400% zoom): reading layout by itself.
  await page.setViewportSize({ width: 320, height: 700 });
  await reading(page, true);
  const box = await galley.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(321);
  expect(await sticksOut(page)).toEqual([]);

  // Same DOM, same editing: type, and the words are in the text.
  const first = galley.locator('p').first();
  await first.click();
  await page.keyboard.type(' reflowed words in a narrow column ');
  await expect(first).toContainText('reflowed words in a narrow column');
  expect(await sticksOut(page)).toEqual([]);

  // The wrapped text is the browser's: more than one line in a 320 px column.
  const lines = await first.evaluate(
    (el) => el.getClientRects()[0].height / parseFloat(getComputedStyle(el).lineHeight),
  );
  expect(lines).toBeGreaterThan(1.5);

  // axe at 320 px, light and dark.
  await dark(page, false);
  await audit(page, 'pages reading layout, 320 px, light');
  await dark(page, true);
  await audit(page, 'pages reading layout, 320 px, dark');
  await dark(page, false);

  // 400% zoom: a real device scale of 4 over a 1280 px window is a 320 px viewport.
  const cdp = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 320,
    height: 700,
    deviceScaleFactor: 4,
    mobile: false,
  });
  expect(await page.evaluate(() => [innerWidth, devicePixelRatio])).toEqual([320, 4]);
  await reading(page, true);
  expect(await sticksOut(page)).toEqual([]);
  await dark(page, false);
  await audit(page, 'pages reading layout, 400% zoom, light');
  await dark(page, true);
  await audit(page, 'pages reading layout, 400% zoom, dark');
  await dark(page, false);
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  // Back to a wide window: the sheets return.
  await page.setViewportSize({ width: 1280, height: 900 });
  await reading(page, false);
});
