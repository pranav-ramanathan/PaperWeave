// A pull: GitHub's files at one commit of the linked branch, landed in the paper's mirror as a
// revision of their own, for the ordinary merge to bring into the paper. The commit is pinned
// first and everything is read by its ids, so what lands is exactly that commit however the branch
// moves meanwhile. Every blob is checked against the id its commit gives it; one that does not
// match stops the pull with nothing landed. The whole repository is weighed from its tree before
// a single file is read.
import type pg from 'pg';
import { LIMITS } from '../archive.ts';
import { authorize } from '../authz.ts';
import type { BlobStore } from '../blobs.ts';
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import type { GithubLink } from './access.ts';
import type { githubApi, Repo, TreeEntry } from './api.ts';
import { GitHubError } from './fetch.ts';
import { blobSha } from './gitobject.ts';
import { landFiles } from './mirror.ts';
import { fromRepo, unmanagedContent } from './paths.ts';
import { finishPush } from './pushed.ts';

export type SyncContext = {
  pool: pg.Pool;
  store: BlobStore;
  /** GitHub, as the person who asked. */
  api: ReturnType<typeof githubApi>;
  userId: string;
  /** What the page shows meanwhile: `{ reading: 12, of: 40 }`. */
  progress(p: unknown): Promise<void>;
};
export type LeftOut = { path: string; reason: string };
export type PullResult = {
  commit: string;
  /** Nothing new on GitHub: the paper already has this commit. */
  upToDate: boolean;
  mirror: string;
  /** Where the changes wait to be merged into the paper, or null when there are none. */
  merge: string | null;
  leftOut: LeftOut[];
};

export const NOT_MATCHING = 'A file from GitHub does not match its commit. Nothing changed.';
const tooLarge = (why: string) => new AppError('invalid_input', `Too large to link: ${why}.`);

const mergePage = (link: GithubLink) =>
  `/projects/${link.project_id}/versions/${link.mirror_id}/merge`;
const baseOf = async (db: Db, link: GithubLink) =>
  (await db.query('select base_revision_id from projects where id = $1', [link.mirror_id])).rows[0]
    ?.base_revision_id as string;

/** The commit the paper is in step with: the one the mirror's base revision is a snapshot of. */
export async function syncedCommit(db: Db, link: GithubLink): Promise<string | null> {
  const { rows } = await db.query(
    `select s.commit_sha from projects p join github_snapshots s on s.revision_id = p.base_revision_id
     where p.id = $1`,
    [link.mirror_id],
  );
  return (rows[0]?.commit_sha as string | undefined) ?? null;
}

/**
 * The pull that waits to be merged, if one does: the mirror's newest revision is a pulled commit
 * and is not yet its base. (After a discard the newest revision is no commit's, so nothing waits.)
 */
export async function waitingPull(
  db: Db,
  link: GithubLink,
): Promise<{ commit: string; revisionId: string } | null> {
  const { rows } = await db.query(
    `select r.id, s.commit_sha, s.direction, p.base_revision_id as base
     from revisions r join projects p on p.id = r.project_id
       left join github_snapshots s on s.revision_id = r.id
     where r.project_id = $1 order by r.number desc limit 1`,
    [link.mirror_id],
  );
  const r = rows[0];
  if (!r || r.direction !== 'pull' || r.id === r.base) return null;
  return { commit: r.commit_sha, revisionId: r.id };
}

/**
 * Sort a commit's tree into the paper's files and the ones left where they are, and refuse the
 * whole of it when it cannot be a paper: before anything is downloaded.
 */
export function readTree(
  folder: string,
  tree: { tree: TreeEntry[]; truncated: boolean },
): { managed: { path: string; sha: string; size: number }[]; leftOut: LeftOut[] } {
  if (tree.truncated) throw tooLarge('GitHub cannot list all of this repository’s files at once');
  const managed: { path: string; sha: string; size: number }[] = [];
  const leftOut: LeftOut[] = [];
  let bytes = 0;
  for (const entry of tree.tree) {
    const placed = fromRepo(folder, entry);
    if (!placed) continue;
    if (placed.reason) leftOut.push(placed);
    else {
      managed.push({ path: placed.path, sha: entry.sha, size: entry.size ?? 0 });
      bytes += entry.size ?? 0;
    }
  }
  if (managed.length > LIMITS.files) throw tooLarge(`it holds more than ${LIMITS.files} files`);
  if (bytes > LIMITS.totalBytes) throw tooLarge('its files come to more than 300 MB');
  // A paper's file names are one name whatever their capitals: two that differ only so, or a
  // file named as a folder is, cannot both be in it.
  const names = new Map<string, { name: string; file: boolean }>();
  const claim = (name: string, file: boolean) => {
    const key = name.normalize('NFC').toLowerCase();
    const had = names.get(key);
    if (!had) names.set(key, { name, file });
    else if (had.file !== file)
      throw new AppError(
        'invalid_input',
        `GitHub has both a file and a folder named "${name}". Rename one on GitHub, then pull again.`,
      );
    else if (had.name !== name)
      throw new AppError(
        'invalid_input',
        `GitHub has "${had.name}" and "${name}", which differ only in capitals. Rename one on GitHub, then pull again.`,
      );
  };
  for (const { path } of managed) {
    claim(path, true);
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1))
      claim(path.slice(0, i), false);
  }
  return { managed, leftOut };
}

/**
 * Pull the linked branch into the mirror. May be run again from its start after GitHub asked to
 * wait: what was read is remembered by its Git id (`github_blobs`), and is not read twice.
 */
export async function pull(ctx: SyncContext, link: GithubLink, repo: Repo): Promise<PullResult> {
  const { pool, store, api } = ctx;
  const name = repo.full_name;
  const done = (commit: string, upToDate: boolean, leftOut: LeftOut[] = []): PullResult => ({
    commit,
    upToDate,
    mirror: link.mirror_id,
    merge: upToDate ? null : mergePage(link),
    leftOut,
  });

  const head = await api.branchHead(name, link.branch).catch((err) => {
    if (err instanceof GitHubError && err.status === 409)
      throw new AppError('conflict', 'This repository is empty. Add a README on GitHub first.');
    if (err instanceof GitHubError && err.status === 404)
      throw new AppError('not_found', `${name} has no branch named ${link.branch}.`);
    throw err;
  });
  // A push that moved the branch to this commit and never got to say so: said now, so that the
  // paper's own commit does not come back to it as a change from GitHub.
  await finishPush(pool, store, link, head, ctx.userId);
  if (head === (await syncedCommit(pool, link))) return done(head, true);
  const waiting = await waitingPull(pool, link);
  if (waiting?.commit === head) {
    const { rows } = await pool.query(
      'select left_out from github_snapshots where revision_id = $1',
      [waiting.revisionId],
    );
    return done(head, false, rows[0].left_out);
  }

  const commit = await api.commit(name, head);
  const { managed, leftOut } = readTree(link.folder, await api.tree(name, commit.tree.sha));

  const known = new Map(
    (
      await pool.query('select git_sha, digest from github_blobs where git_sha = any($1::text[])', [
        managed.map((m) => m.sha),
      ])
    ).rows.map((r) => [r.git_sha as string, r.digest as string]),
  );
  const missing = [...new Set(managed.map((m) => m.sha))].filter((sha) => !known.has(sha));
  // Files that turn out to stand for something kept elsewhere (Git LFS), by their Git id.
  const pointers = new Map<string, string>();
  let read = 0;
  for (const sha of missing) {
    await ctx.progress({ reading: ++read, of: missing.length });
    const bytes = await api.blob(name, sha, LIMITS.fileBytes).catch((err) => {
      // Longer than its tree said, or gone: not the file this commit names.
      if (err instanceof GitHubError && (err.status === 200 || err.status === 404))
        throw new AppError('conflict', NOT_MATCHING);
      throw err;
    });
    if (blobSha(bytes) !== sha) throw new AppError('conflict', NOT_MATCHING);
    const pointer = unmanagedContent(bytes);
    if (pointer) {
      pointers.set(sha, pointer);
      continue;
    }
    const digest = await store.put(bytes);
    await pool.query(
      `insert into github_blobs (git_sha, digest, bytes) values ($1, $2, $3)
       on conflict (git_sha) do nothing`,
      [sha, digest, bytes.length],
    );
    known.set(sha, digest);
  }

  const files: { path: string; digest: string }[] = [];
  for (const m of managed) {
    const pointer = pointers.get(m.sha);
    if (pointer) leftOut.push({ path: m.path, reason: pointer });
    else files.push({ path: m.path, digest: known.get(m.sha)! });
  }
  await landFiles(pool, store, ctx.userId, link.mirror_id, files, {
    from: await baseOf(pool, link),
    name: `GitHub ${head.slice(0, 7)}`,
    snapshot: { commit: head, tree: commit.tree.sha, direction: 'pull', leftOut },
  });
  return done(head, false, leftOut);
}

/**
 * Discard a pull that waits to be merged: the mirror's files go back to its base revision, the
 * last state the paper and GitHub agreed on, and no snapshot is cut, so nothing of it can be
 * merged. A later pull reads the same commit again. The owner and editors, as for a merge.
 */
export async function discardPull(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
): Promise<void> {
  await authorize(pool, userId, projectId, 'revision.write');
  const link = (await pool.query('select * from github_links where project_id = $1', [projectId]))
    .rows[0] as GithubLink | undefined;
  if (!link) throw new AppError('not_found', 'This paper is not linked to GitHub.');
  const waiting = await waitingPull(pool, link);
  if (!waiting) throw new AppError('conflict', 'No changes from GitHub are waiting.');
  const base = await baseOf(pool, link);
  const { rows } = await pool.query(
    'select path, digest from revision_files where revision_id = $1',
    [base],
  );
  await landFiles(pool, store, userId, link.mirror_id, rows, {
    from: base,
    name: `Discarded GitHub ${waiting.commit.slice(0, 7)}`,
  });
}
