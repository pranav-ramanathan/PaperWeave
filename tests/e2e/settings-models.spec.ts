// Settings > AI models and the Assistant's active-provider chip: mocks /api/models and the
// assistant route with page.route so no real provider or external network is touched.
import { expect, type Page, test } from '@playwright/test';
import { person, run, signInWithCookie } from './helpers';
import { allowModel, openDrawer, signInWithPaper } from './review-kit';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Latency stays below forty milliseconds for most edits.',
  '\\end{document}',
  '',
].join('\n');

type MockModel = {
  provider: 'anthropic' | 'openrouter';
  last4: string;
  status: 'ok' | 'invalid';
  validatedAt: string | null;
};

async function openSettings(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      const item = page.getByRole('menuitem', { name: 'Settings', exact: true });
      if (!(await item.isVisible())) {
        await page.getByRole('button', { name: 'Menu', exact: true }).click();
      }
      await item.click({ timeout: 1000 });
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  return dialog;
}

test('Settings AI models saves, validates, and removes an Anthropic key without showing it', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'models-save');
  await signInWithPaper(page, email, `Models ${run}`, [{ path: 'main.tex', text: MAIN }]);

  let connections: MockModel[] = [];
  let releasePut: (() => void) | null = null;

  await page.route(/\/api\/models(\/[^/?#]+)?$/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;

    if (req.method() === 'GET' && path === '/api/models') {
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    if (req.method() === 'PUT' && path === '/api/models/anthropic') {
      const body = (req.postDataJSON() ?? {}) as { apiKey?: string };
      if (body.apiKey === 'sk-ant-bad-key') {
        await route.fulfill({
          status: 422,
          json: { message: 'Anthropic rejected that API key.' },
        });
        return;
      }
      await new Promise<void>((resolve) => {
        releasePut = resolve;
      });
      connections = [
        ...connections.filter((c) => c.provider !== 'anthropic'),
        {
          provider: 'anthropic',
          last4: (body.apiKey ?? '').slice(-4),
          status: 'ok',
          validatedAt: '2026-12-16T12:00:00Z',
        },
      ];
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    if (req.method() === 'DELETE' && path === '/api/models/anthropic') {
      connections = connections.filter((c) => c.provider !== 'anthropic');
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    await route.fallback();
  });

  const dialog = await openSettings(page);
  const section = dialog.getByRole('region', { name: 'AI models' });
  await expect(section).toBeVisible();
  await expect(section).toContainText(
    "Use your own AI account so the assistant runs on it and you pay the provider directly. Claude Pro and ChatGPT Plus subscriptions can't be connected; use an API key or OpenRouter.",
  );
  await expect(section).toContainText(
    "The assistant can send your selection, surrounding text, recent messages and paper context. It uses your working Anthropic key first, then OpenRouter, then PaperWeave's account if available. Your own account is subject to your agreement with the provider.",
  );

  // Row 1: Anthropic input attributes and external key link.
  const anthropicRow = section.getByRole('group', { name: 'Anthropic' });
  const keyInput = anthropicRow.getByLabel('Anthropic API key');
  await expect(keyInput).toHaveAttribute('type', 'password');
  await expect(keyInput).toHaveAttribute('autocomplete', 'off');
  await expect(keyInput).toHaveAttribute('spellcheck', 'false');

  const keyLink = anthropicRow.getByRole('link', { name: 'Get an Anthropic API key' });
  await expect(keyLink).toHaveAttribute('href', 'https://console.anthropic.com/settings/keys');
  await expect(keyLink).toHaveAttribute('rel', /\bnoopener\b/);

  // Row 2: OpenRouter link and description.
  const openrouterRow = section.getByRole('group', { name: 'OpenRouter' });
  await expect(openrouterRow).toContainText(
    'OpenRouter gives one key for Claude, GPT and Gemini models.',
  );
  await expect(openrouterRow.getByRole('link', { name: 'Connect OpenRouter' })).toHaveAttribute(
    'href',
    '/api/models/openrouter/start',
  );

  // Server-side 422 error shows message without echoing the typed key.
  await keyInput.fill('sk-ant-bad-key');
  await anthropicRow.getByRole('button', { name: 'Save' }).click();
  await expect(anthropicRow.getByRole('alert')).toHaveText('Anthropic rejected that API key.');
  await expect(keyInput).toHaveAccessibleDescription('Anthropic rejected that API key.');
  await expect(dialog).not.toContainText('sk-ant-bad-key');

  // Valid key shows "Checking…" while validating, then Connected · ends in ab12.
  const secretKey = 'sk-ant-api03-test-secret-ab12';
  await keyInput.fill(secretKey);
  await anthropicRow.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => releasePut !== null).toBe(true);
  await expect(anthropicRow.getByRole('button', { name: 'Checking…' })).toBeDisabled();

  releasePut!();
  await expect(anthropicRow).toContainText('Connected · ends in ab12');
  await expect(dialog).not.toContainText(secretKey);

  // Removing returns to the unconnected form with the field cleared.
  await anthropicRow.getByRole('button', { name: 'Remove' }).click();
  await expect(anthropicRow.getByLabel('Anthropic API key')).toBeVisible();
  await expect(anthropicRow.getByLabel('Anthropic API key')).toHaveValue('');
});

test('Settings AI models shows invalid key state and removes an OpenRouter connection', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'models-invalid');
  let finishSave!: () => void;
  const saved = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  await signInWithPaper(page, email, `Invalid ${run}`, [{ path: 'main.tex', text: MAIN }]);

  let connections: MockModel[] = [
    {
      provider: 'anthropic',
      last4: '9988',
      status: 'invalid',
      validatedAt: '2026-12-16T10:00:00Z',
    },
    {
      provider: 'openrouter',
      last4: '4321',
      status: 'ok',
      validatedAt: '2026-12-16T10:00:00Z',
    },
  ];

  await page.route(/\/api\/models(\/[^/?#]+)?$/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;

    if (req.method() === 'GET' && path === '/api/models') {
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    if (req.method() === 'PUT' && path === '/api/models/anthropic') {
      const body = (req.postDataJSON() ?? {}) as { apiKey?: string };
      connections = [
        ...connections.filter((c) => c.provider !== 'anthropic'),
        {
          provider: 'anthropic',
          last4: (body.apiKey ?? '').slice(-4),
          status: 'ok',
          validatedAt: '2026-12-16T12:30:00Z',
        },
      ];
      await saved;
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    if (req.method() === 'DELETE' && path === '/api/models/openrouter') {
      connections = connections.filter((c) => c.provider !== 'openrouter');
      await route.fulfill({ status: 200, json: connections });
      return;
    }

    await route.fallback();
  });

  const dialog = await openSettings(page);
  const anthropicRow = dialog.getByRole('group', { name: 'Anthropic' });
  await expect(anthropicRow.getByRole('alert')).toContainText(
    'This key stopped working. Add a new one.',
  );

  // Replacing the invalid key switches to Connected with the new last4.
  await anthropicRow.getByLabel('Anthropic API key').fill('sk-ant-replacement-cd34');
  await anthropicRow.getByRole('button', { name: 'Save' }).click();
  const remove = dialog
    .getByRole('group', { name: 'OpenRouter' })
    .getByRole('button', { name: 'Remove' });
  await expect(remove).toBeDisabled();
  finishSave();
  await expect(remove).toBeEnabled();
  await expect(anthropicRow).toContainText('Connected · ends in cd34');
  await expect(anthropicRow.getByRole('alert')).toHaveCount(0);

  // OpenRouter shows connected state and reverts to Connect OpenRouter after Remove.
  const openrouterRow = dialog.getByRole('group', { name: 'OpenRouter' });
  await expect(openrouterRow).toContainText('Connected · ends in 4321');
  await openrouterRow.getByRole('button', { name: 'Remove' }).click();
  await expect(openrouterRow.getByRole('link', { name: 'Connect OpenRouter' })).toBeVisible();
});

test('Assistant shows a provider chip for user accounts and nothing for paperweave', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'models-chip');
  await signInWithPaper(page, email, `Chip ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await allowModel(page);

  const providers = ['your-anthropic', 'your-openrouter', 'paperweave', 'your-anthropic'] as const;
  let turn = 0;

  await page.route(/\/projects\/[0-9a-f-]{36}\/assistant$/, async (route) => {
    const provider = providers[turn] ?? 'paperweave';
    turn += 1;
    await route.fulfill({
      json: {
        reply: `Reply ${turn}.`,
        edits: [],
        model: 'fake-model',
        provider,
      },
    });
  });

  await openDrawer(page, 'assistant');
  const panel = page.getByRole('region', { name: 'Manuscript assistant' });
  const box = panel.getByLabel('Ask about your manuscript');

  // Anthropic account chip
  await box.fill('First question');
  await box.press('Enter');
  await expect(panel).toContainText('Reply 1.');
  await expect(panel).toContainText('Using your Anthropic key');

  // OpenRouter account chip
  await box.fill('Second question');
  await box.press('Enter');
  await expect(panel).toContainText('Reply 2.');
  await expect(panel).toContainText('Using your OpenRouter account');
  await expect(panel).not.toContainText('Using your Anthropic key');

  // PaperWeave default shows no provider chip
  await box.fill('Third question');
  await box.press('Enter');
  await expect(panel).toContainText('Reply 3.');
  await expect(panel).not.toContainText('Using your Anthropic key');
  await expect(panel).not.toContainText('Using your OpenRouter account');

  await box.fill('Fourth question');
  await box.press('Enter');
  await expect(panel).toContainText('Reply 4.');
  await expect(panel).toContainText('Last reply · Using your Anthropic key');
  await panel.getByRole('button', { name: 'Clear conversation' }).click();
  await expect(panel).not.toContainText('Using your Anthropic key');
});

test('returning from OpenRouter explains the result on the papers page', async ({ browser }) => {
  const { page, email } = await person(browser, 'models-return');
  await signInWithCookie(page, email);
  // No verifier or code, so the real callback fails before contacting OpenRouter.
  await page.goto('/api/models/openrouter/callback');
  await expect(page).toHaveURL('/projects?models=error');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Could not connect OpenRouter.',
  );
  await page.goto('/projects?models=connected');
  await expect(page.getByRole('status').filter({ hasText: 'OpenRouter' })).toHaveText(
    'OpenRouter connected.',
  );
  await page.goto('/projects');
  await expect(page.getByText('OpenRouter connected.')).toHaveCount(0);
});

test('a failed account lookup does not offer to replace an unknown key', async ({ browser }) => {
  const { page, email } = await person(browser, 'models-expired');
  await signInWithPaper(page, email, `Expired ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await page.route('**/api/models', (route) => route.fulfill({ status: 401 }));
  const dialog = await openSettings(page);
  await expect(dialog.getByRole('alert')).toHaveText('Sign in again to manage AI accounts.');
  await expect(dialog.getByLabel('Anthropic API key')).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: 'Connect OpenRouter' })).toHaveCount(0);
});
