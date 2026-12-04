// One answer to "is the PDF the text as it is now?" (G1-F7), for every place that says so: the
// build pane's status in Source, Pages' status chip and the PDF overlay. Before, each worked it
// out on its own: the build pane from the server's `stale` flag, Pages from every change its
// editor drew (the file's text arriving after a reload, an edit the page refused), and they said
// "The PDF is up to date." and "Your text is ahead of the PDF." at the same moment.
//
// The answer is made of two things:
//
// - How the builds stand, as the build pane hears them (`heardBuilds`, at each of its polls).
//   The server's `stale` says whether the paper is still what the latest build read.
// - Whether the text has changed here since: a change of the file's shared text (anyone's, once
//   the file has arrived: `textChanged`), or edits of this person the server does not hold yet
//   (`onTyping`). The server's `stale` cannot know of those, and learns of a held edit only at a
//   poll asked after it held it. So an edit counts until the second poll heard after it, or after
//   the server said it holds it: the first may have been asked before. After that `stale` says.
//
// No React and no clock here: the state is pure (`pdfState`) and the store only counts polls.
import type { Build } from '@paperweave/server';
import { onTyping } from './typing';

/** What the build pane last heard: the paper's builds, and where to ask for one's outputs. */
export type Heard = { url: string; latest: Build | null; lastGood: Build | null };

/**
 * The PDF against the text:
 * - `unknown`: nothing heard yet;
 * - `none`: never built;
 * - `building`: a build is waiting or running;
 * - `failed`: the latest build failed;
 * - `ahead`: the text has changed since the latest build read it;
 * - `current`: the latest build read the text as it is.
 */
export type PdfState = 'unknown' | 'none' | 'building' | 'failed' | 'ahead' | 'current';

/** The PDF against the text, from how the builds stand and whether the text changed here. */
export function pdfState(
  builds: { latest: Build | null } | null,
  /** The text changed here since the latest poll could have seen it (`edited`). */
  edited: boolean,
): PdfState {
  if (!builds) return 'unknown';
  const { latest } = builds;
  if (!latest) return 'none';
  if (latest.status === 'queued') return 'building';
  if (latest.status === 'failed') return 'failed';
  return edited || latest.stale ? 'ahead' : 'current';
}

// ------------------------------------------------------------------ The store

let heard: Heard | null = null;
/** Polls heard so far. */
let polls = 0;
/** The polls heard when the text last changed here, or when the server last took the edits. */
let mark = -Infinity;
/** Edits of this person the server does not hold yet. */
let unsaved = false;
const listeners = new Set<() => void>();
const tell = () => {
  for (const f of [...listeners]) f();
};

/** Whether the text has changed here since the latest poll could have seen it. */
export const edited = () => unsaved || polls <= mark + 1;

/** The build pane heard how the builds stand (`null`: it has gone). */
export function heardBuilds(next: Heard | null) {
  heard = next;
  if (next) polls++;
  tell();
}

/** The file's shared text changed (anyone's edit, after the file arrived). */
export function textChanged() {
  mark = polls;
  tell();
}

onTyping((now) => {
  // At each edit, and when the server says it holds them all: from then on its next poll but
  // one has `stale` right.
  mark = polls;
  unsaved = now;
  tell();
});

/** How the builds stand, as last heard. */
export const builds = () => heard;

/** The PDF against the text, now. */
export const pdfNow = (): PdfState => pdfState(heard, edited());

/** Be told whenever the builds are heard or the text changes. Returns how to stop. */
export function onPdf(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Back to the start: for tests. */
export function resetPdf() {
  heard = null;
  polls = 0;
  mark = -Infinity;
  unsaved = false;
}
