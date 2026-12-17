import type pg from 'pg';
import { type Db, transaction } from './db.ts';
import { sendEmail } from './email.ts';

// On startup and when adding addresses. Repeated requests never extend retention.
export const expireWaitlist = (db: Db) =>
  db.query(
    "delete from waitlist where approved_at is null and first_seen < now() - interval '90 days'",
  );

export async function recordWaitlist(pool: pg.Pool, email: string, perHour: number) {
  const address = email.trim().toLowerCase();
  if (Buffer.byteLength(address) > 254) return false;
  return transaction(pool, async (db) => {
    // Reserve at most one notice per entry, across all web processes.
    await db.query('select pg_advisory_xact_lock(7265003)');
    await expireWaitlist(db);
    const existing = await db.query('update waitlist set last_seen = now() where email = $1', [
      address,
    ]);
    if (existing.rowCount) return false;
    const { rows } = await db.query(
      `insert into waitlist (email, notified_at)
       values ($1, case when (select count(*) from waitlist
         where notified_at > now() - interval '1 hour') < $2 then now() end)
       returning notified_at is not null as notify`,
      [address, perHour],
    );
    return rows[0].notify === true;
  });
}

export async function approveWaitlist(db: Db, email: string, base = process.env.BETTER_AUTH_URL) {
  if (!base) throw new Error('BETTER_AUTH_URL is not set');
  const url = new URL('/sign-in', base);
  // Repeating approval after a mail failure resends the invitation.
  const { rows } = await db.query<{ email: string }>(
    `update waitlist set approved_at = coalesce(approved_at, now()) where email = $1 returning email`,
    [email.trim().toLowerCase()],
  );
  if (!rows.length) throw new Error('Address not found on the waitlist.');
  await sendEmail(
    rows[0].email,
    'Your PaperWeave invitation',
    `Your invitation is ready: sign in at ${url.href}`,
  );
}
