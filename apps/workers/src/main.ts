// The worker: builds and draws whatever is queued, then waits to be told there is more.
import {
  blobStore,
  connect,
  forgetUploads,
  listen,
  pagesEnabled,
  UPLOAD_KEEP_MS,
} from '@paperweave/server';
import { buildNext, waitForImage } from './builder.ts';
import { drawNext } from './charts.ts';
import { warmStandardFonts } from './fontwarm.ts';
import { mapNext } from './editmap.ts';
import { pagesJobs } from './pagesjobs.ts';
import { takeTurns } from './turns.ts';

const pool = connect();
const store = blobStore();
// Pages' jobs (the look, the line map). Reads PAGES now: a wrong value stops the worker here.
const pagesNext = pagesJobs(pool, store);
// Builds run side by side, each in a container of its own: as many as BUILDS_AT_ONCE says
// (default 1). Every lane builds and draws; only the first makes edit maps and Pages' jobs, when
// it has nothing to build, so they never take more than one lane. Each lane holds a database
// connection for a whole build, and a build that cuts its revision needs one more.
const lanes = Number(process.env.BUILDS_AT_ONCE || 1);
if (!Number.isInteger(lanes) || lanes < 1 || lanes >= pool.options.max!)
  throw new Error(
    `BUILDS_AT_ONCE must be a whole number from 1 to DATABASE_POOL_MAX less one (${pool.options.max! - 1}); it is ${process.env.BUILDS_AT_ONCE}.`,
  );
// The TeX image every build (and the fonts below) runs in. Without it the worker says what is
// missing and waits for it, rather than stopping: builds stay queued until it starts.
const image = await waitForImage();
// Pages' shared fonts (fontwarm.ts): the class looks' faces before this worker says it is ready,
// so that a page opened after that can draw in them; the other standard families after.
if (pagesEnabled()) {
  const start = performance.now();
  const { first, later } = await warmStandardFonts(pool, store);
  console.log(
    `fonts: ${first.stored.length} of the class looks' faces stored (${Math.round(performance.now() - start)} ms)`,
  );
  void later.then((w) => console.log(`fonts: ${w.stored.length} more standard faces stored`));
}
const sleeping = new Set<() => void>();
const wake = () => {
  for (const w of sleeping) w();
};
// Told at once when there is something to build or draw. If the connection that listens is
// lost it is made again; the timer below finds whatever was announced meanwhile.
await listen(process.env.DATABASE_URL, ['builds', 'charts'], wake);
console.log(`build worker ready, toolchain ${image.slice(0, 19)}, ${lanes} at once`);

// Uploads that were put in the store and never taken (the person closed the page): removed
// when they are half an hour old. Checked every hour, and once at the start.
let swept = 0;
async function lane(first: boolean) {
  const next = takeTurns(
    () => buildNext(pool, store, image),
    () => drawNext(pool, store, image),
  );
  for (;;) {
    try {
      if (first && Date.now() - swept > 3600_000) {
        swept = Date.now();
        const n = await store.uploadSweep(UPLOAD_KEEP_MS);
        if (n) console.log(`removed ${n} old uploads`);
        await forgetUploads(pool);
      }
      while (await next());
      // Edit maps, then Pages' jobs, only when nothing else waits; after each one, whatever was
      // queued meanwhile.
      if (first)
        while ((await mapNext(pool, store, image)) || (await pagesNext())) while (await next());
    } catch (err) {
      console.error('worker error:', (err as Error).message);
    }
    // A notification wakes the worker at once; the timer catches one that was missed.
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        sleeping.delete(done);
        resolve();
      };
      const timer = setTimeout(done, 2000);
      sleeping.add(done);
    });
  }
}
await Promise.all(Array.from({ length: lanes }, (_, i) => lane(i === 0)));
