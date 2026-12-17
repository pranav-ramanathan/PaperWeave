import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GET } from './route.ts';
import { DELETE, PUT } from './[provider]/route.ts';
import { GET as start } from './openrouter/start/route.ts';
import { GET as callback } from './openrouter/callback/route.ts';

const mocks = vi.hoisted(() => ({ currentUser: vi.fn(), query: vi.fn() }));
vi.mock('../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../lib/server')>()),
  currentUser: mocks.currentUser,
  db: () => ({ query: mocks.query }),
}));

const origin = 'https://paperweave.test';
const models = origin + '/api/models';
const secret = 'sk-ant-private-test-key';
const request = vi.fn<typeof fetch>();
const metadata = {
  provider: 'anthropic',
  last4: '-key',
  status: 'ok',
  validatedAt: '2026-12-16T00:00:00.000Z',
};
const provider = (provider: string) => ({ params: Promise.resolve({ provider }) });
const put = (site = origin) =>
  PUT(
    new Request(models + '/anthropic', {
      method: 'PUT',
      headers: { origin: site },
      body: JSON.stringify({ apiKey: secret }),
    }),
    provider('anthropic'),
  );

beforeEach(() => {
  vi.stubEnv('BETTER_AUTH_URL', origin);
  vi.stubEnv('MODEL_KEYS_KEK', randomBytes(32).toString('base64'));
  vi.stubGlobal('fetch', request.mockReset().mockResolvedValue(new Response()));
  mocks.currentUser.mockReset().mockResolvedValue({ id: 'alice' });
  mocks.query.mockReset().mockImplementation(async (query: string) => ({
    rows: query.includes('select provider') ? [metadata] : [],
    rowCount: 1,
  }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('only same-origin signed-in users can manage credentials', async () => {
  const otherSite = new Request(models, { headers: { 'sec-fetch-site': 'cross-site' } });
  expect((await GET(otherSite)).status).toBe(403);
  expect((await start(otherSite)).status).toBe(403);
  expect((await put('https://example.org')).status).toBe(403);
  expect((await DELETE(otherSite, provider('openrouter'))).status).toBe(403);
  mocks.currentUser.mockResolvedValue(null);
  expect((await GET(new Request(models))).status).toBe(401);
  expect((await put()).status).toBe(401);
  expect((await start(new Request(models))).status).toBe(401);
  expect(request).not.toHaveBeenCalled();
  expect(mocks.query).not.toHaveBeenCalled();
});

test('PUT and GET return only key metadata, errors omit the key, and DELETE is scoped', async () => {
  const saved = await put();
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual([metadata]);
  expect(await (await GET(new Request(models))).json()).toEqual([metadata]);
  request.mockResolvedValueOnce(new Response(secret, { status: 401 }));
  const rejected = await put();
  expect(rejected.status).toBe(422);
  expect(await rejected.json()).toEqual({ message: 'The provider rejected this API key.' });
  const remove = new Request(models + '/openrouter', { method: 'DELETE', headers: { origin } });
  expect((await DELETE(remove, provider('unknown'))).status).toBe(404);
  expect((await DELETE(remove, provider('openrouter'))).status).toBe(200);
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining('delete from model_credentials'),
    ['alice', 'openrouter'],
  );
});

async function begin() {
  const redirect = await start(new Request(models + '/openrouter/start'));
  const cookie = redirect.headers.get('set-cookie')!;
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/SameSite=Lax/i);
  expect(cookie).toMatch(/Secure/i);
  expect(cookie).toMatch(/Max-Age=600/);
  const url = new URL(redirect.headers.get('location')!);
  const state = url.searchParams.get('state')!;
  expect(state).toMatch(/^[\w-]{43}$/);
  return { cookie: cookie.split(';')[0], url, state };
}
const saves = () =>
  mocks.query.mock.calls.filter(([query]) => query.includes('insert into model_credentials'));
const finish = ({ cookie, state }: { cookie: string; state: string }) =>
  callback(
    new NextRequest(models + '/openrouter/callback?code=example&state=' + state, {
      headers: { cookie, 'sec-fetch-site': 'cross-site' },
    }),
  );

test('OpenRouter exchanges the S256 verifier once and saves the validated key without returning it', async () => {
  const flow = await begin();
  const { url } = flow;
  expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
  expect(url.searchParams.get('callback_url')).toBe(models + '/openrouter/callback');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  const key = 'sk-or-private-test-key';
  request.mockResolvedValueOnce(Response.json({ key }));
  const redirect = await finish(flow);
  expect(redirect.headers.get('location')).toBe(origin + '/projects?models=connected');
  expect(redirect.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(JSON.stringify([...redirect.headers])).not.toContain(key);
  expect(await redirect.text()).toBe('');
  const [endpoint, init] = request.mock.calls[0];
  expect(endpoint).toBe('https://openrouter.ai/api/v1/auth/keys');
  expect(init?.method).toBe('POST');
  const body = JSON.parse(String(init?.body));
  expect(body).toMatchObject({ code: 'example', code_challenge_method: 'S256' });
  expect(createHash('sha256').update(body.code_verifier).digest('base64url')).toBe(
    url.searchParams.get('code_challenge'),
  );
  expect(request.mock.calls[1][0]).toBe('https://openrouter.ai/api/v1/key');
  expect(saves()[0][1].slice(0, 3)).toEqual(['alice', 'openrouter', '-key']);
});

test('a state from another connection is refused before any key check or exchange', async () => {
  const { cookie } = await begin();
  const { state } = await begin();
  const redirect = await finish({ cookie, state });
  expect(redirect.headers.get('location')).toBe(origin + '/projects?models=error');
  expect(redirect.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(mocks.query).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

test('a missing cookie, changed account or failed exchange cannot save a key', async () => {
  const flow = await begin();
  await finish({ ...flow, cookie: '' });
  mocks.currentUser.mockResolvedValueOnce({ id: 'bob' });
  await finish(flow);
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error(secret));
  const redirect = await finish(flow);
  expect(redirect.headers.get('location')).toBe(origin + '/projects?models=error');
  expect(redirect.headers.get('set-cookie')).toContain('Max-Age=0');
  expect(saves()).toEqual([]);
});

test('past the hourly limit on key checks, no provider is asked and nothing is saved', async () => {
  mocks.query.mockImplementation(async (query: string) => ({
    rows: [],
    rowCount: query.includes('model_key_checks') ? 0 : 1,
  }));
  const refused = await put();
  expect(refused.status).toBe(422);
  expect((await refused.json()).message).toMatch(/too many/);
  const redirect = await finish(await begin());
  expect(redirect.headers.get('location')).toBe(origin + '/projects?models=error');
  expect(request).not.toHaveBeenCalled();
  expect(saves()).toEqual([]);
});
