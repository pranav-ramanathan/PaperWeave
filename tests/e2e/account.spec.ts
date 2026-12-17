import { expect, test } from '@playwright/test';
import { person, signIn, signInWithCookie } from './helpers';

test('account changes persist, other devices lose access, and deletion requires the address', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'account-settings');
  const other = await person(browser, 'second-device');
  await page.goto('/account');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount/);
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
  await page.getByLabel('Display name').fill('Early Reader');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('status')).toContainText('Display name saved.');
  await page.getByRole('link', { name: 'All papers' }).click();
  await page.getByRole('link', { name: 'Account', exact: true }).click();
  await expect(page.getByLabel('Display name')).toHaveValue('Early Reader');

  await signInWithCookie(other.page, email);
  await other.page.goto('/account');
  await expect(other.page.getByLabel('Display name')).toHaveValue('Early Reader');
  await page.getByRole('button', { name: 'Sign out of all devices' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await other.page.reload();
  await expect(other.page).toHaveURL(/\/sign-in\?next=%2Faccount/);

  await signIn(other.page, email);
  await other.page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = other.page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Delete account' });
  const field = dialog.getByRole('textbox');
  await field.fill('wrong@example.org');
  await expect(confirm).toBeDisabled();
  await field.fill(email);
  await confirm.click();
  await expect(other.page).toHaveURL(/\/sign-in$/);
  await other.page.goto('/account');
  await expect(other.page).toHaveURL(/\/sign-in\?next=%2Faccount/);
});
