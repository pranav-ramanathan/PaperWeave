// A float's caption and a simple table's cells as editable words (P29a): each is typed in a
// document of its own, as a footnote's note is (P27), and each edit is a splice of that part's
// bytes only: inside the caption's braces, or of a cell's own words, never its `&` or `\\`. The
// float stays one block of the page, as it was.
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { rng } from '../../latex/src/testutil.ts';
import type { Note } from './bridge.ts';
import { replica, type Replica } from './harness.ts';
import type { FloatPart } from './project.ts';

/** Where the float block (figure or table) is in the visual document. */
const floatAt = (r: Replica) => {
  let at = -1;
  r.state.doc.forEach((n, pos) => {
    if (at < 0 && n.type.name === 'raw_block' && /^\\begin\{(figure|table)/.test(n.attrs.src))
      at = pos;
  });
  if (at < 0) throw new Error('no float');
  return at;
};

/** A part's own editor, headless: what the page's caption or cell editor does with a transaction. */
function partEditor(r: Replica, which: FloatPart) {
  const open = () => {
    const part = r.bridge.floatPart(r.state, floatAt(r), which);
    if (!part) throw new Error('not a part');
    return part;
  };
  let part: Note = open();
  let state = EditorState.create({ doc: part.doc });
  const deltas: unknown[] = [];
  const watch = (e: { delta: unknown }) => void deltas.push(e.delta);
  return {
    get state() {
      return state;
    },
    deltas,
    /** Dispatch through the bridge; false if it refused. The source and the part are checked. */
    dispatch(tr: Transaction) {
      part = open();
      r.ytext.observe(watch);
      const ok = r.bridge.noteFilter(part, tr, state);
      if (ok) {
        state = state.apply(tr);
        r.bridge.noteApplied(tr);
      }
      r.ytext.unobserve(watch);
      r.check();
      // What the part shows is the part of what is written.
      part = open();
      if (!part.doc.eq(state.doc)) throw new Error('the part is not the projection of its words');
      return ok;
    },
    /** The position just after the words `words` in the part (its end without them). */
    after(words?: string) {
      const text = state.doc.textContent;
      const at = words === undefined ? text.length : text.indexOf(words) + words.length;
      if (at < 0) throw new Error(`no "${words}" in the part`);
      return 1 + at;
    },
  };
}

const FIGURE =
  'Before.\n\n\\begin{figure}[t]\n  \\centering\n  \\includegraphics{cat.png}\n' +
  '  \\caption{A small cat.}\n  \\label{fig:cat}\n\\end{figure}\n\nAfter.\n';

const TABLE =
  '\\begin{table}\n  \\caption{Results, \\emph{all} runs.}\n  \\begin{tabular}{lr}\n    \\toprule\n' +
  '    Name & Value \\\\\n    \\midrule\n    alpha &  \\\\\n    beta & 2 \\\\\n    \\bottomrule\n' +
  '  \\end{tabular}\n\\end{table}\n';

describe('typing in a caption (P29a)', () => {
  test('typing in a caption writes only bytes inside its braces', () => {
    const r = replica(FIGURE);
    const ed = partEditor(r, 'caption');
    expect(ed.state.doc.textContent).toBe('A small cat.');
    expect(ed.dispatch(ed.state.tr.insertText(' asleep', ed.after('cat')))).toBe(true);
    expect(ed.deltas).toEqual([[{ retain: FIGURE.indexOf('.}') }, { insert: ' asleep' }]]);
    expect(r.src).toBe(FIGURE.replace('A small cat.', 'A small cat asleep.'));
    // A word deleted: only its bytes go.
    const from = ed.after('A');
    expect(ed.dispatch(ed.state.tr.delete(from, from + ' small'.length))).toBe(true);
    expect(ed.deltas[1]).toEqual([{ retain: FIGURE.indexOf(' small') }, { delete: 6 }]);
    expect(r.src).toBe(FIGURE.replace('A small cat.', 'A cat asleep.'));
    // The float is still one block of the page, its LaTeX the file's.
    const node = r.state.doc.nodeAt(floatAt(r))!;
    expect(node.type.name).toBe('raw_block');
    expect(r.src).toContain(node.attrs.src);
  });

  test('what is typed is escaped, and a style in the caption is typed into', () => {
    const r = replica(TABLE);
    const ed = partEditor(r, 'caption');
    expect(ed.dispatch(ed.state.tr.insertText(' 50% & {more}', ed.after('runs.')))).toBe(true);
    expect(r.src).toContain('\\caption{Results, \\emph{all} runs. 50\\% \\& \\{more\\}}');
    expect(ed.dispatch(ed.state.tr.insertText('l', ed.after('al')))).toBe(true);
    expect(r.src).toContain('\\caption{Results, \\emph{alll} runs.');
  });

  test('a caption emptied keeps its braces, and is typed in again', () => {
    const r = replica(FIGURE);
    const ed = partEditor(r, 'caption');
    expect(ed.dispatch(ed.state.tr.delete(1, ed.after()))).toBe(true);
    expect(r.src).toBe(FIGURE.replace('A small cat.', ''));
    expect(ed.dispatch(ed.state.tr.insertText('New.', 1))).toBe(true);
    expect(r.src).toBe(FIGURE.replace('A small cat.', 'New.'));
  });

  test('a new paragraph in a caption is refused: the file is as it was', () => {
    const r = replica(FIGURE);
    const ed = partEditor(r, 'caption');
    let refused = 0;
    r.bridge.onReject = () => void refused++;
    expect(ed.dispatch(ed.state.tr.split(ed.after('small')))).toBe(false);
    expect(refused).toBe(1);
    expect(r.src).toBe(FIGURE);
  });

  test('inline maths in a caption is a formula of its own, whatever its delimiters', () => {
    // A caption that ends in a formula with a minus sign, as ICML's template has them: each is
    // one math atom with its LaTeX, drawn as a formula (float.ts), not as words or as raw LaTeX.
    for (const math of ['$E=-9$', '\\(E=-9\\)', '$-2h+1$']) {
      const r = replica(FIGURE.replace('A small cat.', `So the fold has energy ${math}.`));
      const ed = partEditor(r, 'caption');
      const kinds: string[] = [];
      ed.state.doc.descendants((n) => void (n.isInline && kinds.push(n.type.name)));
      expect(kinds, math).toEqual(['text', 'math_inline', 'text']);
      const atom = ed.state.doc.firstChild!.child(1);
      expect(atom.attrs.src).toBe(math);
      expect(ed.state.doc.textContent).toBe('So the fold has energy .');
      // Typed in at its end (past the atom), only the caption's bytes change; the formula is kept.
      expect(ed.dispatch(ed.state.tr.insertText(' Low.', ed.state.doc.content.size - 1))).toBe(
        true,
      );
      expect(r.src).toContain(`\\caption{So the fold has energy ${math}. Low.}`);
    }
  });

  test('a caption that is not running text, or a block that is no float, has none to type in', () => {
    for (const src of [
      '\\begin{figure}\\caption{one\n\ntwo}\\end{figure}\n',
      '\\begin{figure}\\caption{see \\[x\\]}\\end{figure}\n',
      '\\begin{figure}\\includegraphics{a}\\end{figure}\n',
    ]) {
      const r = replica(src);
      expect(r.bridge.floatPart(r.state, 0, 'caption'), src).toBeNull();
    }
    const r = replica('\\begin{center}x\\end{center}\n\n\\begin{tabular}{l}a\\end{tabular}\n');
    r.state.doc.forEach((_, pos) => {
      expect(r.bridge.floatPart(r.state, pos, 'caption')).toBeNull();
      expect(r.bridge.floatPart(r.state, pos, { row: 0, column: 0 })).toBeNull();
    });
  });
});

describe('typing in a table cell (P29a)', () => {
  test("typing in a cell writes only that cell's bytes, never its `&` or `\\\\`", () => {
    const r = replica(TABLE);
    // A cell's words take the spaces after them on their line, as a paragraph's do.
    const ed = partEditor(r, { row: 2, column: 0 });
    expect(ed.state.doc.textContent).toBe('beta ');
    expect(ed.dispatch(ed.state.tr.insertText(' run', ed.after('beta')))).toBe(true);
    expect(ed.deltas).toEqual([[{ retain: TABLE.indexOf('beta') + 4 }, { insert: ' run' }]]);
    expect(r.src).toBe(TABLE.replace('beta & 2', 'beta run & 2'));
    // An `&` typed is the sign, not a new cell; a space typed at the end stays where it is typed.
    const last = partEditor(r, { row: 2, column: 1 });
    expect(last.dispatch(last.state.tr.insertText(' &', last.after('2')))).toBe(true);
    expect(last.dispatch(last.state.tr.insertText(' ', last.after('&')))).toBe(true);
    expect(last.dispatch(last.state.tr.insertText('3', last.after('& ')))).toBe(true);
    expect(r.src).toBe(TABLE.replace('beta & 2 \\\\', 'beta run & 2 \\& 3 \\\\'));
    expect(last.state.doc.textContent).toBe('2 & 3 ');
  });

  test('an empty cell is typed into after the space after its `&`', () => {
    const r = replica(TABLE);
    const ed = partEditor(r, { row: 1, column: 1 });
    expect(ed.state.doc.textContent).toBe(' ');
    expect(ed.dispatch(ed.state.tr.insertText('1', 1))).toBe(true);
    expect(r.src).toBe(TABLE.replace('alpha &  \\\\', 'alpha & 1 \\\\'));
    // And emptied again: its separators stay.
    expect(ed.dispatch(ed.state.tr.delete(1, 2))).toBe(true);
    expect(r.src).toBe(TABLE);
    const first = partEditor(r, { row: 0, column: 0 });
    expect(first.dispatch(first.state.tr.delete(1, first.after('Name')))).toBe(true);
    expect(r.src).toBe(TABLE.replace('    Name & Value', '     & Value'));
  });

  test('what a cell would not show as typed is refused: a space before its words', () => {
    const r = replica(TABLE);
    let refused = 0;
    r.bridge.onReject = () => void refused++;
    const ed = partEditor(r, { row: 2, column: 1 });
    expect(ed.dispatch(ed.state.tr.insertText(' ', 1))).toBe(false);
    // A `*` or `[` at the start of a row would be read by the `\\` before it: it is written with
    // a `{}` before it, which the cell would show, so it is refused there. After an `&` it is the
    // character.
    const first = partEditor(r, { row: 2, column: 0 });
    expect(first.dispatch(first.state.tr.insertText('*', 1))).toBe(false);
    expect(first.dispatch(first.state.tr.insertText('[', 1))).toBe(false);
    expect(refused).toBe(3);
    expect(r.src).toBe(TABLE);
    expect(ed.dispatch(ed.state.tr.insertText('*[', 1))).toBe(true);
    expect(r.src).toBe(TABLE.replace('beta & 2', 'beta & *[2'));
  });

  test('a table that is not a plain grid has no cells; its caption is still typed in', () => {
    const src =
      '\\begin{table}\n\\caption{T.}\n\\begin{tabular}{ll}\n\\multicolumn{2}{c}{a} \\\\\nb & c \\\\\n' +
      '\\end{tabular}\n\\end{table}\n';
    const r = replica(src);
    expect(r.bridge.floatPart(r.state, 0, { row: 1, column: 0 })).toBeNull();
    const ed = partEditor(r, 'caption');
    expect(ed.dispatch(ed.state.tr.insertText('Ok ', 1))).toBe(true);
    expect(r.src).toBe(src.replace('{T.}', '{Ok T.}'));
  });

  test('random edits in captions and cells change only the bytes of that part', () => {
    const typed = ['x', ' ', 'word', '}', '{', '%', '\\', '$', '~', '&', 'é', '\\\\'];
    let changed = 0;
    for (let seed = 0; seed < 200; seed++) {
      const r = rng(12_000 + seed);
      const rep = replica(seed % 2 ? TABLE : FIGURE);
      for (let step = 0; step < 8; step++) {
        const pos = floatAt(rep);
        const body = rep.bridge.model.blocks.find(
          (b) => b.body.text === rep.state.doc.nodeAt(pos)!.attrs.src,
        )!;
        if (body.body.kind !== 'raw') throw new Error('not raw');
        const parts: FloatPart[] = [
          ...(body.body.caption ? ['caption' as const] : []),
          ...(body.body.cells ?? []).flatMap((row, i) =>
            row.map((_, j) => ({ row: i, column: j })),
          ),
        ];
        if (!parts.length) break;
        const which = r.pick(parts);
        const part = rep.bridge.floatPart(rep.state, pos, which)!;
        const pieces =
          which === 'caption' ? body.body.caption! : body.body.cells![which.row][which.column];
        // What is outside the part's own bytes is never touched.
        const src = rep.src;
        const lo = body.start + pieces[0].e;
        const hi = body.start + pieces[pieces.length - 1].s;
        const outside = [src.slice(0, lo), src.slice(hi)];
        const state = EditorState.create({ doc: part.doc });
        const size = part.doc.content.size - 2;
        const a = 1 + r.int(size + 1);
        const b = Math.min(1 + size, a + (r.int(2) ? 0 : r.int(4)));
        const tr = r.int(3)
          ? state.tr.insertText(r.pick(typed), a, b)
          : b > a
            ? state.tr.delete(a, b)
            : state.tr.insertText(r.pick(typed), a);
        if (rep.bridge.noteFilter(part, tr, state)) {
          rep.bridge.noteApplied(tr);
          const after = state.apply(tr).doc;
          const now = rep.src;
          expect(now.startsWith(outside[0]), `seed ${seed} step ${step}`).toBe(true);
          expect(now.endsWith(outside[1]), `seed ${seed} step ${step}`).toBe(true);
          if (now !== src) changed++;
          // The part as written now is the part as typed.
          const again = rep.bridge.floatPart(rep.state, pos, which);
          expect(again?.doc.eq(after as PMNode), `seed ${seed} step ${step}`).toBe(true);
        }
        rep.check();
      }
    }
    expect(changed).toBeGreaterThan(1000);
  });
});
