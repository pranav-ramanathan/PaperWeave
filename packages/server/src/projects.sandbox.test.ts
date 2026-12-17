// Needs the services in infra/compose.yaml. Run: pnpm test:sandbox
import { afterAll, beforeAll, expect, test } from 'vitest';
import { type Action, ACTIONS, authorize, type Role, ROLES } from './authz.ts';
import { createAuth, forgetSignInLink, maySendSignInLink } from './auth.ts';
import { migrate } from './migrate.ts';
import {
  acceptInvitation,
  cancelInvitation,
  createProject,
  deleteProject,
  findInvitation,
  getProject,
  invite,
  invitedAddress,
  listInvitations,
  listMembers,
  listProjects,
  paperHoldings,
  removeMember,
  renameProject,
  setCompiler,
  setRole,
  transferOwnership,
  withdrawInvitation,
} from './projects.ts';
import { blobStore } from './blobs.ts';
import { createFile } from './files.ts';
import { cutRevision, revisionTitle } from './revisions.ts';
import { TEST_ENV, testDb } from './testing.ts';

let t: Awaited<ReturnType<typeof testDb>>;
type User = { id: string; email: string; cookie: string };
const users = {} as Record<Role | 'outsider', User>;
let project: string;

beforeAll(async () => {
  t = await testDb();
  users.owner = await t.signIn('owner@example.org');
  project = (await createProject(t.pool, users.owner.id, 'Merge latency')).id;
  for (const role of ['editor', 'reviewer', 'viewer'] as const) {
    users[role] = await t.signIn(`${role}@example.org`);
    const { token } = await invite(t.pool, users.owner.id, project, `${role}@example.org`, role);
    await acceptInvitation(t.pool, users[role].id, token);
  }
  users.outsider = await t.signIn('outsider@example.org');
});
afterAll(() => t.close());

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => e.code ?? `unexpected: ${e.message}`,
  );

test('migrating twice changes nothing the second time', async () => {
  expect(await migrate(t.pool)).toEqual([]);
});

test('a magic link signs a person in', () => {
  expect(users.owner.cookie).toContain('session_token=');
  expect(t.links.every((l) => l.url.includes('/sign-in/confirm?token='))).toBe(true);
});

test('one address is sent a burst of links, then one every six minutes, whoever asks', async () => {
  await t.pool.query('delete from sign_in_links');
  const sends = (email: string, cap?: number) => maySendSignInLink(t.pool, email, cap);
  expect([await sends('Victim@Example.org'), await sends('victim@example.org')]).toEqual([
    'ok',
    'ok',
  ]);
  expect(await sends(' victim@example.org ')).toBe('ok');
  // The fourth is not sent, however the address is written. Someone else's still is.
  expect(await sends('VICTIM@example.org')).toBe('address');
  expect(await sends('someone-else@example.org')).toBe('ok');
  // The address is not kept, only a hash of it.
  const kept = await t.pool.query('select email_hash from sign_in_links');
  expect(kept.rows.every((r) => /^[0-9a-f]{64}$/.test(r.email_hash))).toBe(true);
  expect(JSON.stringify(kept.rows)).not.toContain('victim');
  // A link that could not be sent is not counted.
  await forgetSignInLink(t.pool, 'Victim@example.org');
  expect(await sends('victim@example.org')).toBe('ok');
  expect(await sends('victim@example.org')).toBe('address');
  // Five minutes on there is still no room; seven, and there is room for one.
  await t.pool.query("update sign_in_links set sent_at = sent_at - interval '5 minutes'");
  expect(await sends('victim@example.org')).toBe('address');
  await t.pool.query("update sign_in_links set sent_at = sent_at - interval '2 minutes'");
  expect(await sends('victim@example.org')).toBe('ok');
  expect(await sends('victim@example.org')).toBe('address');
  // The cap on all addresses together is its own refusal.
  expect(await sends('another@example.org', 3)).toBe('busy');
  // After a day the record is gone.
  await t.pool.query("update sign_in_links set sent_at = sent_at - interval '25 hours'");
  expect(await sends('victim@example.org')).toBe('ok');
  expect((await t.pool.query('select 1 from sign_in_links')).rowCount).toBe(1);
});

test('with the mail down, a sign-in link is not counted and an invitation is not left behind', async () => {
  // Delivery starts after the response. A failed send gives its reservation back.
  const pending: (() => Promise<void>)[] = [];
  const down = createAuth(
    t.pool,
    async () => {
      throw new Error('the mail server did not answer');
    },
    TEST_ENV,
    (send) => pending.push(send),
  );
  const asked = await down.handler(
    new Request(`${TEST_ENV.BETTER_AUTH_URL}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'mail-down@example.org' }),
    }),
  );
  expect(asked.ok).toBe(true);
  expect(pending).toHaveLength(1);
  await pending[0]();
  for (let i = 0; i < 3; i++)
    expect(await maySendSignInLink(t.pool, 'mail-down@example.org')).toBe('ok');

  // An invitation whose email could not be sent is taken back: its link is nowhere else, and
  // it does not count against how many its sender may send.
  const sender = await t.signIn('mail-down-sender@example.org');
  const paper = await createProject(t.pool, sender.id, 'Mail down');
  const made = await invite(t.pool, sender.id, paper.id, 'nobody@example.org', 'viewer', 1);
  expect(await findInvitation(t.pool, made.token)).toMatchObject({ email: 'nobody@example.org' });
  await withdrawInvitation(t.pool, made.token);
  expect(await findInvitation(t.pool, made.token)).toBeNull();
  await invite(t.pool, sender.id, paper.id, 'nobody@example.org', 'viewer', 1);
  // One that was accepted is not undone by it.
  const guest = await t.signIn('guest@example.org');
  const kept = await invite(t.pool, sender.id, paper.id, guest.email, 'viewer', 10);
  await acceptInvitation(t.pool, guest.id, kept.token);
  await withdrawInvitation(t.pool, kept.token);
  expect((await listMembers(t.pool, sender.id, paper.id)).map((m) => m.email)).toContain(
    guest.email,
  );
});

test('every role against every action', async () => {
  // Written out by hand on purpose: this is the policy, checked against the code.
  const allowed: Record<Action, Role[]> = {
    'project.read': ['owner', 'editor', 'reviewer', 'viewer'],
    'comment.write': ['owner', 'editor', 'reviewer'],
    'proposal.create': ['owner', 'editor', 'reviewer'],
    'proposal.decide': ['owner', 'editor'],
    'file.write': ['owner', 'editor'],
    'revision.write': ['owner', 'editor'],
    'build.run': ['owner', 'editor'],
    'project.export': ['owner', 'editor'],
    'members.manage': ['owner'],
    'project.settings': ['owner'],
  };
  expect(Object.keys(allowed).sort()).toEqual([...ACTIONS].sort());
  for (const action of ACTIONS) {
    for (const role of ROLES) {
      const want = allowed[action].includes(role) ? 'ok' : 'permission_denied';
      expect(
        await code(authorize(t.pool, users[role].id, project, action)),
        `${role} ${action}`,
      ).toBe(want);
    }
    // Someone outside the project cannot even learn that it exists.
    expect(
      await code(authorize(t.pool, users.outsider.id, project, action)),
      `outsider ${action}`,
    ).toBe('not_found');
  }
});

test('one project is invisible from another', async () => {
  const other = (await createProject(t.pool, users.outsider.id, 'Unrelated')).id;
  expect((await listProjects(t.pool, users.outsider.id)).map((p) => p.id)).toEqual([other]);
  expect((await listProjects(t.pool, users.editor.id)).map((p) => p.id)).toEqual([project]);
  for (const role of ROLES) {
    expect(await code(listMembers(t.pool, users[role].id, other)), role).toBe('not_found');
    expect(await code(invite(t.pool, users[role].id, other, 'x@example.org', 'viewer')), role).toBe(
      'not_found',
    );
  }
  expect(await code(listMembers(t.pool, users.owner.id, 'not-an-id'))).toBe('not_found');
  expect(await code(listMembers(t.pool, users.owner.id, "' or 1=1 --"))).toBe('not_found');
});

test('the papers list puts recent activity first and opens a paper on its TeX file', async () => {
  const reader = await t.signIn('paper-list@example.org');
  const shared = await createProject(t.pool, users.owner.id, 'Shared paper');
  const empty = await createProject(t.pool, reader.id, 'Empty paper');
  const invitation = await invite(t.pool, users.owner.id, shared.id, reader.email, 'viewer');
  await acceptInvitation(t.pool, reader.id, invitation.token);
  const store = blobStore(TEST_ENV);
  await createFile(t.pool, store, users.owner.id, shared.id, 'a.txt');
  const root = await createFile(t.pool, store, users.owner.id, shared.id, 'paper.tex');
  // A legacy paper with no explicit root. Its file activity is newer than either paper.
  await t.pool.query("update projects set created_at = '2000-01-01' where id = $1", [shared.id]);
  await t.pool.query("update projects set created_at = '2001-01-01' where id = $1", [empty.id]);
  await t.pool.query('update projects set root_file_id = null where id = $1', [shared.id]);
  expect(await listProjects(t.pool, reader.id)).toMatchObject([
    {
      id: shared.id,
      ownerEmail: users.owner.email,
      role: 'viewer',
      rootFileId: root,
      fileCount: 2,
    },
    {
      id: empty.id,
      ownerEmail: reader.email,
      role: 'owner',
      rootFileId: null,
      fileCount: 0,
      updatedAt: '2001-01-01T00:00:00.000Z',
    },
  ]);
});

test('an invitation works once, only for its address, and only until it expires', async () => {
  const fresh = await t.signIn('late@example.org');
  const { token } = await invite(t.pool, users.owner.id, project, 'Late@Example.org', 'viewer');
  expect(await code(acceptInvitation(t.pool, users.outsider.id, token))).toBe('permission_denied');
  expect(await code(acceptInvitation(t.pool, fresh.id, token + 'x'))).toBe('not_found');
  expect((await acceptInvitation(t.pool, fresh.id, token)).role).toBe('viewer');
  expect(await code(acceptInvitation(t.pool, fresh.id, token))).toBe('not_found');

  const expired = await invite(t.pool, users.owner.id, project, 'outsider@example.org', 'editor');
  await t.pool.query(
    "update invitations set expires_at = now() - interval '1 minute' where accepted_at is null",
  );
  expect(await code(acceptInvitation(t.pool, users.outsider.id, expired.token))).toBe('not_found');
  // The token itself is never stored.
  const stored = await t.pool.query('select token_hash from invitations');
  expect(stored.rows.some((r) => r.token_hash === token || r.token_hash === expired.token)).toBe(
    false,
  );
});

test('one person can send only so many invitations in an hour', async () => {
  // Each is an email to an address its sender chose.
  const sender = await t.signIn('sender@example.org');
  const first = await createProject(t.pool, sender.id, 'First');
  const second = await createProject(t.pool, sender.id, 'Second');
  await invite(t.pool, sender.id, first.id, 'a@example.org', 'viewer', 3);
  await invite(t.pool, sender.id, first.id, 'a@example.org', 'viewer', 3);
  await invite(t.pool, sender.id, second.id, 'b@example.org', 'editor', 3);
  // Counted over all their papers, not for each.
  expect(await code(invite(t.pool, sender.id, second.id, 'c@example.org', 'viewer', 3))).toBe(
    'conflict',
  );
  expect(
    (await t.pool.query('select 1 from invitations where invited_by = $1', [sender.id])).rowCount,
  ).toBe(3);
  // Someone else's are their own, and an hour later there is room again.
  const other = await t.signIn('another-sender@example.org');
  const theirs = await createProject(t.pool, other.id, 'Theirs');
  await invite(t.pool, other.id, theirs.id, 'd@example.org', 'viewer', 3);
  await t.pool.query(
    "update invitations set created_at = now() - interval '61 minutes' where invited_by = $1",
    [sender.id],
  );
  await invite(t.pool, sender.id, first.id, 'c@example.org', 'viewer', 3);
});

test('one address is not written to more than a burst, then one an hour, whoever sends; and the service has an hourly cap', async () => {
  // Six accounts, one stranger.
  const senders = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((n) => t.signIn(`bulk${n}@example.org`)),
  );
  const papers = await Promise.all(senders.map((s) => createProject(t.pool, s.id, 'Bulk')));
  const send = (n: number, to: string) =>
    code(invite(t.pool, senders[n].id, papers[n].id, to, 'viewer', 30, { burst: 3 }));
  expect(await send(0, 'Stranger@Example.org')).toBe('ok');
  expect(await send(1, 'stranger@example.org')).toBe('ok');
  expect(await send(2, 'stranger@example.org')).toBe('ok');
  // The fourth, from a fourth account, and one person sending it again, are refused.
  expect(await send(3, 'stranger@example.org')).toBe('conflict');
  expect(await send(0, 'stranger@example.org')).toBe('conflict');
  // Another address is its own.
  expect(await send(3, 'someone-else@example.org')).toBe('ok');
  // An hour after the last, one more is allowed, and then not another.
  await t.pool.query(
    "update invitations set created_at = now() - interval '61 minutes' where email = 'stranger@example.org'",
  );
  expect(await send(3, 'stranger@example.org')).toBe('ok');
  expect(await send(4, 'stranger@example.org')).toBe('conflict');
  // A cancelled or replaced invitation still counts: the email was sent.
  // The whole service, in an hour, whoever and whoever to.
  const total = (
    await t.pool.query(
      "select count(*)::int as n from invitations where created_at > now() - interval '1 hour'",
    )
  ).rows[0].n;
  expect(
    await code(
      invite(t.pool, senders[5].id, papers[5].id, 'fresh@example.org', 'viewer', 30, {
        burst: 3,
        service: total,
      }),
    ),
  ).toBe('conflict');
  expect(
    await code(
      invite(t.pool, senders[5].id, papers[5].id, 'fresh@example.org', 'viewer', 30, {
        burst: 3,
        service: total + 1,
      }),
    ),
  ).toBe('ok');
});

test('only the owner manages people, and the owner cannot be displaced', async () => {
  for (const role of ['editor', 'reviewer', 'viewer'] as const) {
    expect(
      await code(invite(t.pool, users[role].id, project, 'x@example.org', 'viewer')),
      role,
    ).toBe('permission_denied');
    expect(
      await code(setRole(t.pool, users[role].id, project, users.viewer.id, 'editor')),
      role,
    ).toBe('permission_denied');
  }
  expect(await code(invite(t.pool, users.owner.id, project, 'x@example.org', 'owner'))).toBe(
    'invalid_input',
  );
  expect(await code(invite(t.pool, users.owner.id, project, 'not an email', 'viewer'))).toBe(
    'invalid_input',
  );
  expect(await code(setRole(t.pool, users.owner.id, project, users.owner.id, 'viewer'))).toBe(
    'invalid_input',
  );
  expect(await code(setRole(t.pool, users.owner.id, project, users.editor.id, 'owner'))).toBe(
    'invalid_input',
  );
  expect(await code(removeMember(t.pool, users.owner.id, project, users.owner.id))).toBe(
    'invalid_input',
  );
  expect(await code(removeMember(t.pool, users.editor.id, project, users.viewer.id))).toBe(
    'permission_denied',
  );
  // The owner's own address is not invited, and a link held for it never changes the role.
  expect(await code(invite(t.pool, users.owner.id, project, 'owner@example.org', 'viewer'))).toBe(
    'conflict',
  );
  await heldLink(project, 'owner@example.org', 'held-owner');
  expect((await acceptInvitation(t.pool, users.owner.id, 'held-owner')).role).toBe('owner');
});

test('a changed role and a removal take effect at once', async () => {
  const who = await t.signIn('mover@example.org');
  const { token } = await invite(t.pool, users.owner.id, project, who.email, 'editor');
  await acceptInvitation(t.pool, who.id, token);
  expect(await code(authorize(t.pool, who.id, project, 'file.write'))).toBe('ok');
  await setRole(t.pool, users.owner.id, project, who.id, 'reviewer');
  expect(await code(authorize(t.pool, who.id, project, 'file.write'))).toBe('permission_denied');
  expect(await code(authorize(t.pool, who.id, project, 'proposal.create'))).toBe('ok');
  // Anyone but the owner may leave.
  expect(await removeMember(t.pool, who.id, project, who.id)).toEqual({
    email: who.email,
    name: 'Merge latency',
  });
  expect(await code(authorize(t.pool, who.id, project, 'project.read'))).toBe('not_found');
  expect(
    (await listMembers(t.pool, users.owner.id, project)).some((m) => m.userId === who.id),
  ).toBe(false);
});

/** A link kept live behind the API's back, as one made by an older version would be. */
const heldLink = (paper: string, email: string, token: string) =>
  t.pool.query(
    `insert into invitations (project_id, email, role, token_hash, invited_by, expires_at)
     values ($1, $2, 'editor', encode(sha256($3::bytea), 'hex'), $4, now() + interval '14 days')`,
    [paper, email, token, users.owner.id],
  );

test('someone removed cannot come back on an invitation they still hold', async () => {
  const b = await t.signIn('held-removed@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Held links')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  const second = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  await heldLink(paper, b.email, 'held-token-1');
  await acceptInvitation(t.pool, b.id, second.token);
  await removeMember(t.pool, users.owner.id, paper, b.id);
  expect(await code(acceptInvitation(t.pool, b.id, first.token))).toBe('not_found');
  expect(await code(acceptInvitation(t.pool, b.id, 'held-token-1'))).toBe('not_found');
  expect((await listMembers(t.pool, users.owner.id, paper)).map((m) => m.email)).not.toContain(
    b.email,
  );
});

test('someone who left cannot come back on an invitation they still hold', async () => {
  const b = await t.signIn('held-left@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Held links 2')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  const second = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  await heldLink(paper, b.email, 'held-token-2');
  await acceptInvitation(t.pool, b.id, second.token);
  await removeMember(t.pool, b.id, paper, b.id);
  expect(await code(acceptInvitation(t.pool, b.id, first.token))).toBe('not_found');
  expect(await code(acceptInvitation(t.pool, b.id, 'held-token-2'))).toBe('not_found');
});

test('someone removed can be invited again and join', async () => {
  const b = await t.signIn('again@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Again')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  await acceptInvitation(t.pool, b.id, first.token);
  await removeMember(t.pool, users.owner.id, paper, b.id);
  const second = await invite(t.pool, users.owner.id, paper, b.email, 'viewer');
  expect((await acceptInvitation(t.pool, b.id, second.token)).role).toBe('viewer');
});

test('a spare invitation does not raise a lowered role', async () => {
  const b = await t.signIn('lowered@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Lowered')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  await acceptInvitation(t.pool, b.id, first.token);
  await setRole(t.pool, users.owner.id, paper, b.id, 'viewer');
  await heldLink(paper, b.email, 'held-spare');
  await acceptInvitation(t.pool, b.id, 'held-spare');
  expect(
    (await listMembers(t.pool, users.owner.id, paper)).find((m) => m.userId === b.id)?.role,
  ).toBe('viewer');
});

test('someone already on the paper is not invited again; the owner is pointed to the role control', async () => {
  const b = await t.signIn('member-again@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Again')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'reviewer');
  await acceptInvitation(t.pool, b.id, first.token);
  await expect(
    invite(t.pool, users.owner.id, paper, 'MEMBER-Again@Example.org', 'editor'),
  ).rejects.toMatchObject({
    code: 'conflict',
    message:
      'member-again@example.org is already on this paper as a reviewer. To change that, choose a role beside their address under People and press Change.',
  });
  expect(await listInvitations(t.pool, users.owner.id, paper)).toEqual([]);
  const n = await t.pool.query('select count(*)::int as n from invitations where project_id = $1', [
    paper,
  ]);
  expect(n.rows[0].n).toBe(1);
  const role = async () =>
    (await listMembers(t.pool, users.owner.id, paper)).find((m) => m.userId === b.id)?.role;
  expect(await role()).toBe('reviewer');
  await expect(
    invite(t.pool, users.owner.id, paper, users.owner.email, 'viewer'),
  ).rejects.toMatchObject({
    code: 'conflict',
    message: 'That is your own address: you are already on this paper as its owner.',
  });
  await setRole(t.pool, users.owner.id, paper, b.id, 'editor');
  expect(await role()).toBe('editor');
  await removeMember(t.pool, users.owner.id, paper, b.id);
  expect(await code(invite(t.pool, users.owner.id, paper, b.email, 'viewer'))).toBe('ok');
});

test('pending invitations can be listed and cancelled by those who may invite', async () => {
  const b = await t.signIn('pending@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Pending')).id;
  await t.pool.query(
    'insert into project_members (project_id, user_id, role) values ($1, $2, $3)',
    [paper, users.viewer.id, 'viewer'],
  );
  const made = await invite(t.pool, users.owner.id, paper, b.email, 'reviewer');
  const list = await listInvitations(t.pool, users.owner.id, paper);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ email: b.email, role: 'reviewer' });
  expect(await code(listInvitations(t.pool, users.viewer.id, paper))).toBe('permission_denied');
  expect(await code(listInvitations(t.pool, users.outsider.id, paper))).toBe('not_found');
  expect(await code(cancelInvitation(t.pool, users.viewer.id, paper, list[0].id))).toBe(
    'permission_denied',
  );

  await cancelInvitation(t.pool, users.owner.id, paper, list[0].id);
  expect(await listInvitations(t.pool, users.owner.id, paper)).toEqual([]);
  expect(await code(acceptInvitation(t.pool, b.id, made.token))).toBe('not_found');
  expect(await findInvitation(t.pool, made.token)).toBeNull();

  const used = await invite(t.pool, users.owner.id, paper, b.email, 'viewer');
  await acceptInvitation(t.pool, b.id, used.token);
  const row = await t.pool.query(
    'select id from invitations where accepted_at is not null and project_id = $1',
    [paper],
  );
  expect(await code(cancelInvitation(t.pool, users.owner.id, paper, row.rows[0].id))).toBe(
    'not_found',
  );
});

test('a second invitation to the same address leaves one live invitation, with the later role', async () => {
  const b = await t.signIn('twice@example.org');
  const paper = (await createProject(t.pool, users.owner.id, 'Twice')).id;
  const first = await invite(t.pool, users.owner.id, paper, b.email, 'editor');
  const second = await invite(t.pool, users.owner.id, paper, b.email.toUpperCase(), 'viewer');
  const list = await listInvitations(t.pool, users.owner.id, paper);
  expect(list).toHaveLength(1);
  expect(list[0].role).toBe('viewer');
  expect(await code(acceptInvitation(t.pool, b.id, first.token))).toBe('not_found');
  expect((await acceptInvitation(t.pool, b.id, second.token)).role).toBe('viewer');
});

test('the compiler can be changed by a writer, and the next revision carries it', async () => {
  const { id: p } = await createProject(t.pool, users.owner.id, 'Engine');
  await createFile(
    t.pool,
    blobStore(TEST_ENV),
    users.owner.id,
    p,
    'main.tex',
    Buffer.from('\\documentclass{article}\n\\begin{document}Hi.\\end{document}\n'),
  );
  const store = blobStore(TEST_ENV);
  const { token } = await invite(t.pool, users.owner.id, p, users.reviewer.email, 'reviewer');
  await acceptInvitation(t.pool, users.reviewer.id, token);
  const before = await cutRevision(t.pool, store, users.owner.id, p);
  expect((await getProject(t.pool, users.owner.id, p)).compiler).toBe('pdflatex');
  await setCompiler(t.pool, users.owner.id, p, 'xelatex');
  expect((await getProject(t.pool, users.owner.id, p)).compiler).toBe('xelatex');
  const after = await cutRevision(t.pool, store, users.owner.id, p);
  expect(after.number).toBe(before.number + 1);
  const { rows } = await t.pool.query('select compiler from revisions where id = $1', [after.id]);
  expect(rows[0].compiler).toBe('xelatex');
  // The same value again changes nothing: no new revision.
  await setCompiler(t.pool, users.owner.id, p, 'xelatex');
  expect((await cutRevision(t.pool, store, users.owner.id, p)).number).toBe(after.number);
  expect(await code(setCompiler(t.pool, users.reviewer.id, p, 'lualatex'))).toBe(
    'permission_denied',
  );
  expect(await code(setCompiler(t.pool, users.outsider.id, p, 'lualatex'))).toBe('not_found');
  expect(await code(setCompiler(t.pool, users.owner.id, p, 'latex; rm'))).toBe('invalid_input');
  expect((await getProject(t.pool, users.owner.id, p)).compiler).toBe('xelatex');
});

test('only the owner renames a paper, and everything named after it follows', async () => {
  const store = blobStore(TEST_ENV);
  const owner = users.owner.id;
  const { id: p } = await createProject(t.pool, owner, 'paper-final-v3 (1)');
  await createFile(
    t.pool,
    store,
    owner,
    p,
    'main.tex',
    Buffer.from('\\documentclass{article}\n\\begin{document}Hi.\\end{document}\n'),
  );
  const before = await cutRevision(t.pool, store, owner, p);
  for (const role of ['editor', 'reviewer', 'viewer'] as const) {
    const { token } = await invite(t.pool, owner, p, users[role].email, role);
    await acceptInvitation(t.pool, users[role].id, token);
    expect(await code(renameProject(t.pool, users[role].id, p, 'X'))).toBe('permission_denied');
  }
  expect(await code(renameProject(t.pool, users.outsider.id, p, 'X'))).toBe('not_found');
  expect(await code(renameProject(t.pool, owner, 'not-an-id', 'X'))).toBe('not_found');
  // Who may rename is decided before the name is looked at.
  expect(await code(renameProject(t.pool, users.editor.id, p, ''))).toBe('permission_denied');
  for (const bad of ['', '   ', 'a'.repeat(201), 'a\nb', 'a\u2028b', 42])
    expect(await code(renameProject(t.pool, owner, p, bad))).toBe('invalid_input');
  expect((await getProject(t.pool, owner, p)).name).toBe('paper-final-v3 (1)');

  expect(await renameProject(t.pool, owner, p, '  Merge latency: final  ')).toEqual({
    name: 'Merge latency: final',
  });
  expect((await getProject(t.pool, owner, p)).name).toBe('Merge latency: final');
  expect((await listProjects(t.pool, users.viewer.id)).find((x) => x.id === p)?.name).toBe(
    'Merge latency: final',
  );
  // Revisions keep no name of their own: an old one is called what the paper is called now.
  expect(await revisionTitle(t.pool, owner, p, before.id)).toEqual({
    paper: 'Merge latency: final',
    number: before.number,
  });
  // A rename makes no revision.
  expect((await cutRevision(t.pool, store, owner, p)).number).toBe(before.number);
  const longest = 'a'.repeat(200);
  expect((await renameProject(t.pool, owner, p, longest)).name).toBe(longest);
  await renameProject(t.pool, owner, p, longest);
  expect((await getProject(t.pool, owner, p)).name).toBe(longest);
});

test('the sign-in page is told whom a valid invitation is for, partly hidden, and nothing else', async () => {
  const owner = await t.signIn('asks-owner@example.org');
  const paper = await createProject(t.pool, owner.id, 'A name that is not for strangers');
  const made = await invite(t.pool, owner.id, paper.id, 'Newcomer@Example.org', 'reviewer');
  // Just the address, as a string: no name of the paper, no role, no inviter.
  expect(await invitedAddress(t.pool, made.token)).toBe('n…@example.org');
  expect(await invitedAddress(t.pool, made.token + 'x')).toBeNull();
  expect(await invitedAddress(t.pool, undefined)).toBeNull();
  expect(await invitedAddress(t.pool, { token: made.token })).toBeNull();
  // Reading it used nothing up.
  const guest = await t.signIn('newcomer@example.org');
  expect((await acceptInvitation(t.pool, guest.id, made.token)).role).toBe('reviewer');
  // Used, cancelled and expired invitations are all the same to a stranger: not valid.
  expect(await invitedAddress(t.pool, made.token)).toBeNull();
  const cancelled = await invite(t.pool, owner.id, paper.id, 'other@example.org', 'viewer');
  const [pending] = await listInvitations(t.pool, owner.id, paper.id);
  await cancelInvitation(t.pool, owner.id, paper.id, pending.id);
  expect(await invitedAddress(t.pool, cancelled.token)).toBeNull();
  const late = await invite(t.pool, owner.id, paper.id, 'late-one@example.org', 'viewer');
  expect(await invitedAddress(t.pool, late.token)).toBe('l…@example.org');
  await t.pool.query(
    "update invitations set expires_at = now() - interval '1 minute' where project_id = $1",
    [paper.id],
  );
  expect(await invitedAddress(t.pool, late.token)).toBeNull();
});

test('only the owner deletes a paper: all of it goes at once, and nothing of another paper', async () => {
  const store = blobStore(TEST_ENV);
  // People of this test's own: the others have been invited as often as one address may be.
  const owner = (await t.signIn('deletes-owner@example.org')).id;
  const on = {} as Record<'editor' | 'reviewer' | 'viewer', User>;
  const text = Buffer.from(
    '\\documentclass{article}\n\\begin{document}Shared words.\\end{document}\n',
  );
  const { id: p } = await createProject(t.pool, owner, 'To be deleted');
  // A second paper with a file of the very same bytes: one object in the store serves both.
  const { id: kept } = await createProject(t.pool, owner, 'To be kept');
  for (const paper of [p, kept]) await createFile(t.pool, store, owner, paper, 'main.tex', text);
  const revision = await cutRevision(t.pool, store, owner, p);
  for (const role of ['editor', 'reviewer', 'viewer'] as const) {
    on[role] = await t.signIn(`deletes-${role}@example.org`);
    const { token } = await invite(t.pool, owner, p, on[role].email, role);
    await acceptInvitation(t.pool, on[role].id, token);
  }
  const waiting = await invite(t.pool, owner, p, 'not-yet@example.org', 'viewer');

  for (const role of ['editor', 'reviewer', 'viewer'] as const) {
    expect(await code(paperHoldings(t.pool, on[role].id, p))).toBe('permission_denied');
    expect(await code(deleteProject(t.pool, on[role].id, p, 'To be deleted'))).toBe(
      'permission_denied',
    );
  }
  expect(await code(paperHoldings(t.pool, users.outsider.id, p))).toBe('not_found');
  expect(await code(deleteProject(t.pool, users.outsider.id, p, 'To be deleted'))).toBe(
    'not_found',
  );
  expect(await code(deleteProject(t.pool, owner, 'not-an-id', 'x'))).toBe('not_found');
  expect(await paperHoldings(t.pool, owner, p)).toEqual({
    name: 'To be deleted',
    files: 1,
    revisions: 1,
    others: 3,
    invited: 1,
  });

  // The owner must give the paper's exact name: a wrong, differently cased or missing one
  // deletes nothing, and the paper is still whole.
  for (const typed of ['', 'To be kept', 'to be deleted', 'To be deleted ', 'To be']) {
    const refused = await deleteProject(t.pool, owner, p, typed).catch((e) => e);
    expect(refused.code).toBe('invalid_input');
    expect(refused.message).toMatch(/Nothing was deleted/);
  }
  expect(await paperHoldings(t.pool, owner, p)).toMatchObject({ name: 'To be deleted', files: 1 });
  expect((await getProject(t.pool, on.viewer.id, p)).name).toBe('To be deleted');
  expect((await getProject(t.pool, owner, kept)).name).toBe('To be kept');

  // Something holds one of the paper's rows, as a worker does for the whole of a build: the
  // delete does not wait behind it, says so, and deletes nothing.
  const busy = await t.pool.connect();
  try {
    await busy.query('begin');
    await busy.query('select 1 from revisions where id = $1 for update', [revision.id]);
    const began = Date.now();
    const refused = await deleteProject(t.pool, owner, p, 'To be deleted', 300).catch((e) => e);
    expect(refused.code).toBe('conflict');
    expect(refused.message).toMatch(/Nothing was deleted/);
    expect(Date.now() - began).toBeLessThan(5000);
    expect((await getProject(t.pool, on.viewer.id, p)).name).toBe('To be deleted');
  } finally {
    await busy.query('rollback');
    busy.release();
  }

  expect(await deleteProject(t.pool, owner, p, 'To be deleted')).toEqual({ name: 'To be deleted' });
  for (const who of [owner, on.editor.id, on.viewer.id])
    expect(await code(getProject(t.pool, who, p))).toBe('not_found');
  expect((await listProjects(t.pool, on.editor.id)).some((x) => x.id === p)).toBe(false);
  expect(await invitedAddress(t.pool, waiting.token)).toBeNull();
  expect(await code(deleteProject(t.pool, owner, p, 'To be deleted'))).toBe('not_found');
  const left = await t.pool.query(
    `select (select count(*) from all_files where project_id = $1)
          + (select count(*) from revisions where project_id = $1)
          + (select count(*) from revision_files where revision_id = $2)
          + (select count(*) from project_members where project_id = $1)
          + (select count(*) from invitations where project_id = $1) as n`,
    [p, revision.id],
  );
  expect(Number(left.rows[0].n)).toBe(0);

  // The other paper is whole, bytes included: the store was not touched.
  expect((await getProject(t.pool, owner, kept)).name).toBe('To be kept');
  const { rows } = await t.pool.query('select digest from files where project_id = $1', [kept]);
  expect(Buffer.from((await store.get(rows[0].digest))!).equals(text)).toBe(true);
});

test('every column that points at a paper, a file, a revision or a build has an index to be found by', async () => {
  // Deleting a paper follows these; without an index each row that goes reads a whole table.
  const { rows } = await t.pool.query(
    `select c.conrelid::regclass::text || '.' || a.attname as col
     from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid::regclass::text in
         ('projects', 'all_files', 'revisions', 'builds', 'threads', 'charts', 'proposals')
       and not exists (select 1 from pg_index i
                       where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
                         and i.indpred is null)`,
  );
  expect(rows.map((r) => r.col)).toEqual([]);
});

/** A paper with the owner, an editor, a reviewer and a viewer on it. */
const paperWithEveryone = async (name: string) => {
  const { id: p } = await createProject(t.pool, users.owner.id, name);
  // Put on directly: an address may be invited only so often, and this is not what is tested.
  for (const role of ['editor', 'reviewer', 'viewer'] as const)
    await t.pool.query(
      'insert into project_members (project_id, user_id, role) values ($1, $2, $3)',
      [p, users[role].id, role],
    );
  return p;
};
const memberRows = async (p: string) =>
  (
    await t.pool.query(
      'select user_id, role from project_members where project_id = $1 order by user_id',
      [p],
    )
  ).rows;

test('only the owner hands a paper over, and only to someone on it', async () => {
  const p = await paperWithEveryone('Handover refused');
  const before = await memberRows(p);
  for (const role of ['editor', 'reviewer', 'viewer'] as const)
    expect(await code(transferOwnership(t.pool, users[role].id, p, users[role].id))).toBe(
      'permission_denied',
    );
  expect(await code(transferOwnership(t.pool, users.editor.id, p, users.viewer.id))).toBe(
    'permission_denied',
  );
  expect(await code(transferOwnership(t.pool, users.outsider.id, p, users.editor.id))).toBe(
    'not_found',
  );
  expect(await code(transferOwnership(t.pool, users.owner.id, 'not-an-id', users.editor.id))).toBe(
    'not_found',
  );
  // Self, someone not on the paper, and something that is not an id.
  for (const to of [users.owner.id, users.outsider.id, 'not-an-id', ''])
    expect(await code(transferOwnership(t.pool, users.owner.id, p, to))).toBe('invalid_input');
  // An invitation does not make someone a member.
  const invitee = await t.signIn('handover-invitee@example.org');
  await invite(t.pool, users.owner.id, p, invitee.email, 'editor');
  expect(await code(transferOwnership(t.pool, users.owner.id, p, invitee.id))).toBe(
    'invalid_input',
  );
  expect(await memberRows(p)).toEqual(before);
});

test('after a handover there is one owner, and the old one is an editor who can leave', async () => {
  const p = await paperWithEveryone('Handover done');
  await invite(t.pool, users.owner.id, p, 'later@example.org', 'viewer');
  expect(await transferOwnership(t.pool, users.owner.id, p, users.viewer.id)).toEqual({
    email: users.viewer.email,
  });
  const { rows } = await t.pool.query(
    "select user_id from project_members where project_id = $1 and role = 'owner'",
    [p],
  );
  expect(rows.map((r) => r.user_id)).toEqual([users.viewer.id]);
  expect((await getProject(t.pool, users.owner.id, p)).role).toBe('editor');
  // The new owner can invite and delete; the old one can do neither.
  await invite(t.pool, users.viewer.id, p, 'another@example.org', 'viewer');
  expect(await code(invite(t.pool, users.owner.id, p, 'third@example.org', 'viewer'))).toBe(
    'permission_denied',
  );
  expect(await code(deleteProject(t.pool, users.owner.id, p, 'Handover done'))).toBe(
    'permission_denied',
  );
  // Invitations made before stay.
  const listed = await listInvitations(t.pool, users.viewer.id, p);
  expect(listed.map((i) => i.email)).toContain('later@example.org');
  // The old owner leaves, as any editor may.
  await removeMember(t.pool, users.owner.id, p, users.owner.id);
  expect(await code(getProject(t.pool, users.owner.id, p))).toBe('not_found');
  expect(await code(deleteProject(t.pool, users.viewer.id, p, 'Handover done'))).toBe('ok');
});

test('two handovers at once leave one owner; a target who leaves meanwhile leaves the owner in place', async () => {
  const p = await paperWithEveryone('Handover race');
  const both = await Promise.all([
    code(transferOwnership(t.pool, users.owner.id, p, users.editor.id)),
    code(transferOwnership(t.pool, users.owner.id, p, users.reviewer.id)),
  ]);
  expect(both.sort()).toEqual(['ok', 'permission_denied']);
  const owners = await t.pool.query(
    "select count(*)::int as n from project_members where project_id = $1 and role = 'owner'",
    [p],
  );
  expect(owners.rows[0].n).toBe(1);
  expect((await memberRows(p)).length).toBe(4);

  // The person chosen is no longer on the paper: nothing changes.
  const q = await paperWithEveryone('Handover to someone gone');
  await removeMember(t.pool, users.owner.id, q, users.reviewer.id);
  const before = await memberRows(q);
  expect(await code(transferOwnership(t.pool, users.owner.id, q, users.reviewer.id))).toBe(
    'invalid_input',
  );
  expect(await memberRows(q)).toEqual(before);
  expect((await getProject(t.pool, users.owner.id, q)).role).toBe('owner');
});
