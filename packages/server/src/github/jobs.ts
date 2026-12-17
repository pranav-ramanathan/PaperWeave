// A GitHub job: one Link, Push or Pull, from the person's authorisation at GitHub to its end. The
// web app starts it and hands GitHub's code on; `gitsync` (apps/gitsync) alone holds the client
// secret, trades the code for the person's token and does the work. What is written to the
// database is the job and sha256 of its OAuth state: never the state, the code, the PKCE verifier
// or a token. The code and the verifier travel once, in a NOTIFY payload, which no table and so no
// backup ever holds.
import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { authorize } from '../authz.ts';
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import { versionsEnabled } from '../versions.ts';
import { authorizeUrl } from './api.ts';
import { githubUrls } from './fetch.ts';

type Env = Record<string, string | undefined>;

const flag = (name: string, value: string | undefined): boolean => {
  const v = value?.trim();
  if (v === undefined || v === '' || v === '0') return false;
  if (v === '1') return true;
  throw new Error(`${name} must be 1 or 0, not "${v}"`);
};

/**
 * Whether GitHub sync is on: `GITHUB_SYNC=1`, the App's client id set, and versions on (a pull
 * lands in a version). Until all three hold no page, route or action offers or answers anything.
 * A value other than 1 or 0 is a mistake in the deployment and stops whoever asks.
 */
export function githubEnabled(env: Env = process.env): boolean {
  const on = flag('GITHUB_SYNC', env.GITHUB_SYNC);
  return on && !!env.GITHUB_APP_CLIENT_ID?.trim() && versionsEnabled(env);
}

/**
 * Whether `gitsync` keeps each person's token in its memory until it expires (8 hours) instead of
 * ending it with the job, so that their next Push or Pull needs no trip through GitHub. Off unless
 * `GITHUB_TOKEN_CACHE=1`. Nothing is written anywhere either way, and no refresh token is kept.
 */
export const tokenCacheOn = (env: Env = process.env): boolean =>
  flag('GITHUB_TOKEN_CACHE', env.GITHUB_TOKEN_CACHE);

/** Where GitHub sends the browser back to: the same address at authorisation and at the exchange. */
export function callbackUrl(env: Env = process.env): string {
  const base = env.BETTER_AUTH_URL?.trim().replace(/\/$/, '');
  if (!base) throw new Error('BETTER_AUTH_URL is not set');
  return `${base}/api/github/callback`;
}

export const JOB_KINDS = ['repos', 'link', 'pull', 'push'] as const;
export type JobKind = (typeof JOB_KINDS)[number];
export type JobState = 'authorizing' | 'queued' | 'running' | 'waiting' | 'done' | 'failed';

/** GitHub's codes last 10 minutes, so an authorisation older than that cannot be finished. */
export const AUTHORIZE_MINUTES = 10;
/** How long `gitsync` has to take a job that was handed to it before the job is called off. */
export const CLAIM_SECONDS = 10;
/** The channel a job is handed to `gitsync` on. */
export const JOB_CHANNEL = 'github_job';
/** What travels on it: a code and its verifier, or (token cache on) only the job, to ask whether a token is kept. */
export type JobNotice = { job: string; code?: string; verifier?: string };

/**
 * The verifier's cookie: readable only by the callback, gone in 10 minutes. One cookie for each
 * job, named from the hash of its state, so that a second tab's authorisation does not write over
 * the first's.
 */
export const PKCE_COOKIE = {
  name: (state: string) => `pw_github_pkce_${sha256(state).slice(0, 16)}`,
  options: {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/api/github/callback',
    maxAge: AUTHORIZE_MINUTES * 60,
  },
};

export const NOT_ANSWERING = 'GitHub sync is not answering. Nothing changed. Try again.';

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * Whether this person may ask for this kind of job on this paper: the owner links (and lists
 * repositories to link); the owner and editors push and pull. `gitsync` asks again before it runs
 * the job. A version is never linked, only the paper.
 */
export async function requireJobRole(
  db: Db,
  userId: string,
  projectId: string,
  kind: JobKind,
): Promise<void> {
  if (kind === 'repos' || kind === 'link')
    await authorize(db, userId, projectId, 'project.settings');
  else {
    await authorize(db, userId, projectId, 'revision.write');
    await authorize(db, userId, projectId, 'project.export');
  }
  const { rows } = await db.query('select parent_id from projects where id = $1', [projectId]);
  if (!rows[0] || rows[0].parent_id) throw new AppError('not_found', 'No such project.');
}

export type StartedJob = {
  id: string;
  /** Where to send the browser, with `verifier` to keep in the cookie named `cookie`. Null: the job is already under way. */
  url: string | null;
  verifier: string | null;
  cookie: string | null;
};

/**
 * Start a job: check the role, write the job as `authorizing`, and say where at GitHub the person
 * authorises it. With the token cache on, `gitsync` is first asked whether it still holds this
 * person's token; if it does the job is under way at once and there is nowhere to go.
 */
export async function startJob(
  pool: pg.Pool,
  userId: string,
  projectId: string,
  kind: JobKind,
  params: Record<string, unknown> = {},
  env: Env = process.env,
): Promise<StartedJob> {
  if (!githubEnabled(env)) throw new AppError('not_found', 'No such page.');
  if (!JOB_KINDS.includes(kind)) throw new AppError('invalid_input', 'No such kind of job.');
  await requireJobRole(pool, userId, projectId, kind);
  const json = JSON.stringify(params);
  if (json.length > 4096) throw new AppError('invalid_input', 'That is too long.');
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  // Authorisations nobody finished are of no use after their 10 minutes.
  await pool.query(
    "delete from github_jobs where state = 'authorizing' and created_at < now() - interval '1 hour'",
  );
  const id = (
    await pool.query(
      `insert into github_jobs (project_id, kind, requested_by, state_hash, params)
       values ($1, $2, $3, $4, $5) returning id`,
      [projectId, kind, userId, sha256(state), json],
    )
  ).rows[0].id as string;
  if (tokenCacheOn(env)) {
    await notify(pool, { job: id });
    for (let i = 0; i < 15; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const { rows } = await pool.query('select state from github_jobs where id = $1', [id]);
      if (rows[0]?.state !== 'authorizing') return { id, url: null, verifier: null, cookie: null };
    }
  }
  const url = authorizeUrl(githubUrls(env), {
    clientId: env.GITHUB_APP_CLIENT_ID!.trim(),
    redirectUri: callbackUrl(env),
    state,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  return { id, url, verifier, cookie: PKCE_COOKIE.name(state) };
}

const notify = (db: Db, notice: JobNotice) =>
  db.query('select pg_notify($1, $2)', [JOB_CHANNEL, JSON.stringify(notice)]);

/**
 * Move a job from `authorizing` to `queued`, if its paper has no job under way; otherwise end it,
 * saying who is at work. Returns whether it is queued.
 */
export async function enqueueJob(db: Db, jobId: string): Promise<boolean> {
  // A job handed over that `gitsync` never took (it was not running) must not hold the paper once
  // its 10 seconds are up, whether or not anyone is still looking at its page.
  await db.query(
    `update github_jobs set state = 'failed', result = $2, lease_until = null
     where state = 'queued' and lease_until < now()
       and project_id = (select project_id from github_jobs where id = $1)`,
    [jobId, JSON.stringify({ error: NOT_ANSWERING })],
  );
  try {
    const { rowCount } = await db.query(
      `update github_jobs set state = 'queued', lease_until = now() + $2 * interval '1 second'
       where id = $1 and state = 'authorizing'`,
      [jobId, CLAIM_SECONDS],
    );
    return rowCount === 1;
  } catch (err) {
    // One job under way per paper (the index github_jobs_live).
    if ((err as { code?: string }).code !== '23505') throw err;
    const { rows } = await db.query(
      `select j.kind, u.name from github_jobs j left join "user" u on u.id = j.requested_by
       where j.state in ('queued', 'running', 'waiting')
         and j.project_id = (select project_id from github_jobs where id = $1)`,
      [jobId],
    );
    const doing = { push: 'pushing', pull: 'pulling', link: 'linking', repos: 'linking' }[
      (rows[0]?.kind as JobKind) ?? 'push'
    ];
    // A name the person gave, never one made from an email address.
    const who = (rows[0]?.name as string | null)?.trim() || 'Someone';
    await failJob(db, jobId, `${who} is ${doing}. Try again when it ends.`, 'authorizing');
    return false;
  }
}

const ONLY = {
  any: 'true',
  authorizing: "state = 'authorizing'",
  unclaimed: "state = 'queued' and lease_until < now()",
};

/** End a job as failed with one sentence for the person. `only` narrows which jobs it may end. */
export async function failJob(
  db: Db,
  jobId: string,
  error: string,
  only: keyof typeof ONLY = 'any',
): Promise<void> {
  await db.query(
    `update github_jobs set state = 'failed', result = $2, lease_until = null, wait_until = null
     where id = $1 and state not in ('done', 'failed') and ${ONLY[only]}`,
    [jobId, JSON.stringify({ error })],
  );
}

const NOT_STARTED_HERE =
  'This GitHub sign-in was not started from this browser, was already used, or is over 10 minutes old. Nothing changed. Try again.';

/**
 * GitHub sent the browser back with a code: check that the state is this person's own job, under
 * 10 minutes old and not used before, queue it and hand `{job, code, verifier}` to `gitsync` in a
 * NOTIFY payload only. Returns the job, to show how it goes.
 */
export async function handOff(
  pool: pg.Pool,
  userId: string,
  p: { state: string; code: string; verifier: string | undefined },
): Promise<{ id: string; projectId: string }> {
  const job = await pending(pool, userId, p.state);
  if (!p.verifier)
    // The cookie is gone (cleared, or another browser): GitHub's code cannot be used without it.
    await failJob(
      pool,
      job.id,
      'This browser no longer holds what finishes the GitHub sign-in. Nothing changed. Try again.',
      'authorizing',
    );
  else if (await enqueueJob(pool, job.id))
    await notify(pool, { job: job.id, code: p.code, verifier: p.verifier });
  return job;
}

/** The person said no at GitHub, or GitHub reported an error: the job ends, with nothing done. */
export async function abandon(
  pool: pg.Pool,
  userId: string,
  state: string,
): Promise<{ id: string; projectId: string }> {
  const job = await pending(pool, userId, state);
  await failJob(
    pool,
    job.id,
    'GitHub did not authorise PaperWeave. Nothing changed.',
    'authorizing',
  );
  return job;
}

async function pending(db: Db, userId: string, state: string) {
  const { rows } = await db.query(
    `select id, project_id from github_jobs
     where state_hash = $1 and requested_by = $2 and state = 'authorizing'
       and created_at > now() - $3 * interval '1 minute'`,
    [sha256(state), userId, AUTHORIZE_MINUTES],
  );
  if (!rows[0]) throw new AppError('not_found', NOT_STARTED_HERE);
  return { id: rows[0].id as string, projectId: rows[0].project_id as string };
}

export type JobStatus = {
  id: string;
  kind: JobKind;
  state: JobState;
  progress: unknown;
  result: Record<string, unknown> | null;
  waitUntil: string | null;
  createdAt: string;
};

/**
 * How a job is going, for anyone on its paper. A job handed to `gitsync` that it has not taken in
 * 10 seconds is called off here: `gitsync` is not running, and the code expires unused.
 */
export async function jobStatus(db: Db, userId: string, jobId: string): Promise<JobStatus> {
  const found = await db.query('select project_id from github_jobs where id = $1', [jobId]);
  if (!found.rows[0]) throw new AppError('not_found', 'No such job.');
  await authorize(db, userId, found.rows[0].project_id, 'project.read');
  await failJob(db, jobId, NOT_ANSWERING, 'unclaimed');
  const r = (
    await db.query(
      `select id, kind, state, progress, result, wait_until, created_at from github_jobs
       where id = $1`,
      [jobId],
    )
  ).rows[0];
  return {
    id: r.id,
    kind: r.kind,
    state: r.state,
    progress: r.progress,
    result: r.result,
    waitUntil: r.wait_until?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
  };
}
