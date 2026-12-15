// The GitHub calls GitHub sync makes, each one request through `ghClient`. A refusal throws
// `GitHubError` with GitHub's status and its `message`; nothing here reads a refresh token.
import { GitHubError, type GhFetch, type GhResponse, type GhUrls } from './fetch.ts';

export type Permissions = { admin: boolean; push: boolean; pull: boolean };
export type Repo = {
  id: number;
  full_name: string;
  private: boolean;
  default_branch: string;
  permissions?: Permissions;
};
export type TreeEntry = {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
};
export type Tree = { sha: string; tree: TreeEntry[]; truncated: boolean };
/** A tree change: `sha: null` deletes the path; `content` is UTF-8 text stored as given. */
export type TreeChange = { path: string; mode: string; type: 'blob' } & (
  { sha: string | null } | { content: string }
);
export type Person = { name: string; email: string };

/** Where the browser goes to let PaperWeave act for its person (PKCE S256 only). */
export function authorizeUrl(
  urls: GhUrls,
  p: { clientId: string; redirectUri: string; state: string; challenge: string },
): string {
  const query = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
  });
  return `${urls.web}/login/oauth/authorize?${query}`;
}

/** Trades the code for the person's access token. The refresh token is not read. */
export async function exchangeCode(
  gh: GhFetch,
  urls: GhUrls,
  p: {
    clientId: string;
    clientSecret: string;
    code: string;
    verifier: string;
    redirectUri: string;
  },
): Promise<string> {
  const res = await gh(`${urls.web}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: p.clientId,
      client_secret: p.clientSecret,
      code: p.code,
      code_verifier: p.verifier,
      redirect_uri: p.redirectUri,
    }),
  });
  const body = ok(res, 'POST /login/oauth/access_token').json<{
    access_token?: string;
    error?: string;
  }>();
  // GitHub answers a bad code with 200 and an `error` such as "bad_verification_code".
  if (!body.access_token)
    throw new GitHubError(res.status, 'GitHub refused the code', body.error ?? '');
  return body.access_token;
}

/** Ends the token now, rather than in 8 hours. */
export async function revokeToken(
  gh: GhFetch,
  p: { clientId: string; clientSecret: string; token: string },
): Promise<void> {
  const basic = Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64');
  const res = await gh(`/applications/${encodeURIComponent(p.clientId)}/token`, {
    method: 'DELETE',
    headers: { ...JSON_HEADERS, authorization: `Basic ${basic}` },
    body: JSON.stringify({ access_token: p.token }),
  });
  ok(res, 'DELETE /applications/{client_id}/token');
}

const JSON_HEADERS = {
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'content-type': 'application/json',
};

/** The calls one person's token makes. `repo` is "owner/name". */
export function githubApi(gh: GhFetch, token: string) {
  const call = async (method: string, path: string, body?: unknown, headers = {}) => {
    const res = await gh(path, {
      method,
      headers: { ...JSON_HEADERS, authorization: `Bearer ${token}`, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return ok(res, `${method} ${path.split('?')[0]}`);
  };
  const json = async <T>(method: string, path: string, body?: unknown) =>
    (await call(method, path, body)).json<T>();
  const ref = (branch: string) => branch.split('/').map(encodeURIComponent).join('/');

  return {
    user: () => json<{ id: number; login: string; name: string | null }>('GET', '/user'),
    async installations() {
      const all: { id: number; account: { login: string } }[] = [];
      for (let page = 1; ; page++) {
        const { installations } = await json<{ installations: typeof all }>(
          'GET',
          `/user/installations?per_page=100&page=${page}`,
        );
        all.push(...installations);
        if (installations.length < 100) return all;
      }
    },
    /** The installation's repositories this person can at least read, each with their permissions. */
    async repositories(installationId: number) {
      const all: Repo[] = [];
      for (let page = 1; ; page++) {
        const { repositories } = await json<{ repositories: Repo[] }>(
          'GET',
          `/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
        );
        all.push(...repositories);
        if (repositories.length < 100) return all;
      }
    },
    repo: (repo: string) => json<Repo>('GET', `/repos/${repo}`),
    /** The commit a branch points at. An empty repository answers 409. */
    branchHead: async (repo: string, branch: string) =>
      (
        await json<{ object: { sha: string } }>(
          'GET',
          `/repos/${repo}/git/ref/heads/${ref(branch)}`,
        )
      ).object.sha,
    commit: (repo: string, sha: string) =>
      json<{ sha: string; tree: { sha: string }; parents: { sha: string }[]; message: string }>(
        'GET',
        `/repos/${repo}/git/commits/${sha}`,
      ),
    tree: (repo: string, sha: string) =>
      json<Tree>('GET', `/repos/${repo}/git/trees/${sha}?recursive=1`),
    /** A blob's bytes, refused past `maxBytes`. */
    async blob(repo: string, sha: string, maxBytes: number) {
      const res = await gh(`/repos/${repo}/git/blobs/${sha}`, {
        headers: {
          ...JSON_HEADERS,
          accept: 'application/vnd.github.raw+json',
          authorization: `Bearer ${token}`,
        },
        maxBytes,
      });
      return ok(res, `GET /repos/${repo}/git/blobs/${sha}`).bytes;
    },
    createBlob: async (repo: string, bytes: Uint8Array) =>
      (
        await json<{ sha: string }>('POST', `/repos/${repo}/git/blobs`, {
          content: Buffer.from(bytes).toString('base64'),
          encoding: 'base64',
        })
      ).sha,
    createTree: (repo: string, baseTree: string, tree: TreeChange[]) =>
      json<Tree>('POST', `/repos/${repo}/git/trees`, { base_tree: baseTree, tree }),
    createCommit: async (
      repo: string,
      c: { message: string; tree: string; parents: string[]; author: Person; committer: Person },
    ) => (await json<{ sha: string }>('POST', `/repos/${repo}/git/commits`, c)).sha,
    /** Moves the branch, fast-forward only: GitHub answers 422 otherwise. */
    updateRef: async (repo: string, branch: string, sha: string) => {
      await call('PATCH', `/repos/${repo}/git/refs/heads/${ref(branch)}`, { sha, force: false });
    },
  };
}

function ok(res: GhResponse, what: string): GhResponse {
  if (res.status >= 200 && res.status < 300) return res;
  let message = '';
  try {
    message = String(res.json<{ message?: unknown }>().message ?? '');
  } catch {
    // Not JSON: GitHub's words are not needed to say what failed.
  }
  throw new GitHubError(res.status, `GitHub answered ${res.status} to ${what}`, message);
}
