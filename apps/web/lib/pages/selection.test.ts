// After an undo or a redo the caret is at what the step changed, the text has the keyboard and the
// change is brought into view (selection.ts, `showChange`; the feel check's edit 10). The view is a
// stand-in that records what it was asked to do.
import { EditorState as SourceState } from '@codemirror/state';
import { Bridge, schema, wholeSpans } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  type Transaction,
  TextSelection,
} from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, onTestFinished, test } from 'vitest';
import * as Y from 'yjs';
import { eraseKey, namedBySource } from './erase';
import { paperText, runHere } from './paper';
import { selectionPlace, showChange } from './selection';

const stepOver = () => new Promise<void>((done) => queueMicrotask(done));

const latex = (body: string) =>
  ['\\documentclass{article}', '\\begin{document}', body, '\\end{document}', ''].join('\n');

/** Only the browser surface is a stand-in. Accepted edits and projections use the real bridge. */
function liveHarness(ytext: Y.Text, history: Y.UndoManager, focusedElsewhere = false) {
  const bridge = new Bridge(ytext, schema, { ligatures: true });
  history.addTrackedOrigin(bridge);
  const asked: string[] = [];
  const body = {};
  const outside = { isContentEditable: true };
  const dom = {
    getClientRects: () => [{}],
    contains: () => false,
    ownerDocument: {
      body,
      activeElement: focusedElsewhere ? outside : body,
      getSelection: () => null,
    },
  };
  const view = {
    dom,
    editable: true,
    isDestroyed: false,
    state: EditorState.create({
      doc: bridge.doc(),
      plugins: [new Plugin({ filterTransaction: bridge.filter })],
    }),
    focus: () => asked.push('focus'),
    dispatch(tr: Transaction) {
      const result = view.state.applyTransaction(tr);
      expect(result.transactions, 'the bridge accepts the transaction').not.toHaveLength(0);
      view.state = result.state;
      if (tr.scrolledIntoView) asked.push('into view');
      bridge.applied(tr);
    },
  };
  const editor = view as unknown as EditorView;
  const stopShowing = showChange(() => editor, bridge, history);
  bridge.attach({ getState: () => view.state, dispatch: view.dispatch });
  const textAt = (at: number) =>
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at)));
  const nodeAt = (at: number) =>
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
  const type = (text: string, at: number) => {
    textAt(at);
    view.dispatch(view.state.tr.insertText(text));
  };
  const destroy = () => {
    if (view.isDestroyed) return;
    view.isDestroyed = true;
    stopShowing();
    bridge.destroy();
    history.removeTrackedOrigin(bridge);
  };
  return { asked, bridge, destroy, editor, nodeAt, textAt, type, view };
}

function singleFile(source: string, focusedElsewhere = false) {
  const doc = new Y.Doc();
  const ytext = doc.getText('source');
  ytext.insert(0, source);
  const history = wholeSpans(new Y.UndoManager(ytext));
  const h = liveHarness(ytext, history, focusedElsewhere);
  onTestFinished(() => {
    h.destroy();
    history.destroy();
    doc.destroy();
  });
  return { ...h, doc, history, ytext };
}

test('repeated letters leave the caret at the source edit on undo and redo', async () => {
  const h = singleFile(latex('A book.'));
  h.type('o', 5);
  expect(h.ytext.toString()).toBe(latex('A boook.'));

  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A book.'));
  expect.soft(h.view.state.selection.head, 'undo places the caret before the first o').toBe(5);

  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A boook.'));
  expect(h.view.state.selection.head, 'redo places the caret after the inserted o').toBe(6);
});

test('typing after undo of a repeated letter writes at the actual position', async () => {
  const h = singleFile(latex('A book.'));
  h.type('o', 5);
  h.history.undo();
  await stepOver();
  h.view.dispatch(h.view.state.tr.insertText('X'));
  expect(h.ytext.toString()).toBe(latex('A bXook.'));
});

test('redo of the first display deletion leaves the second safe from one Delete', async () => {
  const first = '\\[p=3\\]';
  const second = '\\[q=7\\]';
  const intro = 'A note precedes the two equations.';
  const original = latex([intro, first, second, 'The report continues here.'].join('\n\n'));
  const deleted = original.replace(first + '\n\n', '');
  const h = singleFile(original);
  let firstAt = -1;
  h.view.state.doc.forEach((node, at) => {
    if (node.attrs.src === first) firstAt = at;
  });
  expect(firstAt).toBeGreaterThan(0);
  expect(h.view.state.doc.nodeAt(firstAt)?.attrs.src).toBe(first);
  const said: string[] = [];
  const pressDelete = () =>
    expect(
      eraseKey(h.editor, { key: 'Delete', preventDefault() {} } as KeyboardEvent, {
        editable: () => true,
        atom: (node) => ({ name: namedBySource(node) }),
        say: (message) => said.push(message),
      }),
    ).toBe(true);

  h.nodeAt(firstAt);
  pressDelete();
  expect(h.ytext.toString()).toBe(deleted);
  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(original);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect((h.view.state.selection as NodeSelection).node.attrs.src).toBe(first);

  h.textAt(firstAt - 1);
  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(deleted);
  expect.soft(h.view.state.selection).toBeInstanceOf(TextSelection);
  pressDelete();
  expect(h.ytext.toString()).toBe(deleted);
  expect(said.at(-1)).toBe(`Block ${second} selected; Delete again to delete it.`);
});

test('redo in a display-only document leaves a caret before the next display', async () => {
  const first = '\\[p=3\\]';
  const second = '\\[q=7\\]';
  const original = latex(`${first}\n\n${second}`);
  const deleted = latex(`\n${second}`);
  const h = singleFile(original);
  const said: string[] = [];
  const pressDelete = () =>
    expect(
      eraseKey(h.editor, { key: 'Delete', preventDefault() {} } as KeyboardEvent, {
        editable: () => true,
        atom: (node) => ({ name: namedBySource(node) }),
        say: (message) => said.push(message),
      }),
    ).toBe(true);

  h.nodeAt(h.view.state.doc.firstChild!.nodeSize);
  expect((h.view.state.selection as NodeSelection).node.attrs.src).toBe(first);
  pressDelete();
  expect(h.ytext.toString()).toBe(deleted);
  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(original);
  expect((h.view.state.selection as NodeSelection).node.attrs.src).toBe(first);

  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(deleted);
  const at = h.view.state.selection;
  expect.soft(at).toBeInstanceOf(TextSelection);
  expect.soft(at.$head.depth).toBe(1);
  pressDelete();
  expect(h.ytext.toString()).toBe(deleted);
  expect((h.view.state.selection as NodeSelection).node.attrs.src).toBe(second);
  expect(said.at(-1)).toBe(`Block ${second} selected; Delete again to delete it.`);
});

test('redo of a display deletion skips the notice paragraph and puts the caret in prose', async () => {
  const notice = '{\\let\\thefootnote\\relax\\footnotetext{A notice.}}';
  const first = '\\[p=3\\]';
  const prose = 'The report continues here.';
  const original = latex([notice, first, '\\[q=7\\]', prose].join('\n\n'));
  const deleted = original.replace(`${first}\n\n`, '');
  const h = singleFile(original);
  const { doc } = h.view.state;
  const firstAt = doc.firstChild!.nodeSize + doc.child(1).nodeSize;
  expect(doc.nodeAt(firstAt)?.attrs.src).toBe(first);

  h.nodeAt(firstAt);
  h.view.dispatch(h.view.state.tr.deleteSelection());
  expect(h.ytext.toString()).toBe(deleted);
  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(original);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect((h.view.state.selection as NodeSelection).node.attrs.src).toBe(first);

  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(deleted);
  expect(h.view.state.selection).toBeInstanceOf(TextSelection);
  expect(h.view.state.selection.head).toBe(textAt(h.view.state.doc, prose, 0));
  h.view.dispatch(h.view.state.tr.insertText('Now: '));
  expect(h.ytext.toString()).toBe(deleted.replace(prose, `Now: ${prose}`));
});

/** Position within the text block that contains the named text. */
function textAt(doc: PMNode, text: string, offset: number): number {
  let found = -1;
  doc.descendants((node, at) => {
    if (node.isTextblock && node.textContent.includes(text))
      found = at + 1 + node.textContent.indexOf(text) + offset;
  });
  expect(found, `the view contains "${text}"`).toBeGreaterThan(0);
  return found;
}

test('undo of a far edit takes the keyboard and requests one scroll after the step', async () => {
  const source = latex('Page one.\n\nPage three, where the edit is.');
  const h = singleFile(source);
  const at = textAt(h.view.state.doc, 'where the edit is.', 0);
  h.type('far away, ', at);
  h.textAt(textAt(h.view.state.doc, 'Page one.', 0));

  h.history.undo();
  expect(h.asked).toEqual([]);
  await stepOver();
  expect(h.ytext.toString()).toBe(source);
  expect(h.view.state.selection.head).toBe(at);
  expect(h.asked).toEqual(['focus', 'into view']);
});

test('grouped history reveals the rightmost edit in a paper of several files', async () => {
  const root = new Y.Doc();
  const section = new Y.Doc();
  const main = root.getText('source');
  const included = section.getText('source');
  const original = latex('Intro text.\n\n\\input{section}\n\nAfter the section.');
  main.insert(0, original);
  included.insert(0, 'A book.');
  const paper = paperText(
    'main.tex',
    new Map([
      ['main.tex', main],
      ['section.tex', included],
    ]),
  );
  const h = liveHarness(paper.ytext, paper.undo);
  onTestFinished(() => {
    h.destroy();
    paper.destroy();
    root.destroy();
    section.destroy();
  });
  // Keep these edits in one history step independent of how the test process is scheduled.
  paper.undo.captureTimeout = Number.POSITIVE_INFINITY;
  const beforeFirstO = () => textAt(h.view.state.doc, 'A b', 3);
  h.type('o', beforeFirstO());
  h.type('new ', textAt(h.view.state.doc, 'Intro text.', 6));
  expect(main.toString()).toBe(original.replace('Intro text.', 'Intro new text.'));
  expect(included.toString()).toBe('A boook.');

  paper.undo.undo();
  await stepOver();
  expect(main.toString()).toBe(original);
  expect(included.toString()).toBe('A book.');
  expect(h.view.state.selection.head).toBe(beforeFirstO());
  expect(h.asked.splice(0)).toEqual(['focus', 'into view']);

  paper.undo.redo();
  await stepOver();
  expect(main.toString()).toBe(original.replace('Intro text.', 'Intro new text.'));
  expect(included.toString()).toBe('A boook.');
  expect(h.view.state.selection.head).toBe(beforeFirstO() + 1);
  expect(h.asked).toEqual(['focus', 'into view']);
});

test.each([
  {
    owner: 'twocolumn',
    declaration: 'twocolumn',
    original: latex('\\twocolumn[\n\\title{A Title}\n]\n\nText follows.'),
  },
  {
    owner: 'maketitle',
    declaration: 'preamble',
    original: latex('\\maketitle\n\nText follows.').replace(
      '\\begin{document}',
      '\\title{A Title}\n\\begin{document}',
    ),
  },
])('undo and redo of a title edit select the printed $owner block', async (example) => {
  const { original, declaration, owner } = example;
  const h = singleFile(original);
  let declarationAt = -1;
  let ownerAt = -1;
  h.view.state.doc.forEach((node, at) => {
    if (node.attrs.label === declaration) declarationAt = at;
    if (node.attrs.label === owner) ownerAt = at;
  });
  expect(declarationAt).toBeGreaterThanOrEqual(0);
  expect(ownerAt).toBeGreaterThanOrEqual(0);
  const title = h.bridge.titlePart(h.view.state, declarationAt, 0);
  expect(title, 'the title has an editable field').not.toBeNull();
  const field = EditorState.create({ doc: title!.doc });
  const typing = field.tr.insertText('New ', 3);
  expect(h.bridge.noteFilter(title!, typing, field)).toBe(true);
  h.bridge.noteApplied(typing);
  const retitled = original.replace('A Title', 'A New Title');
  expect(h.ytext.toString()).toBe(retitled);

  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(original);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect.soft(h.view.state.selection.from, 'undo selects the printed title').toBe(ownerAt);
  expect(h.asked).toEqual(['focus', 'into view']);

  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(retitled);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect(h.view.state.selection.from, 'redo selects the printed title').toBe(ownerAt);
  expect(h.asked).toEqual(['focus', 'into view', 'focus', 'into view']);
  expect(
    selectionPlace(h.bridge.model, h.view.state.doc, h.view.state.selection, 'source'),
  ).toEqual({
    anchor: retitled.indexOf(`\\${owner}`),
    head: retitled.indexOf('Text follows.'),
  });
});

test('typing in Source after undo of Paper setup preserves the entire preamble', async () => {
  const original = latex('Body text.').replace(
    '\\begin{document}',
    '\\newcommand{\\method}{Weave}\n\\begin{document}',
  );
  const h = singleFile(original);
  const setup = h.view.state.doc.firstChild!.attrs.src as string;
  const command = h.bridge.atomCommand(h.view.state, 0, setup.replace('Weave', 'Splice'));
  expect(command).not.toBeNull();
  expect(h.bridge.applyCommand(command!)).toBe('applied');
  expect(h.ytext.toString()).toBe(original.replace('Weave', 'Splice'));
  h.textAt(textAt(h.view.state.doc, 'Body text.', 3));

  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(original);
  const { doc, selection } = h.view.state;
  expect(selection).toBeInstanceOf(NodeSelection);
  expect((selection as NodeSelection).node.attrs.label).toBe('preamble');
  expect(selectionPlace(h.bridge.model, doc, selection)).toEqual({
    anchor: 0,
    head: original.indexOf('Body text.'),
  });

  const inSource = selectionPlace(h.bridge.model, doc, selection, 'source');
  expect.soft(inSource).toEqual({ anchor: 0, head: 0 });
  const source = SourceState.create({ doc: h.ytext.toString(), selection: inSource });
  const typed = '% A note\n';
  expect(source.update(source.replaceSelection(typed)).state.doc.toString()).toBe(typed + original);
});

test.each(['Weave', 'Earlier Title'])(
  'history of an edit to %s stays in the preamble',
  async (word) => {
    const original = latex('\\maketitle\n\nText follows.').replace(
      '\\begin{document}',
      '\\newcommand{\\method}{Weave}\n\\title{Earlier Title}\n\\title{Printed Title}\n\\begin{document}',
    );
    const h = singleFile(original);
    const at = original.indexOf(word);
    expect(at).toBeGreaterThan(0);
    const command = h.bridge.atomCommand(h.view.state, 0, `New ${word}`, {
      at,
      end: at + word.length,
    });
    expect(command).not.toBeNull();
    expect(h.bridge.applyCommand(command!)).toBe('applied');
    const edited = original.replace(word, `New ${word}`);
    expect(h.ytext.toString()).toBe(edited);

    h.history.undo();
    await stepOver();
    expect(h.ytext.toString()).toBe(original);
    expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
    expect(h.view.state.selection.from).toBe(0);

    h.history.redo();
    await stepOver();
    expect(h.ytext.toString()).toBe(edited);
    expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
    expect(h.view.state.selection.from).toBe(0);
  },
);

test.each([
  { words: ['Weave'], target: 'preamble' },
  { words: ['Earlier Title'], target: 'preamble' },
  { words: ['Weave', 'Splice'], target: 'preamble' },
  { words: ['Printed Title'], target: 'maketitle' },
])('whole Paper setup edit of $words reveals $target', async ({ words, target }) => {
  const preamble = [
    '\\documentclass{article}',
    '\\newcommand{\\method}{Weave}',
    '\\title{Earlier Title}',
    '\\title{Printed Title}',
    '\\newcommand{\\operation}{Splice}',
    '\\begin{document}',
  ].join('\n');
  const root = new Y.Doc();
  const section = new Y.Doc();
  const main = root.getText('source');
  const included = section.getText('source');
  const body = 'Text follows.';
  const original = `${preamble}\n\\maketitle\n\n\\input{body}\n\\end{document}\n`;
  main.insert(0, original);
  included.insert(0, body);
  const paper = paperText(
    'main.tex',
    new Map([
      ['main.tex', main],
      ['body.tex', included],
    ]),
  );
  const h = liveHarness(paper.ytext, paper.undo);
  onTestFinished(() => {
    h.destroy();
    paper.destroy();
    root.destroy();
    section.destroy();
  });
  expect(paper.ytext.toString()).toBe(original.replace('\\input{body}', body));
  const setup = h.view.state.doc.firstChild!;
  expect(setup.attrs.label).toBe('preamble');
  const targetAt = target === 'preamble' ? 0 : setup.nodeSize;
  expect(h.view.state.doc.nodeAt(targetAt)?.attrs.label).toBe(target);

  const replacement = words.reduce((src, word) => src.replace(word, `New ${word}`), preamble);
  const edited = original.replace(preamble, replacement);
  const command = h.bridge.atomCommand(h.view.state, 0, replacement);
  expect(command?.expected).toBe(preamble);
  expect(runHere(paper.ytext, command!)).toBe('applied');
  expect(main.toString()).toBe(edited);
  expect(included.toString()).toBe(body);

  paper.undo.undo();
  await stepOver();
  expect(main.toString()).toBe(original);
  expect(included.toString()).toBe(body);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect.soft(h.view.state.selection.from, `undo selects ${target}`).toBe(targetAt);
  expect(h.asked.splice(0)).toEqual(['focus', 'into view']);

  paper.undo.redo();
  await stepOver();
  expect(main.toString()).toBe(edited);
  expect(included.toString()).toBe(body);
  expect(h.view.state.selection).toBeInstanceOf(NodeSelection);
  expect(h.view.state.selection.from, `redo selects ${target}`).toBe(targetAt);
  expect(h.asked).toEqual(['focus', 'into view']);
});

// Hocuspocus supplies the receiving provider as the origin, outside the local history.
const remoteProvider = {};

function coauthorInsert(doc: Y.Doc, before: string, insert: string) {
  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, Y.encodeStateAsUpdate(doc));
  const source = theirs.getText('source');
  const at = source.toString().indexOf(before);
  expect(at, 'the co-author can see the insertion point').toBeGreaterThanOrEqual(0);
  source.insert(at, insert);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(theirs, Y.encodeStateVector(doc)), remoteProvider);
  theirs.destroy();
}

test('co-author changes carry the pending history location forward without taking focus', async () => {
  const h = singleFile(latex('A book.'));
  h.type('o', 5);
  coauthorInsert(h.doc, 'A boook.', 'First. ');
  await stepOver();
  expect(h.asked).toEqual([]);
  expect(h.ytext.toString()).toBe(latex('First. A boook.'));

  h.history.undo();
  // A second co-author edit arrives before the queued caret move.
  coauthorInsert(h.doc, 'A book.', 'Also, ');
  expect(h.asked).toEqual([]);
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('First. Also, A book.'));
  expect(h.view.state.selection.head).toBe(5 + 'First. Also, '.length);
  expect(h.asked).toEqual(['focus', 'into view']);
});

test("whole-span history includes what a co-author wrote inside the person's insertion", async () => {
  const h = singleFile(latex('A book.'));
  h.type(' good', textAt(h.view.state.doc, 'A book.', 1));
  coauthorInsert(h.doc, 'ood', 'r');
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A grood book.'));
  expect(h.asked).toEqual([]);

  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A book.'));
  expect(h.view.state.selection.head).toBe(textAt(h.view.state.doc, 'A book.', 1));
  h.history.redo();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A grood book.'));
  expect(h.view.state.selection.head).toBe(textAt(h.view.state.doc, ' grood', ' grood'.length));
  expect(h.asked).toEqual(['focus', 'into view', 'focus', 'into view']);
});

test('history leaves the keyboard with a focused editor outside Pages', async () => {
  const h = singleFile(latex('A book.'), true);
  h.type('o', 5);
  h.history.undo();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A book.'));
  expect(h.asked).toEqual([]);
});

test('destroying the view cancels a pending history reveal', async () => {
  const h = singleFile(latex('A book.'));
  h.type('o', 5);
  h.history.undo();
  h.destroy();
  await stepOver();
  expect(h.ytext.toString()).toBe(latex('A book.'));
  expect(h.asked).toEqual([]);
});
