import { expect, test } from '@playwright/test';

test('public policies give an available deletion route and describe editor data use', async ({
  page,
}) => {
  for (const path of ['/terms', '/privacy']) {
    await page.goto(path);
    await expect(page).toHaveURL(path);
    const main = page.getByRole('main');
    const request = main.getByText(/delete your account at/i);
    const account = request.getByRole('link', { name: '/account' });
    await expect(account).toHaveAttribute('href', '/account');
    await expect(main).toContainText('Owners and editors can download');
  }
  const policy = page.getByRole('main');
  await expect(policy).toContainText('surrounding text');
  await expect(policy).toContainText('bibliography entries');
  await expect(policy).toContainText('pw_theme');
  await expect(policy).toContainText('paperweave-openrouter');
});
