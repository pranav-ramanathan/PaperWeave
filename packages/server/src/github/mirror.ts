// The mirror: a linked paper's hidden version, which holds GitHub's side. GitHub's files land in it
// as a revision of their own (`landFiles`), and reach the paper only by the ordinary merge, from a
// revision whose managed files are exactly a commit's (a snapshot). It is not one of the paper's
// ten versions, is not listed with them, and is not deleted while the link stands (versions.ts).
import type pg from 'pg';
import { authorize } from '../authz.ts';
import type { BlobStore } from '../blobs.ts';
import { type Db, transaction } from '../db.ts';
import { AppError } from '../errors.ts';
import { fileMeta } from '../files.ts';
import type { RewriteOpts } from '../limits.ts';
import {
  announceRestore,
  blob,
  cut,
  finishWrites,
  holdPaper,
  keepPaper,
  type LiveFile,
  putEdited,
  type RevisionFile,
  writeFiles,
} from '../revisions.ts';
import { compactIfDue } from '../sync.ts';
import { toRepo } from './paths.ts';

/** The mirror's name among the paper's versions. */
export const MIRROR_NAME = 'GitHub';

/**
 * Make a paper's mirror, as one step of the caller's transaction (which also writes the link):
 * a version with the paper's people and roles, no files, and an empty revision 1 as its base, so
 * that the first pull merges into the paper file by file and overwrites nothing.
 */
export async function createMirror(
  db: Db,
  store: BlobStore,
  userId: string,
  paperId: string,
): Promise<string> {
  const paper = (
    await db.query(
      'select name, parent_id, compiler, language from projects where id = $1 for update',
      [paperId],
    )
  ).rows[0];
  if (!paper) throw new AppError('not_found', 'No such project.');
  if (paper.parent_id)
    throw new AppError('invalid_input', 'A version cannot be linked to GitHub. Link the paper.');
  const mirror = (
    await db
      .query(
        `insert into projects (name, parent_id, version_name, compiler, language)
         values ($1, $2, $3, $4, $5) returning id`,
        [paper.name, paperId, MIRROR_NAME, paper.compiler, paper.language],
      )
      .catch((err) => {
        if (err.code === '23505')
          throw new AppError(
            'conflict',
            `This paper has a version named "${MIRROR_NAME}". Rename it, then link the paper.`,
          );
        throw err;
      })
  ).rows[0].id as string;
  await db.query(
    `insert into project_members (project_id, user_id, role)
     select $1::uuid, user_id, role from project_members where project_id = $2`,
    [mirror, paperId],
  );
  const first = await cut(db, store, userId, mirror);
  await db.query('update projects set base_revision_id = $2 where id = $1', [mirror, first.id]);
  return mirror;
}

/**
 * Whether `versionId` is the mirror of the paper `paperId`, and if it is, what a merge from it
 * brings: the repository, the branch, and the commit its newest snapshot is of (null before any
 * has landed). For anyone on the paper; null for any other version. The mirror is not among the
 * paper's listed versions (versions.ts), so the merge page asks here.
 */
export async function mirrorOf(
  db: Db,
  userId: string,
  paperId: string,
  versionId: string,
): Promise<{ repo: string; branch: string; commit: string | null } | null> {
  await authorize(db, userId, paperId, 'project.read');
  const { rows } = await db.query(
    `select l.repo_name as repo, l.branch,
       (select s.commit_sha from github_snapshots s join revisions r on r.id = s.revision_id
        where r.project_id = l.mirror_id order by r.number desc limit 1) as commit
     from github_links l where l.project_id::text = $1 and l.mirror_id::text = $2`,
    [paperId, versionId],
  );
  return rows[0] ?? null;
}

/** What a revision of the mirror is a commit of. */
export type Snapshot = {
  commit: string;
  tree: string;
  direction: 'pull' | 'push';
  leftOut: { path: string; reason: string }[];
};

/**
 * Make the mirror's files `files` (GitHub's managed files, by path in the paper, their bytes in the
 * store) plus, from revision `from` (the mirror's base on a pull, main's frozen revision on a
 * push), every file the managed-path rule leaves out and every held data file, with `from`'s root
 * and compiler. So a file GitHub never sees reads as unchanged, never as removed. A file at the
 * same path stays the same file; one gone from a path whose exact bytes arrive at another is
 * renamed, keeping its id and its comments; the rest are added, each with the origin of the
 * paper's file at its path, so that the merge pairs them. All of it, the revision named `name` and
 * the snapshot, in one transaction.
 */
export async function landFiles(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  mirrorId: string,
  files: { path: string; digest: string }[],
  opts: {
    from: string;
    name: string;
    snapshot?: Snapshot;
    /** Make the new revision the mirror's base, in the same step: after a push, it is the sync point. */
    asBase?: boolean;
    budget?: RewriteOpts;
  },
): Promise<{ id: string; number: number }> {
  const link = (
    await pool.query('select project_id, folder from github_links where mirror_id = $1', [mirrorId])
  ).rows[0];
  if (!link) throw new AppError('not_found', 'This version is not linked to GitHub.');
  const from = (
    await pool.query(
      'select root, compiler from revisions where id = $1 and project_id = any($2::uuid[])',
      [opts.from, [mirrorId, link.project_id]],
    )
  ).rows[0];
  if (!from) throw new AppError('not_found', 'No such revision.');
  const fromFiles = (
    await pool.query(
      `select rf.path, rf.digest, f.size, coalesce(f.origin_id, f.id) as key
       from revision_files rf join all_files f on f.id = rf.file_id where rf.revision_id = $1`,
      [opts.from],
    )
  ).rows as { path: string; digest: string; size: number; key: string }[];
  // Held data, by its identity across the family: what the paper holds back stays out of GitHub.
  const held = new Set(
    (
      await pool.query(
        `select coalesce(f.origin_id, f.id) as key from datasets d join all_files f on f.id = d.file_id
         where d.project_id = any($1::uuid[]) and not d.exported`,
        [[mirrorId, link.project_id]],
      )
    ).rows.map((r) => r.key as string),
  );
  const paperFiles = new Map(
    (
      await pool.query(
        'select path, coalesce(origin_id, id) as key from files where project_id = $1',
        [link.project_id],
      )
    ).rows.map((r) => [r.path as string, r.key as string]),
  );

  const want = new Map<string, { digest: string; origin: string | null }>();
  for (const f of fromFiles)
    if (held.has(f.key) || toRepo(link.folder, f.path, Number(f.size)).reason)
      want.set(f.path, { digest: f.digest, origin: f.key });
  for (const f of files)
    if (!want.has(f.path))
      want.set(f.path, { digest: f.digest, origin: paperFiles.get(f.path) ?? null });

  const blobs = new Map<string, Uint8Array>();
  const digests = [...new Set([...want.values()].map((w) => w.digest))];
  for (let i = 0; i < digests.length; i += 16)
    await Promise.all(
      digests.slice(i, i + 16).map(async (d) => blobs.set(d, await blob(store, d))),
    );
  const ready = await putEdited(pool, store, mirrorId);

  let appendedTo: string[] = [];
  const made = await transaction(pool, async (db) => {
    const locked = await holdPaper(db, mirrorId);
    await keepPaper(db, store, userId, mirrorId, ready);
    const live = (
      await db.query('select id, path, digest, eol, bom from files where project_id = $1', [
        mirrorId,
      ])
    ).rows as LiveFile[];
    const writes: RevisionFile[] = [];
    const rest = new Map(want);
    const spare: LiveFile[] = [];
    for (const f of live) {
      const w = rest.get(f.path);
      if (!w) spare.push(f);
      else {
        writes.push({ file_id: f.id, path: f.path, digest: w.digest });
        rest.delete(f.path);
      }
    }
    // The same bytes gone from one path and arrived at another: a move.
    for (const [path, w] of rest) {
      const i = spare.findIndex((f) => f.digest === w.digest);
      if (i < 0) continue;
      writes.push({ file_id: spare[i].id, path, digest: w.digest });
      spare.splice(i, 1);
      rest.delete(path);
    }
    if (spare.length) {
      await db.query(
        'update all_files set deleted_at = now() where project_id = $1 and id = any($2::uuid[])',
        [mirrorId, spare.map((f) => f.id)],
      );
      await db.query("select pg_notify('acl', $1), pg_notify('files', $1)", [mirrorId]);
    }
    const kept = live.filter((f) => !spare.includes(f));
    // Files whose name must change step aside first, so that two files can swap names.
    const moving = writes.filter((w) => kept.find((f) => f.id === w.file_id)!.path !== w.path);
    if (moving.length)
      await db.query("update files set path = id::text || '.renaming' where id = any($1::uuid[])", [
        moving.map((w) => w.file_id),
      ]);
    const adds = [...rest].map(([path, w]) => ({ path, ...w, bytes: blobs.get(w.digest)! }));
    if (adds.length) {
      const meta = adds.map((a) => fileMeta(a.path, a.bytes));
      await db.query(
        `insert into files (project_id, path, digest, size, eol, bom, readonly_reason, origin_id)
         select $1::uuid, c.* from unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::bool[],
           $7::text[], $8::uuid[]) as c(path, digest, size, eol, bom, readonly, origin)`,
        [
          mirrorId,
          adds.map((a) => a.path),
          adds.map((a) => a.digest),
          adds.map((a) => a.bytes.length),
          meta.map((m) => m.eol),
          meta.map((m) => m.bom),
          meta.map((m) => m.readonly),
          adds.map((a) => a.origin),
        ],
      );
    }
    const written = await writeFiles(db, store, userId, writes, {
      live: kept,
      blobs,
      prepared: new Map(),
      locked,
    });
    appendedTo = await finishWrites(db, mirrorId, userId, written, ready, opts.budget ?? {});
    await db.query(
      `update projects set compiler = $2, manifest_version = manifest_version + 1,
         root_file_id = (select id from files where project_id = $1 and path = $3)
       where id = $1`,
      [mirrorId, from.compiler, from.root],
    );
    const made = await cut(db, store, userId, mirrorId, { kind: 'named', name: opts.name, ready });
    if (opts.snapshot)
      await db.query(
        `insert into github_snapshots (revision_id, project_id, commit_sha, tree_sha, direction,
           left_out, by)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          made.id,
          mirrorId,
          opts.snapshot.commit,
          opts.snapshot.tree,
          opts.snapshot.direction,
          JSON.stringify(opts.snapshot.leftOut),
          userId,
        ],
      );
    if (opts.asBase)
      await db.query('update projects set base_revision_id = $2 where id = $1', [
        mirrorId,
        made.id,
      ]);
    await announceRestore(db, mirrorId, made.number);
    return made;
  });
  for (const fileId of appendedTo) await compactIfDue(pool, fileId).catch(() => undefined);
  return made;
}

/**
 * The merge guard: nothing is merged into a mirror, and a mirror is merged from only at its newest
 * snapshot, so that what reaches the paper from GitHub is exactly a commit's content.
 */
export async function mirrorGuard(
  db: Db,
  target: string,
  source: string,
  sourceRevision: string,
): Promise<void> {
  const { rows } = await db.query(
    `select l.mirror_id as mirror,
       (select s.revision_id from github_snapshots s join revisions r on r.id = s.revision_id
        where r.project_id = l.mirror_id order by r.number desc limit 1) as newest
     from github_links l where l.mirror_id = any($1::uuid[])`,
    [[target, source]],
  );
  for (const r of rows) {
    if (r.mirror === target)
      throw new AppError(
        'invalid_input',
        'The GitHub version holds only what is on GitHub. Push to send the paper there.',
      );
    if (r.newest !== sourceRevision)
      throw new AppError(
        'conflict',
        'Only changes exactly as GitHub has them can be merged. Pull from GitHub again.',
      );
  }
}
