// Nested lists and item labels in the visual editor (P28): Tab and Shift+Tab move an item one
// level in or out, as a splice of only the `\begin` and `\end` lines that change, and a custom
// `\item[label]` keeps its bytes through every edit in its item.
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, test } from 'vitest';
import { rng } from '../../latex/src/testutil.ts';
import { fixtures, replica, textblocks, type Replica } from './harness.ts';
import { nestItem } from './translate.ts';

/** The position of the start of the list item whose text starts with `words`. */
const itemStart = (r: Replica, words: string) => {
  const tb = textblocks(r).find(
    (t) => !t.para && r.state.doc.textBetween(t.start, t.start + t.size).startsWith(words),
  );
  if (!tb) throw new Error(`no item "${words}"`);
  return tb.start;
};

/**
 * Tab (1) or Shift+Tab (-1) with the caret in the item that starts with `words`, through the
 * bridge. What the shared text was told, as Yjs deltas, and whether the editor took it.
 */
function nest(r: Replica, words: string, by: 1 | -1) {
  r.select(itemStart(r, words) + 1);
  const deltas: unknown[] = [];
  const watch = (e: { delta: unknown }) => void deltas.push(e.delta);
  r.ytext.observe(watch);
  const tr = nestItem(r.state, by);
  const accepted = !!tr && r.dispatch(tr);
  r.ytext.unobserve(watch);
  r.check();
  return { accepted, deltas };
}

const depths = (r: Replica) => {
  const out: number[] = [];
  r.state.doc.descendants((n) => void (n.type.name === 'list_item' && out.push(n.attrs.depth)));
  return out;
};

const FLAT = '\\begin{itemize}\n  \\item One\n  \\item Two\n  \\item Three\n\\end{itemize}\n';
const NESTED =
  '\\begin{itemize}\n  \\item One\n  \\begin{itemize}\n    \\item Two\n  \\end{itemize}\n  \\item Three\n\\end{itemize}\n';

describe('Tab and Shift+Tab on a list item (P28)', () => {
  test('Tab nests an item under the one before: two lines go in, nothing else changes', () => {
    const r = replica(FLAT);
    const { accepted, deltas } = nest(r, 'Two', 1);
    expect(accepted).toBe(true);
    expect(r.src).toBe(NESTED);
    // One splice: the \begin before the item's \item, the \end after its text. Every other byte
    // is retained.
    const at = FLAT.indexOf('\\item Two');
    expect(deltas).toEqual([
      [
        { retain: at },
        { insert: '\\begin{itemize}\n    ' },
        { retain: '\\item Two'.length },
        { insert: '\n  \\end{itemize}' },
      ],
    ]);
    expect(depths(r)).toEqual([0, 1, 0]);
    // The caret stays in the item's text.
    expect(r.state.selection.$from.parent.textContent).toBe('Two');
  });

  test('Shift+Tab takes the item out again, byte for byte', () => {
    const r = replica(NESTED);
    const { accepted, deltas } = nest(r, 'Two', -1);
    expect(accepted).toBe(true);
    expect(r.src).toBe(FLAT);
    const at = NESTED.indexOf('\\begin{itemize}\n    \\item Two');
    expect(deltas).toEqual([
      [
        { retain: at },
        { delete: '\\begin{itemize}\n    '.length },
        { retain: '\\item Two'.length },
        { delete: '\n  \\end{itemize}'.length },
      ],
    ]);
    expect(depths(r)).toEqual([0, 0, 0]);
  });

  test('Tab joins the list the item before already has; Shift+Tab leaves it again', () => {
    const r = replica(NESTED);
    expect(nest(r, 'Three', 1).accepted).toBe(true);
    // The \end line of Two's list moves to after Three; Three's own line is as it was.
    expect(r.src).toBe(
      '\\begin{itemize}\n  \\item One\n  \\begin{itemize}\n    \\item Two\n  \\item Three\n  \\end{itemize}\n\\end{itemize}\n',
    );
    expect(depths(r)).toEqual([0, 1, 1]);
    expect(nest(r, 'Three', -1).accepted).toBe(true);
    expect(r.src).toBe(NESTED);
  });

  test('Shift+Tab on the first of several nested items: the rest become its own list', () => {
    const src =
      '\\begin{enumerate}\n  \\item Remove spikes:\n    \\begin{itemize}[noitemsep]\n      \\item values;\n' +
      '      \\item steps.\n    \\end{itemize}\n  \\item Fit.\n\\end{enumerate}\n';
    const r = replica(src);
    expect(nest(r, 'values', -1).accepted).toBe(true);
    // The list's \begin line, with its option, moves from before the item to after it.
    expect(r.src).toBe(
      '\\begin{enumerate}\n  \\item Remove spikes:\n    \\item values;\n    \\begin{itemize}[noitemsep]\n' +
        '      \\item steps.\n    \\end{itemize}\n  \\item Fit.\n\\end{enumerate}\n',
    );
    expect(depths(r)).toEqual([0, 0, 1, 0]);
    // The middle of three: the list ends before it and opens again after it.
    const three =
      '\\begin{itemize}\n\\item a\n  \\begin{itemize}\n  \\item b\n  \\item c\n  \\item d\n  \\end{itemize}\n\\end{itemize}\n';
    const t = replica(three);
    expect(nest(t, 'c', -1).accepted).toBe(true);
    expect(t.src).toBe(
      '\\begin{itemize}\n\\item a\n  \\begin{itemize}\n  \\item b\n  \\end{itemize}\n  \\item c\n' +
        '  \\begin{itemize}\n  \\item d\n  \\end{itemize}\n\\end{itemize}\n',
    );
    expect(depths(t)).toEqual([0, 1, 0, 1]);
  });

  test('an item moves with the items under it', () => {
    const src =
      '\\begin{itemize}\n  \\item One\n  \\item Two\n  \\begin{enumerate}\n    \\item Sub\n  \\end{enumerate}\n  \\item Three\n\\end{itemize}\n';
    const r = replica(src);
    expect(nest(r, 'Two', 1).accepted).toBe(true);
    expect(r.src).toBe(
      '\\begin{itemize}\n  \\item One\n  \\begin{itemize}\n    \\item Two\n  \\begin{enumerate}\n    \\item Sub\n' +
        '  \\end{enumerate}\n  \\end{itemize}\n  \\item Three\n\\end{itemize}\n',
    );
    expect(depths(r)).toEqual([0, 1, 2, 0]);
    expect(nest(r, 'Two', -1).accepted).toBe(true);
    expect(r.src).toBe(src);
  });

  test('nothing to go under, not nested, or too deep: no change', () => {
    const r = replica(FLAT);
    r.select(itemStart(r, 'One') + 1);
    // The first item of a list has no item before it to go under.
    expect(nestItem(r.state, 1)).toBeNull();
    expect(nestItem(r.state, -1)).toBeNull();
    // LaTeX lists stop at four levels.
    const deep =
      '\\begin{itemize}\n\\item a\n\\begin{itemize}\n\\item b\n\\begin{itemize}\n\\item c\n' +
      '\\begin{itemize}\n\\item d\n\\item e\n\\end{itemize}\n\\end{itemize}\n\\end{itemize}\n\\end{itemize}\n';
    const d = replica(deep);
    let refused = 0;
    d.bridge.onReject = () => refused++;
    expect(nest(d, 'e', 1).accepted).toBe(false);
    expect(refused).toBe(1);
    expect(d.src).toBe(deep);
  });

  test('in every fixture, Tab and then Shift+Tab on any item give back every byte', () => {
    let moved = 0;
    for (const [path, src] of Object.entries(fixtures)) {
      const probe = replica(src);
      const words: string[] = [];
      probe.state.doc.descendants((n) => {
        if (n.type.name === 'list_item' && n.textContent) words.push(n.textContent);
      });
      for (const w of words) {
        const r = replica(src);
        if (!nest(r, w, 1).accepted) continue;
        expect(nest(r, w, -1).accepted, `${path}: ${w}`).toBe(true);
        expect(r.src, `${path}: ${w}`).toBe(src);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(5);
  });
});

test('random Tab and Shift+Tab on random nested lists: each is taken whole or not at all', () => {
  const envs = ['itemize', 'enumerate', 'description'];
  const tree = (r: ReturnType<typeof rng>, depth: number): string => {
    const env = r.pick(envs);
    const pad = (k: number) => '\n' + ' '.repeat(r.int(2) * 2 * k);
    let out = `\\begin{${env}}${r.int(4) ? '' : '[noitemsep]'}`;
    for (let k = 1 + r.int(3); k > 0; k--) {
      out += `${pad(depth + 1)}\\item${r.int(3) ? ' ' : '[L] '}w${r.int(100)}`;
      if (depth < 3 && !r.int(3)) out += pad(depth + 1) + tree(r, depth + 1);
    }
    return `${out}${pad(depth)}\\end{${env}}`;
  };
  let taken = 0;
  for (let seed = 0; seed < 300; seed++) {
    const r = rng(seed);
    const rep = replica(`Text.\n\n${tree(r, 0)}\n\nMore.\n`);
    for (let step = 0; step < 12; step++) {
      const its = textblocks(rep).filter((t) => !t.para);
      if (!its.length) break;
      rep.select(r.pick(its).start);
      const tr = nestItem(rep.state, r.int(2) ? 1 : -1);
      if (!tr) continue;
      const before = rep.src;
      const want = (() => {
        const out: number[] = [];
        tr.doc.descendants((n) => void (n.type.name === 'list_item' && out.push(n.attrs.depth)));
        return out;
      })();
      const ok = rep.dispatch(tr);
      try {
        rep.check();
        // Taken: the items are at the depths asked for, with their words as they were.
        if (ok) taken++;
        if (ok) expect(depths(rep)).toEqual(want);
        else expect(rep.src).toBe(before);
        expect(rep.src.replace(/\\(begin|end)\{\w+\}(\[noitemsep\])?|\s/g, '')).toBe(
          before.replace(/\\(begin|end)\{\w+\}(\[noitemsep\])?|\s/g, ''),
        );
      } catch (err) {
        throw new Error(`seed ${seed} step ${step}: ${(err as Error).message}\n${before}`, {
          cause: err,
        });
      }
    }
  }
  expect(taken).toBeGreaterThan(300);
});

describe('edits that would split a nested list are refused (P28)', () => {
  test('Backspace at the start of a nested list joins nothing', () => {
    const r = replica(NESTED);
    const at = itemStart(r, 'Two');
    expect(r.dispatch(r.state.tr.join(at - 1))).toBe(false);
    expect(r.src).toBe(NESTED);
  });

  test('a selection from an item into a deeper or shallower one is not deleted', () => {
    const r = replica(NESTED);
    const from = itemStart(r, 'One') + 1;
    const to = itemStart(r, 'Two') + 1;
    r.select(from, to);
    expect(r.dispatch(r.state.tr.deleteSelection())).toBe(false);
    expect(r.src).toBe(NESTED);
    // From One to Three, the nested list between goes whole.
    const t = replica(NESTED);
    t.select(itemStart(t, 'One') + 3, itemStart(t, 'Three'));
    expect(t.dispatch(t.state.tr.deleteSelection())).toBe(true);
    t.check();
    expect(t.src).toBe('\\begin{itemize}\n  \\item OneThree\n\\end{itemize}\n');
  });

  test('Enter at the end of a nested item opens an item in the nested list', () => {
    const r = replica(NESTED);
    const at = itemStart(r, 'Two') + 3;
    const tr = r.state.tr.split(at, 1, [{ type: r.state.schema.nodes.list_item }]);
    expect(r.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2))))).toBe(true);
    r.check();
    expect(r.src).toBe(NESTED.replace('Two', 'Two\n    \\item '));
    expect(depths(r)).toEqual([0, 1, 1, 0]);
  });
});

describe('a custom \\item[label] (P28)', () => {
  const DESC =
    '\\begin{description}\n  \\item[North] A pier gauge.\n  \\item[{Middle [B]}] A float.\n  \\item[South] New.\n\\end{description}\n';

  test('is a label on the item, not text, and keeps its bytes through typing, Enter and Tab', () => {
    const r = replica(DESC);
    const labels: (string | null)[] = [];
    r.state.doc.descendants(
      (n) => void (n.type.name === 'list_item' && labels.push(n.attrs.label)),
    );
    expect(labels).toEqual(['North', '{Middle [B]}', 'South']);
    expect(r.state.doc.textContent).toBe('A pier gauge.A float.New.');
    // Typed at the very start of the item's text: after the label, never inside it.
    const start = itemStart(r, 'A float');
    expect(r.dispatch(r.state.tr.insertText('X', start))).toBe(true);
    r.check();
    expect(r.src).toBe(DESC.replace('] A float', '] XA float'));
    // Enter at the start of the first item: the new item goes above it, its label stays.
    const first = itemStart(r, 'A pier');
    const tr = r.state.tr.split(first);
    expect(r.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(first + 2))))).toBe(true);
    r.check();
    expect(r.src).toBe(
      DESC.replace('] A float', '] XA float').replace(
        '  \\item[North]',
        '  \\item \n  \\item[North]',
      ),
    );
    // Backspace takes the empty item away again, and the label with it stays.
    expect(r.dispatch(r.state.tr.join(first + 1))).toBe(true);
    r.check();
    expect(r.src).toBe(DESC.replace('] A float', '] XA float'));
    // Tab and Shift+Tab move the labelled item with its label.
    expect(nest(r, 'XA float', 1).accepted).toBe(true);
    expect(r.src).toBe(
      DESC.replace(
        '  \\item[{Middle [B]}] A float.',
        '  \\begin{description}\n    \\item[{Middle [B]}] XA float.\n  \\end{description}',
      ),
    );
    expect(nest(r, 'XA float', -1).accepted).toBe(true);
    expect(r.src).toBe(DESC.replace('] A float', '] XA float'));
  });
});
