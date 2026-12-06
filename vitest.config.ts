import { defineConfig } from 'vitest/config';

// Tests that watch for a slowdown, or build every fixture twice, in a few places of the code.
// CI runs them when those places change, and every night (the `slow` job in ci.yml); SLOW=1
// runs them here.
const SLOW = [
  '**/prelude.sandbox.test.ts',
  '**/bench.sandbox.test.ts',
  '**/grammar-benchmark.sandbox.test.ts',
  '**/*.bench.test.ts',
  '**/*.perf.test.ts',
];
// CI runs the sandbox tests on two runners: SANDBOX_GROUP=1 runs these, the longest real TeX
// builds, and SANDBOX_GROUP=2 everything else (a new file too). Unset, all of them.
const TEX_HEAVY = [
  'apps/workers/src/compile.sandbox.test.ts',
  'apps/workers/src/compile.engines.sandbox.test.ts',
  'apps/workers/src/compile.warm.sandbox.test.ts',
  'apps/workers/src/charts.sandbox.test.ts',
  'apps/workers/src/submit.sandbox.test.ts',
];
const group = process.env.SANDBOX_GROUP;

export default defineConfig({
  test: {
    include:
      group === '1'
        ? TEX_HEAVY
        : ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: [
      '**/node_modules/**',
      // The sandbox tests need Docker and the TeX image: pnpm test:sandbox
      ...(process.env.SANDBOX ? [] : ['**/*.sandbox.test.ts']),
      ...(process.env.SLOW ? [] : SLOW),
      ...(group === '2' ? TEX_HEAVY : []),
    ],
    // The sandbox tests copy one migrated database, made here before the first of them starts
    // (packages/server/src/testing.ts).
    globalSetup: process.env.SANDBOX ? ['packages/server/src/testing-setup.ts'] : [],
    testTimeout: 900_000,
    // On a pull request CI runs only the tests that import what changed (vitest --changed). Some
    // tests read files instead of importing them: the fixtures, docs/settings.md, style sheets,
    // stored JSON. A change to any of those runs everything, as a change to the config does.
    forceRerunTriggers: [
      '**/package.json/**',
      '**/vitest.config.*/**',
      '**/vite.config.*/**',
      'pnpm-lock.yaml',
      'fixtures/**',
      'research/**',
      'docs/**',
      '**/*.{json,md,css,tex,bib,sty,cls,csv,txt,svg,png}',
    ],
    // Tests make the same few addresses members of paper after paper. The per-address limit on
    // invitations has its own test, which sets it itself.
    env: { INVITATIONS_PER_ADDRESS_BURST: '1000' },
  },
});
