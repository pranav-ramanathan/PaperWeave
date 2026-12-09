// What the build pane says about the builds: in words, which are its status and are read out,
// and as a kind, for the new look to draw (a sign and a colour). No React here, so that every
// case can be tested with a made-up answer and a made-up time.
import type { Builds } from './autobuild';
import { pdfState } from './pdfstate';

/** A build takes a minute at most once it starts. Waiting twice that, it has not started. */
export const STUCK_AFTER_MS = 120_000;
/** What is said of a build that has waited that long: here, and in Pages' status (honest.ts). */
export const STUCK =
  'Still waiting to compile after two minutes. The build worker may be busy or not running.';

/**
 * The newest build has waited longer than `STUCK_AFTER_MS`: it is not being built. The worker
 * that builds is busy with a long queue, or is not running. "Compiling" for ever would say
 * nothing was wrong.
 */
export const waitedTooLong = (
  latest: { status: string; createdAt: string } | null | undefined,
  now: number,
) => latest?.status === 'queued' && now - Date.parse(latest.createdAt) > STUCK_AFTER_MS;

export function buildStatus(
  builds: Builds | null,
  /** The time now: a build that has waited too long is said to. */
  now: number,
  /** Why the server last refused an automatic build; `''` for nothing. */
  paused: string,
  /** The box "Compile automatically". */
  auto: boolean,
  /**
   * The text changed here since the latest poll could have seen it (lib/pdfstate.ts): the PDF is
   * behind it, as Pages says, before the server can say so.
   */
  edited = false,
) {
  const latest = builds?.latest ?? null;
  // The same answer Pages and the PDF overlay give (lib/pdfstate.ts).
  const pdf = pdfState(builds, edited);
  const behind = pdf === 'ahead';
  const building = latest?.status === 'queued';
  const stuck = waitedTooLong(latest, now);
  const status = !builds
    ? 'Checking for a PDF…'
    : building
      ? stuck
        ? STUCK
        : 'Compiling…'
      : !latest
        ? 'Not compiled yet.'
        : latest.status === 'failed'
          ? latest.timedOut
            ? 'The latest build ran out of time.'
            : 'The latest build failed.'
          : behind
            ? 'The PDF is behind the text.'
            : 'The PDF is up to date.';
  const kind =
    builds && !building && latest
      ? latest.status === 'failed'
        ? 'failed'
        : behind
          ? 'behind'
          : 'ok'
      : stuck
        ? 'failed'
        : 'busy';
  // In the status itself, so it is read out, and in words, not only a colour.
  const state =
    paused && !building && auto ? `${status} Automatic compiling is paused: ${paused}` : status;
  return { building, stuck, state, kind, pdf } as const;
}
