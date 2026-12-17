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
  versionsEnabled,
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
  if (!versionsEnabled(env))
    throw new Error('VERSIONS is 0: GitHub sync needs versions, and gitsync has nothing to do');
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
  /** The clock requests to GitHub are paced by (a second between writes). Tests pass one that does not wait. */
  clock?: Parameters<typeof ghClient>[0]['clock'];
  now?: () => number;
}) {
  const { pool, store, handlers, leaseMs = 30_000, now = Date.now } = opts;
  const settings = gitsyncSettings(opts.env ?? process.env);
  const client = () =>
    ghClient({ urls: settings.urls, maxWaitMs: opts.maxWaitMs, clock: opts.clock });
  // By job: what the web app handed over, then the token it was traded for.
  const handed = new Map<string, { code: string; verifier: string }>();
  const tokens = new Map<string, Held>();
  // By PaperWeave user, only with GITHUB_TOKEN_CACHE=1.
  const kept = new Map<string, Held>();
  // The jobs this runner holds, running or waiting, each with the number of the claim it holds it
  // by. Every write to a job names that number: once another runner has taken the job the number
  // has moved on, the write changes nothing, and this runner knows the job is no longer its own.
  const mine = new Map<
    string,
    { claim: number; lost: boolean; renew: ReturnType<typeof setInterval> }
  >();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Set<Promise<void>>();
  // One job's work at a time: a hostile repository gets one job's memory, not every job's.
  let slot: Promise<void> = Promise.resolve();
  let stopped = false;

  const lease = `now() + ${Number(leaseMs)} * interval '1 millisecond'`;

  /** Take the job, if it is free to take: queued, or held by a runner that has gone quiet. */
  async function claim(jobId: string, resume: boolean): Promise<(Job & { claim: number }) | null> {
    const { rows } = await pool.query(
      `update github_jobs
       set state = 'running', lease_until = ${lease}, wait_until = null, attempts = attempts + 1
       where id = $1 and (state = 'queued' or ($2::boolean and state = 'waiting')
         or (state in ('running', 'waiting') and lease_until < now()))
       returning id, project_id, kind, params, requested_by, commit_pending, attempts`,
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
      claim: r.attempts,
    };
  }

  /** A write to a job this runner holds. False: the job has been taken, and nothing was written. */
  async function write(job: { id: string; claim: number }, set: string, values: unknown[] = []) {
    const { rowCount } = await pool.query(
      `update github_jobs set ${set}
       where id = $1 and attempts = $2 and state in ('running', 'waiting')`,
      [job.id, job.claim, ...values],
    );
    if (rowCount) return true;
    const hold = mine.get(job.id);
    if (hold?.claim === job.claim) hold.lost = true;
    return false;
  }

  const revoke = (jobId: string, held: Held) =>
    // Ended now rather than in 8 hours. If GitHub cannot be reached, it still ends by itself.
    revokeToken(client(), { ...settings, token: held.token }).catch((err) =>
      console.error(`job ${jobId}: the token could not be ended at GitHub:`, explainLog(err)),
    );

  /** The job is over for this runner: its token is ended, or kept for the person's next job. */
  async function release(
    job: { id: string; requestedBy: string },
    held: Held | undefined,
    keep: boolean,
  ) {
    tokens.delete(job.id);
    if (!held) return;
    if (!(settings.cache && keep && !stopped && held.until > now())) return revoke(job.id, held);
    const before = kept.get(job.requestedBy);
    kept.set(job.requestedBy, held);
    if (before && before.token !== held.token) await revoke(job.id, before);
  }

  function letGo(jobId: string) {
    const hold = mine.get(jobId);
    if (hold) clearInterval(hold.renew);
    mine.delete(jobId);
  }

  async function run(jobId: string, resume = false): Promise<void> {
    let job: (Job & { claim: number }) | null;
    try {
      job = await claim(jobId, resume);
    } catch (err) {
      handed.delete(jobId);
      throw err;
    }
    if (!job) {
      handed.delete(jobId);
      // A wait that ended to find the job taken by another runner: the token goes no further.
      const held = tokens.get(jobId);
      tokens.delete(jobId);
      if (resume && held) await revoke(jobId, held);
      return;
    }
    const held0 = job;
    const hold = {
      claim: job.claim,
      lost: false,
      renew: setInterval(
        () => void write(held0, `lease_until = ${lease}`).catch(() => undefined),
        leaseMs / 3,
      ),
    };
    mine.set(job.id, hold);
    const gh = client();
    let held = tokens.get(job.id);
    let waiting = false;
    let keep = true;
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
      const token = held.token;
      const current = job;
      const work = slot.then(async () => {
        if (hold.lost) throw new Taken();
        const api = githubApi(gh, token);
        const me = await api.user();
        // Asked again here: the role may have changed since the button was pressed.
        await requireJobRole(pool, current.requestedBy, current.projectId, current.kind);
        const link = await linkOf(pool, current.projectId);
        let repo: Repo | null = null;
        if (link && (current.kind === 'pull' || current.kind === 'push')) {
          const role = (
            await pool.query(
              'select role from project_members where project_id = $1 and user_id = $2',
              [current.projectId, current.requestedBy],
            )
          ).rows[0]?.role;
          repo = await checkAccess(pool, api, link, {
            push: current.kind === 'push',
            isOwner: !!role && can(role, 'project.settings'),
          });
        }
        const handler = handlers[current.kind];
        if (!handler) throw new AppError('unavailable', 'This is not built yet.');
        return handler({
          pool,
          store,
          job: current,
          api,
          me,
          link,
          repo,
          // Also how a handler finds out that the job is no longer this runner's, and stops.
          progress: async (p) => {
            if (!(await write(current, 'progress = $3', [JSON.stringify(p)]))) throw new Taken();
          },
        });
      });
      slot = work.then(
        () => undefined,
        () => undefined,
      );
      const result = await work;
      await write(job, "state = 'done', result = $3, lease_until = null", [JSON.stringify(result)]);
    } catch (err) {
      if (err instanceof GitHubError && err.status === 401) {
        keep = false;
        kept.delete(job.requestedBy);
      }
      if (err instanceof Taken || hold.lost) {
        // Another runner holds the job now, and has said how it ended. Nothing to add.
        console.error(`job ${job.id} (${job.kind}): taken by another runner; stopped here`);
      } else if (err instanceof GitHubWait && held && err.until < held.until && !stopped) {
        // GitHub's rate limit: the job waits, holding its token, and goes on by itself. Marked as
        // waiting here only once the database says so: until then it is a job that must be let go.
        if (
          await write(job, "state = 'waiting', wait_until = to_timestamp($3 / 1000.0)", [err.until])
        ) {
          const id = job.id;
          timers.set(
            id,
            setTimeout(
              () => {
                timers.delete(id);
                letGo(id);
                start(id, true);
              },
              Math.max(0, err.until - now()),
            ),
          );
          waiting = true;
        }
      } else {
        const known =
          err instanceof AppError || err instanceof GitHubError || err instanceof GitHubWait;
        if (!known) console.error(`job ${job.id} (${job.kind}) failed:`, explainLog(err));
        await write(job, "state = 'failed', result = $3, lease_until = null, wait_until = null", [
          JSON.stringify({
            error: stopped && err instanceof GitHubWait ? RESTARTED : explain(err),
          }),
        ]);
      }
    } finally {
      if (!waiting) {
        letGo(job.id);
        await release(job, held, keep);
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
      let notice: JobNotice | null;
      try {
        notice = JSON.parse(payload) as JobNotice | null;
      } catch {
        return;
      }
      if (!notice || typeof notice.job !== 'string') return;
      if (notice.code && notice.verifier) {
        handed.set(notice.job, { code: notice.code, verifier: notice.verifier });
        start(notice.job);
        return;
      }
      if (!settings.cache) return;
      // Only while the web app is still waiting for the answer: after that the person is on
      // their way to GitHub, and the job is theirs to bring back.
      const { rows } = await pool.query(
        `select requested_by from github_jobs
         where id = $1 and state = 'authorizing' and created_at > now() - interval '1 second'`,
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
      // Not the ones this runner holds: their renewal is only late, and will catch up.
      for (const r of rows) if (!mine.has(r.id)) start(r.id);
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
    /**
     * Stop taking jobs and let the ones under way end (each ends its own token). A job that was
     * waiting for GitHub is ended here and its token with it, and so is every token kept: none
     * outlives the process that held it.
     */
    async stop() {
      stopped = true;
      for (const [id, timer] of timers) {
        clearTimeout(timer);
        const hold = mine.get(id);
        const held = tokens.get(id);
        tokens.delete(id);
        if (hold)
          await write(
            { id, claim: hold.claim },
            "state = 'failed', result = $3, lease_until = null, wait_until = null",
            [JSON.stringify({ error: RESTARTED })],
          ).catch(() => undefined);
        letGo(id);
        if (held) await revoke(id, held);
      }
      timers.clear();
      while (running.size) await Promise.all([...running]);
      for (const [user, held] of kept) await revoke(`of ${user}`, held);
      handed.clear();
      tokens.clear();
      kept.clear();
    },
  };
}

/** The job was taken by another runner while this one worked on it. */
class Taken extends Error {}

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
