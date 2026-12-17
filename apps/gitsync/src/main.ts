// gitsync: the one process that holds the GitHub App's client secret and talks to GitHub. It
// takes jobs the web app hands it (jobs.ts) and exists only when GitHub sync is turned on
// (compose profile `github`). Missing settings stop it here, saying which.
import { blobStore, connect, JOB_CHANNEL, listen } from '@paperweave/server';
import { handlers } from './handlers.ts';
import { gitsync, gitsyncSettings } from './jobs.ts';

try {
  gitsyncSettings();
} catch (err) {
  console.error(`gitsync cannot start: ${(err as Error).message}`);
  process.exit(1);
}
const pool = connect();
const runner = gitsync({ pool, store: blobStore(), handlers });
const sweep = () => runner.sweep().catch((err) => console.error('sweep:', (err as Error).message));
// A lost connection is made again; what was announced meanwhile is found by the sweep, which
// ends the jobs whose codes were never heard.
const unlisten = await listen(
  process.env.DATABASE_URL,
  [JOB_CHANNEL],
  (_channel, payload) => runner.heard(payload),
  sweep,
);
const timer = setInterval(sweep, 5000);
await sweep();
console.log('gitsync ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    clearInterval(timer);
    void unlisten()
      .then(() => runner.stop())
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
