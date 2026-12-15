import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { authorizeUrl, exchangeCode, githubApi, revokeToken } from './api.ts';
import { fakeGitHub, type FakeGitHub } from './fake.ts';
import { ghClient, githubUrls, GitHubError, type GhUrls } from './fetch.ts';

let fake: FakeGitHub;
let urls: GhUrls;
const clock = { now: () => 0, sleep: async () => {} };
beforeEach(async () => {
  fake = await fakeGitHub();
  urls = githubUrls({ GITHUB_API_URL: fake.url, GITHUB_WEB_URL: fake.url });
});
afterEach(() => fake.close());

const redirectUri = 'http://127.0.0.1:3300/api/github/callback';
const verifier = 'a-verifier-of-at-least-forty-three-characters-long';
const challenge = createHash('sha256').update(verifier).digest('base64url');

/** The browser's trip: GitHub sends it straight back with a code, or shows a page. */
async function authorize(state = 'st') {
  const res = await fetch(
    authorizeUrl(urls, { clientId: fake.clientId, redirectUri, state, challenge }),
    { redirect: 'manual' },
  );
  const location = res.headers.get('location');
  return { status: res.status, back: location ? new URL(location) : null };
}

async function signIn(login: string) {
  fake.signedIn = fake.addUser(login);
  const { back } = await authorize();
  const gh = ghClient({ urls, clock });
  const exchange = { clientId: fake.clientId, clientSecret: fake.clientSecret, redirectUri };
  const token = await exchangeCode(gh, urls, {
    ...exchange,
    code: back!.searchParams.get('code')!,
    verifier,
  });
  return { id: fake.signedIn, gh, token, api: githubApi(gh, token) };
}

const status = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof GitHubError ? `${e.status} ${e.githubMessage}` : String(e)),
  );

test('authorize sends the browser back with a code and the state, or shows a picker', async () => {
  fake.signedIn = fake.addUser('ana');
  const { status: s, back } = await authorize('xyz');
  expect(s).toBe(302);
  expect(`${back!.origin}${back!.pathname}`).toBe(redirectUri);
  expect(back!.searchParams.get('state')).toBe('xyz');
  expect(back!.searchParams.get('code')).toMatch(/^[0-9a-f]{20}$/);

  fake.picker = true;
  expect(await authorize()).toEqual({ status: 200, back: null });
});

test('the exchange checks S256, and a code works once and for ten minutes', async () => {
  fake.signedIn = fake.addUser('ana');
  const gh = ghClient({ urls, clock });
  const p = { clientId: fake.clientId, clientSecret: fake.clientSecret, redirectUri };
  const code = async () => (await authorize()).back!.searchParams.get('code')!;

  expect(
    await status(exchangeCode(gh, urls, { ...p, code: await code(), verifier: 'wrong' })),
  ).toBe('200 bad_verification_code');
  const once = await code();
  expect(await exchangeCode(gh, urls, { ...p, code: once, verifier })).toMatch(/^ghu_/);
  expect(await status(exchangeCode(gh, urls, { ...p, code: once, verifier }))).toBe(
    '200 bad_verification_code',
  );
  const late = await code();
  const start = Date.now();
  fake.now = () => start + 10 * 60_000 + 1;
  expect(await status(exchangeCode(gh, urls, { ...p, code: late, verifier }))).toBe(
    '200 bad_verification_code',
  );
  fake.now = () => Date.now();
  expect(
    await status(
      exchangeCode(gh, urls, { ...p, clientSecret: 'nope', code: await code(), verifier }),
    ),
  ).toBe('200 incorrect_client_credentials');
});

test('a user sees the installations and repositories they can reach, with their permissions', async () => {
  const ana = await signIn('ana');
  const bo = fake.addUser('bo');
  const inst = fake.addInstallation('lab');
  fake.addRepo({
    repo: 'lab/paper',
    installation: inst,
    access: { [ana.id]: 'push', [bo]: 'pull' },
    files: {},
  });
  fake.addRepo({ repo: 'lab/notes', installation: inst, access: { [ana.id]: 'pull' }, files: {} });
  fake.addRepo({ repo: 'lab/secret', installation: inst, access: { [bo]: 'admin' }, files: {} });

  expect(await ana.api.user()).toEqual({ id: ana.id, login: 'ana', name: 'ana' });
  expect(await ana.api.installations()).toEqual([{ id: inst, account: { login: 'lab' } }]);
  const repos = await ana.api.repositories(inst);
  expect(repos.map((r) => [r.full_name, r.private, r.permissions?.push])).toEqual([
    ['lab/paper', true, true],
    ['lab/notes', true, false],
  ]);
  expect((await ana.api.repo('lab/paper')).permissions).toEqual({
    admin: false,
    push: true,
    pull: true,
  });
  expect(await status(ana.api.repo('lab/secret'))).toBe('404 Not Found');

  fake.setPrivate('lab/paper', false);
  expect((await ana.api.repo('lab/paper')).private).toBe(false);

  fake.uninstall(inst);
  expect(await ana.api.installations()).toEqual([]);
  expect(await status(ana.api.repositories(inst))).toBe('404 Not Found');
  expect(await status(ana.api.repo('lab/paper'))).toBe('404 Not Found');
});

test('repositories come a hundred to a page', async () => {
  const ana = await signIn('ana');
  const inst = fake.addInstallation('lab');
  for (let i = 0; i < 205; i++)
    fake.addRepo({ repo: `lab/r${i}`, installation: inst, access: { [ana.id]: 'push' } });
  expect(await ana.api.repositories(inst)).toHaveLength(205);
  expect(fake.log.filter((r) => r.path.startsWith(`/user/installations/${inst}/`))).toHaveLength(3);
});

test('blob and tree ids are Git’s own, and blobs come back raw and byte-exact', async () => {
  const ana = await signIn('ana');
  const inst = fake.addInstallation('lab');
  const files = {
    'main.tex': '\\documentclass{article}\r\n',
    'bom.tex': '\uFEFFHello\n',
    'latin1.bib': Buffer.from([0x40, 0x6d, 0xe9, 0x0a]),
    'figs/plot.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]),
    'figs/deep/a.tex': '',
    'run.sh': { mode: '100755', content: '#!/bin/sh\n' },
    'link.tex': { mode: '120000', content: 'main.tex' },
    vendor: { mode: '160000', sha: '1'.repeat(40) },
  };
  fake.addRepo({ repo: 'lab/paper', installation: inst, access: { [ana.id]: 'push' }, files });

  const head = await ana.api.branchHead('lab/paper', 'main');
  const commit = await ana.api.commit('lab/paper', head);
  const tree = await ana.api.tree('lab/paper', commit.tree.sha);
  expect(tree.truncated).toBe(false);
  expect(tree.tree.map((e) => `${e.mode} ${e.type} ${e.path}`)).toEqual([
    '100644 blob bom.tex',
    '040000 tree figs',
    '040000 tree figs/deep',
    '100644 blob figs/deep/a.tex',
    '100644 blob figs/plot.png',
    '100644 blob latin1.bib',
    '120000 blob link.tex',
    '100644 blob main.tex',
    '100755 blob run.sh',
    '160000 commit vendor',
  ]);

  // The same files through real Git give the same ids.
  const dir = mkdtempSync(join(tmpdir(), 'fake-github-'));
  try {
    const git = (args: string[], input?: Buffer) =>
      execFileSync('git', args, { cwd: dir, input }).toString().trim();
    git(['init', '-q']);
    for (const [path, f] of Object.entries(files)) {
      const [mode, bytes, sha] =
        typeof f === 'string'
          ? ['100644', Buffer.from(f)]
          : Buffer.isBuffer(f)
            ? ['100644', f]
            : 'sha' in f
              ? [f.mode, undefined, f.sha]
              : [f.mode, Buffer.from(f.content)];
      const id = sha ?? git(['hash-object', '-w', '--stdin'], bytes);
      git(['update-index', '--add', '--cacheinfo', `${mode},${id},${path}`]);
      const entry = tree.tree.find((e) => e.path === path)!;
      expect(entry.sha).toBe(id);
      if (bytes) expect(Buffer.from(await ana.api.blob('lab/paper', id, 100))).toEqual(bytes);
    }
    expect(commit.tree.sha).toBe(git(['write-tree']));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const big = tree.tree.find((e) => e.path === 'figs/plot.png')!;
  await expect(ana.api.blob('lab/paper', big.sha, 4)).rejects.toThrow(/over 4 bytes/);
  fake.treeLimit = 3;
  const cut = await ana.api.tree('lab/paper', commit.tree.sha);
  expect([cut.truncated, cut.tree.length]).toEqual([true, 3]);
});

test('a push: blobs, a tree on base_tree, a commit, and a fast-forward ref', async () => {
  const ana = await signIn('ana');
  const inst = fake.addInstallation('lab');
  fake.addRepo({
    repo: 'lab/paper',
    installation: inst,
    access: { [ana.id]: 'push' },
    files: { 'main.tex': 'one\n', 'old.tex': 'gone\n', Makefile: 'all:\n' },
  });
  const head = await ana.api.branchHead('lab/paper', 'main');
  const base = (await ana.api.commit('lab/paper', head)).tree.sha;
  const png = await ana.api.createBlob('lab/paper', Buffer.from([0x89, 0x50, 0, 255]));
  const tree = await ana.api.createTree('lab/paper', base, [
    { path: 'main.tex', mode: '100644', type: 'blob', content: 'two\r\n' },
    { path: 'figs/a.png', mode: '100644', type: 'blob', sha: png },
    { path: 'old.tex', mode: '100644', type: 'blob', sha: null },
  ]);
  expect(tree.tree.map((e) => e.path)).toEqual(['Makefile', 'figs', 'figs/a.png', 'main.tex']);
  expect(
    await status(
      ana.api.createTree('lab/paper', base, [
        { path: 'missing.tex', mode: '100644', type: 'blob', sha: null },
      ]),
    ),
  ).toMatch(/^422 /);

  const author = { name: 'Ana', email: `${ana.id}+ana@users.noreply.github.com` };
  const sha = await ana.api.createCommit('lab/paper', {
    message: 'Edit\n\nPushed from PaperWeave.',
    tree: tree.sha,
    parents: [head],
    author,
    committer: author,
  });
  await ana.api.updateRef('lab/paper', 'main', sha);
  expect(fake.head('lab/paper', 'main')).toBe(sha);
  expect(fake.commitOf(sha)?.author).toMatchObject(author);
  const now = fake.files(sha);
  expect(Buffer.from(now.get('main.tex')!).toString()).toBe('two\r\n');
  expect([...now.keys()].sort()).toEqual(['Makefile', 'figs/a.png', 'main.tex']);

  // GitHub moved meanwhile: a commit on the old head is not a fast-forward.
  const stale = await ana.api.createCommit('lab/paper', {
    message: 'Late',
    tree: base,
    parents: [head],
    author,
    committer: author,
  });
  expect(await status(ana.api.updateRef('lab/paper', 'main', stale))).toBe(
    '422 Update is not a fast forward',
  );
  expect(fake.head('lab/paper', 'main')).toBe(sha);
});

test('refusals: a protected branch, read-only access, an empty repository, a revoked token', async () => {
  const ana = await signIn('ana');
  const bo = await signIn('bo');
  const inst = fake.addInstallation('lab');
  fake.addRepo({
    repo: 'lab/paper',
    installation: inst,
    access: { [ana.id]: 'admin', [bo.id]: 'pull' },
    files: { 'main.tex': 'x' },
  });
  fake.addRepo({ repo: 'lab/empty', installation: inst, access: { [ana.id]: 'push' } });
  const head = await ana.api.branchHead('lab/paper', 'main');
  const tree = (await ana.api.commit('lab/paper', head)).tree.sha;
  const who = { name: 'Ana', email: 'x@users.noreply.github.com' };
  const next = await ana.api.createCommit('lab/paper', {
    message: 'm',
    tree,
    parents: [head],
    author: who,
    committer: who,
  });

  fake.protect('lab/paper', 'main');
  expect(await status(ana.api.updateRef('lab/paper', 'main', next))).toBe(
    '422 Protected branch update failed for refs/heads/main.',
  );
  expect(await status(bo.api.createBlob('lab/paper', Buffer.from('x')))).toBe(
    '403 Resource not accessible by integration',
  );
  expect(await bo.api.branchHead('lab/paper', 'main')).toBe(head);
  expect(await status(ana.api.branchHead('lab/empty', 'main'))).toBe(
    '409 Git Repository is empty.',
  );
  expect(await status(ana.api.branchHead('lab/paper', 'nope'))).toBe('404 Not Found');

  await revokeToken(ana.gh, {
    clientId: fake.clientId,
    clientSecret: fake.clientSecret,
    token: ana.token,
  });
  expect(fake.tokens()).toEqual([bo.token]);
  expect(await status(ana.api.user())).toBe('401 Bad credentials');
});

test('a switched-on rate limit is waited out, and the log shows both tries', async () => {
  const ana = await signIn('ana');
  const sleeps: number[] = [];
  const gh = ghClient({ urls, clock: { now: () => 0, sleep: async (ms) => void sleeps.push(ms) } });
  fake.rateLimit(1, 403, { 'retry-after': '7' }, 'You have exceeded a secondary rate limit');
  expect((await githubApi(gh, ana.token).user()).login).toBe('ana');
  expect(sleeps).toEqual([7000]);
  expect(fake.log.slice(-2).map((r) => `${r.method} ${r.path} ${r.status}`)).toEqual([
    'GET /user 403',
    'GET /user 200',
  ]);
});
