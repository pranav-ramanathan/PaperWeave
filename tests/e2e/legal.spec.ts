import { expect, test } from '@playwright/test';

test('public policies give an available deletion route and describe editor data use', async ({
  page,
}) => {
  for (const path of ['/terms', '/privacy']) {
    await page.goto(path);
    await expect(page).toHaveURL(path);
    const main = page.getByRole('main');
    await expect(main.locator('a[href="/account"]')).toHaveCount(0);
    const request = main.getByText(/request account deletion/i);
    await expect(request.getByRole('link')).toHaveAttribute(
      'href',
      'mailto:privacy@paperweave.tech',
    );
    await expect(main).toContainText('Owners and editors can download');
  }
  const policy = page.getByRole('main');
  await expect(policy).toContainText('surrounding text');
  await expect(policy).toContainText('bibliography entries');
  await expect(policy).toContainText('pw_theme');
  await expect(policy).toContainText('paperweave-openrouter');
});
