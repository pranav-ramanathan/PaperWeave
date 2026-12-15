// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrate } from '../migrate.ts';
import { createProject, deleteProject } from '../projects.ts';
import { testDb } from '../testing.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

const TABLES = ['github_links', 'github_snapshots', 'github_blobs', 'github_jobs'];

/** A paper and its hidden GitHub version, linked. */
async function linked(name: string) {
  const owner = await t.signIn(`${name}@example.org`);
  const paper = await createProject(t.pool, owner.id, name);
  const mirror = (
    await t.pool.query(
      `insert into projects (name, parent_id, version_name) values ($1, $2, 'GitHub') returning id`,
      [name, paper.id],
    )
  ).rows[0].id as string;
  await t.pool.query(
    `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
       repo_private, branch, linked_by)
     values ($1, $2, 1, 2, 'someone/paper', true, 'main', $3)`,
    [paper.id, mirror, owner.id],
  );
  return { owner, paper, mirror };
}

let hashes = 0;
const job = (projectId: string, state: string) =>
  t.pool.query(
    `insert into github_jobs (project_id, kind, state, state_hash) values ($1, 'pull', $2, $3)`,
    [projectId, state, `hash-${hashes++}`],
  );
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? e.message,
  );

test('migration 0047 only adds the four GitHub tables: every other column is as it was', async () => {
  const columns = async () =>
    (
      await t.pool.query(
        `select table_name, column_name, data_type, is_nullable, column_default
         from information_schema.columns
         where table_schema = 'public' and table_name <> all($1) order by 1, 2`,
        [TABLES],
      )
    ).rows;
  const now = await columns();
  // The database as it was at 0046.
  for (const table of TABLES) await t.pool.query(`drop table ${table}`);
  await t.pool.query("delete from schema_migrations where name like '0047%'");
  expect(await columns()).toEqual(now);
  await migrate(t.pool);
  expect(await columns()).toEqual(now);
  const made = (
    await t.pool.query(
      `select table_name from information_schema.tables where table_name = any($1) order by 1`,
      [TABLES],
    )
  ).rows.map((r) => r.table_name);
  expect(made).toEqual([...TABLES].sort());
  // Running the migrations again changes nothing.
  await migrate(t.pool);
});

test('one queued, running or waiting job per paper; authorisations nobody finished limit nothing', async () => {
  const { paper } = await linked('jobs');
  for (let i = 0; i < 3; i++) await job(paper.id, 'authorizing');
  await job(paper.id, 'queued');
  for (const state of ['queued', 'running', 'waiting'])
    expect(await code(job(paper.id, state))).toBe('23505');
  // Finished jobs do not count, and another paper has its own.
  await t.pool.query(`update github_jobs set state = 'done' where project_id = $1`, [paper.id]);
  await job(paper.id, 'running');
  expect(await code(job(paper.id, 'waiting'))).toBe('23505');
  await job(paper.id, 'failed');
  await job(paper.id, 'authorizing');
  const other = await linked('other');
  await job(other.paper.id, 'running');
  // The same state twice is refused: a callback finds exactly one job by it.
  expect(
    await code(
      t.pool.query(
        `insert into github_jobs (project_id, kind, state_hash) values ($1, 'link', 'hash-0')`,
        [other.paper.id],
      ),
    ),
  ).toBe('23505');
});

test('a linked mirror cannot be deleted on its own; deleting the paper takes link and mirror with it', async () => {
  const { owner, paper, mirror } = await linked('cascade');
  expect(await code(t.pool.query('delete from projects where id = $1', [mirror]))).toBe('23503');
  await deleteProject(t.pool, owner.id, paper.id, 'cascade');
  const left = await t.pool.query(
    `select (select count(*)::int from github_links where project_id = $1) links,
            (select count(*)::int from projects where id = $2) mirrors`,
    [paper.id, mirror],
  );
  expect(left.rows[0]).toEqual({ links: 0, mirrors: 0 });
});

test('the tables have nowhere to put a token, a code, a verifier or an email', async () => {
  const { rows } = await t.pool.query(
    `select table_name || '.' || column_name as col from information_schema.columns
     where table_name = any($1) and column_name ~ '(token|code|verifier|secret|email)'`,
    [TABLES],
  );
  expect(rows).toEqual([]);
});
