// Pages: PDF points to the view's pixels, for the lines a build set (anchors.ts).
import { schema } from '@paperweave/bridge';
import { type Block, paginateSettled } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import {
  anchorOf,
  indentedInPdf,
  listPrefixOf,
  NO_TEXT,
  pxOf,
  type Settled,
  settledFor,
  settledOf,
  shiftOf,
  sliceOf,
} from './anchors';
import type { Pin } from './settle';
import { ARTICLE, type Frame, q } from './sheets';
import { jumpAt, place, rowBox, target } from './slices';

test('a point is the sheet’s own scale: the page’s width in points is the sheet’s in pixels', () => {
  expect(pxOf(595.28)).toBeCloseTo(ARTICLE.pageW, 9);
  expect(pxOf(841.89)).toBeCloseTo(ARTICLE.pageH, 9);
  expect(pxOf(72)).toBe(96);
});

test('a line’s row starts its baseline above the PDF’s baseline, from its slice’s head', () => {
  const f = ARTICLE;
  const baseline = 14.25;
  // The first line of page 2, 3 pt below the text block's top line.
  const line = { page: 2, x: 125.75, y: 300, width: 358.7 };
  const a = anchorOf(line, f, baseline);
  expect(a.slice).toBe(1);
  // Drawn: the row's top on the sheet is the slice's head plus `top`; its baseline is
  // `baseline` below that, which is the PDF's, in pixels, to the layout unit.
  const shown = target(a.slice, f).y + a.top + baseline;
  const sheetTop = (line.page - 1) * (f.pageH + f.gap);
  expect(Math.abs(shown - sheetTop - pxOf(line.y))).toBeLessThanOrEqual(1 / 128);
  expect(a.top * 64).toBe(Math.round(a.top * 64));
  // In points, that is far inside half a point.
  expect(Math.abs((shown - sheetTop) * 0.75 - line.y)).toBeLessThan(0.01);
});

test('lines on two columns of a page are on two slices', () => {
  const two: Frame = { ...ARTICLE, cols: 2, colW: 240, colGap: 18 };
  const left = { page: 3, x: two.x / (96 / 72), y: 200, width: 358.7 };
  const right = { page: 3, x: (two.x + 258) / (96 / 72), y: 200, width: 358.7 };
  expect(sliceOf(left, two)).toBe(4);
  expect(sliceOf(right, two)).toBe(5);
  expect(sliceOf({ page: 1, x: 125.75, y: 0, width: 358.7 }, ARTICLE)).toBe(0);
});

test('a block’s lines are drawn from the left edge of the build’s line boxes', () => {
  const f = ARTICLE;
  // The galley sets a paragraph at the column's left: the build's left edge, 0.06 pt off it.
  expect(shiftOf({ page: 1, x: 125.81, y: 0, width: 358.7 }, f, 0)).toBe(q(pxOf(125.81) - f.x));
  expect(Math.abs(shiftOf({ page: 1, x: 125.75, y: 0, width: 358.7 }, f, 0))).toBeLessThan(1 / 64);
  // A list item is set in by its indent; the build's item lines start there too.
  const inset = 36.5;
  const x = (f.x + inset) / pxOf(1);
  expect(Math.abs(shiftOf({ page: 4, x, y: 0, width: 331.43 }, f, inset))).toBeLessThan(1 / 64);
});

// ------------------------------------------------------------------ Unpinned by an edit

const para = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));

test('a short centered paragraph starts at the build’s first glyph', () => {
  const f = ARTICLE;
  const node = para('Centered words.');
  const x = f.x / pxOf(1);
  const line = { page: 1, x, y: 200, width: 358.7, lead: 72.77 };
  const pins = new WeakMap<PMNode, Pin>([[node, { build: 'b', ends: [], lines: [line] }]]);
  const set = { f, text: true, baseline: 14, inset: 0, indent: f.indent };
  const parts = [{ node, lines: [{}], pinned: true }];
  const state = { pins, built: new WeakSet([node]) };
  const centered = settledOf(node, parts, state, set);
  expect(centered.shift! + set.indent).toBeCloseTo(pxOf(line.lead), 2);
  expect(centered.shift! + centered.width!).toBeCloseTo(pxOf(line.width), 2);
  line.lead = f.indent / pxOf(1);
  expect(settledOf(node, parts, state, set).shift).toBe(0);
});

test('an edit unpins only the block edited; it flows from the block before it, and the blocks after it stay where the build set them while it ends above them', () => {
  const f = ARTICLE;
  const baseline = 14;
  const texts = ['First block here.', 'Second block, edited.', 'Third block.', 'Fourth block.'];
  const doc = schema.nodes.doc!.create(null, texts.map(para));
  // Settled: each paragraph is one line, the build set them 18 px apart from the top of page 1,
  // and the build saw them all (settle.ts tells the view so: `pins`, `built`).
  const pins = new WeakMap<PMNode, Pin>();
  const built = new WeakSet<PMNode>();
  doc.forEach((node, _, i) => {
    pins.set(node, {
      build: 'b1',
      ends: [],
      lines: [{ page: 1, x: 125.75, y: 160 + 13.5 * i, width: 358.7 }],
    });
    built.add(node);
  });
  const laidOut = (d: PMNode) => {
    const out: { node: PMNode; s: Settled }[] = [];
    d.forEach((node) => {
      const pinned = pins.has(node);
      const parts = [{ node, lines: [{}], pinned }];
      out.push({
        node,
        s: settledOf(node, parts, { pins, built }, { f, text: true, baseline, inset: 0 }),
      });
    });
    return out;
  };
  const pages = (laid: { s: Settled }[]) =>
    paginateSettled(
      laid.map(({ s }, i): Block => ({
        id: `p${i}`,
        kind: 'text',
        lines: 1,
        lineHeight: f.lineH,
        at: s.at,
        changed: s.changed,
      })),
      { leading: f.lineH, club: 150, widow: 150 },
      { first: [], rest: { x: f.x, y: f.y, height: f.colH } },
    );
  const before = laidOut(doc);
  expect(before.every(({ s }) => s.at && !s.changed)).toBe(true);
  expect(pages(before).places.map((p) => p.fixed)).toEqual([0, 0, 0, 0]);

  // A word typed into the second paragraph: a new node for it, the others are the same objects.
  const state = EditorState.create({ doc });
  const at = 1 + doc.child(0).nodeSize + 'Second block'.length;
  const edited = state.apply(state.tr.insertText(' newly', at)).doc;
  expect(edited.child(0)).toBe(doc.child(0));
  expect(edited.child(1)).not.toBe(doc.child(1));
  expect(edited.child(2)).toBe(doc.child(2));
  const after = laidOut(edited);
  // Only the edited block is unpinned, and changed; the blocks after it are still pinned...
  expect(after.map(({ node }) => pins.has(node))).toEqual([true, false, true, true]);
  expect(after.map(({ s }) => s.changed)).toEqual([false, true, false, false]);
  // ...the edited one is the page builder's, from the bottom of the one before it, and the blocks
  // after it, still one line under it, are where the build set them (packages/layout settled.ts).
  const pag = pages(after);
  expect(pag.places.map((p) => p.fixed)).toEqual([0, undefined, 0, 0]);
  expect(pag.tops[1] - pag.tops[0]).toBeCloseTo(f.lineH, 9);
  expect(pag.tops.slice(2)).toEqual(pages(before).tops.slice(2));
});

test('a block whose lines are not its pin’s, or that the build did not see, is not set by it', () => {
  const f = ARTICLE;
  const node = para('Some words.');
  const pins = new WeakMap<PMNode, Pin>([
    [node, { build: 'b', ends: [], lines: [{ page: 1, x: 125.75, y: 200, width: 358.7 }] }],
  ]);
  const set = { f, text: true, baseline: 14, inset: 0 };
  // Lines held through a composition, not the pin's: not set, and as built.
  expect(
    settledOf(
      node,
      [{ node, lines: [{}], pinned: false }],
      { pins, built: new WeakSet([node]) },
      set,
    ),
  ).toEqual({ changed: false });
  // The pin has another number of lines: not set.
  expect(
    settledOf(node, [{ node, lines: [{}, {}], pinned: true }], { pins, built: new WeakSet() }, set)
      .at,
  ).toBeUndefined();
  // Not seen by the build, not pinned: changed. A heading is never set, only seen or not.
  expect(
    settledOf(
      node,
      [{ node, lines: [{}], pinned: false }],
      { pins: new WeakMap(), built: new WeakSet() },
      set,
    ),
  ).toEqual({ changed: true });
  expect(
    settledOf(
      node,
      [{ node, lines: [{}], pinned: true }],
      { pins, built: new WeakSet() },
      { ...set, text: false },
    ),
  ).toEqual({ changed: false });
});

test('a list item the build could not prove goes under the item before it; its list is still set', () => {
  const f = ARTICLE;
  const item = (text: string) => schema.nodes.list_item!.create(null, schema.text(text));
  const [a, b, c] = [item('First item.'), item('Second item.'), item('Third item.')];
  const list = schema.nodes.list!.create(null, [a, b, c]);
  const line = (y: number) => ({ page: 1, x: 153.07, y, width: 331.43 });
  const pins = new WeakMap<PMNode, Pin>([
    [a, { build: 'b', ends: [], lines: [line(400)] }],
    [c, { build: 'b', ends: [], lines: [line(445)] }],
  ]);
  const parts = [a, b, c].map((node) => ({ node, lines: [{}], pinned: node !== b }));
  const set = { f, text: true, baseline: 14, inset: 36.5 };
  // The second item is as the build saw it (its map block was partial): set, its row unproven.
  const s = settledOf(list, parts, { pins, built: new WeakSet([b]) }, set);
  expect(s.changed).toBe(false);
  expect(s.at!.map((x) => x && x.slice)).toEqual([0, null, 0]);
  expect(s.at![2]!.top - s.at![0]!.top).toBeCloseTo(pxOf(45), 9);
  // Its lines' box is TeX's: the item's width, in pixels.
  expect(s.width).toBeCloseTo(pxOf(331.43), 9);
  // Edited since: the list is changed, and not set.
  expect(settledOf(list, parts, { pins, built: new WeakSet() }, set)).toEqual({ changed: true });
  // Its first item not proven: not set (it starts where the page builder says).
  const first = [{ node: a, lines: [{}], pinned: false }, ...parts.slice(1)];
  expect(settledOf(list, first, { pins, built: new WeakSet([a, b]) }, set)).toEqual({
    changed: false,
  });
});

test('an edit to the first item in the right column keeps the built left items while the rest flows', () => {
  const f: Frame = { ...ARTICLE, cols: 2, colW: 240, colGap: 18, colH: 100, lineH: 10 };
  const set = { f, text: true, baseline: 14, inset: 25 };
  const rules = { leading: f.lineH, club: 150, widow: 150 };
  const item = (text: string) => schema.nodes.list_item!.create(null, schema.text(text));
  const list = (items: PMNode[]) => schema.nodes.list!.create(null, items);
  const [a, b, c, d, edited] = ['First.', 'Second.', 'Third.', 'Fourth.', 'Third, changed.'].map(
    item,
  );
  const builtList = list([a, b, c, d]);
  const pin = (slice: number, tops: number[]): Pin => ({
    build: 'b',
    ends: [],
    lines: tops.map((top) => ({
      page: 1,
      x: (target(slice, f).x + 20) / pxOf(1),
      y: (f.y + set.baseline + top) / pxOf(1),
      width: 220 / pxOf(1),
    })),
  });
  const pins = new WeakMap<PMNode, Pin>([
    [a, pin(0, [50])],
    [b, pin(0, [70, 90])],
    [c, pin(1, [10])],
    [d, pin(1, [50])],
  ]);
  const partsOf = (items: PMNode[]) =>
    items.map((node) => ({
      node,
      lines: node === b || node === edited ? [{}, {}] : [{}],
      pinned: pins.has(node),
    }));
  const settled = settledOf(builtList, partsOf([a, b, c, d]), { pins, built: new WeakSet() }, set);
  const lead = { id: 'lead', kind: 'text', lines: 1, at: [{ slice: 0, top: 10 }] } satisfies Block;
  const unit = { id: 'list', kind: 'text', lines: 5 } satisfies Block;
  const [, initial] = place([lead, { ...unit, at: settled.at }], rules, f).blocks;
  const previous = { node: builtList, settled };
  expect(initial.splits.map(({ row, slice }) => [row, slice])).toEqual([[3, 1]]);

  const changed = list([a, b, edited, d]);
  const parts = partsOf([a, b, edited, d]);
  const state = { pins, built: new WeakSet<PMNode>() };
  const memo = new WeakMap();
  const live = settledFor(memo, changed, parts, state, set);
  const prefix = listPrefixOf(changed, parts, live, previous, initial, edited, pins, set)!;
  expect(prefix.at).toEqual(settled.at!.slice(0, 3));
  expect(prefix.baselineShift).toBe(set.baseline - (f.lineH / 2 + 0.3 * f.size));
  expect(prefix.items).toEqual([
    { shift: -5, width: 220 },
    { shift: -5, width: 220 },
  ]);
  const [, held] = place(
    [
      lead,
      { ...unit, lines: 6, atPrefix: prefix.at, prefixBreak: prefix.baselineShift, changed: true },
    ],
    rules,
    f,
  ).blocks;
  expect(held.splits.map(({ row, slice }) => [row, slice])).toEqual([[3, 1]]);
  expect(held.shown!.slice(0, 3)).toEqual(initial.shown!.slice(0, 3));
  expect(rowBox(held, 3, f.lineH, f).y).toBe(f.y);
  expect(jumpAt(held, 4)).toBeNull();
  expect(jumpAt(held, 5)).toBeNull();
  const provisional = { node: changed, settled: { prefix, changed: true } };
  expect(listPrefixOf(changed, parts, live, provisional, held, undefined, pins, set)).toEqual(
    prefix,
  );

  // The new map recognizes the edited item but still cannot pin its lines. The following
  // item's anchor takes effect as soon as the map arrives, even if the edited item stays unpinned.
  state.built.add(edited);
  const fresh = settledFor(memo, changed, parts, state, set);
  expect(fresh.changed).toBe(false);
  expect(fresh.at!.slice(3)).toEqual([null, null, { slice: 1, top: 50 }]);
  expect(
    listPrefixOf(changed, parts, fresh, provisional, held, undefined, pins, set),
  ).toBeUndefined();
  const [, landed] = place([lead, { ...unit, lines: 6, at: fresh.at }], rules, f).blocks;
  expect(landed.splits.map(({ row, slice }) => [row, slice])).toEqual([[3, 1]]);
  expect(landed.shown!.slice(0, 3)).toEqual(held.shown!.slice(0, 3));
  expect(rowBox(landed, 3, f.lineH, f)).toMatchObject({ slice: 1, y: f.y });
  expect(rowBox(landed, 4, f.lineH, f)).toMatchObject({ slice: 1, y: f.y + 10 });
  expect(rowBox(held, 5, f.lineH, f).y).toBe(f.y + 20);
  expect(rowBox(landed, 5, f.lineH, f)).toMatchObject({ slice: 1, y: f.y + 50 });

  const from = (items: PMNode[], target: PMNode, was = initial, currentSet = set) =>
    listPrefixOf(list(items), partsOf(items), live, previous, was, target, pins, currentSet);
  expect(from([edited, b, c, d], edited)).toBeUndefined();
  expect(from([a, b, c, edited], edited)).toBeUndefined();
  expect(from([a, b, edited], edited)).toBeUndefined();
  expect(from([b, a, edited, d], edited)).toBeUndefined();
  expect(
    from([a, b, edited, d], edited, { ...initial, splits: [{ row: 2, slice: 1, jump: 0 }] }),
  ).toBeUndefined();
  expect(from([a, b, edited, d], edited, initial, { ...set, baseline: 15 })).toBeUndefined();
  pins.set(b, pin(0, [72, 90]));
  expect(from([a, b, edited, d], edited)).toBeUndefined();
});

test('settledFor: the same answer object while what it reads is the same, a new one when not', () => {
  const f = ARTICLE;
  const set = { f, text: true, baseline: 14, inset: 0 };
  const doc = schema.nodes.doc!.create(null, ['One.', 'Two.'].map(para));
  const [a, b] = [doc.child(0), doc.child(1)];
  const pins = new WeakMap<PMNode, Pin>();
  const built = new WeakSet<PMNode>();
  const pinOf = (y: number): Pin => ({
    build: 'b1',
    ends: [],
    lines: [{ page: 1, x: 125.75, y, width: 358.7 }],
  });
  pins.set(a, pinOf(160));
  pins.set(b, pinOf(173.5));
  built.add(a);
  built.add(b);
  const memo = new WeakMap();
  const lines = [{}];
  const state = { pins, built };
  const first = settledFor(memo, a, [{ node: a, lines, pinned: true }], state, set);
  expect(first).toEqual(settledOf(a, [{ node: a, lines, pinned: true }], state, set));
  // Laid out again with nothing changed (another block's key): the same object, its rows'
  // places the same arrays.
  expect(settledFor(memo, a, [{ node: a, lines, pinned: true }], state, { ...set })).toBe(first);
  // Each thing it reads, changed, gives a new answer, settledOf's own.
  const again = (parts: { node: PMNode; lines: unknown[]; pinned: boolean }[], s = set) => {
    const got = settledFor(memo, a, parts, state, s);
    expect(got).not.toBe(first);
    expect(got).toEqual(settledOf(a, parts, state, s));
    // Back as it was, for the next.
    settledFor(memo, a, [{ node: a, lines, pinned: true }], state, set);
  };
  again([{ node: a, lines: [{}], pinned: true }]);
  again([{ node: a, lines, pinned: false }]);
  again([{ node: a, lines, pinned: true }], { ...set, baseline: 15 });
  pins.set(a, pinOf(162));
  const moved = settledFor(memo, a, [{ node: a, lines, pinned: true }], state, set);
  expect(moved).not.toBe(first);
  expect(moved.at![0]!.top).not.toBe(first.at![0]!.top);
  // A box is settled by whether the build saw it.
  const box = schema.nodes.doc!.create(null, [para('Box.')]).child(0);
  const unseen = settledFor(memo, box, [], state, NO_TEXT(f));
  expect(unseen.changed).toBe(true);
  built.add(box);
  expect(settledFor(memo, box, [], state, NO_TEXT(f)).changed).toBe(false);
});

test('the build indented a block where its first character is over half the indent into its box (G1-F27)', () => {
  const f = ARTICLE;
  const pin = (lead?: number): Pin => ({
    build: 'b',
    ends: [],
    lines: [{ page: 1, x: 72, y: 100, width: 300, ...(lead === undefined ? {} : { lead }) }],
  });
  // `f.indent` is in pixels; a line's lead in points.
  expect(indentedInPdf(pin(f.indent / pxOf(1)), f)).toBe(true);
  expect(indentedInPdf(pin(0), f)).toBe(false);
  expect(indentedInPdf(pin(f.indent / pxOf(1) / 3), f)).toBe(false);
  // A map made before the lead was read says nothing.
  expect(indentedInPdf(pin(), f)).toBe(false);
  expect(indentedInPdf(undefined, f)).toBe(false);
});
