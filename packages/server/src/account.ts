import type pg from 'pg';
import { transaction } from './db.ts';
import { AppError } from './errors.ts';
import { deleteProject, transferOwnership } from './projects.ts';

export async function deleteAccount(pool: pg.Pool, userId: string, typedEmail: string) {
  await transaction(pool, async (db) => {
    const {
      rows: [user],
    } = await db.query('select email from "user" where id = $1 for update', [userId]);
    if (!user || typedEmail.trim().toLowerCase() !== user.email.toLowerCase())
      throw new AppError('invalid_input', 'Type your email address to delete your account.');

    // Lock memberships before choosing successors, and block new members while checking a paper.
    const { rows: memberships } = await db.query(
      'select project_id, role from project_members where user_id = $1 order by project_id for update',
      [userId],
    );
    for (const { project_id: id, role } of memberships) {
      if (role !== 'owner') {
        await db.query("select pg_notify('acl', $1)", [id]);
        continue;
      }
      const {
        rows: [paper],
      } = await db.query(
        'select name from projects where id = $1 and parent_id is null for update',
        [id],
      );
      if (!paper) continue; // Versions follow their parent.
      const {
        rows: [next],
      } = await db.query(
        `select user_id, role from project_members where project_id = $1 and user_id <> $2
         order by (role = 'editor') desc, created_at, user_id limit 1 for update`,
        [id, userId],
      );
      if (!next) await deleteProject(db, userId, id, paper.name);
      else if (next.role === 'editor') await transferOwnership(db, userId, id, next.user_id);
      else
        throw new AppError(
          'invalid_input',
          `Choose an editor or transfer ownership of “${paper.name}” before deleting your account.`,
        );
    }

    // Sessions, memberships and invitations sent by this user cascade from the user row.
    await db.query('delete from waitlist where email = lower($1)', [user.email]);
    await db.query('delete from "user" where id = $1', [userId]);
  });
}
