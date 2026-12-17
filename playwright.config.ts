import { defineConfig } from '@playwright/test';
import { readdirSync, readFileSync, statfsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The ports of the two servers this run starts. Slot A (3100, 4100) is what CI uses; another
// slot sets both, and DATABASE_URL, so that two runs do not meet (README.md, "Test slots").
const webPort = Number(process.env.E2E_WEB_PORT) || 3100;
const syncPort = Number(process.env.E2E_SYNC_PORT) || 4100;

// The fake GitHub this run starts (scripts/fake-github.ts), for GitHub sync's tests. Another slot
// sets E2E_GITHUB_PORT too. GitHub sync needs versions, so a run with VERSIONS=0 starts neither
// the fake nor gitsync (which would refuse to start), and the web app shows nothing of GitHub.
// Not 4190: that port is one `fetch` refuses outright ("bad port"), in Node as in browsers.
const githubPort = Number(process.env.E2E_GITHUB_PORT) || 4180;
const fakeGitHub = `http://127.0.0.1:${githubPort}`;
const githubSync = process.env.VERSIONS?.trim() !== '0';

const pdfEdit = process.env.PAPERWEAVE_PDF_EDIT === '1';

// The services in infra/compose.yaml. The environment overrides these.
const services = {
  DATABASE_URL: 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  BETTER_AUTH_SECRET: 'local-tests-only-3kq9Zr7mVx2Lp8Tn5Wc1Yd4Hb6Jf0Gs',
  BETTER_AUTH_URL: `http://localhost:${webPort}`,
  SYNC_URL: `ws://localhost:${syncPort}`,
  SYNC_PORT: String(syncPort),
  SMTP_URL: 'smtp://localhost:1025',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_BUCKET: 'paperweave',
  S3_ACCESS_KEY: 'dev',
  S3_SECRET_KEY: 'dev',
  // Sign-up closed, as a deployment has it: every test's address is at example.org
  // (tests/e2e/helpers.ts `address`); anyone else needs an invitation.
  SIGNUP_ALLOW: '@example.org',
  EMAIL_FROM: 'PaperWeave <no-reply@example.org>',
  // Tests stand in for a proxy: each person sends an address of their own in this header.
  TRUSTED_IP_HEADER: 'x-forwarded-for',
  // A stand-in for the DOI registry, started by the test that needs one.
  CROSSREF_URL: 'http://127.0.0.1:4391',
  GRAMMAR_URL: 'http://127.0.0.1:8010',
  // The editor workbench at /spike, which the spike tests use. Off anywhere people use.
  SPIKE: '1',
  // Editing in the PDF stays off (as it ships) unless the run sets PAPERWEAVE_PDF_EDIT=1: with it
  // on, the one build worker makes a second, marked build after every successful build, which
  // holds up the builds other tests wait for. Only pdf-edit.spec.ts needs it (and only runs with
  // it); CI runs that spec in a step of its own.
  ...(pdfEdit ? { NEXT_PUBLIC_PDF_EDIT: '1' } : {}),
  ...(process.env as Record<string, string>),
  // Pages is on by default; tests keep it off unless the run sets PAGES=1, as the specs expect.
  PAGES: process.env.PAGES || '0',
  // GitHub sync on: every paper's menu has one more item, GitHub, and github.spec.ts uses the
  // rest. The App is the fake GitHub's. The web app is a production build, which refuses any
  // address for GitHub but GitHub's own, so it is given none: it sends the browser to github.com
  // as a deployment does, and the tests' browsers answer for that address from the fake
  // (tests/e2e/github.ts). Only gitsync talks to GitHub from a server, and it is given the fake.
  GITHUB_SYNC: '1',
  GITHUB_APP_CLIENT_ID: 'Iv1.fakeclient',
  GITHUB_APP_SLUG: 'paperweave-sync',
};

/** The tag of a test that asserts a time: it runs in the `timing` project, alone (below). */
const TIMING = /@timing/;

/**
 * Whether /dev/shm can hold the browser's shared memory: a memory filesystem of a gigabyte or
 * more (a runner's is 8 GB; a container's default is 64 MB, which is why Playwright does not use
 * it). See the `timing` project.
 */
function roomyShm() {
  try {
    const shm = statfsSync('/dev/shm');
    return shm.bsize * shm.bavail >= 2 ** 30;
  } catch {
    return false;
  }
}

// Specs that run in a step of their own, never in the e2e project's shards.
const apart = [/mail-down\.spec\.ts$/, ...(pdfEdit ? [] : [/pdf-edit\.spec\.ts$/])];

/**
 * CI's browser shards: E2E_SHARD=k/n runs the k-th of n. Playwright's own --shard cuts the tests,
 * in file order, into runs of equal count, and the long specs sit near the start of the alphabet,
 * so one shard had half again the test time of another. Here whole spec files are dealt out by
 * the seconds they took in CI (tests/e2e/shard-weights.json, written by scripts/e2e-weights.ts),
 * the longest first, each to the shard with the least so far; a spec not listed yet counts as
 * UNWEIGHED seconds. A shard starts with the time it spends in other steps (E2E_SHARD_ALSO).
 * Inside a shard, fullyParallel spreads the tests over the workers.
 */
function shardSpecs(shard: string): RegExp[] {
  const [k, n] = shard.split('/').map(Number);
  if (!(n >= 1 && k >= 1 && k <= n)) throw new Error(`E2E_SHARD=${shard}: expected k/n`);
  const UNWEIGHED = 10;
  const weights: Record<string, number> = JSON.parse(
    readFileSync(new URL('./tests/e2e/shard-weights.json', import.meta.url), 'utf8'),
  );
  const specs = readdirSync(new URL('./tests/e2e/', import.meta.url))
    // The pages and pages-perf jobs own these files, including the switch-independent
    // spike and fixture tests. Local runs and the changed-spec repeat job stay unfiltered.
    .filter((f) => f !== 'pages-spike.spec.ts' && f !== 'pages.perf.spec.ts')
    .filter((f) => f.endsWith('.spec.ts') && !apart.some((r) => r.test(f)))
    .map((f) => ({ f, s: weights[f] ?? UNWEIGHED }))
    .sort((a, b) => b.s - a.s || a.f.localeCompare(b.f));
  // Seconds of the run each shard spends in other steps (E2E_SHARD_ALSO, one per shard), as test
  // time: that many seconds on each worker.
  const workers = Number(process.env.E2E_WORKERS) || 1;
  const also = (process.env.E2E_SHARD_ALSO ?? '').split(',').map((x) => Number(x) || 0);
  const shards = Array.from({ length: n }, (_, i) => ({
    s: (also[i] ?? 0) * workers,
    specs: [] as string[],
  }));
  for (const { f, s } of specs) {
    const least = shards.reduce((a, b) => (b.s < a.s ? b : a));
    least.s += s;
    least.specs.push(f);
  }
  return shards[k - 1].specs.map((f) => new RegExp(`/${f.replace(/\./g, '\\.')}$`));
}

const HINTED = ['--font-render-hinting=full'];

export default defineConfig({
  testDir: 'tests/e2e',
  // Tests, not files, are what the workers share out. A spec whose tests must run in order, in
  // one worker, says so with test.describe.configure({ mode: 'default' }) (or 'serial').
  fullyParallel: true,
  globalSetup: './tests/e2e-global-setup.ts',
  timeout: 90_000,
  // One at a time unless E2E_WORKERS says otherwise, so that the timing tests are not competing
  // with the others for the CPU. With one build worker, three tests can wait too long for a build.
  // The general browser shards run two build workers (E2E_BUILD_WORKERS).
  workers: Number(process.env.E2E_WORKERS) || 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${webPort}`,
    trace: 'off',
    // The Pages jobs in CI (PAGES=1) keep a picture of the page where a test failed: what Pages
    // draws depends on the machine (its fonts, above all), and a picture shows it. Not traces.
    screenshot: process.env.CI && process.env.PAGES === '1' ? 'only-on-failure' : 'off',
    // Glyphs hinted, as CI's browser draws them. A stock headless shell hints fully, and sets each
    // advance of a face it hints (KaTeX's, a served TeX face) to a whole pixel; a shell started
    // with --font-render-hinting=none, as some machines' are, does not, and a spec could pass
    // there and fail in CI (#515: a box fitted at one size, drawn 0.4 px wide at another).
    launchOptions: { args: HINTED },
  },
  projects: [
    {
      name: 'e2e',
      testIgnore: apart,
      grepInvert: TIMING,
      ...(process.env.E2E_SHARD ? { testMatch: shardSpecs(process.env.E2E_SHARD) } : {}),
    },
    // The tests that hold a time to a ceiling (tagged @timing), one at a time. Run them on their
    // own, after the others (CI's pages job does), so that what they time is the page's work and
    // not another test's: beside another worker's test, a key that took 10 ms of the CPU took up
    // to 80 ms on the clock, the renderer waiting for a CPU, and the longest task broke its
    // ceiling. Not a dependency of e2e's: a project's dependencies run whole, whatever files the
    // command names.
    {
      name: 'timing',
      testIgnore: apart,
      grep: TIMING,
      workers: 1,
      // The browser's shared memory in /dev/shm, as a person's Chrome has it. Playwright starts
      // Chrome with --disable-dev-shm-usage, which puts every shared-memory buffer in a deleted
      // file under /tmp. Each answer to a `fetch` comes to the page through one, and the page's
      // main thread frees it. On a runner /tmp is ext4 mounted with `discard`: freeing the file
      // sends the disk a TRIM for its blocks and waits for it, 20 to 170 ms in which the thread
      // is asleep in the kernel (its stack there, each time: ext4_evict_inode, ext4_truncate,
      // blkdev_issue_discard, submit_bio_wait). That was the long task with "no script" and no
      // rendering in the timed windows: 14 in 512 windows, and none in 308 with /dev/shm (PR #470).
      ...(roomyShm()
        ? {
            use: {
              launchOptions: { args: HINTED, ignoreDefaultArgs: ['--disable-dev-shm-usage'] },
            },
          }
        : {}),
      ...(process.env.E2E_SHARD ? { testMatch: shardSpecs(process.env.E2E_SHARD) } : {}),
    },
    // Pauses the one mail container for everyone, so it runs when nothing else is running.
    { name: 'mail-down', testMatch: /mail-down\.spec\.ts/, dependencies: ['e2e'] },
  ],
  webServer: [
    {
      // A production build: the dev server reloads the page whenever a file in the repo
      // changes, test output included.
      //
      // --keepAliveTimeout: an hour, longer than any test runs. Without it Node closes a socket
      // that has been idle for 6 s (its 5 s and a 1 s buffer). Playwright's request client
      // (page.request) keeps idle sockets until the context closes, and Node's agent ignores the
      // server's `Keep-Alive: timeout=5` because Playwright gives it no timeout of its own. So a
      // request sent about 6 s after the one before could go out on a socket the server was
      // closing, and fail with ECONNRESET. With the server never closing first, that cannot happen.
      command: `pnpm --filter @paperweave/server migrate && pnpm --filter @paperweave/web build && pnpm --filter @paperweave/web exec next start -p ${webPort} --keepAliveTimeout 3600000`,
      url: `http://localhost:${webPort}/spike`,
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
      env: services,
    },
    // The build workers: one unless E2E_BUILD_WORKERS says more. They share the queue as the
    // service's workers do (a build is taken `for update skip locked`), and each keeps its own
    // warm folder (BUILD_WARM_DIR), so that two never use one paper's folder at the same time.
    // Needs Docker and the TeX image.
    ...Array.from({ length: Number(process.env.E2E_BUILD_WORKERS) || 1 }, (_, i) => ({
      command: 'pnpm --filter @paperweave/workers start',
      wait: { stdout: /build worker ready/ },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: i
        ? { ...services, BUILD_WARM_DIR: join(tmpdir(), `paperweave-warm-${i + 1}`) }
        : services,
    })),
    {
      command: 'pnpm --filter @paperweave/sync start',
      url: `http://localhost:${syncPort}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: services,
    },
    ...(githubSync
      ? [
          {
            command: `node scripts/fake-github.ts ${githubPort}`,
            url: `${fakeGitHub}/__test/ready`,
            reuseExistingServer: !process.env.CI,
            timeout: 30_000,
          },
          // gitsync: the one process that talks to GitHub and is given the App's client secret,
          // as in a deployment; here both are the fake's. The addresses come after the
          // environment's own on purpose: a GitHub Actions runner sets GITHUB_API_URL to the real
          // GitHub for every step, and no test may reach it.
          {
            command: 'pnpm --filter @paperweave/gitsync start',
            wait: { stdout: /gitsync ready/ },
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
            env: {
              ...services,
              GITHUB_APP_CLIENT_SECRET: 'fake-client-secret',
              GITHUB_API_URL: fakeGitHub,
              GITHUB_WEB_URL: fakeGitHub,
            },
          },
        ]
      : []),
  ],
});
