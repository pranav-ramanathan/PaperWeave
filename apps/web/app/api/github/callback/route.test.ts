import { AppError } from '@paperweave/server';
import { beforeEach, expect, test, vi } from 'vitest';

const PAPER = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://paper.example.com';

type Cookie = { value: string; options?: Record<string, unknown> };
const mocks = vi.hoisted(() => ({
  jar: new Map<string, { value: string; options?: Record<string, unknown> }>(),
  session: vi.fn<() => Promise<{ user: { id: string } } | null>>(async () => ({
    user: { id: 'user-1' },
  })),
  handOff: vi.fn(async () => ({ id: 'job-1', projectId: '11111111-1111-4111-8111-111111111111' })),
  abandon: vi.fn(async () => ({ id: 'job-1', projectId: '11111111-1111-4111-8111-111111111111' })),
  startJob: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => mocks.jar.get(name),
    set: (name: string, value: string, options?: Record<string, unknown>) =>
      void mocks.jar.set(name, { value, options }),
  }),
}));
vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  handOff: mocks.handOff,
  abandon: mocks.abandon,
  startJob: mocks.startJob,
}));
vi.mock('../../../../lib/server', () => ({
  currentSession: mocks.session,
  db: () => ({}),
  baseUrl: () => 'https://paper.example.com',
}));

const { PKCE_COOKIE } = await import('@paperweave/server');
const { GET } = await import('./route.ts');
const { beginGithubJob } = await import('../../../../lib/github.ts');

const back = (query: string) => GET(new Request(`${BASE}/api/github/callback?${query}`));
const on = () => {
  process.env.GITHUB_SYNC = '1';
  process.env.GITHUB_APP_CLIENT_ID = 'Iv1.test';
  delete process.env.VERSIONS;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.jar.clear();
  mocks.session.mockResolvedValue({ user: { id: 'user-1' } });
  on();
});

test('with GitHub sync off the callback does not exist', async () => {
  process.env.GITHUB_SYNC = '0';
  const res = await back('state=s&code=c');
  expect(res.status).toBe(404);
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.handOff).not.toHaveBeenCalled();
});

test('nobody signed in hands nothing on', async () => {
  mocks.session.mockResolvedValue(null);
  const res = await back('state=s&code=c');
  expect(res.status).toBe(401);
  expect(mocks.handOff).not.toHaveBeenCalled();
  expect(mocks.abandon).not.toHaveBeenCalled();
});

test('the verifier is set in a cookie only the callback reads, and taken from it once', async () => {
  mocks.startJob.mockResolvedValue({
    id: 'job-1',
    url: 'https://github.example/login/oauth/authorize?state=the-state',
    verifier: 'the-verifier',
    cookie: PKCE_COOKIE.name('the-state'),
  });
  expect(await beginGithubJob('user-1', PAPER, 'pull')).toEqual({
    job: 'job-1',
    url: 'https://github.example/login/oauth/authorize?state=the-state',
  });
  const name = PKCE_COOKIE.name('the-state');
  expect([...mocks.jar.keys()]).toEqual([name]);
  expect((mocks.jar.get(name) as Cookie).options).toEqual({
    httpOnly: true,
    sameSite: 'lax',
    path: '/api/github/callback',
    maxAge: 600,
    secure: true,
  });

  const res = await back('state=the-state&code=the-code');
  expect(mocks.handOff).toHaveBeenCalledWith({}, 'user-1', {
    state: 'the-state',
    code: 'the-code',
    verifier: 'the-verifier',
  });
  expect(res.status).toBe(303);
  // Back to this site's own page for the job, and nowhere a request could name.
  expect(res.headers.get('location')).toBe(`${BASE}/projects/${PAPER}/github?job=job-1`);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  // Forgotten: the same address again finds no verifier.
  expect(mocks.jar.get(name)).toMatchObject({ value: '', options: { maxAge: 0 } });
});

test('a code that comes back to a browser without the cookie is handed on without a verifier', async () => {
  await back('state=other-state&code=the-code');
  expect(mocks.handOff).toHaveBeenCalledWith({}, 'user-1', {
    state: 'other-state',
    code: 'the-code',
    verifier: undefined,
  });
});

test('no code: the person said no at GitHub, and the job is ended', async () => {
  const res = await back('state=the-state&error=access_denied');
  expect(mocks.abandon).toHaveBeenCalledWith({}, 'user-1', 'the-state');
  expect(mocks.handOff).not.toHaveBeenCalled();
  expect(res.status).toBe(303);
});

test('a state that is not this person’s own job is answered in words, with nowhere to go', async () => {
  mocks.handOff.mockRejectedValue(new AppError('not_found', 'Not started here.'));
  const res = await back('state=forged&code=c');
  expect(res.status).toBe(400);
  expect(await res.text()).toBe('Not started here.');
  expect(res.headers.get('location')).toBeNull();
});
