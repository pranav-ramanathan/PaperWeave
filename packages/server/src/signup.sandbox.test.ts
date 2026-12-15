// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
// Sign-up closed (SIGNUP_ALLOW): who is sent a sign-in link, and that everyone else is answered
// the same way.
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createAuth } from './auth.ts';
import { createProject, invite } from './projects.ts';
import { TEST_ENV, testDb } from './testing.ts';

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
async function ask(email: string) {
  sent.length = 0;
  const res = await gated.handler(
    new Request(`${TEST_ENV.BETTER_AUTH_URL}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  );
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

test('a refused address is answered exactly as an accepted one, sent nothing, and logged', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const refused = await ask('stranger@nowhere.example');
  expect(refused.sent).toBe(false);
  expect(refused.answer).toBe((await ask('new@team.example')).answer);
  expect(warn).toHaveBeenCalledWith('sign-in link not sent to s…@nowhere.example: not invited');
  warn.mockRestore();
});
