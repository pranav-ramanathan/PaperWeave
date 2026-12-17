// What GitHub lets this person do with a linked repository, asked with their own token before
// every job: GitHub decides who reads and who pushes, never PaperWeave.
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import type { githubApi, Repo } from './api.ts';
import { GitHubError } from './fetch.ts';

export type GithubLink = {
  project_id: string;
  mirror_id: string;
  installation_id: string;
  repo_id: string;
  repo_name: string;
  repo_private: boolean;
  public_ok: boolean;
  branch: string;
  folder: string;
  state: 'ok' | 'reconnect' | 'public_unconfirmed';
};

export async function linkOf(db: Db, projectId: string): Promise<GithubLink | null> {
  const { rows } = await db.query('select * from github_links where project_id = $1', [projectId]);
  return (rows[0] as GithubLink | undefined) ?? null;
}

/**
 * The repository among those of an installation this person's token can see, by GitHub's id (a
 * rename does not lose it), or null: the app was removed, or this person cannot read it.
 */
export async function visibleRepo(
  api: ReturnType<typeof githubApi>,
  installationId: number,
  repoId: number,
): Promise<Repo | null> {
  try {
    return (await api.repositories(installationId)).find((r) => r.id === repoId) ?? null;
  } catch (err) {
    // An installation this token cannot see answers 404, or 403 once the app is suspended.
    if (err instanceof GitHubError && (err.status === 404 || err.status === 403)) return null;
    throw err;
  }
}

/**
 * Check a linked repository for this person before a job touches it: they can read it (and push,
 * for a push), and it is private or the owner has confirmed a public one. The link's name and
 * visibility are refreshed. `isOwner`: the paper's owner losing sight of the repository means the
 * app was removed, and the link then says "reconnect" to everyone; anyone else has only been told
 * that their own account cannot reach it.
 */
export async function checkAccess(
  db: Db,
  api: ReturnType<typeof githubApi>,
  link: GithubLink,
  need: { push: boolean; isOwner: boolean },
): Promise<Repo> {
  const repo = await visibleRepo(api, Number(link.installation_id), Number(link.repo_id));
  if (!repo) {
    if (need.isOwner)
      await db.query("update github_links set state = 'reconnect' where project_id = $1", [
        link.project_id,
      ]);
    throw new AppError(
      'permission_denied',
      need.isOwner
        ? `The app cannot reach ${link.repo_name}: reconnect.`
        : `Your GitHub account cannot reach ${link.repo_name} through the PaperWeave app.`,
    );
  }
  const state = repo.private || link.public_ok ? 'ok' : 'public_unconfirmed';
  await db.query(
    `update github_links set repo_name = $2, repo_private = $3, state = $4 where project_id = $1`,
    [link.project_id, repo.full_name, repo.private, state],
  );
  if (state !== 'ok')
    throw new AppError(
      'conflict',
      'This repository is now public. The owner must confirm before syncing.',
    );
  if (need.push && !repo.permissions?.push)
    throw new AppError(
      'permission_denied',
      `Your GitHub account cannot push to ${repo.full_name}.`,
    );
  return repo;
}
