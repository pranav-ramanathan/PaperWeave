import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('/help renders signed out with its heading, contents list, and contact link', async ({
  page,
}) => {
  await page.goto('/help');
  await expect(page).toHaveURL(/\/help$/);
  await expect(page).toHaveTitle('Help — PaperWeave');
  await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();

  const toc = page.getByRole('navigation', { name: 'On this page' });
  await expect(toc).toBeVisible();
  await expect(toc.getByRole('link', { name: 'Getting started' })).toHaveAttribute(
    'href',
    '#getting-started',
  );
  await expect(toc.getByRole('link', { name: 'Import from Overleaf' })).toHaveAttribute(
    'href',
    '#import-from-overleaf',
  );

  await expect(
    page.getByRole('region', { name: 'Keyboard shortcuts' }).getByRole('table'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'support@paperweave.tech' })).toHaveAttribute(
    'href',
    'mailto:support@paperweave.tech',
  );

  await expect(page.getByRole('region', { name: 'Getting started' })).toContainText(
    'only in Source',
  );
  const ai = page.getByRole('region', { name: 'The AI assistant' });
  await expect(ai).toContainText('A new version inherits the setting');
  await expect(ai).toContainText('your selection and surrounding text');
  await expect(ai).toContainText('bibliography entries');
  await expect(page.getByRole('region', { name: 'Supported browsers' })).toContainText(
    'We run automated browser tests in Chromium.',
  );

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
});
