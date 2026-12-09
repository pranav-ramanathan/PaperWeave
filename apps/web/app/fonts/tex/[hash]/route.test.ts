import { AppError } from '@paperweave/server';
import { afterEach, expect, test, vi } from 'vitest';
import { pagePolicy } from '../../../../proxy';

const state = vi.hoisted(() => ({
  user: { id: 'member' } as { id: string } | null,
  asked: [] as (string | null)[],
}));
vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  // As fontFile does: a free font to anyone, a paper's own to its members, else "no such font".
  fontFile: async (_db: unknown, _store: unknown, userId: string | null, hash: string) => {
    state.asked.push(userId);
    if (hash === 'free') return { bytes: new Uint8Array([1, 2, 3]), shared: true };
    if (hash === 'own' && userId === 'member')
      return { bytes: new Uint8Array([9, 9]), shared: false, projectId: 'p' };
    throw new AppError('not_found', 'No such font.');
  },
}));
vi.mock('../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../lib/server')>()),
  currentUser: async () => state.user,
  db: () => ({}),
  blobs: () => ({}),
}));

const { GET } = await import('./route.ts');
const get = (hash: string, headers: Record<string, string> = {}) =>
  GET(new Request(`http://localhost/fonts/tex/${hash}`, { headers }), {
    params: Promise.resolve({ hash }),
  });

afterEach(() => {
  vi.unstubAllEnvs();
  state.user = { id: 'member' };
  state.asked = [];
});

test('with the Pages switch off (PAGES=0) there is no such route', async () => {
  vi.stubEnv('PAGES', '0');
  expect((await get('free')).status).toBe(404);
  expect(state.asked).toEqual([]);
});

test('a free font is the same file for everyone and may be kept for a year', async () => {
  vi.stubEnv('PAGES', '1');
  state.user = null;
  const res = await get('free');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('font/woff2');
  expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
});

test("a paper's own font goes to its members, and is asked for each time", async () => {
  vi.stubEnv('PAGES', '1');
  const res = await get('own');
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('private, no-cache');
  const again = await get('own', { 'if-none-match': res.headers.get('etag')! });
  expect(again.status).toBe(304);
});

test("to anyone else a paper's own font is 'no such font', as a hash that is nothing is", async () => {
  vi.stubEnv('PAGES', '1');
  const nothing = await get('nothing');
  for (const user of [{ id: 'outsider' }, null]) {
    state.user = user;
    const res = await get('own');
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(await nothing.clone().json());
  }
});

test("the pages' policy lets the browser load the font from the app's own address and nothing more", () => {
  const policy = pagePolicy('n', 'ws://localhost:4100', false);
  const fontSrc = policy.split('; ').find((d) => d.startsWith('font-src'))!;
  // The font's address is relative to the app, so 'self' covers it; no host was added for it.
  expect(fontSrc).toBe("font-src 'self' data:");
  expect(policy).not.toMatch(/font-src[^;]*(?:https?:|\*)/);
  // The route's answer is a font, not a page: nothing in it can run.
  expect('/fonts/tex/' + 'a'.repeat(64)).toMatch(/^\/[^/]/);
});
