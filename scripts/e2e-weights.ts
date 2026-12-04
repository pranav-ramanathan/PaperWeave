// Writes tests/e2e/shard-weights.json: the seconds each browser spec took, summed over its tests,
// read from the `list` reporter's lines in CI logs. playwright.config.ts deals the spec files out
// to CI's shards by these numbers (E2E_SHARD).
//
//   gh api repos/<owner>/<repo>/actions/jobs/<job id>/logs > shard-1.log   (once per browser shard)
//   node --experimental-strip-types scripts/e2e-weights.ts shard-1.log shard-2.log shard-3.log
//
// Take the logs of one green run on main, from every `browser (n)` job, so that each spec is
// counted once. Only the e2e project's lines count (mail-down runs in a step of its own).
import { readFileSync, writeFileSync } from 'node:fs';

// A skipped test has no duration; its spec still counts, at 0.
// Playwright prints 850ms, 12.3s, or 1.7m for a test over a minute.
const line = /\[e2e\] › tests\/e2e\/([^:]+\.spec\.ts):\d+:\d+ › .*?(?:\(([\d.]+)(ms|s|m)\))?\s*$/;
const seconds: Record<string, number> = {};
// Only the shard's own run: the steps after it (VERSIONS=0, pdf-edit) run some specs again.
const end = /^\S*\s*\d+ passed \(/;
for (const file of process.argv.slice(2))
  for (const text of readFileSync(file, 'utf8').split('\n')) {
    if (end.test(text)) break;
    const m = line.exec(text);
    if (!m) continue;
    const s = m[2]
      ? Number(m[2]) * ({ ms: 0.001, s: 1, m: 60 } as Record<string, number>)[m[3]]
      : 0;
    seconds[m[1]] = (seconds[m[1]] ?? 0) + s;
  }
if (!Object.keys(seconds).length) throw new Error('no e2e test lines found in those logs');
const sorted = Object.fromEntries(
  Object.entries(seconds)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, s]) => [file, Math.round(s)]),
);
writeFileSync(
  new URL('../tests/e2e/shard-weights.json', import.meta.url),
  `${JSON.stringify(sorted, null, 2)}\n`,
);
console.log(
  `${Object.keys(sorted).length} specs, ${Math.round(Object.values(seconds).reduce((a, b) => a + b))} s`,
);
