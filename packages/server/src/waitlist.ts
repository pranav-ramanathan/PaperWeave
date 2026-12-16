import type { Db } from './db.ts';
import { sendEmail } from './email.ts';

export async function approveWaitlist(db: Db, email: string) {
  // Repeating approval after a mail failure resends the invitation.
  const { rows } = await db.query<{ email: string }>(
    `update waitlist set approved_at = coalesce(approved_at, now()) where email = $1 returning email`,
    [email.trim().toLowerCase()],
  );
  if (!rows.length) throw new Error('Address not found on the waitlist.');
  await sendEmail(
    rows[0].email,
    'Your PaperWeave invitation',
    'Your invitation is ready: sign in at https://paperweave.tech/sign-in',
  );
}
