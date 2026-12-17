// What the pages offer about GitHub sync, in one place. Everything is behind `GITHUB_SYNC`
// (docs/settings.md), off by default: with it off no page shows a trace and every route and
// action answers as for a page that does not exist.
import { githubEnabled, githubUrls, type JobKind, PKCE_COOKIE, startJob } from '@paperweave/server';
import { cookies } from 'next/headers';
import { baseUrl, db } from './server';

/** Whether GitHub sync is turned on (and versions with it, which a pull lands in). */
export const githubOn = () => githubEnabled();

const pkceOptions = () => ({ ...PKCE_COOKIE.options, secure: baseUrl().startsWith('https:') });

/**
 * Start a Link, Push or Pull for the signed-in person, from a server action. Returns the job and
 * where at GitHub the browser must go to authorise it (the page navigates there itself: a form
 * redirect to another site is refused by `form-action 'self'`), or no address when the job is
 * already under way. The PKCE verifier goes in a cookie only the callback can read.
 */
export async function beginGithubJob(
  userId: string,
  projectId: string,
  kind: JobKind,
  params: Record<string, unknown> = {},
): Promise<{ job: string; url: string | null }> {
  const started = await startJob(db(), userId, projectId, kind, params);
  if (started.verifier && started.cookie)
    (await cookies()).set(started.cookie, started.verifier, pkceOptions());
  return { job: started.id, url: started.url };
}

/** The callback's part: read the verifier kept for the job with this state, and forget it. */
export async function takeVerifier(state: string): Promise<string | undefined> {
  const store = await cookies();
  const name = PKCE_COOKIE.name(state);
  const verifier = store.get(name)?.value;
  if (verifier !== undefined) store.set(name, '', { ...pkceOptions(), maxAge: 0 });
  return verifier;
}

/**
 * GitHub's own pages the GitHub page links to: where a repository and a commit are shown, and
 * where the person installs the App on an account or adds a repository to it (`GITHUB_APP_SLUG`;
 * without it no such link is offered).
 */
export function githubPlaces(): { web: string; install: string | null } {
  const { web } = githubUrls();
  const slug = process.env.GITHUB_APP_SLUG?.trim();
  return {
    web,
    install: slug ? `${web}/apps/${encodeURIComponent(slug)}/installations/new` : null,
  };
}
