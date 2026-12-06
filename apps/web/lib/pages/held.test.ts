// Held edits (held.ts): an edit refused on the page is said not to be saved until the person
// chooses, and each choice leaves the text as it says.
import type { Command } from '@paperweave/bridge';
import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { chipWords, type Held, heldEdits, notSavedWords, sectionOf } from './held';

const TEXT = 'A rate of $3 \\times 10^{-6}$ here.';
const THEIRS = '$3 \\times 10^{-6}$';

function setup() {
  const doc = new Y.Doc();
  const ytext = doc.getText('t');
  ytext.insert(0, TEXT);
  const at = TEXT.indexOf(THEIRS);
  const from = Y.createRelativePositionFromTypeIndex(ytext, at);
  const to = Y.createRelativePositionFromTypeIndex(ytext, at + THEIRS.length);
  let list: readonly Held[] = [];
  const ran: Command[] = [];
  const shown: [number, number][] = [];
  const said: string[] = [];
  const board = heldEdits({
    ytext,
    // The server: makes the edit if the text is still what the command expects.
    async run(c) {
      ran.push(c);
      const a = Y.createAbsolutePositionFromRelativePosition(c.from, doc)!.index;
      const b = Y.createAbsolutePositionFromRelativePosition(c.to, doc)!.index;
      if (ytext.toString().slice(a, b) !== c.expected) return 'conflict';
      doc.transact(() => {
        ytext.delete(a, b - a);
        ytext.insert(a, c.replacement);
      });
      return 'applied';
    },
    showSource: (a, b) => shown.push([a, b]),
    say: (m) => said.push(m),
    changed: (l) => (list = l),
  });
  const edit = { what: 'formula', draft: '$2 \\times 10^{-4}$', conflict: true, from, to };
  return { ytext, board, edit, ran, shown, said, list: () => list };
}

describe('held edits', () => {
  test('a held conflict is said plainly, and never "saved"', () => {
    const s = setup();
    const key = {};
    s.board.hold(key, s.edit, null);
    expect(s.list()).toHaveLength(1);
    expect(notSavedWords(s.list())).toBe(
      '1 edit not saved: conflict. Someone else changed this formula before your edit arrived.',
    );
    expect(notSavedWords(s.list())).not.toMatch(/\bsaved\./);
    expect(notSavedWords([{ ...s.edit, conflict: false }])).toBe(
      '1 edit not saved: your formula is not in the paper.',
    );
  });

  test('an edit still being typed in an open box applies on leaving: never "not saved" (G1-F29)', () => {
    const s = setup();
    const editing = { ...s.edit, what: 'table', conflict: false, editing: 'Table 1' };
    expect(notSavedWords([editing])).toBe('Editing Table 1; changes apply when you leave the box.');
    expect(chipWords([editing])).toBe('');
    // Beside an edit that was refused, only the refused one is said.
    expect(notSavedWords([editing, s.edit])).toBe(
      '1 edit not saved: conflict. Someone else changed this formula before your edit arrived.',
    );
    expect(chipWords([editing, s.edit])).toBe('1 edit not saved: conflict');
  });

  test('Use mine, from memory: the person’s version goes in over what is there now', async () => {
    const s = setup();
    const key = {};
    s.board.hold(key, s.edit, null);
    await s.board.mine(key);
    expect(s.ytext.toString()).toBe('A rate of $2 \\times 10^{-4}$ here.');
    expect(s.ran[0]!.expected).toBe(THEIRS);
    expect(s.list()).toEqual([]);
  });

  test('Use theirs drops it and leaves the text; the field that showed it is closed', () => {
    const s = setup();
    const key = {};
    const field = { mine: vi.fn(), theirs: vi.fn() };
    s.board.hold(key, s.edit, field);
    s.board.theirs(key);
    expect(s.ytext.toString()).toBe(TEXT);
    expect(field.theirs).toHaveBeenCalledOnce();
    expect(s.list()).toEqual([]);
  });

  test('on the page, Use mine is the field’s own; Open in Source shows the place, still held', () => {
    const s = setup();
    const key = {};
    const field = { mine: vi.fn(), theirs: vi.fn() };
    s.board.hold(key, s.edit, field);
    void s.board.mine(key);
    expect(field.mine).toHaveBeenCalledOnce();
    expect(s.ran).toEqual([]);
    s.board.source(key);
    const at = TEXT.indexOf(THEIRS);
    expect(s.shown).toEqual([[at, at + THEIRS.length]]);
    expect(s.list()).toHaveLength(1);
  });

  test('a place that is gone is said, and the edit stays held', async () => {
    const s = setup();
    const key = {};
    s.board.hold(key, s.edit, null);
    s.ytext.delete(0, s.ytext.length);
    await s.board.mine(key);
    expect(s.said.at(-1)).toContain('not in the text any more');
    expect(s.list()).toHaveLength(1);
  });

  test('a draft marked invalid is never written, from memory or on the page', async () => {
    const s = setup();
    const key = {};
    const invalid = "Your version isn't valid LaTeX: an unclosed $";
    s.board.hold(key, { ...s.edit, draft: '$2 \\times', invalid }, null);
    await s.board.mine(key);
    expect(s.ran).toEqual([]);
    expect(s.ytext.toString()).toBe(TEXT);
    expect(s.said.at(-1)).toBe(invalid);
    const field = { mine: vi.fn(), theirs: vi.fn() };
    s.board.hold(key, { ...s.edit, invalid }, field);
    await s.board.mine(key);
    expect(field.mine).not.toHaveBeenCalled();
    expect(notSavedWords([{ ...s.edit, conflict: false, invalid }])).toBe(
      `1 edit not saved: ${invalid}`,
    );
    expect(chipWords([s.edit])).toBe('1 edit not saved: conflict');
    expect(chipWords([{ ...s.edit, conflict: false }])).toBe('1 edit not saved');
  });

  test('a held edit is kept through a reload and held again, with its place', async () => {
    let kept: string | null = null;
    const store = { load: () => kept, save: (t: string | null) => (kept = t) };
    const doc = new Y.Doc();
    const ytext = doc.getText('t');
    ytext.insert(0, TEXT);
    const at = TEXT.indexOf(THEIRS);
    const edit = {
      what: 'formula',
      draft: '$9$',
      conflict: true,
      from: Y.createRelativePositionFromTypeIndex(ytext, at),
      to: Y.createRelativePositionFromTypeIndex(ytext, at + THEIRS.length),
    };
    const make = () => {
      let list: readonly Held[] = [];
      const board = heldEdits({
        ytext,
        run: async () => 'applied',
        showSource: () => {},
        say: () => {},
        changed: (l) => (list = l),
        store,
      });
      return { board, list: () => list };
    };
    const first = make();
    const key = {};
    first.board.hold(key, edit, null);
    expect(kept).not.toBeNull();
    // The page is reloaded: a new board reads it back.
    const again = make();
    await Promise.resolve();
    expect(again.list()).toHaveLength(1);
    expect(again.list()[0]).toMatchObject({ draft: '$9$', conflict: true });
    expect(again.board.placeOf(again.list()[0]!.key)).toEqual({ a: at, b: at + THEIRS.length });
    // Dropped: nothing is kept.
    again.board.theirs(again.list()[0]!.key);
    expect(kept).toBeNull();
  });

  test('"Use mine" over a co-author’s change says who changed it, and where', async () => {
    const s = setup();
    const key = {};
    // The edit was begun on this state of the text; another client then changed the formula.
    const since = Y.encodeStateVector(s.ytext.doc!);
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(s.ytext.doc!));
    other.getText('t').insert(TEXT.indexOf('6}'), '0');
    Y.applyUpdate(s.ytext.doc!, Y.encodeStateAsUpdate(other, since));
    const told: unknown[] = [];
    const board = heldEdits({
      ytext: s.ytext,
      run: async (c) => {
        const a = Y.createAbsolutePositionFromRelativePosition(c.from, s.ytext.doc!)!.index;
        const b = Y.createAbsolutePositionFromRelativePosition(c.to, s.ytext.doc!)!.index;
        s.ytext.doc!.transact(() => {
          s.ytext.delete(a, b - a);
          s.ytext.insert(a, c.replacement);
        });
        return 'applied';
      },
      showSource: () => {},
      say: () => {},
      changed: () => {},
      replaced: (r) => told.push(r),
    });
    board.hold(key, { ...s.edit, since }, null);
    await board.mine(key);
    expect(told).toEqual([{ clients: [other.clientID], where: 'the paper', what: 'formula' }]);
  });

  test('where a place is, in words', () => {
    const text = '\\section{A}\\subsection{B}x\\section*{C}\\section{D}\\subsection{E}y';
    expect(sectionOf(text, 0)).toBe('the paper');
    expect(sectionOf(text, text.indexOf('x'))).toBe('§1.1');
    expect(sectionOf(text, text.indexOf('y'))).toBe('§2.1');
    expect(sectionOf('\\section{A}z', 12)).toBe('§1');
  });
});
