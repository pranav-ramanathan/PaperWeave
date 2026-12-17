// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// GitHub here is the fake (packages/server/src/github/fake.ts): nothing reaches the real one.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { writeZip } from '../../../packages/server/src/archive.ts';
import { blobStore } from '../../../packages/server/src/blobs.ts';
import { listen, transaction } from '../../../packages/server/src/db.ts';
import { GitHubWait } from '../../../packages/server/src/github/fetch.ts';
import { type FakeGitHub, fakeGitHub } from '../../../packages/server/src/github/fake.ts';
import {
  abandon,
  handOff,
  JOB_CHANNEL,
  type JobKind,
  jobStatus,
  NOT_ANSWERING,
  startJob,
} from '../../../packages/server/src/github/jobs.ts';
import { createMirror } from '../../../packages/server/src/github/mirror.ts';
import { importZip } from '../../../packages/server/src/import.ts';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { gitsync, gitsyncSettings, type Handler } from './jobs.ts';

const store = blobStore(TEST_ENV);
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let env: Record<string, string>;
let owner: { id: string };
let editor: { id: string };
let viewer: { id: string };
let ana: number;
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
  editor = await t.signIn('editor@example.org');
  viewer = await t.signIn('viewer@example.org');
  ana = gh.addUser('ana-gh', 'Ana Example');
  gh.signedIn = ana;
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  gh.signedIn = ana;
  gh.picker = false;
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

/** A runner that hears what the web app announces, as main.ts wires it. */
async function runner(
  handlers: Partial<Record<JobKind, Handler>>,
  more: Record<string, string> = {},
  leaseMs?: number,
) {
  const r = gitsync({ pool: t.pool, store, env: { ...env, ...more }, handlers, leaseMs });
  const unlisten = await listen(t.url, [JOB_CHANNEL], (_c, payload) => r.heard(payload));
  stops.push(async () => {
    await unlisten();
    await r.stop();
  });
  return r;
}

/** The browser's trip: start the job, go to GitHub, and come back with a code. */
async function authorise(userId: string, projectId: string, kind: JobKind, e = env) {
  const started = await startJob(t.pool, userId, projectId, kind, {}, e);
  const res = await fetch(started.url!, { redirect: 'manual' });
  const back = new URL(res.headers.get('location')!);
  expect(back.origin + back.pathname).toBe(`${TEST_ENV.BETTER_AUTH_URL}/api/github/callback`);
  return {
    id: started.id,
    state: back.searchParams.get('state')!,
    code: back.searchParams.get('code')!,
    verifier: started.verifier!,
  };
}

const row = async (id: string) =>
  (await t.pool.query('select * from github_jobs where id = $1', [id])).rows[0];
async function settled(id: string) {
  for (let i = 0; i < 400; i++) {
    const r = await row(id);
    if (r.state === 'done' || r.state === 'failed') return r;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`job ${id} did not end: ${(await row(id)).state}`);
}
const revoked = () =>
  gh.log.filter((r) => r.method === 'DELETE' && r.path.startsWith('/applications/'));

test('gitsync stops at its start when a setting is missing, saying which', () => {
  expect(() => gitsyncSettings({ ...env, GITHUB_APP_CLIENT_SECRET: '' })).toThrow(
    'GITHUB_APP_CLIENT_SECRET is not set',
  );
  expect(() => gitsyncSettings({ ...env, GITHUB_SYNC: '0' })).toThrow('GITHUB_SYNC is not 1');
  expect(() => gitsyncSettings({ ...env, GITHUB_APP_CLIENT_ID: '' })).toThrow(
    'GITHUB_APP_CLIENT_ID is not set',
  );
  expect(gitsyncSettings(env).cache).toBe(false);
  // The process itself: it exits, and names the setting.
  const run = spawnSync(process.execPath, [join(import.meta.dirname, 'main.ts')], {
    env: { ...process.env, ...env, GITHUB_APP_CLIENT_SECRET: '' },
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain('gitsync cannot start: GITHUB_APP_CLIENT_SECRET is not set');
});

test('with GitHub sync off, or versions off, nothing starts', async () => {
  const id = await paper();
  for (const off of [
    { GITHUB_SYNC: '0' },
    { GITHUB_SYNC: '' },
    { VERSIONS: '0' },
    { GITHUB_APP_CLIENT_ID: '' },
  ])
    expect(await code(startJob(t.pool, owner.id, id, 'pull', {}, { ...env, ...off }))).toBe(
      'not_found',
    );
  await expect(
    startJob(t.pool, owner.id, id, 'pull', {}, { ...env, GITHUB_SYNC: 'yes' }),
  ).rejects.toThrow('GITHUB_SYNC must be 1 or 0');
  expect(
    (await t.pool.query('select 1 from github_jobs where project_id = $1', [id])).rowCount,
  ).toBe(0);
});

test('who may start what: the owner links, the owner and editors push and pull', async () => {
  const id = await paper();
  expect(await code(startJob(t.pool, editor.id, id, 'link', {}, env))).toBe('permission_denied');
  expect(await code(startJob(t.pool, editor.id, id, 'repos', {}, env))).toBe('permission_denied');
  expect(await code(startJob(t.pool, viewer.id, id, 'pull', {}, env))).toBe('permission_denied');
  expect(await code(startJob(t.pool, viewer.id, id, 'push', {}, env))).toBe('permission_denied');
  expect(await code(startJob(t.pool, editor.id, id, 'push', {}, env))).toBe('ok');
  const stranger = await t.signIn('stranger@example.org');
  expect(await code(startJob(t.pool, stranger.id, id, 'pull', {}, env))).toBe('not_found');
});

test('a job runs as the person at GitHub, and their token is ended when it is done', async () => {
  const id = await paper();
  const seen: unknown[] = [];
  await runner({
    pull: async (ctx) => {
      await ctx.progress({ reading: 1, of: 2 });
      seen.push(ctx.me.login, ctx.job.requestedBy, gh.tokens().length);
      return { ok: true };
    },
  });
  const before = revoked().length;
  const a = await authorise(owner.id, id, 'pull');
  expect(await handOff(t.pool, owner.id, a)).toEqual({ id: a.id, projectId: id });
  const done = await settled(a.id);
  expect(done.state).toBe('done');
  expect(done.result).toEqual({ ok: true });
  expect(done.progress).toEqual({ reading: 1, of: 2 });
  expect(seen).toEqual(['ana-gh', owner.id, 1]);
  await stops.splice(0)[0]();
  expect(gh.tokens()).toEqual([]);
  expect(revoked().length).toBe(before + 1);
  expect((await jobStatus(t.pool, viewer.id, a.id)).state).toBe('done');
});

test('the token is ended when the job fails too', async () => {
  const id = await paper();
  const r = await runner({
    pull: async () => {
      throw new Error('boom');
    },
  });
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  const failed = await settled(a.id);
  expect(failed.state).toBe('failed');
  expect(failed.result).toEqual({ error: 'GitHub sync could not finish this. Try again.' });
  await r.idle();
  expect(gh.tokens()).toEqual([]);
});

test('the callback refuses a state that is someone else’s, used before, or over 10 minutes old', async () => {
  const id = await paper();
  await runner({ pull: async () => ({}) });
  const a = await authorise(owner.id, id, 'pull');
  // Someone else's: the editor's browser comes back with the owner's state.
  expect(await code(handOff(t.pool, editor.id, a))).toBe('not_found');
  expect((await row(a.id)).state).toBe('authorizing');
  // Made up.
  expect(await code(handOff(t.pool, owner.id, { ...a, state: 'x'.repeat(43) }))).toBe('not_found');
  await handOff(t.pool, owner.id, a);
  await settled(a.id);
  // Used before.
  expect(await code(handOff(t.pool, owner.id, a))).toBe('not_found');
  expect(await code(abandon(t.pool, owner.id, a.state))).toBe('not_found');
  // Too old: GitHub's code would have expired.
  const b = await authorise(owner.id, id, 'pull');
  await t.pool.query(
    "update github_jobs set created_at = now() - interval '10 minutes 1 second' where id = $1",
    [b.id],
  );
  expect(await code(handOff(t.pool, owner.id, b))).toBe('not_found');
  expect((await row(b.id)).state).toBe('authorizing');
});

test('saying no at GitHub ends the job with nothing done', async () => {
  const id = await paper();
  const a = await authorise(owner.id, id, 'pull');
  await abandon(t.pool, owner.id, a.state);
  expect((await row(a.id)).result).toEqual({
    error: 'GitHub did not authorise PaperWeave. Nothing changed.',
  });
});

test('no table ever holds a code, a verifier, a state or a token', async () => {
  const id = await paper();
  let token = '';
  await runner({
    pull: async () => {
      token = gh.tokens()[0];
      return {};
    },
  });
  const a = await authorise(owner.id, id, 'pull');
  // Looked for while the job waits to be finished, and after it has run.
  const scan = async () => {
    const tables = (
      await t.pool.query(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_type = 'BASE TABLE'`,
      )
    ).rows.map((r) => r.table_name as string);
    expect(tables).toContain('github_jobs');
    const secrets = [a.code, a.verifier, a.state, token, gh.clientSecret].filter(Boolean);
    for (const table of tables) {
      const text = JSON.stringify(
        (await t.pool.query(`select to_jsonb(x)::text as row from "${table}" x`)).rows,
      );
      for (const secret of secrets) expect(text.includes(secret), table).toBe(false);
    }
  };
  await scan();
  await handOff(t.pool, owner.id, a);
  await settled(a.id);
  expect(token).toMatch(/^ghu_/);
  await scan();
});

test('a job gitsync does not take in 10 seconds is called off', async () => {
  const id = await paper();
  // No runner is listening.
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  expect((await jobStatus(t.pool, owner.id, a.id)).state).toBe('queued');
  await t.pool.query(
    "update github_jobs set lease_until = now() - interval '1 second' where id = $1",
    [a.id],
  );
  const status = await jobStatus(t.pool, owner.id, a.id);
  expect(status.state).toBe('failed');
  expect(status.result).toEqual({ error: NOT_ANSWERING });
  // A runner that starts later does not run it: the code was never heard.
  const b = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, b);
  await t.pool.query(
    "update github_jobs set lease_until = now() - interval '1 second' where id = $1",
    [b.id],
  );
  const r = await runner({ pull: async () => ({}) });
  await r.sweep();
  expect((await row(b.id)).result).toEqual({ error: NOT_ANSWERING });
});

test('two runners never run one job, and a paper has one job under way at a time', async () => {
  const id = await paper();
  let runs = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const pull: Handler = async () => {
    runs++;
    await held;
    return {};
  };
  await runner({ pull });
  await runner({ pull });
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  for (let i = 0; i < 200 && runs === 0; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 200));
  expect(runs).toBe(1);
  // While it runs, the editor's push is refused, by name; an authorisation alone blocks nobody.
  const b = await authorise(editor.id, id, 'push');
  await handOff(t.pool, editor.id, b);
  expect((await row(b.id)).result).toEqual({ error: 'Ana is pulling. Try again when it ends.' });
  release();
  expect((await settled(a.id)).state).toBe('done');
  expect(runs).toBe(1);
  const c = await authorise(editor.id, id, 'pull');
  await handOff(t.pool, editor.id, c);
  expect((await settled(c.id)).state).toBe('done');
});

test('a job whose runner went quiet is taken again and ended, since its token went with the runner', async () => {
  const id = await paper();
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  // As a runner that died mid-job leaves it.
  await t.pool.query(
    "update github_jobs set state = 'running', lease_until = now() - interval '1 second' where id = $1",
    [a.id],
  );
  const r = await runner({ pull: async () => ({}) });
  await r.sweep();
  const ended = await settled(a.id);
  expect(ended.result).toEqual({ error: 'GitHub sync restarted before this finished. Try again.' });
  expect(ended.attempts).toBe(1);
  // A job whose runner is alive keeps its lease, and is left alone.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  for (const stop of stops.splice(0)) await stop();
  const slow = await runner({ pull: () => held.then(() => ({})) }, {}, 300);
  // A second runner that hears nothing, and only looks for jobs gone quiet.
  const other = gitsync({ pool: t.pool, store, env, handlers: {} });
  stops.push(() => other.stop());
  const b = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, b);
  await new Promise((resolve) => setTimeout(resolve, 900));
  await slow.sweep();
  await other.sweep();
  await other.idle();
  expect((await row(b.id)).state).toBe('running');
  release();
  expect((await settled(b.id)).attempts).toBe(1);
});

test('the role is asked again when the job runs', async () => {
  const id = await paper();
  let ran = false;
  const r = await runner({ push: async () => ((ran = true), {}) });
  const a = await authorise(editor.id, id, 'push');
  await t.pool.query(
    "update project_members set role = 'viewer' where project_id = $1 and user_id = $2",
    [id, editor.id],
  );
  await handOff(t.pool, editor.id, a);
  expect((await settled(a.id)).result).toEqual({ error: 'A viewer cannot do that.' });
  expect(ran).toBe(false);
  await r.idle();
  expect(gh.tokens()).toEqual([]);
});

test('a linked repository is checked with the person’s own token before the job touches it', async () => {
  const id = await paper();
  const bo = gh.addUser('bo-gh');
  const installation = gh.addInstallation('ana-gh');
  const repoId = gh.addRepo({
    repo: 'ana-gh/paper',
    installation,
    access: { [ana]: 'admin', [bo]: 'pull' },
    files: { 'main.tex': 'x' },
  });
  await transaction(t.pool, async (db) => {
    const mirror = await createMirror(db, store, owner.id, id);
    await db.query(
      `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
         repo_private, branch, linked_by)
       values ($1, $2, $3, $4, 'ana-gh/old-name', true, 'main', $5)`,
      [id, mirror, installation, repoId, owner.id],
    );
  });
  const ran: string[] = [];
  const handler: Handler = async (ctx) => (ran.push(`${ctx.job.kind} ${ctx.repo!.full_name}`), {});
  await runner({ pull: handler, push: handler });
  const go = async (userId: string, kind: JobKind) => {
    const a = await authorise(userId, id, kind);
    await handOff(t.pool, userId, a);
    return (await settled(a.id)).result;
  };
  const link = async () =>
    (
      await t.pool.query(
        'select state, repo_name, repo_private from github_links where project_id = $1',
        [id],
      )
    ).rows[0];

  expect(await go(owner.id, 'push')).toEqual({});
  expect(await link()).toEqual({ state: 'ok', repo_name: 'ana-gh/paper', repo_private: true });
  // An editor whose GitHub account may only read: pull, never push.
  gh.signedIn = bo;
  expect(await go(editor.id, 'pull')).toEqual({});
  const posts = gh.log.filter((r) => r.method === 'POST' && r.path.startsWith('/repos/')).length;
  expect(await go(editor.id, 'push')).toEqual({
    error: 'Your GitHub account cannot push to ana-gh/paper.',
  });
  expect(gh.log.filter((r) => r.method === 'POST' && r.path.startsWith('/repos/')).length).toBe(
    posts,
  );
  // An editor whose account cannot see it at all is told so; the link is not marked broken.
  gh.signedIn = gh.addUser('cy-gh');
  expect(await go(editor.id, 'pull')).toEqual({
    error: 'Your GitHub account cannot reach ana-gh/paper through the PaperWeave app.',
  });
  expect((await link()).state).toBe('ok');
  // Made public on GitHub: syncing stops until the owner confirms.
  gh.signedIn = ana;
  gh.setPrivate('ana-gh/paper', false);
  expect(await go(owner.id, 'pull')).toEqual({
    error: 'This repository is now public. The owner must confirm before syncing.',
  });
  expect(await link()).toEqual({
    state: 'public_unconfirmed',
    repo_name: 'ana-gh/paper',
    repo_private: false,
  });
  await t.pool.query('update github_links set public_ok = true where project_id = $1', [id]);
  expect(await go(owner.id, 'pull')).toEqual({});
  expect((await link()).state).toBe('ok');
  // The app removed from the account: the owner's job finds out, and the link says reconnect.
  gh.uninstall(installation);
  expect(await go(owner.id, 'pull')).toEqual({
    error: 'The app cannot reach ana-gh/paper: reconnect.',
  });
  expect((await link()).state).toBe('reconnect');
  expect(ran).toEqual(['push ana-gh/paper', 'pull ana-gh/paper', 'pull ana-gh/paper']);
});

test('a job GitHub tells to wait goes on by itself, holding its token meanwhile', async () => {
  const id = await paper();
  let calls = 0;
  const r = await runner({
    pull: async () => {
      if (++calls === 1) throw new GitHubWait(Date.now() + 300);
      return { calls };
    },
  });
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  for (let i = 0; i < 200 && (await row(a.id)).state !== 'waiting'; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const waiting = await jobStatus(t.pool, owner.id, a.id);
  expect(waiting.state).toBe('waiting');
  expect(Date.parse(waiting.waitUntil!)).toBeGreaterThan(Date.now() - 1000);
  expect(gh.tokens().length).toBe(1);
  expect((await settled(a.id)).result).toEqual({ calls: 2 });
  await r.idle();
  expect(gh.tokens()).toEqual([]);
});

test('GitHub refusing the code ends the job, and nothing is asked of GitHub after', async () => {
  const id = await paper();
  await runner({ pull: async () => ({}) });
  const a = await authorise(owner.id, id, 'pull');
  // The verifier is not the one the challenge was made from: a cookie from another attempt.
  await handOff(t.pool, owner.id, { ...a, verifier: 'y'.repeat(43) });
  expect((await settled(a.id)).result).toEqual({
    error: 'GitHub did not accept the sign-in. Nothing changed. Try again.',
  });
  expect(gh.tokens()).toEqual([]);
});

test('GITHUB_TOKEN_CACHE=1: the token is kept in memory, and the next job needs no trip to GitHub', async () => {
  const id = await paper();
  const cache = { ...env, GITHUB_TOKEN_CACHE: '1' };
  const r = await runner({ pull: async () => ({}) }, { GITHUB_TOKEN_CACHE: '1' });
  const a = await authorise(owner.id, id, 'pull', cache);
  await handOff(t.pool, owner.id, a);
  expect((await settled(a.id)).state).toBe('done');
  await r.idle();
  expect(gh.tokens().length).toBe(1);
  const exchanges = () => gh.log.filter((x) => x.path === '/login/oauth/access_token').length;
  const before = exchanges();
  const second = await startJob(t.pool, owner.id, id, 'pull', {}, cache);
  expect(second).toEqual({ id: second.id, url: null, verifier: null, cookie: null });
  expect((await settled(second.id)).state).toBe('done');
  expect(exchanges()).toBe(before);
  // Another person has no token kept: they go to GitHub.
  expect((await startJob(t.pool, editor.id, id, 'pull', {}, cache)).url).toContain(
    '/login/oauth/authorize',
  );
  // GitHub stops accepting the token (the person took PaperWeave's permission away): the job
  // fails, the token is not kept again, and the next job goes to GitHub.
  const basic = Buffer.from(`${gh.clientId}:${gh.clientSecret}`).toString('base64');
  await fetch(`${gh.url}/applications/${gh.clientId}/token`, {
    method: 'DELETE',
    headers: { authorization: `Basic ${basic}`, 'content-type': 'application/json' },
    body: JSON.stringify({ access_token: gh.tokens()[0] }),
  });
  const third = await startJob(t.pool, owner.id, id, 'pull', {}, cache);
  expect(third.url).toBeNull();
  expect((await settled(third.id)).result).toEqual({
    error: 'GitHub no longer accepts PaperWeave’s permission for your account. Try again.',
  });
  await r.idle();
  expect((await startJob(t.pool, owner.id, id, 'pull', {}, cache)).url).toContain(
    '/login/oauth/authorize',
  );
  // Stopping ends every token still kept: none outlives the process.
  const b = await authorise(owner.id, id, 'pull', cache);
  await handOff(t.pool, owner.id, b);
  await settled(b.id);
  await r.idle();
  expect(gh.tokens().length).toBe(1);
  await stops.splice(0)[0]();
  expect(gh.tokens()).toEqual([]);
});

test('each authorisation keeps its verifier in a cookie of its own; without it the job ends', async () => {
  const id = await paper();
  const a = await startJob(t.pool, owner.id, id, 'pull', {}, env);
  const b = await startJob(t.pool, owner.id, id, 'pull', {}, env);
  expect(a.cookie).toMatch(/^pw_github_pkce_[0-9a-f]{16}$/);
  expect(b.cookie).toMatch(/^pw_github_pkce_[0-9a-f]{16}$/);
  expect(a.cookie).not.toBe(b.cookie);
  const back = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, { ...back, verifier: undefined });
  expect((await row(back.id)).result).toEqual({
    error:
      'This browser no longer holds what finishes the GitHub sign-in. Nothing changed. Try again.',
  });
});

test('a job handed over while gitsync was down does not hold the paper after its 10 seconds', async () => {
  const id = await paper();
  // Nobody is listening, and nobody looks at the job's page either.
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  await t.pool.query(
    "update github_jobs set lease_until = now() - interval '1 second' where id = $1",
    [a.id],
  );
  await runner({ pull: async () => ({}) });
  const b = await authorise(editor.id, id, 'pull');
  await handOff(t.pool, editor.id, b);
  expect((await settled(b.id)).state).toBe('done');
  expect((await row(a.id)).result).toEqual({ error: NOT_ANSWERING });
});

test('a runner whose job was taken by another stops, and writes nothing more to it', async () => {
  const id = await paper();
  let after = false;
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let started = () => {};
  const began = new Promise<void>((resolve) => (started = resolve));
  const r = await runner({
    pull: async (ctx) => {
      started();
      await held;
      await ctx.progress({ reading: 1, of: 1 });
      after = true;
      return { ran: 'to the end' };
    },
  });
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  await began;
  // Its own job with a lease that lapsed is not started a second time by its own sweep.
  await t.pool.query(
    "update github_jobs set lease_until = now() - interval '1 second' where id = $1",
    [a.id],
  );
  await r.sweep();
  expect((await row(a.id)).attempts).toBe(1);
  // Another runner takes the job, as its claim does, and ends it.
  await t.pool.query(
    `update github_jobs set attempts = attempts + 1, state = 'failed', result = '{"error":"theirs"}'
     where id = $1`,
    [a.id],
  );
  go();
  await r.idle();
  expect(after).toBe(false);
  expect((await row(a.id)).result).toEqual({ error: 'theirs' });
  expect((await row(a.id)).progress).toBeNull();
  expect(gh.tokens()).toEqual([]);
});

test('stopping while a job waits for GitHub ends the job and its token', async () => {
  const id = await paper();
  const r = await runner({
    pull: async () => {
      throw new GitHubWait(Date.now() + 60_000);
    },
  });
  const a = await authorise(owner.id, id, 'pull');
  await handOff(t.pool, owner.id, a);
  for (let i = 0; i < 200 && (await row(a.id)).state !== 'waiting'; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  expect((await row(a.id)).state).toBe('waiting');
  await r.idle();
  expect(gh.tokens().length).toBe(1);
  await stops.splice(0)[0]();
  expect(gh.tokens()).toEqual([]);
  expect((await row(a.id)).result).toEqual({
    error: 'GitHub sync restarted before this finished. Try again.',
  });
});
