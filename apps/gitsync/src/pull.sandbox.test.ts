// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// A pull as gitsync runs it, from the browser's trip to the fake GitHub to the job's result.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { writeZip } from '../../../packages/server/src/archive.ts';
import { blobStore } from '../../../packages/server/src/blobs.ts';
import { listen, transaction } from '../../../packages/server/src/db.ts';
import { type FakeGitHub, fakeGitHub } from '../../../packages/server/src/github/fake.ts';
import {
  handOff,
  JOB_CHANNEL,
  jobStatus,
  startJob,
} from '../../../packages/server/src/github/jobs.ts';
import { createMirror } from '../../../packages/server/src/github/mirror.ts';
import { importZip } from '../../../packages/server/src/import.ts';
import { planMerge } from '../../../packages/server/src/merge.ts';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { handlers } from './handlers.ts';
import { gitsync } from './jobs.ts';

const store = blobStore(TEST_ENV);
const MAIN = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
let t: Awaited<ReturnType<typeof testDb>>;
let gh: FakeGitHub;
let env: Record<string, string>;
let owner: { id: string };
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
  owner = await t.signIn('owner@example.org');
  gh.signedIn = gh.addUser('ana-gh');
  installation = gh.addInstallation('ana-gh');
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

async function paper(remote?: Record<string, string>) {
  const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]);
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const id = project.id as string;
  if (!remote) return { id, repo: '', mirror: '' };
  const repo = `ana-gh/paper-${seq}`;
  const repoId = gh.addRepo({
    repo,
    installation,
    access: { [gh.signedIn!]: 'push' },
    files: remote,
  });
  const mirror = await transaction(t.pool, async (db) => {
    const mirror = await createMirror(db, store, owner.id, id);
    await db.query(
      `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
         repo_private, branch, linked_by)
       values ($1, $2, $3, $4, $5, true, 'main', $6)`,
      [id, mirror, installation, repoId, repo, owner.id],
    );
    return mirror;
  });
  return { id, repo, mirror };
}

async function runner(maxWaitMs?: number, using = handlers) {
  const r = gitsync({ pool: t.pool, store, env, handlers: using, maxWaitMs });
  const unlisten = await listen(t.url, [JOB_CHANNEL], (_c, payload) => r.heard(payload));
  stops.push(async () => {
    await unlisten();
    await r.stop();
  });
  return r;
}

/** Press Pull: the browser goes to GitHub and comes back, and the job is handed to gitsync. */
async function pressPull(id: string) {
  const started = await startJob(t.pool, owner.id, id, 'pull', {}, env);
  const res = await fetch(started.url!, { redirect: 'manual' });
  const back = new URL(res.headers.get('location')!);
  await handOff(t.pool, owner.id, {
    state: back.searchParams.get('state')!,
    code: back.searchParams.get('code')!,
    verifier: started.verifier!,
  });
  return started.id;
}
async function settled(job: string, seen: string[] = []) {
  for (let i = 0; i < 800; i++) {
    const s = await jobStatus(t.pool, owner.id, job);
    if (seen.at(-1) !== s.state) seen.push(s.state);
    if (s.state === 'done' || s.state === 'failed') return s;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}

test('a pull job lands GitHub’s commit in the mirror, says where to merge it, and ends the token', async () => {
  const p = await paper({ 'main.tex': MAIN, 'intro.tex': 'From GitHub.\n' });
  const r = await runner();
  const done = await settled(await pressPull(p.id));
  expect(done.state).toBe('done');
  expect(done.result).toEqual({
    commit: gh.head(p.repo, 'main'),
    upToDate: false,
    mirror: p.mirror,
    merge: `/projects/${p.id}/versions/${p.mirror}/merge`,
    leftOut: [],
  });
  expect(done.progress).toEqual({ reading: 2, of: 2 });
  const plan = await planMerge(t.pool, store, owner.id, p.id, p.mirror);
  expect(Object.fromEntries(plan.files.map((f) => [f.path, f.status]))).toEqual({
    'intro.tex': 'added',
    'main.tex': 'unchanged',
  });
  await r.idle();
  expect(gh.tokens()).toEqual([]);
});

test('GitHub’s rate limit sets the job to wait, and it finishes by itself', async () => {
  const p = await paper({ 'main.tex': MAIN, 'slow.tex': 'Slowly.\n' });
  // The limit falls on the first file read, after the commit and its tree. No request sleeps
  // through a limit here: the job waits instead, as it does for a long one.
  let limited = false;
  await runner(0, {
    pull: (ctx) =>
      handlers.pull!({
        ...ctx,
        progress: async (at) => {
          if (!limited) {
            limited = true;
            gh.rateLimit(1, 429, { 'retry-after': '1' });
          }
          await ctx.progress(at);
        },
      }),
  });
  const seen: string[] = [];
  const done = await settled(await pressPull(p.id), seen);
  expect(limited).toBe(true);
  expect(done.result).toMatchObject({ upToDate: false, commit: gh.head(p.repo, 'main') });
  expect(seen).toContain('waiting');
  expect(seen.at(-1)).toBe('done');
});

test('a pull of a paper that is not linked fails in plain words', async () => {
  const p = await paper();
  await runner();
  const done = await settled(await pressPull(p.id));
  expect(done.result).toEqual({ error: 'This paper is not linked to GitHub.' });
});
