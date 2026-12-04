// Held edits (held.ts): an edit refused on the page is said not to be saved until the person
// chooses, and each choice leaves the text as it says.
import type { Command } from '@paperweave/bridge';
import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { type Held, heldEdits, notSavedWords } from './held';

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
});
