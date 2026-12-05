// The shared text as one string, read once for each change.
import type * as Y from 'yjs';

/**
 * `ytext.toString()`, kept until the text next changes. Yjs joins its pieces into a new string at
 * every call, and the first reader to look inside it pays for laying it out flat: on a 540 kB
 * paper that was most of a millisecond for each reader of each key (the two editors' bridges, the
 * heading numbers, the formulas' numbers). Readers of the same text now share one string.
 *
 * Whether the text changed is read from the document, not from an event, so that it is right
 * inside a transaction and inside an observer too: a change either writes something (some
 * client's clock moves on) or only deletes (the text is shorter), and both are a few numbers to
 * read. A change to another text of the same document also counts, which only costs a read.
 */
const kept = new WeakMap<Y.Text, { stamp: string; text: string }>();

export function textOf(ytext: Y.Text): string {
  const doc = ytext.doc;
  if (!doc) return ytext.toString();
  let clocks = 0;
  for (const structs of doc.store.clients.values()) {
    const last = structs[structs.length - 1];
    clocks += last.id.clock + last.length;
  }
  const stamp = `${ytext.length}:${doc.store.clients.size}:${clocks}`;
  const had = kept.get(ytext);
  if (had?.stamp === stamp) return had.text;
  const text = ytext.toString();
  kept.set(ytext, { stamp, text });
  return text;
}
