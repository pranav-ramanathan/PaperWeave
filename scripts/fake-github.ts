// The fake GitHub (packages/server/src/github/fake.ts) as a process of its own, for the browser
// tests: the web app and gitsync are pointed at it (playwright.config.ts), and a test arranges
// what is "on GitHub" through the calls under /__test/ below (tests/e2e/github.ts wraps them).
// It listens on 127.0.0.1 only, holds nothing real and reaches nothing.
// Run: node scripts/fake-github.ts [port]
import { type FakeFile, type FakeGitHub, fakeGitHub } from '../packages/server/src/github/fake.ts';

const port = Number(process.argv[2] ?? process.env.E2E_GITHUB_PORT) || 4190;

/** Who a browser is signed in to GitHub as: the tests give each person this cookie. */
const SIGNED_IN = 'fake_github_user';

/** A file as a test sends it: text, bytes as `{ base64 }`, a mode's entry, or null to delete. */
type Sent = string | { base64: string } | { mode: string; content?: string; sha?: string } | null;
const file = (f: Sent): FakeFile | null =>
  f && typeof f === 'object' && 'base64' in f ? Buffer.from(f.base64, 'base64') : f;
const files = (sent: Record<string, Sent>) =>
  Object.fromEntries(Object.entries(sent).map(([path, f]) => [path, file(f)]));

// What a test may arrange and read. Each takes the JSON it is posted and answers with JSON.
const calls: Record<string, (fake: FakeGitHub, b: never) => unknown> = {
  ready: () => ({}),
  user: (fake, b: { login: string; name?: string | null }) => ({
    id: fake.addUser(b.login, b.name),
  }),
  installation: (fake, b: { account: string }) => ({ id: fake.addInstallation(b.account) }),
  uninstall: (fake, b: { installation: number }) => fake.uninstall(b.installation),
  repo: (
    fake,
    b: {
      repo: string;
      installation: number;
      access: Record<number, 'pull' | 'push' | 'admin'>;
      files?: Record<string, Sent>;
      private?: boolean;
    },
  ) => ({
    id: fake.addRepo({ ...b, files: b.files && (files(b.files) as Record<string, FakeFile>) }),
  }),
  commit: (
    fake,
    b: { repo: string; branch: string; files: Record<string, Sent>; message?: string },
  ) => ({
    sha: fake.commit(b.repo, b.branch, files(b.files), b.message),
  }),
  private: (fake, b: { repo: string; value: boolean }) => fake.setPrivate(b.repo, b.value),
  head: (fake, b: { repo: string; branch: string }) => ({ sha: fake.head(b.repo, b.branch) }),
  // A commit as GitHub holds it: its message, who made it, and every file's bytes.
  read: (fake, b: { sha: string }) => {
    const c = fake.commitOf(b.sha);
    if (!c) return { commit: null };
    return {
      commit: { message: c.message, parents: c.parents, author: c.author },
      files: Object.fromEntries(
        [...fake.files(b.sha)].map(([path, bytes]) => [
          path,
          Buffer.from(bytes).toString('base64'),
        ]),
      ),
    };
  },
  // The requests GitHub got whose path has `has` in it (a repository's name, say).
  log: (fake, b: { has?: string }) => ({
    log: fake.log.filter((r) => !b.has || r.path.includes(b.has)),
  }),
};

const fake = await fakeGitHub({
  port,
  first(req, url, raw) {
    // Each browser is its own person at GitHub, by its cookie: tests run side by side.
    if (url.pathname === '/login/oauth/authorize') {
      const id = (req.headers.cookie ?? '').match(new RegExp(`(?:^|; )${SIGNED_IN}=(\\d+)`))?.[1];
      fake.signedIn = id ? Number(id) : undefined;
      return undefined;
    }
    if (!url.pathname.startsWith('/__test/')) return undefined;
    const call = calls[url.pathname.slice('/__test/'.length)];
    if (!call) return { status: 404, body: { message: 'No such call.' }, headers: {} };
    const body = (raw.length ? JSON.parse(raw.toString('utf8')) : {}) as never;
    return { status: 200, body: call(fake, body) ?? {}, headers: {} };
  },
});
console.log(`fake GitHub ready at ${fake.url}`);

for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => process.exit(0));
