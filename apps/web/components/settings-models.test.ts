import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('settings-models enforces key-input hygiene, links, and exact copy without logging secrets', () => {
  const source = readFileSync(new URL('./settings-models.tsx', import.meta.url), 'utf8');
  expect(source).toContain('type="password"');
  expect(source).toContain('autoComplete="off"');
  expect(source).toContain('spellCheck={false}');
  expect(source).toContain("setApiKey('')");
  expect(source).toContain('https://console.anthropic.com/settings/keys');
  expect(source).toContain('rel="noopener noreferrer"');
  expect(source).toContain('href="/api/models/openrouter/start"');
  expect(source).toContain('This key stopped working. Add a new one.');
  expect(source).toContain(
    'The assistant can send your selection, surrounding text, recent messages and paper context.',
  );
  expect(source).toContain('OpenRouter gives one key for Claude, GPT and Gemini models.');
  expect(source).not.toMatch(/console\.(log|info|debug|warn|error)/);
});

test('settings-modal mounts SettingsModels and assistant-panel maps provider chips', () => {
  const modal = readFileSync(new URL('./settings-modal.tsx', import.meta.url), 'utf8');
  expect(modal).toContain('<SettingsModels />');

  const assistant = readFileSync(new URL('./assistant-panel.tsx', import.meta.url), 'utf8');
  expect(assistant).toContain("'your-anthropic': 'Using your Anthropic key'");
  expect(assistant).toContain("'your-openrouter': 'Using your OpenRouter account'");
});
