// Slice 0 of GitHub sync: asks the real GitHub the questions the design rests on, against one
// throwaway repository, and writes its answers to packages/server/src/github/fixtures/ with every
// id, login and name replaced. Run by hand; nothing in the product imports it.
//
//   node --experimental-strip-types scripts/github-spike.ts --repo <owner>/<throwaway repo>
//
// It needs a GitHub App installed on that repository only (Contents: read and write, expiring user
// tokens, callback http://127.0.0.1:8765/callback) and a file, mode 600, holding
// GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET: ~/.paperweave-secrets/github.env, or the path
// in GITHUB_SPIKE_ENV. For each of three runs it prints an authorise address; open it in a browser
// signed in to GitHub and note whether GitHub shows a page before coming back. The first run does
// the measurements on a new branch, which it deletes; every run ends by revoking its token.
//
// It never prints the secret, a code or a token, and it stops before writing anything if the App
// can see a repository other than the one named.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { authorizeUrl, exchangeCode, revokeToken } from '../packages/server/src/github/api.ts';
import { ghClient, githubUrls } from '../packages/server/src/github/fetch.ts';
import { blobSha } from '../packages/server/src/github/gitobject.ts';

const PORT = 8765;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;
const FIXTURES = new URL('../packages/server/src/github/fixtures/', import.meta.url);

const arg = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? undefined : process.argv[at + 1];
};
const repo = arg('repo') ?? '';
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('give --repo <owner>/<throwaway repo>');
const [owner, repoName] = repo.split('/');
const runs = Number(arg('runs') ?? 3);

const env: Record<string, string> = {};
const envFile = process.env.GITHUB_SPIKE_ENV ?? `${homedir()}/.paperweave-secrets/github.env`;
for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^\s*(?:export\s+)?(\w+)\s*=\s*["']?(.*?)["']?\s*$/.exec(line);
  if (m) env[m[1]] = m[2];
}
const clientId = env.GITHUB_APP_CLIENT_ID;
const clientSecret = env.GITHUB_APP_CLIENT_SECRET;
if (!clientId || !clientSecret) throw new Error(`${envFile} lacks the client id or secret`);

const urls = githubUrls({});
const gh = ghClient({ urls });
const branch = `paperweave-spike-${Date.now()}`;
const secrets = new Set([clientSecret]);
const WHO = { name: 'PaperWeave Spike', email: 'spike@paperweave.invalid' };

// --- What is kept: a status, a few headers and the body, with nothing that names anyone ---

const KEPT_HEADERS = [
  'content-type',
  'retry-after',
  'x-accepted-github-permissions',
  'x-github-media-type',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-used',
  'x-ratelimit-reset',
  'x-ratelimit-resource',
];

function sanitise(value: unknown, key = ''): unknown {
  if (typeof value === 'string') {
    if (key === 'login') return 'octocat';
    if (key.endsWith('node_id')) return 'NODE_ID';
    if (key === 'description') return 'A test repository';
    if (key.includes('token') && key !== 'token_type') return 'REDACTED';
    // A signed commit repeats its author inside the signature.
    if (key === 'signature' || key === 'payload') return 'REDACTED';
    return value
      .replaceAll(branch, 'spike')
      .replaceAll(owner, 'octocat')
      .replaceAll(repoName, 'hello-world')
      .replaceAll(clientId, 'CLIENT_ID')
      .replace(/\b\d{5,}\b/g, '1');
  }
  if (typeof value === 'number') return key === 'id' || key.endsWith('_id') ? 1 : value;
  if (Array.isArray(value)) return value.map((v) => sanitise(v, key));
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    // Whoever wrote a commit that was already there, unless it is this script.
    if ('name' in o && 'email' in o && 'date' in o && o.email !== WHO.email)
      return { ...o, name: 'The Octocat', email: 'octocat@example.com' };
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, sanitise(v, k)]));
  }
  return value;
}

type Answer = { status: number; headers: Headers; body: unknown; bytes: Uint8Array };

/** One request. With a name, its sanitised answer becomes fixtures/<name>.json. */
async function call(
  name: string | null,
  method: string,
  path: string,
  o: { token?: string; body?: unknown; headers?: Record<string, string>; keep?: string[] } = {},
): Promise<Answer> {
  const res = await gh(path, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
      ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
      ...o.headers,
    },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  let body: unknown = null;
  try {
    body = res.json();
  } catch {
    // No body, or bytes that are not JSON.
  }
  if (name) {
    // `keep` names the only fields kept, for an answer that describes a person.
    const kept =
      o.keep && body && typeof body === 'object'
        ? Object.fromEntries(Object.entries(body).filter(([k]) => o.keep!.includes(k)))
        : body;
    const fixture = {
      request: { method, path: sanitise(path.split('?')[0]) },
      status: res.status,
      headers: Object.fromEntries(
        KEPT_HEADERS.flatMap((h) => (res.headers.has(h) ? [[h, res.headers.get(h)]] : [])),
      ),
      body: sanitise(kept),
    };
    const text = JSON.stringify(fixture, null, 2) + '\n';
    for (const s of [owner, repoName, ...secrets])
      if (text.includes(s)) throw new Error(`${name}: the fixture still names something private`);
    mkdirSync(FIXTURES, { recursive: true });
    writeFileSync(new URL(`${name}.json`, FIXTURES), text);
    const message = (fixture.body as { message?: unknown } | null)?.message;
    console.log(`  ${name}: ${res.status}${message ? ` "${String(message)}"` : ''}`);
  }
  return { status: res.status, headers: res.headers, body, bytes: res.bytes };
}

function must(a: Answer, what: string): Answer {
  if (a.status >= 300) throw new Error(`${what}: GitHub answered ${a.status}`);
  return a;
}

// --- Authorisation: the loopback callback, PKCE S256 ---

let waiting: { state: string; done: (code: string) => void; fail: (e: Error) => void } | null =
  null;
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', REDIRECT);
  if (url.pathname === '/done') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<title>PaperWeave spike</title><p>GitHub came back. This tab can be closed.</p>');
    return;
  }
  const state = url.searchParams.get('state');
  const code = url.searchParams.get('code');
  if (url.pathname !== '/callback' || !waiting || state !== waiting.state) {
    res.writeHead(400).end('Not the answer this run is waiting for.');
    return;
  }
  // Move on at once, so that the code does not stay in the address bar.
  res.writeHead(302, { location: '/done' }).end();
  const { done, fail } = waiting;
  waiting = null;
  if (code) done(code);
  else fail(new Error(`GitHub came back with ${url.searchParams.get('error') ?? 'no code'}`));
});

/** Prints the address to open and waits for GitHub to come back. */
async function authorise(run: number): Promise<{ code: string; verifier: string; ms: number }> {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const started = Date.now();
  const code = await new Promise<string>((done, fail) => {
    const late = setTimeout(
      () => fail(new Error(`run ${run}: nobody authorised within 10 minutes`)),
      600_000,
    );
    waiting = { state, fail, done: (c) => (clearTimeout(late), done(c)) };
    console.log(
      `AUTHORISE run ${run}: ${authorizeUrl(urls, { clientId, redirectUri: REDIRECT, state, challenge })}`,
    );
  });
  secrets.add(code);
  return { code, verifier, ms: Date.now() - started };
}

// --- The measurements, on the first run's token ---

const TEXTS: Record<string, string> = {
  'crlf.txt': 'line one\r\nline two\r\n',
  'bom.txt': '﻿bom first\n',
  'bom-crlf.txt': '﻿bom first\r\nthen CRLF\r\n',
  'lone-cr.txt': 'old Mac\rline ends\r',
  'nfd.txt': 'café with a combining accent, no final newline',
};
const BINARY: Record<string, Uint8Array> = {
  empty: new Uint8Array(),
  binary: Uint8Array.from([0, 255, 13, 10, 128, 0, 10]),
};
const ABSENT = '0123456789abcdef0123456789abcdef01234567';

function gitHash(bytes: Uint8Array): string {
  return execFileSync('git', ['hash-object', '--no-filters', '--stdin'], { input: bytes })
    .toString()
    .trim();
}

async function measure(token: string): Promise<void> {
  const R = `/repos/${repo}`;
  const t = { token };

  // Who and what the token reaches. Stop unless it is the throwaway repository alone.
  must(
    await call('user', 'GET', '/user', { ...t, keep: ['login', 'id', 'node_id', 'type'] }),
    'user',
  );
  const inst = must(await call('installations', 'GET', '/user/installations', t), 'installations')
    .body as { installations: { id: number }[] };
  const seen: string[] = [];
  for (const i of inst.installations) {
    const r = must(
      await call('installation-repositories', 'GET', `/user/installations/${i.id}/repositories`, t),
      'repositories',
    ).body as { repositories: { full_name: string }[] };
    seen.push(...r.repositories.map((x) => x.full_name));
  }
  if (seen.length !== 1 || seen[0] !== repo)
    throw new Error(`the App reaches ${seen.length} repositories, not only the one named`);
  console.log('  the App reaches that one repository and no other');

  const info = must(await call('repository', 'GET', R, t), 'repository').body as {
    default_branch: string;
  };
  const head = (
    must(await call('ref', 'GET', `${R}/git/ref/heads/${info.default_branch}`, t), 'ref').body as {
      object: { sha: string };
    }
  ).object.sha;
  const baseTree = (
    must(await call('commit', 'GET', `${R}/git/commits/${head}`, t), 'commit').body as {
      tree: { sha: string };
    }
  ).tree.sha;

  // Blobs sent as base64: GitHub's id against ours and against git's.
  const all: Record<string, Uint8Array> = { ...BINARY };
  for (const [name, text] of Object.entries(TEXTS)) all[name] = Buffer.from(text, 'utf8');
  let first = true;
  for (const [name, bytes] of Object.entries(all)) {
    const made = must(
      await call(first ? 'blob-created' : null, 'POST', `${R}/git/blobs`, {
        ...t,
        body: { content: Buffer.from(bytes).toString('base64'), encoding: 'base64' },
      }),
      `blob ${name}`,
    );
    if (first)
      for (const h of KEPT_HEADERS.filter((x) => x.startsWith('x-ratelimit')))
        console.log(`  blob creation ${h}: ${made.headers.get(h)}`);
    first = false;
    const sha = (made.body as { sha: string }).sha;
    const same = sha === blobSha(bytes) && sha === gitHash(bytes);
    console.log(`  base64 blob ${name}: ${same ? 'id equals git hash-object' : 'ID DIFFERS'}`);
    if (!same) throw new Error(`blob ${name}: GitHub's id is not git's`);
  }

  // Text sent inline in a tree: is it stored byte for byte?
  const tree = must(
    await call('tree-created', 'POST', `${R}/git/trees`, {
      ...t,
      body: {
        base_tree: baseTree,
        tree: Object.entries(TEXTS).map(([name, content]) => ({
          path: `spike/${name}`,
          mode: '100644',
          type: 'blob',
          content,
        })),
      },
    }),
    'tree',
  ).body as { sha: string };
  const listed = must(
    await call('tree-recursive', 'GET', `${R}/git/trees/${tree.sha}?recursive=1`, t),
    'tree listing',
  ).body as { tree: { path: string; sha: string }[]; truncated: boolean };
  for (const [name, text] of Object.entries(TEXTS)) {
    const bytes = Buffer.from(text, 'utf8');
    const sha = listed.tree.find((e) => e.path === `spike/${name}`)?.sha ?? '';
    const raw = must(
      await call(null, 'GET', `${R}/git/blobs/${sha}`, {
        ...t,
        headers: { accept: 'application/vnd.github.raw+json' },
      }),
      `raw blob ${name}`,
    ).bytes;
    const same = sha === gitHash(bytes) && Buffer.compare(raw, bytes) === 0;
    console.log(`  inline content ${name}: ${same ? 'byte-exact' : 'CHANGED BY GITHUB'}`);
    if (!same) throw new Error(`inline ${name}: GitHub did not store the bytes sent`);
  }

  // A branch of our own, then every refusal the push has to understand.
  const refs = `${R}/git/refs`;
  const mine = `${refs}/heads/${branch}`;
  const newRef = { ...t, body: { ref: `refs/heads/${branch}`, sha: head } };
  must(await call('ref-created', 'POST', refs, newRef), 'create branch');
  try {
    await call('ref-already-exists', 'POST', refs, newRef);
    const commit = async (treeSha: string, parent: string, message: string) =>
      (
        must(
          await call(message === 'A' ? 'commit-created' : null, 'POST', `${R}/git/commits`, {
            ...t,
            body: { message, tree: treeSha, parents: [parent], author: WHO, committer: WHO },
          }),
          `commit ${message}`,
        ).body as { sha: string }
      ).sha;
    const move = (name: string, sha: string, ref = mine) =>
      call(name, 'PATCH', ref, { ...t, body: { sha, force: false } });

    const a = await commit(tree.sha, head, 'A');
    must(await move('ref-updated', a), 'fast-forward');
    // B is A's sibling: moving the branch to it would drop A.
    await move('ref-not-fast-forward', await commit(baseTree, head, 'B'));
    await move('ref-object-missing', ABSENT);
    await move('ref-update-missing-branch', a, `${mine}-absent`);
    await call('ref-missing', 'GET', `${R}/git/ref/heads/${branch}-absent`, t);
    await call('blob-missing', 'GET', `${R}/git/blobs/${ABSENT}`, t);
    await call('tree-delete-missing-path', 'POST', `${R}/git/trees`, {
      ...t,
      body: {
        base_tree: baseTree,
        tree: [{ path: 'spike/never-there.txt', mode: '100644', type: 'blob', sha: null }],
      },
    });
    await call('tree-base-missing', 'POST', `${R}/git/trees`, {
      ...t,
      body: {
        base_tree: ABSENT,
        tree: [{ path: 'x.txt', mode: '100644', type: 'blob', content: 'x' }],
      },
    });
    await call('commit-tree-missing', 'POST', `${R}/git/commits`, {
      ...t,
      body: { message: 'no tree', tree: ABSENT, parents: [a], author: WHO, committer: WHO },
    });

    // A workflow file: the App has no Workflows permission, so GitHub should refuse somewhere.
    const flow = await call('workflow-tree', 'POST', `${R}/git/trees`, {
      ...t,
      body: {
        base_tree: tree.sha,
        tree: [
          {
            path: '.github/workflows/spike.yml',
            mode: '100644',
            type: 'blob',
            content: 'on: workflow_dispatch\njobs: {}\n',
          },
        ],
      },
    });
    if (flow.status < 300) {
      const made = await call('workflow-commit', 'POST', `${R}/git/commits`, {
        ...t,
        body: {
          message: 'workflow',
          tree: (flow.body as { sha: string }).sha,
          parents: [a],
          author: WHO,
          committer: WHO,
        },
      });
      if (made.status < 300) await move('workflow-ref-update', (made.body as { sha: string }).sha);
    }

    // A protected branch needs the Administration permission, which the App does not ask for.
    const protection = `${R}/branches/${branch}/protection`;
    const guarded = await call('protection-set', 'PUT', protection, {
      ...t,
      body: {
        required_status_checks: null,
        enforce_admins: true,
        required_pull_request_reviews: { required_approving_review_count: 1 },
        restrictions: null,
      },
    });
    if (guarded.status < 300) {
      await move('ref-protected', await commit(tree.sha, a, 'C'));
      must(await call(null, 'DELETE', protection, t), 'remove protection');
    }
  } finally {
    const gone = await call('ref-deleted', 'DELETE', mine, t);
    console.log(`  the spike branch is ${gone.status === 204 ? 'deleted' : 'STILL THERE'}`);
  }
}

// --- The runs ---

server.listen(PORT, '127.0.0.1');
try {
  await call('exchange-bad-code', 'POST', `${urls.web}/login/oauth/access_token`, {
    body: {
      client_id: clientId,
      client_secret: clientSecret,
      code: 'not-a-code',
      code_verifier: 'x'.repeat(43),
      redirect_uri: REDIRECT,
    },
  });
  for (let run = 1; run <= runs; run++) {
    const { code, verifier, ms } = await authorise(run);
    console.log(`run ${run}: GitHub came back after ${ms} ms`);
    let token: string;
    if (run === 1) {
      // By hand once, to keep the shape of the answer; the values are all replaced.
      const res = await gh(`${urls.web}/login/oauth/access_token`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          code_verifier: verifier,
          redirect_uri: REDIRECT,
        }),
      });
      const body = res.json<Record<string, unknown>>();
      if (typeof body.access_token !== 'string') throw new Error('GitHub refused the code');
      token = body.access_token;
      for (const v of Object.values(body))
        if (typeof v === 'string' && v.length > 20) secrets.add(v);
      mkdirSync(FIXTURES, { recursive: true });
      writeFileSync(
        new URL('exchange-ok.json', FIXTURES),
        JSON.stringify({ status: res.status, body: sanitise(body) }, null, 2) + '\n',
      );
      console.log(`  exchange-ok: ${res.status}, fields ${Object.keys(body).join(', ')}`);
    } else {
      token = await exchangeCode(gh, urls, {
        clientId,
        clientSecret,
        code,
        verifier,
        redirectUri: REDIRECT,
      });
    }
    secrets.add(token);
    try {
      if (run === 1) await measure(token);
      else console.log(`  GET /user: ${(await call(null, 'GET', '/user', { token })).status}`);
    } finally {
      await revokeToken(gh, { clientId, clientSecret, token });
      console.log('  token revoked: 204');
    }
    const after = await call(run === 1 ? 'token-revoked' : null, 'GET', '/user', { token });
    console.log(`  GET /user with the revoked token: ${after.status}`);
    if (after.status !== 401) throw new Error('the revoked token still works');
    if (run === 1) {
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      await call('revoke-again', 'DELETE', `/applications/${clientId}/token`, {
        headers: { authorization: `Basic ${basic}` },
        body: { access_token: token },
      });
    }
  }
} finally {
  server.close();
  server.closeAllConnections();
}
