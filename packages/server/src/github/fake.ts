// A fake GitHub for tests: an in-memory HTTP server on a random port (or a given one) that answers the calls in
// `api.ts` as GitHub does, with real Git object ids, and logs every request it gets. Nothing here
// reaches the real GitHub, and it holds no real token.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Entry = { mode: string; sha: string };
/** A tree as every file's path, from its root, to its mode and object id. */
type Files = Map<string, Entry>;
type Commit = {
  tree: string;
  parents: string[];
  message: string;
  author: Person;
  committer: Person;
};
type Person = { name: string; email: string; date: string };
type Access = 'pull' | 'push' | 'admin';
type FakeRepo = {
  id: number;
  owner: string;
  name: string;
  private: boolean;
  installation: number;
  access: Map<number, Access>;
  refs: Map<string, string>;
  protected: Set<string>;
};
/** A file to put in a commit: text, bytes, or a link (120000) or submodule (160000) by mode. */
export type FakeFile = string | Uint8Array | { mode: string; content?: string; sha?: string };
export type FakeRequest = { method: string; path: string; status: number; body: string };

export function gitHash(type: string, bytes: Uint8Array): string {
  return createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');
}

const CODE_LIFE_MS = 10 * 60_000;

type Reply = { status: number; body?: unknown; headers: Record<string, string> };
export type FakeOptions = {
  /** The port to listen on; any free one when left out. */
  port?: number;
  /**
   * Asked before the fake itself for every request: what it returns is the answer, and is not
   * logged. For whoever runs the fake as a process of its own (scripts/fake-github.ts).
   */
  first?: (req: IncomingMessage, url: URL, raw: Buffer) => Reply | undefined;
};

export async function fakeGitHub(options: FakeOptions = {}) {
  const users = new Map<number, { id: number; login: string; name: string | null }>();
  const installations = new Map<number, { id: number; account: string; removed: boolean }>();
  const repos = new Map<string, FakeRepo>();
  const blobs = new Map<string, Uint8Array>();
  const sizes = new Map<string, number>();
  const trees = new Map<string, Files>();
  const commits = new Map<string, Commit>();
  const codes = new Map<
    string,
    { user: number; challenge: string; redirectUri: string; at: number; used: boolean }
  >();
  const tokens = new Map<string, number>();
  const limits: { status: number; headers: Record<string, string>; message: string }[] = [];
  const log: FakeRequest[] = [];
  let ids = 1000;

  const putBlob = (bytes: Uint8Array) => {
    const sha = gitHash('blob', bytes);
    blobs.set(sha, bytes);
    return sha;
  };

  /** Stores `files` as Git trees, every folder its own tree, and returns the root's id. */
  const putTree = (files: Files): string => {
    const own: { name: string; mode: string; sha: string }[] = [];
    const folders = new Map<string, Files>();
    for (const [path, entry] of files) {
      const slash = path.indexOf('/');
      if (slash < 0) own.push({ name: path, ...entry });
      else {
        const name = path.slice(0, slash);
        if (!folders.has(name)) folders.set(name, new Map());
        folders.get(name)!.set(path.slice(slash + 1), entry);
      }
    }
    for (const [name, inner] of folders) own.push({ name, mode: '40000', sha: putTree(inner) });
    // Git orders a folder as if its name ended in "/".
    const key = (e: { name: string; mode: string }) =>
      Buffer.from(e.mode === '40000' ? `${e.name}/` : e.name);
    own.sort((a, b) => Buffer.compare(key(a), key(b)));
    const body = Buffer.concat(
      own.flatMap((e) => [Buffer.from(`${e.mode} ${e.name}\0`), Buffer.from(e.sha, 'hex')]),
    );
    const sha = gitHash('tree', body);
    trees.set(sha, files);
    return sha;
  };

  const putCommit = (c: Commit) => {
    const stamp = (p: Person) =>
      `${p.name} <${p.email}> ${Math.floor(Date.parse(p.date) / 1000)} +0000`;
    const text =
      `tree ${c.tree}\n` +
      c.parents.map((p) => `parent ${p}\n`).join('') +
      `author ${stamp(c.author)}\ncommitter ${stamp(c.committer)}\n\n${c.message}`;
    const sha = gitHash('commit', Buffer.from(text));
    commits.set(sha, c);
    return sha;
  };

  const entryFor = (file: FakeFile): Entry => {
    if (typeof file === 'string') return { mode: '100644', sha: putBlob(Buffer.from(file)) };
    if (file instanceof Uint8Array) return { mode: '100644', sha: putBlob(file) };
    return { mode: file.mode, sha: file.sha ?? putBlob(Buffer.from(file.content ?? '')) };
  };

  const isAncestor = (older: string, newer: string): boolean => {
    const seen = new Set<string>();
    const todo = [newer];
    while (todo.length) {
      const sha = todo.pop()!;
      if (sha === older) return true;
      if (seen.has(sha)) continue;
      seen.add(sha);
      todo.push(...(commits.get(sha)?.parents ?? []));
    }
    return false;
  };

  /** The tree as GitHub lists it: every folder and file under it, in Git's order. */
  const listTree = (files: Files) => {
    const out: { path: string; mode: string; type: string; sha: string; size?: number }[] = [];
    const folders = new Set<string>();
    for (const path of files.keys())
      for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1))
        folders.add(path.slice(0, i));
    for (const folder of folders) {
      const inner: Files = new Map();
      for (const [path, e] of files)
        if (path.startsWith(`${folder}/`)) inner.set(path.slice(folder.length + 1), e);
      out.push({ path: folder, mode: '040000', type: 'tree', sha: putTree(inner) });
    }
    for (const [path, e] of files)
      out.push({
        path,
        mode: e.mode,
        type: e.mode === '160000' ? 'commit' : 'blob',
        sha: e.sha,
        ...(e.mode === '160000' ? {} : { size: sizes.get(e.sha) ?? blobs.get(e.sha)?.length ?? 0 }),
      });
    return out.sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  };

  const repoJson = (r: FakeRepo, user?: number) => {
    const access = user === undefined ? undefined : r.access.get(user);
    return {
      id: r.id,
      name: r.name,
      full_name: `${r.owner}/${r.name}`,
      private: r.private,
      default_branch: 'main',
      ...(access && {
        permissions: { admin: access === 'admin', push: access !== 'pull', pull: true },
      }),
    };
  };

  const fake = {
    url: '',
    log,
    /** Who is signed in to the fake GitHub in the browser; `authorize` acts for them. */
    signedIn: undefined as number | undefined,
    /** Show an account picker instead of sending the browser straight back. */
    picker: false,
    /** Trees with more entries than this come back `truncated`. */
    treeLimit: 100_000,
    now: () => Date.now(),
    /** How text sent inside a tree request is stored: as it is, unless a test says GitHub changes it. */
    inline: (content: string) => content,

    addUser(login: string, name: string | null = login) {
      const id = ids++;
      users.set(id, { id, login, name });
      return id;
    },
    addInstallation(account: string) {
      const id = ids++;
      installations.set(id, { id, account, removed: false });
      return id;
    },
    uninstall(installation: number) {
      installations.get(installation)!.removed = true;
    },
    /** A repository with one commit of `files` on `main`, or empty when `files` is undefined. */
    addRepo(p: {
      repo: string;
      installation: number;
      access: Record<number, Access>;
      files?: Record<string, FakeFile>;
      private?: boolean;
    }) {
      const [owner, name] = p.repo.split('/');
      const repo: FakeRepo = {
        id: ids++,
        owner,
        name,
        private: p.private ?? true,
        installation: p.installation,
        access: new Map(Object.entries(p.access).map(([u, a]) => [Number(u), a])),
        refs: new Map(),
        protected: new Set(),
      };
      repos.set(p.repo, repo);
      if (p.files) fake.commit(p.repo, 'main', p.files, 'First');
      return repo.id;
    },
    setPrivate(repo: string, value: boolean) {
      repos.get(repo)!.private = value;
    },
    protect(repo: string, branch: string) {
      repos.get(repo)!.protected.add(branch);
    },
    /** Someone on GitHub commits: `files` change on top of the branch, `null` deletes. */
    commit(repo: string, branch: string, files: Record<string, FakeFile | null>, message = 'Edit') {
      const r = repos.get(repo)!;
      const head = r.refs.get(branch);
      const next: Files = new Map(head ? trees.get(commits.get(head)!.tree) : []);
      for (const [path, file] of Object.entries(files))
        if (file === null) next.delete(path);
        else next.set(path, entryFor(file));
      const person = {
        name: 'Someone',
        email: 'someone@example.com',
        date: new Date().toISOString(),
      };
      const sha = putCommit({
        tree: putTree(next),
        parents: head ? [head] : [],
        message,
        author: person,
        committer: person,
      });
      r.refs.set(branch, sha);
      return sha;
    },
    head: (repo: string, branch: string) => repos.get(repo)!.refs.get(branch),
    commitOf: (sha: string) => commits.get(sha),
    /** The files at a commit, path to bytes (a link's target, a submodule's id). */
    files(sha: string): Map<string, Uint8Array> {
      const out = new Map<string, Uint8Array>();
      for (const [path, e] of trees.get(commits.get(sha)!.tree)!)
        out.set(path, blobs.get(e.sha) ?? Buffer.from(e.sha));
      return out;
    },
    /** A blob whose bytes are not the ones its id names, as a broken or hostile server sends. */
    corruptBlob(sha: string, bytes: Uint8Array) {
      blobs.set(sha, bytes);
    },
    /** The size the tree gives for a blob, whatever its bytes: a huge file without holding one. */
    claimSize(sha: string, size: number) {
      sizes.set(sha, size);
    },
    /** The next `times` API requests answer `status` with these headers, as a rate limit does. */
    rateLimit(
      times: number,
      status: number,
      headers: Record<string, string>,
      message = 'API rate limit exceeded',
    ) {
      for (let i = 0; i < times; i++) limits.push({ status, headers, message });
    },
    /** Live tokens: a revoked one is gone. */
    tokens: () => [...tokens.keys()],
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };

  const app = { clientId: 'Iv1.fakeclient', clientSecret: 'fake-client-secret' };

  const handle = async (req: IncomingMessage, url: URL, raw: Buffer) => {
    const method = req.method ?? 'GET';
    const path = url.pathname;
    const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) => ({
      status,
      body,
      headers,
    });
    const text = raw.toString('utf8');
    const body = () => {
      if ((req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded'))
        return Object.fromEntries(new URLSearchParams(text));
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    };

    if (method === 'GET' && path === '/login/oauth/authorize') {
      const q = url.searchParams;
      if (q.get('client_id') !== app.clientId) return reply(404, { message: 'Not Found' });
      if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge'))
        return reply(400, { message: 'PKCE S256 is required' });
      if (fake.signedIn === undefined || fake.picker)
        return reply(200, '<h1>Select an account</h1>', { 'content-type': 'text/html' });
      const code = randomBytes(10).toString('hex');
      const redirectUri = q.get('redirect_uri') ?? '';
      codes.set(code, {
        user: fake.signedIn,
        challenge: q.get('code_challenge')!,
        redirectUri,
        at: fake.now(),
        used: false,
      });
      const back = new URL(redirectUri);
      back.searchParams.set('code', code);
      back.searchParams.set('state', q.get('state') ?? '');
      return reply(302, undefined, { location: back.toString() });
    }

    if (method === 'POST' && path === '/login/oauth/access_token') {
      const b = body();
      const grant = codes.get(String(b.code));
      const challenge = createHash('sha256')
        .update(String(b.code_verifier ?? ''))
        .digest('base64url');
      if (b.client_id !== app.clientId || b.client_secret !== app.clientSecret)
        return reply(200, { error: 'incorrect_client_credentials' });
      if (!grant || grant.used || fake.now() - grant.at > CODE_LIFE_MS)
        return reply(200, { error: 'bad_verification_code' });
      grant.used = true;
      if (challenge !== grant.challenge || (b.redirect_uri && b.redirect_uri !== grant.redirectUri))
        return reply(200, { error: 'bad_verification_code' });
      const token = `ghu_${randomBytes(18).toString('hex')}`;
      tokens.set(token, grant.user);
      return reply(200, {
        access_token: token,
        expires_in: 28800,
        refresh_token: `ghr_${randomBytes(18).toString('hex')}`,
        refresh_token_expires_in: 15897600,
        token_type: 'bearer',
        scope: '',
      });
    }

    const revoke = path.match(/^\/applications\/([^/]+)\/token$/);
    if (method === 'DELETE' && revoke) {
      const basic = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64');
      if (
        decodeURIComponent(revoke[1]) !== app.clientId ||
        req.headers.authorization !== `Basic ${basic}`
      )
        return reply(404, { message: 'Not Found' });
      const token = String(body().access_token);
      if (!tokens.delete(token)) return reply(404, { message: 'Not Found' });
      return reply(204);
    }

    const limit = limits.shift();
    if (limit) return reply(limit.status, { message: limit.message }, limit.headers);

    const auth = req.headers.authorization?.match(/^(?:Bearer|token) (.+)$/);
    const user = auth ? tokens.get(auth[1]) : undefined;
    if (user === undefined) return reply(401, { message: 'Bad credentials' });

    const live = (r: FakeRepo) => !installations.get(r.installation)!.removed && r.access.has(user);
    const page = <T>(all: T[]) => {
      const per = Math.min(100, Number(url.searchParams.get('per_page') ?? 30));
      const n = Number(url.searchParams.get('page') ?? 1);
      return all.slice((n - 1) * per, n * per);
    };

    if (method === 'GET' && path === '/user') return reply(200, users.get(user));
    if (method === 'GET' && path === '/user/installations') {
      const mine = [...installations.values()].filter(
        (i) => !i.removed && [...repos.values()].some((r) => r.installation === i.id && live(r)),
      );
      return reply(200, {
        total_count: mine.length,
        installations: page(mine.map((i) => ({ id: i.id, account: { login: i.account } }))),
      });
    }
    const listed = path.match(/^\/user\/installations\/(\d+)\/repositories$/);
    if (method === 'GET' && listed) {
      const id = Number(listed[1]);
      const mine = [...repos.values()].filter((r) => r.installation === id && live(r));
      if (!mine.length) return reply(404, { message: 'Not Found' });
      return reply(200, {
        total_count: mine.length,
        repositories: page(mine.map((r) => repoJson(r, user))),
      });
    }

    const m = path.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
    const repo = m && repos.get(`${m[1]}/${m[2]}`);
    if (!repo || !live(repo)) return reply(404, { message: 'Not Found' });
    const rest = m[3] ?? '';
    const write = method !== 'GET';
    if (write && repo.access.get(user) === 'pull')
      return reply(403, { message: 'Resource not accessible by integration' });
    const empty = repo.refs.size === 0;

    if (method === 'GET' && rest === '') return reply(200, repoJson(repo, user));
    const ref = rest.match(/^\/git\/refs?\/heads\/(.+)$/);
    if (ref) {
      const branch = ref[1].split('/').map(decodeURIComponent).join('/');
      if (empty) return reply(409, { message: 'Git Repository is empty.' });
      const head = repo.refs.get(branch);
      if (method === 'GET')
        return head
          ? reply(200, { ref: `refs/heads/${branch}`, object: { sha: head, type: 'commit' } })
          : reply(404, { message: 'Not Found' });
      if (method === 'PATCH') {
        const b = body();
        const sha = String(b.sha);
        if (!head) return reply(422, { message: 'Reference does not exist' });
        if (!commits.has(sha)) return reply(422, { message: 'Object does not exist' });
        if (repo.protected.has(branch))
          return reply(422, {
            message: `Protected branch update failed for refs/heads/${branch}.`,
          });
        if (!b.force && !isAncestor(head, sha))
          return reply(422, { message: 'Update is not a fast forward' });
        repo.refs.set(branch, sha);
        return reply(200, { ref: `refs/heads/${branch}`, object: { sha, type: 'commit' } });
      }
    }
    if (empty && rest.startsWith('/git/'))
      return reply(409, { message: 'Git Repository is empty.' });

    const blob = rest.match(/^\/git\/blobs\/([0-9a-f]{40})$/);
    if (method === 'GET' && blob) {
      const bytes = blobs.get(blob[1]);
      if (!bytes) return reply(404, { message: 'Not Found' });
      if ((req.headers.accept ?? '').includes('application/vnd.github.raw'))
        return reply(200, Buffer.from(bytes), { 'content-type': 'application/octet-stream' });
      return reply(200, {
        sha: blob[1],
        size: bytes.length,
        encoding: 'base64',
        content: Buffer.from(bytes).toString('base64'),
      });
    }
    if (method === 'POST' && rest === '/git/blobs') {
      const b = body();
      const bytes = Buffer.from(String(b.content), b.encoding === 'base64' ? 'base64' : 'utf8');
      return reply(201, { sha: putBlob(bytes) });
    }

    const tree = rest.match(/^\/git\/trees\/([0-9a-f]{40})$/);
    if (method === 'GET' && tree) {
      const files = trees.get(tree[1]);
      if (!files) return reply(404, { message: 'Not Found' });
      let entries = listTree(files);
      if (url.searchParams.get('recursive') === null)
        entries = entries.filter((e) => !e.path.includes('/'));
      const truncated = entries.length > fake.treeLimit;
      return reply(200, { sha: tree[1], tree: entries.slice(0, fake.treeLimit), truncated });
    }
    if (method === 'POST' && rest === '/git/trees') {
      const b = body() as {
        base_tree?: string;
        tree: { path: string; mode: string; sha?: string | null; content?: string }[];
      };
      const base = b.base_tree ? trees.get(b.base_tree) : new Map();
      if (!base) return reply(422, { message: 'base_tree is not a valid tree oid' });
      // The App holds no right to workflows: a tree that names one is refused whole.
      if (b.tree.some((e) => /^\.github\/workflows\//i.test(e.path)))
        return reply(403, { message: 'Resource not accessible by integration' });
      const next: Files = new Map(base);
      for (const e of b.tree) {
        if (e.sha === null) {
          const under = [...next.keys()].filter((p) => p === e.path || p.startsWith(`${e.path}/`));
          if (!under.length) return reply(422, { message: 'GitRPC::BadObjectState' });
          for (const p of under) next.delete(p);
        } else if (e.content !== undefined)
          next.set(e.path, {
            mode: e.mode,
            sha: putBlob(Buffer.from(fake.inline(e.content), 'utf8')),
          });
        else if (e.sha && (blobs.has(e.sha) || e.mode === '160000'))
          next.set(e.path, { mode: e.mode, sha: e.sha });
        else return reply(422, { message: 'Invalid tree info' });
      }
      const sha = putTree(next);
      return reply(201, { sha, tree: listTree(next), truncated: false });
    }

    const commit = rest.match(/^\/git\/commits\/([0-9a-f]{40})$/);
    if (method === 'GET' && commit) {
      const c = commits.get(commit[1]);
      if (!c) return reply(404, { message: 'Not Found' });
      return reply(200, {
        sha: commit[1],
        tree: { sha: c.tree },
        parents: c.parents.map((sha) => ({ sha })),
        message: c.message,
        author: c.author,
        committer: c.committer,
      });
    }
    if (method === 'POST' && rest === '/git/commits') {
      const b = body() as {
        message: string;
        tree: string;
        parents: string[];
        author: Omit<Person, 'date'>;
        committer?: Omit<Person, 'date'>;
      };
      if (!trees.has(b.tree) || b.parents.some((p) => !commits.has(p)))
        return reply(422, { message: 'Tree SHA does not exist' });
      const date = new Date(fake.now()).toISOString();
      const author = { ...b.author, date };
      const sha = putCommit({
        tree: b.tree,
        parents: b.parents,
        message: b.message,
        author,
        committer: b.committer ? { ...b.committer, date } : author,
      });
      return reply(201, { sha });
    }

    return reply(404, { message: 'Not Found' });
  };

  const server = createServer((req, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const url = new URL(req.url ?? '/', fake.url);
      let own: Reply | undefined;
      new Promise<Reply>((resolve) =>
        resolve((own = options.first?.(req, url, raw)) ?? handle(req, url, raw)),
      ).then(
        ({ status, body, headers }) => {
          if (!own)
            log.push({
              method: req.method ?? 'GET',
              path: url.pathname + url.search,
              status,
              body: raw.toString('utf8'),
            });
          const out =
            body === undefined
              ? undefined
              : Buffer.isBuffer(body) || typeof body === 'string'
                ? body
                : JSON.stringify(body);
          res.writeHead(status, { 'content-type': 'application/json', ...headers });
          res.end(out);
        },
        (error: unknown) => {
          log.push({ method: req.method ?? 'GET', path: url.pathname, status: 500, body: '' });
          res.writeHead(500).end(String(error));
        },
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(fake, { clientId: app.clientId, clientSecret: app.clientSecret });
}

export type FakeGitHub = Awaited<ReturnType<typeof fakeGitHub>>;
