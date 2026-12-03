import { AppError } from '@paperweave/server';
import { afterEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { id: 'member' } as { id: string } | null,
  asked: [] as string[],
}));
vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  // As buildLines does: the paper's members get the build's map, anyone else "no such project".
  buildLines: async (_db: unknown, _store: unknown, userId: string, _p: string, build: string) => {
    state.asked.push(userId);
    if (userId !== 'member') throw new AppError('not_found', 'No such project.');
    if (build === 'pending') return { state: 'pending' };
    if (build === 'none') return { state: 'none' };
    return { state: 'ready', json: '{"v":1}' };
  },
}));
vi.mock('../../../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../../../lib/server')>()),
  currentUser: async () => state.user,
  db: () => ({}),
  blobs: () => ({}),
}));

const { GET } = await import('./route.ts');

const get = (buildId: string, headers: Record<string, string> = {}) =>
  GET(new Request(`http://localhost/projects/p/builds/${buildId}/lines`, { headers }), {
    params: Promise.resolve({ id: 'p', buildId }),
  });

afterEach(() => {
  vi.unstubAllEnvs();
  state.user = { id: 'member' };
  state.asked = [];
});

test('without the Pages switch there is no such route', async () => {
  vi.stubEnv('PAPERWEAVE_PAGES', undefined);
  expect((await get('b')).status).toBe(404);
  expect(state.asked).toEqual([]);
});

test('only a member of the paper is given the map; anyone else is asked to sign in or told no', async () => {
  vi.stubEnv('PAPERWEAVE_PAGES', '1');
  const ok = await get('b');
  expect(ok.status).toBe(200);
  expect(ok.headers.get('content-type')).toBe('application/json');
  expect(ok.headers.get('cache-control')).toBe('private, no-cache');
  expect(await ok.text()).toBe('{"v":1}');
  // Asked again with the same version: not sent twice, but still asked who is asking.
  const again = await get('b', { 'if-none-match': ok.headers.get('etag')! });
  expect(again.status).toBe(304);
  expect(state.asked).toEqual(['member', 'member']);

  state.user = { id: 'outsider' };
  const refused = await get('b');
  expect(refused.status).toBe(404);
  expect(await refused.json()).toEqual({ error: 'No such project.' });
  state.user = null;
  expect((await get('b')).status).toBe(401);
});

test('a map still being made, and a build without one', async () => {
  vi.stubEnv('PAPERWEAVE_PAGES', '1');
  const pending = await get('pending');
  expect(pending.status).toBe(202);
  expect(await pending.json()).toEqual({ pending: true });
  expect(pending.headers.get('cache-control')).toBe('no-store');
  expect((await get('none')).status).toBe(404);
});
