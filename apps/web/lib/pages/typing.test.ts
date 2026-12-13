import { baseKeymap } from '@tiptap/pm/commands';
import type { Transaction } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { replica } from '../../../../packages/bridge/src/harness';
import { readPara, type Line } from './lines';
import { restoredLines, typingOf } from './view';

function paragraphs() {
  const editor = replica('aa bbb\n\ncc dddd\n\nNext.\n');
  const first = editor.state.doc.child(0);
  const second = editor.state.doc.child(1);
  const texts: Parameters<typeof typingOf>[2] = new WeakMap();
  for (const node of [first, second])
    texts.set(node, {
      key: node.textContent,
      para: { text: node.textContent, runs: [] },
      lines: [],
      pinned: true,
    });
  return { editor, first, texts };
}

test.each(['Delete', 'Backspace'] as const)(
  '%s joining paragraphs uses the first paragraph’s frozen lines without carrying its build count',
  (key) => {
    const { editor, first, texts } = paragraphs();
    editor.select(key === 'Delete' ? 1 + first.content.size : 1 + first.nodeSize);
    const before = editor.state;
    const transactions: Transaction[] = [];
    const dispatch = (tr: Transaction) => {
      transactions.push(tr);
      expect(editor.dispatch(tr)).toBe(true);
    };
    expect(baseKeymap[key](before, dispatch)).toBe(true);
    expect(editor.src).toBe('aa bbbcc dddd\n\nNext.\n');
    editor.check();

    const typing = typingOf(before, editor.state, texts, transactions[0].mapping);
    expect(typing?.was).toBe(texts.get(first));
    expect(typing?.from).toBeUndefined();
  },
);

test.each(['start', 'end'])(
  'typing at the %s of a paragraph carries the build’s line count',
  (edge) => {
    const { editor, first, texts } = paragraphs();
    editor.select(edge === 'start' ? 1 : 1 + first.content.size);
    const before = editor.state;
    const tr = before.tr.insertText('x');
    expect(editor.dispatch(tr)).toBe(true);
    const typing = typingOf(before, editor.state, texts, tr.mapping);
    expect(typing?.was).toBe(texts.get(first));
    expect(typing?.from).toBe(first);
  },
);

describe('inverse paragraph join layout', () => {
  const src = 'The first $8$ pages matter most.\nHere is a summary.\n\nNext.\n';

  function split() {
    const editor = replica(src, undefined, { preserveSplitSeparator: true });
    const original = editor.state.doc.child(0);
    const undo = new Y.UndoManager(editor.ytext, { trackedOrigins: new Set([editor.bridge]) });
    const edits: Transaction[] = [];
    const dispatch = (tr: Transaction) => {
      edits.push(tr);
      expect(editor.dispatch(tr)).toBe(true);
    };
    editor.bridge.attach({ getState: () => editor.state, dispatch });
    editor.select(1 + original.content.size - 'Here is a summary.'.length);
    expect(baseKeymap.Enter(editor.state, dispatch)).toBe(true);
    const splitSource = src.replace('most.\n', 'most.\n\n\n');
    expect(editor.src).toBe(splitSource);
    undo.stopCapturing();
    edits.length = 0;
    const join = () => expect(baseKeymap.Backspace(editor.state, dispatch)).toBe(true);
    return { editor, original, edits, undo, splitSource, join };
  }

  test('keeps the complete pre-split measurement when the source projection restores the paragraph', () => {
    const { editor, original, edits, join } = split();
    const para = readPara(
      original,
      () => 'body',
      () => 12,
    );
    const ends = [para.text.indexOf('Here'), para.text.length];
    const lines: Line[] = ends.map((to, i) => ({
      from: i ? ends[i - 1] : 0,
      to,
      trail: i ? 0 : 1,
      hyphen: false,
      space: 0,
      natural: 120,
    }));
    const cached = { key: 'original setting', para, lines, pinned: false };
    const texts = new WeakMap([[original, cached]]);

    join();
    expect(editor.src).toBe(src);
    editor.check();
    const [native, projection] = edits;
    expect(projection.getMeta('projection')).toBe(true);
    for (const tr of [native, projection]) {
      expect(editor.bridge.restoredParagraph(tr)).toBe(original);
    }
    const fused = native.doc.child(0);
    expect(restoredLines(original, fused, cached.key, para, texts)).toBeUndefined();
    const restored = projection.doc.child(0);
    const measured = readPara(
      restored,
      () => 'body',
      () => 12,
    );
    expect(restored).not.toBe(original);
    expect(restoredLines(original, restored, cached.key, measured, texts)).toBe(lines);
    expect(restoredLines(original, restored, 'changed setting', measured, texts)).toBeUndefined();
    const resized = readPara(
      restored,
      () => 'body',
      () => 13,
    );
    expect(restoredLines(original, restored, cached.key, resized, texts)).toBeUndefined();
    texts.set(original, { ...cached, pinned: true });
    expect(restoredLines(original, restored, cached.key, measured, texts)).toBeUndefined();
  });

  test('a source edit with identical bytes interrupts reuse', () => {
    const { editor, edits, splitSource, join } = split();
    editor.ydoc.transact(() => {
      editor.ytext.delete(0, 1);
      editor.ytext.insert(0, src[0]);
    });
    expect(editor.src).toBe(splitSource);
    join();
    expect(editor.src).toBe(src.replace('most.\nHere', 'most.Here'));
    expect(edits.every((tr) => !editor.bridge.restoredParagraph(tr))).toBe(true);
    editor.check();
  });

  test('undo and redo preserve the two source edits without reusing join layout', () => {
    const { editor, edits, undo, splitSource, join } = split();
    join();
    expect(editor.src).toBe(src);
    edits.length = 0;
    undo.undo();
    expect(editor.src).toBe(splitSource);
    undo.undo();
    expect(editor.src).toBe(src);
    undo.redo();
    expect(editor.src).toBe(splitSource);
    undo.redo();
    expect(editor.src).toBe(src);
    expect(edits.length).toBe(4);
    expect(
      edits.every((tr) => tr.getMeta('projection') && !editor.bridge.restoredParagraph(tr)),
    ).toBe(true);
    editor.check();
  });
});
