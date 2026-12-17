// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// GitHub here is the fake (fake.ts): nothing reaches the real one.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeZip } from '../archive.ts';
import { blobStore } from '../blobs.ts';
import { importZip, listFiles } from '../import.ts';
import { TEST_ENV, testDb } from '../testing.ts';
import { deleteVersion, listVersions } from '../versions.ts';
import type { GithubLink } from './access.ts';
import { authorizeUrl, exchangeCode, githubApi, type Repo } from './api.ts';
import { type FakeGitHub, fakeGitHub } from './fake.ts';
import { ghClient } from './fetch.ts';
import { startJob } from './jobs.ts';
import { confirmPublic, githubStatus, link, linkParams, listRepos, unlink } from './link.ts';
import { landFiles } from './mirror.ts';
import type { PullResult, SyncContext } from './pull.ts';

const store = blobStore(TEST_ENV);
const ON = { VERSIONS: '1' };
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let owner: { id: string };
let editor: { id: string };
let viewer: { id: string };
let ana: number;
let bo: number;
let installation: number;
let seq = 0;

beforeAll(async () => {
  t = await testDb();
  gh = await fakeGitHub();
  owner = await t.signIn('owner@example.org', 'Ana');
  editor = await t.signIn('editor@example.org');
  viewer = await t.signIn('viewer@example.org');
  ana = gh.addUser('ana-gh', 'Ana Example');
  bo = gh.addUser('bo-gh');
  installation = gh.addInstallation('ana-gh');
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );
const message = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.message as string,
  );

/** GitHub as this person: a token got the way gitsync gets one. */
async function apiFor(user: number) {
  const urls = { api: gh.url, web: gh.url };
  const client = ghClient({ urls });
  const verifier = randomBytes(32).toString('base64url');
  const redirectUri = 'http://localhost:3000/api/github/callback';
  gh.signedIn = user;
  const res = await fetch(
    authorizeUrl(urls, {
      clientId: gh.clientId,
      redirectUri,
      state: 's',
      challenge: createHash('sha256').update(verifier).digest('base64url'),
    }),
    { redirect: 'manual' },
  );
  const token = await exchangeCode(client, urls, {
    clientId: gh.clientId,
    clientSecret: gh.clientSecret,
    code: new URL(res.headers.get('location')!).searchParams.get('code')!,
    verifier,
    redirectUri,
  });
  return githubApi(client, token);
}
const ctxFor = async (user: number, userId: string): Promise<SyncContext> => ({
  pool: t.pool,
  store,
  api: await apiFor(user),
  userId,
  progress: async () => {},
});

async function paper() {
  const zip = await writeZip([
    {
      path: 'main.tex',
      bytes: Buffer.from('\\documentclass{article}\\begin{document}Hi\\end{document}\n'),
    },
  ]);
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const id = project.id as string;
  await t.pool.query(
    `insert into project_members (project_id, user_id, role)
     values ($1, $2, 'editor'), ($1, $3, 'viewer')`,
    [id, editor.id, viewer.id],
  );
  return id;
}
function repo(name: string, more: Partial<Parameters<FakeGitHub['addRepo']>[0]> = {}) {
  return gh.addRepo({
    repo: `ana-gh/${name}`,
    installation,
    access: { [ana]: 'admin', [bo]: 'pull' },
    files: { 'main.tex': 'From GitHub.\n' },
    ...more,
  });
}

const commits: string[] = [];
/** The first pull as pull.ts will do it, reduced to what Link needs of it: a snapshot in the mirror. */
const firstPull =
  (userId: string) =>
  async (l: GithubLink, r: Repo): Promise<PullResult> => {
    const commit = gh.head(r.full_name, l.branch)!;
    const base = (
      await t.pool.query('select base_revision_id from projects where id = $1', [l.mirror_id])
    ).rows[0].base_revision_id as string;
    const leftOut = [{ path: 'link', reason: 'a symbolic link' }];
    await landFiles(
      t.pool,
      store,
      userId,
      l.mirror_id,
      [{ path: 'main.tex', digest: await store.put(Buffer.from('From GitHub.\n')) }],
      {
        from: base,
        name: `GitHub ${commit.slice(0, 7)}`,
        snapshot: { commit, tree: 'f'.repeat(40), direction: 'pull', leftOut },
      },
    );
    commits.push(commit);
    return {
      commit,
      upToDate: false,
      mirror: l.mirror_id,
      merge: `/projects/${l.project_id}/versions/${l.mirror_id}/merge`,
      leftOut,
    };
  };
const never = async (): Promise<PullResult> => {
  throw new Error('the first pull must not run');
};
const params = (repoId: number, more: object = {}) => ({
  installationId: installation,
  repoId,
  branch: 'main',
  folder: '',
  publicOk: false,
  ...more,
});
const linkRow = async (id: string) =>
  (await t.pool.query('select * from github_links where project_id = $1', [id])).rows[0];

test('the link form’s answers are checked', () => {
  const ok = { installationId: 1, repoId: 2, branch: 'main', folder: '', publicOk: false };
  expect(linkParams({ ...ok, branch: ' feature/x ', folder: '/docs/paper/', extra: 'no' })).toEqual(
    {
      ...ok,
      branch: 'feature/x',
      folder: 'docs/paper',
    },
  );
  expect(linkParams({ ...ok, publicOk: 'yes' }).publicOk).toBe(false);
  const bad = (p: object) => {
    try {
      linkParams({ ...ok, ...p });
      return 'ok';
    } catch (e) {
      return (e as { code: string }).code;
    }
  };
  for (const p of [
    { installationId: '1' },
    { repoId: 0 },
    { repoId: 1.5 },
    { branch: '' },
    { branch: 'a'.repeat(256) },
    { branch: 'a..b' },
    { branch: 'a b' },
    { branch: 'a\nb' },
    { branch: '/main' },
    { branch: 'x.lock' },
    { folder: '../up' },
    { folder: 'a/../b' },
    { folder: 'a//b' },
    { folder: './a' },
    { folder: 'a\\b' },
    { folder: 'café' },
    { folder: 7 },
  ])
    expect(bad(p), JSON.stringify(p)).toBe('invalid_input');
  expect(bad({ folder: 'café' })).toBe('ok');
});

test('only repositories the person can push to are offered', async () => {
  const mine = repo('offered');
  repo('private-notes', { access: { [bo]: 'admin' } });
  const asAna = await listRepos({ api: await apiFor(ana) });
  expect(asAna.login).toBe('ana-gh');
  expect(asAna.more).toBe(false);
  expect(asAna.repos).toContainEqual({
    installationId: installation,
    account: 'ana-gh',
    id: mine,
    fullName: 'ana-gh/offered',
    private: true,
    defaultBranch: 'main',
  });
  expect(asAna.repos.map((r) => r.fullName)).not.toContain('ana-gh/private-notes');
  // Bo can read `offered` and no more: push:false, so it is not offered.
  const asBo = await listRepos({ api: await apiFor(bo) });
  expect(asBo.repos.map((r) => r.fullName)).toEqual(['ana-gh/private-notes']);
  // Someone the App is installed for nowhere is offered nothing.
  expect((await listRepos({ api: await apiFor(gh.addUser('cy-gh')) })).repos).toEqual([]);
});

test('an editor or a viewer cannot link, and nor can a job be started for them', async () => {
  const id = await paper();
  const r = repo('roles');
  for (const who of [editor, viewer]) {
    expect(await code(link(await ctxFor(ana, who.id), id, params(r), never, ON))).toBe(
      'permission_denied',
    );
    const env = { ...TEST_ENV, GITHUB_SYNC: '1', GITHUB_APP_CLIENT_ID: gh.clientId, ...ON };
    expect(await code(startJob(t.pool, who.id, id, 'link', {}, env))).toBe('permission_denied');
    expect(await code(unlink(t.pool, who.id, id))).toBe('permission_denied');
    expect(await code(confirmPublic(t.pool, who.id, id))).toBe('permission_denied');
  }
  expect(await linkRow(id)).toBeUndefined();
});

test('with versions or GitHub sync off there is nothing to link', async () => {
  const id = await paper();
  const r = repo('off');
  expect(
    await code(link(await ctxFor(ana, owner.id), id, params(r), never, { VERSIONS: '0' })),
  ).toBe('not_found');
  const env = { ...TEST_ENV, GITHUB_APP_CLIENT_ID: gh.clientId };
  for (const off of [
    { GITHUB_SYNC: '0', ...ON },
    { GITHUB_SYNC: '1', VERSIONS: '0' },
  ])
    expect(await code(startJob(t.pool, owner.id, id, 'link', {}, { ...env, ...off }))).toBe(
      'not_found',
    );
  expect(await linkRow(id)).toBeUndefined();
});

test('what GitHub does not let the person do is refused, and nothing is written', async () => {
  const id = await paper();
  const r = repo('refusals');
  const ctx = await ctxFor(ana, owner.id);
  // An installation this token cannot see, and a repository that is not in the one named.
  const elsewhere = gh.addInstallation('other-org');
  const theirs = gh.addRepo({
    repo: 'other-org/secret',
    installation: elsewhere,
    access: { [bo]: 'admin' },
    files: { 'a.tex': 'x' },
  });
  expect(
    await message(link(ctx, id, params(theirs, { installationId: elsewhere }), never, ON)),
  ).toBe('Your GitHub account cannot reach that repository through the PaperWeave app.');
  expect(await code(link(ctx, id, params(theirs), never, ON))).toBe('permission_denied');
  // Read access is not write access.
  expect(await message(link(await ctxFor(bo, owner.id), id, params(r), never, ON))).toBe(
    'Your GitHub account cannot push to ana-gh/refusals.',
  );
  // An empty repository has no branch to link.
  const empty = repo('empty', { files: undefined });
  expect(await message(link(ctx, id, params(empty), never, ON))).toBe(
    'This repository is empty. Add a README on GitHub first.',
  );
  expect(await message(link(ctx, id, params(r, { branch: 'nope' }), never, ON))).toBe(
    'ana-gh/refusals has no branch named nope.',
  );
  expect(await linkRow(id)).toBeUndefined();
  expect(await listVersions(t.pool, owner.id, id)).toEqual([]);
  expect(gh.log.filter((x) => x.method !== 'GET' && x.path.startsWith('/repos/'))).toEqual([]);
});

test('a public repository needs the owner’s tick', async () => {
  const id = await paper();
  const r = repo('open', { private: false });
  const ctx = await ctxFor(ana, owner.id);
  expect(await message(link(ctx, id, params(r), never, ON))).toBe(
    'ana-gh/open is public. Everything pushed will be visible to anyone on the internet. Tick the box to link it.',
  );
  expect(await linkRow(id)).toBeUndefined();
  await link(ctx, id, params(r, { publicOk: true }), firstPull(owner.id), ON);
  expect(await linkRow(id)).toMatchObject({ repo_private: false, public_ok: true, state: 'ok' });
  // A tick on a private repository confirms nothing: it must be asked again if it turns public.
  const id2 = await paper();
  const r2 = repo('closed');
  await link(ctx, id2, params(r2, { publicOk: true }), firstPull(owner.id), ON);
  expect(await linkRow(id2)).toMatchObject({ repo_private: true, public_ok: false });
  await t.pool.query("update github_links set state = 'public_unconfirmed' where project_id = $1", [
    id2,
  ]);
  expect((await githubStatus(t.pool, viewer.id, id2)).linked && 'public_unconfirmed').toBe(
    'public_unconfirmed',
  );
  await confirmPublic(t.pool, owner.id, id2);
  expect(await linkRow(id2)).toMatchObject({ public_ok: true, state: 'ok' });
  expect(await code(confirmPublic(t.pool, owner.id, id2))).toBe('conflict');
});

test('linking writes the link and the hidden version, then pulls; the row holds no token or email', async () => {
  const id = await paper();
  const r = repo('linked');
  const ctx = await ctxFor(ana, owner.id);
  const token = gh.tokens().at(-1)!;
  const before = await listFiles(t.pool, owner.id, id);
  const result = await link(ctx, id, params(r, { folder: 'paper' }), firstPull(owner.id), ON);
  const row = await linkRow(id);
  expect(result).toEqual({
    commit: gh.head('ana-gh/linked', 'main'),
    upToDate: false,
    mirror: row.mirror_id,
    merge: `/projects/${id}/versions/${row.mirror_id}/merge`,
    leftOut: [{ path: 'link', reason: 'a symbolic link' }],
    repo: 'ana-gh/linked',
  });
  // Every column: only what the table names, and no secret or address in any of them.
  expect(Object.keys(row).sort()).toEqual(
    [
      'branch',
      'folder',
      'installation_id',
      'linked_at',
      'linked_by',
      'mirror_id',
      'project_id',
      'public_ok',
      'repo_id',
      'repo_name',
      'repo_private',
      'state',
    ].sort(),
  );
  expect(row).toMatchObject({
    project_id: id,
    installation_id: String(installation),
    repo_id: String(r),
    repo_name: 'ana-gh/linked',
    repo_private: true,
    public_ok: false,
    branch: 'main',
    folder: 'paper',
    state: 'ok',
    linked_by: owner.id,
  });
  const text = JSON.stringify(row);
  for (const secret of [token, gh.clientSecret, '@', 'example.org', 'ghu_', 'ghr_'])
    expect(text.includes(secret), secret).toBe(false);
  // The GitHub version is not one of the paper's versions, and the paper is as it was.
  expect(await listVersions(t.pool, owner.id, id)).toEqual([]);
  expect(await listFiles(t.pool, owner.id, id)).toEqual(before);
  // Linked to something else: refused. The same link again (the job going on after a wait): the pull.
  const other = repo('other');
  expect(await code(link(ctx, id, params(other), never, ON))).toBe('conflict');
  expect(await code(link(ctx, id, params(r, { folder: 'elsewhere' }), never, ON))).toBe('conflict');
  const again = await link(ctx, id, params(r, { folder: 'paper' }), async (l) => {
    expect(l.mirror_id).toBe(row.mirror_id);
    return { ...result, upToDate: true };
  });
  expect(again.upToDate).toBe(true);
  expect(
    (await t.pool.query('select 1 from github_links where project_id = $1', [id])).rowCount,
  ).toBe(1);
});

test('a first pull that fails leaves the paper linked, to pull again', async () => {
  const id = await paper();
  const r = repo('pull-fails');
  const failing = link(
    await ctxFor(ana, owner.id),
    id,
    params(r),
    async () => {
      throw new Error('GitHub went away');
    },
    ON,
  );
  await expect(failing).rejects.toThrow('GitHub went away');
  const status = await githubStatus(t.pool, owner.id, id);
  expect(status).toMatchObject({
    linked: true,
    repo: 'ana-gh/pull-fails',
    synced: null,
    waiting: null,
  });
});

test('the status: who sees what, the commit in step, and a pull that waits', async () => {
  const id = await paper();
  expect(await githubStatus(t.pool, owner.id, id)).toEqual({
    linked: false,
    canLink: true,
    canSync: true,
    job: null,
  });
  expect(await githubStatus(t.pool, editor.id, id)).toMatchObject({
    canLink: false,
    canSync: true,
  });
  expect(await githubStatus(t.pool, viewer.id, id)).toMatchObject({
    canLink: false,
    canSync: false,
  });
  const stranger = await t.signIn('stranger@example.org');
  expect(await code(githubStatus(t.pool, stranger.id, id))).toBe('not_found');

  const r = repo('status');
  const result = await link(await ctxFor(ana, owner.id), id, params(r), firstPull(owner.id), ON);
  const waiting = await githubStatus(t.pool, viewer.id, id);
  expect(waiting).toMatchObject({
    linked: true,
    repo: 'ana-gh/status',
    repoId: r,
    branch: 'main',
    folder: '',
    private: true,
    state: 'ok',
    synced: null,
    waiting: { commit: result.commit, direction: 'pull', by: 'Ana', merge: result.merge },
    leftOut: [{ path: 'link', reason: 'a symbolic link' }],
  });
  // Merged: the mirror's base is the snapshot (applyMerge moves it), and the paper is in step.
  await t.pool.query(
    `update projects set base_revision_id =
       (select revision_id from github_snapshots where project_id = $1) where id = $1`,
    [result.mirror],
  );
  const inStep = await githubStatus(t.pool, viewer.id, id);
  expect(inStep).toMatchObject({
    waiting: null,
    synced: { commit: result.commit, direction: 'pull', by: 'Ana' },
  });
  expect(Date.parse((inStep as { synced: { at: string } }).synced.at)).toBeGreaterThan(
    Date.now() - 60_000,
  );
  // A person with no name of their own is "Someone", never the start of their address.
  await t.pool.query('update github_snapshots set by = $2 where project_id = $1', [
    result.mirror,
    editor.id,
  ]);
  const named = (await t.pool.query('select name from "user" where id = $1', [editor.id])).rows[0];
  const shown = ((await githubStatus(t.pool, viewer.id, id)) as { synced: { by: string } }).synced
    .by;
  expect(shown).toBe(named.name?.trim() || 'Someone');
  expect(shown).not.toContain('editor');
  // The job under way is shown before one that ended later.
  await t.pool.query(
    `insert into github_jobs (project_id, kind, state, requested_by, state_hash, result, created_at)
     values ($1, 'pull', 'failed', $2, 'h1', '{"error":"Pull first."}', now()),
            ($1, 'push', 'running', $2, 'h2', null, now() - interval '1 minute'),
            ($1, 'pull', 'authorizing', $2, 'h3', null, now() + interval '1 minute')`,
    [id, owner.id],
  );
  expect((await githubStatus(t.pool, viewer.id, id)).job).toMatchObject({
    kind: 'push',
    state: 'running',
  });
  await t.pool.query("update github_jobs set state = 'done' where state_hash = 'h2'");
  expect((await githubStatus(t.pool, viewer.id, id)).job).toMatchObject({
    kind: 'pull',
    state: 'failed',
    result: { error: 'Pull first.' },
  });
});

test('unlink removes the link, the GitHub version and its snapshots, and leaves the paper and GitHub alone', async () => {
  const id = await paper();
  const r = repo('unlinked');
  const result = await link(await ctxFor(ana, owner.id), id, params(r), firstPull(owner.id), ON);
  const before = await listFiles(t.pool, owner.id, id);
  const revisions = async () =>
    (await t.pool.query('select count(*)::int as n from revisions where project_id = $1', [id]))
      .rows[0].n;
  const had = await revisions();
  const writes = () =>
    gh.log.filter((x) => x.method !== 'GET' && x.path.startsWith('/repos/')).length;
  const wrote = writes();
  const head = gh.head('ana-gh/unlinked', 'main');
  // While linked, the GitHub version cannot be deleted as a version.
  expect(await code(deleteVersion(t.pool, owner.id, result.mirror, 'GitHub'))).toBe(
    'invalid_input',
  );
  // Not while a job is under way.
  await t.pool.query(
    `insert into github_jobs (project_id, kind, state, requested_by, state_hash)
     values ($1, 'push', 'running', $2, 'live-unlink')`,
    [id, owner.id],
  );
  expect(await code(unlink(t.pool, owner.id, id))).toBe('conflict');
  expect(await linkRow(id)).toBeDefined();
  await t.pool.query("update github_jobs set state = 'done' where state_hash = 'live-unlink'");

  await unlink(t.pool, owner.id, id);
  expect(await linkRow(id)).toBeUndefined();
  const left = async (sql: string) => (await t.pool.query(sql, [result.mirror])).rowCount;
  expect(await left('select 1 from projects where id = $1')).toBe(0);
  expect(await left('select 1 from github_snapshots where project_id = $1')).toBe(0);
  expect(await left('select 1 from revisions where project_id = $1')).toBe(0);
  expect(await listFiles(t.pool, owner.id, id)).toEqual(before);
  expect(await revisions()).toBe(had);
  expect(writes()).toBe(wrote);
  expect(gh.head('ana-gh/unlinked', 'main')).toBe(head);
  expect(await githubStatus(t.pool, owner.id, id)).toMatchObject({ linked: false });
  expect(await code(unlink(t.pool, owner.id, id))).toBe('not_found');
  // Linked again: a new GitHub version, and another first pull.
  const again = await link(await ctxFor(ana, owner.id), id, params(r), firstPull(owner.id), ON);
  expect(again.mirror).not.toBe(result.mirror);
});
