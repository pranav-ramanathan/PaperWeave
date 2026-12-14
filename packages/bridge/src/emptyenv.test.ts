// An environment emptied of its words stays, with a place to type in it (the owner's report: the
// abstract deleted, the next words went in before its `\begin`). It goes only whole, and on purpose.
import { type EditorState, TextSelection } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import { replica, textblocks } from './harness.ts';
import { fromSrc, toSrc } from './project.ts';
import * as Y from 'yjs';

const PAPER =
  'Before it.\n\n\\begin{abstract}\n  We measure latency.\n  It stays low.\n\\end{abstract}\n\n\\section{One}\n\nAfter it.\n';
const names = (r: { state: EditorState }) => {
  const out: string[] = [];
  r.state.doc.forEach((n) =>
    out.push(n.isTextblock ? `${n.type.name}:${n.textContent}` : n.attrs.src),
  );
  return out;
};

test('emptying an abstract leaves it, with an empty paragraph inside that takes the next words', () => {
  const r = replica(PAPER);
  const tb = textblocks(r)[1];
  const end = tb.start + r.state.doc.resolve(tb.start).parent.content.size;
  r.select(tb.start, end);
  expect(r.dispatch(r.state.tr.deleteSelection())).toBe(true);
  r.check();
  expect(r.src).toBe(
    'Before it.\n\n\\begin{abstract}\n  \n\\end{abstract}\n\n\\section{One}\n\nAfter it.\n',
  );
  expect(names(r)).toEqual([
    'paragraph:Before it.',
    '\\begin{abstract}',
    'paragraph:',
    '\\end{abstract}',
    'heading:One',
    'paragraph:After it.',
  ]);
  // The caret is still inside the abstract, and the source place of it is between its lines.
  const head = r.state.selection.head;
  expect(r.state.doc.resolve(head).index(0)).toBe(2);
  const at = toSrc(r.bridge.model, r.state.doc, head);
  expect(r.src.slice(0, at)).toBe('Before it.\n\n\\begin{abstract}\n  ');
  expect(fromSrc(r.bridge.model, r.state.doc, at)).toBe(head);
  expect(r.dispatch(r.state.tr.insertText('Back'))).toBe(true);
  expect(r.dispatch(r.state.tr.insertText(' again.'))).toBe(true);
  r.check();
  expect(r.src).toBe(
    'Before it.\n\n\\begin{abstract}\n  Back again.\n\\end{abstract}\n\n\\section{One}\n\nAfter it.\n',
  );
});

test('words typed into an empty environment go on a line of their own, however it is written', () => {
  for (const [src, want] of [
    ['\\begin{abstract}\n\\end{abstract}\n', '\\begin{abstract}\nNew.\n\\end{abstract}\n'],
    ['\\begin{abstract}\\end{abstract}\n', '\\begin{abstract}\nNew.\n\\end{abstract}\n'],
    ['\\begin{abstract}\n\n\n\\end{abstract}\n', '\\begin{abstract}\nNew.\n\n\\end{abstract}\n'],
    ['\\begin{theorem}[Zorn]\n\\end{theorem}\n', '\\begin{theorem}[Zorn]\nNew.\n\\end{theorem}\n'],
    [
      'A.\n\n\\begin{quote}\n\t\n\\end{quote}\nB.\n',
      'A.\n\n\\begin{quote}\n\tNew.\n\\end{quote}\nB.\n',
    ],
  ] as const) {
    const r = replica(src);
    const tb = textblocks(r).find((t) => !r.state.doc.resolve(t.start).parent.content.size)!;
    expect(tb, src).toBeDefined();
    r.select(tb.start);
    expect(r.dispatch(r.state.tr.insertText('New.')), src).toBe(true);
    r.check();
    expect(r.src, src).toBe(want);
  }
  // A bracket typed first is not read as the environment's argument, and a space alone is not written.
  const r = replica('\\begin{theorem}\n\\end{theorem}\n');
  r.select(textblocks(r)[0].start);
  expect(r.dispatch(r.state.tr.insertText(' '))).toBe(true);
  r.check();
  expect(r.src).toBe('\\begin{theorem}\n\\end{theorem}\n');
  r.select(textblocks(r)[0].start);
  expect(r.dispatch(r.state.tr.insertText('[x'))).toBe(true);
  r.check();
  expect(r.src).toBe('\\begin{theorem}\n{}[x\n\\end{theorem}\n');
});

test('an environment that is not empty has no paragraph added', () => {
  for (const src of [
    PAPER,
    '\\begin{abstract}\n% a note\n\\end{abstract}\n',
    '\\begin{proof}\n\\[x\\]\n\\end{proof}\n',
    '\\begin{theorem}\n\\begin{proof}\nP.\n\\end{proof}\n\\end{theorem}\n',
  ]) {
    const r = replica(src);
    r.state.doc.forEach((n) => expect(n.isTextblock && !n.content.size, src).toBe(false));
  }
});

test('an empty environment is deleted whole, and undo brings it back byte for byte', () => {
  for (const src of [
    'Before it.\n\n\\begin{abstract}\n  \n\\end{abstract}\n\n\\section{One}\n\nAfter it.\n',
    'Before it.\n\\begin{abstract}\n\\end{abstract}\nAfter it.\n',
    '\\begin{theorem}[Zorn]\n\n\\end{theorem}\n',
  ]) {
    const r = replica(src);
    const history = new Y.UndoManager(r.ytext, { trackedOrigins: new Set([r.bridge]) });
    let at = 0;
    let i = 0;
    while (!r.state.doc.child(i).attrs.src?.startsWith('\\begin'))
      at += r.state.doc.child(i++).nodeSize;
    const to = at + r.state.doc.child(i).nodeSize + 2 + r.state.doc.child(i + 2).nodeSize;
    // One line of the pair alone is refused: the other would be left open.
    expect(r.dispatch(r.state.tr.delete(at, at + r.state.doc.child(i).nodeSize)), src).toBe(false);
    expect(r.dispatch(r.state.tr.delete(to - r.state.doc.child(i + 2).nodeSize, to)), src).toBe(
      false,
    );
    r.select(at + r.state.doc.child(i).nodeSize + 1);
    expect(r.dispatch(r.state.tr.delete(at, to)), src).toBe(true);
    r.check();
    expect(r.src, src).not.toContain('\\begin');
    expect(r.src, src).not.toContain('\\end');
    expect(r.state.selection instanceof TextSelection || r.state.doc.childCount === 0, src).toBe(
      true,
    );
    history.undo();
    r.check();
    expect(r.src, src).toBe(src);
    history.destroy();
  }
  const r = replica(
    'Before it.\n\n\\begin{abstract}\n  \n\\end{abstract}\n\n\\section{One}\n\nAfter it.\n',
  );
  r.dispatch(r.state.tr.delete(12, 12 + 1 + 2 + 1));
  expect(r.src).toBe('Before it.\n\n\\section{One}\n\nAfter it.\n');
});
