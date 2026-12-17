// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import {
  PASSWORD_REFUSED,
  PASSWORD_TRIES,
  confirmSignUp,
  confirmationAddress,
  createAuth,
} from './auth.ts';
import { TEST_ENV, testDb } from './testing.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());
afterEach(() => vi.unstubAllGlobals());
beforeEach(async () => void (await t.pool.query('delete from sign_in_links')));

const PASSWORD = 'correct horse battery';
type Mail = { to: string; subject: string; text: string };

/** A sign-in service whose every email is kept, not sent. */
function service(env: Record<string, string> = {}) {
  const mail: Mail[] = [];
  const auth = createAuth(
    t.pool,
    async () => {},
    { ...TEST_ENV, ...env },
    undefined,
    async (to, subject, text) => void mail.push({ to, subject, text }),
  );
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${TEST_ENV.BETTER_AUTH_URL}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    );
  return {
    auth,
    mail,
    post,
    to: (email: string) => mail.filter((m) => m.to === email),
    /** What the confirm page's button does, with the link from the sign-up email. */
    confirm: (email: string, password = PASSWORD) =>
      confirmSignUp(
        auth,
        t.pool,
        linkIn(mail.find((m) => m.to === email)!).searchParams.get('token')!,
        password,
        new Headers(),
      ),
    signUp: (email: string, password = PASSWORD, name = 'A Reader') =>
      post('/sign-up/email', { name, email, password, callbackURL: '/projects' }),
    signIn: (email: string, password = PASSWORD) => post('/sign-in/email', { email, password }),
  };
}
const linkIn = (m: Mail) => new URL(/https?:\/\/\S+/.exec(m.text)![0]);
const users = async (email: string) =>
  (await t.pool.query('select "emailVerified" as verified from "user" where email = $1', [email]))
    .rows;
const session = (res: Response) => res.headers.getSetCookie().join().includes('session_token=');

test('an uninvited sign-up is answered as an invited one is, makes no account, and joins the waitlist', async () => {
  const s = service({ SIGNUP_ALLOW: 'invited@example.org,member@example.org' });
  await t.signIn('member@example.org');
  const answers = [];
  // A name the server cleans, so that an answer echoing the stored account would differ.
  for (const email of ['invited@example.org', 'stranger@example.org', 'member@example.org']) {
    const res = await s.signUp(email, PASSWORD, ' Eve\n Adams ');
    answers.push({
      status: res.status,
      body: await res.text(),
      cookies: res.headers.getSetCookie(),
    });
  }
  expect(answers[0]).toEqual({ status: 200, body: '{"status":true}', cookies: [] });
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);

  expect(await users('stranger@example.org')).toEqual([]);
  expect(
    (
      await t.pool.query(`select 1 from account a join "user" u on u.id = a."userId"
       where u.email = 'member@example.org' and a."providerId" = 'credential'`)
    ).rows,
    'signing up over an account does not give it a password',
  ).toEqual([]);
  expect((await t.pool.query('select email from waitlist')).rows).toEqual([
    { email: 'stranger@example.org' },
  ]);
  expect(s.to('stranger@example.org').map((m) => m.subject)).toEqual(['PaperWeave waitlist']);
  expect(s.to('member@example.org').map((m) => m.subject)).toEqual([
    'You already have a PaperWeave account',
  ]);
  // The invited address has an account that nobody can use until the address is confirmed.
  expect(await users('invited@example.org')).toEqual([{ verified: false }]);
  const [confirm] = s.to('invited@example.org');
  expect(confirm.subject).toBe('Confirm your email address for PaperWeave');
  expect(linkIn(confirm).pathname).toBe('/sign-up/confirm');
  expect(linkIn(confirm).searchParams.get('next')).toBe('/projects');
  // Asking again changes nothing for the stranger, and sends no second notice.
  await s.signUp('stranger@example.org');
  expect(s.to('stranger@example.org')).toHaveLength(1);
  expect(await users('stranger@example.org')).toEqual([]);
});

test('a password account cannot be used until its address is confirmed, and the emailed address alone confirms nothing', async () => {
  const s = service();
  const email = 'unconfirmed@example.org';
  expect((await s.signUp(email)).status).toBe(200);
  const refused = await s.signIn(email);
  expect(refused.status).toBe(403);
  expect(((await refused.json()) as { code: string }).code).toBe('EMAIL_NOT_VERIFIED');
  expect(session(refused)).toBe(false);
  // Refusing sends nothing more: a new confirmation comes by resetting the password.
  expect(s.to(email)).toHaveLength(1);

  const token = linkIn(s.to(email)[0]).searchParams.get('token')!;
  expect(confirmationAddress(token)).toBe('u…@example.org');
  expect(confirmationAddress('not-a-token')).toBeNull();
  // A mail scanner: a plain GET of the emailed page, and of the library's own address.
  const base = `${TEST_ENV.BETTER_AUTH_URL}/api/auth`;
  for (const path of [
    `/verify-email?token=${token}`,
    `/verify-email?token=${token}&callbackURL=%2F`,
  ])
    expect((await s.auth.handler(new Request(base + path))).status).toBe(404);
  expect(
    (await s.post('/send-verification-email', { email })).status,
    'no other way to be sent one',
  ).toBe(404);
  expect(await users(email)).toEqual([{ verified: false }]);

  // What the confirm page's button does, with the password: the address is confirmed and the
  // person is signed in.
  const confirmed = await s.confirm(email);
  expect(confirmed).toBeInstanceOf(Headers);
  expect((confirmed as Headers).getSetCookie().join()).toContain('session_token=');
  expect(await users(email)).toEqual([{ verified: true }]);
  const signedIn = await s.signIn(email);
  expect(signedIn.status).toBe(200);
  expect(session(signedIn)).toBe(true);
  expect((await s.signIn(email, 'not the password')).status).toBe(401);
  // A token that is not the service's own confirms nothing, whatever the password.
  await s.signUp('forged@example.org');
  expect(
    await confirmSignUp(s.auth, t.pool, token.slice(0, -2) + 'xx', PASSWORD, new Headers()),
  ).toBe('invalid');
  const [head, , tail] = token.split('.');
  const forged = [
    head,
    Buffer.from(JSON.stringify({ email: 'forged@example.org' })).toString('base64url'),
    tail,
  ].join('.');
  expect(await confirmSignUp(s.auth, t.pool, forged, PASSWORD, new Headers())).toBe('invalid');
  expect(await users('forged@example.org')).toEqual([{ verified: false }]);
});

test('the emailed link confirms nothing without the password the account was made with', async () => {
  const s = service();
  const email = 'owner@example.org';
  // A stranger signs up with an address that is not theirs, and a password they chose.
  await s.signUp(email, 'the stranger knows this');
  // The owner of the address has the email, and not the password: pressing the button with
  // none, or with a guess, confirms nothing and starts no session.
  expect(await s.confirm(email, '')).toBe('wrong');
  expect(await s.confirm(email, 'the owner guesses')).toBe('wrong');
  expect(await users(email)).toEqual([{ verified: false }]);
  const refused = await s.signIn(email, 'the stranger knows this');
  expect(refused.status).toBe(403);
  expect(session(refused)).toBe(false);

  // The owner then only ever uses a sign-in link. The stranger's password never signs in, and
  // the old confirmation link is no use to anyone.
  await t.signIn(email);
  expect(await users(email)).toEqual([{ verified: true }]);
  expect((await s.signIn(email, 'the stranger knows this')).status).toBe(401);
  expect(await s.confirm(email, 'the stranger knows this')).toBe('invalid');
  expect((await s.signIn(email, 'the stranger knows this')).status).toBe(401);
});

test('wrong passwords at the confirm page count toward the hold, which then refuses the right one', async () => {
  const s = service();
  const email = 'confirm-guessed@example.org';
  await s.signUp(email);
  for (let i = 0; i < PASSWORD_TRIES; i++)
    expect(await s.confirm(email, `guess ${i}`)).toBe('wrong');
  expect(await s.confirm(email)).toBe('held');
  expect((await s.signIn(email)).status).toBe(429);
  expect(await users(email)).toEqual([{ verified: false }]);
  await t.pool.query("update sign_in_links set sent_at = sent_at - interval '16 minutes'");
  expect(await s.confirm(email)).toBeInstanceOf(Headers);
  expect(await users(email)).toEqual([{ verified: true }]);
});

test('a password shorter than ten characters is refused, at sign-up and at reset', async () => {
  const s = service();
  const short = await s.signUp('short@example.org', 'nine char');
  expect(short.status).toBe(400);
  expect(((await short.json()) as { code: string }).code).toBe('PASSWORD_TOO_SHORT');
  expect(await users('short@example.org')).toEqual([]);
  expect(s.mail).toEqual([]);
});

test('a reset link sets a password once, ends other sessions, and is how a link-only account gets one', async () => {
  const s = service();
  const email = 'linked@example.org';
  const before = await t.signIn(email);
  // No password yet: the answer is the same as for a wrong one.
  const none = await s.signIn(email);
  const unknown = await s.signIn('nobody@example.org');
  expect(none.status).toBe(401);
  expect(await none.text()).toBe(await unknown.text());

  const asked = await s.post('/request-password-reset', { email });
  const askedUnknown = await s.post('/request-password-reset', { email: 'nobody@example.org' });
  expect(asked.status).toBe(200);
  expect(await asked.text()).toBe(await askedUnknown.text());
  expect(s.to('nobody@example.org')).toEqual([]);
  const [reset] = s.to(email);
  expect(reset.subject).toBe('Choose a new PaperWeave password');
  expect(linkIn(reset).pathname).toBe('/reset-password');
  const token = linkIn(reset).searchParams.get('token')!;

  const short = await s.post('/reset-password', { token, newPassword: 'nine char' });
  expect(short.status).toBe(400);
  expect((await s.post('/reset-password', { token, newPassword: PASSWORD })).status).toBe(200);
  expect((await s.post('/reset-password', { token, newPassword: 'another password' })).status).toBe(
    400,
  );
  expect(session(await s.signIn(email))).toBe(true);
  expect((await s.signIn(email, 'another password')).status).toBe(401);
  // The session from before the reset is over.
  expect(
    await s.auth.api.getSession({
      headers: new Headers({ cookie: before.cookie }),
      query: { disableCookieCache: true },
    }),
  ).toBeNull();
});

test('resetting the password confirms the address of an account that never was confirmed', async () => {
  const s = service();
  const email = 'lost-mail@example.org';
  await s.signUp(email, 'the first password');
  await s.post('/request-password-reset', { email });
  const token = linkIn(s.to(email).at(-1)!).searchParams.get('token')!;
  expect((await s.post('/reset-password', { token, newPassword: PASSWORD })).status).toBe(200);
  expect(await users(email)).toEqual([{ verified: true }]);
  expect(session(await s.signIn(email))).toBe(true);
  expect((await s.signIn(email, 'the first password')).status).toBe(401);
});

test('a sign-in link to an unconfirmed password account drops the password someone else may have set', async () => {
  const s = service();
  const email = 'taken-first@example.org';
  // Someone who does not own the address signs up with it.
  await s.signUp(email, 'the intruder knows this');
  // The owner signs in by link, which confirms the address.
  await t.signIn(email);
  expect(await users(email)).toEqual([{ verified: true }]);
  expect((await s.signIn(email, 'the intruder knows this')).status).toBe(401);
});

test('reset and sign-up emails to one address are held to the burst, with the same answer each time', async () => {
  const s = service();
  const email = 'flooded@example.org';
  await t.signIn(email);
  await t.pool.query('delete from sign_in_links');
  const statuses = [];
  for (let i = 0; i < 6; i++)
    statuses.push((await s.post('/request-password-reset', { email })).status);
  expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
  expect(s.to(email)).toHaveLength(3);
  for (let i = 0; i < 6; i++) expect((await s.signUp(email)).status).toBe(200);
  expect(s.to(email).filter((m) => /already have/.test(m.subject))).toHaveLength(3);
  // Neither holds up a sign-in link to the same address.
  expect(
    (
      await t.auth.handler(
        new Request(`${TEST_ENV.BETTER_AUTH_URL}/api/auth/sign-in/magic-link`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email }),
        }),
      )
    ).status,
  ).toBe(200);
});

test('the hourly cap on emails holds for reset emails too', async () => {
  const s = service({ SIGN_IN_EMAILS_PER_HOUR: '2' });
  for (const who of ['cap-a', 'cap-b', 'cap-c']) await t.signIn(`${who}@example.org`);
  await t.pool.query('delete from sign_in_links');
  for (const who of ['cap-a', 'cap-b', 'cap-c'])
    expect((await s.post('/request-password-reset', { email: `${who}@example.org` })).status).toBe(
      200,
    );
  expect(s.mail).toHaveLength(2);
});

test('ten wrong passwords for an address hold up the next, right or wrong, and not a sign-in link', async () => {
  const s = service();
  const email = 'guessed@example.org';
  await s.signUp(email);
  expect(await s.confirm(email)).toBeInstanceOf(Headers);
  for (let i = 0; i < PASSWORD_TRIES; i++)
    expect((await s.signIn(email, `wrong guess ${i}`)).status).toBe(401);
  const held = await s.signIn(email);
  expect(held.status).toBe(429);
  expect(((await held.json()) as { message: string }).message).toBe(PASSWORD_REFUSED);
  // The same for an address with no account, so the refusal says nothing about who has one.
  for (let i = 0; i < PASSWORD_TRIES; i++) await s.signIn('no-such@example.org', `guess ${i}`);
  expect((await s.signIn('no-such@example.org')).status).toBe(429);
  // Others are not held up, and the owner can still sign in by link.
  await s.signUp('other@example.org');
  expect((await s.signIn('other@example.org')).status).toBe(403);
  await t.signIn(email);
  // A quarter of an hour on, the password works again.
  await t.pool.query("update sign_in_links set sent_at = sent_at - interval '16 minutes'");
  expect(session(await s.signIn(email))).toBe(true);
});

test('where an operator names the header their proxy sets, a client is limited on the password routes too', async () => {
  const s = service({ TRUSTED_IP_HEADER: 'X-Real-IP' });
  const from = { 'x-real-ip': '192.0.2.61' };
  const signIns = [];
  for (let i = 0; i < 4; i++)
    signIns.push(
      (await s.post('/sign-in/email', { email: `ip${i}@example.org`, password: PASSWORD }, from))
        .status,
    );
  expect(signIns).toEqual([401, 401, 401, 429]);
  const resets = [];
  for (let i = 0; i < 4; i++)
    resets.push(
      (await s.post('/request-password-reset', { email: `ip${i}@example.org` }, from)).status,
    );
  expect(resets).toEqual([200, 200, 200, 429]);
  const other = { 'x-real-ip': '192.0.2.62' };
  const signUps = [];
  for (let i = 0; i < 4; i++)
    signUps.push(
      (
        await s.post(
          '/sign-up/email',
          { name: 'A', email: `ip-up${i}@example.org`, password: PASSWORD },
          other,
        )
      ).status,
    );
  expect(signUps).toEqual([200, 200, 200, 429]);
});

test('with the leak check on, a leaked password is refused at sign-up and at reset; off, nothing is asked', async () => {
  const leaked = 'leaked password 1';
  const sha1 = createHash('sha1').update(leaked).digest('hex').toUpperCase();
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url);
    // The service's answer for the hash's first five characters: the rest of each leaked hash.
    return new Response(`0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${sha1.slice(5)}:42\r\n`, {
      headers: { 'content-type': 'text/plain' },
    });
  });

  const off = service();
  expect((await off.signUp('leak-off@example.org', leaked)).status).toBe(200);
  expect(asked).toEqual([]);

  const on = service({ PASSWORD_LEAK_CHECK: 'on' });
  const refused = await on.signUp('leak-on@example.org', leaked);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({
    code: 'PASSWORD_COMPROMISED',
    message:
      'That password has appeared in a data leak, so it is not safe to use. Choose a different one.',
  });
  expect(asked).toEqual([`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`]);
  expect(await users('leak-on@example.org')).toEqual([]);
  // The same for an address that has an account: the answer does not depend on who has one.
  expect((await on.signUp('leak-off@example.org', leaked)).status).toBe(400);
  // One that is in no leak goes through, and was asked about.
  expect((await on.signUp('leak-on@example.org', PASSWORD)).status).toBe(200);
  expect(asked).toHaveLength(3);
  expect(await users('leak-on@example.org')).toEqual([{ verified: false }]);

  // At reset.
  await on.post('/request-password-reset', { email: 'leak-on@example.org' });
  const token = linkIn(on.to('leak-on@example.org').at(-1)!).searchParams.get('token')!;
  const reset = await on.post('/reset-password', { token, newPassword: leaked });
  expect(reset.status).toBe(400);
  expect(((await reset.json()) as { code: string }).code).toBe('PASSWORD_COMPROMISED');
  // The link is not used up by the refusal.
  expect((await on.post('/reset-password', { token, newPassword: PASSWORD })).status).toBe(200);
});
