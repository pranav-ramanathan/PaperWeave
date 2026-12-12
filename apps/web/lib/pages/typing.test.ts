import { baseKeymap } from '@tiptap/pm/commands';
import type { Transaction } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import { replica } from '../../../../packages/bridge/src/harness';
import { typingOf } from './view';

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
