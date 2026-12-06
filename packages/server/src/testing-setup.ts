// Run once by vitest before the sandbox tests (vitest.config.ts): the database that `testDb`
// copies for each test file.
import type { TestProject } from 'vitest/node';
import { testTemplate } from './testing.ts';

// Sandbox tests that need no database run without one. Those that need it say so themselves:
// with no template `testDb` migrates its own, and fails with the database's own words.
const make = () => testTemplate().catch(() => undefined);

export default async function setup(project: TestProject) {
  let drop = await make();
  // Watching: a migration may have changed since the template was made.
  project.onTestsRerun(async () => {
    await drop?.();
    drop = await make();
  });
  return () => drop?.();
}
