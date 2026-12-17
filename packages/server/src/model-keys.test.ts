import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Db } from './db.ts';
import { z } from 'zod';
import { askModel, resolveProvider } from './model-provider.ts';
import { getKey, redactModelError, saveKey } from './model-keys.ts';

const apiKey = 'sk-ant-test_only-4321';
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv('MODEL_KEYS_KEK', randomBytes(32).toString('base64'));
  vi.stubEnv('MODEL_KEYS_KEK_VERSION', '7');
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValue(new Response()));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('stores only ciphertext and a suffix, authenticates the account, provider, tag and version', async () => {
  const query = vi.fn();
  const db = { query } as Db;
  await saveKey(db, 'alice', 'anthropic', apiKey);
  expect(request).toHaveBeenCalledWith(
    'https://api.anthropic.com/v1/models',
    expect.objectContaining({
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      redirect: 'error',
    }),
  );
  const [, , suffix, ciphertext, iv, tag, kek_version] = query.mock.calls[0][1];
  expect(suffix).toBe('4321');
  expect(ciphertext.includes(apiKey)).toBe(false);
  expect(iv.length).toBe(12);
  expect(tag.length).toBe(16);
  expect(kek_version).toBe(7);
  await saveKey(db, 'alice', 'anthropic', apiKey);
  expect(query.mock.calls[1][1][4]).not.toEqual(iv);

  const row = { provider: 'anthropic', ciphertext, iv, tag, kek_version };
  query.mockResolvedValue({ rows: [row] });
  expect((await getKey(db, 'alice'))?.apiKey).toBe(apiKey);
  await expect(getKey(db, 'bob')).rejects.toMatchObject({ code: 'unavailable' });
  row.provider = 'openrouter';
  await expect(getKey(db, 'alice')).rejects.toMatchObject({ code: 'unavailable' });
  row.provider = 'anthropic';
  row.kek_version++;
  await expect(getKey(db, 'alice')).rejects.toMatchObject({ code: 'unavailable' });
  row.kek_version--;
  tag[0] ^= 1;
  await expect(getKey(db, 'alice')).rejects.toMatchObject({ code: 'unavailable' });
});

test('validation failures never replace a key or echo provider errors', async () => {
  const query = vi.fn();
  const db = { query } as Db;
  request
    .mockResolvedValueOnce(new Response(apiKey, { status: 401 }))
    .mockRejectedValueOnce(new Error(apiKey));
  await expect(saveKey(db, 'alice', 'openrouter', apiKey)).rejects.toThrow(
    'The provider rejected this API key.',
  );
  expect(request).toHaveBeenCalledWith(
    'https://openrouter.ai/api/v1/key',
    expect.objectContaining({
      headers: { Authorization: `Bearer ${apiKey}` },
      redirect: 'error',
    }),
  );
  await expect(saveKey(db, 'alice', 'anthropic', apiKey)).rejects.toThrow(
    'Could not verify the API key.',
  );
  vi.stubEnv('MODEL_KEYS_KEK', 'short');
  await expect(saveKey(db, 'alice', 'anthropic', apiKey)).rejects.toMatchObject({
    code: 'unavailable',
  });
  expect(query).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

test('OpenRouter chat excludes providers that collect manuscript data', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      model: 'test-model',
      choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
    }),
  );
  await askModel(
    { query: vi.fn() } as Db,
    'request',
    { source: 'your-openrouter', apiKey, credentialId: 'credential' },
    z.object({}),
    { system: 'Review', messages: [{ role: 'user', content: 'Example' }] },
  );
  expect(JSON.parse(String(request.mock.calls[0][1]?.body)).provider).toEqual({
    data_collection: 'deny',
  });
});

test('redacts every supported key prefix from error text', () => {
  expect(redactModelError('key sk-x_1, sk-ant-test-X_Y / sk-or-v1-more')).toBe(
    'key [redacted], [redacted] / [redacted]',
  );
});

test('a deployment can pay only when explicitly enabled and configured', async () => {
  const db = { query: vi.fn().mockResolvedValue({ rows: [] }) } as Db;
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  expect(await resolveProvider(db, 'alice', 'anthropic')).toBeNull();
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-deployment');
  expect(await resolveProvider(db, 'alice', '')).toBeNull();
  expect((await resolveProvider(db, 'alice', 'anthropic'))?.source).toBe('paperweave');
  expect(request).not.toHaveBeenCalled();
});
