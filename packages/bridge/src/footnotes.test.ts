// A footnote's note as editable content (P27): its words are typed in a document of their own (the
// page's note editor), and each edit is a splice of the note's bytes only. Its mark stays one atom
// of the paragraph: deleting it takes exactly its `\footnote{…}`.
import { Fragment, type Node as PMNode, Slice } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { rng } from '../../latex/src/testutil.ts';
import type { Note } from './bridge.ts';
import { replica, type Replica } from './harness.ts';
import { nestItem } from './translate.ts';

/** Where the footnote atom whose LaTeX starts with `start` is in the visual document. */
const markAt = (r: Replica, start = '\\footnote') => {
  let at = -1;
  r.state.doc.descendants((n, pos) => {
    if (at < 0 && n.type.name === 'raw_inline' && String(n.attrs.src).startsWith(start)) at = pos;
    return at < 0;
  });
  if (at < 0) throw new Error(`no footnote ${start}`);
  return at;
};

/** A note's own editor, headless: what the page's note editor does with a transaction. */
function noteEditor(r: Replica, start = '\\footnote') {
  const open = () => {
    const note = r.bridge.note(r.state, markAt(r, start));
    if (!note) throw new Error('not a note');
    return note;
  };
  let note: Note = open();
  let state = EditorState.create({ doc: note.doc });
  const deltas: unknown[] = [];
  const watch = (e: { delta: unknown }) => void deltas.push(e.delta);
  return {
    get state() {
      return state;
    },
    get note() {
      return note;
    },
    deltas,
    /** Dispatch through the bridge; false if it refused. The source and the note are checked. */
    dispatch(tr: Transaction) {
      note = open();
      r.ytext.observe(watch);
      const ok = r.bridge.noteFilter(note, tr, state);
      if (ok) {
        state = state.apply(tr);
        r.bridge.noteApplied(tr);
      }
      r.ytext.unobserve(watch);
      r.check();
      // What the note shows is the note of what is written.
      note = open();
      if (!note.doc.eq(state.doc)) throw new Error('the note is not the projection of its words');
      return ok;
    },
    /** The position just after the words `words` in the note (its end without them). */
    after(words?: string) {
      const text = state.doc.textContent;
      const at = words === undefined ? text.length : text.indexOf(words) + words.length;
      if (at < 0) throw new Error(`no "${words}" in the note`);
      return 1 + at;
    },
  };
}

const PARA = 'A mark.\\footnote{The old note.} Done.\n';

describe('typing in a footnote (P27)', () => {
  test('typing in a note writes only its bytes, and deleting its mark only its \\footnote{…}', () => {
    const r = replica(PARA);
    const ed = noteEditor(r);
    expect(ed.state.doc.textContent).toBe('The old note.');
    // Type " Typed." at the end of the note's words: inside its braces, and nothing else.
    expect(ed.dispatch(ed.state.tr.insertText(' Typed', ed.after('note.')))).toBe(true);
    const at = PARA.indexOf('.}') + 1;
    expect(ed.deltas).toEqual([[{ retain: at }, { insert: ' Typed' }]]);
    expect(r.src).toBe('A mark.\\footnote{The old note. Typed} Done.\n');
    // A word deleted in the middle: only its bytes go.
    const from = ed.after('The');
    expect(ed.dispatch(ed.state.tr.delete(from, from + ' old'.length))).toBe(true);
    expect(r.src).toBe('A mark.\\footnote{The note. Typed} Done.\n');
    expect(ed.deltas[1]).toEqual([{ retain: PARA.indexOf(' old') }, { delete: 4 }]);

    // The mark, selected and deleted in the paragraph: exactly its \footnote{…} goes.
    const mark = markAt(r);
    const seen: unknown[] = [];
    r.ytext.observe((e) => void seen.push(e.delta));
    const tr = r.state.tr.setSelection(NodeSelection.create(r.state.doc, mark)).deleteSelection();
    expect(r.dispatch(tr)).toBe(true);
    r.check();
    expect(r.src).toBe('A mark. Done.\n');
    expect(seen).toEqual([
      [{ retain: 'A mark.'.length }, { delete: '\\footnote{The note. Typed}'.length }],
    ]);
  });

  test('typing at the start of a numbered note goes after its `\\footnote[3]{`', () => {
    const r = replica('A\\footnote[3]{note} b.\n');
    const ed = noteEditor(r);
    expect(ed.dispatch(ed.state.tr.insertText('My ', 1))).toBe(true);
    expect(r.src).toBe('A\\footnote[3]{My note} b.\n');
  });

  test('what is typed is escaped, and a style in the note is typed into', () => {
    const r = replica('A\\footnote{See \\emph{this} now.} b.\n');
    const ed = noteEditor(r);
    expect(ed.dispatch(ed.state.tr.insertText(' {100%}', ed.after('now.')))).toBe(true);
    expect(r.src).toBe('A\\footnote{See \\emph{this} now. \\{100\\%\\}} b.\n');
    // Inside the emphasis, the letter typed takes its style: it goes inside \emph{…}.
    const pos = ed.after('thi');
    const tr = ed.state.tr.insertText('s', pos);
    expect(ed.dispatch(tr)).toBe(true);
    expect(r.src).toBe('A\\footnote{See \\emph{thiss} now. \\{100\\%\\}} b.\n');
  });

  test('a note emptied keeps its braces, and is typed in again', () => {
    const r = replica('A\\footnote{x} b.\n');
    const ed = noteEditor(r);
    expect(ed.dispatch(ed.state.tr.delete(1, 2))).toBe(true);
    expect(r.src).toBe('A\\footnote{} b.\n');
    expect(ed.state.doc.textContent).toBe('');
    expect(ed.dispatch(ed.state.tr.insertText('y', 1))).toBe(true);
    expect(r.src).toBe('A\\footnote{y} b.\n');
  });

  test('a new paragraph in a note, or a paste of two, is refused: the file is as it was', () => {
    const r = replica(PARA);
    const ed = noteEditor(r);
    let refused = 0;
    r.bridge.onReject = () => void refused++;
    expect(ed.dispatch(ed.state.tr.split(ed.after('old')))).toBe(false);
    // "x", a blank line, "y" pasted: two paragraphs.
    const { schema } = ed.state;
    const para = (t: string) => schema.nodes.paragraph.create(null, schema.text(t));
    const two = new Slice(Fragment.from([para('x'), para('y')]), 1, 1);
    expect(ed.dispatch(ed.state.tr.replace(ed.after(), ed.after(), two))).toBe(false);
    expect(refused).toBe(2);
    expect(r.src).toBe(PARA);
  });

  test('a footnote that holds a list, or other block LaTeX, has no note to type in', () => {
    for (const src of [
      'A\\footnote{see \\begin{itemize}\\item x\\end{itemize}} b.\n',
      'A\\footnote{one\n\ntwo} b.\n',
      'A\\footnote{see \\[x\\]} b.\n',
    ]) {
      const r = replica(src);
      expect(r.bridge.note(r.state, markAt(r)), src).toBeNull();
    }
    // A formula, a citation or a word is no footnote.
    const r = replica('A $x$ \\cite{k} b.\n');
    let any = false;
    r.state.doc.descendants((n, pos) => {
      if (n.isInline && r.bridge.note(r.state, pos)) any = true;
    });
    expect(any).toBe(false);
  });

  test('a footnote in a nested list item is typed in, and the item still nests and un-nests', () => {
    const src =
      '\\begin{itemize}\n  \\item One\n  \\begin{itemize}\n    \\item Two\\footnote{Deep.}\n' +
      '  \\end{itemize}\n  \\item Three\n\\end{itemize}\n';
    const r = replica(src);
    const ed = noteEditor(r);
    expect(ed.dispatch(ed.state.tr.insertText(' note', ed.after('Deep')))).toBe(true);
    expect(r.src).toBe(src.replace('Deep.', 'Deep note.'));
    // Shift+Tab on the item with the footnote: only the list's lines move.
    let item = -1;
    r.state.doc.descendants((n, pos) => {
      if (n.type.name === 'list_item' && n.textContent.startsWith('Two')) item = pos;
    });
    r.dispatch(r.state.tr.setSelection(TextSelection.create(r.state.doc, item + 2)));
    const tr = nestItem(r.state, -1)!;
    expect(r.dispatch(tr)).toBe(true);
    r.check();
    expect(r.src).toBe(
      '\\begin{itemize}\n  \\item One\n  \\item Two\\footnote{Deep note.}\n  \\item Three\n\\end{itemize}\n',
    );
  });

  test('random edits in notes change only the bytes inside their braces', () => {
    const bases = [
      'A mark.\\footnote{The old note, see $x$ and \\cite{k}.} Done.\n\nMore\\footnote[2]{Two.} text.\n',
      '\\begin{itemize}\n  \\item a\\footnote{In \\emph{an} item.}\n\\end{itemize}\n',
    ];
    // (A line break is Enter, which splits: refused, above.)
    const typed = ['x', ' ', 'word', '}', '{', '%', '\\', '$', '~', '&', 'é'];
    let changed = 0;
    for (let seed = 0; seed < 200; seed++) {
      const r = rng(9000 + seed);
      const rep = replica(bases[seed % bases.length]);
      for (let step = 0; step < 8; step++) {
        const notes: number[] = [];
        rep.state.doc.descendants((n, pos) => {
          if (rep.bridge.note(rep.state, pos)) notes.push(pos);
        });
        if (!notes.length) break;
        const pos = r.pick(notes);
        const note = rep.bridge.note(rep.state, pos)!;
        const src = rep.src;
        // The note's braces: what is outside them is never touched.
        const atom = String(rep.state.doc.nodeAt(pos)!.attrs.src);
        const start = src.indexOf(atom);
        const pre = atom.indexOf('{') + 1;
        const outside = [src.slice(0, start + pre), src.slice(start + atom.length - 1)];
        const state = EditorState.create({ doc: note.doc });
        const size = note.doc.content.size - 2;
        const a = 1 + r.int(size + 1);
        const b = Math.min(1 + size, a + (r.int(2) ? 0 : r.int(4)));
        const tr = r.int(3)
          ? state.tr.insertText(r.pick(typed), a, b)
          : b > a
            ? state.tr.delete(a, b)
            : state.tr.insertText(r.pick(typed), a);
        if (rep.bridge.noteFilter(note, tr, state)) {
          rep.bridge.noteApplied(tr);
          const after = state.apply(tr).doc;
          const now = rep.src;
          expect(now.startsWith(outside[0]), `seed ${seed} step ${step}`).toBe(true);
          expect(now.endsWith(outside[1]), `seed ${seed} step ${step}`).toBe(true);
          if (now !== src) changed++;
          // The note as written now is the note as typed.
          const again = rep.bridge.note(rep.state, pos);
          expect(again?.doc.eq(after as PMNode), `seed ${seed} step ${step}`).toBe(true);
        }
        rep.check();
      }
    }
    expect(changed).toBeGreaterThan(400);
  });
});
