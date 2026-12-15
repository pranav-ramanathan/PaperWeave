import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test, vi } from 'vitest';
import { authorizeUrl, exchangeCode, githubApi, revokeToken } from './api.ts';
import { fakeGitHub } from './fake.ts';
import { ghClient, githubUrls, GitHubError, GitHubWait } from './fetch.ts';

const servers: Server[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const s of servers.splice(0)) s.close();
});

/** A server on its own port; `hits` counts what reached it. */
async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    handler(req, res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits };
}

/** A clock that only moves when the code sleeps. */
function fakeClock() {
  let now = 1_800_000_000_000;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
  };
}

test('a redirect to another host is refused unread; one to the API host is followed', async () => {
  const elsewhere = await serve((_, res) => res.end('{}'));
  const api = await serve((req, res) => {
    if (req.url === '/away') res.writeHead(302, { location: `${elsewhere.url}/steal` }).end();
    else if (req.url === '/moved') res.writeHead(301, { location: '/repositories/7' }).end();
    else res.end(JSON.stringify({ at: req.url }));
  });
  const gh = ghClient({ urls: { api: api.url, web: elsewhere.url } });

  await expect(gh('/away')).rejects.toThrow(/Refused GET .*\/steal: not GitHub's API/);
  expect(elsewhere.hits).toEqual([]);
  expect((await gh('/moved')).json()).toEqual({ at: '/repositories/7' });
  expect(api.hits).toEqual(['GET /away', 'GET /moved', 'GET /repositories/7']);
});

test('only the API host and the web host’s /login/oauth/ are reached', async () => {
  const web = await serve((_, res) => res.end('{}'));
  const api = await serve((_, res) => res.end('{}'));
  const gh = ghClient({ urls: { api: api.url, web: web.url } });
  await expect(gh(`${web.url}/settings`)).rejects.toThrow(GitHubError);
  await expect(gh('https://example.com/user')).rejects.toThrow(GitHubError);
  await gh(`${web.url}/login/oauth/access_token`, { method: 'POST' });
  expect(web.hits).toEqual(['POST /login/oauth/access_token']);
});

test('retry-after, then the rate-limit reset, then a doubling minute are waited on the clock', async () => {
  const clock = fakeClock();
  const answers: (() => [number, Record<string, string>, string])[] = [
    () => [403, { 'retry-after': '30' }, 'You have exceeded a secondary rate limit'],
    () => [
      403,
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(clock.now() / 1000 + 90) },
      'API rate limit exceeded',
    ],
    () => [429, {}, ''],
    () => [403, {}, 'You have exceeded a secondary rate limit'],
    () => [200, {}, '{"ok":true}'],
  ];
  let n = 0;
  const api = await serve((_, res) => {
    const [status, headers, body] = answers[n++]();
    res.writeHead(status, headers).end(body);
  });
  const gh = ghClient({ urls: { api: api.url, web: api.url }, clock, attempts: 5, maxWaitMs: 1e9 });
  expect((await gh('/user')).json()).toEqual({ ok: true });
  expect(clock.sleeps).toEqual([30_000, 90_000, 4 * 60_000, 8 * 60_000]);
});

test('a plain 403 is answered, not waited on', async () => {
  const clock = fakeClock();
  const api = await serve((_, res) => res.writeHead(403).end('{"message":"Forbidden"}'));
  const gh = ghClient({ urls: { api: api.url, web: api.url }, clock });
  expect((await gh('/user')).status).toBe(403);
  expect(clock.sleeps).toEqual([]);
});

test('a wait longer than a job should sleep, or too many tries, hands back when to go on', async () => {
  const clock = fakeClock();
  const reset = clock.now() / 1000 + 3600;
  const api = await serve((_, res) =>
    res.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }).end(),
  );
  const gh = ghClient({ urls: { api: api.url, web: api.url }, clock });
  const wait = await gh('/user').catch((e: unknown) => e);
  expect(wait).toBeInstanceOf(GitHubWait);
  expect((wait as GitHubWait).until).toBe(reset * 1000);
  expect(clock.sleeps).toEqual([]);

  const busy = await serve((_, res) => res.writeHead(429, { 'retry-after': '1' }).end());
  const tries = ghClient({ urls: { api: busy.url, web: busy.url }, clock, attempts: 3 });
  await expect(tries('/user')).rejects.toBeInstanceOf(GitHubWait);
  expect(busy.hits).toHaveLength(3);
});

test('a body over the cap is aborted, whether its length is announced or not', async () => {
  let ended = false;
  const api = await serve((req, res) => {
    if (req.url === '/said')
      return res.writeHead(200, { 'content-length': '2000' }).end('x'.repeat(2000));
    res.writeHead(200);
    const timer = setInterval(() => res.write(Buffer.alloc(64 * 1024)), 1);
    res.on('close', () => {
      clearInterval(timer);
      ended = true;
    });
  });
  const gh = ghClient({ urls: { api: api.url, web: api.url } });
  await expect(gh('/said', { maxBytes: 1000 })).rejects.toThrow(/over 1000 bytes/);
  await expect(gh('/endless', { maxBytes: 1_000_000 })).rejects.toThrow(/over 1000000 bytes/);
  await vi.waitFor(() => expect(ended).toBe(true));
  expect((await gh('/said', { maxBytes: 2000 })).bytes).toHaveLength(2000);
});

test('one request at a time, and a second between writes', async () => {
  const clock = fakeClock();
  let open = 0;
  let most = 0;
  const api = await serve((_, res) => {
    most = Math.max(most, ++open);
    setTimeout(() => {
      open--;
      res.end('{}');
    }, 5);
  });
  const gh = ghClient({ urls: { api: api.url, web: api.url }, clock });
  await Promise.all([
    gh('/a', { method: 'POST' }),
    gh('/b'),
    gh('/c', { method: 'PATCH' }),
    gh('/d', { method: 'POST' }),
  ]);
  expect(most).toBe(1);
  expect(api.hits).toEqual(['POST /a', 'GET /b', 'PATCH /c', 'POST /d']);
  expect(clock.sleeps).toEqual([1000, 1000]);
});

test('production refuses any GitHub but GitHub', () => {
  expect(githubUrls({})).toEqual({ api: 'https://api.github.com', web: 'https://github.com' });
  expect(githubUrls({ NODE_ENV: 'production' })).toEqual({
    api: 'https://api.github.com',
    web: 'https://github.com',
  });
  expect(() =>
    githubUrls({ NODE_ENV: 'production', GITHUB_API_URL: 'http://127.0.0.1:9999' }),
  ).toThrow(/only name GitHub in production/);
  expect(() =>
    githubUrls({ NODE_ENV: 'production', GITHUB_WEB_URL: 'https://github.example.com' }),
  ).toThrow(/only name GitHub in production/);
  expect(
    githubUrls({
      GITHUB_API_URL: 'http://127.0.0.1:9999/',
      GITHUB_WEB_URL: 'http://127.0.0.1:9999',
    }),
  ).toEqual({
    api: 'http://127.0.0.1:9999',
    web: 'http://127.0.0.1:9999',
  });
});

test('nothing logged or thrown holds a token, code, verifier or the client secret', async () => {
  const said: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, level).mockImplementation(
      (...args: unknown[]) => void said.push(args.map(String).join(' ')),
    );
  const fake = await fakeGitHub();
  try {
    const urls = githubUrls({ GITHUB_API_URL: fake.url, GITHUB_WEB_URL: fake.url });
    const gh = ghClient({ urls, clock: fakeClock() });
    fake.signedIn = fake.addUser('ana');
    const verifier = 'v'.repeat(43);
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const redirectUri = 'http://127.0.0.1/api/github/callback';
    const go = await fetch(
      authorizeUrl(urls, { clientId: fake.clientId, redirectUri, state: 's1', challenge }),
      { redirect: 'manual' },
    );
    const code = new URL(go.headers.get('location')!).searchParams.get('code')!;
    const p = { clientId: fake.clientId, clientSecret: fake.clientSecret, verifier, redirectUri };
    const token = await exchangeCode(gh, urls, { ...p, code });
    const errors: unknown[] = [];
    errors.push(await exchangeCode(gh, urls, { ...p, code }).catch((e: unknown) => e));
    const api = githubApi(gh, token);
    expect((await api.user()).login).toBe('ana');
    errors.push(await api.repo('nobody/nothing').catch((e: unknown) => e));
    errors.push(
      await gh(`https://example.com/login/oauth/x?code=${code}`).catch((e: unknown) => e),
    );
    await revokeToken(gh, { ...p, token });
    errors.push(await api.user().catch((e: unknown) => e));
    errors.push(await revokeToken(gh, { ...p, token }).catch((e: unknown) => e));

    expect(errors.every((e) => e instanceof GitHubError)).toBe(true);
    const out = [
      ...said,
      ...errors.map((e) => `${(e as Error).message} ${(e as Error).stack}`),
    ].join('\n');
    for (const secret of [token, code, verifier, fake.clientSecret])
      expect(out).not.toContain(secret);
    expect(fake.tokens()).toEqual([]);
  } finally {
    await fake.close();
  }
});
