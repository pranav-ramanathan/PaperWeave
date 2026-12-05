// Pages' reading layout (DESIGN 3.4, WCAG 1.4.10): under 40rem of view width, at 400% zoom, or by
// the toolbar's choice, the sheets and slices are off and the text is one column that wraps to the
// window, still typed in. At 320 CSS pixels nothing scrolls sideways, and axe passes in light and
// dark. Runs only where the web server was started with PAGES=1.
import { expect, type Page, test } from '@playwright/test';
import { atRest, audit, newPaper, person, signIn, sticksOut } from './helpers';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const root = (page: Page) => page.locator('.pg-root');

/** The text is one column inside the window, wrapped by the browser, with no sheet drawn. */
async function reading(page: Page, on: boolean) {
  if (on) await expect(root(page)).toHaveAttribute('data-reading', '');
  else await expect(root(page)).not.toHaveAttribute('data-reading', '');
  await expect(page.locator('.pg-sheet').first())[on ? 'toBeHidden' : 'toBeVisible']();
}

/**
 * The page as it stays, for axe to read (helpers.ts `atRest`, which `audit` also waits on), and
 * the status honest about it: settled on the build of the text as it is, with its look, pictures
 * and printed text in (G1-F7). In the reading layout the status says it is the reading layout
 * (state `reading`) rather than "Matches the PDF"; on the pages, `matches` or `approximate`. Each
 * of the three holds only once the page is settled on the latest build.
 */
async function atRestHere(page: Page) {
  const view = page.getByTestId('pages-view');
  // The paper has a PDF of the text as it is, and the page is settled on it (the first build of
  // a new paper may not have finished yet: `atRest` alone finds nothing to wait for before it).
  await expect(page.locator('.pg-status')).toHaveAttribute(
    'data-state',
    /^(matches|approximate|reading)$/,
    { timeout: 120_000 },
  );
  await expect(view).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
  await atRest(page);
  const settled = await view.locator('.pg-root').getAttribute('data-settled');
  const id = /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1];
  const { latest } = (await (await page.request.get(`/projects/${id}/builds`)).json()) as {
    latest: { id: string; stale: boolean } | null;
  };
  expect(latest && !latest.stale ? latest.id : null).toBe(settled);
  await expect(view).toHaveAttribute('data-pending', 'false');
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

  // axe at 320 px, light and dark, on the page as it stays.
  await atRestHere(page);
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
  await atRestHere(page);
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

// A key typed straight after a click, before the browser has told the editor where the click put
// the caret (it says so in a task of its own, and Chromium handles input first), goes in at the
// click. In the reading layout it went to the caret from before the click, where the bridge refused
// it as an edit of the LaTeX around the text: the first letters typed were lost, and the rest went
// in at the click once the browser had said (the test above, on a busy machine).
test('in the reading layout, keys typed straight after a click go in at the click', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-reflow-press');
  await page.setViewportSize({ width: 1280, height: 900 });
  // How many headings the outline had when the paper's text was first on the page.
  await page.addInitScript(() => {
    const w = window as unknown as { outlineAtText?: number };
    const seen = new MutationObserver(() => {
      if (!document.querySelector('.pg-galley p')?.textContent) return;
      w.outlineAtText = document.querySelectorAll('[aria-label="Document outline"] li').length;
      seen.disconnect();
    });
    seen.observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, 'Pages reflow press', 'article');
  await expect(page.getByTestId('pages-view').locator('.pg-sheet').first()).toBeVisible();
  // The outline is there with the text, not a moment after it. In a narrow window the files'
  // panel is above the text, and an outline filled in 400 ms after the text moved the paper down
  // by its height: a press made just then (this test's, once in some hundreds of runs on a busy
  // machine) landed on the title above the paragraph, and the keys went to the title.
  expect(
    await page.evaluate(() => (window as unknown as { outlineAtText?: number }).outlineAtText),
  ).toBeGreaterThan(0);
  await page.setViewportSize({ width: 320, height: 700 });
  await reading(page, true);

  const first = page.getByTestId('pages-view').locator('.pg-galley p').first();
  await first.scrollIntoViewIfNeeded();
  const box = (await first.locator('.pg-l').first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // Pressed, released and typed in one go, so that the keys come before the browser's word on
  // the caret, as they can for a person typing at once on a busy machine.
  const cdp = await page.context().newCDPSession(page);
  const mouse = (type: 'mousePressed' | 'mouseReleased') =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  const key = (text: string) => [
    cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: text, text }),
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: text }),
  ];
  await Promise.all([mouse('mousePressed'), mouse('mouseReleased'), ...[...'zyz'].flatMap(key)]);
  await page.keyboard.type('zyva');
  await expect(first).toContainText('zyzzyva');
});
