import { connect } from './db.ts';
import { approveWaitlist } from './waitlist.ts';

const [command, email, ...extra] = process.argv.slice(2);
const pool = connect();
try {
  if (command === 'list' && email === undefined) {
    const { rows } = await pool.query(
      'select email, first_seen, last_seen from waitlist where approved_at is null order by first_seen',
    );
    console.table(rows);
  } else if (command === 'approve' && email && !extra.length) {
    await approveWaitlist(pool, email);
  } else {
    throw new Error('Usage: pnpm --filter @paperweave/server waitlist <list|approve email>');
  }
} finally {
  await pool.end();
}
