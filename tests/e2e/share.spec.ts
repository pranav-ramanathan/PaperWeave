// The Share dialog in the editor: invite, cancel, change a role, remove. The dialog stays open
// and says what happened, or what was refused, in its own words.
import { expect, test } from '@playwright/test';
import { emailedLink, newPaper, person, run, signIn } from './helpers';

test('the Share dialog invites, cancels, changes a role and removes, and says so', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'share-owner');
  const guest = await person(browser, 'share-guest');
  const { page } = owner;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await newPaper(page, `Share ${run}`, 'article');
  const editor = page.url();

  const dialog = page.getByRole('dialog', { name: `Share “Share ${run}”` });
  const said = dialog.getByRole('status');
  const refused = dialog.getByRole('alert');
  await page.getByRole('button', { name: 'Share', exact: true }).click();

  // An invitation: said in the dialog, listed as pending, and emailed.
  await dialog.getByLabel('Invite by email').fill(guest.email);
  await dialog.getByLabel('Role', { exact: true }).selectOption('reviewer');
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(said).toHaveText(`Invitation sent to ${guest.email}.`);
  await expect(refused).toHaveCount(0);
  const pending = dialog.getByRole('region', { name: 'Pending invitations' });
  await expect(pending).toContainText(guest.email.split('@')[0]);
  await emailedLink(guest.email, '/invitations/');

  // Cancelled: said, and no longer pending.
  await dialog.getByRole('button', { name: `Cancel invitation to ${guest.email}` }).click();
  await expect(said).toHaveText(`Invitation to ${guest.email} cancelled.`);
  await expect(refused).toHaveCount(0);
  await expect(pending).toHaveCount(0);

  // What the service refuses is said as it says it, in the dialog that stays open.
  await dialog.getByLabel('Invite by email').fill(owner.email);
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(refused).toHaveText(
    'That is your own address: you are already on this paper as its owner.',
  );
  await expect(page).toHaveURL(editor);

  // Invited again, the guest joins; the owner changes their role, then removes them.
  await dialog.getByLabel('Invite by email').fill(guest.email);
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(said).toHaveText(`Invitation sent to ${guest.email}.`);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await signIn(guest.page, guest.email);
  await guest.page.getByRole('button', { name: 'Join this paper' }).click();
  await guest.page.waitForURL(/\/projects\/[0-9a-f-]{36}/);

  await page.reload();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const people = dialog.getByRole('region', { name: 'Collaborators' });
  await expect(people.getByRole('listitem')).toHaveCount(2);
  await dialog.getByLabel(`Role for ${guest.email}`).selectOption('viewer');
  await dialog.getByRole('button', { name: 'Change' }).click();
  await expect(said).toHaveText('Role updated.');
  await expect(people.getByRole('listitem').nth(1)).toContainText('viewer');

  await dialog.getByRole('button', { name: `Remove ${guest.email}` }).click();
  await expect(said).toHaveText(`Removed ${guest.email}.`);
  await expect(refused).toHaveCount(0);
  await expect(people.getByRole('listitem')).toHaveCount(1);
  await expect(page).toHaveURL(editor);
});
