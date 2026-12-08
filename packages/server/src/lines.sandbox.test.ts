// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { writeZip } from './archive.ts';
import { blobStore } from './blobs.ts';
import { importZip } from './import.ts';
import { buildLines } from './lines.ts';
import { migrate } from './migrate.ts';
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

test('migration 0046 only adds a nullable column to builds: every row and column is as it was', async () => {
  const p = await paper();
  const ready = await p.build('succeeded', 'ready', "now() - interval '1 minute'");
  await t.pool.query(
    `update builds set labels = '{"sec:a": {"number": "1", "page": "1"}}' where id = $1`,
    [ready],
  );
  const now = async () => ({
    builds: (
      await t.pool.query(
        `select id, status, pdf_digest, lines_state, lines_digest, labels from builds order by id`,
      )
    ).rows,
    columns: (
      await t.pool.query(
        `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns where table_schema = 'public'
           and not (table_name = 'builds' and column_name = 'cites')
         order by 1, 2`,
      )
    ).rows,
  });
  // The database as it was at 0045: no column, 0046 not recorded.
  await t.pool.query('alter table builds drop column cites');
  await t.pool.query("delete from schema_migrations where name like '0046%'");
  const old = await now();
  expect(old.builds.length).toBeGreaterThan(0);
  await migrate(t.pool);
  expect(await now()).toEqual(old);
  // Null for every build made before it, and nullable: a build without labels stays valid.
  const added = (
    await t.pool.query(
      `select data_type, is_nullable, column_default from information_schema.columns
       where table_name = 'builds' and column_name = 'cites'`,
    )
  ).rows;
  expect(added).toEqual([{ data_type: 'jsonb', is_nullable: 'YES', column_default: null }]);
  expect(
    (await t.pool.query('select count(*)::int n from builds where cites is not null')).rows[0].n,
  ).toBe(0);
  // Usable, and running the migrations again changes nothing.
  await t.pool.query(`update builds set cites = '{"larson2014": "2"}' where id = $1`, [ready]);
  await migrate(t.pool);
  expect(
    (await t.pool.query('select cites from builds where id = $1', [ready])).rows[0].cites,
  ).toEqual({ larson2014: '2' });
  // The way back: drop the column, and what was there is as it was.
  await t.pool.query('alter table builds drop column cites');
  expect(await now()).toEqual(old);
  await t.pool.query("delete from schema_migrations where name like '0046%'");
  await migrate(t.pool);
});

test('migration 0047 only adds a nullable column to builds: every row and column is as it was', async () => {
  const p = await paper();
  const ready = await p.build('succeeded', 'ready', "now() - interval '1 minute'");
  await t.pool.query(
    `update builds set labels = '{"sec:a": {"number": "1", "page": "1"}}',
       cites = '{"larson2014": "2"}' where id = $1`,
    [ready],
  );
  const now = async () => ({
    builds: (
      await t.pool.query(
        `select id, status, pdf_digest, lines_state, lines_digest, labels, cites from builds order by id`,
      )
    ).rows,
    columns: (
      await t.pool.query(
        `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns where table_schema = 'public'
           and not (table_name = 'builds' and column_name = 'toc')
         order by 1, 2`,
      )
    ).rows,
  });
  // The database as it was at 0046: no column, 0047 not recorded.
  await t.pool.query('alter table builds drop column toc');
  await t.pool.query("delete from schema_migrations where name like '0047%'");
  const old = await now();
  expect(old.builds.length).toBeGreaterThan(0);
  await migrate(t.pool);
  expect(await now()).toEqual(old);
  // Null for every build made before it, and nullable: a build without a toc stays valid.
  const added = (
    await t.pool.query(
      `select data_type, is_nullable, column_default from information_schema.columns
       where table_name = 'builds' and column_name = 'toc'`,
    )
  ).rows;
  expect(added).toEqual([{ data_type: 'jsonb', is_nullable: 'YES', column_default: null }]);
  expect(
    (await t.pool.query('select count(*)::int n from builds where toc is not null')).rows[0].n,
  ).toBe(0);
  // Usable, and running the migrations again changes nothing.
  const toc = [{ level: 'section', number: '1', title: 'Intro' }];
  await t.pool.query('update builds set toc = $2::jsonb where id = $1', [
    ready,
    JSON.stringify(toc),
  ]);
  await migrate(t.pool);
  expect((await t.pool.query('select toc from builds where id = $1', [ready])).rows[0].toc).toEqual(
    toc,
  );
  // The way back: drop the column, and what was there is as it was.
  await t.pool.query('alter table builds drop column toc');
  expect(await now()).toEqual(old);
  await t.pool.query("delete from schema_migrations where name like '0047%'");
  await migrate(t.pool);
});
