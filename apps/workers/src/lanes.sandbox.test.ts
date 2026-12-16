// Needs Docker, the TeX image and the services in infra/compose.yaml. Run: pnpm test:sandbox
// The worker itself (main.ts), started with BUILDS_AT_ONCE: how many builds it runs at once.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import {
  appendUpdate,
  blobStore,
  cutRevision,
  importZip,
  listFiles,
  loadUpdates,
  requestBuild,
  TEXT,
  writeZip,
} from '@paperweave/server';
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Y from 'yjs';
import { FIXTURES } from '../../../packages/latex/src/testutil.ts';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';

const store = blobStore(TEST_ENV);
let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };

beforeAll(async () => {
  t = await testDb();
  owner = await t.signIn('lanes@example.org');
});
afterAll(() => t.close());

async function paper(name = 'article-basic') {
  const root = join(FIXTURES, name);
  const files: { path: string; bytes: Buffer }[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(root, p), bytes: readFileSync(p) });
    }
  };
  walk(root);
  const [project] = await importZip(t.pool, store, owner.id, await writeZip(files), name);
  return project.id;
}

/**
 * Start the worker with `lanes` builds at once and wait until it is ready. While it runs, the
 * most build folders it had at one moment (each build's own, removed when it ends) are counted.
 */
async function worker(lanes: number) {
  const tmp = mkdtempSync(join(tmpdir(), 'paperweave-lanes-'));
  const child: ChildProcess = spawn(process.execPath, ['src/main.ts'], {
    cwd: join(import.meta.dirname, '..'),
    env: {
      ...process.env,
      ...TEST_ENV,
      DATABASE_URL: t.url,
      PAGES: '0',
      BUILDS_AT_ONCE: String(lanes),
      TMPDIR: tmp,
      BUILD_WARM_DIR: join(tmp, 'warm'),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (d: Buffer) => {
      if (String(d).includes('build worker ready')) resolve();
    });
    child.on('exit', (c) => reject(new Error(`worker stopped (${c})`)));
  });
  let most = 0;
  const watch = setInterval(() => {
    const now = readdirSync(tmp).filter((e) => e.startsWith('paperweave-job-')).length;
    most = Math.max(most, now);
  }, 20);
  return {
    most: () => most,
    async stop() {
      clearInterval(watch);
      child.kill();
      await new Promise((r) => child.once('exit', r));
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

/** Wait until none of `ids` is queued; returns their statuses. */
async function done(ids: string[]) {
  for (;;) {
    const { rows } = await t.pool.query('select status from builds where id = any($1::uuid[])', [
      ids,
    ]);
    if (rows.every((r) => r.status !== 'queued')) return rows.map((r) => r.status);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('with BUILDS_AT_ONCE=2 the worker builds two papers at once; with 1, one at a time', async () => {
  const took: Record<number, number> = {};
  for (const lanes of [1, 2]) {
    const papers = [await paper(), await paper(), await paper()];
    const w = await worker(lanes);
    try {
      const start = performance.now();
      const ids = [];
      for (const p of papers) ids.push(await requestBuild(t.pool, owner.id, p));
      expect(await done(ids)).toEqual(['succeeded', 'succeeded', 'succeeded']);
      took[lanes] = Math.round(performance.now() - start);
      expect(w.most()).toBe(lanes);
    } finally {
      await w.stop();
    }
  }
  console.log(
    `three builds of three papers: ${took[1]} ms one at a time, ${took[2]} ms two at once`,
  );
}, 240_000);

test('two builds of one paper never run at once, though the worker could run two', async () => {
  const project = await paper();
  // Two builds of one paper that differ, so neither is the other's cached result: a revision cut
  // now, and the paper as it stands after an edit.
  const before = await cutRevision(t.pool, store, owner.id, project);
  const main = (await listFiles(t.pool, owner.id, project)).find((f) => f.path === 'main.tex')!;
  const doc = new Y.Doc();
  for (const u of await loadUpdates(t.pool, store, main.id)) Y.applyUpdate(doc, u);
  const sv = Y.encodeStateVector(doc);
  doc.getText(TEXT).insert(0, '% changed\n');
  await appendUpdate(t.pool, main.id, owner.id, Y.encodeStateAsUpdate(doc, sv));
  const ids = [
    await requestBuild(t.pool, owner.id, project, { revisionId: before.id }),
    await requestBuild(t.pool, owner.id, project),
  ];
  const w = await worker(2);
  try {
    expect(await done(ids)).toEqual(['succeeded', 'succeeded']);
    expect(w.most()).toBe(1);
  } finally {
    await w.stop();
  }
  const { rows } = await t.pool.query(
    'select count(distinct revision_id)::int as n, count(cached_from)::int as cached from builds where id = any($1::uuid[])',
    [ids],
  );
  expect(rows[0]).toEqual({ n: 2, cached: 0 });
}, 120_000);
