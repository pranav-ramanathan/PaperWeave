// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// GitHub here is the fake (fake.ts): nothing reaches the real one.
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { writeZip } from '../archive.ts';
import { blobStore } from '../blobs.ts';
import { approveDataset, datasetProposal } from '../data.ts';
import { transaction } from '../db.ts';
import { deleteFile, fileMeta, replaceFile } from '../files.ts';
import { importZip } from '../import.ts';
import { applyMerge } from '../merge-apply.ts';
import { planMerge } from '../merge.ts';
import { blob } from '../revisions.ts';
import { TEST_ENV, testDb } from '../testing.ts';
import { type GithubLink, linkOf } from './access.ts';
import { authorizeUrl, exchangeCode, githubApi, type Repo } from './api.ts';
import { type FakeFile, type FakeGitHub, fakeGitHub, gitHash } from './fake.ts';
import { ghClient, type GhUrls, GitHubError } from './fetch.ts';
import { createMirror } from './mirror.ts';
import { discardPull, pull, type SyncContext, syncedCommit, waitingPull } from './pull.ts';
import { push, PUSHED_FROM, pushMessage, type PushResult } from './push.ts';

const store = blobStore(TEST_ENV);
const MAIN = '\\documentclass{article}\n\\begin{document}\n\\input{body}\n\\end{document}\n';
const BODY = 'Alpha one.\n\nBeta two.\n';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x01]),
  randomBytes(64),
]);
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let urls: GhUrls;
let owner: { id: string; email: string };
let ana: number;
let installation: number;
let api: ReturnType<typeof githubApi>;
let seq = 0;

beforeAll(async () => {
  t = await testDb();
  gh = await fakeGitHub();
  urls = { api: gh.url, web: gh.url };
  owner = await t.signIn('quillfeather@example.org', 'Quill Feather');
  ana = gh.addUser('ana-gh', 'Ana Example');
  installation = gh.addInstallation('ana-gh');
  api = await signedIn();
});
beforeEach(() => {
  gh.inline = (content) => content;
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

/** GitHub as Ana. The second between two writes is not waited out here (fetch.test.ts holds it). */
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
  let now = 0;
  const clock = { now: () => now, sleep: async (ms: number) => void (now += ms) };
  const client = ghClient({ urls, maxWaitMs: 0, clock });
  const token = await exchangeCode(client, urls, {
    clientId: gh.clientId,
    clientSecret: gh.clientSecret,
    code: new URL(res.headers.get('location')!).searchParams.get('code')!,
    verifier,
    redirectUri,
  });
  return githubApi(client, token);
}

const message = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: Error) => e.message,
  );

type Linked = { id: string; repo: string; link: GithubLink; mirror: string; seen: Repo };

/**
 * A paper of `paper`, linked to a new repository that holds the same files plus `more`, pulled and
 * merged: the paper is in step with the repository's one commit.
 */
async function inStep(
  paper: Record<string, string | Buffer>,
  more: Record<string, FakeFile> = {},
  folder = '',
): Promise<Linked> {
  const zip = await writeZip(
    Object.entries(paper).map(([path, bytes]) => ({ path, bytes: Buffer.from(bytes) })),
  );
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const id = project.id as string;
  const repo = `ana-gh/paper-${seq}`;
  const prefix = folder ? `${folder}/` : '';
  const repoId = gh.addRepo({
    repo,
    installation,
    access: { [ana]: 'admin' },
    files: {
      ...Object.fromEntries(Object.entries(paper).map(([p, b]) => [prefix + p, Buffer.from(b)])),
      ...more,
    },
  });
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
  const p = { id, repo, link, mirror: link.mirror_id, seen: await api.repo(repo) };
  await pull(ctx(), p.link, p.seen);
  await merge(p);
  expect(await syncedCommit(t.pool, link)).toBe(gh.head(repo, 'main'));
  return p;
}

async function merge(p: Linked) {
  const plan = await planMerge(t.pool, store, owner.id, p.id, p.mirror);
  await applyMerge(
    t.pool,
    store,
    owner.id,
    p.id,
    p.mirror,
    { target: plan.target.revision, source: plan.source.revision, base: plan.base.revision },
    {},
  );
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

/** A push job's row, as the web app and the runner leave it when the handler starts. */
async function job(p: Linked) {
  // One job under way per paper: the one before has ended.
  await t.pool.query(
    "update github_jobs set state = 'failed' where project_id = $1 and state = 'running'",
    [p.id],
  );
  return (
    await t.pool.query(
      `insert into github_jobs (project_id, kind, state, requested_by, state_hash)
       values ($1, 'push', 'running', $2, $3) returning id`,
      [p.id, owner.id, randomBytes(16).toString('hex')],
    )
  ).rows[0].id as string;
}
const ME = { id: 0, login: 'ana-gh', name: 'Ana Example' as string | null };
async function run(
  p: Linked,
  more: Partial<SyncContext> = {},
  o: { id?: string; me?: typeof ME } = {},
) {
  return push(ctx(more), p.link, p.seen, {
    id: o.id ?? (await job(p)),
    message: 'Tighten the introduction',
    me: o.me ?? { ...ME, id: ana },
  });
}

/** Requests the fake got while `fn` ran. */
async function requests<T>(fn: () => Promise<T>) {
  const from = gh.log.length;
  const out = await fn();
  const all = gh.log.slice(from);
  return {
    out,
    all,
    log: all.map((r) => `${r.method} ${r.path.replace(/[0-9a-f]{40}/g, '<sha>').split('?')[0]}`),
    writes: all.filter((r) => r.method !== 'GET'),
  };
}
const put = (p: Linked, path: string, bytes: string | Buffer) =>
  replaceFile(t.pool, store, owner.id, p.id, path, Buffer.from(bytes));
const remove = async (p: Linked, path: string) =>
  deleteFile(
    t.pool,
    store,
    owner.id,
    p.id,
    (await t.pool.query('select id from files where project_id = $1 and path = $2', [p.id, path]))
      .rows[0].id,
  );
/** A file put in the paper past the rules a new file meets, as a paper made before them may hold. */
async function plant(p: Linked, path: string, bytes: string) {
  const meta = fileMeta(path, Buffer.from(bytes));
  await t.pool.query(
    `insert into files (project_id, path, digest, size, eol, bom, readonly_reason)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      p.id,
      path,
      await store.put(Buffer.from(bytes)),
      bytes.length,
      meta.eol,
      meta.bom,
      meta.readonly,
    ],
  );
}
/** The paper's files at its revision `number`, path to bytes. */
async function revisionFiles(p: Linked, number: number) {
  const { rows } = await t.pool.query(
    `select rf.path, rf.digest from revision_files rf join revisions r on r.id = rf.revision_id
     where r.project_id = $1 and r.number = $2`,
    [p.id, number],
  );
  const out = new Map<string, Buffer>();
  for (const r of rows) out.set(r.path, Buffer.from(await blob(store, r.digest)));
  return out;
}
const remoteFiles = (p: Linked) =>
  new Map(
    [...gh.files(gh.head(p.repo, 'main')!)].map(([path, bytes]) => [path, Buffer.from(bytes)]),
  );

test('a push sends what changed as one commit on top, and the paper is in step with it', async () => {
  const p = await inStep({ 'main.tex': MAIN, 'body.tex': BODY, 'old.tex': 'Going.\n' });
  const first = gh.head(p.repo, 'main')!;
  await put(p, 'body.tex', 'Alpha one, sharper.\n\nBeta two.\n');
  await put(p, 'sections/new.tex', 'A new section.\n');
  await remove(p, 'old.tex');
  progress.length = 0;
  const { out, log } = await requests(() => run(p));
  const head = gh.head(p.repo, 'main')!;
  expect(out).toEqual({
    commit: head,
    revision: out.revision,
    pushed: 2,
    deleted: 1,
    notPushed: [],
  });
  expect(log).toEqual([
    'GET /repos/ana-gh/paper-1/git/ref/heads/main',
    'GET /repos/ana-gh/paper-1/git/commits/<sha>',
    'GET /repos/ana-gh/paper-1/git/trees/<sha>',
    'POST /repos/ana-gh/paper-1/git/trees',
    'GET /repos/ana-gh/paper-1/git/trees/<sha>',
    'POST /repos/ana-gh/paper-1/git/commits',
    'PATCH /repos/ana-gh/paper-1/git/refs/heads/main',
  ]);
  expect(progress).toEqual([{ sending: 1, of: 2 }, { sending: 2, of: 2 }, { checking: true }]);
  const commit = gh.commitOf(head)!;
  expect(commit.parents).toEqual([first]);
  expect(commit.message).toBe(`Tighten the introduction\n\n${PUSHED_FROM}`);
  const there = remoteFiles(p);
  expect([...there.keys()].sort()).toEqual(['body.tex', 'main.tex', 'sections/new.tex']);
  expect(there.get('body.tex')!.toString()).toBe('Alpha one, sharper.\n\nBeta two.\n');
  // In step: the mirror's base is the push's snapshot, nothing waits, and the merge has nothing.
  expect(await syncedCommit(t.pool, p.link)).toBe(head);
  expect(await waitingPull(t.pool, p.link)).toBeNull();
  const snapshot = (
    await t.pool.query(
      `select s.direction, s.by from github_snapshots s join projects m on m.base_revision_id = s.revision_id
       where m.id = $1`,
      [p.mirror],
    )
  ).rows[0];
  expect(snapshot).toEqual({ direction: 'push', by: owner.id });
  // A pull right after finds nothing new, and pushing again has nothing to send.
  expect((await pull(ctx(), p.link, p.seen)).upToDate).toBe(true);
  const again = await requests(() => run(p));
  expect(again.out).toMatchObject({ nothing: true, commit: head, pushed: 0, deleted: 0 });
  expect(again.writes).toEqual([]);
});

test('a PNG, CRLF, a BOM and Latin-1 arrive byte for byte, with Git’s own ids', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  const files: Record<string, Buffer> = {
    'fig.png': PNG,
    'crlf.tex': Buffer.from('One.\r\nTwo.\r\n'),
    'bom.tex': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Marked.\n')]),
    'latin.tex': Buffer.from('caf\xe9 na\xefve\n', 'latin1'),
  };
  for (const [path, bytes] of Object.entries(files)) await put(p, path, bytes);
  const { out, log } = await requests(() => run(p));
  expect(out.pushed).toBe(4);
  const mine = await revisionFiles(p, out.revision);
  const there = remoteFiles(p);
  const tree = await api.tree(p.repo, gh.commitOf(out.commit)!.tree);
  for (const path of Object.keys(files)) {
    expect(Buffer.compare(there.get(path)!, mine.get(path)!), path).toBe(0);
    expect(tree.tree.find((e) => e.path === path)!.sha, path).toBe(
      gitHash('blob', mine.get(path)!),
    );
  }
  // The paper kept each as it was given, so GitHub has the original bytes.
  expect(Buffer.compare(there.get('fig.png')!, PNG)).toBe(0);
  expect(there.get('crlf.tex')!.toString('latin1')).toContain('\r\n');
  expect([...there.get('bom.tex')!.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  // What is not UTF-8 text went as a blob of its own.
  expect(log.filter((l) => l.endsWith('/git/blobs')).length).toBeGreaterThanOrEqual(1);
});

test('text GitHub stores differently from how it was sent is sent again as bytes', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await put(p, 'crlf.tex', 'One.\r\nTwo.\r\n');
  await put(p, 'plain.tex', 'Plain.\n');
  // As a server that normalises line endings of text handed to it inline would.
  gh.inline = (content) => content.replace(/\r\n/g, '\n');
  const { out, log } = await requests(() => run(p));
  const mine = await revisionFiles(p, out.revision);
  expect(mine.get('crlf.tex')!.toString()).toBe('One.\r\nTwo.\r\n');
  expect(Buffer.compare(remoteFiles(p).get('crlf.tex')!, mine.get('crlf.tex')!)).toBe(0);
  expect(log.filter((l) => l.endsWith('/git/blobs'))).toHaveLength(1);
  expect(log.filter((l) => l.endsWith('/git/trees') && l.startsWith('POST'))).toHaveLength(2);
});

test('if anything else in the tree GitHub built differs, the push stops before any commit', async () => {
  const p = await inStep({ 'main.tex': MAIN }, { Makefile: 'all:\n' });
  const first = gh.head(p.repo, 'main');
  await put(p, 'a.tex', 'One.\n');
  // The tree read back has a file that was not sent changed: not what was asked for.
  let reads = 0;
  const odd = {
    ...api,
    tree: async (...args: Parameters<typeof api.tree>) => {
      const tree = await api.tree(...args);
      if (++reads < 2) return tree;
      return {
        ...tree,
        tree: tree.tree.map((e) => (e.path === 'Makefile' ? { ...e, sha: 'b'.repeat(40) } : e)),
      };
    },
  };
  const { out, log } = await requests(() => message(run(p, { api: odd })));
  expect(out).toBe(
    'GitHub did not store the files as they were sent. Nothing was written. Try again.',
  );
  expect(log.some((l) => l.includes('/git/commits') && l.startsWith('POST'))).toBe(false);
  expect(log.some((l) => l.startsWith('PATCH'))).toBe(false);
  expect(gh.head(p.repo, 'main')).toBe(first);
});

test('a file GitHub marks executable stays so', async () => {
  const p = await inStep({ 'main.tex': MAIN }, { 'build.tex': { mode: '100755', content: 'x\n' } });
  await pull(ctx(), p.link, p.seen).then(
    () => undefined,
    () => undefined,
  );
  // build.tex is on GitHub and in the paper (the first pull brought it); now the paper changes it.
  await put(p, 'build.tex', 'y\n');
  const { out } = await requests(() => run(p));
  const tree = await api.tree(p.repo, gh.commitOf(out.commit)!.tree);
  expect(tree.tree.find((e) => e.path === 'build.tex')).toMatchObject({
    mode: '100755',
    sha: gitHash('blob', Buffer.from('y\n')),
  });
  expect(tree.tree.find((e) => e.path === 'main.tex')!.mode).toBe('100644');
});

test('what is not the paper’s on GitHub is untouched: .gitignore, Makefile, a link, a submodule', async () => {
  const others: Record<string, FakeFile> = {
    '.gitignore': '*.aux\n',
    Makefile: 'all:\n\tlatexmk\n',
    '.github/workflows/build.yml': 'on: push\n',
    'link.tex': { mode: '120000', content: 'main.tex' },
    vendor: { mode: '160000', sha: 'a'.repeat(40) },
    'pic.svg': '<svg/>',
  };
  const p = await inStep({ 'main.tex': MAIN, 'body.tex': BODY }, others);
  const before = await api.tree(p.repo, gh.commitOf(gh.head(p.repo, 'main')!)!.tree);
  await put(p, 'body.tex', 'Changed.\n');
  const { out, all } = await requests(() => run(p));
  expect(out).toMatchObject({ pushed: 1, deleted: 0 });
  const after = await api.tree(p.repo, gh.commitOf(out.commit)!.tree);
  const entry = (tree: typeof after, path: string) => tree.tree.find((e) => e.path === path);
  for (const path of Object.keys(others))
    expect(entry(after, path), path).toEqual(entry(before, path));
  // Only body.tex was named in what was sent.
  const sent = all.filter((r) => r.method === 'POST' && r.path.endsWith('/git/trees'));
  expect(sent.flatMap((r) => JSON.parse(r.body).tree.map((e: { path: string }) => e.path))).toEqual(
    ['body.tex'],
  );
});

test('held data is never sent or deleted, and a workflow file in the paper is listed as not pushed', async () => {
  const CSV = 'day,ms\n1,10\n';
  const p = await inStep({ 'main.tex': MAIN, 'data.csv': CSV });
  // The paper holds its data back, after GitHub already has a copy.
  const fileId = (
    await t.pool.query("select id from files where project_id = $1 and path = 'data.csv'", [p.id])
  ).rows[0].id;
  const proposal = await datasetProposal(t.pool, store, owner.id, p.id, fileId);
  await approveDataset(t.pool, store, owner.id, p.id, fileId, {
    version: proposal.version,
    columns: proposal.guess.columns,
    missing: [''],
    exported: false,
  });
  await plant(p, '.github/workflows/x.yml', 'on: push\n');
  await plant(p, 'fig.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  await put(p, 'main.tex', MAIN + '% touched\n');
  const { out, all } = await requests(() => run(p));
  expect(out.pushed).toBe(1);
  expect(out.deleted).toBe(0);
  expect(out.notPushed.map((n) => n.path).sort()).toEqual(['.github/workflows/x.yml', 'fig.svg']);
  expect(out.notPushed.every((n) => n.reason.length > 0)).toBe(true);
  const there = remoteFiles(p);
  expect(there.get('data.csv')!.toString()).toBe(CSV);
  expect(there.has('.github/workflows/x.yml')).toBe(false);
  expect(there.has('fig.svg')).toBe(false);
  const bodies = all.map((r) => r.body).join('\n');
  expect(bodies).not.toContain('data.csv');
  expect(bodies).not.toContain('workflows');
  // Held data changed in the paper is still not sent.
  await put(p, 'data.csv', 'day,ms\n1,10\n2,99\n');
  const second = await requests(() => run(p));
  expect(second.out).toMatchObject({ nothing: true });
  expect(second.writes).toEqual([]);
  expect(remoteFiles(p).get('data.csv')!.toString()).toBe(CSV);
});

test('a file the paper never managed is never deleted on GitHub', async () => {
  // GitHub has a Makefile and a picture the import leaves out; the paper has neither.
  const p = await inStep(
    { 'main.tex': MAIN, 'body.tex': BODY },
    {
      Makefile: 'all:\n',
      'pic.svg': '<svg/>',
      'paper/unrelated.tex': 'Elsewhere.\n',
    },
  );
  await remove(p, 'body.tex');
  const { out, all } = await requests(() => run(p));
  expect(out).toMatchObject({ pushed: 0, deleted: 1 });
  const sent = all.filter((r) => r.method === 'POST' && r.path.endsWith('/git/trees'));
  expect(JSON.parse(sent[0].body).tree).toEqual([
    { path: 'body.tex', mode: '100644', type: 'blob', sha: null },
  ]);
  expect([...remoteFiles(p).keys()].sort()).toEqual([
    'Makefile',
    'main.tex',
    'paper/unrelated.tex',
    'pic.svg',
  ]);
});

test('a folder link writes and deletes only inside its folder', async () => {
  const p = await inStep(
    { 'main.tex': MAIN, 'old.tex': 'x\n' },
    { 'ABOUT.md': 'Code.\n', 'main.tex': 'root\n' },
    'paper',
  );
  await put(p, 'main.tex', MAIN + '% more\n');
  await remove(p, 'old.tex');
  const { out } = await requests(() => run(p));
  expect(out).toMatchObject({ pushed: 1, deleted: 1 });
  const there = remoteFiles(p);
  expect([...there.keys()].sort()).toEqual(['ABOUT.md', 'main.tex', 'paper/main.tex']);
  expect(there.get('main.tex')!.toString()).toBe('root\n');
  expect(there.get('paper/main.tex')!.toString()).toBe(MAIN + '% more\n');
});

test('what is typed during a push is not in it: the commit is the frozen revision', async () => {
  const p = await inStep({ 'main.tex': MAIN, 'body.tex': BODY });
  await put(p, 'body.tex', 'Frozen text.\n');
  let typed = false;
  const { out } = await requests(() =>
    run(p, {
      progress: async () => {
        if (typed) return;
        typed = true;
        await put(p, 'body.tex', 'Typed while pushing.\n');
        await put(p, 'late.tex', 'Too late.\n');
      },
    }),
  );
  expect(typed).toBe(true);
  const there = remoteFiles(p);
  expect(there.get('body.tex')!.toString()).toBe('Frozen text.\n');
  expect(there.has('late.tex')).toBe(false);
  const mine = await revisionFiles(p, out.revision);
  expect(mine.get('body.tex')!.toString()).toBe('Frozen text.\n');
  // The next push sends what was typed.
  const next = await run(p);
  expect(next.pushed).toBe(2);
  expect(remoteFiles(p).get('body.tex')!.toString()).toBe('Typed while pushing.\n');
});

test('GitHub has changes the paper lacks: "Pull first", and no request that writes', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  const theirs = gh.commit(p.repo, 'main', { 'theirs.tex': 'Theirs.\n' });
  await put(p, 'mine.tex', 'Mine.\n');
  const refused = await requests(() => message(run(p)));
  expect(refused.out).toBe('GitHub has changes this paper does not have. Pull first.');
  expect(refused.writes).toEqual([]);
  // Pulled but not merged: still refused, and still nothing written.
  await pull(ctx(), p.link, p.seen);
  const waiting = await requests(() => message(run(p)));
  expect(waiting.out).toBe(
    'Changes from GitHub are waiting to be merged. Review or discard them, then push.',
  );
  expect(waiting.writes).toEqual([]);
  await merge(p);
  const { out } = await requests(() => run(p));
  expect(gh.commitOf(out.commit)!.parents).toEqual([theirs]);
  expect([...remoteFiles(p).keys()].sort()).toEqual(['main.tex', 'mine.tex', 'theirs.tex']);
});

test('a paper linked but never merged is not in step, and cannot push', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await t.pool.query(
    `update projects set base_revision_id =
       (select id from revisions where project_id = $1 order by number limit 1) where id = $1`,
    [p.mirror],
  );
  await discardPull(t.pool, store, owner.id, p.id);
  const refused = await requests(() => message(run(p)));
  expect(refused.out).toBe('This paper is not yet in step with GitHub. Pull first.');
  expect(refused.writes).toEqual([]);
});

test('the branch moves just before it is updated: 422, "Pull first", and the branch is not ours', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await put(p, 'mine.tex', 'Mine.\n');
  let theirs = '';
  const { out, all } = await requests(() =>
    message(
      run(p, {
        progress: async (at) => {
          // After everything was sent and before the commit: someone else pushes.
          if ((at as { checking?: boolean }).checking)
            theirs = gh.commit(p.repo, 'main', { 'theirs.tex': 'Theirs.\n' });
        },
      }),
    ),
  );
  expect(out).toBe('GitHub changed while pushing. Nothing was written. Pull first.');
  expect(all.at(-2)).toMatchObject({ method: 'PATCH', status: 422 });
  expect(gh.head(p.repo, 'main')).toBe(theirs);
  expect(remoteFiles(p).has('mine.tex')).toBe(false);
  // Nothing was recorded as synced: the paper is still in step with the commit before.
  expect(await syncedCommit(t.pool, p.link)).toBe(gh.commitOf(theirs)!.parents[0]);
});

test('a protected branch is refused in plain words', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  const first = gh.head(p.repo, 'main');
  gh.protect(p.repo, 'main');
  await put(p, 'mine.tex', 'Mine.\n');
  expect(await message(run(p))).toBe('GitHub does not allow pushing straight to `main` here.');
  expect(gh.head(p.repo, 'main')).toBe(first);
});

test('a push that stopped after moving the branch is finished from the commit it wrote down', async () => {
  const p = await inStep({ 'main.tex': MAIN, 'body.tex': BODY });
  await put(p, 'body.tex', 'Pushed, then the process died.\n');
  const id = await job(p);
  // The branch moves, and then nothing more happens.
  const dying = {
    ...api,
    updateRef: async (...args: Parameters<typeof api.updateRef>) => {
      await api.updateRef(...args);
      throw new Error('the process stopped');
    },
  };
  expect(await message(run(p, { api: dying }, { id }))).toBe('the process stopped');
  const head = gh.head(p.repo, 'main')!;
  const row = (await t.pool.query('select commit_pending from github_jobs where id = $1', [id]))
    .rows[0];
  expect(row.commit_pending).toBe(head);
  expect(await syncedCommit(t.pool, p.link)).not.toBe(head);
  // The same job, run again: it finds its commit on the branch and only records it.
  const again = await requests(() => run(p, {}, { id }));
  expect(again.writes).toEqual([]);
  expect(again.out).toMatchObject({ commit: head, pushed: 1, deleted: 0 });
  expect(await syncedCommit(t.pool, p.link)).toBe(head);
  expect((await pull(ctx(), p.link, p.seen)).upToDate).toBe(true);
});

test('an abandoned push is finished by the next pull or push, by anyone', async () => {
  for (const next of ['pull', 'push'] as const) {
    const p = await inStep({ 'main.tex': MAIN, 'body.tex': BODY });
    await put(p, 'body.tex', `Pushed and abandoned, then a ${next}.\n`);
    const dying = {
      ...api,
      updateRef: async (...args: Parameters<typeof api.updateRef>) => {
        await api.updateRef(...args);
        throw new Error('the process stopped');
      },
    };
    await message(run(p, { api: dying }));
    const head = gh.head(p.repo, 'main')!;
    if (next === 'pull') {
      const { out, log } = await requests(() => pull(ctx(), p.link, p.seen));
      // The paper's own commit does not come back as changes from GitHub.
      expect(out).toMatchObject({ upToDate: true, merge: null, commit: head });
      expect(log.filter((l) => l.includes('/git/blobs/'))).toEqual([]);
    } else {
      await put(p, 'more.tex', 'More.\n');
      const { out } = await requests(() => run(p));
      expect(gh.commitOf(out.commit)!.parents).toEqual([head]);
      expect(out.pushed).toBe(1);
    }
    expect(await syncedCommit(t.pool, p.link)).toBe(gh.head(p.repo, 'main'));
    expect(await waitingPull(t.pool, p.link)).toBeNull();
  }
});

test('a push run again before the branch moved uses the commit it already made', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await put(p, 'a.tex', 'A.\n');
  const id = await job(p);
  const stalled = {
    ...api,
    updateRef: async () => {
      throw new Error('asked to wait');
    },
  };
  expect(await message(run(p, { api: stalled }, { id }))).toBe('asked to wait');
  const made = (await t.pool.query('select commit_pending from github_jobs where id = $1', [id]))
    .rows[0].commit_pending;
  // The paper changes meanwhile; the job is still the push of what it froze.
  await put(p, 'a.tex', 'A, later.\n');
  const { out, log } = await requests(() => run(p, {}, { id }));
  expect(out.commit).toBe(made);
  expect(log.filter((l) => l.startsWith('POST'))).toEqual([]);
  expect(remoteFiles(p).get('a.tex')!.toString()).toBe('A.\n');
});

test('the commit carries the GitHub name and noreply address, never anything of PaperWeave’s', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await put(p, 'a.tex', 'A.\n');
  const first = await requests(() => run(p));
  const person = { name: 'Ana Example', email: `${ana}+ana-gh@users.noreply.github.com` };
  expect(gh.commitOf(first.out.commit)).toMatchObject({
    author: person,
    committer: person,
  });
  // No name at GitHub: the login, not a name made from an email address.
  await put(p, 'a.tex', 'A again.\n');
  const second = await requests(() => run(p, {}, { me: { id: ana, login: 'ana-gh', name: null } }));
  expect(gh.commitOf(second.out.commit)!.author).toMatchObject({
    name: 'ana-gh',
    email: `${ana}+ana-gh@users.noreply.github.com`,
  });
  await put(p, 'a.tex', 'A once more.\n');
  const third = await requests(() => run(p, {}, { me: { id: ana, login: 'ana-gh', name: '  ' } }));
  expect(gh.commitOf(third.out.commit)!.author.name).toBe('ana-gh');
  const said = [...first.all, ...second.all, ...third.all].map((r) => r.body + r.path).join('\n');
  expect(owner.email).toBe('quillfeather@example.org');
  for (const secret of [owner.email, 'quillfeather', 'Quill Feather', 'Quill', owner.id])
    expect(said.includes(secret), secret).toBe(false);
});

test('the message is the person’s own, one to 500 characters', () => {
  expect(pushMessage('  Fix typo \n')).toBe('Fix typo');
  expect(() => pushMessage('')).toThrow('the commit needs a message');
  expect(() => pushMessage('   ')).toThrow('the commit needs a message');
  expect(() => pushMessage(undefined)).toThrow('the commit needs a message');
  expect(() => pushMessage('x'.repeat(501))).toThrow('at most 500 characters');
  expect(pushMessage('x'.repeat(500))).toHaveLength(500);
});

test('more files than one request holds are sent as trees built one on the other', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  for (let i = 0; i < 205; i++)
    await t.pool.query(
      `insert into files (project_id, path, digest, size, eol, bom)
       values ($1, $2, $3, $4, 'lf', false)`,
      [
        p.id,
        `s/${String(i).padStart(3, '0')}.tex`,
        await store.put(Buffer.from(`Part ${i}.\n`)),
        `Part ${i}.\n`.length,
      ],
    );
  const { out, log } = await requests(() => run(p));
  expect(out.pushed).toBe(205);
  expect(log.filter((l) => l === `POST /repos/${p.repo}/git/trees`)).toHaveLength(3);
  expect(log.filter((l) => l.endsWith('/git/commits') && l.startsWith('POST'))).toHaveLength(1);
  const there = remoteFiles(p);
  expect(there.size).toBe(206);
  expect(there.get('s/204.tex')!.toString()).toBe('Part 204.\n');
  const result: PushResult = out;
  expect(result.notPushed).toEqual([]);
});

test('a Git LFS pointer the pull left in the repository is still there after two pushes', async () => {
  const pointer =
    'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'a'.repeat(64) + '\nsize 12345\n';
  const p = await inStep({ 'main.tex': MAIN }, { 'big.png': pointer });
  await put(p, 'main.tex', MAIN + '% one\n');
  expect(await run(p)).toMatchObject({ pushed: 1, deleted: 0 });
  await put(p, 'main.tex', MAIN + '% two\n');
  expect(await run(p)).toMatchObject({ pushed: 1, deleted: 0 });
  await put(p, 'main.tex', MAIN + '% three\n');
  expect(await run(p)).toMatchObject({ pushed: 1, deleted: 0 });
  expect(remoteFiles(p).get('big.png')!.toString()).toBe(pointer);
});

test('one job run twice at once makes one commit on the branch, and both runs say which', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  const first = gh.head(p.repo, 'main')!;
  await put(p, 'a.tex', 'A.\n');
  const id = await job(p);
  // The first run is about to make its commit when a second run of the same job does everything.
  let second: PushResult | undefined;
  const slow = {
    ...api,
    createCommit: async (...args: Parameters<typeof api.createCommit>) => {
      second ??= await run(p, {}, { id });
      // A commit of its own, not the second run's over again.
      return api.createCommit(args[0], { ...args[1], message: `${args[1].message}\n` });
    },
  };
  const out = await run(p, { api: slow }, { id });
  const head = gh.head(p.repo, 'main')!;
  expect(gh.commitOf(head)!.parents).toEqual([first]);
  expect(second!.commit).toBe(head);
  expect(out).toEqual(second);
  expect(await syncedCommit(t.pool, p.link)).toBe(head);
  expect((await pull(ctx(), p.link, p.seen)).upToDate).toBe(true);
});

test('a push run again after it finished says what it pushed, and writes nothing', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  await put(p, 'a.tex', 'A.\n');
  const id = await job(p);
  const out = await run(p, {}, { id });
  const again = await requests(() => run(p, {}, { id }));
  expect(again.writes).toEqual([]);
  expect(again.out).toEqual(out);
  expect(out).toMatchObject({ pushed: 1 });
});

test('a refusal that is not about the branch having moved does not say "Pull first"', async () => {
  const p = await inStep({ 'main.tex': MAIN });
  const first = gh.head(p.repo, 'main');
  await put(p, 'a.tex', 'A.\n');
  const refusing = {
    ...api,
    updateRef: async () => {
      throw new GitHubError(403, 'PATCH refused', 'Resource not accessible by integration');
    },
  };
  expect(await message(run(p, { api: refusing }))).toBe(
    'GitHub did not allow PaperWeave to update `main`. Nothing was written.',
  );
  expect(gh.head(p.repo, 'main')).toBe(first);
});
