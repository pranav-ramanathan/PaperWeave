import { expect, test } from '@playwright/test';
import { ORIGIN, emailedLink, person, run, signInByEmail } from './helpers';

const FIRST = 'correct horse battery';
const SECOND = 'staple gun and paper';

const signIn = async (page: import('@playwright/test').Page, email: string, password: string) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
};

test('a password account is made, confirmed from the email, signed in to, and its password reset', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'password');

  // Sign up: the answer is "check your email", and nothing can be signed in to yet.
  await page.goto('/sign-up?next=%2Fprojects%3Ffrom%3Dsign-up');
  await page.getByLabel('Name', { exact: true }).fill('Pat Reader');
  await page.getByLabel('Email address').fill(email);
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveAttribute('autocomplete', 'new-password');
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill(FIRST);
  // The button beside the field shows what was typed, and hides it again.
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  await expect(page.getByRole('status')).toContainText(email);

  await signIn(page, email, FIRST);
  await expect(page.locator('main [role=alert]')).toContainText('Confirm your email address first');

  // The emailed page changes nothing until its button is pressed, and the button asks for the
  // password chosen at sign-up. A wrong one confirms nothing: the password still cannot sign in.
  const link = await emailedLink(email, '/sign-up/confirm');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Confirm your email address' })).toBeVisible();
  await expect(page.locator('#who')).toContainText(`${email[0]}…@example.org`);
  const chosen = page.getByLabel('Password', { exact: true });
  await expect(chosen).toHaveAttribute('required', '');
  await chosen.fill('not what was chosen');
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page.locator('main [role=alert]')).toContainText('nothing is confirmed');
  await expect(page).toHaveURL(/\/sign-up\/confirm\?/);
  const elsewhere = (await person(browser, 'password-unconfirmed')).page;
  await signIn(elsewhere, email, FIRST);
  await expect(elsewhere.locator('main [role=alert]')).toContainText(
    'Confirm your email address first',
  );
  // With the right one the person is signed in and sent where they were going.
  await chosen.fill(FIRST);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page).toHaveURL(`${ORIGIN}/projects?from=sign-up`);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();

  // Signed out, the password signs in.
  await page.context().clearCookies({ name: /session/ });
  await signIn(page, email, FIRST);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();

  // Reset: asked for from the sign-in page, which carries the address over.
  await page.context().clearCookies({ name: /session/ });
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Email address').blur();
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue(email);
  await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  const reset = await emailedLink(email, '/reset-password?token=');
  await page.goto(reset);
  const next = page.getByLabel('New password', { exact: true });
  await expect(next).toHaveAttribute('autocomplete', 'new-password');
  await next.fill(SECOND);
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page).toHaveURL(`${ORIGIN}/sign-in?said=reset`);
  await expect(page.getByRole('status')).toContainText('Your password is changed');

  // The old password is gone, the new one works, and the link is spent. On another device:
  // one client is allowed three password sign-ins in ten seconds, and this one has made two.
  const other = (await person(browser, 'password-after')).page;
  await signIn(other, email, FIRST);
  await expect(other.locator('main [role=alert]')).toContainText('do not match');
  await other.getByLabel('Password', { exact: true }).fill(SECOND);
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  await page.goto(reset);
  await expect(page.getByRole('heading', { name: 'This reset link has expired' })).toBeVisible();
});

test('signing up with an address that has no invitation looks the same and makes no account', async ({
  browser,
}) => {
  const { page } = await person(browser, 'password-uninvited');
  // Not at example.org, the one domain the tests' server lets in.
  const email = `uninvited-${run}@elsewhere.example`;
  await page.goto('/sign-up');
  await page.getByLabel('Name', { exact: true }).fill('No Invitation');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(FIRST);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('status')).toContainText('Check your email');
  await expect(page.getByRole('status')).toContainText(email);
  await signIn(page, email, FIRST);
  await expect(page.locator('main [role=alert]')).toContainText('do not match');
});

test('a password someone else set on an address never works once its owner signs in by link', async ({
  browser,
}) => {
  const stranger = await person(browser, 'password-stranger');
  const email = `prehijack-${run}@example.org`;
  // A stranger signs up with an address that is not theirs.
  await stranger.page.goto('/sign-up');
  await stranger.page.getByLabel('Name', { exact: true }).fill('Not The Owner');
  await stranger.page.getByLabel('Email address').fill(email);
  await stranger.page.getByLabel('Password', { exact: true }).fill(FIRST);
  await stranger.page.getByRole('button', { name: 'Create account' }).click();
  await expect(stranger.page.getByRole('status')).toContainText('Check your email');

  // The owner opens the email. Without the password the page confirms nothing.
  const owner = (await person(browser, 'password-owner')).page;
  await owner.goto(await emailedLink(email, '/sign-up/confirm'));
  await owner.getByLabel('Password', { exact: true }).fill('the owner has no idea');
  await owner.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(owner.locator('main [role=alert]')).toContainText('nothing is confirmed');

  // The owner signs in with a sign-in link instead, and never sets a password.
  await owner.goto('/sign-in');
  await signInByEmail(owner, email);
  await expect(owner.getByRole('heading', { name: 'Your papers' })).toBeVisible();

  // The stranger's password does not sign in.
  await signIn(stranger.page, email, FIRST);
  await expect(stranger.page.locator('main [role=alert]')).toContainText('do not match');
});
