// The last step of a push, on its own so that it can be done late: once the branch on GitHub
// points at the commit a push made, the paper's GitHub version must hold that commit's files and
// call them the sync point. A push that moved the branch and then died (the process stopped, or
// GitHub asked it to wait too long) left that undone; the next push or pull, by anyone, finds the
// commit it recorded (`commit_pending`) at the head of the branch and does it here first.
import type pg from 'pg';
import type { BlobStore } from '../blobs.ts';
import type { Db } from '../db.ts';
import type { GithubLink } from './access.ts';
import { landFiles } from './mirror.ts';
import { toRepo } from './paths.ts';

type LeftOut = { path: string; reason: string };
/** A file of a revision of the paper, for a push: where it goes in the repository, or why it does not. */
export type PaperFile = { path: string; repo: string; digest: string; size: number };

/**
 * The files of the paper's revision `revisionId`, sorted for a push: the ones GitHub is sent, and
 * the ones it is not, each with its reason. Data the paper holds back is in neither: it is never
 * sent, never deleted and never named.
 */
export async function pushSet(
  db: Db,
  link: GithubLink,
  revisionId: string,
): Promise<{ managed: PaperFile[]; notPushed: LeftOut[]; paths: Set<string> }> {
  const files = (
    await db.query(
      `select rf.path, rf.digest, f.size, coalesce(f.origin_id, f.id) as key
       from revision_files rf join all_files f on f.id = rf.file_id
       where rf.revision_id = $1 order by rf.path`,
      [revisionId],
    )
  ).rows as { path: string; digest: string; size: number; key: string }[];
  const held = new Set(
    (
      await db.query(
        `select coalesce(f.origin_id, f.id) as key from datasets d join all_files f on f.id = d.file_id
         where d.project_id = any($1::uuid[]) and not d.exported`,
        [[link.mirror_id, link.project_id]],
      )
    ).rows.map((r) => r.key as string),
  );
  const managed: PaperFile[] = [];
  const notPushed: LeftOut[] = [];
  for (const f of files) {
    if (held.has(f.key)) continue;
    const placed = toRepo(link.folder, f.path, Number(f.size));
    if (placed.reason) notPushed.push({ path: f.path, reason: placed.reason });
    else managed.push({ path: f.path, repo: placed.path, digest: f.digest, size: Number(f.size) });
  }
  return { managed, notPushed, paths: new Set(files.map((f) => f.path)) };
}

/**
 * What a push job wrote down before it moved the branch, under the commit it made
 * (`github_jobs.params.commits`): a job run twice at once may have made two, and either may land.
 */
export type PushedNote = {
  /** The paper's revision the commit is of. */
  revision: string;
  number: number;
  tree: string;
  pushed: number;
  deleted: number;
};

/**
 * If the branch head `head` is a commit a push of this paper made, make sure the GitHub version
 * holds it: the revision's files into the mirror, the push's snapshot, and the mirror's base moved
 * to it, all in one transaction (`landFiles`). Returns the push's note, with the job it was, or
 * null if no push here made that commit.
 */
export async function finishPush(
  pool: pg.Pool,
  store: BlobStore,
  link: GithubLink,
  head: string,
  fallbackUser: string,
): Promise<(PushedNote & { job: string; notPushed: LeftOut[] }) | null> {
  const { rows } = await pool.query(
    `select j.id, j.params->'commits'->($2::text) as note, j.requested_by,
            exists (select 1 from github_snapshots s
                    where s.project_id = $3 and s.commit_sha = $2::text and s.direction = 'push') as landed
     from github_jobs j
     where j.project_id = $1 and j.kind = 'push' and j.params->'commits' ? $2::text
     order by j.created_at desc limit 1`,
    [link.project_id, head, link.mirror_id],
  );
  const note = rows[0]?.note as PushedNote | undefined;
  if (!note) return null;
  const { managed, notPushed, paths } = await pushSet(pool, link, note.revision);
  if (!rows[0].landed) {
    // What the last pull left in the repository (a Git LFS pointer, a link) is still there and
    // still not the paper's: it stays listed, so that the next push does not take it for a file
    // the paper deleted.
    const before = ((
      await pool.query(
        `select s.left_out from github_snapshots s join projects p on p.base_revision_id = s.revision_id
         where p.id = $1`,
        [link.mirror_id],
      )
    ).rows[0]?.left_out ?? []) as LeftOut[];
    const named = new Set(notPushed.map((l) => l.path));
    const leftOut = [
      ...notPushed,
      ...before.filter((l) => !paths.has(l.path) && !named.has(l.path)),
    ];
    await landFiles(pool, store, rows[0].requested_by ?? fallbackUser, link.mirror_id, managed, {
      from: note.revision,
      name: `GitHub ${head.slice(0, 7)}`,
      snapshot: { commit: head, tree: note.tree, direction: 'push', leftOut },
      asBase: true,
    });
  }
  return { ...note, job: rows[0].id, notPushed };
}
