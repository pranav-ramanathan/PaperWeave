// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// Linking as gitsync runs it: the list of repositories, then the link and its first pull.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { writeZip } from '../../../packages/server/src/archive.ts';
import { blobStore } from '../../../packages/server/src/blobs.ts';
import { listen } from '../../../packages/server/src/db.ts';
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
  gh.signedIn = gh.addUser('ana-gh');
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});
afterAll(async () => {
  await gh.close();
  await t.close();
});

/** Press a button: the browser goes to GitHub and comes back, and gitsync runs the job to its end. */
async function press(id: string, kind: JobKind, params: Record<string, unknown> = {}) {
  const started = await startJob(t.pool, owner.id, id, kind, params, env);
  const res = await fetch(started.url!, { redirect: 'manual' });
  const back = new URL(res.headers.get('location')!);
  await handOff(t.pool, owner.id, {
    state: back.searchParams.get('state')!,
    code: back.searchParams.get('code')!,
    verifier: started.verifier!,
  });
  for (let i = 0; i < 800; i++) {
    const s = await jobStatus(t.pool, owner.id, started.id);
    if (s.state === 'done' || s.state === 'failed') return s;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('the job did not end');
}

test('the owner lists their repositories, links one, and its files wait to be merged', async () => {
  const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]);
  const [project] = await importZip(t.pool, store, owner.id, zip, 'Paper');
  const id = project.id as string;
  const installation = gh.addInstallation('ana-gh');
  const repoId = gh.addRepo({
    repo: 'ana-gh/paper',
    installation,
    access: { [gh.signedIn!]: 'admin' },
    files: { 'main.tex': MAIN, 'intro.tex': 'From GitHub.\n' },
  });
  gh.addRepo({
    repo: 'ana-gh/read-only',
    installation,
    access: { [gh.signedIn!]: 'pull' },
    files: { 'a.tex': 'x' },
  });
  const r = gitsync({ pool: t.pool, store, env, handlers });
  const unlisten = await listen(t.url, [JOB_CHANNEL], (_c, payload) => r.heard(payload));
  stops.push(async () => {
    await unlisten();
    await r.stop();
  });

  const listed = await press(id, 'repos');
  expect(listed.result).toEqual({
    login: 'ana-gh',
    more: false,
    repos: [
      {
        installationId: installation,
        account: 'ana-gh',
        id: repoId,
        fullName: 'ana-gh/paper',
        private: true,
        defaultBranch: 'main',
      },
    ],
  });

  const linked = await press(id, 'link', {
    installationId: installation,
    repoId,
    branch: 'main',
    folder: '',
    publicOk: false,
  });
  const status = await githubStatus(t.pool, owner.id, id);
  if (!status.linked) throw new Error(`not linked: ${JSON.stringify(linked.result)}`);
  const merge = status.waiting!.merge;
  expect(linked.result).toMatchObject({
    repo: 'ana-gh/paper',
    commit: gh.head('ana-gh/paper', 'main'),
    upToDate: false,
    merge,
  });
  expect(status).toMatchObject({ repo: 'ana-gh/paper', branch: 'main', state: 'ok', synced: null });
  const mirror = merge.split('/')[4];
  const plan = await planMerge(t.pool, store, owner.id, id, mirror);
  expect(Object.fromEntries(plan.files.map((f) => [f.path, f.status]))).toEqual({
    'intro.tex': 'added',
    'main.tex': 'unchanged',
  });
  await r.idle();
  expect(gh.tokens()).toEqual([]);

  // A link that names a repository the person may only read is refused, and nothing is written.
  const other = (await importZip(t.pool, store, owner.id, zip, 'Other'))[0].id as string;
  const refused = await press(other, 'link', {
    installationId: installation,
    repoId: repoId + 1,
    branch: 'main',
    folder: '',
    publicOk: false,
  });
  expect(refused.result).toEqual({
    error: 'Your GitHub account cannot push to ana-gh/read-only.',
  });
  expect((await githubStatus(t.pool, owner.id, other)).linked).toBe(false);
});
