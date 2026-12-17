'use server';
// What the GitHub page's buttons do. Each answers as for a page that does not exist unless GitHub
// sync is on, asks who is signed in, and leaves the deciding to the service: the role here, and at
// GitHub the person's own rights (packages/server/src/github).
import {
  AppError,
  can,
  confirmPublic,
  type JobStatus,
  jobStatus,
  linkParams,
  pushMessage,
  unlink,
} from '@paperweave/server';
import { notFound } from 'next/navigation';
import { beginGithubJob, githubOn } from '../../../../lib/github';
import { currentUser, db } from '../../../../lib/server';

type Failed = { error: string };

/** What the person got wrong comes back as its sentence; anything else is a bug and surfaces as one. */
async function answer<T>(fn: (userId: string) => Promise<T>): Promise<T | Failed> {
  if (!githubOn()) notFound();
  const user = await currentUser();
  if (!user) return { error: 'Sign in first.' };
  try {
    return await fn(user.id);
  } catch (err) {
    if (err instanceof AppError) return { error: err.message };
    throw err;
  }
}

/**
 * Start listing the repositories this person may link, linking one, a pull or a push. Returns the job and, when
 * GitHub must be asked first, where the page sends the browser (it navigates itself: a form
 * redirect to another site is refused by `form-action 'self'`).
 */
export async function startGithub(
  projectId: string,
  kind: 'repos' | 'link' | 'pull' | 'push',
  params: Record<string, unknown> = {},
): Promise<{ job: string; url: string | null } | Failed> {
  return answer(async (userId) => {
    if (!['repos', 'link', 'pull', 'push'].includes(kind))
      throw new AppError('invalid_input', 'No such kind of job.');
    // The form's answers are checked before the trip to GitHub, and again where the job runs.
    const checked =
      kind === 'link'
        ? linkParams(params)
        : kind === 'push'
          ? { message: pushMessage(params.message) }
          : {};
    return beginGithubJob(userId, projectId, kind, checked);
  });
}

/** How a job is going, for the page to show while it runs. */
export async function githubJob(jobId: string): Promise<JobStatus | Failed> {
  return answer(async (userId) => {
    const status = await jobStatus(db(), userId, jobId);
    if (status.kind !== 'repos' || !status.result || 'error' in status.result) return status;
    // The list of someone's repositories is theirs to see: only an owner asks for one.
    const { rows } = await db().query(
      `select m.role from github_jobs j join project_members m on m.project_id = j.project_id
       where j.id = $1 and m.user_id = $2 and j.requested_by = $2`,
      [jobId, userId],
    );
    return rows[0] && can(rows[0].role, 'project.settings') ? status : { ...status, result: {} };
  });
}

export async function unlinkGithub(projectId: string): Promise<{ ok: true } | Failed> {
  return answer(async (userId) => {
    await unlink(db(), userId, projectId);
    return { ok: true as const };
  });
}

export async function confirmPublicGithub(projectId: string): Promise<{ ok: true } | Failed> {
  return answer(async (userId) => {
    await confirmPublic(db(), userId, projectId);
    return { ok: true as const };
  });
}
