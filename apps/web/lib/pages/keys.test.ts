// The keys of the Pages view (keys.ts, P24) over a layout of two columns a page, which the app
// does not draw yet (one column until P15b): Up and Down across the gutter and from a page's
// last column to the next page's first, a box met on the way, Mod+Alt by page, Home and End on
// the line as shown, Mod+Home and Mod+End. The view is a stand-in: every letter is 10 px wide.
import type { Node as PMNode } from '@tiptap/pm/model';
import { schema } from '@paperweave/bridge';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { expect, test, vi } from 'vitest';
import { replica } from '../../../../packages/bridge/src/harness';
import { type KeyLayout, pagesKeys, type Row } from './keys';
import { BOX, check, doc, name, P0, P2, P3 } from './keys.fixture';
import type { Line } from './lines';
import { caretClick, keepSide } from './selection';
import { ARTICLE, type Frame } from './sheets';
import { target } from './slices';

const f: Frame = { ...ARTICLE, cols: 2, colW: 100, colGap: 20, x: 50, y: 40, pageH: 400, gap: 20 };
const W = 10;

// Three lines of ten places: "aaaaaaaaa " "bbbbbbbbb " "ccccccccc".
const LINES: Line[] = [0, 10, 20].map((from, i) => ({
  from,
  to: i < 2 ? from + 10 : 29,
  trail: i < 2 ? 1 : 0,
  hyphen: false,
  space: 0,
  natural: 90,
}));
const STARTS = [0, 31, 32, 63];

// Where each row is shown: [slice, y]. Slice k is page k >> 1, column k & 1.
//   page 1:  column 1: b0 r0-r2        column 2: the box, b2 r0-r1
//   page 2:  column 1: b2 r2, b3 r0    column 2: b3 r1-r2
const ROWS: [number, number][][] = [
  [
    [0, 40],
    [0, 50],
    [0, 60],
  ],
  [[1, 40]],
  [
    [1, 50],
    [1, 60],
    [2, 460],
  ],
  [
    [2, 470],
    [3, 460],
    [3, 470],
  ],
];
const HEADS: Row[] = [
  { b: 0, row: 0 },
  { b: 1, row: 0 },
  { b: 2, row: 2 },
  { b: 3, row: 1 },
];
const isBox = (b: number) => b === 1;

const rowAt = (pos: number): Row => {
  let b = 0;
  while (b + 1 < STARTS.length && STARTS[b + 1] <= pos) b++;
  if (isBox(b)) return { b, row: 0 };
  const o = pos - STARTS[b] - 1;
  let row = 0;
  while (row < 2 && LINES[row].to <= o) row++;
  return { b, row };
};

const L: KeyLayout = {
  frame: f,
  count: () => 4,
  rows: (b) => ROWS[b].length,
  rowAt,
  line: (b, row) => (isBox(b) ? null : { pos: STARTS[b] + 1, li: row, lines: LINES }),
  shown(b, row) {
    const [slice, y] = ROWS[b][row];
    return { slice, x: target(slice, f).x, y, h: 10 };
  },
  head: (k) => HEADS[k] ?? null,
  slices: () => 4,
  block: (b) => ({ start: STARTS[b], node: doc.child(b) as PMNode }),
};

/** A stand-in for the editor: its state, and where a place is drawn. */
function viewAt(anchor: number, head = anchor, node = false, source = doc) {
  let state = EditorState.create({
    doc: source,
    selection: node
      ? NodeSelection.create(source, anchor)
      : TextSelection.create(source, anchor, head),
  });
  const view = {
    get state() {
      return state;
    },
    composing: false,
    dispatch: (tr: Parameters<EditorView['dispatch']>[0]) => (state = state.apply(tr)),
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      ownerDocument: { getSelection: () => null },
    },
    coordsAtPos(pos: number, side = 1) {
      const { b } = rowAt(pos);
      let { row } = rowAt(pos);
      const start = STARTS[b] + 1;
      // A line's first place, asked for from before it, is the end of the line before.
      if (side < 0 && row > 0 && pos === start + LINES[row].from) row--;
      const s = L.shown(b, row);
      return { left: s.x + (pos - start - LINES[row].from) * W, top: s.y, bottom: s.y + 10 };
    },
  };
  return view as unknown as EditorView & { state: EditorState };
}

const mac = /Mac|iP(hone|[oa]d)/.test(globalThis.navigator?.platform ?? '');
const key = (k: string, mods: { shift?: boolean; mod?: boolean; alt?: boolean } = {}) =>
  ({
    key: k,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
    ctrlKey: !mac && !!mods.mod,
    metaKey: mac && !!mods.mod,
  }) as KeyboardEvent;

const sel = (view: EditorView) => {
  const { anchor, head } = view.state.selection;
  return { anchor, head };
};

test(name, () => check({ keepSide, caretClick }));

test('Down from the foot of a column lands on the head of the next at the nearest place; Up comes back', () => {
  const keys = pagesKeys(L);
  // Across the gutter of page 2: b3 r0 (column 1) to b3 r1 (column 2), four places in.
  const view = viewAt(P3 + 4);
  expect(keys.down(view, key('ArrowDown'))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 14, head: P3 + 14 });
  expect(keys.down(view, key('ArrowUp'))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 4, head: P3 + 4 });
  // From page 1's last column to page 2's first: b2 r1 to b2 r2.
  const other = viewAt(P2 + 10 + 4);
  expect(keys.down(other, key('ArrowDown'))).toBe(true);
  expect(sel(other).head).toBe(P2 + 20 + 4);
});

test('inside one column the browser moves the caret', () => {
  const keys = pagesKeys(L);
  expect(keys.down(viewAt(P0 + 4), key('ArrowDown'))).toBe(false);
  expect(keys.down(viewAt(P3 + 14), key('ArrowDown'))).toBe(false);
});

test('off either end of the text the caret goes to the end and the page says so (G1-F12)', () => {
  const said: string[] = [];
  const keys = pagesKeys(L, (m) => said.push(m));
  const last = viewAt(P3 + 24);
  expect(keys.down(last, key('ArrowDown'))).toBe(true);
  expect(sel(last).head).toBe(P3 + 29);
  expect(keys.down(last, key('ArrowDown'))).toBe(true);
  expect(sel(last).head).toBe(P3 + 29);
  const first = viewAt(P0 + 4);
  expect(keys.down(first, key('ArrowUp'))).toBe(true);
  expect(sel(first).head).toBe(P0);
  expect(said).toEqual(['End of paper', 'End of paper', 'Start of paper']);
});

test('Up and Down pass over blocks that print nothing (G1-F12)', () => {
  const para = (t: string) => schema.node('paragraph', null, [schema.text(t)]);
  const nil = (label: string, src: string) => schema.node('raw_block', { src, label });
  const d = schema.node('doc', null, [
    para('aaaaaaaaa'),
    nil('label', '\\label{x}'),
    para('bbbbbbbbb'),
    nil('end document', '\\end{document}'),
  ]);
  const starts = [0, 11, 12, 23];
  const same = (b: number) => ({ slice: 0, x: 50, y: 40 + b * 10, h: 10 });
  const line = (b: number, row: number) =>
    b % 2 === 0 ? { pos: starts[b] + 1, li: row, lines: [LINES[0]] } : null;
  const M: KeyLayout = {
    ...L,
    count: () => 4,
    rows: () => 1,
    rowAt: (pos) => ({ b: starts.filter((s) => s <= pos).length - 1, row: 0 }),
    line,
    shown: same,
    block: (b) => ({ start: starts[b], node: d.child(b) as PMNode }),
  };
  const at = (pos: number) => {
    let state = EditorState.create({ doc: d, selection: TextSelection.create(d, pos) });
    return {
      get state() {
        return state;
      },
      composing: false,
      dispatch: (tr: Parameters<EditorView['dispatch']>[0]) => (state = state.apply(tr)),
      dom: {
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        ownerDocument: { getSelection: () => null },
      },
      coordsAtPos: (p: number) => ({ left: 50 + (p % 12), top: 0, bottom: 10 }),
    } as unknown as EditorView & { state: EditorState };
  };
  const said: string[] = [];
  const keys = pagesKeys(M, (m) => said.push(m));
  const down = at(3);
  expect(keys.down(down, key('ArrowDown'))).toBe(true);
  // Past the label: in the second paragraph, not on the label.
  expect(down.state.selection).toBeInstanceOf(TextSelection);
  expect(down.state.selection.head).toBeGreaterThan(12);
  const up = at(15);
  expect(keys.down(up, key('ArrowUp'))).toBe(true);
  expect(up.state.selection).toBeInstanceOf(TextSelection);
  expect(up.state.selection.head).toBeLessThan(11);
  // Down from the last paragraph: only what prints nothing is left.
  const end = at(15);
  expect(keys.down(end, key('ArrowDown'))).toBe(true);
  expect(end.state.selection.head).toBe(22);
  expect(said).toEqual(['End of paper']);
});

test('a box at either end is reached, and stays selected where the paper ends (G1-F12)', () => {
  const box = (src: string) => schema.node('raw_block', { src, label: 'maketitle' });
  const d = schema.node('doc', null, [
    box('\\maketitle'),
    schema.node('paragraph', null, [schema.text('aaaaaaaaa')]),
    box('\\begin{table}'),
  ]);
  // The first box is 1 long (0..1), the paragraph 1..12, the last box 12..13.
  const starts = [0, 1, 12];
  const M: KeyLayout = {
    ...L,
    count: () => 3,
    rows: () => 1,
    rowAt: (pos) => ({ b: Math.max(0, starts.filter((s) => s <= pos).length - 1), row: 0 }),
    line: (b) => (b === 1 ? { pos: 2, li: 0, lines: [LINES[0]] } : null),
    shown: (b) => ({ slice: 0, x: 50, y: 40 + b * 10, h: 10 }),
    block: (b) => ({ start: starts[b], node: d.child(b) as PMNode }),
  };
  const at = (selection: (doc: PMNode) => EditorState['selection']) => {
    let state = EditorState.create({ doc: d, selection: selection(d) });
    return {
      get state() {
        return state;
      },
      composing: false,
      dispatch: (tr: Parameters<EditorView['dispatch']>[0]) => (state = state.apply(tr)),
      dom: {
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        ownerDocument: { getSelection: () => null },
      },
      coordsAtPos: (p: number) => ({ left: 50 + p, top: 0, bottom: 10 }),
    } as unknown as EditorView & { state: EditorState };
  };
  const said: string[] = [];
  const keys = pagesKeys(M, (m) => said.push(m));
  // From the text, a box is further on: the browser's own move selects it, and nothing is said.
  expect(
    keys.down(
      at((x) => TextSelection.create(x, 4)),
      key('ArrowUp'),
    ),
  ).toBe(false);
  expect(
    keys.down(
      at((x) => TextSelection.create(x, 4)),
      key('ArrowDown'),
    ),
  ).toBe(false);
  expect(said).toEqual([]);
  // Pressed on from the box at either end: it stays selected, and the end is said.
  const first = at((x) => NodeSelection.create(x, 0));
  expect(keys.down(first, key('ArrowUp'))).toBe(true);
  expect(first.state.selection).toBeInstanceOf(NodeSelection);
  const last = at((x) => NodeSelection.create(x, 12));
  expect(keys.down(last, key('ArrowDown'))).toBe(true);
  expect(last.state.selection).toBeInstanceOf(NodeSelection);
  expect(said).toEqual(['Start of paper', 'End of paper']);
});

test('Shift+Down selects across the gutter, keeping the anchor and the distance from the edge', () => {
  const keys = pagesKeys(L);
  const view = viewAt(P3 + 3);
  expect(keys.down(view, key('ArrowDown', { shift: true }))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 3, head: P3 + 13 });
  expect(keys.down(view, key('ArrowUp', { shift: true }))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 3, head: P3 + 3 });
});

test('a box at the head of the next column is selected whole; with Shift it is passed over', () => {
  const keys = pagesKeys(L);
  const view = viewAt(P0 + 24);
  expect(keys.down(view, key('ArrowDown'))).toBe(true);
  expect(view.state.selection).toBeInstanceOf(NodeSelection);
  expect(view.state.selection.from).toBe(BOX);
  // Up from the box goes back to the foot of the column before, at the same place.
  expect(keys.down(view, key('ArrowUp'))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P0 + 24, head: P0 + 24 });
  const shifted = viewAt(P0 + 24);
  expect(keys.down(shifted, key('ArrowDown', { shift: true }))).toBe(true);
  expect(sel(shifted)).toEqual({ anchor: P0 + 24, head: P2 + 4 });
});

test('the nearest place on a shorter line is its end', () => {
  const keys = pagesKeys(L);
  // From the end of b2 r1 (x = 100, after the space) down to b2 r2, nine letters long.
  const view = viewAt(P2 + 19);
  expect(keys.down(view, key('ArrowDown'))).toBe(true);
  expect(sel(view).head).toBe(P2 + 20 + 9);
});

test('Mod+Alt+Down and Up go to the head of a page, and say which (G1-F12)', () => {
  // The view scrolls the document, as far as a stand-in can.
  vi.stubGlobal('document', { scrollingElement: { scrollTop: 0 } });
  vi.stubGlobal('window', { innerHeight: 800 });
  const said: string[] = [];
  const keys = pagesKeys(L, (m) => said.push(m));
  const view = viewAt(P0 + 4);
  const byPage = (k: string, shift = false) =>
    keys.down(view, key(k, { mod: true, alt: true, shift }));
  expect(byPage('ArrowDown')).toBe(true);
  // Page 2 starts with b2 r2.
  expect(sel(view).head).toBe(P2 + 20);
  // From the last page on, to the end of the text.
  expect(byPage('ArrowDown')).toBe(true);
  expect(sel(view).head).toBe(P3 + 29);
  // Up: to the head of this page, and from there to the head of the one before.
  expect(byPage('ArrowUp')).toBe(true);
  expect(sel(view).head).toBe(P2 + 20);
  expect(byPage('ArrowUp')).toBe(true);
  expect(sel(view).head).toBe(P0);
  // With Shift the selection grows.
  expect(byPage('ArrowDown', true)).toBe(true);
  expect(sel(view)).toEqual({ anchor: P0, head: P2 + 20 });
  expect(said).toEqual(['Page 2 of 2', 'Page 2 of 2', 'Page 2 of 2', 'Page 1 of 2', 'Page 2 of 2']);
  vi.unstubAllGlobals();
});

test('Home and End go to the ends of the line as shown; End stops before the space', () => {
  const keys = pagesKeys(L);
  const view = viewAt(P2 + 20 + 4);
  expect(keys.down(view, key('Home'))).toBe(true);
  expect(sel(view).head).toBe(P2 + 20);
  const first = viewAt(P0 + 3);
  expect(keys.down(first, key('End', { shift: true }))).toBe(true);
  expect(sel(first)).toEqual({ anchor: P0 + 3, head: P0 + 9 });
  const last = viewAt(P0 + 23);
  expect(keys.down(last, key('End'))).toBe(true);
  expect(sel(last)).toEqual({ anchor: P0 + 29, head: P0 + 29 });
  // A box selected: the browser's.
  expect(keys.down(viewAt(BOX, BOX, true), key('Home'))).toBe(false);
});

test('End on a row that ends inside a citation moves past the whole atom', () => {
  const before = 'See also ';
  const after = ', for details.';
  const cite = schema.node('cite', { src: '\\cite{work}' });
  const paragraph = schema.node('paragraph', null, [schema.text(before), cite, schema.text(after)]);
  const source = schema.node('doc', null, [paragraph]);
  const citation = { text: '(Smith and Brown)', head: '(Smith', tail: 'and Brown)', tailWidth: 20 };
  const lines: Line[] = [
    { ...LINES[0], from: 0, to: before.length, trail: 0, citation },
    { ...LINES[0], from: before.length, to: paragraph.content.size, trail: 0 },
  ];
  const keys = pagesKeys({
    ...L,
    count: () => 1,
    rows: () => lines.length,
    rowAt: (pos) => ({ b: 0, row: pos < P0 + before.length ? 0 : 1 }),
    line: (_, row) => ({ pos: P0, li: row, lines }),
    block: () => ({ start: 0, node: paragraph }),
  });
  const view = viewAt(P0 + 3, P0 + 3, false, source);
  expect(keys.down(view, key('End'))).toBe(true);
  const end = P0 + before.length + cite.nodeSize;
  expect(sel(view)).toEqual({ anchor: end, head: end });
  view.dispatch(view.state.tr.insertText('!'));
  const updated = view.state.doc.firstChild!;
  expect(updated.child(1)).toBe(cite);
  expect(updated.child(2).text).toBe('!' + after);
});

test('Mod+Home and Mod+End go to the ends of the text, with Shift they select', () => {
  const keys = pagesKeys(L);
  const view = viewAt(P2 + 5);
  expect(keys.down(view, key('End', { mod: true }))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 29, head: P3 + 29 });
  expect(keys.down(view, key('Home', { mod: true, shift: true }))).toBe(true);
  expect(sel(view)).toEqual({ anchor: P3 + 29, head: P0 });
});

test.each([1, 2])('the title and document edges skip %i grouped notices', (count) => {
  const notice = '{\\let\\thefootnote\\relax\\footnotetext{A notice.}}';
  const notices = Array.from({ length: count }, () => notice).join('\n');
  const src = [
    '\\begin{document}',
    '\\maketitle',
    notices,
    'Body.',
    notices,
    '\\end{document}',
  ].join('\n\n');
  const paper = replica(src);
  const { doc } = paper.state;
  const blocks: { start: number; node: PMNode }[] = [];
  doc.forEach((node, start) => blocks.push({ start, node }));
  const view = {
    get state() {
      return paper.state;
    },
    dispatch: paper.dispatch,
  } as unknown as EditorView;
  const keys = pagesKeys({
    ...L,
    count: () => blocks.length,
    block: (i) => blocks[i],
    rowAt: (pos) => ({ b: blocks.findLastIndex(({ start }) => start <= pos), row: 0 }),
  });
  const title = blocks.find(({ node }) => node.attrs.label === 'maketitle')!;
  expect(paper.dispatch(paper.state.tr.setSelection(NodeSelection.create(doc, title.start)))).toBe(
    true,
  );
  expect(keys.down(view, key('ArrowDown'), true)).toBe(true);
  expect(paper.state.selection.$head.parent.textContent).toBe('Body.');
  expect(keys.down(view, key('Home', { mod: true }))).toBe(true);
  expect(paper.dispatch(paper.state.tr.insertText('New '))).toBe(true);
  expect(keys.down(view, key('End', { mod: true }))).toBe(true);
  expect(paper.dispatch(paper.state.tr.insertText(' Revised.'))).toBe(true);
  expect(paper.src).toBe(src.replace('Body.', 'New Body. Revised.'));
});

test('nothing is taken while an input method composes, or with other modifiers', () => {
  const keys = pagesKeys(L);
  const view = viewAt(P3 + 4);
  (view as unknown as { composing: boolean }).composing = true;
  expect(keys.down(view, key('ArrowDown'))).toBe(false);
  expect(keys.down(viewAt(P3 + 4), key('ArrowDown', { alt: true }))).toBe(false);
  expect(keys.down(viewAt(P3 + 4), key('ArrowLeft'))).toBe(false);
});

test('as laid out (the reading layout), the browser moves the caret inside the text, and the ends of the paper stop it (G1-F17)', () => {
  const said: string[] = [];
  const keys = pagesKeys(L, (m) => said.push(m));
  /** The view, as laid out: whether the caret is on its block's first (or last) line. */
  const laid = (pos: number, edge: boolean, node = false) => {
    const view = viewAt(pos, pos, node);
    (view as unknown as { endOfTextblock(): boolean }).endOfTextblock = () => edge;
    return view;
  };
  const down = (view: EditorView, k: string, mods = {}) => keys.down(view, key(k, mods), true);
  // Inside a block, and from one text block to the next: the browser's own move.
  expect(down(laid(P0 + 4, false), 'ArrowDown')).toBe(false);
  expect(down(laid(P2 + 24, true), 'ArrowDown')).toBe(false);
  expect(down(laid(P3 + 4, true), 'ArrowUp')).toBe(false);
  // A box is selected whole, and left by the browser again.
  const box = laid(P0 + 24, true);
  expect(down(box, 'ArrowDown')).toBe(true);
  expect(box.state.selection).toBeInstanceOf(NodeSelection);
  expect(box.state.selection.from).toBe(BOX);
  // Past the last line, and the first: the end of the text, and it is said.
  const end = laid(P3 + 24, true);
  expect(down(end, 'ArrowDown')).toBe(true);
  expect(sel(end)).toEqual({ anchor: P3 + 29, head: P3 + 29 });
  expect(down(end, 'PageDown')).toBe(true);
  expect(sel(end).head).toBe(P3 + 29);
  const start = laid(P0 + 4, true);
  expect(down(start, 'ArrowUp')).toBe(true);
  expect(sel(start).head).toBe(P0);
  expect(said).toEqual(['End of paper', 'End of paper', 'Start of paper']);
  // Mod+Home and Mod+End are the layout's, as on the sheets; Home and End the browser's.
  const mid = laid(P2 + 5, false);
  expect(down(mid, 'End', { mod: true })).toBe(true);
  expect(sel(mid).head).toBe(P3 + 29);
  expect(down(mid, 'Home', { mod: true })).toBe(true);
  expect(sel(mid).head).toBe(P0);
  expect(down(laid(P2 + 5, false), 'End')).toBe(false);
  expect(down(laid(P2 + 5, false), 'ArrowDown', { mod: true, alt: true })).toBe(false);
});

test('End on a line that ends inside a word goes to the end of the word, on the next line (G1-F31)', () => {
  // "about dura-" "bility. We" "go on": TeX hyphenated "durability" at the first line's end.
  const text = 'about durability. We go on';
  const lines: Line[] = [
    { from: 0, to: 10, trail: 0, hyphen: true, space: 0, natural: 100 },
    { from: 10, to: 21, trail: 1, hyphen: false, space: 0, natural: 100 },
    { from: 21, to: 26, trail: 0, hyphen: false, space: 0, natural: 50 },
  ];
  const one = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(text)])]);
  const H: KeyLayout = {
    ...L,
    count: () => 1,
    rows: () => 3,
    rowAt: (pos) => ({ b: 0, row: lines.findLastIndex((l) => l.from <= pos - 1) }),
    line: (_, row) => ({ pos: 1, li: row, lines }),
    shown: (_, row) => ({ slice: 0, x: target(0, f).x, y: 40 + 10 * row, h: 10 }),
    block: () => ({ start: 0, node: one.child(0) as PMNode }),
  };
  const keys = pagesKeys(H);
  const at = (pos: number, anchor = pos) => {
    let state = EditorState.create({ doc: one, selection: TextSelection.create(one, anchor, pos) });
    return {
      get state() {
        return state;
      },
      composing: false,
      dispatch: (tr: Parameters<EditorView['dispatch']>[0]) => (state = state.apply(tr)),
      dom: { ownerDocument: { getSelection: () => null } },
    } as unknown as EditorView;
  };
  // From "ab|out": after "durability.", where the next sentence would go, not after "dura".
  const view = at(1 + 2);
  expect(keys.down(view, key('End'))).toBe(true);
  expect(sel(view)).toEqual({ anchor: 1 + 17, head: 1 + 17 });
  expect(one.textBetween(1, 1 + 17)).toBe('about durability.');
  // With Shift, the selection runs to the same place.
  const shifted = at(1 + 2);
  expect(keys.down(shifted, key('End', { shift: true }))).toBe(true);
  expect(sel(shifted)).toEqual({ anchor: 1 + 2, head: 1 + 17 });
  // A line that ends after a space is as it was: End stops before the space.
  const second = at(1 + 12);
  expect(keys.down(second, key('End'))).toBe(true);
  expect(sel(second).head).toBe(1 + 20);
});

test('Shift+Up and Shift+Down from a selected block produce a valid TextSelection containing the block', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const keys = pagesKeys(L);
    // Shift+Up from the selected box (BOX = 31..32) extends into b0 while keeping the box inside.
    const up = viewAt(BOX, BOX, true);
    expect(keys.down(up, key('ArrowUp', { shift: true }))).toBe(true);
    expect(up.state.selection).toBeInstanceOf(TextSelection);
    expect(up.state.selection.$anchor.parent.inlineContent).toBe(true);
    expect(up.state.selection.$head.parent.inlineContent).toBe(true);
    expect(up.state.selection.from).toBeLessThan(BOX);
    expect(up.state.selection.to).toBeGreaterThanOrEqual(BOX + 1);
    expect(up.state.selection.anchor).toBe(P2);

    // Shift+Down from the selected box (same slice as b2) extends into b2 while keeping the box inside.
    const down = viewAt(BOX, BOX, true);
    expect(keys.down(down, key('ArrowDown', { shift: true }))).toBe(true);
    expect(down.state.selection).toBeInstanceOf(TextSelection);
    expect(down.state.selection.$anchor.parent.inlineContent).toBe(true);
    expect(down.state.selection.$head.parent.inlineContent).toBe(true);
    expect(down.state.selection.from).toBeLessThanOrEqual(BOX);
    expect(down.state.selection.to).toBeGreaterThan(BOX);
    expect(down.state.selection.anchor).toBe(P0 + 29);

    // Same in the reading layout (laidOut = true).
    const upLaid = viewAt(BOX, BOX, true);
    expect(keys.down(upLaid, key('ArrowUp', { shift: true }), true)).toBe(true);
    expect(upLaid.state.selection).toBeInstanceOf(TextSelection);
    expect(upLaid.state.selection.$anchor.parent.inlineContent).toBe(true);
    expect(upLaid.state.selection.$head.parent.inlineContent).toBe(true);
    expect(upLaid.state.selection.from).toBeLessThan(BOX);
    expect(upLaid.state.selection.to).toBeGreaterThanOrEqual(BOX + 1);

    const downLaid = viewAt(BOX, BOX, true);
    expect(keys.down(downLaid, key('ArrowDown', { shift: true }), true)).toBe(true);
    expect(downLaid.state.selection).toBeInstanceOf(TextSelection);
    expect(downLaid.state.selection.$anchor.parent.inlineContent).toBe(true);
    expect(downLaid.state.selection.$head.parent.inlineContent).toBe(true);
    expect(downLaid.state.selection.from).toBeLessThanOrEqual(BOX);
    expect(downLaid.state.selection.to).toBeGreaterThan(BOX);

    // Extending from an edge box (no text on its outer side) never emits an invalid TextSelection.
    const edgeDoc = schema.node('doc', null, [
      schema.node('raw_block', { src: '\\begin{figure}\\end{figure}', label: 'figure' }),
      schema.node('paragraph', null, [schema.text('aaaaaaaaa')]),
      schema.node('raw_block', { src: '\\begin{table}\\end{table}', label: 'table' }),
    ]);
    const edgeStarts = [0, 1, 12];
    const edgeKeys = pagesKeys({
      ...L,
      count: () => 3,
      rows: () => 1,
      rowAt: (pos) => ({ b: Math.max(0, edgeStarts.filter((s) => s <= pos).length - 1), row: 0 }),
      line: (b) => (b === 1 ? { pos: 2, li: 0, lines: [LINES[0]] } : null),
      shown: (b) => ({ slice: 0, x: 50, y: 40 + b * 10, h: 10 }),
      block: (b) => ({ start: edgeStarts[b], node: edgeDoc.child(b) as PMNode }),
    });
    const edgeAt = (pos: number) => {
      let state = EditorState.create({
        doc: edgeDoc,
        selection: NodeSelection.create(edgeDoc, pos),
      });
      return {
        get state() {
          return state;
        },
        composing: false,
        dispatch: (tr: Parameters<EditorView['dispatch']>[0]) => (state = state.apply(tr)),
        dom: {
          getBoundingClientRect: () => ({ left: 0, top: 0 }),
          ownerDocument: { getSelection: () => null },
        },
        coordsAtPos: (p: number) => ({ left: 50 + p, top: 0, bottom: 10 }),
      } as unknown as EditorView & { state: EditorState };
    };
    const firstBox = edgeAt(0);
    expect(edgeKeys.down(firstBox, key('ArrowDown', { shift: true }))).toBe(true);
    expect(firstBox.state.selection).toBeInstanceOf(NodeSelection);
    const lastBox = edgeAt(12);
    expect(edgeKeys.down(lastBox, key('ArrowUp', { shift: true }))).toBe(true);
    expect(lastBox.state.selection).toBeInstanceOf(NodeSelection);

    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});
