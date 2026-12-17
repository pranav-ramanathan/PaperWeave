// Linking a paper to a branch (and folder) of a GitHub repository, and what the paper's GitHub page
// shows about the link. The owner links; GitHub, asked with the owner's own token, says which
// repositories they may push to. Linking ends in a first pull, which lands GitHub's files in the
// paper's hidden GitHub version and reaches the paper only through the ordinary merge: nothing in
// the paper or on GitHub is overwritten by linking. The link row holds no token and no email.
import type pg from 'pg';
import { authorize, can, type Role } from '../authz.ts';
import type { BlobStore } from '../blobs.ts';
import { type Db, transaction } from '../db.ts';
import { AppError } from '../errors.ts';
import { versionsEnabled } from '../versions.ts';
import { type GithubLink, linkOf, visibleRepo } from './access.ts';
import type { githubApi, Repo } from './api.ts';
import { GitHubError } from './fetch.ts';
import { type JobStatus, jobStatus } from './jobs.ts';
import { createMirror } from './mirror.ts';
import type { PullResult, SyncContext } from './pull.ts';

/** A repository the person may link: one they can push to, through an installation of the App. */
export type LinkableRepo = {
  installationId: number;
  account: string;
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
};
/** No more than this many are offered: a job's result is one row of the database, not a catalogue. */
export const REPOS_SHOWN = 300;

/**
 * For the job `repos`: the repositories this person can push to, among those the App is installed
 * on. One they can only read is not offered: linking it would let them write where GitHub does not.
 */
export async function listRepos(
  ctx: Pick<SyncContext, 'api'>,
): Promise<{ login: string; repos: LinkableRepo[]; more: boolean }> {
  const { login } = await ctx.api.user();
  const repos: LinkableRepo[] = [];
  for (const installation of await ctx.api.installations())
    for (const r of await ctx.api.repositories(installation.id))
      if (r.permissions?.push)
        repos.push({
          installationId: installation.id,
          account: installation.account.login,
          id: r.id,
          fullName: r.full_name,
          private: r.private,
          defaultBranch: r.default_branch,
        });
  repos.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return { login, repos: repos.slice(0, REPOS_SHOWN), more: repos.length > REPOS_SHOWN };
}

export type LinkParams = {
  installationId: number;
  repoId: number;
  branch: string;
  folder: string;
  publicOk: boolean;
};

export const PUBLIC_WARNING = 'Everything pushed will be visible to anyone on the internet.';

/** The link form's answers, checked: nothing else is taken from it, and nothing is guessed. */
export function linkParams(raw: unknown): LinkParams {
  const p = (raw ?? {}) as Record<string, unknown>;
  const whole = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);
  const installationId = whole(p.installationId);
  const repoId = whole(p.repoId);
  if (!installationId || !repoId) throw new AppError('invalid_input', 'Choose a repository.');
  const branch = typeof p.branch === 'string' ? p.branch.trim() : '';
  // Git's own rules for a branch name, as far as they keep it one plain line.
  if (
    !branch ||
    branch.length > 255 ||
    /[\p{Cc}\s~^:?*[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$|\.lock$/u.test(branch)
  )
    throw new AppError('invalid_input', 'That is not the name of a branch.');
  const folder =
    typeof p.folder === 'string' ? p.folder.trim().replace(/^\/+|\/+$/g, '') : undefined;
  if (
    folder === undefined ||
    folder.length > 255 ||
    folder !== folder.normalize('NFC') ||
    /\p{Cc}|\\|\/\//u.test(folder) ||
    folder
      .split('/')
      .some((part) => folder !== '' && (part === '' || part === '.' || part === '..'))
  )
    throw new AppError(
      'invalid_input',
      'A folder is a path inside the repository, such as paper or docs/paper.',
    );
  return { installationId, repoId, branch, folder, publicOk: p.publicOk === true };
}

/**
 * For the job `link`: link the paper to the repository, then pull for the first time.
 *
 * Asked of GitHub with the owner's own token before anything is written: that they can see the
 * repository through that installation and push to it, that a public repository was ticked as
 * public, and that the branch exists (an empty repository has none, and nothing can be pushed to
 * one through this API). The mirror and the link are then written together, and `firstPull` lands
 * GitHub's files. If that pull fails the link stays: the page says why and offers Pull, which is
 * the same pull, rather than sending the owner through the form again.
 */
export async function link(
  ctx: SyncContext,
  projectId: string,
  raw: unknown,
  firstPull: (link: GithubLink, repo: Repo) => Promise<PullResult>,
  env: Record<string, string | undefined> = process.env,
): Promise<PullResult & { repo: string }> {
  if (!versionsEnabled(env)) throw new AppError('not_found', 'No such page.');
  const p = linkParams(raw);
  await authorize(ctx.pool, ctx.userId, projectId, 'project.settings');
  // The same link again is this job going on after GitHub told it to wait: only the pull is left.
  const existing = await linkOf(ctx.pool, projectId);
  if (
    existing &&
    (Number(existing.installation_id) !== p.installationId ||
      Number(existing.repo_id) !== p.repoId ||
      existing.branch !== p.branch ||
      existing.folder !== p.folder)
  )
    throw new AppError('conflict', 'This paper is already linked to GitHub. Unlink it first.');
  const repo = await visibleRepo(ctx.api, p.installationId, p.repoId);
  if (!repo)
    throw new AppError(
      'permission_denied',
      'Your GitHub account cannot reach that repository through the PaperWeave app.',
    );
  if (!repo.permissions?.push)
    throw new AppError(
      'permission_denied',
      `Your GitHub account cannot push to ${repo.full_name}.`,
    );
  if (!repo.private && !p.publicOk)
    throw new AppError(
      'invalid_input',
      `${repo.full_name} is public. ${PUBLIC_WARNING} Tick the box to link it.`,
    );
  try {
    await ctx.api.branchHead(repo.full_name, p.branch);
  } catch (err) {
    if (!(err instanceof GitHubError)) throw err;
    if (err.status === 409)
      throw new AppError(
        'invalid_input',
        'This repository is empty. Add a README on GitHub first.',
      );
    if (err.status === 404)
      throw new AppError('invalid_input', `${repo.full_name} has no branch named ${p.branch}.`);
    throw err;
  }
  const made = existing ?? (await write(repo));
  return { ...(await firstPull(made, repo)), repo: repo.full_name };

  function write(repo: Repo) {
    return transaction(ctx.pool, async (db) => {
      const mirror = await createMirror(db, ctx.store, ctx.userId, projectId);
      const { rows } = await db
        .query(
          `insert into github_links (project_id, mirror_id, installation_id, repo_id, repo_name,
           repo_private, public_ok, branch, folder, linked_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
          [
            projectId,
            mirror,
            p.installationId,
            repo.id,
            repo.full_name,
            repo.private,
            p.publicOk && !repo.private,
            p.branch,
            p.folder,
            ctx.userId,
          ],
        )
        .catch((err) => {
          // Two links at once: the paper's row is the primary key.
          if (err.code === '23505')
            throw new AppError('conflict', 'This paper is already linked to GitHub.');
          throw err;
        });
      return rows[0] as GithubLink;
    });
  }
}

const live = async (db: Db, projectId: string, but?: string) =>
  (
    await db.query(
      `select 1 from github_jobs
       where project_id = $1 and state in ('queued', 'running', 'waiting') and id is distinct from $2`,
      [projectId, but ?? null],
    )
  ).rowCount! > 0;

/**
 * Unlink: the link, the paper's GitHub version and its snapshots go, in one step. The paper itself
 * and the repository on GitHub are not touched. Only the owner, and not while a job is under way.
 */
export async function unlink(pool: pg.Pool, userId: string, projectId: string): Promise<void> {
  await authorize(pool, userId, projectId, 'project.settings');
  try {
    await transaction(pool, async (db) => {
      await db.query('set local lock_timeout = 5000');
      const { rows } = await db.query(
        'delete from github_links where project_id = $1 returning mirror_id',
        [projectId],
      );
      if (!rows[0]) throw new AppError('not_found', 'This paper is not linked to GitHub.');
      if (await live(db, projectId))
        throw new AppError(
          'conflict',
          'A push or pull is under way. Nothing was unlinked. Try again when it ends.',
        );
      // Its revisions go with it, and their snapshots with them.
      await db.query('delete from projects where id = $1 and parent_id = $2', [
        rows[0].mirror_id,
        projectId,
      ]);
      await db.query("select pg_notify('acl', $1)", [rows[0].mirror_id]);
    });
  } catch (err) {
    if (['55P03', '40P01'].includes((err as { code?: string }).code ?? ''))
      throw new AppError(
        'conflict',
        'The paper’s GitHub version is being changed at this moment. Nothing was unlinked. Try again in a minute.',
      );
    throw err;
  }
}

/** The owner's word that a repository now public may be synced: everything pushed is then public. */
export async function confirmPublic(pool: pg.Pool, userId: string, projectId: string) {
  await authorize(pool, userId, projectId, 'project.settings');
  const { rowCount } = await pool.query(
    `update github_links set public_ok = true, state = 'ok'
     where project_id = $1 and state = 'public_unconfirmed'`,
    [projectId],
  );
  if (!rowCount)
    throw new AppError('conflict', 'This paper’s repository is not waiting to be confirmed.');
}

/** A commit the paper's GitHub version holds, and who brought it there. */
export type SyncedCommit = {
  commit: string;
  direction: 'pull' | 'push';
  /** The person's own name, or "Someone": never anything made from an email address. */
  by: string;
  at: string;
};
export type GithubStatus = {
  canLink: boolean;
  canSync: boolean;
  /** The job under way on this paper, or else the last one that ended. */
  job: JobStatus | null;
} & (
  | { linked: false }
  | {
      linked: true;
      repo: string;
      repoId: number;
      branch: string;
      folder: string;
      private: boolean;
      state: GithubLink['state'];
      /** The commit the paper is in step with. Null: no pull has been merged yet. */
      synced: SyncedCommit | null;
      /** A pull that waits to be merged into the paper, and where. */
      waiting: (SyncedCommit & { merge: string }) | null;
      /** What the newest pull or push left alone, and why. */
      leftOut: { path: string; reason: string }[];
    }
);

/**
 * What the paper's GitHub page shows, for anyone on the paper: whether it is linked and to what,
 * the commit it is in step with, a pull waiting to be merged, the job under way, and what this
 * person may do here (GitHub still decides what their account may do there).
 */
export async function githubStatus(
  db: Db,
  userId: string,
  projectId: string,
): Promise<GithubStatus> {
  const role: Role = await authorize(db, userId, projectId, 'project.read');
  const last = (
    await db.query(
      `select id from github_jobs where project_id = $1 and state <> 'authorizing'
       order by (state in ('queued', 'running', 'waiting')) desc, created_at desc limit 1`,
      [projectId],
    )
  ).rows[0];
  const powers = {
    canLink: can(role, 'project.settings'),
    canSync: can(role, 'revision.write') && can(role, 'project.export'),
    job: last ? await jobStatus(db, userId, last.id) : null,
  };
  const l = await linkOf(db, projectId);
  if (!l) return { ...powers, linked: false };
  const { rows } = await db.query(
    `select s.revision_id, s.commit_sha, s.direction, s.left_out, s.at, u.name,
       s.revision_id = p.base_revision_id as base
     from github_snapshots s
     join revisions r on r.id = s.revision_id
     join projects p on p.id = r.project_id
     left join "user" u on u.id = s.by
     where r.project_id = $1
     order by r.number desc`,
    [l.mirror_id],
  );
  const commit = (r: (typeof rows)[number]): SyncedCommit => ({
    commit: r.commit_sha,
    direction: r.direction,
    by: (r.name as string | null)?.trim() || 'Someone',
    at: r.at.toISOString(),
  });
  const base = rows.find((r) => r.base);
  // Newer than the sync point, and a pull: its changes have not reached the paper.
  const newest = rows[0];
  const waiting = newest && !newest.base && newest.direction === 'pull' ? newest : null;
  return {
    ...powers,
    linked: true,
    repo: l.repo_name,
    repoId: Number(l.repo_id),
    branch: l.branch,
    folder: l.folder,
    private: l.repo_private,
    state: l.state,
    synced: base ? commit(base) : null,
    waiting: waiting && {
      ...commit(waiting),
      merge: `/projects/${projectId}/versions/${l.mirror_id}/merge`,
    },
    leftOut: (newest?.left_out as { path: string; reason: string }[] | undefined) ?? [],
  };
}
