// Pages: the numbers counted from the text (numbers.ts), counted once for each text, and not at
// all after an edit that changes nothing that counts (G1-F23).
//
// The heading numbers and the formulas' numbers each counted the whole paper again a moment after
// every key (9 ms a key on a 540 kB paper, twice where a display was near). They now ask here:
// one count for both, kept while the text and the build's numbers are the same, and carried over
// an edit of plain words with its places moved (`unmoved`), which is most keys typed.
import { textOf, unchangedOf } from '@paperweave/bridge';
import type * as Y from 'yjs';
import { moved, type Numbered, provisional, unmoved } from './numbers';

type Built = Record<string, { number: string }>;
type Known = { same: number; tail: number };
type Count = { text: string; built: Built; numbered: Numbered };
type Entry = {
  /** How long the text was when last heard of. */
  length: number;
  /** One count for each name the file is counted under. */
  counts: Map<string, Count>;
  /**
   * Since the counts were made: nothing changed (`none`), or how far from each end the changes
   * left the text as it was (null: not known).
   */
  since: Known | null | 'none';
};
const entries = new WeakMap<Y.Text, Entry>();

/** How often the paper was counted whole, and carried over an edit instead: for tests. */
export const counting = { whole: 0, carried: 0 };

/**
 * The numbers the next build will give `file`, whose text is `ytext`, counted from the text as it
 * is now (`provisional`); `built` is the last build's labels (`numbers().labels`).
 */
export function countedOf(ytext: Y.Text, file: string, built: Built): Numbered {
  let entry = entries.get(ytext);
  if (!entry) {
    const made: Entry = { length: ytext.length, counts: new Map(), since: 'none' };
    entries.set(ytext, (entry = made));
    // For as long as the text lives: what each change left alone, for the next count.
    ytext.observe((event) => {
      const known = unchangedOf(event.delta, made.length, ytext.length);
      made.length = ytext.length;
      const had = made.since;
      made.since =
        had === 'none'
          ? known
          : had && known
            ? { same: Math.min(had.same, known.same), tail: Math.min(had.tail, known.tail) }
            : null;
    });
  }
  const text = textOf(ytext);
  if (entry.since !== 'none') {
    // The text moved on: each count is carried over the edit, or dropped to be made again.
    for (const [name, count] of entry.counts) {
      const edit =
        count.text === text
          ? { at: 0, end: 0, delta: 0 }
          : unmoved(count.numbered, count.text, text, entry.since ?? undefined);
      if (!edit) entry.counts.delete(name);
      else {
        counting.carried++;
        entry.counts.set(name, { text, built: count.built, numbered: moved(count.numbered, edit) });
      }
    }
    entry.since = 'none';
  }
  const had = entry.counts.get(file);
  if (had && had.built === built && had.text === text) return had.numbered;
  counting.whole++;
  const numbered = provisional({ [file]: text }, file, built);
  entry.counts.set(file, { text, built, numbered });
  return numbered;
}
