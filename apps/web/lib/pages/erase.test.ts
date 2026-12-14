// Backspace and Delete next to an atom (erase.ts): one rule for a formula, a footnote, a
// citation and a picture. The first press selects and says so, the second deletes and says so;
// what the page does not show is never deleted by a key. (G1-INV: one Backspace at the start of
// the paragraph after a table deleted the table, and one just after a footnote deleted the
// footnote, with nothing said.)
//
// There is no DOM in these tests: the editor is its state, with the selection the screen would
// have (none: the editor's own is taken).
import { schema } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, test } from 'vitest';
import { replica } from '../../../../packages/bridge/src/harness';
import {
  type AtomSaid,
  atomBeside,
  emptyBox,
  eraseKey,
  erasePlugin,
  HEADING_JOIN_REFUSED,
  headingJoinKey,
  namedBySource,
  typeOver,
} from './erase';
import { unprintedOf } from './pageone';

const n = schema.nodes;
const p = (...content: (PMNode | string)[]) =>
  n.paragraph.create(
    null,
    content.map((c) => (typeof c === 'string' ? schema.text(c) : c)),
  );
const TABLE = '\\begin{table}[t]\n  \\caption{Counts.}\n\\end{table}';
const table = () => n.raw_block.create({ src: TABLE });
const label = () => n.raw_block.create({ src: '\\label{sec:method}' });
const footnote = () => n.raw_inline.create({ src: '\\footnote{note}' });
const formula = () => n.math_inline.create({ src: '$x^2$' });
const cite = () => n.cite.create({ src: '\\cite{knuth1984}' });

/** Where top-level block `i` starts. */
const startOf = (doc: PMNode, i: number) => {
  let at = 0;
  for (let k = 0; k < i; k++) at += doc.child(k).nodeSize;
  return at;
};

/** An editor that is its state, and what the page said. */
function editor(doc: PMNode, caret: number, said: (node: PMNode) => AtomSaid = named) {
  const heard: string[] = [];
  const view = {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, caret) }),
    dom: { ownerDocument: { getSelection: () => null } },
    dispatch(tr: Parameters<EditorView['dispatch']>[0]) {
      this.state = this.state.apply(tr);
    },
  };
  const press = (key: 'Backspace' | 'Delete') => {
    let prevented = false;
    const event = { key, preventDefault: () => void (prevented = true) };
    const taken = eraseKey(view as unknown as EditorView, event as unknown as KeyboardEvent, {
      editable: () => true,
      say: (m) => void heard.push(m),
      atom: said,
    });
    expect(prevented, "a key that is taken is not the browser's too").toBe(taken);
    return taken;
  };
  return { view, heard, press };
}
const named = (node: PMNode): AtomSaid => ({
  name: node.type.name === 'raw_block' ? 'Table 1' : namedBySource(node),
});

test('beside an atom in the line: just after it for Backspace, just before it for Delete', () => {
  const doc = n.doc.create(null, [p('at Swift', footnote(), ' kept ', formula(), ' and')]);
  const after = 1 + 'at Swift'.length + 1;
  expect(atomBeside(doc, after, true)).toBe(after - 1);
  expect(atomBeside(doc, after - 1, false)).toBe(after - 1);
  // Not from the other side, and not from a letter away.
  expect(atomBeside(doc, after, false)).toBeNull();
  expect(atomBeside(doc, after - 1, true)).toBeNull();
  expect(atomBeside(doc, after + 2, true)).toBeNull();
  const math = after + ' kept '.length;
  expect(atomBeside(doc, math + 1, true)).toBe(math);
  expect(atomBeside(doc, math, false)).toBe(math);
});

test('beside a block: the first place of the paragraph after it, the last of the one before', () => {
  const doc = n.doc.create(null, [p('Before it.'), table(), p('After it.'), p('Last.')]);
  const at = startOf(doc, 1);
  expect(atomBeside(doc, startOf(doc, 2) + 1, true)).toBe(at);
  expect(atomBeside(doc, at - 1, false)).toBe(at);
  // Inside the paragraphs, and between two paragraphs (a join, the editor's own), nothing.
  expect(atomBeside(doc, startOf(doc, 2) + 3, true)).toBeNull();
  expect(atomBeside(doc, startOf(doc, 2) + 1, false)).toBeNull();
  expect(atomBeside(doc, startOf(doc, 3) + 1, true)).toBeNull();
  expect(atomBeside(doc, startOf(doc, 3) - 1, false)).toBeNull();
});

test('beside a block from a list: its first item for Backspace, its last for Delete', () => {
  const item = (text: string) => n.list_item.create(null, schema.text(text));
  const doc = n.doc.create(null, [
    table(),
    n.list.create(null, [item('One'), item('Two')]),
    table(),
  ]);
  const list = startOf(doc, 1);
  expect(atomBeside(doc, list + 2, true)).toBe(0);
  expect(
    atomBeside(doc, list + 2 + 'One'.length + 2, true),
    'the second item joins the first',
  ).toBeNull();
  expect(atomBeside(doc, startOf(doc, 2) - 2, false)).toBe(startOf(doc, 2));
});

test('from an empty paragraph too (the one opened after a table just put in): selected and said', () => {
  const doc = n.doc.create(null, [table(), n.paragraph.create(), table()]);
  const at = startOf(doc, 1) + 1;
  expect(atomBeside(doc, at, true)).toBe(0);
  expect(atomBeside(doc, at, false)).toBe(startOf(doc, 2));
  const e = editor(doc, at);
  expect(e.press('Backspace')).toBe(true);
  expect(e.view.state.doc.child(0).eq(doc.child(0)), 'the table is still there').toBe(true);
  expect(e.heard).toEqual(['Table 1 selected; Backspace again to delete it.']);
});

test('the first Backspace after a picture selects it and says so; the second deletes it and says so', () => {
  const doc = n.doc.create(null, [p('Before it.'), table(), p('After it.')]);
  const e = editor(doc, startOf(doc, 2) + 1);
  expect(e.press('Backspace')).toBe(true);
  expect(e.view.state.doc.eq(doc), 'one Backspace deletes nothing').toBe(true);
  const sel = e.view.state.selection;
  expect(sel instanceof NodeSelection && sel.from).toBe(startOf(doc, 1));
  expect(e.heard).toEqual(['Table 1 selected; Backspace again to delete it.']);
  expect(e.press('Backspace')).toBe(true);
  expect(e.view.state.doc.childCount).toBe(2);
  expect(e.view.state.doc.textContent).toBe('Before it.After it.');
  expect(e.heard[1]).toBe('Table 1 deleted. Undo brings it back.');
});

test('Delete before a picture, a footnote, a formula and a citation: the same rule', () => {
  const doc = n.doc.create(null, [p('Before it.'), table(), p('After it.')]);
  const d = editor(doc, startOf(doc, 1) - 1);
  expect(d.press('Delete')).toBe(true);
  expect(d.view.state.doc.eq(doc)).toBe(true);
  expect(d.heard).toEqual(['Table 1 selected; Delete again to delete it.']);

  for (const [atom, name] of [
    [footnote(), 'Footnote \\footnote{note}'],
    [formula(), 'Command $x^2$'],
    [cite(), 'Citation \\cite{knuth1984}'],
  ] as const) {
    const line = n.doc.create(null, [p('at Swift', atom, ' kept')]);
    const at = 1 + 'at Swift'.length;
    const back = editor(line, at + 1);
    expect(back.press('Backspace')).toBe(true);
    expect(back.view.state.doc.eq(line), `${name}: one Backspace deletes nothing`).toBe(true);
    expect(back.heard).toEqual([`${name} selected; Backspace again to delete it.`]);
    expect(back.press('Backspace')).toBe(true);
    expect(back.view.state.doc.textContent).toBe('at Swift kept');
    expect(back.heard[1]).toBe(`${name} deleted. Undo brings it back.`);
    const fore = editor(line, at);
    expect(fore.press('Delete')).toBe(true);
    expect(fore.view.state.doc.eq(line)).toBe(true);
    expect(fore.heard).toEqual([`${name} selected; Delete again to delete it.`]);
  }
});

test('what the page does not show is not selected and not deleted: the key is refused, in words', () => {
  const doc = n.doc.create(null, [
    n.heading.create({ level: 1 }, schema.text('Method')),
    label(),
    p('Each answer.'),
  ]);
  const e = editor(doc, startOf(doc, 2) + 1, (node) => ({
    name: String(node.attrs.src),
    hidden: true,
  }));
  expect(e.press('Backspace')).toBe(true);
  expect(e.press('Backspace')).toBe(true);
  expect(e.view.state.doc.eq(doc), 'the label is still there').toBe(true);
  expect(e.view.state.selection instanceof TextSelection).toBe(true);
  expect(e.heard[0]).toBe(
    'Backspace here would delete \\label{sec:method}, which the page does not show: nothing was deleted. Edit it in Source.',
  );
});

test.each([
  ['Backspace', 'a neighboring caret'],
  ['Delete', 'a neighboring caret'],
  ['Backspace', 'a node selection'],
  ['Delete', 'a node selection'],
])('repeated %s from %s preserves the unmarked footnote source', (key, from) => {
  const src = 'A{\\let\\thefootnote\\relax\\footnotetext{A notice.}}B';
  const paper = replica(src);
  const at = key === 'Backspace' ? 3 : 2;
  if (from === 'a node selection')
    paper.dispatch(paper.state.tr.setSelection(NodeSelection.create(paper.state.doc, 2)));
  else paper.select(at);
  const heard: string[] = [];
  const view = {
    get state() {
      return paper.state;
    },
    dom: { ownerDocument: { getSelection: () => null } },
    dispatch: paper.dispatch,
  } as unknown as EditorView;
  const event = { key, preventDefault() {} } as KeyboardEvent;
  const env = {
    editable: () => true,
    say: (message: string) => heard.push(message),
    atom: (node: PMNode) => ({ name: namedBySource(node), hidden: !!unprintedOf(node) }),
  };
  expect(eraseKey(view, event, env)).toBe(true);
  expect(eraseKey(view, event, env)).toBe(true);
  expect(paper.src).toBe(src);
  expect(paper.state.selection).toBeInstanceOf(TextSelection);
  expect(paper.state.selection.head).toBe(at);
  const name = namedBySource(paper.state.doc.nodeAt(2)!);
  const refused = `${key} here would delete ${name}, which the page does not show: nothing was deleted. Edit it in Source.`;
  expect(heard).toEqual([refused, refused]);
});

test("a theorem's head goes only with the whole: the key beside it is refused, in words (P32)", () => {
  const begin = n.raw_block.create({ src: '\\begin{theorem}' });
  const end = n.raw_block.create({ src: '\\end{theorem}' });
  const doc = n.doc.create(null, [p('Before it.'), begin, p('Every space.'), end, p('After.')]);
  const said = (node: PMNode): AtomSaid => ({
    name: node === begin ? 'the head of Theorem 1' : 'the end of Theorem 1',
    hidden: true,
    whole: 'Theorem 1',
  });
  const back = editor(doc, startOf(doc, 2) + 1, said);
  expect(back.press('Backspace')).toBe(true);
  expect(back.press('Backspace')).toBe(true);
  expect(back.view.state.doc.eq(doc), 'the head is still there').toBe(true);
  expect(back.view.state.selection instanceof TextSelection).toBe(true);
  expect(back.heard[0]).toBe(
    'Backspace here would delete the head of Theorem 1, which goes only with the whole of Theorem 1: nothing was deleted. Edit it in Source.',
  );
  const fore = editor(doc, startOf(doc, 3) - 1, said);
  expect(fore.press('Delete')).toBe(true);
  expect(fore.view.state.doc.eq(doc), 'the end is still there').toBe(true);
  expect(fore.heard).toEqual([
    'Delete here would delete the end of Theorem 1, which goes only with the whole of Theorem 1: nothing was deleted. Edit it in Source.',
  ]);
});

test('a picture of more than one block (a theorem) is not deleted by a key', () => {
  const doc = n.doc.create(null, [p('Before it.'), table(), p('After it.')]);
  const e = editor(doc, startOf(doc, 2) + 1, () => ({ name: 'Theorem 1', more: true }));
  expect(e.press('Backspace')).toBe(true);
  expect(e.heard).toEqual(['Theorem 1 selected; Backspace again to delete it.']);
  expect(e.press('Backspace')).toBe(true);
  expect(e.view.state.doc.eq(doc)).toBe(true);
  expect(e.heard[1]).toMatch(/^Theorem 1 is not deleted with Backspace: nothing was deleted\./);
});

test("a key in the text, at a join of two paragraphs, or with text selected is the editor's", () => {
  const doc = n.doc.create(null, [p('One here.'), p('Two here.'), table()]);
  expect(editor(doc, 4).press('Backspace')).toBe(false);
  expect(editor(doc, startOf(doc, 1) + 1).press('Backspace')).toBe(false);
  expect(editor(doc, startOf(doc, 1) - 1).press('Delete')).toBe(false);
  const e = editor(doc, 2);
  e.view.state = e.view.state.apply(
    e.view.state.tr.setSelection(TextSelection.create(doc, 2, startOf(doc, 2) - 1)),
  );
  expect(e.press('Backspace')).toBe(false);
  expect(e.heard).toEqual([]);
});

test('with Shift or Ctrl held the rule is the same: the editor binds those keys to the same join', () => {
  const doc = n.doc.create(null, [p('Before it.'), table(), p('After it.')]);
  for (const held of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, {}]) {
    const e = editor(doc, startOf(doc, 2) + 1);
    const heard: string[] = [];
    const plugin = erasePlugin({
      editable: () => true,
      say: (m) => void heard.push(m),
      atom: named,
    });
    const event = { key: 'Backspace', preventDefault() {}, ...held };
    const taken = plugin.props.handleKeyDown!.call(
      plugin,
      e.view as unknown as EditorView,
      event as unknown as KeyboardEvent,
    );
    expect(taken, JSON.stringify(held)).toBe(true);
    expect(e.view.state.doc.eq(doc)).toBe(true);
    expect(heard).toEqual(['Table 1 selected; Backspace again to delete it.']);
  }
});

test('a letter typed over an atom selected in the line replaces it, and says so', () => {
  for (const [atom, name] of [
    [footnote(), 'Footnote \\footnote{note}'],
    [cite(), 'Citation \\cite{knuth1984}'],
  ] as const) {
    const line = n.doc.create(null, [p('at Swift', atom, ' kept')]);
    const at = 1 + 'at Swift'.length;
    const e = editor(line, at);
    // Selected as ArrowLeft from just after it selects it.
    e.view.dispatch(e.view.state.tr.setSelection(NodeSelection.create(line, at)));
    const env = { editable: () => true, say: (m: string) => void e.heard.push(m), atom: named };
    expect(typeOver(e.view as unknown as EditorView, at, at + 1, 'x', env)).toBe(true);
    expect(e.view.state.doc.textContent).toBe('at Swiftx kept');
    expect(e.heard).toEqual([`${name} deleted. Undo brings it back.`]);
  }
});

test('typed over an atom the page does not show, the letter goes beside it and the atom stays', () => {
  const line = n.doc.create(null, [p('at Swift', footnote(), ' kept')]);
  const at = 1 + 'at Swift'.length;
  const e = editor(line, at);
  e.view.dispatch(e.view.state.tr.setSelection(NodeSelection.create(line, at)));
  const env = {
    editable: () => true,
    say: (m: string) => void e.heard.push(m),
    atom: () => ({ name: 'x', hidden: true }),
  };
  expect(typeOver(e.view as unknown as EditorView, at, at + 1, 'y', env)).toBe(true);
  expect(e.view.state.doc.firstChild!.child(1).type.name, 'the footnote is kept').toBe(
    'raw_inline',
  );
  expect(e.view.state.doc.textContent).toBe('at Swifty kept');
});

test("typing in the text, or over a selection of text, is the editor's", () => {
  const line = n.doc.create(null, [p('at Swift', footnote(), ' kept')]);
  const e = editor(line, 3);
  const env = { editable: () => true, say: (m: string) => void e.heard.push(m), atom: named };
  expect(typeOver(e.view as unknown as EditorView, 3, 3, 'z', env)).toBe(false);
  e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(line, 2, 5)));
  expect(typeOver(e.view as unknown as EditorView, 2, 5, 'z', env)).toBe(false);
  expect(e.heard).toEqual([]);
});

/** A paper whose keys go through the bridge, and what the page said. */
function paperKeys(src: string) {
  const paper = replica(src);
  const heard: string[] = [];
  const view = {
    get state() {
      return paper.state;
    },
    dom: { ownerDocument: { getSelection: () => null } },
    dispatch: paper.dispatch,
  } as unknown as EditorView;
  const env = { editable: () => true, say: (m: string) => void heard.push(m), atom: named };
  const press = (key: 'Backspace' | 'Delete') =>
    headingJoinKey(view, { key, preventDefault() {} } as KeyboardEvent, env);
  return { paper, heard, press };
}

test.each(['Backspace', 'Delete'] as const)(
  '%s where a heading meets a paragraph joins the words to the title, in one step',
  (key) => {
    const src = '\\section{Format of the Paper}\n\nAll submissions must follow the format.\n';
    const { paper, heard, press } = paperKeys(src);
    const [title, body] = paper.state.doc.children;
    paper.select(key === 'Backspace' ? title.nodeSize + 1 : title.nodeSize - 1);
    expect(press(key)).toBe(true);
    expect(paper.src).toBe(
      '\\section{Format of the PaperAll submissions must follow the format.}\n',
    );
    expect(paper.state.doc.childCount).toBe(1);
    expect(paper.state.doc.child(0).textContent).toBe(title.textContent + body.textContent);
    // The caret stays where the two met.
    expect(paper.state.selection.head).toBe(title.nodeSize - 1);
    expect(heard).toEqual([]);
  },
);

test.each(['Backspace', 'Delete'] as const)(
  '%s where the title cannot hold the paragraph: nothing joined, the caret at the title end, said',
  (key) => {
    const src = '\\section{Head}\n\nBody\\footnote{A note.} text.\n';
    const { paper, heard, press } = paperKeys(src);
    const title = paper.state.doc.child(0);
    paper.select(key === 'Backspace' ? title.nodeSize + 1 : title.nodeSize - 1);
    expect(press(key)).toBe(true);
    expect(paper.src).toBe(src);
    expect(paper.state.selection.head).toBe(title.nodeSize - 1);
    expect(heard).toEqual([HEADING_JOIN_REFUSED]);
  },
);

test("a key between two paragraphs, or inside a title, is not the heading join's", () => {
  const { paper, press } = paperKeys('\\section{Head}\n\nOne.\n\nTwo.\n');
  const [title, one] = paper.state.doc.children;
  paper.select(title.nodeSize + one.nodeSize + 1);
  expect(press('Backspace')).toBe(false);
  paper.select(title.nodeSize - 2);
  expect(press('Delete')).toBe(false);
  paper.select(title.nodeSize + 2);
  expect(press('Backspace')).toBe(false);
});

// ---- An environment emptied of its words (the owner's report: the abstract, deleted whole, then
// typed in again, went in before its `\begin`). It stays, and goes only on purpose.

/** A paper whose erase keys go through the bridge, and what the page said. */
function boxKeys(
  src: string,
  atom: (node: PMNode) => AtomSaid = (node) => ({ name: namedBySource(node) }),
) {
  const { paper, heard } = paperKeys(src);
  const view = {
    get state() {
      return paper.state;
    },
    dom: { ownerDocument: { getSelection: () => null } },
    dispatch: paper.dispatch,
  } as unknown as EditorView;
  // The undo history is told where a step of its own starts and ends: heard here as a mark.
  const ownStep = () => void heard.push('|');
  const env = { editable: () => true, say: (m: string) => void heard.push(m), atom, ownStep };
  const press = (key: 'Backspace' | 'Delete', repeat = false) => {
    let prevented = false;
    const event = { key, repeat, preventDefault: () => void (prevented = true) };
    const taken = eraseKey(view, event as unknown as KeyboardEvent, env);
    expect(prevented, "a key that is taken is not the browser's too").toBe(taken);
    return taken;
  };
  return { paper, heard, press };
}

test('an empty environment is found from the empty paragraph inside it, and nowhere else', () => {
  const raw = (src: string) => n.raw_block.create({ src });
  const doc = n.doc.create(null, [
    p('Before.'),
    raw('\\begin{abstract}'),
    p(),
    raw('\\end{abstract}'),
    p(),
    raw('\\begin{theorem}[Zorn]'),
    p('Words.'),
    raw('\\end{theorem}'),
    raw('\\begin{quote}'),
    p(),
    p(),
    raw('\\end{quote}'),
    raw('\\begin{lemma}'),
    p(),
    raw('\\end{proof}'),
  ]);
  expect(emptyBox(doc, startOf(doc, 2) + 1)).toEqual({
    env: 'abstract',
    from: startOf(doc, 1),
    to: startOf(doc, 4),
  });
  // An empty paragraph outside one, a paragraph with words, one of two paragraphs (the second is
  // one just opened with Enter), and a `\begin` whose `\end` is another's.
  for (const i of [0, 4, 6, 9, 10, 13])
    expect(emptyBox(doc, startOf(doc, i) + 1), `${i}`).toBeNull();
});

test.each(['Backspace', 'Delete'] as const)(
  '%s in an emptied abstract: the first press warns, the second deletes it whole, and says so',
  (key) => {
    const src =
      'Before it.\n\n\\begin{abstract}\n  Words of it.\n\\end{abstract}\n\n\\section{One}\n';
    const { paper, heard, press } = boxKeys(src);
    const words = paper.state.doc.child(2);
    const at = startOf(paper.state.doc, 2) + 1;
    paper.select(at, at + words.content.size);
    // The keys that empty it are the editor's own: the abstract stays, the caret in it.
    expect(press(key)).toBe(false);
    expect(paper.dispatch(paper.state.tr.deleteSelection())).toBe(true);
    const empty = 'Before it.\n\n\\begin{abstract}\n  \n\\end{abstract}\n\n\\section{One}\n';
    expect(paper.src).toBe(empty);
    expect(paper.state.selection.head).toBe(at);
    // The key held down that emptied it goes no further, and says nothing.
    expect(press(key, true)).toBe(true);
    expect(press(key, true)).toBe(true);
    expect(heard).toEqual([]);
    expect(press(key)).toBe(true);
    expect(paper.src).toBe(empty);
    expect(heard).toEqual([`Abstract is empty; ${key} again to delete it.`]);
    // The caret gone elsewhere and back: warned again, not deleted.
    paper.select(2);
    paper.select(at);
    expect(press(key)).toBe(true);
    expect(paper.src).toBe(empty);
    expect(press(key)).toBe(true);
    expect(paper.src).toBe('Before it.\n\n\\section{One}\n');
    expect(heard).toEqual([
      `Abstract is empty; ${key} again to delete it.`,
      `Abstract is empty; ${key} again to delete it.`,
      // Deleted as a step of the undo history of its own: one undo brings back it alone.
      '|',
      '|',
      'Abstract deleted. Undo brings it back.',
    ]);
    paper.check();
  },
);

test('an empty theorem is named by its head, and typing after the warning keeps it', () => {
  const src = '\\begin{lemma}[Zorn]\n\\end{lemma}\n\nAfter.\n';
  const { paper, heard, press } = boxKeys(src, (node) =>
    node.type.name === 'raw_block'
      ? { name: 'the head of Lemma 2 (Zorn)', hidden: true, whole: 'Lemma 2 (Zorn)' }
      : { name: namedBySource(node) },
  );
  paper.select(2);
  expect(press('Backspace')).toBe(true);
  expect(heard).toEqual(['Lemma 2 (Zorn) is empty; Backspace again to delete it.']);
  expect(paper.dispatch(paper.state.tr.insertText('x'))).toBe(true);
  expect(paper.src).toBe('\\begin{lemma}[Zorn]\nx\n\\end{lemma}\n\nAfter.\n');
  // With a word in it, Backspace at its start is the head's again: refused, as before.
  paper.select(2);
  expect(press('Backspace')).toBe(true);
  expect(paper.src).toBe('\\begin{lemma}[Zorn]\nx\n\\end{lemma}\n\nAfter.\n');
  expect(heard[1]).toContain('goes only with the whole of Lemma 2 (Zorn)');
});
