// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// Sign-up closed (SIGNUP_ALLOW): who is sent a sign-in link, and that everyone else is answered
// the same way.
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createAuth } from './auth.ts';
import { sendEmail } from './email.ts';
import { approveWaitlist, expireWaitlist } from './waitlist.ts';
import { createProject, invite } from './projects.ts';
import { TEST_ENV, testDb } from './testing.ts';

vi.mock('./email.ts', () => ({ sendEmail: vi.fn(async () => {}) }));

let t: Awaited<ReturnType<typeof testDb>>;
let owner: { id: string };
const sent: string[] = [];
let gated: ReturnType<typeof createAuth>;
beforeAll(async () => {
  t = await testDb();
  // Signed in while sign-up was open, so they have accounts.
  owner = await t.signIn('owner@listed.example');
  await t.signIn('existing@elsewhere.example');
  gated = createAuth(t.pool, async ({ email }) => void sent.push(email), {
    ...TEST_ENV,
    SIGNUP_ALLOW: ' Owner@Listed.example , New.Listed@listed.example,@team.example',
  });
});
afterAll(() => t.close());

/** Ask for a link as the sign-in form does; what the person is answered, and whether it was sent. */
async function ask(email: string, auth = gated) {
  sent.length = 0;
  const res = await auth.handler(
    new Request(`${TEST_ENV.BETTER_AUTH_URL}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  );
  expect(res.headers.get('X-PaperWeave-Email-OTP')).toBe('1');
  return {
    answer: `${res.status} ${await res.text()}`,
    sent: sent.some((to) => to.toLowerCase() === email.toLowerCase()),
  };
}

test('an address with an account is sent a link', async () => {
  expect((await ask('existing@elsewhere.example')).sent).toBe(true);
});

test('an address on the list is sent a link, however it is written', async () => {
  expect((await ask('NEW.LISTED@listed.example')).sent).toBe(true);
});

test('any address at a listed domain is sent a link, and not one at a domain that only ends alike', async () => {
  expect((await ask('new@team.example')).sent).toBe(true);
  expect((await ask('new@notteam.example')).sent).toBe(false);
});

test('an address invited by a listed person is sent a link; once the invitation is gone, it is not', async () => {
  const paper = await createProject(t.pool, owner.id, 'Gate');
  await invite(t.pool, owner.id, paper.id, 'guest@outside.example', 'editor');
  expect((await ask('guest@outside.example')).sent).toBe(true);
  await t.pool.query(`update invitations set expires_at = now() where email = $1`, [
    'guest@outside.example',
  ]);
  expect((await ask('guest@outside.example')).sent).toBe(false);
});

test('an invitation from someone not on the list does not let anyone in', async () => {
  // existing@elsewhere.example has an account but is not listed: an invitee who invites others.
  const other = await t.signIn('existing@elsewhere.example');
  const paper = await createProject(t.pool, other.id, 'Theirs');
  await invite(t.pool, other.id, paper.id, 'friend@outside.example', 'viewer');
  expect((await ask('friend@outside.example')).sent).toBe(false);
});

test('a refused address gets the same response, a waitlist email without a link, and a log entry', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const refused = await ask('stranger@nowhere.example');
  expect(refused.sent).toBe(false);
  expect(refused.answer).toBe((await ask('new@team.example')).answer);
  expect(warn).toHaveBeenCalledWith('sign-in link not sent to s…@nowhere.example: not invited');
  warn.mockRestore();
  expect(sendEmail).toHaveBeenCalledWith(
    'stranger@nowhere.example',
    'PaperWeave waitlist',
    "You're on the PaperWeave waitlist; we'll email you when your invitation is ready.",
  );
});

test('repeat requests keep one waitlist entry and approval lets the address sign in', async () => {
  const email = 'waiting@example.org';
  await ask(email);
  const entry = async () =>
    (await t.pool.query('select * from waitlist where email = $1', [email])).rows;
  const [first] = await entry();
  expect(first.approved_at).toBeNull();
  await ask(email.toUpperCase());
  const again = await entry();
  expect(again).toHaveLength(1);
  expect(again[0].first_seen).toEqual(first.first_seen);
  expect(again[0].last_seen.getTime()).toBeGreaterThan(first.last_seen.getTime());
  await approveWaitlist(t.pool, email.toUpperCase(), 'https://staging.example.org/');
  expect(sendEmail).toHaveBeenCalledWith(
    email,
    'Your PaperWeave invitation',
    'Your invitation is ready: sign in at https://staging.example.org/sign-in',
  );
  expect((await ask(email)).sent).toBe(true);
});

test('waitlist mail shares the address limit with sign-in links', async () => {
  const email = 'limited@outside.example';
  vi.mocked(sendEmail).mockClear();
  for (let i = 0; i < 3; i++) expect((await ask(email)).answer).toMatch(/^200 /);
  expect((await ask(email)).answer).toMatch(/^429 /);
  expect(sendEmail).toHaveBeenCalledTimes(1);
});

test('notice deliveries have a separate hourly cap and never hold up the response', async () => {
  await t.pool.query('delete from sign_in_links');
  await t.pool.query("update waitlist set notified_at = now() - interval '2 hours'");
  const deliveries: (() => Promise<void>)[] = [];
  const send = vi.fn(async () => {});
  const auth = createAuth(
    t.pool,
    send,
    {
      ...TEST_ENV,
      SIGNUP_ALLOW: '@listed.example',
      SIGN_IN_EMAILS_PER_HOUR: '1',
      WAITLIST_NOTICES_PER_HOUR: '1',
    },
    (job) => deliveries.push(job),
  );
  vi.mocked(sendEmail).mockClear();
  const first = await ask('one@outside.example', auth);
  expect(first.answer).toMatch(/^200 /);
  expect((await ask('two@outside.example', auth)).answer).toBe(first.answer);
  expect((await ask('owner@listed.example', auth)).answer).toBe(first.answer);
  expect(deliveries).toHaveLength(2);
  expect(sendEmail).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await Promise.all(deliveries.map((job) => job()));
  expect(sendEmail).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    (await t.pool.query("select notified_at from waitlist where email='two@outside.example'")).rows,
  ).toEqual([{ notified_at: null }]);
  expect((await ask('other@listed.example', auth)).answer).toMatch(/^429 /);
  expect((await ask('three@outside.example', auth)).answer).toMatch(/^429 /);
});

test('a waitlist write failure is logged without disclosing eligibility', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await t.pool.query(
    "alter table waitlist add constraint reject_one check (email <> 'write-failed@outside.example')",
  );
  try {
    const response = await ask('write-failed@outside.example');
    expect(response.answer).toMatch(/^200 /);
    expect(response.answer).toBe((await ask('allowed@team.example')).answer);
    expect(log).toHaveBeenCalledWith('Could not record a waitlist request.');
  } finally {
    await t.pool.query('alter table waitlist drop constraint reject_one');
    log.mockRestore();
  }
});

test('unapproved entries expire 90 days after the first request even if refreshed', async () => {
  await t.pool.query(`insert into waitlist (email, first_seen, approved_at) values
    ('old@outside.example', now() - interval '91 days', null),
    ('kept@outside.example', now() - interval '91 days', now())`);
  await expireWaitlist(t.pool);
  expect(
    (
      await t.pool.query(
        "select email from waitlist where email in ('old@outside.example','kept@outside.example')",
      )
    ).rows,
  ).toEqual([{ email: 'kept@outside.example' }]);
});
