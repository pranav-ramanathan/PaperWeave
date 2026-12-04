// Undo with two people (undo.ts): taking back one's own insertion never leaves a piece of a word
// that a co-author wrote into it.
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { wholeSpans } from './undo.ts';

const BASE = 'Results hold in human tissue. Next paragraph.';

/** Two people, each with a copy of the text; `a` has an undo history of its own edits. */
function pair(text = BASE) {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const at = a.getText('t');
  const bt = b.getText('t');
  // The text as it was before either typed: written once, by someone else.
  const seed = new Y.Doc();
  seed.getText('t').insert(0, text);
  Y.applyUpdate(a, Y.encodeStateAsUpdate(seed));
  Y.applyUpdate(b, Y.encodeStateAsUpdate(seed));
  const mine = { origin: 'a' };
  const undo = wholeSpans(new Y.UndoManager(at, { trackedOrigins: new Set([mine]) }));
  const sync = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  };
  /** Type `s` one character at a time at `i`, as keys do, in one person's copy. */
  const type = (t: Y.Text, i: number, s: string, origin: unknown = null) => {
    for (const [k, ch] of [...s].entries()) t.doc!.transact(() => t.insert(i + k, ch), origin);
  };
  const del = (t: Y.Text, i: number, n: number) => {
    for (let k = 0; k < n; k++) t.doc!.transact(() => t.delete(i + n - 1 - k, 1));
  };
  return {
    at,
    bt,
    undo,
    sync,
    /** A types, as Pages does: each key its own transaction, all of them A's. */
    typeA: (i: number, s: string) => type(at, i, s, mine),
    typeB: (i: number, s: string) => type(bt, i, s),
    delB: (i: number, n: number) => del(bt, i, n),
  };
}

const after = (t: Y.Text, s: string) => t.toString().indexOf(s) + s.length;

describe('undo after a co-author wrote inside my insertion', () => {
  test('the whole sentence goes, with the words written into it, and redo brings it all back', () => {
    const p = pair();
    p.typeA(after(p.at, 'tissue.'), ' These numbers come from one seed.');
    p.sync();
    // B changes "one seed" to "three seeds", inside A's sentence.
    p.delB(after(p.bt, 'come from '), 3);
    p.typeB(after(p.bt, 'come from '), 'three');
    p.typeB(after(p.bt, 'three seed'), 's');
    p.sync();
    expect(p.at.toString()).toBe(
      'Results hold in human tissue. These numbers come from three seeds. Next paragraph.',
    );
    p.undo.undo();
    // Without the widening, Yjs takes only A's own characters: "tissue.threes".
    expect(p.at.toString()).toBe(BASE);
    p.sync();
    expect(p.bt.toString()).toBe(BASE);
    p.undo.redo();
    expect(p.at.toString()).toBe(
      'Results hold in human tissue. These numbers come from three seeds. Next paragraph.',
    );
  });

  test('a word a co-author grew from the end of mine goes with it', () => {
    const p = pair();
    p.typeA(after(p.at, 'tissue.'), ' One seed');
    p.sync();
    p.typeB(after(p.bt, 'One seed'), 's');
    p.sync();
    expect(p.at.toString()).toContain('tissue. One seeds Next');
    p.undo.undo();
    expect(p.at.toString()).toBe(BASE);
  });

  test('a word a co-author grew from the start of mine goes with it', () => {
    const p = pair();
    p.typeA(after(p.at, 'tissue. '), 'seed ');
    p.sync();
    // Before A's first letter, beside the older space: not inside A's insertion.
    p.typeB(after(p.bt, 'tissue. '), 'bird');
    p.sync();
    expect(p.at.toString()).toContain('tissue. birdseed Next');
    p.undo.undo();
    expect(p.at.toString()).toBe(BASE);
  });

  test("a co-author's own sentence next to mine is not mine to take back", () => {
    const p = pair();
    p.typeA(after(p.at, 'tissue.'), ' Mine here.');
    p.sync();
    p.typeB(after(p.bt, 'Mine here.'), ' Theirs too.');
    p.sync();
    p.undo.undo();
    expect(p.at.toString()).toBe('Results hold in human tissue. Theirs too. Next paragraph.');
  });

  test('text that was there before is never taken, even between two places I typed', () => {
    const p = pair();
    // Two insertions in one undo step, with the older text between them.
    p.typeA(after(p.at, 'Results'), 'X');
    p.typeA(after(p.at, 'human'), 'Y');
    p.sync();
    // B writes between the two, beside the older text (not inside either insertion).
    p.typeB(after(p.bt, 'hold'), 'Q');
    p.sync();
    expect(p.at.toString()).toBe('ResultsX holdQ in humanY tissue. Next paragraph.');
    p.undo.undo();
    expect(p.at.toString()).toBe('Results holdQ in human tissue. Next paragraph.');
  });

  test('a letter I added to an older word is taken back alone', () => {
    const p = pair();
    p.typeA(after(p.at, 'Result'), 'x');
    p.undo.undo();
    expect(p.at.toString()).toBe(BASE);
  });

  test('alone, undo and redo are as Yjs has them', () => {
    const p = pair();
    p.typeA(after(p.at, 'tissue.'), ' More.');
    p.undo.undo();
    expect(p.at.toString()).toBe(BASE);
    p.undo.redo();
    expect(p.at.toString()).toContain('tissue. More. Next');
  });
});
