// After an undo or a redo the caret is at what the step changed, the text has the keyboard and the
// change is brought into view (selection.ts, `showChange`; the feel check's edit 10). The view is a
// stand-in that records what it was asked to do.
import { schema } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, NodeSelection, type Transaction, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, test } from 'vitest';
import { selectionAfter, showChange, spanAfter, type Steps } from './selection';

const p = (text: string) => schema.node('paragraph', null, [schema.text(text)]);
const DOC = schema.node('doc', null, [
  p('Page one, where the person is looking.'),
  schema.node('raw_block', { src: '\\twocolumn[\\icmltitle{A Title}]' }),
  p('Page three, where the change is.'),
]);

function harness(doc: PMNode = DOC, focusedElsewhere = false) {
  const history: Steps = { undoing: false, redoing: false };
  const asked: string[] = [];
  const outside = { isContentEditable: true, matches: () => false };
  const body = {};
  const view = {
    isDestroyed: false,
    editable: true,
    state: EditorState.create({ doc, selection: TextSelection.create(doc, 5) }),
    dom: {
      getClientRects: () => [{}],
      contains: () => false,
      ownerDocument: { body, activeElement: focusedElsewhere ? outside : body },
    },
    focus: () => asked.push('focus'),
    dispatch(tr: Transaction) {
      asked.push(`select ${tr.selection.toJSON().type} ${tr.selection.from}-${tr.selection.to}`);
      if (tr.scrolledIntoView) asked.push('into view');
      view.state = view.state.apply(tr);
    },
  };
  const applied = showChange(() => view as unknown as EditorView, history);
  /** A change of the text, told to the view (and to what `showChange` returned). */
  const change = (tr: Transaction) => {
    view.state = view.state.apply(tr);
    applied(tr);
  };
  return { view, history, asked, change };
}

/** Let what was queued to run once the step is over run. */
const stepOver = () => new Promise<void>((done) => queueMicrotask(done));

const threeStart = () => {
  let at = 0;
  DOC.forEach((_node, offset, i) => {
    if (i === 2) at = offset + 1;
  });
  return at;
};

test('an undo of words far from the caret puts the caret where they were, in view, with the keyboard', async () => {
  const h = harness();
  const from = threeStart() + 'Page three, '.length;
  h.history.undoing = true;
  // The words the step takes out ("where the change is").
  h.change(h.view.state.tr.delete(from, from + 'where the change is'.length));
  h.history.undoing = false;
  expect(h.asked, 'nothing until the step is over').toEqual([]);
  await stepOver();
  expect(h.asked).toEqual(['focus', `select text ${from}-${from}`, 'into view']);
});

test('a redo that puts words back puts the caret after them', async () => {
  const h = harness();
  const at = threeStart() + 'Page three, '.length;
  h.history.redoing = true;
  h.change(h.view.state.tr.insertText('again ', at));
  h.history.redoing = false;
  await stepOver();
  expect(h.asked).toEqual(['focus', `select text ${at + 6}-${at + 6}`, 'into view']);
});

test('a step told in two changes (a paper of several files) is shown once, over both', async () => {
  const h = harness();
  const one = 3;
  const three = threeStart() + 4;
  h.history.undoing = true;
  h.change(h.view.state.tr.insertText('X', three));
  h.change(h.view.state.tr.insertText('Y', one));
  h.history.undoing = false;
  await stepOver();
  // The second change moved the first one place on: the caret goes after the later of the two.
  expect(h.asked).toEqual(['focus', `select text ${three + 2}-${three + 2}`, 'into view']);
});

test('a block the step changed whole (the title block) is selected whole', async () => {
  const h = harness();
  let at = 0;
  DOC.forEach((node, offset) => {
    if (node.type.name === 'raw_block') at = offset;
  });
  h.history.undoing = true;
  h.change(
    h.view.state.tr.setNodeMarkup(at, undefined, {
      src: '\\twocolumn[\\icmltitle{Another Title}]',
    }),
  );
  h.history.undoing = false;
  await stepOver();
  expect(h.asked).toEqual(['focus', `select node ${at}-${at + 1}`, 'into view']);
});

test('changes that are not steps of the history (typing, a co-author) move nothing', async () => {
  const h = harness();
  h.change(h.view.state.tr.insertText('Z', threeStart()));
  await stepOver();
  expect(h.asked).toEqual([]);
});

test('a step taken from another editor (the source view, with the keyboard) is left to it', async () => {
  const h = harness(DOC, true);
  h.history.undoing = true;
  h.change(h.view.state.tr.insertText('Z', threeStart()));
  h.history.undoing = false;
  await stepOver();
  expect(h.asked).toEqual([]);
});

test('spanAfter follows a stretch through later changes, and selectionAfter keeps to text', () => {
  const state = EditorState.create({ doc: DOC });
  const tr = state.tr.insertText('abc', 3);
  expect(spanAfter(tr, null)).toEqual({ from: 3, to: 6 });
  expect(spanAfter(state.tr.insertText('Q', 1), { from: 3, to: 6 }, false)).toEqual({
    from: 4,
    to: 7,
  });
  // A stretch that ends between two blocks: the caret goes to the end of the text before it.
  const sel = selectionAfter(DOC, { from: 0, to: DOC.child(0).nodeSize });
  expect(sel).toBeInstanceOf(TextSelection);
  expect(sel.head).toBe(DOC.child(0).nodeSize - 1);
  expect(
    selectionAfter(DOC, { from: DOC.child(0).nodeSize, to: DOC.child(0).nodeSize + 1 }),
  ).toBeInstanceOf(NodeSelection);
});
