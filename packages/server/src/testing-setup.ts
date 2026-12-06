// Run once by vitest before the sandbox tests (vitest.config.ts): the database that `testDb`
// copies for each test file.
import { testTemplate } from './testing.ts';

export default async function setup() {
  // Sandbox tests that need no database run without one. Those that need it say so themselves:
  // `testDb` then connects, and fails with the database's own words.
  return testTemplate().catch(() => undefined);
}
