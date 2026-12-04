// What the build pane says about the builds, for each state they can be in.
import type { Build } from '@paperweave/server';
import { expect, test } from 'vitest';
import type { Builds } from './autobuild';
import { buildStatus, STUCK_AFTER_MS } from './buildstatus';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const build = (b: Partial<Build>): Build => ({
  id: 'b1',
  status: 'succeeded',
  createdAt: new Date(NOW - 60_000).toISOString(),
  finishedAt: null,
  diagnostics: [],
  timedOut: false,
  cached: false,
  hasPdf: true,
  stale: false,
  revisionId: 'r1',
  ...b,
});
const builds = (latest: Build | null): Builds => ({
  latest,
  lastGood: null,
  edits: '1',
  review: '1',
});
const said = (b: Builds | null, paused = '', auto = true, now = NOW) => {
  const { state, kind } = buildStatus(b, now, paused, auto);
  return `${kind}: ${state}`;
};

test('each state of the builds is said in words, with its kind', () => {
  expect(said(null)).toBe('busy: Checking for a PDF…');
  expect(said(builds(null))).toBe('busy: Not compiled yet.');
  expect(said(builds(build({})))).toBe('ok: The PDF is up to date.');
  expect(said(builds(build({ stale: true })))).toBe('behind: The PDF is behind the text.');
  expect(said(builds(build({ status: 'failed' })))).toBe('failed: The latest build failed.');
  expect(said(builds(build({ status: 'failed', timedOut: true })))).toBe(
    'failed: The latest build ran out of time.',
  );
});

test('a build that has waited two minutes is said not to be being built, and not "compiling"', () => {
  const waiting = (ms: number) =>
    builds(build({ status: 'queued', createdAt: new Date(NOW - ms).toISOString() }));
  expect(said(waiting(5_000))).toBe('busy: Compiling…');
  expect(said(waiting(STUCK_AFTER_MS))).toBe('busy: Compiling…');
  expect(said(waiting(STUCK_AFTER_MS + 1))).toBe(
    'failed: Still waiting to compile after two minutes. The build service may be busy or not running.',
  );
  expect(said(waiting(5 * 60_000))).toBe(
    'failed: Still waiting to compile after two minutes. The build service may be busy or not running.',
  );
});

test('a paused automatic build says why, after the status, only while nothing is being built and the box is ticked', () => {
  const why = 'this paper has built 100 times this hour. Compile now still works.';
  expect(said(builds(build({ stale: true })), why)).toBe(
    `behind: The PDF is behind the text. Automatic compiling is paused: ${why}`,
  );
  expect(said(builds(build({ stale: true })), why, false)).toBe(
    'behind: The PDF is behind the text.',
  );
  expect(said(builds(build({ status: 'queued' })), why)).toBe('busy: Compiling…');
});
