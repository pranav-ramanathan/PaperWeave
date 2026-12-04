// G1-F5: the first draw of a paper is in its class's checked-in look, before any build has made
// a look of its own. Runs only where the web server was started with PAGES=1.
import { expect, test } from '@playwright/test';
import { newPaper, person, run, signIn } from './helpers';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

test('an article paper is drawn in the class look before its first build', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'pages-classlook');
  // No build has a look yet: the paper's own look cannot have arrived.
  await page.route(/\/projects\/[^/]+\/builds(\?.*)?$/, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { lastGood: null, builds: [] } })
      : route.continue(),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, `Pages class look ${run}`, 'article');

  const view = page.getByTestId('pages-view');
  const body = view.locator('.pg-galley p').first();
  await expect(body).toBeVisible({ timeout: 30_000 });
  // article is Computer Modern: the font service's face first, then what a machine may have.
  await expect(body).toHaveCSS('font-family', /^"PW Latin Modern"/);
  const set = await view
    .locator('.pg-root, [style*="--pages-font-body"]')
    .first()
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--pages-font-body'));
  expect(set).toMatch(/^"PW Latin Modern"/);
});
