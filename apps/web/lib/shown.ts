// Asking the server something again and again, but only while someone can see the answer.

/** What `work` gives back when there is no point asking again: the answer was "not found". */
export const STOP = 'stop';

/**
 * Whether an answer means the thing asked about is not this person's to see: they were taken
 * off the paper, or it is gone. A paper someone is not on answers "not found". Signed out is
 * not this: the page carries on once they sign in again, and so should the asking.
 */
export const notTheirs = (res: Response | null) => res?.status === 404;

/**
 * GET `url`, or, when `join`, join a GET of it begun at the same moment: two pollers of one URL on
 * a page (the build pane's and Pages' hard blocks') then share one request. Only a request begun
 * in the last `SAME_MS` is joined, so its answer is as fresh as one asked now. Each caller gets
 * its own copy of the answer to read; `null` when there was none.
 */
export function together(url: string, join: boolean, get: typeof fetch = send) {
  const t = Date.now();
  let on = asking.get(url);
  if (!join || !on || t - on.at > SAME_MS) {
    const p: Promise<Response | null> = get(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
      .catch(() => null)
      .finally(() => {
        if (asking.get(url)?.p === p) asking.delete(url);
      });
    on = { at: t, p };
    asking.set(url, on);
  }
  return on.p.then((res) => res?.clone() ?? null);
}
/** `fetch`, from one place: the feel check (scripts/pages/feel/record.ts) knows the hard blocks'
 * line maps by their being asked for from where the builds are. */
export const send: typeof fetch = (...a) => fetch(...a);
const SAME_MS = 50;
const asking = new Map<string, { at: number; p: Promise<Response | null> }>();

/**
 * Do `work` now and again `ms` after it is done, while the page is showing, and at once when it
 * is shown again. A tab left open behind others asks the server for nothing: each open editor
 * would otherwise go on asking how the builds stand for as long as it was open. `ms` may be a
 * function, asked each time, for something that wants asking sooner when more is going on.
 * When `work` gives back `STOP`, it is not done again: a page left open by someone taken off
 * the paper would otherwise ask, and be told "not found", for as long as it stayed open.
 * Returns how to stop; its `now` does `work` at once (when shown) and counts `ms` from then.
 * `work` is told whether it may share a request (`together`): not when `now` asked for it, as
 * what is under way may have been asked before the reason for asking.
 */
export function whileShown(
  work: (share: boolean) => unknown,
  ms: number | (() => number),
): (() => void) & { now: () => void } {
  let done = false;
  let running = false;
  // Asked for while `work` was under way: its answer may be from before the reason for asking.
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = () => {
    done = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', shownAgain);
  };
  const next = () => {
    clearTimeout(timer);
    if (!done) timer = setTimeout(turn, typeof ms === 'number' ? ms : ms(), true);
  };
  // Hidden, it does not ask again until it is shown: the visibility change starts it up.
  function turn(share = false) {
    if (done || running || document.hidden) return;
    running = true;
    clearTimeout(timer);
    void Promise.resolve(share)
      .then(work)
      .then(
        (said) => (said === STOP ? off() : undefined),
        () => undefined,
      )
      .finally(() => {
        running = false;
        if (again) {
          again = false;
          turn();
        } else next();
      });
  }
  const shownAgain = () => turn(true);
  document.addEventListener('visibilitychange', shownAgain);
  turn(true);
  // Do it now, and count the wait from here: once more after the one under way, if one is.
  const now = () => {
    if (running) again = true;
    else turn();
  };
  return Object.assign(off, { now });
}

/**
 * `fn` in the next animation frame, or, while the page is hidden, just after this task: a hidden
 * page draws no frames, and what waits for one waits until the tab is shown again. (A paper opened
 * in a tab behind others fetched its line map and never applied it: the status said "Built.
 * Matching the page to the PDF…" for as long as the tab stayed behind.) Done once; returns how to
 * cancel it.
 */
export function inFrame(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hidden = () => {
    if (document.hidden && timer === undefined) timer = setTimeout(run, 0);
  };
  const cancel = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', hidden);
  };
  const run = () => {
    cancel();
    fn();
  };
  const frame = requestAnimationFrame(run);
  document.addEventListener('visibilitychange', hidden);
  hidden();
  return cancel;
}
