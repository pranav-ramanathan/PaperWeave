// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// A push as gitsync runs it, from the browser's trip to the fake GitHub to the commit on the branch.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { writeZip } from '../../../packages/server/src/archive.ts';
import { blobStore } from '../../../packages/server/src/blobs.ts';
import { listen } from '../../../packages/server/src/db.ts';
import { replaceFile } from '../../../packages/server/src/files.ts';
import { type FakeGitHub, fakeGitHub } from '../../../packages/server/src/github/fake.ts';
import {
  handOff,
  JOB_CHANNEL,
  type JobKind,
  jobStatus,
  startJob,
} from '../../../packages/server/src/github/jobs.ts';
import { githubStatus } from '../../../packages/server/src/github/link.ts';
import { importZip } from '../../../packages/server/src/import.ts';
import { applyMerge } from '../../../packages/server/src/merge-apply.ts';
import { planMerge } from '../../../packages/server/src/merge.ts';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { handlers } from './handlers.ts';
import { gitsync, type Handler } from './jobs.ts';

const store = blobStore(TEST_ENV);
const MAIN = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let env: Record<string, string>;
let owner: { id: string };
let editor: { id: string };
let ana: number;
let bo: number;
let installation: number;
let seq = 0;
const stops: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  t = await testDb();
  gh = await fakeGitHub();
  env = {
    ...TEST_ENV,
    DATABASE_URL: t.url,
    GITHUB_SYNC: '1',
    VERSIONS: '1',
    GITHUB_APP_CLIENT_ID: gh.clientId,
    GITHUB_APP_CLIENT_SECRET: gh.clientSecret,
    GITHUB_API_URL: gh.url,
    GITHUB_WEB_URL: gh.url,
  };
  owner = await t.signIn('owner@example.org', 'Ana');
  editor = await t.signIn('editor@example.org', 'Bo');
  ana = gh.addUser('ana-gh', 'Ana Example');
  bo = gh.addUser('bo-gh');
  installation = gh.addInstallation('ana-gh');
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

/** A runner whose requests are not held a second apart: the pace is fetch.test.ts's to prove. */
async function runner(using = handlers) {
  const clock = { now: () => Date.now(), sleep: async () => undefined };
  const r = gitsync({ pool: t.pool, store, env, handlers: using, maxWaitMs: 0, clock });
  const unlisten = await listen(t.url, [JOB_CHANNEL], (_c, payload) => r.heard(payload));
  stops.push(async () => {
    await unlisten();
    await r.stop();
  });
  return r;
}

/** Press a button as `who`: to GitHub and back, and gitsync runs the job to its end. */
async function press(
  who: { user: { id: string }; github: number },
  id: string,
  kind: JobKind,
  params: Record<string, unknown> = {},
  seen: string[] = [],
) {
  gh.signedIn = who.github;
  const started = await startJob(t.pool, who.user.id, id, kind, params, env);
  const res = await fetch(started.url!, { redirect: 'manual' });
  const back = new URL(res.headers.get('location')!);
  await handOff(t.pool, who.user.id, {
    state: back.searchParams.get('state')!,
    code: back.searchParams.get('code')!,
    verifier: started.verifier!,
  });
  for (let i = 0; i < 6000; i++) {
    const s = await jobStatus(t.pool, who.user.id, started.id);
    if (seen.at(-1) !== s.state) seen.push(s.state);
    if (s.state === 'done' || s.state === 'failed') return s;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}

/** A paper linked through the link job, its first pull merged: in step with the repository. */
async function inStep() {
  const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]);
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const id = project.id as string;
  await t.pool.query(
    `insert into project_members (project_id, user_id, role) values ($1, $2, 'editor')`,
    [id, editor.id],
  );
  const repo = `ana-gh/paper-${seq}`;
  const repoId = gh.addRepo({
    repo,
    installation,
    access: { [ana]: 'admin', [bo]: 'pull' },
    files: { 'main.tex': MAIN },
  });
  const me = { user: owner, github: ana };
  const linked = await press(me, id, 'link', {
    installationId: installation,
    repoId,
    branch: 'main',
    folder: '',
    publicOk: false,
  });
  const mirror = (linked.result!.merge as string).split('/')[4];
  const plan = await planMerge(t.pool, store, owner.id, id, mirror);
  await applyMerge(
    t.pool,
    store,
    owner.id,
    id,
    mirror,
    { target: plan.target.revision, source: plan.source.revision, base: plan.base.revision },
    {},
  );
  return { id, repo, me };
}

test('a push job makes one commit as the person at GitHub, and the page says in step, pushed', async () => {
  await runner();
  const p = await inStep();
  await replaceFile(t.pool, store, owner.id, p.id, 'intro.tex', Buffer.from('New.\n'));
  const first = gh.head(p.repo, 'main');
  const done = await press(p.me, p.id, 'push', { message: 'Add the introduction' });
  const head = gh.head(p.repo, 'main')!;
  expect(done.result).toEqual({
    commit: head,
    revision: (done.result as { revision: number }).revision,
    pushed: 1,
    deleted: 0,
    notPushed: [],
  });
  expect(head).not.toBe(first);
  expect(gh.commitOf(head)).toMatchObject({
    message: 'Add the introduction\n\nPushed from PaperWeave.',
    parents: [first],
    author: { name: 'Ana Example', email: `${ana}+ana-gh@users.noreply.github.com` },
  });
  expect(Buffer.from(gh.files(head).get('intro.tex')!).toString()).toBe('New.\n');
  const status = await githubStatus(t.pool, owner.id, p.id);
  expect(status).toMatchObject({
    linked: true,
    waiting: null,
    synced: { commit: head, direction: 'push', by: 'Ana' },
  });
  // No message, no push: nothing is asked of GitHub's repository.
  const posts = () =>
    gh.log.filter((r) => r.method !== 'GET' && r.path.startsWith('/repos/')).length;
  const before = posts();
  const none = await press(p.me, p.id, 'push', {});
  expect(none.result).toEqual({ error: 'Say what changed: the commit needs a message.' });
  expect(posts()).toBe(before);
});

test('an editor whose GitHub account cannot push is refused, with no request that writes', async () => {
  await runner();
  const p = await inStep();
  await replaceFile(t.pool, store, editor.id, p.id, 'intro.tex', Buffer.from('Theirs.\n'));
  const head = gh.head(p.repo, 'main');
  const writes = () =>
    gh.log.filter((r) => r.method !== 'GET' && r.path.startsWith('/repos/')).length;
  const before = writes();
  const refused = await press({ user: editor, github: bo }, p.id, 'push', { message: 'Try' });
  expect(refused.result).toEqual({ error: `Your GitHub account cannot push to ${p.repo}.` });
  expect(writes()).toBe(before);
  expect(gh.head(p.repo, 'main')).toBe(head);
});

test('600 pictures: GitHub tells the push to wait partway, and it goes on without sending any twice', async () => {
  let limited = false;
  await runner({ ...handlers, push: (ctx) => push(ctx) });
  const p = await inStep();
  for (let i = 0; i < 600; i++) {
    const bytes = Buffer.from([0xff, 0xd8, i >> 8, i & 255]);
    await t.pool.query(
      `insert into files (project_id, path, digest, size, eol, bom, readonly_reason)
       values ($1, $2, $3, 4, null, null, 'binary')`,
      [p.id, `figs/${String(i).padStart(3, '0')}.jpg`, await store.put(bytes)],
    );
  }
  // GitHub's limit on requests that make content falls at the 250th picture.
  const push: Handler = (ctx) =>
    handlers.push!({
      ...ctx,
      progress: async (at) => {
        if (!limited && (at as { sending?: number }).sending === 250) {
          limited = true;
          gh.rateLimit(1, 403, { 'retry-after': '1' }, 'You have exceeded a secondary rate limit');
        }
        await ctx.progress(at);
      },
    });
  const from = gh.log.length;
  const seen: string[] = [];
  const done = await press(p.me, p.id, 'push', { message: 'All the figures' }, seen);
  expect(limited).toBe(true);
  expect(seen).toContain('waiting');
  expect(done.state).toBe('done');
  expect(done.result).toMatchObject({ pushed: 600, deleted: 0 });
  const log = gh.log.slice(from);
  const blobs = log.filter((r) => r.method === 'POST' && r.path.endsWith('/git/blobs'));
  expect(blobs.filter((r) => r.status === 403)).toHaveLength(1);
  expect(blobs.filter((r) => r.status === 201)).toHaveLength(600);
  expect(log.filter((r) => r.method === 'POST' && r.path.endsWith('/git/commits'))).toHaveLength(1);
  const there = gh.files(gh.head(p.repo, 'main')!);
  expect(there.size).toBe(601);
  expect([...there.get('figs/599.jpg')!]).toEqual([0xff, 0xd8, 599 >> 8, 599 & 255]);
});
