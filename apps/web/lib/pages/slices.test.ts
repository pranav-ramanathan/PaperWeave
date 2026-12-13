// The pure parts of the Pages view: line breaking (lines.ts) and the grid of slices (slices.ts).
import { model, projector, schema } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import { type Block, sliceOfLine } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { expect, test } from 'vitest';
import { breakLines, keepLines, type Measure, type Para, widthOf } from './lines';
import { ARTICLE, columnSwitch, columnTurns, type Frame, q, wholeOf } from './sheets';
import {
  apartWidth,
  itemMargins,
  jumpAt,
  offset,
  place,
  pressSlice,
  rowBox,
  sliceOfRow,
  target,
} from './slices';
import { spaceBetween, type Stacked } from './spacing';
import { keepsParagraph } from './view';

// A font where every character is 7 px wide and a space 3 px: widths are easy to check.
const measure: Measure = (text) => [...text].reduce((w, c) => w + (c === ' ' ? 3 : 7), 0);
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const words = (rnd: () => number, n: number) =>
  Array.from({ length: n }, () => 'abcdefghij'.slice(0, 1 + Math.floor(rnd() * 9))).join(' ');

test('every character of a paragraph is on exactly one line, in order, and no line is too wide', () => {
  const rnd = seeded(7);
  for (let t = 0; t < 200; t++) {
    const text = words(rnd, 1 + Math.floor(rnd() * 80));
    const p = para(text);
    const set = {
      width: 200 + Math.floor(rnd() * 200),
      indent: rnd() < 0.5 ? 15 : 0,
      justify: true,
    };
    const lines = breakLines(p, set, measure);
    expect(lines[0].from).toBe(0);
    expect(lines.at(-1)!.to).toBe(text.length);
    lines.forEach((line, i) => {
      if (i > 0) expect(line.from).toBe(lines[i - 1].to);
      const avail = set.width - (i === 0 ? set.indent : 0);
      const shown = text.slice(line.from, line.to - line.trail);
      expect(line.natural).toBeCloseTo(widthOf(p, line.from, line.to - line.trail, measure), 6);
      // Only a word longer than the line overflows it, alone.
      if (line.natural > avail) expect(shown).not.toContain(' ');
      if (i < lines.length - 1 && shown.includes(' ')) {
        // Justified: the word spaces take up the rest, less a hair.
        const gaps = shown.split(' ').length - 1;
        expect(line.natural + gaps * line.space).toBeCloseTo(
          Math.max(line.natural, avail - 0.02),
          6,
        );
        // First fit: the next word would not have fitted.
        const next = text.slice(line.to).split(' ')[0];
        expect(line.natural + line.trail * 3 + measure(next, 'f')).toBeGreaterThan(avail);
      }
      if (i === lines.length - 1) expect(line.space).toBe(0);
    });
  }
});

test('lines kept through a composition keep their ends, moved with the text', () => {
  const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu';
  const set = { width: 150, indent: 0, justify: true };
  const old = breakLines(para(text), set, measure);
  // Three letters typed at offset 2, in the first line.
  const now = text.slice(0, 2) + 'xyz' + text.slice(2);
  const kept = keepLines(para(now), old, (o) => (o >= 2 ? o + 3 : o), set, measure)!;
  expect(kept.map((l) => l.to)).toEqual(
    old.map((l, i) => (i === old.length - 1 ? now.length : l.to + 3)),
  );
  expect(kept[0].natural).toBe(old[0].natural + 21);
});

/** Blocks of a generated paper: paragraphs, and a heading now and then. */
function paper(n: number, seed: number, f: Frame): Block[] {
  const rnd = seeded(seed);
  return Array.from({ length: n }, (_, i): Block => {
    if (i > 0 && rnd() < 0.12)
      return {
        id: `h${i}`,
        kind: 'heading',
        lines: 1,
        lineHeight: q(f.lineH * 1.3),
        space: q(f.lineH * 1.5),
      };
    if (rnd() < 0.05)
      return {
        id: `x${i}`,
        kind: 'box',
        height: q(f.lineH * (2 + rnd() * 6)),
        space: q(f.lineH / 2),
      };
    return { id: `p${i}`, kind: 'text', lines: 1 + Math.floor(rnd() * 14), lineHeight: f.lineH };
  });
}

const rules = { leading: ARTICLE.lineH, club: 150, widow: 150 };

test('an edited paragraph keeps its heading fit while a later paragraph is edited', () => {
  const paragraph = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));
  const opening = paragraph('Opening paragraph.');
  const doc = schema.nodes.doc.create(null, [opening, paragraph('Later paragraph.')]);
  const first = new Transform(doc).insert(1, schema.text('The '));
  const held = { node: first.doc.child(0), start: 0 };
  expect(keepsParagraph({ node: opening, start: 0 }, held, first.mapping)).toBe(true);

  const second = new Transform(first.doc).insert(held.node.nodeSize + 1, schema.text('A '));
  const after = { node: second.doc.child(0), start: 0 };
  expect(after.node).toBe(held.node);
  expect(keepsParagraph(held, after, second.mapping)).toBe(true);

  const prefix = paragraph('Inserted paragraph.');
  const shifted = new Transform(second.doc).insert(0, prefix);
  const moved = { node: shifted.doc.child(1), start: prefix.nodeSize };
  expect(moved.node).toBe(held.node);
  expect(keepsParagraph(after, moved, shifted.mapping)).toBe(false);
});

test('a heading after a fixed crop keeps the pitch to the next fixed paragraph', () => {
  const style: Stacked = { kind: 'heading', key: 'opening', level: 1, base: 15, depth: 5 };
  const bodyStyle: Stacked = { kind: 'text', base: 14, depth: 4 };
  const frameWithGap = (above: number | null, below: number | null): Frame => ({
    ...ARTICLE,
    heads: {
      ...ARTICLE.heads,
      1: { ...ARTICLE.heads[1], own: new Map([['opening', { above, below }]]) },
    },
  });
  const f = frameWithGap(null, 24);
  const crop: Block = {
    id: 'crop',
    kind: 'box',
    preserveHeight: true,
    height: 67,
    at: [{ slice: 0, top: 10 }],
  };
  const heading: Block = { id: 'heading', kind: 'heading', lines: 1, lineHeight: 20, space: 31 };
  const body: Block = {
    id: 'body',
    kind: 'text',
    lines: 2,
    at: [
      { slice: 0, top: 129 },
      { slice: 0, top: 147 },
    ],
    space: spaceBetween(style, bodyStyle, f),
  };
  const blocks = [crop, heading, body];
  const measurement = {
    fontVersion: 0,
    stackedAt: (b: number) => (b === 1 ? style : b === 2 ? bodyStyle : undefined),
    paragraphContinues: (b: number) => b === 2,
  };
  const noHeadingPitch = place(blocks, rules, f);
  const placed = place(blocks, rules, f, undefined, undefined, measurement);
  expect(placed.blocks[0].shown).toEqual(noHeadingPitch.blocks[0].shown);
  expect(placed.blocks[2].shown).toEqual(noHeadingPitch.blocks[2].shown);
  const headingBaseOf = (layout: typeof placed) =>
    rowBox(layout.blocks[1], 0, 20, f).y + style.base;
  const headingBase = headingBaseOf(placed);
  const bodyBase = placed.blocks[2].shown![0] + bodyStyle.base;
  expect(bodyBase - headingBase).toBe(24);

  const edited = [...blocks.slice(0, 2), { ...body, id: 'edited', changed: true, at: undefined }];
  const held = place(edited, rules, f, placed, undefined, measurement);
  expect(headingBaseOf(held)).toBe(headingBase);
  const landed = place(blocks, rules, f, held, undefined, measurement);
  expect(headingBaseOf(landed)).toBe(headingBase);
  expect(landed.blocks[2].shown![0] + bodyStyle.base - headingBaseOf(landed)).toBe(24);

  const picture: Block = {
    id: 'float',
    kind: 'box',
    float: true,
    height: 2,
    at: [{ slice: 0, top: 105 }],
  };
  const taller = [{ ...crop, height: 95 }, { ...heading, space: 2 }, body];
  const tight = place(taller, rules, f);
  expect(tight.pag.places[0].fixed).toBe(0);
  expect(tight.pag.places[1].set).toBeUndefined();
  expect(tight.pag.places[2].fixed).toBe(0);
  const cases: { description: string; blocks: Block[]; frame: Frame }[] = [
    { description: 'no measured following pitch', blocks, frame: frameWithGap(null, null) },
    { description: 'a measured preceding pitch', blocks, frame: frameWithGap(30, 24) },
    {
      description: 'no fixed paragraph',
      blocks: [crop, heading, { ...body, at: undefined }],
      frame: f,
    },
    {
      description: 'an intervening column break',
      blocks: [crop, heading, { ...body, at: body.at!.map((a) => ({ ...a!, slice: 1 })) }],
      frame: f,
    },
    { description: 'a taller crop', blocks: taller, frame: f },
    { description: 'a held picture above the heading', blocks: [...blocks, picture], frame: f },
  ];
  for (const control of cases) {
    const before = place(control.blocks, rules, control.frame);
    const after = place(control.blocks, rules, control.frame, undefined, undefined, measurement);
    expect(after.blocks, control.description).toEqual(before.blocks);
  }

  const levelThree = { ...f, heads: { ...f.heads, 3: f.heads[1] } };
  const levelFour = {
    ...measurement,
    stackedAt: (b: number) => (b === 1 ? { ...style, level: 4 } : measurement.stackedAt(b)),
  };
  expect(place(blocks, rules, levelThree, undefined, undefined, levelFour).blocks).toEqual(
    place(blocks, rules, levelThree).blocks,
  );
  const list = {
    ...measurement,
    stackedAt: (b: number) =>
      b === 2 ? { ...bodyStyle, kind: 'list' as const } : measurement.stackedAt(b),
  };
  expect(place(blocks, rules, f, undefined, undefined, list).blocks).toEqual(noHeadingPitch.blocks);

  const unmeasuredEdit = place(edited, rules, f);
  const structuralEdit = { ...measurement, paragraphContinues: () => false };
  const newFont = { ...measurement, fontVersion: 1 };
  expect(headingBaseOf(place(edited, rules, f, placed, undefined, structuralEdit))).toBe(
    headingBaseOf(unmeasuredEdit),
  );
  expect(headingBaseOf(place(edited, rules, f, placed, undefined, newFont))).toBe(
    headingBaseOf(unmeasuredEdit),
  );
  expect(headingBaseOf(place(edited, rules, { ...f }, placed, undefined, measurement))).toBe(
    headingBaseOf(unmeasuredEdit),
  );
  const changedCrop = [{ ...crop, height: crop.height! + 1 }, ...edited.slice(1)];
  expect(place(changedCrop, rules, f, placed, undefined, measurement).blocks).toEqual(
    place(changedCrop, rules, f).blocks,
  );
  const nextParagraph: Block = {
    id: 'next',
    kind: 'text',
    lines: 1,
    at: [{ slice: 0, top: 190 }],
  };
  const editedWithPicture = [...edited, nextParagraph, picture];
  expect(place(editedWithPicture, rules, f).pag.places.at(-1)?.apart).toBe(true);
  expect(place(editedWithPicture, rules, f, placed, undefined, measurement).blocks).toEqual(
    place(editedWithPicture, rules, f).blocks,
  );
});

test('a heading that flows to a column head keeps the PDF baseline and the pitch below it', () => {
  const f = { ...ARTICLE, cols: 2, colH: 157.25, lineH: 16 };
  const rules = { leading: f.lineH, club: 150, widow: 150 };
  const headingBaseline = 15;
  const bodyBaseline = 12;
  const texBaseline = 11.953125;
  const headingHeight = 19.140625;
  const headingGap = 9.71875;
  const blocks = (typed: number, baseline = headingBaseline, gap = headingGap): Block[] => [
    {
      id: 'printed',
      kind: 'text',
      lines: 3,
      at: [0, 16, 32].map((top) => ({ slice: 0, top })),
    },
    { id: 'edited', kind: 'text', changed: true, lines: typed },
    {
      id: 'heading',
      kind: 'heading',
      lines: 1,
      lineHeight: headingHeight,
      space: 11.59375,
      columnStart: texBaseline - baseline,
    },
    { id: 'body', kind: 'text', lines: 1, space: gap },
    { id: 'continuation', kind: 'text', lines: 11 },
  ];

  const before = place(blocks(3), rules, f);
  const after = place(blocks(4), rules, f, before);
  expect(before.blocks[2]!.slice).toBe(0);
  expect(after.blocks[2]!.slice).toBe(1);
  expect(after.blocks[3]!.slice).toBe(1);
  expect(after.blocks[4]!.splits[0]?.row).toBe(7);

  const head = rowBox(after.blocks[2]!, 0, headingHeight, f).y + headingBaseline;
  const body = rowBox(after.blocks[3]!, 0, f.lineH, f).y + bodyBaseline;
  expect(head).toBeCloseTo(target(1, f).y + texBaseline, 6);
  expect(body - head).toBeCloseTo(headingHeight - headingBaseline + headingGap + bodyBaseline, 6);

  const beforeHead = rowBox(before.blocks[2]!, 0, headingHeight, f).y;
  const beforeBody = rowBox(before.blocks[3]!, 0, f.lineH, f).y;
  expect(beforeBody - beforeHead).toBeCloseTo(headingHeight + headingGap, 6);
  expect(beforeHead).toBeCloseTo(target(0, f).y + 6 * f.lineH + 11.59375, 6);

  // A face with its baseline a pixel lower changes the glue, not the resulting printed pitch.
  const anotherFace = place(blocks(4, headingBaseline + 1, headingGap + 1), rules, f);
  expect(anotherFace.blocks[4]!.splits[0]?.row).toBe(7);
  expect(rowBox(anotherFace.blocks[2]!, 0, headingHeight, f).y + headingBaseline + 1).toBeCloseTo(
    head,
    6,
  );
  expect(rowBox(anotherFace.blocks[3]!, 0, f.lineH, f).y + bodyBaseline).toBeCloseTo(body, 6);
  const withoutOrigin = blocks(4, headingBaseline + 1, headingGap + 1);
  withoutOrigin[2]!.columnStart = undefined;
  expect(place(withoutOrigin, rules, f).blocks[4]!.splits[0]?.row).toBe(6);
});

test('a shifted paragraph keeps its starting position when its continuation rejoins the build', () => {
  const step = 10;
  const frame = { ...ARTICLE, cols: 2, colH: 100, lineH: step };
  const rows = (slice: number, top: number, count: number) =>
    Array.from({ length: count }, (_, row) => ({ slice, top: top + row * step }));
  const blocks: Block[] = [
    { id: 'edited', kind: 'text', lines: 3, built: 2, changed: true },
    {
      id: 'continued',
      kind: 'text',
      lines: 8,
      space: 0,
      at: [...rows(0, 27, 6), ...rows(1, 0, 2)],
    },
  ];
  const { blocks: placed, pag } = place(blocks, { ...rules, leading: step }, frame);
  expect(pag.places[1]).toMatchObject({ slice: 0, set: 37, fixed: 6 });
  expect(rowBox(placed[1], 0, step, frame)).toMatchObject({ slice: 0, y: target(0, frame).y + 37 });
  expect(rowBox(placed[1], 6, step, frame)).toMatchObject({ slice: 1, y: target(1, frame).y });
});

test.each([true, false, null])(
  'the measured column foot follows the frame flush-bottom policy (%s)',
  (flushBottom) => {
    const step = 10;
    const frame = { ...ARTICLE, cols: 2, colH: 100, lineH: step, flushBottom };
    const blocks: Block[] = [
      { id: 'before', kind: 'text', lines: 1, at: [{ slice: 0, top: 0 }] },
      { id: 'edited', kind: 'text', lines: 4, built: 5, changed: true },
      {
        id: 'verbatim',
        kind: 'box',
        height: 10,
        preserveHeight: true,
        at: [{ slice: 0, top: 61.25 }],
      },
      {
        id: 'continued',
        kind: 'text',
        lines: 4,
        space: 5,
        at: [
          { slice: 0, top: 80.125 },
          { slice: 0, top: 90.125 },
          { slice: 1, top: 0 },
          { slice: 1, top: 10 },
        ],
      },
    ];
    const { blocks: placed } = place(blocks, { ...rules, leading: step }, frame);
    expect(rowBox(placed[2], 0, step, frame)).toMatchObject({
      slice: 0,
      y: target(0, frame).y + 51.25,
    });
    expect(rowBox(placed[3], 0, step, frame)).toMatchObject({
      slice: 0,
      y: target(0, frame).y + (flushBottom ? 80.125 : 70.125),
    });
    expect(rowBox(placed[3], 2, step, frame)).toMatchObject({ slice: 1, y: target(1, frame).y });
  },
);

test('a paragraph split into the second column starts below the spanning title', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const room = 4 * f.lineH;
  const blocks: Block[] = [
    { id: 'title', kind: 'box', height: room, span: 2, at: [{ slice: 0, top: 0 }] },
    { id: 'prose', kind: 'text', lines: 10, changed: true },
  ];
  const { blocks: placed } = place(blocks, rules, f);
  const prose = placed[1];
  const split = prose.splits[0];
  expect(split.slice).toBe(1);
  expect(rowBox(prose, split.row, f.lineH, f).y).toBeCloseTo(target(1, f).y + room);
  const previous = rowBox(prose, split.row - 1, f.lineH, f).y;
  expect(previous + f.lineH + split.jump).toBeCloseTo(target(1, f).y + room);
});

test('a heading below a spanning title keeps the ordinary clearance above it', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const titleHeight = 4 * f.lineH;
  const blocks: Block[] = [
    { id: 'title', kind: 'box', height: titleHeight, span: 2, at: [{ slice: 0, top: 0 }] },
    { id: 'heading', kind: 'heading', columnStart: -3, lines: 1, space: 8 },
    { id: 'body', kind: 'text', lines: 1, changed: true },
  ];
  const heading = place(blocks, rules, f).blocks[1]!;
  expect(rowBox(heading, 0, f.lineH, f).y).toBeCloseTo(target(0, f).y + titleHeight + 8, 6);
});

test('a heading that flows below a float keeps the clearance of the next column', () => {
  const f = { ...ARTICLE, cols: 2, colH: 156, lineH: 16 };
  const displayedHeight = 32;
  const blocks: Block[] = [
    { id: 'printed', kind: 'text', lines: 3, at: [0, 16, 32].map((top) => ({ slice: 0, top })) },
    { id: 'float', kind: 'box', height: displayedHeight, float: true, at: [{ slice: 1, top: 0 }] },
    { id: 'edited', kind: 'text', lines: 5, changed: true },
    { id: 'heading', kind: 'heading', columnStart: -3, lines: 1, space: 8 },
    { id: 'body', kind: 'text', lines: 4 },
  ];
  const placed = place(blocks, { ...rules, leading: f.lineH }, f).blocks;
  expect(placed[1]!.apart).toBe(true);
  expect(placed[3]!.slice).toBe(1);
  expect(rowBox(placed[3]!, 0, f.lineH, f).y).toBeCloseTo(target(1, f).y + displayedHeight + 8, 6);
});

// ICML's appendix: `\newpage \appendix \onecolumn`, then one column across the whole text.
test('after \\onecolumn a paragraph that runs onto the next sheet jumps once, over the empty second column', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const lh = f.lineH;
  const blocks: Block[] = [
    { id: 'body', kind: 'text', lines: 5, changed: true },
    { id: 'appendix', kind: 'text', lines: 15, changed: true, whole: true },
    { id: 'after', kind: 'text', lines: 1, changed: true, whole: true },
  ];
  const { blocks: placed, slices } = place(blocks, rules, f);
  const app = placed[1];
  expect(slices).toBe(5);
  // Sheet 1, first column; then sheet 2's, in one jump from its tenth row.
  expect(app.slice).toBe(2);
  expect(app.splits).toEqual([{ row: 10, slice: 4, jump: expect.any(Number), head: 0 }]);
  expect(rowBox(app, 0, lh, f)).toMatchObject({ x: f.x, y: target(2, f).y });
  expect(rowBox(app, 9, lh, f).y + lh + app.splits[0].jump).toBeCloseTo(target(4, f).y, 6);
  expect(rowBox(app, 10, lh, f)).toMatchObject({ x: f.x, y: target(4, f).y });
  // The galley goes on below its last row, in slice 4.
  expect(placed[2].top + placed[2].pad).toBeCloseTo(4 * f.colH + 5 * lh, 6);
});

test('after \\onecolumn a float the build set apart is drawn as wide as the text, as main drew it', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const lh = f.lineH;
  const rows = (slice: number, from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ slice, top: (from + i) * lh }));
  // A figure LaTeX set at the head of the appendix's page, above the paragraph written before it.
  const blocks: Block[] = [
    { id: 'body', kind: 'text', lines: 5, lineHeight: lh, at: rows(0, 0, 5) },
    { id: 'app', kind: 'text', lines: 4, lineHeight: lh, whole: true, at: rows(2, 4, 4) },
    { id: 'figure', kind: 'box', height: 3 * lh, whole: true, float: true, at: rows(2, 0, 1) },
    { id: 'after', kind: 'text', lines: 2, lineHeight: lh, whole: true },
  ];
  const { blocks: placed } = place(blocks, rules, f);
  expect(placed[2]).toMatchObject({ slice: 2, apart: true });
  expect(apartWidth(placed[2], f)).toBeCloseTo(wholeOf(f).colW, 6);
  // In a page of columns, a float is as wide as the columns it covers.
  const two = place(
    blocks.map((b) => ({ ...b, whole: undefined })),
    rules,
    f,
  );
  expect(two.blocks[2].apart).toBe(true);
  expect(apartWidth(two.blocks[2], f)).toBeCloseTo(f.colW, 6);
});

test('a press beside the rows of a page across the whole text looks in its first column, the last before \\twocolumn too', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const blocks: Block[] = [
    { id: 'body', kind: 'text', lines: 5, changed: true },
    { id: 'app', kind: 'text', lines: 15, changed: true, whole: true },
    { id: 'tw', kind: 'box', height: 0, changed: true, whole: true },
    { id: 'back', kind: 'text', lines: 12, changed: true },
  ];
  const { pag } = place(blocks, rules, f);
  expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
    [0, 0],
    [1, 0], // empty: \onecolumn starts the next sheet
    [1, 0],
    [1, 10], // empty
    [1, 10],
    [3, 0], // empty: the last page across the whole text, \twocolumn starts the next
    [3, 0],
    [3, 10],
  ]);
  // A press in a second column: the first's rows where the page is across the whole text, and
  // where the sheet before it ends; its own where the page has two columns.
  expect([1, 3, 5, 7].map((k) => pressSlice(pag, k, f.cols))).toEqual([0, 2, 4, 7]);
  expect([0, 2, 4, 6].map((k) => pressSlice(pag, k, f.cols))).toEqual([0, 2, 4, 6]);
});

test('a block switches to one column across the text after \\onecolumn, and back after \\twocolumn', () => {
  const raw = (src: string, label = '') => schema.nodes.raw_block!.create({ src, label });
  const inline = (src: string) => schema.nodes.raw_inline!.create({ src });
  const para = (...kids: PMNode[]) => schema.nodes.paragraph!.create(null, kids);
  // ICML's: the commands of a paragraph of their own.
  const icml = para(
    inline('% APPENDIX'),
    schema.text(' '),
    inline('\\newpage'),
    schema.text(' '),
    inline('\\appendix'),
    schema.text(' '),
    inline('\\onecolumn'),
  );
  expect(columnSwitch(icml)).toBe('one');
  expect(columnSwitch(raw('\\onecolumn', 'onecolumn'))).toBe('one');
  expect(columnSwitch(raw('\\twocolumn'))).toBe('two');
  expect(columnSwitch(raw('\\twocolumn[\n\\icmltitle{A}\n]', 'twocolumn'))).toBe('two');
  // Not in a comment, a verbatim, another command's name, or text.
  expect(columnSwitch(raw('% \\onecolumn for the appendix', 'comment'))).toBeNull();
  expect(columnSwitch(raw('\\begin{verbatim}\n\\onecolumn\n\\end{verbatim}'))).toBeNull();
  expect(columnSwitch(raw('\\onecolumnfoo'))).toBeNull();
  expect(columnSwitch(para(schema.text('the onecolumn option')))).toBeNull();
});

test('only a \\onecolumn TeX runs where it stands turns the page: not in the preamble, a definition, braces, \\verb, or \\iffalse', () => {
  /** The blocks set across the whole text, walked as the view walks the document. */
  const across = (body: string, preamble = '') => {
    const doc = projector(schema)(
      model(
        parse(
          `\\documentclass[twocolumn]{article}\n${preamble}\\begin{document}\n\n${body}\n\n\\end{document}\n`,
        ),
      ),
    );
    const turns = columnTurns();
    let on = false;
    const out: string[] = [];
    doc.forEach((node) => {
      if (on) out.push(node.type.name === 'raw_block' ? node.attrs.src.trim() : node.textContent);
      const turn = turns(node);
      if (turn) on = turn === 'one';
    });
    return out;
  };
  // ICML's appendix, and a `\\onecolumn` after a `\\fi`: these turn it.
  expect(across('First.\n\n\\newpage \\appendix \\onecolumn\n\n\\section{A}\nApp.')).toEqual([
    'A',
    'App.',
    '\\end{document}',
  ]);
  expect(across('\\iffalse\nHidden.\n\\fi\n\n\\onecolumn\n\nApp.')).toEqual([
    'App.',
    '\\end{document}',
  ]);
  // In the preamble, defined or patched in: TeX runs it later, if ever.
  expect(
    across('First.\n\nSecond.', '\\newcommand{\\appendixpage}{\\clearpage\\onecolumn}\n'),
  ).toEqual([]);
  expect(across('First.', '\\let\\origonecolumn\\onecolumn\n')).toEqual([]);
  expect(
    across('\\twocolumn[\\title{T}]\n\nFirst.', '\\pretocmd{\\appendix}{\\onecolumn}{}{}\n'),
  ).toEqual([]);
  // Defined in the body, in braces, printed as written.
  for (const kept of [
    '\\newcommand{\\app}{\\onecolumn}',
    '\\newcommand\\app\\onecolumn',
    '\\renewcommand*{\\app}[1][x]{\\clearpage\\onecolumn #1}',
    '\\def\\app#1{\\onecolumn}',
    '\\let\\a=\\onecolumn',
    '\\apptocmd{\\appendix}{\\onecolumn}{}{}',
    '{\\onecolumn}',
    'Use \\verb|\\onecolumn| to switch.',
    'Use \\verb*+\\onecolumn+ or \\lstinline[language=TeX]{\\onecolumn} to switch.',
  ])
    expect(across(`${kept}\n\nAfter.`), kept).toEqual([]);
  // Skipped by `\\iffalse`, to its `\\fi`: one of its own, one that ends a paragraph, nested.
  expect(across('\\iffalse\n\\onecolumn\n\\fi\n\nAfter.')).toEqual([]);
  expect(
    across(
      '\\iffalse\n\\newpage\n\\appendix\n\\onecolumn\n\\section{Hidden}\nHidden text.\n\\fi\n\n\\section{Conclusion}\nEnd.',
    ),
  ).toEqual([]);
  expect(across('\\iffalse\n\\ifdefined\\x\n\\fi\n\\onecolumn\n\\fi\n\nAfter.')).toEqual([]);
});

test('every slice starts a whole number of columns down the galley', () => {
  const f = ARTICLE;
  for (const seed of [1, 2, 3, 4, 5]) {
    const blocks = paper(300, seed, f);
    const { pag, blocks: placed, slices } = place(blocks, rules, f);
    expect(slices).toBe(pag.slices.length);
    // The galley is the blocks' boxes one after another.
    placed.forEach((p, b) => {
      if (b > 0) expect(p.top).toBe(placed[b - 1].top + placed[b - 1].height);
    });
    for (const [k, col] of pag.columns.entries()) {
      const p = placed[col.block];
      const lh = blocks[col.block].lineHeight ?? rules.leading;
      // The galley y of the slice's first row, as the browser lays it out: a split block's
      // later rows come after the room left in each column before them.
      let extra = 0;
      for (const [i, s] of p.splits.entries()) {
        if (s.row > col.line) break;
        extra += f.colH - (p.top + p.pad + s.row * lh + extra - (p.slice + i) * f.colH);
      }
      const y = p.top + p.pad + col.line * lh + extra;
      expect(y).toBeCloseTo(k * f.colH, 6);
      // No slice holds more than a column.
      const next = pag.columns[k + 1];
      if (next) expect(pag.slices[k].bottom - pag.slices[k].top).toBeLessThanOrEqual(f.colH + 1e-6);
    }
  }
});

// P15b: a list whose item goes on at the head of the next column, beside it. The item's later
// rows are moved there by a jump in the flow that goes up (view.ts, decorate), so the item's own
// lines end above its top; a box in the browser is never less than nothing high, so the next item
// began at that item's top, over the lines of the one before it (DAWN's page 2 in two columns).
test('the items after a list item that goes on into the next column start where their rows are', () => {
  const f = { ...ARTICLE, cols: 2, colH: 10 * ARTICLE.lineH };
  const lh = f.lineH;
  const blocks: Block[] = [
    { id: 'prose', kind: 'text', lines: 5, changed: true },
    { id: 'list', kind: 'text', lines: 12, changed: true },
  ];
  const p = place(blocks, rules, f).blocks[1];
  expect(p.splits).toHaveLength(1);
  const r = p.splits[0].row;
  expect(r).toBeGreaterThan(1);
  expect(r).toBeLessThan(8);
  expect(p.splits[0].jump).toBeLessThan(0);
  // Its second item has the column's last row and the next column's first two.
  const items = [
    { row: 0, lines: r - 1 },
    { row: r - 1, lines: 3 },
    { row: r + 2, lines: 2 },
    { row: r + 4, lines: 12 - (r + 4) },
  ];
  const margins = itemMargins(p, items, lh);
  // As the browser lays the items out: each below the one before, by its margin, and no item's
  // box less than nothing high.
  let bottom = p.top + offset(p.slice, f).y + p.pad;
  items.forEach((it, i) => {
    const top = bottom + (i > 0 ? (margins[i] ?? 0) : 0);
    let y = top;
    for (let li = 0; li < it.lines; li++) {
      if (li > 0) y += lh + (jumpAt(p, it.row + li) ?? 0);
      expect(y, `row ${it.row + li}, item ${i + 1}`).toBeCloseTo(
        rowBox(p, it.row + li, lh, f).y,
        6,
      );
    }
    bottom = top + Math.max(0, y + lh - top);
  });
});

test('the rows of a split block are shown at the head of the slice they are in', () => {
  const f = ARTICLE;
  const blocks = paper(400, 11, f);
  const { blocks: placed } = place(blocks, rules, f);
  let seen = 0;
  placed.forEach((p, b) => {
    const lh = blocks[b].lineHeight ?? rules.leading;
    // Shown y of row r inside the block's box, the jumps before it in the flow.
    const flow = (row: number) =>
      p.top +
      offset(p.slice, f).y +
      p.pad +
      row * lh +
      p.splits.filter((s) => s.row <= row).reduce((a, s) => a + s.jump, 0);
    for (const s of p.splits) {
      seen++;
      expect(flow(s.row)).toBeCloseTo(target(s.slice, f).y, 6);
      expect(rowBox(p, s.row, lh, f).y).toBeCloseTo(target(s.slice, f).y, 6);
      expect(sliceOfRow(p, s.row).slice).toBe(s.slice);
    }
    // And every row is where rowBox says, in its slice's column.
    for (let row = 0; row < (blocks[b].kind === 'box' ? 1 : blocks[b].lines!); row++) {
      const box = rowBox(p, row, lh, f);
      expect(flow(row)).toBeCloseTo(box.y, 6);
      expect(box.y).toBeGreaterThanOrEqual(target(box.slice, f).y - 1e-6);
      expect(box.y + lh).toBeLessThanOrEqual(target(box.slice, f).y + f.colH + 1e-6);
    }
  });
  expect(seen).toBeGreaterThan(5);
});

test('an edit re-places only from its block, and gives what placing afresh gives', () => {
  const f = ARTICLE;
  const blocks = paper(300, 3, f);
  const before = place(blocks, rules, f);
  const edited = blocks.slice();
  edited[150] = { ...blocks[150], id: 'edited', kind: 'text', lines: (blocks[150].lines ?? 1) + 1 };
  const again = place(edited, rules, f, before);
  const fresh = place(edited, rules, f);
  expect(again.blocks).toEqual(fresh.blocks);
  expect(again.pag.stats.from).toBeGreaterThan(0);
  // Blocks before the change keep their place.
  for (let b = 0; b < 140; b++) expect(again.blocks[b]).toEqual(before.blocks[b]);
});

test('rows a build set are shown where it set them, by the padding and the jumps in the flow', () => {
  const f = ARTICLE;
  for (const seed of [21, 22, 23]) {
    const plain = paper(200, seed, f);
    const { pag } = place(plain, rules, f);
    // The build's rows: where the page builder put them, a little closer together, as TeX's
    // \baselineskip is a hair less than the look's line (and kept to the layout unit).
    const blocks = plain.map((b, i): Block => {
      if (b.kind !== 'text') return b;
      const at = Array.from({ length: b.lines! }, (_, l) => {
        const slice = sliceOfLine(pag, i, l);
        const top = pag.tops[i] + l * b.lineHeight! - pag.slices[slice].top;
        return { slice, top: q(top * 0.996) };
      });
      // Now and then a row the build did not prove (in the slice of the row before it).
      const proven = at.map((a, l) =>
        l > 0 && i % 7 === 0 && a.slice === at[l - 1].slice ? null : a,
      );
      return { ...b, at: proven };
    });
    const { blocks: placed } = place(blocks, rules, f);
    let set = 0;
    let negative = 0;
    let unproven = 0;
    placed.forEach((p, b) => {
      // The galley is still the blocks' boxes one after another.
      if (b > 0) expect(p.top).toBeCloseTo(placed[b - 1].top + placed[b - 1].height, 9);
      const at = blocks[b].at;
      if (!at) return;
      set++;
      if (p.pad < 0) negative++;
      const lh = blocks[b].lineHeight!;
      // As the browser lays the block out: its padding (or margin), then each row a line high,
      // after the jump in the flow before it.
      let y = p.top + offset(p.slice, f).y + p.pad;
      let was = y;
      for (let row = 0; row < at.length; row++) {
        if (row > 0) y += lh + (jumpAt(p, row) ?? 0);
        // Where the build set it; a row it did not prove right under the one before.
        const a = at[row];
        const want = a ? target(a.slice, f).y + a.top : was + lh;
        if (!a) unproven++;
        expect(y).toBeCloseTo(want, 9);
        expect(rowBox(p, row, lh, f).y).toBeCloseTo(want, 9);
        if (a) expect(sliceOfRow(p, row).slice).toBe(a.slice);
        was = want;
      }
      // Inside a slice every jump is in the browser's layout unit: nothing adds up to a drift.
      p.jumps!.forEach((j, row) => {
        if (j !== undefined && sliceOfRow(p, row).slice === sliceOfRow(p, row - 1).slice)
          expect(j * 64).toBeCloseTo(Math.round(j * 64), 6);
      });
    });
    expect(set).toBeGreaterThan(100);
    expect(negative).toBeGreaterThan(0);
    expect(unproven).toBeGreaterThan(0);
  }
});

// G1-F22: what the settled paginator sets for itself. A float is out of the galley's flow, where
// the build set it; a block set in the room a build left is at `Place.set`, a box in `Place.room`.
test('a float takes no room in the galley, and the block after it goes on from the text before it', () => {
  const f: Frame = ARTICLE;
  const rules = { leading: f.lineH, club: 150, widow: 150 };
  const at = (slice: number, top: number, rows: number) =>
    Array.from({ length: rows }, (_, i) => ({ slice, top: q(top + i * f.lineH) }));
  const blocks: Block[] = [
    { id: 'a', kind: 'text', lines: 3, at: at(0, 0, 3) },
    { id: 'b', kind: 'text', lines: 2, at: at(1, 200, 2) },
    // Written after "b", set by the build at the head of "b"'s page: a float.
    { id: 'table', kind: 'box', height: 120, at: [{ slice: 1, top: 0 }] },
    { id: 'c', kind: 'text', lines: 2, at: at(1, 300, 2) },
  ];
  const placed = place(blocks, rules, f);
  expect(placed.pag.places[2]).toMatchObject({ slice: 1, fixed: 0, apart: true });
  const table = placed.blocks[2]!;
  expect(table.apart).toBe(true);
  expect(table.shown).toEqual([target(1, f).y]);
  expect(table.height).toBe(120);
  // The galley is where it was: "c" starts where "b" ended, and is shown where the build set it.
  expect(table.top).toBe(placed.blocks[1]!.top + placed.blocks[1]!.height);
  expect(placed.blocks[3]!.top).toBe(table.top);
  expect(rowBox(placed.blocks[3]!, 0, f.lineH, f).y).toBe(target(1, f).y + 300);
  expect(rowBox(table, 0, 120, f)).toMatchObject({ slice: 1, y: target(1, f).y });
});

test('a display in the room a build left for it is drawn there, in that room', () => {
  const f: Frame = ARTICLE;
  const rules = { leading: f.lineH, club: 150, widow: 150 };
  const h = 4 * f.lineH;
  const room = q(h - 3);
  const blocks: Block[] = [
    { id: 'a', kind: 'text', lines: 2, at: [0, 1].map((i) => ({ slice: 0, top: i * f.lineH })) },
    { id: 'eq', kind: 'box', height: h, space: q(f.lineH / 2) },
    { id: 'b', kind: 'text', lines: 1, at: [{ slice: 0, top: q(2 * f.lineH + room) }] },
  ];
  const placed = place(blocks, rules, f);
  expect(placed.pag.places[1]).toEqual({ slice: 0, splits: [], set: 2 * f.lineH, room });
  // No glue above it (the room is less than its height), and its box is the room.
  expect(placed.blocks[1]).toMatchObject({ pad: 0, height: room });
  expect(rowBox(placed.blocks[1]!, 0, room, f).y).toBe(target(0, f).y + 2 * f.lineH);
  expect(rowBox(placed.blocks[2]!, 0, f.lineH, f).y).toBe(target(0, f).y + 2 * f.lineH + room);
});
