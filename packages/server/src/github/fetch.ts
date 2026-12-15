// Every request PaperWeave makes to GitHub goes through `ghClient`. It talks only to GitHub's API
// and to its sign-in pages, follows a redirect only back to the API, caps what it reads, waits as
// GitHub's rate limits ask, and never logs: no header, body, code or token leaves through it.

/** Where GitHub is. Tests point these at the fake (`fake.ts`); production allows only GitHub. */
export type GhUrls = { api: string; web: string };

export function githubUrls(env: Record<string, string | undefined> = process.env): GhUrls {
  const api = new URL(env.GITHUB_API_URL?.trim() || 'https://api.github.com').origin;
  const web = new URL(env.GITHUB_WEB_URL?.trim() || 'https://github.com').origin;
  if (
    env.NODE_ENV === 'production' &&
    (api !== 'https://api.github.com' || web !== 'https://github.com')
  )
    throw new Error('GITHUB_API_URL and GITHUB_WEB_URL may only name GitHub in production');
  return { api, web };
}

export type GhClock = { now(): number; sleep(ms: number): Promise<void> };
const realClock: GhClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export type GhInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Refuse a body longer than this. Default 16 MB. */
  maxBytes?: number;
};
export type GhResponse = { status: number; headers: Headers; bytes: Uint8Array; json<T>(): T };
export type GhFetch = (url: string, init?: GhInit) => Promise<GhResponse>;

/** A request GitHub refused or that broke a rule here. Its message never holds a body, code or token. */
export class GitHubError extends Error {
  status: number;
  /** GitHub's own `message`, e.g. "Update is not a fast forward". */
  githubMessage: string;
  constructor(status: number, message: string, githubMessage = '') {
    super(message);
    this.status = status;
    this.githubMessage = githubMessage;
  }
}

/** GitHub asked to wait longer than a job should sleep: the job waits until `until` and goes on. */
export class GitHubWait extends Error {
  until: number;
  constructor(until: number) {
    super(`GitHub asked to wait until ${new Date(until).toISOString()}`);
    this.until = until;
  }
}

const WRITE_GAP_MS = 1000;
const MAX_REDIRECTS = 3;

/**
 * One job's way to GitHub: one request at a time, at least a second between writes. A path is
 * read against the API; a full address must be the API or the web host's `/login/oauth/`.
 */
export function ghClient(opts: {
  urls: GhUrls;
  clock?: GhClock;
  /** Sleep through a rate limit up to this long; longer throws `GitHubWait`. Default 2 minutes. */
  maxWaitMs?: number;
  /** Tries of one request before giving up on a rate limit. Default 4. */
  attempts?: number;
}): GhFetch {
  const { urls, clock = realClock, maxWaitMs = 120_000, attempts = 4 } = opts;
  let queue: Promise<unknown> = Promise.resolve();
  let lastWrite = -Infinity;

  const one = async (url: string, init: GhInit): Promise<GhResponse> => {
    const method = (init.method ?? 'GET').toUpperCase();
    let target = new URL(url, urls.api);
    if (!allowed(target, urls, true)) throw refused(method, target);
    for (let attempt = 0; ; attempt++) {
      if (method !== 'GET' && method !== 'HEAD') {
        const gap = lastWrite + WRITE_GAP_MS - clock.now();
        if (gap > 0) await clock.sleep(gap);
      }
      let res: Response;
      for (let hops = 0; ; hops++) {
        res = await fetch(target, {
          method,
          headers: { 'user-agent': 'PaperWeave', ...init.headers },
          body: init.body,
          redirect: 'manual',
        });
        const location = res.headers.get('location');
        if (res.status < 300 || res.status >= 400 || !location) break;
        await res.body?.cancel();
        const next = new URL(location, target);
        if (hops >= MAX_REDIRECTS || !allowed(next, urls, false)) throw refused(method, next);
        target = next;
      }
      if (method !== 'GET' && method !== 'HEAD') lastWrite = clock.now();
      const bytes = await read(res, init.maxBytes ?? 16 * 1024 * 1024, method, target);
      const response: GhResponse = {
        status: res.status,
        headers: res.headers,
        bytes,
        json: <T>() => JSON.parse(new TextDecoder().decode(bytes)) as T,
      };
      const wait = rateLimitWait(response, attempt, clock.now());
      if (wait === null) return response;
      if (attempt + 1 >= attempts || wait > maxWaitMs) throw new GitHubWait(clock.now() + wait);
      await clock.sleep(wait);
    }
  };

  return (url, init = {}) => {
    const result = queue.then(() => one(url, init));
    queue = result.catch(() => undefined);
    return result;
  };
}

/** The API host, or on the first request only, GitHub's OAuth pages. */
function allowed(url: URL, urls: GhUrls, first: boolean): boolean {
  if (url.origin === urls.api) return true;
  return first && url.origin === urls.web && url.pathname.startsWith('/login/oauth/');
}

/** Names the host and path only: a query may hold a code. */
function refused(method: string, url: URL): GitHubError {
  return new GitHubError(0, `Refused ${method} ${url.origin}${url.pathname}: not GitHub's API`);
}

async function read(res: Response, max: number, method: string, url: URL): Promise<Uint8Array> {
  const tooLarge = () =>
    new GitHubError(res.status, `${method} ${url.pathname}: the answer is over ${max} bytes`);
  if (Number(res.headers.get('content-length') ?? 0) > max) {
    await res.body?.cancel();
    throw tooLarge();
  }
  if (!res.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    // Leaving the loop cancels the stream, so the rest is never read.
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * How long GitHub asks to wait before trying again, or null if this is not a rate limit:
 * `retry-after` first, then `x-ratelimit-reset` when none remain, else a minute, doubling.
 */
function rateLimitWait(res: GhResponse, attempt: number, now: number): number | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const after = res.headers.get('retry-after');
  if (after !== null && Number.isFinite(Number(after))) return Number(after) * 1000;
  const reset = res.headers.get('x-ratelimit-reset');
  if (res.headers.get('x-ratelimit-remaining') === '0' && reset !== null)
    return Math.max(0, Number(reset) * 1000 - now);
  if (res.status === 429 || /rate limit/i.test(new TextDecoder().decode(res.bytes)))
    return 60_000 * 2 ** attempt;
  return null;
}
