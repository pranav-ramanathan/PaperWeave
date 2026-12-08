// A paper's title, authors and keywords as editable words (P20a): each field is typed in a
// document of its own, as a caption is (P29a), and each edit is a splice of that field's words
// only, inside its braces. The block that holds it (the preamble, the command's own line,
// `\twocolumn[…]`) stays one block of the page, as it was; an author written in a class's own
// markup has no words to type in.
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { rng } from '../../latex/src/testutil.ts';
import type { Note } from './bridge.ts';
import { fixtures, replica, type Replica } from './harness.ts';

/** Where the raw block labelled `label` is in the visual document. */
const blockAt = (r: Replica, label: string) => {
  let at = -1;
  r.state.doc.forEach((n, pos) => {
    if (at < 0 && n.type.name === 'raw_block' && n.attrs.label === label) at = pos;
  });
  if (at < 0) throw new Error(`no ${label} block`);
  return at;
};

/** A field's own editor, headless: what the page's title editor does with a transaction. */
function fieldEditor(r: Replica, label: string, field: number) {
  const open = () => {
    const part = r.bridge.titlePart(r.state, blockAt(r, label), field);
    if (!part) throw new Error('not a field with words');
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
    /** The field as shown, each atom as `|`. */
    get text() {
      return state.doc.textBetween(0, state.doc.content.size, undefined, '|');
    },
    /** Dispatch through the bridge; false if it refused. The source and the field are checked. */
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
      part = open();
      if (!part.doc.eq(state.doc)) throw new Error('the field is not the projection of its words');
      return ok;
    },
    /**
     * The position just after the words `words` in the field (its end without them). An atom (a
     * `\\and`, a line break) is one position: it is `|` here.
     */
    after(words?: string) {
      const text = this.text;
      const at = words === undefined ? text.length : text.indexOf(words) + words.length;
      if (at < 0) throw new Error(`no "${words}" in the field`);
      return 1 + at;
    },
  };
}

const ARTICLE = fixtures['article-basic/main.tex'];
const AMS = fixtures['ams-multifile/main.tex'];
const IEEE = fixtures['ieee-multifile/main.tex'];
const ICML =
  '\\documentclass{article}\n\\usepackage{icml2025}\n\\begin{document}\n\n\\twocolumn[\n' +
  '\\icmltitle{Submission and Formatting Instructions}\n\n\\begin{icmlauthorlist}\n' +
  '\\icmlauthor{Firstname1 Lastname1}{equal,yyy}\n\\end{icmlauthorlist}\n\n\\vskip 0.3in\n]\n\n' +
  'Body text.\n\\end{document}\n';

describe('typing in the title, an author or the keywords (P20a)', () => {
  test('typing in a title in the preamble writes only bytes inside its braces', () => {
    const r = replica(ARTICLE);
    const ed = fieldEditor(r, 'preamble', 0);
    expect(ed.state.doc.textContent).toBe('A Small Study of Merge Latency');
    expect(ed.dispatch(ed.state.tr.insertText(' and Loss', ed.after('Latency')))).toBe(true);
    expect(ed.deltas).toEqual([
      [{ retain: ARTICLE.indexOf('Latency}') + 7 }, { insert: ' and Loss' }],
    ]);
    expect(r.src).toBe(ARTICLE.replace('Merge Latency}', 'Merge Latency and Loss}'));
    // A word deleted: only its bytes go.
    const from = ed.after('A');
    expect(ed.dispatch(ed.state.tr.delete(from, from + ' Small'.length))).toBe(true);
    expect(r.src).toBe(
      ARTICLE.replace('A Small Study', 'A Study').replace('Latency}', 'Latency and Loss}'),
    );
    // The preamble is still one block of the page, its LaTeX the file's.
    const node = r.state.doc.nodeAt(blockAt(r, 'preamble'))!;
    expect(node.type.name).toBe('raw_block');
    expect(r.src.startsWith(node.attrs.src)).toBe(true);
  });

  test('what is typed is escaped; an emptied title keeps its braces', () => {
    const r = replica(AMS);
    const ed = fieldEditor(r, 'preamble', 0);
    expect(ed.dispatch(ed.state.tr.insertText(' 50% & {more}', ed.after()))).toBe(true);
    expect(r.src).toContain('\\title{Convergence of Splice Sequences 50\\% \\& \\{more\\}}');
    expect(ed.dispatch(ed.state.tr.delete(1, ed.after()))).toBe(true);
    expect(r.src).toBe(AMS.replace('Convergence of Splice Sequences', ''));
    expect(ed.dispatch(ed.state.tr.insertText('New', 1))).toBe(true);
    expect(r.src).toBe(AMS.replace('Convergence of Splice Sequences', 'New'));
  });

  test('an author between `\\and`s is typed in; the `\\and` stays as it is', () => {
    const r = replica(ARTICLE);
    const ed = fieldEditor(r, 'preamble', 1);
    // The `\and` is one atom between the names.
    expect(ed.text).toBe('A. Researcher | B. Colleague');
    expect(ed.dispatch(ed.state.tr.insertText(' Jr.', ed.after('A. Researcher')))).toBe(true);
    expect(r.src).toContain('\\author{A. Researcher Jr. \\and B. Colleague}');
    // Keywords are typed in the same way (amsart).
    const ams = replica(AMS);
    const kw = fieldEditor(ams, 'preamble', 2);
    expect(kw.state.doc.textContent).toBe('splices, convergence');
    expect(kw.dispatch(kw.state.tr.insertText(', order', kw.after()))).toBe(true);
    expect(ams.src).toContain('\\keywords{splices, convergence, order}');
  });

  test('a title on its own line, and an ICML title, are typed in; their blocks stay', () => {
    const r = replica(IEEE);
    const ed = fieldEditor(r, 'title', 0);
    // The title's line break is an atom of its words.
    expect(ed.text).toBe('Byte-Preserving Visual Editing|of Structured Source');
    expect(ed.dispatch(ed.state.tr.insertText(' Code', ed.after('Structured')))).toBe(true);
    expect(r.src).toBe(IEEE.replace('Structured Source}', 'Structured Code Source}'));
    const icml = replica(ICML);
    const t = fieldEditor(icml, 'twocolumn', 0);
    expect(t.dispatch(t.state.tr.insertText('New ', 1))).toBe(true);
    expect(icml.src).toBe(ICML.replace('{Submission', '{New Submission'));
    expect(icml.state.doc.nodeAt(blockAt(icml, 'twocolumn'))!.type.name).toBe('raw_block');
  });

  test("a new paragraph in a title is refused, and so is an author's own markup", () => {
    const r = replica(ARTICLE);
    const ed = fieldEditor(r, 'preamble', 0);
    let refused = 0;
    r.bridge.onReject = () => void refused++;
    expect(ed.dispatch(ed.state.tr.split(ed.after('Small')))).toBe(false);
    expect(refused).toBe(1);
    expect(r.src).toBe(ARTICLE);
    // IEEE's `\IEEEauthorblockN` and ICML's `\icmlauthor` are one raw piece: no words to type in.
    const ieee = replica(IEEE);
    expect(ieee.bridge.titlePart(ieee.state, blockAt(ieee, 'author'), 0)).toBeNull();
    const icml = replica(ICML);
    expect(icml.bridge.titlePart(icml.state, blockAt(icml, 'twocolumn'), 1)).toBeNull();
    // Nor has a field that is not there, or a block that holds none.
    expect(ieee.bridge.titlePart(ieee.state, blockAt(ieee, 'title'), 1)).toBeNull();
    expect(ieee.bridge.titlePart(ieee.state, blockAt(ieee, 'maketitle'), 0)).toBeNull();
  });

  test('random edits in titles, authors and keywords change only the bytes of that field', () => {
    const typed = ['x', ' ', 'word', '}', '{', '%', '\\', '$', '~', '&', 'é', '\\\\', '\n'];
    const bases: [string, string][] = [
      [ARTICLE, 'preamble'],
      [AMS, 'preamble'],
      [IEEE, 'title'],
      [ICML, 'twocolumn'],
    ];
    let changed = 0;
    for (let seed = 0; seed < 200; seed++) {
      const r = rng(16_000 + seed);
      const [base, label] = bases[seed % 4];
      const rep = replica(base);
      for (let step = 0; step < 8; step++) {
        const pos = blockAt(rep, label);
        const block = rep.bridge.model.blocks.find(
          (b) => b.body.text === rep.state.doc.nodeAt(pos)!.attrs.src,
        )!;
        if (block.body.kind !== 'raw') throw new Error('not raw');
        const fields = (block.body.front ?? []).flatMap((f, k) => (f.pieces ? [k] : []));
        if (!fields.length) break;
        const which = r.pick(fields);
        const part = rep.bridge.titlePart(rep.state, pos, which)!;
        const pieces = block.body.front![which].pieces!;
        // What is outside the field's own words is never touched.
        const src = rep.src;
        const lo = block.start + pieces[0].e;
        const hi = block.start + pieces[pieces.length - 1].s;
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
          // The field as written now is the field as typed.
          const again = rep.bridge.titlePart(rep.state, pos, which);
          expect(again?.doc.eq(after as PMNode), `seed ${seed} step ${step}`).toBe(true);
        }
        rep.check();
      }
    }
    expect(changed).toBeGreaterThan(1000);
  });
});
