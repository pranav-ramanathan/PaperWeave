// The fake GitHub the browser tests run against (scripts/fake-github.ts, started by
// playwright.config.ts): what a test arranges "on GitHub" and reads back from it, and the fake
// standing in for github.com in a test's browser. Nothing here reaches the real GitHub. Every test makes its own account and repositories, named with the
// run's tag, so tests side by side do not meet.
import type { BrowserContext } from '@playwright/test';
import { run } from './helpers';

export const GITHUB = `http://127.0.0.1:${process.env.E2E_GITHUB_PORT || 4190}`;

/** A file on GitHub: its text, its bytes, or null to delete it in a commit. */
export type GithubFile = string | Uint8Array | null;
type Request = { method: string; path: string; status: number; body: string };

async function call<T>(name: string, body: unknown = {}): Promise<T> {
  const answered = await fetch(`${GITHUB}/__test/${name}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!answered.ok) throw new Error(`fake GitHub, ${name}: ${answered.status}`);
  return (await answered.json()) as T;
}

const sent = (files: Record<string, GithubFile>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, f]) => [
      path,
      f instanceof Uint8Array ? { base64: Buffer.from(f).toString('base64') } : f,
    ]),
  );

let made = 0;
/** A name no other test has: for an account or a repository. */
export const githubName = (what: string) => `${what}-${run}-${++made}`;

/** A GitHub account, its login made this run's own. */
export async function githubUser(login: string, name: string | null = login) {
  const unique = githubName(login);
  const { id } = await call<{ id: number }>('user', { login: unique, name });
  return { id, login: unique };
}

/**
 * This browser is signed in to GitHub as the account `user`, and GitHub is the fake for it. The
 * web app sends the browser to github.com to be authorised, as a deployment does (a production
 * build accepts no other address); here that request is answered by the fake, which sends the
 * browser straight back with a code, as GitHub does for an app already authorised. Anything else
 * the browser asks of GitHub is refused: no test reaches the real one.
 */
export async function githubSignIn(context: BrowserContext, user: { id: number }) {
  await context.route(/^https:\/\/(?:[^/]+\.)?github\.com\//, async (route) => {
    const asked = new URL(route.request().url());
    if (asked.origin !== 'https://github.com' || asked.pathname !== '/login/oauth/authorize')
      return route.abort();
    const answered = await fetch(`${GITHUB}${asked.pathname}${asked.search}`, {
      redirect: 'manual',
      headers: { cookie: `fake_github_user=${user.id}` },
    });
    const location = answered.headers.get('location');
    await route.fulfill({
      status: answered.status,
      headers: location ? { location } : { 'content-type': 'text/html' },
      body: location ? '' : await answered.text(),
    });
  });
}

/** The PaperWeave app installed on an account; `githubRepo` puts repositories in it. */
export const githubInstall = async (account: string) =>
  (await call<{ id: number }>('installation', { account })).id;

/** The app removed from the account: its repositories are out of reach. */
export const githubUninstall = (installation: number) => call('uninstall', { installation });

/**
 * A repository `owner/name` in an installation, with one commit of `files` on `main` (none: an
 * empty repository), and who may do what in it by account id. Private unless said.
 */
export async function githubRepo(p: {
  repo: string;
  installation: number;
  access: Record<number, 'pull' | 'push' | 'admin'>;
  files?: Record<string, Exclude<GithubFile, null>>;
  private?: boolean;
}) {
  await call('repo', { ...p, files: p.files && sent(p.files) });
  return p.repo;
}

/** Someone commits on GitHub: `files` change on top of the branch. The new commit's id. */
export const githubCommit = async (
  repo: string,
  files: Record<string, GithubFile>,
  o: { branch?: string; message?: string } = {},
) =>
  (
    await call<{ sha: string }>('commit', {
      repo,
      branch: o.branch ?? 'main',
      files: sent(files),
      message: o.message,
    })
  ).sha;

/** The commit a branch is at, or undefined when there is no such branch. */
export const githubHead = async (repo: string, branch = 'main') =>
  (await call<{ sha?: string }>('head', { repo, branch })).sha;

/** A commit as GitHub holds it: its message, who made it, and each file's text. */
export async function githubRead(sha: string) {
  const got = await call<{
    commit: {
      message: string;
      parents: string[];
      author: { name: string; email: string };
    } | null;
    files?: Record<string, string>;
  }>('read', { sha });
  if (!got.commit) throw new Error(`fake GitHub has no commit ${sha}`);
  return {
    ...got.commit,
    files: Object.fromEntries(
      Object.entries(got.files ?? {}).map(([path, b]) => [
        path,
        Buffer.from(b, 'base64').toString('utf8'),
      ]),
    ),
  };
}

/** The requests GitHub got whose path names `has` (a repository, say), oldest first. */
export const githubLog = async (has?: string) =>
  (await call<{ log: Request[] }>('log', { has })).log;

export const githubSetPrivate = (repo: string, value: boolean) => call('private', { repo, value });

/**
 * The usual start: an account signed in in this browser, the app installed on it, and one
 * repository of it holding `files`.
 */
export async function githubAccount(
  context: BrowserContext,
  who: string,
  files?: Record<string, Exclude<GithubFile, null>>,
  o: { private?: boolean; name?: string } = {},
) {
  const user = await githubUser(who, o.name);
  await githubSignIn(context, user);
  const installation = await githubInstall(user.login);
  const repo = await githubRepo({
    repo: `${user.login}/${githubName('paper')}`,
    installation,
    access: { [user.id]: 'admin' },
    files,
    private: o.private,
  });
  return { user, installation, repo };
}
