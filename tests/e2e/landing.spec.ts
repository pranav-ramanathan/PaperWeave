import { expect, test } from '@playwright/test';
import { audit, person, signIn, sticksOut } from './helpers';

test(
  'signed-out / shows the landing page, links to sign-in, and passes accessibility checks',
  { tag: '@a11y' },
  async ({ browser }, testInfo) => {
    const { page } = await person(browser, `landing-guest-${testInfo.repeatEachIndex}`);
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);

    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toHaveCount(1);
    await expect(h1).toHaveText('Edit your LaTeX paper on the page itself.');

    const requestAccess = page.getByRole('link', { name: 'Request access' });
    await expect(requestAccess).toBeVisible();
    await expect(requestAccess).toHaveAttribute('href', '/sign-in');

    const signInLink = page.getByRole('link', { name: 'Sign in' });
    await expect(signInLink).toBeVisible();
    await expect(signInLink).toHaveAttribute('href', '/sign-in');

    const footer = page.getByRole('contentinfo');
    await expect(footer).toContainText('© 2026 PaperWeave');
    await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    await expect(footer.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    await expect(footer.getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
    await expect(footer.getByRole('link', { name: 'Contact' })).toHaveAttribute(
      'href',
      'mailto:support@paperweave.tech',
    );

    await audit(page, 'landing page');
    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await audit(page, `landing page (${theme})`);
    }
    await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));

    await page.setViewportSize({ width: 320, height: 640 });
    expect(await sticksOut(page), 'landing page at 320 px').toEqual([]);
    await page.setViewportSize({ width: 1280, height: 720 });

    await requestAccess.click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(
      page.getByText('By continuing you agree to the Terms and the Privacy policy.'),
    ).toBeVisible();
    await expect(page.getByRole('contentinfo')).toContainText('© 2026 PaperWeave');
  },
);

test('signed-in / redirects straight to /projects', async ({ browser }, testInfo) => {
  const { page, email } = await person(browser, `landing-member-${testInfo.repeatEachIndex}`);
  await page.goto('/sign-in');
  await signIn(page, email);
  await expect(page).toHaveURL(/\/projects$/);

  await page.goto('/');
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
});
