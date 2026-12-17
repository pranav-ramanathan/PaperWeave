// Runs GitHub jobs. A job arrives from the web app as a notification carrying GitHub's code and
// its PKCE verifier; here, and only here, the code is traded for the person's own token with the
// client secret. The token lives in this process's memory for the length of the job and is ended
// at GitHub when the job ends, whether it worked or not. Nothing here writes a code, a verifier or
// a token to the database, the disk or the log.
import {
  AppError,
  type BlobStore,
  callbackUrl,
  can,
  checkAccess,
  enqueueJob,
  exchangeCode,
  failJob,
  ghClient,
  type GhFetch,
  githubApi,
  type GithubLink,
  GitHubError,
  githubUrls,
  GitHubWait,
  type JobKind,
  type JobNotice,
  linkOf,
  NOT_ANSWERING,
  type Repo,
  requireJobRole,
  revokeToken,
  tokenCacheOn,
} from '@paperweave/server';
import type pg from 'pg';

type Env = Record<string, string | undefined>;

/** What `gitsync` needs to start. Anything missing stops it there, saying what. */
export function gitsyncSettings(env: Env = process.env) {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  if (env.GITHUB_SYNC?.trim() !== '1')
    throw new Error('GITHUB_SYNC is not 1: GitHub sync is off, and gitsync has nothing to do');
  need('DATABASE_URL');
  return {
    clientId: need('GITHUB_APP_CLIENT_ID'),
    clientSecret: need('GITHUB_APP_CLIENT_SECRET'),
    redirectUri: callbackUrl(env),
    urls: githubUrls(env),
    cache: tokenCacheOn(env),
  };
}

export type Job = {
  id: string;
  projectId: string;
  kind: JobKind;
  params: Record<string, unknown>;
  requestedBy: string;
  commitPending: string | null;
};
export type JobContext = {
  pool: pg.Pool;
  store: BlobStore;
  job: Job;
  /** GitHub, as the person who asked: every call is theirs, with their rights. */
  api: ReturnType<typeof githubApi>;
  me: { id: number; login: string; name: string | null };
  /** The paper's link, and its repository as GitHub shows it to this person now (pull and push). */
  link: GithubLink | null;
  repo: Repo | null;
  /** What the page shows while the job runs, e.g. { reading: 12, of: 40 }. */
  progress(p: unknown): Promise<void>;
};
/** Does one kind of job and returns its result. It may be run again from the start after a wait. */
export type Handler = (ctx: JobContext) => Promise<Record<string, unknown>>;

/** GitHub's tokens last 8 hours; one is not used in its last five minutes. */
const TOKEN_MS = 8 * 3600_000 - 5 * 60_000;
const RESTARTED = 'GitHub sync restarted before this finished. Try again.';

type Held = { token: string; until: number };

export function gitsync(opts: {
  pool: pg.Pool;
  store: BlobStore;
  env?: Env;
  handlers: Partial<Record<JobKind, Handler>>;
  /** How long a job is held without word from its runner before another may take it. */
  leaseMs?: number;
  /** How long one request sleeps through GitHub's rate limit before the job is set to wait instead. */
  maxWaitMs?: number;
  now?: () => number;
}) {
  const { pool, store, handlers, leaseMs = 30_000, now = Date.now } = opts;
  const settings = gitsyncSettings(opts.env ?? process.env);
  // By job: what the web app handed over, then the token it was traded for.
  const handed = new Map<string, { code: string; verifier: string }>();
  const tokens = new Map<string, Held>();
  // By PaperWeave user, only with GITHUB_TOKEN_CACHE=1.
  const kept = new Map<string, Held>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const renewals = new Set<ReturnType<typeof setInterval>>();
  const running = new Set<Promise<void>>();
  // One job's work at a time: a hostile repository gets one job's memory, not every job's.
  let slot: Promise<void> = Promise.resolve();
  let stopped = false;

  const lease = `now() + ${Number(leaseMs)} * interval '1 millisecond'`;

  /** Take the job, if it is free to take: queued, or held by a runner that has gone quiet. */
  async function claim(jobId: string, resume: boolean): Promise<Job | null> {
    const { rows } = await pool.query(
      `update github_jobs
       set state = 'running', lease_until = ${lease}, wait_until = null, attempts = attempts + 1
       where id = $1 and (state = 'queued' or ($2::boolean and state = 'waiting')
         or (state in ('running', 'waiting') and lease_until < now()))
       returning id, project_id, kind, params, requested_by, commit_pending`,
      [jobId, resume],
    );
    const r = rows[0];
    if (!r || !r.requested_by) {
      if (r) await failJob(pool, jobId, 'The person who asked for this has left PaperWeave.');
      return null;
    }
    return {
      id: r.id,
      projectId: r.project_id,
      kind: r.kind,
      params: r.params,
      requestedBy: r.requested_by,
      commitPending: r.commit_pending,
    };
  }

  async function release(job: Job, held: Held | undefined, gh: GhFetch) {
    tokens.delete(job.id);
    if (!held) return;
    if (settings.cache && held.until > now()) {
      kept.set(job.requestedBy, held);
      return;
    }
    // Ended now rather than in 8 hours. If GitHub cannot be reached, it still ends by itself.
    await revokeToken(gh, { ...settings, token: held.token }).catch((err) =>
      console.error(`job ${job.id}: the token could not be ended at GitHub:`, explainLog(err)),
    );
  }

  async function run(jobId: string, resume = false): Promise<void> {
    const job = await claim(jobId, resume);
    if (!job) {
      if (!resume) handed.delete(jobId);
      return;
    }
    const renew = setInterval(
      () =>
        void pool
          .query(
            `update github_jobs set lease_until = ${lease}
             where id = $1 and state in ('running', 'waiting')`,
            [job.id],
          )
          .catch(() => undefined),
      leaseMs / 3,
    );
    renewals.add(renew);
    const endRenewal = () => {
      clearInterval(renew);
      renewals.delete(renew);
    };
    const gh = ghClient({ urls: settings.urls, maxWaitMs: opts.maxWaitMs });
    let held = tokens.get(job.id);
    let waiting = false;
    try {
      // The code is traded at once: it lasts 10 minutes, and the job may wait its turn for longer.
      const creds = handed.get(job.id);
      handed.delete(job.id);
      if (!held && creds) {
        const token = await exchangeCode(gh, settings.urls, { ...settings, ...creds });
        held = { token, until: now() + TOKEN_MS };
        tokens.set(job.id, held);
      }
      if (!held) throw new AppError('unavailable', RESTARTED);
      const mine = held;
      const work = slot.then(async () => {
        const api = githubApi(gh, mine.token);
        const me = await api.user();
        // Asked again here: the role may have changed since the button was pressed.
        await requireJobRole(pool, job.requestedBy, job.projectId, job.kind);
        const link = await linkOf(pool, job.projectId);
        let repo: Repo | null = null;
        if (link && (job.kind === 'pull' || job.kind === 'push')) {
          const role = (
            await pool.query(
              'select role from project_members where project_id = $1 and user_id = $2',
              [job.projectId, job.requestedBy],
            )
          ).rows[0]?.role;
          repo = await checkAccess(pool, api, link, {
            push: job.kind === 'push',
            isOwner: !!role && can(role, 'project.settings'),
          });
        }
        const handler = handlers[job.kind];
        if (!handler) throw new AppError('unavailable', 'This is not built yet.');
        return handler({
          pool,
          store,
          job,
          api,
          me,
          link,
          repo,
          progress: async (p) =>
            void (await pool.query('update github_jobs set progress = $2 where id = $1', [
              job.id,
              JSON.stringify(p),
            ])),
        });
      });
      slot = work.then(
        () => undefined,
        () => undefined,
      );
      const result = await work;
      await pool.query(
        `update github_jobs set state = 'done', result = $2, lease_until = null
         where id = $1 and state = 'running'`,
        [job.id, JSON.stringify(result)],
      );
    } catch (err) {
      if (err instanceof GitHubWait && held && err.until < held.until && !stopped) {
        // GitHub's rate limit: the job waits, holding its token, and goes on by itself.
        waiting = true;
        await pool.query(
          `update github_jobs set state = 'waiting', wait_until = to_timestamp($2 / 1000.0)
           where id = $1 and state = 'running'`,
          [job.id, err.until],
        );
        const timer = setTimeout(
          () => {
            timers.delete(timer);
            endRenewal();
            start(job.id, true);
          },
          Math.max(0, err.until - now()),
        );
        timers.add(timer);
        return;
      }
      if (err instanceof GitHubError && err.status === 401) kept.delete(job.requestedBy);
      const known =
        err instanceof AppError || err instanceof GitHubError || err instanceof GitHubWait;
      if (!known) console.error(`job ${job.id} (${job.kind}) failed:`, explainLog(err));
      await failJob(pool, job.id, explain(err));
    } finally {
      if (!waiting) {
        endRenewal();
        await release(job, held, gh);
      }
    }
  }

  function start(jobId: string, resume = false) {
    const p: Promise<void> = run(jobId, resume)
      .catch((err) => console.error(`job ${jobId}:`, explainLog(err)))
      .finally(() => running.delete(p));
    running.add(p);
  }

  return {
    /** A notification from the web app: a job with its code, or a question whether a token is kept. */
    async heard(payload: string) {
      if (stopped) return;
      let notice: JobNotice;
      try {
        notice = JSON.parse(payload) as JobNotice;
      } catch {
        return;
      }
      if (typeof notice.job !== 'string') return;
      if (notice.code && notice.verifier) {
        handed.set(notice.job, { code: notice.code, verifier: notice.verifier });
        start(notice.job);
        return;
      }
      if (!settings.cache) return;
      const { rows } = await pool.query(
        "select requested_by from github_jobs where id = $1 and state = 'authorizing'",
        [notice.job],
      );
      const held = kept.get(rows[0]?.requested_by);
      if (!held || held.until <= now()) return;
      if (!(await enqueueJob(pool, notice.job))) return;
      tokens.set(notice.job, held);
      start(notice.job);
    },
    /**
     * What a notification cannot bring: jobs whose runner went quiet (taken here, and ended,
     * since their token went with the runner), and jobs handed over that nobody took.
     */
    async sweep() {
      if (stopped) return;
      const { rows } = await pool.query(
        `select id from github_jobs where state in ('running', 'waiting') and lease_until < now()`,
      );
      for (const r of rows) start(r.id);
      await pool.query(
        `update github_jobs set state = 'failed', result = $1, lease_until = null
         where state = 'queued' and lease_until < now()`,
        [JSON.stringify({ error: NOT_ANSWERING })],
      );
    },
    /** Resolves when no job is being worked on (a waiting job is not). */
    async idle() {
      while (running.size) await Promise.all([...running]);
    },
    /** Stop taking jobs, let the ones under way end, and forget every token. */
    async stop() {
      stopped = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const r of renewals) clearInterval(r);
      renewals.clear();
      while (running.size) await Promise.all([...running]);
      handed.clear();
      tokens.clear();
      kept.clear();
    },
  };
}

/** One sentence for the person. Never GitHub's body, a code or a token. */
function explain(err: unknown): string {
  if (err instanceof AppError) return err.message;
  if (err instanceof GitHubWait)
    return 'GitHub asked PaperWeave to wait longer than its permission lasts. Try again later.';
  if (err instanceof GitHubError) {
    if (err.status === 401)
      return 'GitHub no longer accepts PaperWeave’s permission for your account. Try again.';
    if (err.message.startsWith('GitHub refused the code'))
      return 'GitHub did not accept the sign-in. Nothing changed. Try again.';
    return `GitHub refused a request (${err.status}). Try again.`;
  }
  return 'GitHub sync could not finish this. Try again.';
}

/** For the log: the error's own message, which `ghClient` and the API keep free of secrets. */
const explainLog = (err: unknown) => (err instanceof Error ? err.message : 'unknown error');
