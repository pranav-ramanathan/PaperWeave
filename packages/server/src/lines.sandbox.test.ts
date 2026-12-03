// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeZip } from './archive.ts';
import { blobStore } from './blobs.ts';
import { importZip } from './import.ts';
import { buildLines } from './lines.ts';
import { acceptInvitation, invite } from './projects.ts';
import { cutRevision } from './revisions.ts';
import { TEST_ENV, testDb } from './testing.ts';

const store = blobStore(TEST_ENV);
const MAP = { v: 1, revision: 'r', blocks: [], pages: [{ page: 1, width: 612, height: 792 }] };

let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };
let viewer: { id: string; email: string };
let stranger: { id: string };

beforeAll(async () => {
  t = await testDb();
  owner = await t.signIn('lines-owner@example.org');
  viewer = await t.signIn('lines-viewer@example.org');
  stranger = await t.signIn('lines-stranger@example.org');
});
afterAll(() => t.close());

/** A paper with a viewer, and a build of it in the state given. */
async function paper() {
  const main = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
  const zip = await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]);
  const [project] = await importZip(t.pool, store, owner.id, zip, 'Lines');
  const { token } = await invite(t.pool, owner.id, project.id, viewer.email, 'viewer');
  await acceptInvitation(t.pool, viewer.id, token);
  const revision = (await cutRevision(t.pool, store, owner.id, project.id)).id;
  const pdf = await store.put(Buffer.from('%PDF-1.5 stand-in'));
  const build = async (status: string, state: string | null, finished = 'now()'): Promise<string> =>
    (
      await t.pool.query(
        `insert into builds (project_id, requested_by, revision_id, status, finished_at,
           pdf_digest, lines_state, lines_digest)
         values ($1, $2, $3, $4, ${finished}, $5, $6, $7) returning id`,
        [
          project.id,
          owner.id,
          revision,
          status,
          status === 'succeeded' ? pdf : null,
          state,
          state === 'ready' ? await store.put(gzipSync(JSON.stringify(MAP))) : null,
        ],
      )
    ).rows[0].id;
  return { id: project.id, build };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );

test("a build's line map is served to the people on the paper, and to no one else", async () => {
  const p = await paper();
  const ready = await p.build('succeeded', 'ready', "now() - interval '1 minute'");
  for (const who of [owner, viewer])
    expect(await buildLines(t.pool, store, who.id, p.id, ready)).toEqual({
      state: 'ready',
      json: JSON.stringify(MAP),
    });
  // Someone not on the paper is told there is no such paper, whatever the build.
  expect(await code(buildLines(t.pool, store, stranger.id, p.id, ready))).toBe('not_found');
  // A build of another paper, asked for through a paper the person is on, is not found.
  const other = await paper();
  expect(await code(buildLines(t.pool, store, owner.id, other.id, ready))).toBe('not_found');
  expect(await code(buildLines(t.pool, store, owner.id, p.id, 'not-a-build'))).toBe('not_found');
});

test('a map not made yet is pending only while the worker will still make it', async () => {
  const p = await paper();
  const older = await p.build('succeeded', null, "now() - interval '2 minutes'");
  const failedMap = await p.build('succeeded', 'failed', "now() - interval '1 minute'");
  const latest = await p.build('succeeded', null);
  const failedBuild = await p.build('failed', null);
  const queued = await p.build('queued', null, 'null');
  const ask = (build: string) => buildLines(t.pool, store, viewer.id, p.id, build);
  expect(await ask(latest)).toEqual({ state: 'pending' });
  expect(await ask(queued)).toEqual({ state: 'pending' });
  // A newer build is mapped instead; a map that failed or a build that failed has none.
  expect(await ask(older)).toEqual({ state: 'none' });
  expect(await ask(failedMap)).toEqual({ state: 'none' });
  expect(await ask(failedBuild)).toEqual({ state: 'none' });
  const stale = await paper();
  const old = await stale.build('succeeded', null, "now() - interval '2 days'");
  expect(await buildLines(t.pool, store, owner.id, stale.id, old)).toEqual({ state: 'none' });
});
