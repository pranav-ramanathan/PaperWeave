import { Bridge, LATEX_TYPE, schema } from '@paperweave/bridge';
import { baseKeymap } from '@tiptap/pm/commands';
import { Slice } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { describe, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { replica } from '../../../../packages/bridge/src/harness';
import type { FeatureEnv } from './feature';
import { clipboard } from './features/clipboard';
import { readPara, type Line } from './lines';
import { pageEditGuard, restoredLines, typingOf, undoPages } from './view';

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

describe('edits around an unmarked notice', () => {
  const notice = '{\\let\\thefootnote\\relax\\footnotetext{A notice.}}';
  const src = `A${notice}B`;

  function guardedPaper() {
    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('paper');
    ytext.insert(0, src);
    const bridge = new Bridge(ytext, schema);
    let state = EditorState.create({
      doc: bridge.doc(),
      plugins: [pageEditGuard(bridge, () => true)],
    });
    const dispatch = (tr: Transaction) => {
      const next = state.applyTransaction(tr);
      if (!next.transactions.length) return false;
      state = next.state;
      bridge.applied(tr);
      return true;
    };
    bridge.attach({ getState: () => state, dispatch });
    return {
      ydoc,
      ytext,
      bridge,
      dispatch,
      get state() {
        return state;
      },
      select(from: number, to = from) {
        dispatch(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
      },
    };
  }

  test('typing over a notice selected by a horizontal arrow preserves its source', () => {
    const paper = guardedPaper();
    expect(
      paper.dispatch(paper.state.tr.setSelection(NodeSelection.create(paper.state.doc, 2))),
    ).toBe(true);
    const filter = vi.spyOn(paper.bridge, 'filter');
    const typed = paper.dispatch(paper.state.tr.insertText('x'));
    expect(paper.ytext.toString()).toBe(src);
    expect(typed).toBe(false);
    expect(filter).not.toHaveBeenCalled();
  });

  test('Delete over a notice selected by Shift and a horizontal arrow preserves its source', () => {
    const paper = guardedPaper();
    paper.select(2, 3);
    const filter = vi.spyOn(paper.bridge, 'filter');
    expect(baseKeymap.Delete(paper.state, paper.dispatch)).toBe(true);
    expect(paper.ytext.toString()).toBe(src);
    expect(filter).not.toHaveBeenCalled();
  });

  test('typing on either side and replacing nearby text still edits the source', () => {
    const paper = guardedPaper();
    paper.select(2);
    expect(paper.dispatch(paper.state.tr.insertText('x'))).toBe(true);
    paper.select(4);
    expect(paper.dispatch(paper.state.tr.insertText('y'))).toBe(true);
    paper.select(4, 5);
    expect(paper.dispatch(paper.state.tr.insertText('z'))).toBe(true);
    expect(paper.ytext.toString()).toBe(`Ax${notice}zB`);
  });

  test.each([
    { place: 'over', from: 2, to: 3, expected: src },
    { place: 'before', from: 2, to: 2, expected: `A\\emph{x}${notice}B` },
    { place: 'after', from: 3, to: 3, expected: `A${notice}\\emph{x}B` },
  ])('pasting LaTeX $place a notice preserves the notice source', ({ from, to, expected }) => {
    const paper = guardedPaper();
    paper.select(from, to);
    const undo = new Y.UndoManager(paper.ytext);
    const plugin = clipboard.mount({
      bridge: paper.bridge,
      editable: () => true,
      source: { undo },
    } as FeatureEnv).plugins![0];
    const view = {
      get state() {
        return paper.state;
      },
      dispatch: paper.dispatch,
      domObserver: { forceFlush() {}, flush() {} },
    } as unknown as EditorView;
    const event = {
      clipboardData: { getData: (type: string) => (type === LATEX_TYPE ? '\\emph{x}' : '') },
    } as ClipboardEvent;
    const handled = plugin.props.handlePaste!.call(plugin, view, event, Slice.empty);
    undo.destroy();
    expect(paper.ytext.toString()).toBe(expected);
    expect(handled).toBe(true);
  });

  test('a source edit and its undo and redo can still remove and restore the notice', () => {
    const paper = guardedPaper();
    const origin = Symbol('source editor');
    const undo = new Y.UndoManager(paper.ytext, { trackedOrigins: new Set([origin]) });
    paper.ydoc.transact(() => paper.ytext.delete(1, notice.length), origin);
    expect(paper.state.doc.firstChild?.childCount).toBe(1);
    expect(paper.state.doc.textContent).toBe('AB');
    undo.undo();
    expect(paper.ytext.toString()).toBe(src);
    expect(paper.state.doc.nodeAt(2)?.attrs.src).toBe(notice);
    undo.redo();
    expect(paper.ytext.toString()).toBe('AB');
    expect(paper.state.doc.firstChild?.childCount).toBe(1);
    undo.destroy();
  });
});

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

  test('shared Pages undo dismisses an Enter-opened empty paragraph before stepping Yjs history', () => {
    const editor = replica('Hello\n\nSecond.\n');
    const undo = new Y.UndoManager(editor.ytext, {
      trackedOrigins: new Set([editor.bridge]),
      captureTimeout: 500,
    });
    const viewLike = {
      get state() {
        return editor.state;
      },
      dispatch(tr: Transaction) {
        editor.dispatch(tr);
      },
    };
    // Type a character at paragraph end and close the undo group.
    editor.select(1 + editor.state.doc.child(0).content.size);
    expect(editor.dispatch(editor.state.tr.insertText('!'))).toBe(true);
    undo.stopCapturing();
    expect(editor.src).toBe('Hello!\n\nSecond.\n');

    // Press Enter at paragraph end: creates a phantom empty paragraph with no Yjs source edit.
    expect(baseKeymap.Enter(editor.state, (tr) => void editor.dispatch(tr))).toBe(true);
    expect(editor.bridge.model.phantom).not.toBeNull();
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.src).toBe('Hello!\n\nSecond.\n');

    // First Pages undo (used by both Cmd+Z and Toolbar Undo) removes the empty paragraph only.
    expect(undoPages(editor.bridge, viewLike, undo)).toBe(true);
    expect(editor.bridge.model.phantom).toBeNull();
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.src).toBe('Hello!\n\nSecond.\n');

    // Second Pages undo steps Yjs history and removes the typed character.
    expect(undoPages(editor.bridge, viewLike, undo)).toBe(true);
    expect(editor.src).toBe('Hello\n\nSecond.\n');
    undo.destroy();
  });
});
