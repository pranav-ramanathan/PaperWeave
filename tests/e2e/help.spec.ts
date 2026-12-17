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

  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations).toEqual([]);
});
