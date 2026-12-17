// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// GitHub here is the fake (fake.ts): nothing reaches the real one.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { writeZip } from '../archive.ts';
import { blobStore } from '../blobs.ts';
import { transaction } from '../db.ts';
import { importZip } from '../import.ts';
import { applyMerge } from '../merge-apply.ts';
import { planMerge } from '../merge.ts';
import { TEST_ENV, testDb } from '../testing.ts';
import { type GithubLink, linkOf } from './access.ts';
import { authorizeUrl, exchangeCode, githubApi, type Repo } from './api.ts';
import { type FakeFile, type FakeGitHub, fakeGitHub } from './fake.ts';
import { ghClient, GitHubWait, type GhUrls } from './fetch.ts';
import { blobSha } from './gitobject.ts';
import { createMirror } from './mirror.ts';
import { discardPull, pull, type SyncContext, syncedCommit, waitingPull } from './pull.ts';

const store = blobStore(TEST_ENV);
const MAIN = '\\documentclass{article}\n\\begin{document}\n\\input{body}\n\\end{document}\n';
const BODY = 'Alpha one.\n\nBeta two.\n';
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let urls: GhUrls;
let owner: { id: string };
let editor: { id: string };
let viewer: { id: string };
let ana: number;
let installation: number;
let api: ReturnType<typeof githubApi>;
let seq = 0;

beforeAll(async () => {
  t = await testDb();
  gh = await fakeGitHub();
  urls = { api: gh.url, web: gh.url };
  owner = await t.signIn('owner@example.org');
  editor = await t.signIn('editor@example.org');
  viewer = await t.signIn('viewer@example.org');
  ana = gh.addUser('ana-gh');
  installation = gh.addInstallation('ana-gh');
  api = await signedIn();
});
beforeEach(async () => {
  gh.treeLimit = 100_000;
  // The cache of what was already read may be emptied at any time; emptied here, every test
  // counts its own requests.
  await t.pool.query('truncate github_blobs');
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

/** GitHub as Ana, through a client that never sleeps through a rate limit: it throws at once. */
async function signedIn() {
  gh.signedIn = ana;
  const verifier = 'a-verifier-of-at-least-forty-three-characters-long';
  const redirectUri = 'http://localhost:3000/api/github/callback';
  const res = await fetch(
    authorizeUrl(urls, {
      clientId: gh.clientId,
      redirectUri,
      state: 's',
      challenge: createHash('sha256').update(verifier).digest('base64url'),
    }),
    { redirect: 'manual' },
  );
  const client = ghClient({ urls, maxWaitMs: 0 });
  const token = await exchangeCode(client, urls, {
    clientId: gh.clientId,
    clientSecret: gh.clientSecret,
    code: new URL(res.headers.get('location')!).searchParams.get('code')!,
    verifier,
    redirectUri,
  });
  return githubApi(client, token);
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );
const message = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: Error) => e.message,
  );

/** A paper of `paper` linked to a new repository holding `remote` (undefined: an empty one). */
async function linked(
  paper: Record<string, string>,
  remote: Record<string, FakeFile> | undefined,
  folder = '',
) {
  const zip = await writeZip(
    Object.entries(paper).map(([path, bytes]) => ({ path, bytes: Buffer.from(bytes) })),
  );
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const id = project.id as string;
  await t.pool.query(
    `insert into project_members (project_id, user_id, role)
     values ($1, $2, 'editor'), ($1, $3, 'viewer')`,
    [id, editor.id, viewer.id],
  );
  const repo = `ana-gh/paper-${seq}`;
  const repoId = gh.addRepo({ repo, installation, access: { [ana]: 'admin' }, files: remote });
  await transaction(t.pool, async (db) => {
    const mirror = await createMirror(db, store, owner.id, id);
    await db.query(
      `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
         repo_private, branch, folder, linked_by)
       values ($1, $2, $3, $4, $5, true, 'main', $6, $7)`,
      [id, mirror, installation, repoId, repo, folder, owner.id],
    );
  });
  const link = (await linkOf(t.pool, id)) as GithubLink;
  return { id, repo, link, mirror: link.mirror_id, seen: await api.repo(repo) };
}

const progress: unknown[] = [];
const ctx = (more: Partial<SyncContext> = {}): SyncContext => ({
  pool: t.pool,
  store,
  api,
  userId: owner.id,
  progress: async (p) => void progress.push(p),
  ...more,
});
const run = (p: { link: GithubLink; seen: Repo }, more?: Partial<SyncContext>) =>
  pull(ctx(more), p.link, p.seen);

/** Requests the fake got while `fn` ran, as "METHOD /path". */
async function requests<T>(fn: () => Promise<T>): Promise<{ out: T; log: string[] }> {
  const from = gh.log.length;
  const out = await fn();
  return { out, log: gh.log.slice(from).map((r) => `${r.method} ${r.path}`) };
}
const blobGets = (log: string[]) => log.filter((l) => /^GET .*\/git\/blobs\//.test(l));
/** The mirror's files as its newest revision holds them, path to text. */
const mirrorFiles = async (mirror: string) =>
  Object.fromEntries(
    await Promise.all(
      (
        await t.pool.query(
          `select rf.path, rf.digest from revision_files rf
           where rf.revision_id = (select id from revisions where project_id = $1
                                   order by number desc limit 1)
           order by rf.path`,
          [mirror],
        )
      ).rows.map(async (r) => [r.path, Buffer.from((await store.get(r.digest))!).toString()]),
    ),
  );
const snapshots = async (mirror: string) =>
  (
    await t.pool.query(
      `select s.commit_sha, s.tree_sha, s.direction, s.left_out, s.by from github_snapshots s
       join revisions r on r.id = s.revision_id where r.project_id = $1 order by r.number`,
      [mirror],
    )
  ).rows;
const statuses = async (id: string, mirror: string) =>
  Object.fromEntries(
    (await planMerge(t.pool, store, owner.id, id, mirror)).files.map((f) => [f.path, f.status]),
  );
async function merge(id: string, mirror: string) {
  const p = await planMerge(t.pool, store, owner.id, id, mirror);
  await applyMerge(
    t.pool,
    store,
    owner.id,
    id,
    mirror,
    { target: p.target.revision, source: p.source.revision, base: p.base.revision },
    {},
  );
}

test('pull, merge, and the paper is in step with the commit; a second pull reads only what changed', async () => {
  const p = await linked(
    { 'main.tex': MAIN, 'body.tex': BODY },
    { 'main.tex': MAIN, 'body.tex': BODY, 'extra.tex': 'Only on GitHub.\n' },
  );
  const c1 = gh.head(p.repo, 'main')!;
  expect(await syncedCommit(t.pool, p.link)).toBe(null);
  progress.length = 0;
  const first = await requests(() => run(p));
  expect(first.out).toEqual({
    commit: c1,
    upToDate: false,
    mirror: p.mirror,
    merge: `/projects/${p.id}/versions/${p.mirror}/merge`,
    leftOut: [],
  });
  expect(blobGets(first.log)).toHaveLength(3);
  expect(progress).toEqual([
    { reading: 1, of: 3 },
    { reading: 2, of: 3 },
    { reading: 3, of: 3 },
  ]);
  expect(await snapshots(p.mirror)).toEqual([
    {
      commit_sha: c1,
      tree_sha: gh.commitOf(c1)!.tree,
      direction: 'pull',
      left_out: [],
      by: owner.id,
    },
  ]);
  expect((await waitingPull(t.pool, p.link))?.commit).toBe(c1);
  // Pulled again before it is merged: the same changes still wait, and nothing is read.
  const again = await requests(() => run(p));
  expect(again.out.merge).toBe(first.out.merge);
  expect(again.log).toEqual([`GET /repos/${p.repo}/git/ref/heads/main`]);
  expect(await snapshots(p.mirror)).toHaveLength(1);

  expect(await statuses(p.id, p.mirror)).toEqual({
    'body.tex': 'unchanged',
    'extra.tex': 'added',
    'main.tex': 'unchanged',
  });
  await merge(p.id, p.mirror);
  expect(await syncedCommit(t.pool, p.link)).toBe(c1);
  expect(await waitingPull(t.pool, p.link)).toBe(null);
  const inStep = await requests(() => run(p));
  expect(inStep.out).toEqual({
    commit: c1,
    upToDate: true,
    mirror: p.mirror,
    merge: null,
    leftOut: [],
  });
  expect(inStep.log).toEqual([`GET /repos/${p.repo}/git/ref/heads/main`]);

  // GitHub changes one file: the next pull reads that one blob and no other.
  const c2 = gh.commit(p.repo, 'main', {
    'body.tex': 'Alpha one, edited on GitHub.\n\nBeta two.\n',
  });
  const second = await requests(() => run(p));
  expect(blobGets(second.log)).toEqual([
    `GET /repos/${p.repo}/git/blobs/${blobSha(Buffer.from('Alpha one, edited on GitHub.\n\nBeta two.\n'))}`,
  ]);
  expect(second.log).toHaveLength(4);
  expect(await statuses(p.id, p.mirror)).toEqual({
    'body.tex': 'taken',
    'extra.tex': 'unchanged',
    'main.tex': 'unchanged',
  });
  await merge(p.id, p.mirror);
  expect(await syncedCommit(t.pool, p.link)).toBe(c2);
});

test('a link, a submodule and an LFS pointer are left in the repository and listed; the rest lands', async () => {
  const pointer =
    'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'a'.repeat(64) + '\nsize 12345\n';
  const p = await linked(
    { 'main.tex': MAIN },
    {
      'main.tex': MAIN,
      // Named like a paper file, but a symbolic link: never read.
      'body.tex': { mode: '120000', content: '/etc/passwd' },
      vendor: { mode: '160000', sha: 'c'.repeat(40) },
      'big.png': pointer,
      '.github/workflows/build.yml': 'on: push\n',
      'notes.tex': 'Notes.\n',
    },
  );
  const { out, log } = await requests(() => run(p));
  expect(out.leftOut).toEqual([
    { path: '.github/workflows/build.yml', reason: 'it is in Git’s or GitHub’s own folder' },
    { path: 'body.tex', reason: 'a symbolic link' },
    { path: 'vendor', reason: 'a submodule' },
    {
      path: 'big.png',
      reason: 'a Git LFS pointer: the file itself is stored outside the repository',
    },
  ]);
  expect(blobGets(log)).not.toContain(
    `GET /repos/${p.repo}/git/blobs/${blobSha(Buffer.from('/etc/passwd'))}`,
  );
  expect(blobGets(log)).toHaveLength(3);
  expect(Object.keys(await mirrorFiles(p.mirror))).toEqual(['main.tex', 'notes.tex']);
  expect((await snapshots(p.mirror))[0].left_out).toEqual(out.leftOut);
  // An LFS pointer is not remembered as a file: it is in neither the cache nor the mirror.
  expect(
    (
      await t.pool.query('select 1 from github_blobs where git_sha = $1', [
        blobSha(Buffer.from(pointer)),
      ])
    ).rowCount,
  ).toBe(0);
});

test('a repository that cannot be a paper is refused before any file is read', async () => {
  const refused = async (remote: Record<string, FakeFile>, before = (_repo: string) => {}) => {
    const p = await linked({ 'main.tex': MAIN }, remote);
    before(p.repo);
    const { out, log } = await requests(() => message(run(p)));
    expect(blobGets(log)).toEqual([]);
    expect(await snapshots(p.mirror)).toEqual([]);
    expect(await mirrorFiles(p.mirror)).toEqual({});
    return out;
  };
  const many: Record<string, string> = {};
  for (let i = 0; i <= 2000; i++) many[`s/${i}.tex`] = 'x';
  expect(await refused(many)).toBe('Too large to link: it holds more than 2000 files.');

  const big = Buffer.from('a big picture');
  expect(
    await refused(
      {
        'main.tex': MAIN,
        'a.png': big,
        'b.png': 'b',
        'c.png': 'c',
        'd.png': 'd',
        'e.png': 'e',
        'f.png': 'f',
        'g.png': 'g',
      },
      () => {
        // Seven pictures of 43 MB each, as the tree tells it: 301 MB.
        for (const s of ['b', 'c', 'd', 'e', 'f', 'g'])
          gh.claimSize(blobSha(Buffer.from(s)), 43_000_000);
        gh.claimSize(blobSha(big), 43_000_000);
      },
    ),
  ).toBe('Too large to link: its files come to more than 300 MB.');

  expect(
    await refused({ 'main.tex': MAIN, 'a.tex': 'a', 'b.tex': 'b' }, () => {
      gh.treeLimit = 2;
    }),
  ).toBe('Too large to link: GitHub cannot list all of this repository’s files at once.');
  gh.treeLimit = 100_000;

  expect(await refused({ 'main.tex': MAIN, 'Intro.tex': 'a', 'intro.tex': 'b' })).toBe(
    'GitHub has "Intro.tex" and "intro.tex", which differ only in capitals. Rename one on GitHub, then pull again.',
  );
  expect(await refused({ 'main.tex': MAIN, 'Figs/a.png': 'a', 'figs/b.png': 'b' })).toBe(
    'GitHub has "Figs" and "figs", which differ only in capitals. Rename one on GitHub, then pull again.',
  );
  expect(await refused({ 'main.tex': MAIN, 'Refs.bib': 'a', 'refs.bib/x.tex': 'b' })).toMatch(
    /^GitHub has both a file and a folder named "(Refs\.bib|refs\.bib)"\. Rename one/,
  );
});

test('a file whose bytes are not what its commit names stops the pull, and nothing lands', async () => {
  const p = await linked(
    { 'main.tex': MAIN },
    { 'main.tex': MAIN, 'body.tex': BODY, 'z.tex': 'Z\n' },
  );
  gh.corruptBlob(blobSha(Buffer.from(BODY)), Buffer.from('Something else entirely.\n'));
  expect(await message(run(p))).toBe(
    'A file from GitHub does not match its commit. Nothing changed.',
  );
  expect(await snapshots(p.mirror)).toEqual([]);
  expect(await mirrorFiles(p.mirror)).toEqual({});
  expect(
    (
      await t.pool.query('select 1 from github_blobs where git_sha = $1', [
        blobSha(Buffer.from(BODY)),
      ])
    ).rowCount,
  ).toBe(0);
  expect(await waitingPull(t.pool, p.link)).toBe(null);
  gh.corruptBlob(blobSha(Buffer.from(BODY)), Buffer.from(BODY));
});

test('the branch moves while the pull reads: exactly the pinned commit lands', async () => {
  const p = await linked({ 'main.tex': MAIN }, { 'main.tex': MAIN, 'moving.tex': 'First.\n' });
  const pinned = gh.head(p.repo, 'main')!;
  let moved = '';
  const out = await run(p, {
    progress: async () => {
      moved ||= gh.commit(p.repo, 'main', { 'moving.tex': 'Second.\n', 'late.tex': 'Late.\n' });
    },
  });
  expect(moved).not.toBe('');
  expect(gh.head(p.repo, 'main')).toBe(moved);
  expect(out.commit).toBe(pinned);
  expect(await mirrorFiles(p.mirror)).toEqual({ 'main.tex': MAIN, 'moving.tex': 'First.\n' });
  expect((await snapshots(p.mirror)).map((s) => s.commit_sha)).toEqual([pinned]);
  // The next pull brings the commit that arrived meanwhile.
  expect((await run(p)).commit).toBe(moved);
  expect(await mirrorFiles(p.mirror)).toEqual({
    'late.tex': 'Late.\n',
    'main.tex': MAIN,
    'moving.tex': 'Second.\n',
  });
});

test('GitHub asks to wait part way: the pull run again reads only what it had not', async () => {
  const p = await linked(
    { 'main.tex': MAIN },
    { 'main.tex': MAIN, 'w1.tex': 'wait one\n', 'w2.tex': 'wait two\n', 'w3.tex': 'wait three\n' },
  );
  let limited = false;
  const first = await requests(() =>
    run(p, {
      progress: async (at) => {
        if ((at as { reading: number }).reading === 3 && !limited) {
          limited = true;
          gh.rateLimit(1, 403, { 'retry-after': '90' }, 'You have exceeded a secondary rate limit');
        }
      },
    }).catch((e) => e),
  );
  expect(first.out).toBeInstanceOf(GitHubWait);
  expect(await snapshots(p.mirror)).toEqual([]);
  const second = await requests(() => run(p));
  expect(second.out.upToDate).toBe(false);
  // Four files in all: two were read before GitHub refused the third, and the second run asks
  // only for that one and the last.
  expect(blobGets(first.log)).toHaveLength(3);
  expect(blobGets(second.log)).toHaveLength(2);
  expect(Object.keys(await mirrorFiles(p.mirror))).toEqual([
    'main.tex',
    'w1.tex',
    'w2.tex',
    'w3.tex',
  ]);
});

test('a folder link sees only its folder, and strips it', async () => {
  const p = await linked(
    { 'main.tex': MAIN },
    {
      'paper/main.tex': MAIN,
      'paper/sections/intro.tex': 'Intro.\n',
      'code/run.py': 'print(1)\n',
      'README.md': '# Code and paper\n',
      // A clash outside the folder is not the paper's business.
      'code/A.tex': 'a',
      'code/a.tex': 'b',
    },
    'paper',
  );
  const { out, log } = await requests(() => run(p));
  expect(out.leftOut).toEqual([]);
  expect(blobGets(log)).toHaveLength(2);
  expect(await mirrorFiles(p.mirror)).toEqual({
    'main.tex': MAIN,
    'sections/intro.tex': 'Intro.\n',
  });
});

test('an empty repository and a missing branch are refused in plain words', async () => {
  const empty = await linked({ 'main.tex': MAIN }, undefined);
  expect(await message(run(empty))).toBe('This repository is empty. Add a README on GitHub first.');
  const p = await linked({ 'main.tex': MAIN }, { 'main.tex': MAIN });
  await t.pool.query("update github_links set branch = 'draft/v2' where project_id = $1", [p.id]);
  const link = (await linkOf(t.pool, p.id))!;
  expect(await message(run({ link, seen: p.seen }))).toBe(
    `${p.repo} has no branch named draft/v2.`,
  );
});

test('first pull against the paper: a different file is a conflict, and the paper’s own files are kept', async () => {
  const p = await linked(
    { 'main.tex': MAIN, 'body.tex': BODY, 'mine.tex': 'Only in the paper.\n' },
    { 'main.tex': MAIN, 'body.tex': 'Alpha one, from GitHub.\n\nBeta two.\n' },
  );
  await run(p);
  expect(await statuses(p.id, p.mirror)).toEqual({
    'body.tex': 'conflict',
    'main.tex': 'unchanged',
    'mine.tex': 'kept',
  });
});

test('discarding a waiting pull puts the mirror back, and the commit can be pulled again', async () => {
  const p = await linked({ 'main.tex': MAIN }, { 'main.tex': MAIN });
  await run(p);
  await merge(p.id, p.mirror);
  const c2 = gh.commit(p.repo, 'main', { 'new.tex': 'New.\n', 'main.tex': null });
  await run(p);
  expect(await mirrorFiles(p.mirror)).toEqual({ 'new.tex': 'New.\n' });
  expect(await code(discardPull(t.pool, store, viewer.id, p.id))).toBe('permission_denied');
  await discardPull(t.pool, store, editor.id, p.id);
  expect(await mirrorFiles(p.mirror)).toEqual({ 'main.tex': MAIN });
  expect(await waitingPull(t.pool, p.link)).toBe(null);
  expect((await snapshots(p.mirror)).map((s) => s.commit_sha)).toHaveLength(2);
  // Nothing of the discarded pull can be merged, and there is nothing more to discard.
  expect(await code(planMerge(t.pool, store, owner.id, p.id, p.mirror))).toBe('conflict');
  expect(await code(discardPull(t.pool, store, owner.id, p.id))).toBe('conflict');
  // Pulled again, it is read from what was kept, and waits again.
  const again = await requests(() => run(p));
  expect(blobGets(again.log)).toEqual([]);
  expect(again.out).toMatchObject({ commit: c2, upToDate: false });
  expect(await statuses(p.id, p.mirror)).toEqual({ 'main.tex': 'removed', 'new.tex': 'added' });
});
