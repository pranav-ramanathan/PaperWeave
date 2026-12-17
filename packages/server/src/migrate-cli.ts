import { connect } from './db.ts';
import { expireWaitlist } from './waitlist.ts';
import { migrate } from './migrate.ts';

const pool = connect(undefined, process.env, 0);
const applied = await migrate(pool);
await expireWaitlist(pool);
console.log(applied.length ? `applied ${applied.join(', ')}` : 'database is up to date');
await pool.end();
