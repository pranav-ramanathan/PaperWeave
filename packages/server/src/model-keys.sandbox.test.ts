import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { askAssistant } from './assistant.ts';
import { blobStore } from './blobs.ts';
import {
  deleteKey,
  getKey,
  KEY_CHECKS_PER_HOUR,
  listKeys,
  reserveKeyCheck,
  saveKey,
} from './model-keys.ts';
import { resolveProvider } from './model-provider.ts';
import { acceptInvitation, createProject, invite, setModelProcessing } from './projects.ts';
import { testDb, TEST_ENV } from './testing.ts';

const store = blobStore(TEST_ENV);
let t: Awaited<ReturnType<typeof testDb>>;
const request = vi.fn<typeof fetch>();
const secret = 'sk-or-v1-private-test-key';

beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());
beforeEach(() => {
  vi.stubEnv('MODEL_KEYS_KEK', randomBytes(32).toString('base64'));
  vi.stubEnv('MODEL_PROVIDER', 'anthropic');
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-deployment');
  vi.stubGlobal(
    'fetch',
    request.mockReset().mockImplementation(async () => new Response()),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('only the asker’s credentials are eligible, in priority order, with a gated fallback', async () => {
  const { pool } = t;
  const { id } = await t.signIn('asker@example.org');
  const other = await t.signIn('other@example.org');
  expect(await resolveProvider(pool, id, '')).toBeNull();
  expect((await resolveProvider(pool, id))?.source).toBe('paperweave');
  await saveKey(pool, id, 'openrouter', secret);
  expect((await resolveProvider(pool, id))?.source).toBe('your-openrouter');
  await saveKey(pool, id, 'anthropic', 'sk-ant-personal-old');
  await saveKey(pool, id, 'anthropic', 'sk-ant-personal-new');
  const target = await resolveProvider(pool, id, '');
  expect(target?.source).toBe('your-anthropic');
  expect(target && 'client' in target && target.client.apiKey).toBe('sk-ant-personal-new');
  expect(await resolveProvider(pool, other.id, '')).toBeNull();
  await deleteKey(pool, other.id, 'anthropic');
  expect(await listKeys(pool, id)).toEqual([
    { provider: 'anthropic', last4: '-new', status: 'ok', validatedAt: expect.any(Date) },
    { provider: 'openrouter', last4: '-key', status: 'ok', validatedAt: expect.any(Date) },
  ]);
  await deleteKey(pool, id, 'anthropic');
  expect(await getKey(pool, id, 'anthropic')).toBeNull();
  expect((await resolveProvider(pool, id, ''))?.source).toBe('your-openrouter');
  await pool.query('delete from "user" where id = $1', [id]);
  expect(await listKeys(pool, id)).toEqual([]);
});

test('owner consent gates the asker’s OpenRouter request and usage, with no retry on another account', async () => {
  const { pool } = t;
  const owner = await t.signIn('owner@example.org');
  const { id, email } = await t.signIn('editor@example.org');
  const paper = await createProject(pool, owner.id, 'Example');
  const { token } = await invite(pool, owner.id, paper.id, email, 'editor');
  await acceptInvitation(pool, id, token);
  await saveKey(pool, owner.id, 'anthropic', 'sk-ant-owners-key');
  await saveKey(pool, id, 'openrouter', secret);
  request.mockClear();
  const ask = () => askAssistant(pool, store, id, paper.id, { prompt: 'Help' });
  await expect(ask()).rejects.toMatchObject({ code: 'permission_denied' });
  expect(request).not.toHaveBeenCalled();
  await setModelProcessing(pool, owner.id, paper.id, true);
  const response = (content: unknown) =>
    Response.json({
      model: 'actual-model',
      choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 123, completion_tokens: 12 },
    });
  request.mockResolvedValueOnce(response({ reply: 'OK', edits: [] }));
  expect(await ask()).toEqual({
    reply: 'OK',
    edits: [],
    model: 'actual-model',
    provider: 'your-openrouter',
  });
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${secret}`);
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: 'anthropic/claude-sonnet-5.5',
    response_format: {
      type: 'json_schema',
      json_schema: { strict: true, schema: { required: ['reply', 'edits'] } },
    },
  });
  const usage = await pool.query(
    'select user_id, provider, model, input_tokens, output_tokens from model_requests where project_id=$1',
    [paper.id],
  );
  expect(usage.rows).toEqual([
    {
      user_id: id,
      provider: 'openrouter',
      model: 'actual-model',
      input_tokens: 123,
      output_tokens: 12,
    },
  ]);
  request.mockResolvedValueOnce(response({ reply: 'no edits field' }));
  await expect(ask()).rejects.toMatchObject({ code: 'unavailable' });
  request.mockResolvedValueOnce(new Response(secret, { status: 401 }));
  await expect(ask()).rejects.toThrow('The provider rejected your API key.');
  expect(request).toHaveBeenCalledTimes(3);
  expect(await listKeys(pool, id)).toMatchObject([{ status: 'invalid' }]);
  expect((await resolveProvider(pool, id))?.source).toBe('paperweave');
});

test('simultaneous questions on different papers share the last user slot', async () => {
  const { pool } = t;
  const { id } = await t.signIn('busy@example.org');
  const first = await createProject(pool, id, 'One');
  const second = await createProject(pool, id, 'Two');
  const third = await createProject(pool, id, 'Three');
  await pool.query(
    `insert into model_requests (project_id,user_id)
     select case when n < 31 then $1::uuid else $2::uuid end, $3 from generate_series(1,59) n`,
    [first.id, second.id, id],
  );
  const ask = vi.fn(async () => ({ reply: 'OK', edits: [], model: 'fake' }));
  const results = await Promise.allSettled(
    [second, third].map(async (paper) => {
      await setModelProcessing(pool, id, paper.id, true);
      return askAssistant(pool, store, id, paper.id, { prompt: 'Help' }, { ask });
    }),
  );
  expect(ask).toHaveBeenCalledTimes(1);
  expect(results).toContainEqual({
    status: 'rejected',
    reason: expect.objectContaining({
      code: 'conflict',
      message: expect.stringContaining('60 model requests'),
    }),
  });
  expect(request).not.toHaveBeenCalled();
});

test('one person may have providers asked about keys only so often in an hour', async () => {
  const { pool } = t;
  const { id } = await t.signIn('many-keys@example.org');
  const other = await t.signIn('one-key@example.org');
  for (let i = 0; i < KEY_CHECKS_PER_HOUR; i++) await reserveKeyCheck(pool, id);
  await expect(reserveKeyCheck(pool, id)).rejects.toMatchObject({ code: 'conflict' });
  // Another person has their own hour, and this one has room again once theirs has passed.
  await reserveKeyCheck(pool, other.id);
  await pool.query(
    `update model_key_checks set created_at = now() - interval '61 minutes' where user_id = $1`,
    [id],
  );
  await reserveKeyCheck(pool, id);
});
