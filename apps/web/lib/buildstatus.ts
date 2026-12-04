// What the build pane says about the builds: in words, which are its status and are read out,
// and as a kind, for the new look to draw (a sign and a colour). No React here, so that every
// case can be tested with a made-up answer and a made-up time.
import type { Builds } from './autobuild';

/** A build takes a minute at most once it starts. Waiting twice that, it has not started. */
export const STUCK_AFTER_MS = 120_000;

export function buildStatus(
  builds: Builds | null,
  /** The time now: a build that has waited too long is said to. */
  now: number,
  /** Why the server last refused an automatic build; `''` for nothing. */
  paused: string,
  /** The box "Compile automatically". */
  auto: boolean,
) {
  const latest = builds?.latest ?? null;
  const building = latest?.status === 'queued';
  // A build that has waited this long is not being built: the worker that builds is busy with
  // a long queue, or is not running. "Compiling" for ever would say nothing was wrong.
  const stuck = building && now - Date.parse(latest.createdAt) > STUCK_AFTER_MS;
  const status = !builds
    ? 'Checking for a PDF…'
    : building
      ? stuck
        ? 'Still waiting to compile after two minutes. The build service may be busy or not running.'
        : 'Compiling…'
      : !latest
        ? 'Not compiled yet.'
        : latest.status === 'failed'
          ? latest.timedOut
            ? 'The latest build ran out of time.'
            : 'The latest build failed.'
          : latest.stale
            ? 'The PDF is behind the text.'
            : 'The PDF is up to date.';
  const kind =
    builds && !building && latest
      ? latest.status === 'failed'
        ? 'failed'
        : latest.stale
          ? 'behind'
          : 'ok'
      : stuck
        ? 'failed'
        : 'busy';
  // In the status itself, so it is read out, and in words, not only a colour.
  const state =
    paused && !building && auto ? `${status} Automatic compiling is paused: ${paused}` : status;
  return { building, stuck, state, kind } as const;
}
