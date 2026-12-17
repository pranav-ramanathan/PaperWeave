// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { afterAll, beforeAll, expect, test } from 'vitest';
import * as Y from 'yjs';
import { writeZip } from '../archive.ts';
import { blobStore } from '../blobs.ts';
import { approveDataset, datasetProposal } from '../data.ts';
import { transaction } from '../db.ts';
import { fileMeta } from '../files.ts';
import { importZip, listFiles } from '../import.ts';
import { applyMerge } from '../merge-apply.ts';
import { type MergePlan, planMerge } from '../merge.ts';
import { cutRevision } from '../revisions.ts';
import { loadUpdates, TEXT } from '../sync.ts';
import { TEST_ENV, testDb } from '../testing.ts';
import { listThreads, startThread } from '../threads.ts';
import { deleteVersion, listVersions, MAX_VERSIONS, startVersion } from '../versions.ts';
import { createMirror, landFiles, mirrorOf } from './mirror.ts';
import { toRepo } from './paths.ts';

const store = blobStore(TEST_ENV);
const ON = { VERSIONS: '1' };
const MAIN = '\\documentclass{article}\n\\begin{document}\n\\input{body}\n\\end{document}\n';
const BODY = 'Alpha one.\n\nBeta two.\n';
let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };
let seq = 0;

beforeAll(async () => {
  t = await testDb();
  owner = await t.signIn('owner@example.org');
});
afterAll(() => t.close());

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );

/** A paper of these files, linked to GitHub: its mirror made and the link written, as Link will. */
async function linked(files: Record<string, string | Buffer>) {
  const zip = await writeZip(
    Object.entries(files).map(([path, bytes]) => ({ path, bytes: Buffer.from(bytes) })),
  );
  const [project] = await importZip(t.pool, store, owner.id, zip, `Paper ${++seq}`);
  const paper = project.id as string;
  const mirror = await transaction(t.pool, async (db) => {
    const mirror = await createMirror(db, store, owner.id, paper);
    await db.query(
      `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
         repo_private, branch, linked_by)
       values ($1, $2, 1, 2, 'someone/paper', true, 'main', $3)`,
      [paper, mirror, owner.id],
    );
    return mirror;
  });
  return { paper, mirror };
}

let commits = 0;
const sha = () => (++commits).toString(16).padStart(40, '0');
const baseOf = async (mirror: string) =>
  (await t.pool.query('select base_revision_id from projects where id = $1', [mirror])).rows[0]
    .base_revision_id as string;

/** GitHub's managed files landed in the mirror, as a pull does: from the mirror's base, with a snapshot. */
async function pull(mirror: string, files: Record<string, string | Buffer>, from?: string) {
  const landed = [];
  for (const [path, bytes] of Object.entries(files))
    landed.push({ path, digest: await store.put(Buffer.from(bytes)) });
  const commit = sha();
  return landFiles(t.pool, store, owner.id, mirror, landed, {
    from: from ?? (await baseOf(mirror)),
    name: `GitHub ${commit.slice(0, 7)}`,
    snapshot: { commit, tree: sha(), direction: 'pull', leftOut: [] },
  });
}

const plan = (target: string, source: string) => planMerge(t.pool, store, owner.id, target, source);
const ref = (p: MergePlan) => ({
  target: p.target.revision,
  source: p.source.revision,
  base: p.base.revision,
});
const statuses = (p: MergePlan) => Object.fromEntries(p.files.map((f) => [f.path, f.status]));
const filesOf = async (projectId: string) =>
  Object.fromEntries(
    (
      await t.pool.query('select id, path from files where project_id = $1 order by path', [
        projectId,
      ])
    ).rows.map((r) => [r.path, r.id]),
  );

test('the mirror is not one of the ten versions, is not listed, and is not deleted on its own', async () => {
  const { paper, mirror } = await linked({ 'main.tex': MAIN });
  const first = await cutRevision(t.pool, store, owner.id, paper);
  const start = (name: string) =>
    startVersion(t.pool, store, owner.id, paper, first.id, name, { env: ON, perHour: 100 });
  for (let i = 1; i <= MAX_VERSIONS; i++) await start(`v${i}`);
  expect(await code(start('one too many'))).toBe('conflict');
  const listed = await listVersions(t.pool, owner.id, paper);
  expect(listed).toHaveLength(MAX_VERSIONS);
  expect(listed.map((v) => v.id)).not.toContain(mirror);
  expect(await code(deleteVersion(t.pool, owner.id, mirror, 'GitHub'))).toBe('invalid_input');
  expect((await t.pool.query('select 1 from projects where id = $1', [mirror])).rowCount).toBe(1);
});

test('the merge page is told which version is the mirror, and the commit a merge from it brings', async () => {
  const { paper, mirror } = await linked({ 'main.tex': MAIN });
  const first = await cutRevision(t.pool, store, owner.id, paper);
  const other = await startVersion(t.pool, store, owner.id, paper, first.id, 'draft', {
    env: ON,
    perHour: 100,
  });
  const of = (version: string) => mirrorOf(t.pool, owner.id, paper, version);
  expect(await of(mirror)).toEqual({ repo: 'someone/paper', branch: 'main', commit: null });
  await pull(mirror, { 'main.tex': MAIN });
  const newest = commits - 1;
  expect((await of(mirror))?.commit).toBe(newest.toString(16).padStart(40, '0'));
  // Any other version, and anything that is no version at all, is not a mirror.
  expect(await of(other.id)).toBeNull();
  expect(await of('not-an-id')).toBeNull();
  // Someone who is not on the paper learns nothing.
  const stranger = await t.signIn('stranger@example.org');
  expect(await code(mirrorOf(t.pool, stranger.id, paper, mirror))).toBe('not_found');
});

test('first landing against the empty base: equal files are clean, a different one is a conflict, the rest added or kept', async () => {
  const { paper, mirror } = await linked({
    'main.tex': MAIN,
    'body.tex': BODY,
    'notes.tex': 'Only in the paper.\n',
  });
  await pull(mirror, {
    'main.tex': MAIN,
    'body.tex': 'Alpha one, from GitHub.\n\nBeta two.\n',
    'extra.tex': 'Only on GitHub.\n',
  });
  const p = await plan(paper, mirror);
  expect(statuses(p)).toEqual({
    'body.tex': 'conflict',
    'extra.tex': 'added',
    'main.tex': 'unchanged',
    'notes.tex': 'kept',
  });
});

test('files GitHub never sees (held data, .svg, Makefile, latexmkrc) are copied, never read as removed', async () => {
  const CSV = 'day,ms\n1,10\n';
  const { paper, mirror } = await linked({
    'main.tex': MAIN,
    'body.tex': BODY,
    'data.csv': CSV,
  });
  // Neither an import nor a new file takes these names now, but a paper made before may hold them.
  const unmanaged = {
    'fig.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    Makefile: 'all:\n\tlatexmk\n',
    latexmkrc: '$pdf_mode = 1;\n',
  };
  for (const [path, bytes] of Object.entries(unmanaged)) {
    expect(toRepo('', path, bytes.length).reason).not.toBe('');
    const meta = fileMeta(path, Buffer.from(bytes));
    await t.pool.query(
      `insert into files (project_id, path, digest, size, eol, bom, readonly_reason)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        paper,
        path,
        await store.put(Buffer.from(bytes)),
        bytes.length,
        meta.eol,
        meta.bom,
        meta.readonly,
      ],
    );
  }
  const ids = await filesOf(paper);
  const proposal = await datasetProposal(t.pool, store, owner.id, paper, ids['data.csv']);
  await approveDataset(t.pool, store, owner.id, paper, ids['data.csv'], {
    version: proposal.version,
    columns: proposal.guess.columns,
    missing: [''],
    exported: false,
  });
  // A push lands the paper's own revision R in the mirror: its managed files sent, the rest copied
  // from R. Its snapshot becomes the sync point.
  const r = await cutRevision(t.pool, store, owner.id, paper);
  const pushed = await pull(mirror, { 'main.tex': MAIN, 'body.tex': BODY }, r.id);
  await t.pool.query('update projects set base_revision_id = $2 where id = $1', [
    mirror,
    pushed.id,
  ]);
  expect(Object.keys(await filesOf(mirror)).sort()).toEqual(
    ['Makefile', 'body.tex', 'data.csv', 'fig.svg', 'latexmkrc', 'main.tex'].sort(),
  );
  // Then GitHub changes body.tex: the pull lands only GitHub's managed files.
  await pull(mirror, { 'main.tex': MAIN, 'body.tex': 'Alpha one, edited on GitHub.\n' });
  const p = await plan(paper, mirror);
  expect(p.files.filter((f) => f.status === 'removed')).toEqual([]);
  expect(statuses(p)).toEqual({
    Makefile: 'unchanged',
    'body.tex': 'taken',
    'data.csv': 'unchanged',
    'fig.svg': 'unchanged',
    latexmkrc: 'unchanged',
    'main.tex': 'unchanged',
  });
});

test('the same bytes moved on GitHub are a rename: the file keeps its id and its comment', async () => {
  const { mirror } = await linked({ 'main.tex': MAIN });
  await pull(mirror, { 'main.tex': MAIN, 'body.tex': BODY });
  const before = await filesOf(mirror);
  const doc = new Y.Doc();
  for (const u of await loadUpdates(t.pool, store, before['body.tex'])) Y.applyUpdate(doc, u);
  const text = doc.getText(TEXT);
  const at = text.toString().indexOf('Beta');
  const thread = await startThread(t.pool, store, owner.id, mirror, before['body.tex'], {
    from: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, at, 0)),
    to: Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, at + 4, -1)),
    body: 'Keep this.',
  });
  await pull(mirror, { 'main.tex': MAIN, 'sections/body.tex': BODY });
  const after = await filesOf(mirror);
  expect(after).toEqual({
    'main.tex': before['main.tex'],
    'sections/body.tex': before['body.tex'],
  });
  const threads = await listThreads(t.pool, store, owner.id, mirror, before['body.tex']);
  expect(threads.map((th) => th.id)).toEqual([thread.id]);
});

test('the merge guard: only the newest snapshot merges into the paper, and nothing merges into the mirror', async () => {
  const { paper, mirror } = await linked({ 'main.tex': MAIN, 'body.tex': BODY });
  await pull(mirror, { 'main.tex': MAIN, 'body.tex': BODY });
  // Into the mirror: refused both when planned and when applied.
  expect(await code(plan(mirror, paper))).toBe('invalid_input');
  const good = await plan(paper, mirror);
  expect(
    await code(
      applyMerge(
        t.pool,
        store,
        owner.id,
        mirror,
        paper,
        {
          target: good.source.revision,
          source: good.target.revision,
          base: good.base.revision,
        },
        {},
      ),
    ),
  ).toBe('invalid_input');
  // A mirror revision that is not a commit's (landed without a snapshot, as a discard does).
  const loose = await landFiles(t.pool, store, owner.id, mirror, [], {
    from: await baseOf(mirror),
    name: 'Discarded',
  });
  expect(await code(plan(paper, mirror))).toBe('conflict');
  expect(
    await code(
      applyMerge(t.pool, store, owner.id, paper, mirror, { ...ref(good), source: loose.id }, {}),
    ),
  ).toBe('conflict');
});

test('applying a snapshot merges it into the paper and moves the mirror base to it', async () => {
  const { paper, mirror } = await linked({ 'main.tex': MAIN, 'body.tex': BODY });
  const snap = await pull(mirror, { 'main.tex': MAIN, 'body.tex': BODY, 'extra.tex': 'New.\n' });
  const p = await plan(paper, mirror);
  expect(p.source.revision).toBe(snap.id);
  await applyMerge(t.pool, store, owner.id, paper, mirror, ref(p), {});
  expect(await baseOf(mirror)).toBe(snap.id);
  expect(Object.keys(await filesOf(paper)).sort()).toEqual(['body.tex', 'extra.tex', 'main.tex']);
  const files = await listFiles(t.pool, owner.id, paper);
  expect(files.find((f) => f.path === 'extra.tex')).toBeTruthy();
});
