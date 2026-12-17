import { afterAll, beforeAll, expect, test } from 'vitest';
import { deleteAccount } from './account.ts';
import { acceptInvitation, createProject, invite } from './projects.ts';
import { TEST_ENV, testDb } from './testing.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  t = await testDb();
});
afterAll(() => t.close());

test('deletion removes private papers and hands shared papers to the earliest editor', async () => {
  const owner = await t.signIn('leaving@example.org');
  await t.signIn(owner.email);
  const first = await t.signIn('first@example.org');
  const later = await t.signIn('later@example.org');
  const viewer = await t.signIn('viewer@example.org');
  const solo = await createProject(t.pool, owner.id, 'Solo');
  const shared = await createProject(t.pool, owner.id, 'Shared');
  for (const member of [viewer, first, later]) {
    const { token } = await invite(
      t.pool,
      owner.id,
      shared.id,
      member.email,
      member === viewer ? 'viewer' : 'editor',
    );
    await acceptInvitation(t.pool, member.id, token);
  }
  const version = (
    await t.pool.query(
      "insert into projects (name, parent_id, version_name) values ('Shared',$1,'Draft') returning id",
      [shared.id],
    )
  ).rows[0];
  await t.pool.query(
    'insert into project_members (project_id, user_id, role) select $1, user_id, role from project_members where project_id = $2',
    [version.id, shared.id],
  );
  await invite(t.pool, owner.id, shared.id, 'pending@example.org', 'editor');
  const other = await createProject(t.pool, later.id, 'Another paper');
  const { token } = await invite(t.pool, later.id, other.id, owner.email, 'viewer');
  await acceptInvitation(t.pool, owner.id, token);
  await deleteAccount(t.pool, owner.id, owner.email);
  const rows = async (sql: string, id = owner.id) => (await t.pool.query(sql, [id])).rows;
  expect(await rows('select id from projects where id = $1', solo.id)).toEqual([]);
  for (const id of [shared.id, version.id])
    expect(
      await rows(
        "select user_id from project_members where project_id = $1 and role = 'owner'",
        id,
      ),
    ).toEqual([{ user_id: first.id }]);
  expect(await rows('select id from "user" where id = $1')).toEqual([]);
  expect(await rows('select id from session where "userId" = $1')).toEqual([]);
  expect(await rows('select project_id from project_members where user_id = $1')).toEqual([]);
  expect(await rows('select id from invitations where invited_by = $1')).toEqual([]);
});

test('a wrong email or a shared paper without an editor leaves the account intact', async () => {
  const owner = await t.signIn('stay@example.org');
  const reader = await t.signIn('reader@example.org');
  const solo = await createProject(t.pool, owner.id, 'Solo');
  await expect(deleteAccount(t.pool, owner.id, reader.email)).rejects.toThrow(/email address/);
  const shared = await createProject(t.pool, owner.id, 'Shared');
  const { token } = await invite(t.pool, owner.id, shared.id, reader.email, 'reviewer');
  await acceptInvitation(t.pool, reader.id, token);
  await expect(deleteAccount(t.pool, owner.id, owner.email)).rejects.toThrow(/editor/);
  expect(
    (await t.pool.query('select id from projects where id = any($1)', [[solo.id, shared.id]])).rows,
  ).toHaveLength(2);
});

test('the account can change its name but cannot set a profile image', async () => {
  const me = await t.signIn('name@example.org');
  const update = (body: object) =>
    t.auth.handler(
      new Request(TEST_ENV.BETTER_AUTH_URL + '/api/auth/update-user', {
        method: 'POST',
        headers: {
          cookie: me.cookie,
          origin: TEST_ENV.BETTER_AUTH_URL,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
  expect((await update({ name: '  New name ' })).status).toBe(200);
  expect((await update({ image: 'https://example.org/image', name: 'Wrong name' })).status).toBe(
    400,
  );
  expect(
    (await t.pool.query('select name, image from "user" where id = $1', [me.id])).rows,
  ).toEqual([{ name: 'New name', image: null }]);
});

test('revoking sessions signs out every device', async () => {
  const me = await t.signIn('revoke@example.org');
  const other = await t.signIn(me.email);
  const { headers } = await t.auth.api.revokeSessions({
    headers: new Headers({ cookie: me.cookie }),
    returnHeaders: true,
  });
  expect(headers.getSetCookie().join()).toMatch(/session_token=;.*Max-Age=0/i);
  for (const { cookie } of [me, other])
    expect(
      await t.auth.api.getSession({
        headers: new Headers({ cookie }),
        query: { disableCookieCache: true },
      }),
    ).toBeNull();
});
