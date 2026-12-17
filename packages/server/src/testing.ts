// Helpers for tests that need the services in infra/compose.yaml.
import { connect } from './db.ts';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createAuth } from './auth.ts';
import { migrate } from './migrate.ts';

/** Defaults match infra/compose.yaml; the environment overrides them. */
export const TEST_ENV = {
  DATABASE_URL: 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_BUCKET: 'paperweave-test',
  S3_ACCESS_KEY: 'dev',
  S3_SECRET_KEY: 'dev',
  BETTER_AUTH_SECRET: 'local-tests-only-3kq9Zr7mVx2Lp8Tn5Wc1Yd4Hb6Jf0Gs',
  BETTER_AUTH_URL: 'http://localhost:3000',
  GRAMMAR_URL: 'http://localhost:8010',
  ...process.env,
} as Record<string, string>;

/** The environment variable in which a test run names its template database. */
const TEMPLATE = 'PAPERWEAVE_TEST_TEMPLATE';

const adminPool = () => new pg.Pool({ connectionString: TEST_ENV.DATABASE_URL, max: 1 });
const urlOf = (database: string) => {
  const url = new URL(TEST_ENV.DATABASE_URL);
  url.pathname = '/' + database;
  return url.href;
};

/**
 * A migrated database for `testDb` to copy, made once for a whole test run (testing-setup.ts,
 * before any test file starts). Returns what drops it again.
 *
 * Every test file used to migrate its own database in its `beforeAll`: 46 transactions of DDL,
 * half a second to a second of the database's work when it has the machine to itself, in a hook
 * that has ten. On a runner where the database was held up for a while (short of processor, or
 * waiting for the disk) that took more than the ten, and the file failed before its first test.
 * A copy is one statement and about a third of that work.
 */
export async function testTemplate() {
  const name = `test_template_${randomBytes(6).toString('hex')}`;
  const db = adminPool();
  try {
    await db.query(`create database ${name}`);
    const pool = connect(urlOf(name));
    try {
      await migrate(pool);
    } finally {
      await pool.end();
    }
    // A database cannot be copied while anyone is connected to it. Nobody can be, now: a copy
    // never waits for somebody who looked inside.
    await db.query(`alter database ${name} allow_connections false`);
  } catch (err) {
    await db.query(`drop database if exists ${name}`).catch(() => {});
    await db.end();
    throw err;
  }
  process.env[TEMPLATE] = name;
  return async () => {
    delete process.env[TEMPLATE];
    await db.query(`drop database if exists ${name}`);
    await db.end();
  };
}

/** A fresh, migrated database that is dropped again by `close`. */
export async function testDb() {
  const name = `test_${randomBytes(6).toString('hex')}`;
  const admin = adminPool();
  // A copy of the run's template. Without one (a run that did not make it), migrated here.
  const template = process.env[TEMPLATE];
  await admin.query(`create database ${name}${template ? ` template ${template}` : ''}`);
  // A commit here does not wait for the disk: nothing in a test database outlives its test file,
  // and signing five people in was some forty such waits.
  await admin.query(`alter database ${name} set synchronous_commit to off`);
  const url = urlOf(name);
  // Made the way the services make theirs, so that it too survives a connection being lost.
  const pool = connect(url);
  if (!template) await migrate(pool);
  const links: { email: string; url: string; token: string; otp: string }[] = [];
  const auth = createAuth(pool, async (link) => void links.push(link), TEST_ENV);
  return {
    pool,
    auth,
    /** Every sign-in link "sent" so far. */
    links,
    /** Sign in as the confirm page does, with the emailed link's token. Returns the user's ID and session cookie. */
    async signIn(email: string, name?: string) {
      const base = TEST_ENV.BETTER_AUTH_URL + '/api/auth';
      const asked = await auth.handler(
        new Request(base + '/sign-in/magic-link', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, ...(name !== undefined && { name }) }),
        }),
      );
      if (!asked.ok) throw new Error(`sign-in request failed: ${asked.status}`);
      // What the confirm page's action does when its button is pressed.
      const verified = await auth.api.magicLinkVerify({
        query: { token: links.at(-1)!.token },
        headers: new Headers(),
        returnHeaders: true,
      });
      const cookie = verified.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
      if (!session) throw new Error('sign-in did not produce a session');
      return { id: session.user.id, email: session.user.email, cookie };
    },
    url,
    async close() {
      await pool.end();
      // The pool's sockets may still be closing: wait for them rather than cutting them off.
      for (let i = 0; ; i++) {
        const dropped = await admin.query(`drop database ${name}`).then(
          () => true,
          (err) => (i < 100 ? false : Promise.reject(err)),
        );
        if (dropped) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await admin.end();
    },
  };
}
