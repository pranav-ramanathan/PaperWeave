// Pages, settling (P21, DESIGN 4.5): carrying a build's line map to the text as it is now, the
// lines a pinned block is drawn with, and the settler under every order in which builds, maps,
// keys and edits can arrive, with what the status then says (honest.ts; its own cases are in
// honest.test.ts).
import { schema } from '@paperweave/bridge';
import { blockHash, lineMap, parse, parsePrelude, parseSyncTeX } from '@paperweave/latex';
import type { LineMap, LineMapPage } from '@paperweave/latex';
import type { Build } from '@paperweave/server';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { DecorationSet } from '@tiptap/pm/view';
import { describe, expect, test, vi } from 'vitest';
import { replica } from '../../../../packages/bridge/src/harness';
import { looks } from '../../../../packages/layout/src/fixtures';
import { builds, pdfNow, resetPdf, textChanged } from '../pdfstate';
import { asBuilt, asBuiltHeadings, carry, contentOffset, type Here, printedSpan } from './carry';
import { type FeatureEnv, mountFeatures } from './feature';
import { headingProof } from './features/settle';
import { AHEAD, BUILDING, BUILT, MATCHES, pageStatus } from './honest';
import {
  ATOM,
  drawnWidth,
  FIT,
  type Line,
  type Measure,
  type Para,
  type Setting,
  widthOf,
} from './lines';
import { rolesOf } from './pageone';
import {
  type Heard,
  heardBuilds,
  HOLD_MS,
  QUIET_MS,
  type Pin,
  pinnedLines,
  provedOf,
  RETRY_MS,
  ownLookAfter,
  type SettleDeps,
  settler,
  tooWide,
  untilMade,
} from './settle';
import { ARTICLE, frameFromLook, PX } from './sheets';
import { rowBox } from './slices';
import { lay, partOf, typingOf } from './view';
import { pageShows } from './shown';

// ---------------------------------------------------------------- A build, typeset by hand
// As linemap.test.ts does it: each line a line box, each word a text item and an `x` record
// tagged with the source line TeX was reading when it set it.

const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const HEIGHT = 792;
type Word = { t: string; line: number };
type TLine = { y: number; box: number; words: Word[] };
const w = (t: string, line: number): Word => ({ t, line });

function built(src: string, lines: TLine[]): LineMap {
  const sync = [
    'SyncTeX Version:1',
    'Input:1:/work/./main.tex',
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'Content:',
    '{1',
    `[1,1:${at(72, 700)}:${pt(300)},${pt(650)},0`,
  ];
  const items: LineMapPage['items'] = [];
  for (const line of lines) {
    sync.push(`(1,${line.box}:${at(72, line.y)}:${pt(300)},${pt(8)},${pt(2)}`);
    let x = 72;
    for (const word of line.words) {
      const width = 5 * word.t.length;
      sync.push(`x1,${word.line}:${at(x, line.y)}`, `g1,${word.line}:${at(x + width, line.y)}`);
      items.push({ str: word.t, transform: [10, 0, 0, 10, x, HEIGHT - line.y], width, height: 10 });
      x += width + 3;
    }
    sync.push(')');
  }
  sync.push(']', '}1', 'Postamble:', '');
  return lineMap({
    revision: 'rev',
    sync: parseSyncTeX(sync.join('\n')),
    pages: [{ view: [0, 0, 612, HEIGHT], items }],
    texts: { 'main.tex': src },
  });
}

// Two paragraphs, the first on three lines (its last word in \emph), the second on one.
const SRC = 'Alpha beta gamma delta\nepsilon zeta eta \\emph{theta}\n\nNext para here and there.\n';
const LINES: TLine[] = [
  { y: 100, box: 3, words: [w('Alpha', 1), w('beta', 1), w('gamma', 1)] },
  { y: 112, box: 3, words: [w('delta', 1), w('epsilon', 2), w('zeta', 2)] },
  { y: 124, box: 3, words: [w('eta', 3), w('theta', 3)] },
  {
    y: 148,
    box: 5,
    words: [w('Next', 4), w('para', 4), w('here', 4), w('and', 4), w('there.', 4)],
  },
];
const MAP = built(SRC, LINES);
const LOWER_MAP: LineMap = {
  ...MAP,
  blocks: MAP.blocks.map((block) => ({
    ...block,
    lines: block.lines.map((line) => ({ ...line, y: line.y + 12 })),
  })),
};

/** The text blocks of a source as the view gives them, named by their first word. */
function here(src: string): Here<string>[] {
  const out: Here<string>[] = [];
  for (const b of parse(src).blocks) {
    if (b.body.kind === 'para')
      out.push({
        node: b.body.text.trim().split(/\s/)[0],
        text: b.body.text,
        pieces: b.body.pieces,
        start: b.start,
      });
  }
  return out;
}

/** The editor content of a source's paragraph, as the projection shows it. */
function shownText(h: Here<string>) {
  let s = '';
  for (const p of h.pieces)
    if (p.k === 'text') s += h.text.slice(p.s, p.e);
    else if (p.k === 'ws' || p.k === 'esc') s += ' ';
    else if (p.k === 'atom') s += '\ufffc';
  return s;
}

describe('carry', () => {
  test("a block's printed span is where the worker hashed it (an \\emph's brace is not in it)", () => {
    const [a, b] = here(SRC);
    expect(printedSpan(a.text, a.pieces, a.start)).toEqual({
      from: MAP.blocks[0].from,
      to: MAP.blocks[0].to,
    });
    expect(MAP.blocks[0].to).toBe(SRC.indexOf('theta') + 5);
    expect(printedSpan(b.text, b.pieces, b.start)).toEqual({
      from: MAP.blocks[1].from,
      to: MAP.blocks[1].to,
    });
  });

  test('a paragraph of commands only, as the build saw it, is built: none of it reads as changed', () => {
    // An unedited paper said four paragraphs had "changed since the build": each printed fewer
    // than two letters (a `\verb` alone, a `\nocite`, a command between comments), so the map
    // had no block for it, and the page knows a paragraph as built only by its hash in the map.
    const src =
      'Alpha beta gamma.\n' +
      '\n' +
      '\\verb|\\runningtitle{...}|\n' +
      '\n' +
      '% A comment first.\n' +
      '\\nocite{key}\n' +
      '\n' +
      'Next para here.\n';
    const map = built(src, [
      { y: 100, box: 2, words: [w('Alpha', 1), w('beta', 1), w('gamma.', 1)] },
      { y: 160, box: 9, words: [w('Next', 8), w('para', 8), w('here.', 8)] },
    ]);
    const blocks = here(src);
    expect(blocks).toHaveLength(4);
    expect(map.blocks.map((b) => [b.confidence, b.why ?? ''])).toEqual([
      ['exact', ''],
      ['none', 'nothing to read'],
      ['none', 'nothing to read'],
      ['exact', ''],
    ]);
    expect(asBuilt(map.blocks, blocks).size).toBe(4);
    // Changed since: no longer built.
    const edited = here(src.replace('{key}', '{other}'));
    expect([...asBuilt(map.blocks, edited)]).not.toContain(edited[2].node);
  });

  test('unchanged text: every exact block is carried, its ends where the lines begin', () => {
    const blocks = here(SRC);
    const carried = carry(MAP.blocks, blocks, 'main.tex');
    expect(carried.map((c) => c.node)).toEqual(['Alpha', 'Next']);
    const shown = shownText(blocks[0]);
    const ends = carried[0].ends.map((e) => e.to);
    // Line 2 begins at "delta" (after a space), line 3 at "eta" (after the source's line end).
    expect(ends).toEqual([shown.indexOf('delta'), shown.indexOf(' eta ') + 1]);
    expect(carried[1].ends).toEqual([]);
  });

  test('an edited block is not carried; the others are, wherever the edit moved them', () => {
    const edited = SRC.replace('Next para', 'Next long para');
    expect(carry(MAP.blocks, here(edited)).map((c) => c.node)).toEqual(['Alpha']);
    // A paragraph put in before both: both are carried, moved.
    const before = `Brand new words come first.\n\n${SRC}`;
    const carried = carry(MAP.blocks, here(before));
    expect(carried.map((c) => c.node).sort()).toEqual(['Alpha', 'Next']);
    const alpha = here(before).find((h) => h.node === 'Alpha')!;
    expect(carried.find((c) => c.node === 'Alpha')!.ends[0].to).toBe(
      shownText(alpha).indexOf('delta'),
    );
  });

  test('the same text twice, once less now: neither is carried (it could be either)', () => {
    const twice = `${SRC}\nNext para here and there.\n`;
    const map = built(twice, [
      ...LINES,
      {
        y: 172,
        box: 7,
        words: [w('Next', 6), w('para', 6), w('here', 6), w('and', 6), w('there.', 6)],
      },
    ]);
    expect(map.blocks.filter((b) => b.confidence === 'exact')).toHaveLength(3);
    expect(carry(map.blocks, here(twice)).map((c) => c.node)).toEqual(['Alpha', 'Next', 'Next']);
    expect(carry(map.blocks, here(SRC)).map((c) => c.node)).toEqual(['Alpha']);
  });

  test('only exact blocks of this file are carried', () => {
    const partial = {
      ...MAP,
      blocks: MAP.blocks.map((b) => ({ ...b, confidence: 'partial' as const, lines: [] })),
    };
    expect(carry(partial.blocks, here(SRC))).toEqual([]);
    expect(carry(MAP.blocks, here(SRC), 'other.tex')).toEqual([]);
  });

  test('a content offset counts what the editor shows of each piece', () => {
    const [a] = here(SRC);
    const shown = shownText(a);
    for (const word of ['Alpha', 'delta', 'epsilon', 'eta', 'theta'])
      expect(contentOffset(a.pieces, a.text.indexOf(word))).toBe(shown.indexOf(word));
  });
});

// ---------------------------------------------------------------- Pinned lines

// Every character 7 px wide, a space 3 px.
const measure: Measure = (text) => [...text].reduce((s, c) => s + (c === ' ' ? 3 : 7), 0);
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });
const set: Setting = { width: 200, indent: 14, justify: true };

describe('pinnedLines', () => {
  test("lines end where TeX's do, justified to the column but the last", () => {
    const p = para('one two three four five sixty seven');
    const ends = [
      { to: 14, hyphen: false },
      { to: 30, hyphen: false },
    ];
    // A column the lines nearly fill: their spaces stretch, by half a space.
    const narrow = { ...set, width: 100 };
    const lines = pinnedLines(p, ends, narrow, measure)!;
    expect(lines.map((l) => p.text.slice(l.from, l.to))).toEqual([
      'one two three ',
      'four five sixty ',
      'seven',
    ]);
    expect(lines.map((l) => l.trail)).toEqual([1, 1, 0]);
    // The first line fills the width less the indent; the second the whole width.
    const filled = (i: number) => {
      const l = lines[i];
      const gaps = p.text.slice(l.from, l.to - l.trail).split(' ').length - 1;
      return l.natural + l.space * gaps;
    };
    expect(filled(0)).toBeCloseTo(100 - 14 - 0.02, 5);
    expect(filled(1)).toBeCloseTo(100 - 0.02, 5);
    expect(lines.map((l) => l.fit)).toEqual([undefined, undefined, undefined]);
    expect(lines[2].space).toBe(0);
  });

  test('a hyphenated end is inside a word, and is drawn with its hyphen', () => {
    const p = para('alpha beta gamma');
    const lines = pinnedLines(p, [{ to: 13, hyphen: true }], set, measure)!;
    expect(lines[0]).toMatchObject({ from: 0, to: 13, trail: 0, hyphen: true });
    expect(lines[0].natural).toBe(measure('alpha beta ga', 'f') + measure('-', 'f'));
  });

  // A line as the page draws it: each word space is the face's space at the letters' size and the
  // spacing added to it; the letters (all of this font's line) at the share `fit` of their size,
  // and what is drawn at its own size (`fixed`: an atom, a hyphen) at that.
  const gapOf = (l: Line) => (l.fit ?? 1) * 3 + l.space;
  const widthDrawn = (p: Para, l: Line, fixed = 0) => {
    const gaps = [...p.text.slice(l.from, l.to - l.trail)].filter((c) => c === ' ').length;
    return (l.fit ?? 1) * (l.natural - fixed) + fixed + gaps * l.space;
  };

  test("a TeX line wider than its column keeps word spaces of two thirds of the face's; its letters give the rest (line-fit)", () => {
    // "aaaaaaaaaaaaa bbbbbbbbbbbbb cccc" is 216 px with two gaps of 3 px: in 211.98 px (212 less
    // the line's slack) each gap would have to give 2.01 px, two thirds of a space. TeX never
    // shrinks a space below two thirds of itself (the owner's paper, edit 1: the landed line
    // was drawn "will bealmostentirelyelectronic,").
    const p = para('aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd');
    const [line] = pinnedLines(
      p,
      [{ to: 33, hyphen: false }],
      { ...set, width: 212, indent: 0 },
      measure,
    )!;
    expect(gapOf(line)).toBeGreaterThanOrEqual(2);
    expect(gapOf(line)).toBeLessThan(2.01);
    // The letters are drawn a little smaller, by less than 1%, and the line fills its column.
    expect(line.fit).toBeLessThan(1);
    expect(line.fit).toBeGreaterThan(0.99);
    expect(widthDrawn(p, line)).toBeCloseTo(212 - 0.02, 6);
  });

  test('a line no space or letter may fit: the least spaces and letters, too wide (G1-F18)', () => {
    const p = para('aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd');
    const [line] = pinnedLines(
      p,
      [{ to: 33, hyphen: false }],
      { ...set, width: 150, indent: 0 },
      measure,
    )!;
    expect(line.natural).toBeGreaterThan(150);
    expect(gapOf(line)).toBeCloseTo(2, 9);
    expect(line.fit).toBe(1 - FIT);
    expect(tooWide(p, [line], { ...set, width: 150, indent: 0 })).toBe(true);
  });

  test('lines too wide for their room even fitted are too wide: the block is not pinned (G1-F18)', () => {
    // 216 px, two gaps: at the least it is 0.97 * 216 + 2 * (2 - 0.97 * 3) = 207.70 px.
    const p = para('aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd');
    const ends = [{ to: 33, hyphen: false }];
    const at = (width: number) => ({ ...set, width, indent: 0 });
    const fits = pinnedLines(p, ends, at(208), measure)!;
    expect(gapOf(fits[0])).toBeGreaterThanOrEqual(2);
    expect(gapOf(fits[0])).toBeLessThan(2.01);
    expect(widthDrawn(p, fits[0])).toBeCloseTo(208 - 0.02, 6);
    expect(tooWide(p, fits, at(208))).toBe(false);
    // The tighter columns retain the same fit limits even when the line exceeds their room.
    for (const width of [207, 205]) {
      const over = pinnedLines(p, ends, at(width), measure)!;
      expect(gapOf(over[0])).toBeCloseTo(2, 9);
      expect(over[0].fit).toBe(1 - FIT);
      expect(widthDrawn(p, over[0])).toBeCloseTo(207.7, 6);
      expect(tooWide(p, over, at(width))).toBe(true);
    }
    // The first line's room is less its indent; the last line too may be too wide.
    expect(tooWide(p, fits, { ...at(208), indent: 14 })).toBe(true);
    const last = pinnedLines(p, [], at(200), measure)!;
    expect(tooWide(p, last, at(200))).toBe(true);
    expect(tooWide(p, last, at(260))).toBe(false);
  });

  function pinnedPart(node: PMNode, end: number, atomWidth: number) {
    const parts = mountFeatures([], {} as FeatureEnv);
    parts.inlineWidth.set('math_inline', () => atomWidth);
    const ctx: Parameters<typeof partOf>[3] = {
      f: ARTICLE,
      measure: Object.assign(measure.bind(null), { ascent: () => 0, clear: () => {} }),
      fonts: { of: () => 'f', atom: 'f', size: () => 10, families: new Set(), baseline: () => 0 },
      version: 0,
      mathsVersion: 0,
      texts: new WeakMap(),
      rows: new WeakMap(),
      units: new WeakMap(),
      ids: new WeakMap(),
      next: 0,
      held: new Set(),
      policy: 'first-fit',
      frozen: null,
      pins: new WeakMap([[node, { build: 'build', ends: [{ to: end, hyphen: false }] }]]),
      built: new WeakSet([node]),
      moved: new Set(),
      parts,
      wide: new WeakSet(),
      loose: new WeakSet(),
      charW: new Map(),
      boxH: new WeakMap(),
      sizes: 0,
      settled: new WeakMap(),
      provedLines: new WeakMap(),
      carried: null,
      boxAt: new WeakMap(),
    };
    const at = (width: number) => partOf(node, 1, { ...set, width, indent: 0 }, ctx, null, null);
    return { ctx, at };
  }

  test.each([
    ['a verbatim crop', '\\begin{verbatim}\na\n\\end{verbatim}', true],
    ['a title', '\\maketitle', true],
    ['a BibTeX reference list', '\\bibliography{refs}', false],
    ['a biblatex reference list', '\\printbibliography', false],
  ])('the gap above %s respects its wrapper', (_name, src, outside) => {
    const text = schema.nodes.paragraph.create(null, schema.text('The line above the crop.'));
    const crop = schema.nodes.raw_block.create({ src });
    const doc = schema.topNodeType.create(null, [text, crop]);
    const { ctx } = pinnedPart(text, 0, 0);
    const { f } = ctx;
    const x = f.x / PX;
    ctx.pins.set(text, {
      build: 'build',
      ends: [],
      lines: [{ page: 1, x, y: (f.y + 24) / PX, width: f.colW / PX }],
    });
    ctx.parts.role.push((node) =>
      node === crop
        ? { kind: 'box', height: 20, at: { page: 1, x, y: (f.y + 96) / PX } }
        : undefined,
    );

    for (const upTo of [0, 1]) {
      const layout = lay(doc, null, DecorationSet.empty, ctx, upTo, null);
      const { pad, height } = layout.placement.blocks[1]!;
      expect(pad).toBeGreaterThan(0);
      const decoration = layout.decos
        .find(text.nodeSize, doc.content.size)
        .find((item) => item.from === text.nodeSize && item.to === doc.content.size);
      const style = outside
        ? `height:${height - pad}px;padding-top:0;margin-top:${pad}px`
        : `height:${height}px;padding-top:${pad}px`;
      expect(decoration).toMatchObject({
        type: { attrs: { style } },
      });
    }
  });

  test('the view uses the paper’s hyphenation penalty before the next build', () => {
    const text = 'a hyphenation is real';
    const node = schema.nodes.paragraph.create(null, schema.text(text));
    const linesAt = (tex: ReturnType<typeof parsePrelude> | null) => {
      const look = { ...looks['article-basic'].look, tex };
      const { ctx, at } = pinnedPart(node, 0, 0);
      ctx.f = frameFromLook({ look });
      ctx.policy = 'tex';
      ctx.pins.delete(node);
      return at(measure('a hyphen-', 'f')).lines.map((line) => [line.to, line.hyphen]);
    };
    expect(linesAt(null)).toEqual([
      [8, true],
      [17, false],
      [text.length, false],
    ]);
    expect(linesAt(parsePrelude('PWLOOK1|hyphenpenalty=10000|PWEND'))).toEqual([
      [2, false],
      [14, false],
      [text.length, false],
    ]);
  });

  test('an abstract heading keeps its measured offset while the first paragraph is edited', () => {
    const paragraph = (words: string) => schema.nodes.paragraph.create(null, schema.text(words));
    const heading = schema.nodes.raw_block.create({ src: '\\begin{abstract}', label: 'abstract' });
    const body = paragraph('The abstract summarizes the result.');
    const end = schema.nodes.raw_block.create({ src: '\\end{abstract}', label: 'end' });
    const doc = schema.topNodeType.create(null, [heading, body, end]);
    const { ctx } = pinnedPart(body, 0, 0);
    const { f } = ctx;
    const pitch = 27;
    const pin = (node: PMNode, baseline: number) => {
      ctx.pins.set(node, {
        build: 'build',
        ends: [],
        lines: [{ page: 1, x: f.x / PX, y: baseline / PX, width: f.colW / PX }],
      });
      ctx.built.add(node);
    };
    ctx.abstractTitlePitch = pitch;
    const look = { size: 10, lineH: f.lineH, margin: 0, indent: 0 };
    let roles = rolesOf(doc, look, f.lineH);
    ctx.parts.begin.push((d) => void (roles = rolesOf(d, look, f.lineH)));
    ctx.parts.role.push((n) => roles.get(n));

    const firstBaseline = f.y + 32;
    ctx.built.add(heading);
    pin(body, firstBaseline);
    const atRest = lay(doc, null, DecorationSet.empty, ctx, 1, null);
    expect(atRest.placement.pag.places[1]?.fixed).toBe(0);
    const baseline = (layout: ReturnType<typeof lay>, index: number) => {
      const { lh } = layout.blocks[index]!;
      return rowBox(layout.placement.blocks[index]!, 0, lh, f).y;
    };
    const titleBaseline = (layout: ReturnType<typeof lay>, index: number) => {
      const { start } = layout.blocks[index]!;
      const decoration = layout.decos
        .find(start, start + heading.nodeSize)
        .find((d) => d.from === start && d.to === start + heading.nodeSize);
      const inner = decoration && 'type' in decoration ? decoration.type : undefined;
      const type = inner as { attrs?: { style: string } } | undefined;
      const shift = /--pg-abstract-title-shift:0 (-?[\d.]+)px/.exec(type?.attrs?.style ?? '');
      return baseline(layout, index) + Number(shift?.[1] ?? 0);
    };
    const changed = (was: ReturnType<typeof lay>, edit: Transform) =>
      lay(edit.doc, was, was.decos.map(edit.mapping, edit.doc), ctx, 1, {
        mapping: edit.mapping,
        composing: false,
      });
    expect(titleBaseline(atRest, 0)).toBe(firstBaseline - pitch);

    const edit = new Transform(doc).insert(heading.nodeSize + 1, schema.text('Here, '));
    const typing = changed(atRest, edit);
    expect(typing.placement.pag.places[1]?.fixed).toBeUndefined();
    expect(baseline(typing, 1)).not.toBe(firstBaseline);
    expect(titleBaseline(typing, 0)).toBe(titleBaseline(atRest, 0));

    const earlier = new Transform(edit.doc).insert(0, paragraph('Text added before the abstract.'));
    const flowed = changed(typing, earlier);
    expect(baseline(flowed, 1)).toBeGreaterThan(baseline(typing, 0));
    expect(titleBaseline(flowed, 1) - titleBaseline(typing, 0)).toBe(
      baseline(flowed, 1) - baseline(typing, 0),
    );

    const newBaseline = firstBaseline + 8;
    pin(edit.doc.child(1), newBaseline);
    const landed = lay(edit.doc, typing, typing.decos, ctx, 1, null);
    expect(landed.placement.pag.places[1]?.fixed).toBe(0);
    expect(titleBaseline(landed, 0)).toBe(newBaseline - pitch);

    pin(body, newBaseline);
    const deferred = lay(doc, atRest, atRest.decos, ctx, 0, null, null, Infinity);
    expect(deferred.placement.pag.places[1]?.fixed).toBe(0);
    expect(deferred.behind).toContain(0);
    pin(body, firstBaseline);
    const returned = lay(doc, deferred, deferred.decos, ctx, 0, null, null, Infinity);
    expect(returned.placement.pag.places[1]?.fixed).toBe(0);
    expect(returned.behind).not.toContain(0);

    const freshEdit = new Transform(doc).insert(heading.nodeSize + 1, schema.text('Briefly, '));
    expect(ctx.pins.has(freshEdit.doc.child(1))).toBe(false);
    const freshTyping = changed(returned, freshEdit);
    expect(freshTyping.placement.pag.places[1]?.fixed).toBeUndefined();
    expect(titleBaseline(freshTyping, 0)).toBe(titleBaseline(atRest, 0));
  });

  test('the view passes the part width and text scale when measuring a citation', () => {
    const cite = schema.nodes.cite.create({ src: '\\cite{work}' });
    const node = schema.nodes.paragraph.create(null, [schema.text('Earlier work '), cite]);
    const { ctx } = pinnedPart(node, 1, 0);
    ctx.pins.delete(node);
    ctx.fonts.size = (tag) => (tag === 'abstract' ? 7.5 : 10);
    const size = vi.fn(() => 9);
    ctx.parts.inlineWidth.set('cite', size);
    partOf(node, 1, { ...set, width: 279 }, ctx, null, null, 'abstract');
    ctx.pins.set(node, {
      build: 'prior two-column build',
      ends: [],
      lines: [{ page: 1, x: 55, y: 80, width: 234 }],
    });
    partOf(node, 1, { ...set, width: 648 }, ctx, null, null);
    expect(size.mock.calls).toEqual([
      [cite, 0.75, 279],
      [cite, 1, 648],
    ]);
  });

  test('a block on the line ends the PDF proves around a split citation is on TeX’s lines', () => {
    // No pin (the line map cannot pin a line end inside a citation), but the build's PDF proves
    // its ends: the status must not say they could not be read.
    const label = { text: '(Smith and Brown)', head: '(Smith', tail: 'and Brown)' };
    const cite = schema.nodes.cite.create({ src: '\\cite{work}' });
    const node = schema.nodes.paragraph.create(null, [
      schema.text('Earlier work '),
      cite,
      schema.text(', done. Here is more.'),
    ]);
    const { ctx } = pinnedPart(node, 1, 0);
    ctx.pins.delete(node);
    ctx.parts.inlineWidth.set('cite', () => measure(label.text, 'f'));
    const offset = 'Earlier work '.length;
    const proof = {
      ends: [
        { to: offset, hyphen: false, citation: true as const },
        { to: 'Earlier work ￼, done. '.length, hyphen: false },
      ],
      splits: new Map([[offset, label]]),
    };
    let proven = true;
    ctx.parts.citationBlock.push((part) => (proven && part === node ? proof : undefined));
    const settings = { ...set, width: 140, justify: false };
    const off = pageShows(() => label.text);
    try {
      const shown = partOf(node, 1, settings, ctx, null, null);
      expect(shown.lines.map((line) => line.to)).toEqual([
        ...proof.ends.map((end) => end.to),
        node.content.size,
      ]);
      expect(shown).toMatchObject({ pinned: false, cited: true });
      // Cached for the same setting: still said.
      expect(partOf(node, 1, settings, ctx, null, null)).toMatchObject({ cited: true });
      // Not proven (another build, or the citation drawn otherwise): the page's own lines.
      proven = false;
      ctx.texts.delete(node);
      expect(partOf(node, 1, settings, ctx, null, null).cited).toBeFalsy();
    } finally {
      off();
    }
  });

  test('a block on the line ends the PDF proves around a hyphenated reference is on TeX’s lines', () => {
    const label = { text: 'Algorithm 1', head: 'Algo-', tail: 'rithm 1' };
    const ref = schema.nodes.ref.create({ src: '\\cref{alg:a}' });
    const node = schema.nodes.paragraph.create(null, [
      schema.text('Supplied with this package. '),
      ref,
      schema.text(' shows an example.'),
    ]);
    const { ctx } = pinnedPart(node, 1, 0);
    ctx.pins.delete(node);
    ctx.parts.inlineWidth.set('ref', () => measure(label.text, 'f'));
    const offset = 'Supplied with this package. '.length;
    ctx.parts.citationBlock.push((part) =>
      part === node
        ? {
            ends: [{ to: offset, hyphen: false, citation: true as const }],
            splits: new Map([[offset, label]]),
          }
        : undefined,
    );
    const off = pageShows(() => label.text);
    try {
      const shown = partOf(node, 1, { ...set, width: 400, justify: false }, ctx, null, null);
      expect(shown.lines.map((line) => [line.to, line.citation?.head])).toEqual([
        [offset, 'Algo-'],
        [node.content.size, undefined],
      ]);
      expect(shown.lines[0].natural).toBe(measure('Supplied with this package. Algo-', 'f'));
      expect(shown).toMatchObject({ pinned: false, cited: true });
    } finally {
      off();
    }
  });

  test('the view keeps a proven citation continuation and the unchanged lines on Enter', () => {
    const label = { text: '(Smith and Brown)', head: '(Smith', tail: 'and Brown)' };
    const cite = schema.nodes.cite.create({ src: '\\cite{work}' });
    const node = schema.nodes.paragraph.create(null, [
      schema.text('Earlier work '),
      cite,
      schema.text(', done. Here is more.'),
    ]);
    const { ctx } = pinnedPart(node, 1, 0);
    ctx.pins.delete(node);
    ctx.parts.inlineWidth.set('cite', () => measure(label.text, 'f'));
    const offset = 'Earlier work '.length;
    const stop = 'Earlier work \ufffc, done. '.length;
    ctx.parts.citationBlock.push((part) =>
      part === node
        ? {
            ends: [
              { to: offset, hyphen: false, citation: true },
              { to: stop, hyphen: false },
            ],
            splits: new Map([[offset, label]]),
          }
        : undefined,
    );
    const settings = { ...set, width: 140, justify: false };
    let visible = label.text;
    const off = pageShows(() => visible);
    try {
      const initial = partOf(node, 1, settings, ctx, null, null);
      expect(initial.lines.map((line) => [line.to, line.citation?.head])).toEqual([
        [offset, '(Smith'],
        [stop, undefined],
        [node.content.size, undefined],
      ]);
      expect(initial.lines[0].natural).toBe(measure('Earlier work ' + label.head, 'f'));
      expect(initial.lines[1].natural).toBe(measure(label.tail + ', done.', 'f'));
      const left = node.cut(0, stop - 1);
      const split = partOf(left, 1, settings, ctx, null, null, 'p', () => true, undefined, {
        ...initial,
        row: 0,
      });
      expect(split.lines.map((line) => [line.to, line.citation?.head])).toEqual([
        [offset, '(Smith'],
        [stop - 1, undefined],
      ]);
      visible = '(Jones and Brown)';
      expect(partOf(node, 1, settings, ctx, null, null).lines.some((line) => line.citation)).toBe(
        false,
      );
    } finally {
      off();
    }
  });

  test.each(['tex', 'first-fit'] as const)(
    '%s keeps the citation head on its original row when typing after the tail',
    (policy) => {
      const lead = 'The measurements in this paper follow earlier work ';
      const command = '\\citep{marlow2019}';
      const label = { text: '(Marlow and Quist, 2019)', head: '(Marlow', tail: 'and Quist, 2019)' };
      const following = ', which compared drawn lines with the lines ';
      const source = lead + command + following + 'of the printed file, one page at a time.';
      const editor = replica(source);
      const paragraph = editor.state.doc.child(0);
      const offset = lead.length;
      const { ctx } = pinnedPart(paragraph, 0, 0);
      ctx.policy = policy;
      ctx.pins.delete(paragraph);
      ctx.parts.inlineWidth.set('cite', () => measure(label.text, 'f'));
      ctx.parts.citationBlock.push((part) =>
        part === paragraph
          ? {
              ends: [
                { to: offset, hyphen: false, citation: true },
                { to: offset + 1 + following.length, hyphen: false },
              ],
              splits: new Map([[offset, label]]),
            }
          : undefined,
      );
      const settings = { ...set, width: 400, indent: 0 };
      let printed = label.text;
      const off = pageShows(() => printed);
      try {
        const before = partOf(paragraph, 1, settings, ctx, null, null);
        const [head] = before.lines;
        expect(head.citation?.head).toBe(label.head);
        editor.select(1 + offset + 1);

        let typed = '';
        const type = (key: string) => {
          const old = editor.state;
          const tr = old.tr.insertText(key);
          expect(editor.dispatch(tr)).toBe(true);
          const typing = typingOf(old, editor.state, ctx.texts, tr.mapping);
          return partOf(editor.state.selection.$head.parent, 1, settings, ctx, null, typing);
        };
        for (const key of ' too') {
          const layout = type(key);
          typed += key;
          expect(editor.src).toBe(source.replace(command, command + typed));
          expect(layout.lines[0]).toBe(head);
          expect(layout.pinned).toBe(false);
          expect(tooWide(layout.para, layout.lines, settings)).toBe(false);
          const tail = layout.lines[1];
          expect(tail.from).toBe(offset);
          expect(layout.para.text[tail.from]).toBe(ATOM);
          const rest = widthOf(layout.para, tail.from + 1, tail.to - tail.trail, measure);
          expect(tail.natural).toBe(rest + measure(label.tail, 'f'));
        }

        printed = '(Marlow and Quist, 2023)';
        expect(type('!').lines.some((line) => line.citation)).toBe(false);
      } finally {
        off();
      }
    },
  );

  test('the view keeps the normal word-space floor on a pinned line with an open field', () => {
    const node = schema.nodes.paragraph.create(null, [
      schema.text('aaaaa '),
      schema.nodes.math_inline.create({ src: '$x$' }),
      schema.text(' bbbbb rest'),
    ]);
    const end = node.content.size - 'rest'.length;
    const { ctx, at } = pinnedPart(node, end, 128);
    ctx.opened = () => true;
    // At 198 px the removed retry placed the line inside its column with spaces near 1 px.
    for (const width of [198, 196]) {
      const part = at(width);
      const [line] = part.lines;
      expect(part.pinned).toBe(true);
      expect(line.to).toBe(end);
      expect(line.fit).toBe(1 - FIT);
      expect(gapOf(line)).toBeCloseTo(2, 9);
      expect(drawnWidth(part.para, line)).toBeCloseTo(199.9, 6);
      expect(part.over).toBe(true);
    }
    const fits = at(200);
    expect(fits.pinned).toBe(true);
    expect(gapOf(fits.lines[0])).toBeGreaterThanOrEqual(2);
    expect(fits.over).toBe(false);

    ctx.opened = () => false;
    expect(at(198)).toMatchObject({ pinned: false, wide: true, over: false });
  });

  test('the view breaks an overfull pin for a closed pending command when its line can break', () => {
    const atom = schema.nodes.math_inline.create({ src: '$x$' });
    const node = schema.nodes.paragraph.create(null, [
      schema.text('aa aa '),
      atom,
      schema.text(' bb bbbb rest'),
    ]);
    const end = node.content.size - 'rest'.length;
    const { ctx, at } = pinnedPart(node, end, 126);
    ctx.policy = 'tex';
    ctx.parts.unlike.push(() => 'waiting for the printed command');
    ctx.opened = () => true;
    const held = at(198);
    expect(held).toMatchObject({ pinned: true, over: true });
    expect(held.lines[0].to).toBe(end);
    expect(drawnWidth(held.para, held.lines[0])).toBeCloseTo(201.9, 6);

    ctx.opened = () => false;
    ctx.texts.delete(node);
    const broken = at(198);
    expect(broken).toMatchObject({ pinned: false, wide: true, over: false });
    expect(broken.lines[0].to).not.toBe(end);
    expect(tooWide(broken.para, broken.lines, { ...set, width: 198, indent: 0 })).toBe(false);

    const alone = schema.nodes.paragraph.create(null, [atom, schema.text(' rest')]);
    const unbreakable = pinnedPart(alone, 2, 220);
    unbreakable.ctx.parts.unlike.push(() => 'waiting for the printed command');
    const retained = unbreakable.at(198);
    expect(retained).toMatchObject({ pinned: true, wide: false, over: true });
    expect(retained.lines[0].to).toBe(2);
  });

  test.each([
    { suffix: 'tail words fit exactly.', last: 'tail words fit exactly.', count: 3 },
    { suffix: 'tail words.', last: 'bbbb rest tail words.', count: 2 },
  ])(
    'an overfull pin keeps the fitting final row if it can rebreak into $count rows',
    ({ suffix, last, count }) => {
      const atom = schema.nodes.math_inline.create({ src: '$x$' });
      const node = schema.nodes.paragraph.create(null, [
        schema.text('aa aa '),
        atom,
        schema.text(` bb bbbb rest ${suffix}`),
      ]);
      const end = node.content.size - suffix.length;
      const { ctx, at } = pinnedPart(node, end, 126);
      ctx.policy = 'tex';
      ctx.parts.unlike.push(() => 'waiting for the printed command');
      const part = at(198);
      expect(part).toMatchObject({ pinned: false, wide: true, over: false });
      const rows = part.lines.map((line) => part.para.text.slice(line.from, line.to));
      expect(rows).toHaveLength(count);
      expect(rows.join('')).toBe(part.para.text);
      expect(rows.at(-1)).toBe(last);
      expect(part.lines[0].to).toBeLessThan(end);
      expect(tooWide(part.para, part.lines, { ...set, width: 198, indent: 0 })).toBe(false);
    },
  );

  test("a loose TeX line: word spaces at most twice the face's, letters at most 3% larger (line-fit)", () => {
    // "aa bb" is 31 px with one gap; justified to 59.98 px its space would be 32 px, ten times
    // the face's. TeX's line ended there with room to spare (a forced break, a word that would
    // not fit): drawn with spaces of twice the face's at most, it ends short of the column.
    const p = para('aa bb cc dd');
    const [line] = pinnedLines(
      p,
      [{ to: 6, hyphen: false }],
      { ...set, width: 60, indent: 0 },
      measure,
    )!;
    expect(gapOf(line)).toBeLessThanOrEqual(6 + 1e-9);
    expect(line.fit).toBe(1 + FIT);
    expect(widthDrawn(p, line)).toBeLessThan(60);
  });

  test('a hyphen and an atom are drawn at their own size: only the letters are fitted', () => {
    // An atom 30 px wide, then letters; the line ends inside a word, with a 7 px hyphen.
    const text = `${ATOM} aaaaaaaaaa bbbbbbbbbbbbbbb ccccc`;
    const p: Para = {
      text,
      runs: [
        { from: 0, to: 1, font: '', atom: 30 },
        { from: 1, to: text.length, font: 'f' },
      ],
    };
    // "￼ aaaaaaaaaa bbbbbbbbbbbbbbb cc-": 30 + 3 + 70 + 3 + 105 + 3 + 14 + 7 = 235 px, three gaps.
    const [line] = pinnedLines(
      p,
      [{ to: 31, hyphen: true }],
      { ...set, width: 228, indent: 0 },
      measure,
    )!;
    expect(line.natural).toBe(235);
    expect(line.fitted).toBeCloseTo(line.fit! * (235 - 37) + 37, 9);
    expect(gapOf(line)).toBeGreaterThanOrEqual(2);
    expect(gapOf(line)).toBeLessThan(2.01);
    expect(widthDrawn(p, line, 37)).toBeCloseTo(228 - 0.04, 6);
  });

  test('a fitted line is measured at the size its letters are drawn at, and fills its room so (line-fit)', () => {
    // As Chromium draws: each glyph's advance at the size it is drawn at, to its layout unit
    // (1/64 px). Letters at 98% of their size are then not 98% of their width, by up to half a
    // pixel over a line (Termes, 13 to 27 px), and a line fitted by its share wrapped while the
    // paper was typed in (the owner's paper, edit 2: "to spec-" went onto a row of its own).
    const drawnAt: Measure = (text, font) => {
      const px = Number(/([\d.]+)px/.exec(font)![1]);
      return [...text].reduce((s, c) => s + Math.round((c === ' ' ? 0.3 : 0.7) * px * 64) / 64, 0);
    };
    const font = 'normal 400 10px f';
    const p: Para = {
      text: 'aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd',
      runs: [{ from: 0, to: 35, font }],
    };
    // What the page draws: the text at `fit` of its size as the style writes it, and the spacing.
    const browser = (l: Line) => {
      const size = `normal 400 ${10 * +(l.fit ?? 1).toFixed(4)}px f`;
      return drawnAt(p.text.slice(l.from, l.to - l.trail), size) + 2 * l.space;
    };
    // Narrowed (its spaces at their least, two thirds of 3 px) and widened (at their most, 6 px).
    for (const [width, gap] of [
      [212, 2],
      [226, 6],
    ]) {
      const [line] = pinnedLines(
        p,
        [{ to: 33, hyphen: false }],
        { ...set, width, indent: 0 },
        drawnAt,
      )!;
      expect(Math.abs(line.fit! - 1)).toBeGreaterThan(0.005);
      expect(browser(line)).toBeCloseTo(width - 0.02, 6);
      // The spaces are inside, and as near their bound as this face's sizes allow: its 30 letters
      // all change by a layout unit at once, 30/64 px over two gaps.
      const drawnGap = drawnAt(' ', `normal 400 ${10 * line.fit!}px f`) + line.space;
      expect(drawnGap).toBeGreaterThanOrEqual(2 - 1e-9);
      expect(drawnGap).toBeLessThanOrEqual(6 + 1e-9);
      expect(Math.abs(drawnGap - gap)).toBeLessThan(30 / 64 / 2);
      // What is judged too wide is what is drawn.
      expect(drawnWidth(p, line)).toBeCloseTo(browser(line), 6);
    }
  });

  test('a line its letters must give a hair to: they are drawn a step of the browser smaller, not run past the room (line-fit)', () => {
    // The browser's width of a line moves in steps as its size does (a glyph's advance changes
    // by a layout unit at once): here every 0.0022 of the size, by 30/64 px. This line needs
    // 0.01 px of its letters, a share of 0.9999, at which nothing moves: that size, and the
    // next few, were drawn as wide as at 1, and the line ran past its column (the owner's
    // paper, page 5: then set on the page's own lines, a line more than the PDF's).
    const drawnAt: Measure = (text, font) => {
      const px = Number(/([\d.]+)px/.exec(font)![1]);
      return [...text].reduce((s, c) => s + Math.round((c === ' ' ? 0.3 : 0.7) * px * 64) / 64, 0);
    };
    const p: Para = {
      text: 'aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd',
      runs: [{ from: 0, to: 35, font: 'normal 400 10px f' }],
    };
    // 210 px of letters and two spaces of two thirds of 3 px: 214 px, in a room of 213.99.
    const width = 214.01;
    const at = { ...set, width, indent: 0 };
    const [line] = pinnedLines(p, [{ to: 33, hyphen: false }], at, drawnAt)!;
    const size = `normal 400 ${10 * +line.fit!.toFixed(4)}px f`;
    const drawnGap = drawnAt(' ', size) + line.space;
    expect(drawnAt(p.text.slice(0, 32), size) + 2 * line.space).toBeCloseTo(width - 0.02, 6);
    expect(drawnGap).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(line.fit).toBeGreaterThan(0.99);
    expect(tooWide(p, [line], at)).toBe(false);
  });

  test('ends this text cannot have are refused: the block is then not pinned', () => {
    const p = para('one two three');
    expect(pinnedLines(p, [{ to: 3, hyphen: false }], set, measure)).toBeNull(); // starts with a space
    expect(pinnedLines(p, [{ to: 4, hyphen: true }], set, measure)).toBeNull(); // hyphen after a space
    expect(
      pinnedLines(
        p,
        [
          { to: 8, hyphen: false },
          { to: 8, hyphen: false },
        ],
        set,
        measure,
      ),
    ).toBeNull();
    expect(pinnedLines(p, [{ to: 13, hyphen: false }], set, measure)).toBeNull(); // an empty last line
    expect(pinnedLines(p, [], set, measure)!).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- The status

const build = (id: string, more: Partial<Build> = {}): Build => ({
  id,
  status: 'succeeded',
  createdAt: '2026-12-04T10:00:00Z',
  finishedAt: '2026-12-04T10:00:01Z',
  diagnostics: [],
  timedOut: false,
  cached: false,
  hasPdf: true,
  stale: false,
  revisionId: `r-${id}`,
  ...more,
});
const URL = '/projects/p/builds';
const heard = (latest: Build | null, lastGood: Build | null = latest): Heard => ({
  url: URL,
  latest,
  lastGood: lastGood?.status === 'succeeded' ? lastGood : null,
});

describe('the headings a build saw', () => {
  const heading = (text: string) => schema.nodes.heading!.create({ level: 1 }, schema.text(text));
  const doc = (...nodes: PMNode[]) => schema.nodes.doc!.create(null, nodes);

  test('a late map keeps its original heading and leaves a newly inserted heading live', () => {
    resetPdf();
    const built = new WeakSet<PMNode>();
    const proof = headingProof(built);
    const existing = heading('Existing heading');
    const inserted = heading('Inserted heading');
    const label = schema.nodes.raw_block!.create({ src: '\\label{sec:inserted}' });
    const edited = doc(existing, inserted, label);

    heardBuilds(heard(build('b1')));
    proof.heard(doc(existing));
    textChanged();
    proof.heard(edited);
    expect(proof.map('b1')).toBe(true);
    expect(built.has(existing)).toBe(true);
    expect(built.has(inserted)).toBe(false);

    heardBuilds(heard(build('b2', { stale: true })));
    heardBuilds(heard(build('b2', { stale: true })));
    proof.heard(edited);
    expect(proof.map('b2')).toBe(true);
    expect(built.has(existing)).toBe(false);
    expect(built.has(inserted)).toBe(false);
  });

  test('a current poll confirms headings for the matching map even after it settled', () => {
    resetPdf();
    const built = new WeakSet<PMNode>();
    const proof = headingProof(built);
    const inserted = heading('Heading read by the build');
    const live = doc(inserted);

    textChanged();
    heardBuilds(heard(build('b1')));
    proof.heard(live);
    expect(proof.map('b1')).toBe(false);
    expect(proof.promote()).toBe(false);
    expect(built.has(inserted)).toBe(false);

    heardBuilds(heard(build('b1')));
    proof.heard(live);
    expect(proof.promote()).toBe(true);
    expect(built.has(inserted)).toBe(true);
    expect(proof.promote()).toBe(false);

    const next = heading('Heading from the next build');
    textChanged();
    heardBuilds(heard(build('b2')));
    proof.heard(doc(next));
    heardBuilds(heard(build('b2')));
    proof.heard(doc(next));
    expect(proof.promote()).toBe(false);
    expect(built.has(inserted)).toBe(true);
    expect(built.has(next)).toBe(false);
    expect(proof.map('b2')).toBe(true);
    expect(built.has(inserted)).toBe(false);
    expect(built.has(next)).toBe(true);
  });

  test.each([false, true])(
    'a held body pin keeps the heading both builds proved (another heading replaced: %s)',
    (replaced) => {
      resetPdf();
      const built = new WeakSet<PMNode>();
      const proof = headingProof(built);
      const existing = heading('Existing heading');
      const previous = heading('Other heading');
      const next = heading('Other heading');
      heardBuilds(heard(build('b1')));
      proof.heard(replaced ? doc(existing, previous) : doc(existing));
      expect(proof.map('b1')).toBe(true);

      textChanged();
      heardBuilds(heard(build('b2')));
      heardBuilds(heard(build('b2')));
      proof.heard(doc(existing, next));
      expect(proof.map('b2', true)).toBe(replaced);
      expect(built.has(existing)).toBe(true);
      expect(built.has(previous)).toBe(false);
      expect(built.has(next)).toBe(false);
      expect(proof.promote()).toBe(false);
      expect(proof.map('b2', true)).toBe(false);

      expect(proof.map('b2')).toBe(true);
      expect(built.has(existing)).toBe(true);
      expect(built.has(next)).toBe(true);
    },
  );

  test('a held map received before confirmation cannot reuse or add heading proof', () => {
    resetPdf();
    const built = new WeakSet<PMNode>();
    const proof = headingProof(built);
    const existing = heading('Existing heading');
    const inserted = heading('Inserted heading');
    const edited = doc(existing, inserted);
    heardBuilds(heard(build('b1')));
    proof.heard(doc(existing));
    expect(proof.map('b1')).toBe(true);

    textChanged();
    heardBuilds(heard(build('b2', { stale: true })));
    proof.heard(edited);
    expect(proof.map('b2', true)).toBe(true);
    expect(proof.promote()).toBe(false);
    expect(built.has(existing)).toBe(false);
    expect(built.has(inserted)).toBe(false);

    heardBuilds(heard(build('b2')));
    proof.heard(edited);
    expect(proof.promote()).toBe(false);
    expect(proof.map('b2', true)).toBe(false);
    expect(built.has(existing)).toBe(false);
    expect(built.has(inserted)).toBe(false);
    expect(proof.map('b2')).toBe(true);
    expect(built.has(existing)).toBe(true);
    expect(built.has(inserted)).toBe(true);
  });

  test('reopening after a failed build keeps only the headings identified by the last good map', () => {
    resetPdf();
    const built = new WeakSet<PMNode>();
    const proof = headingProof(built);
    const existing = heading('Existing heading');
    const inserted = heading('Inserted heading');
    const duplicate = heading('Existing heading');
    const title = blockHash('\\section{Existing heading}');
    const added = blockHash('\\section{Inserted heading}');
    const body = carry(MAP.blocks, here(SRC), 'main.tex').map((c) => ({ ...c, from: c.from + 3 }));
    const from = MAP.blocks[1].from - 10;
    const archived = [
      { file: 'main.tex', from, hash: title },
      { file: 'other.tex', from, hash: added },
    ];
    const now = [
      { node: existing, from: from + 3, hash: title },
      { node: inserted, from: from + 4, hash: added },
    ];
    const good = build('b1', { stale: true });
    heardBuilds(heard(build('b2', { status: 'failed', hasPdf: false }), good));
    proof.heard(doc(existing, inserted));
    expect(proof.map('b1')).toBe(false);
    expect(proof.map('b1', false, asBuiltHeadings(archived, now, body, 'main.tex'))).toBe(true);
    expect(built.has(existing)).toBe(true);
    expect(built.has(inserted)).toBe(false);

    const withDuplicate = [...now, { node: duplicate, from: from + 5, hash: title }];
    expect(asBuiltHeadings(archived, withDuplicate, body, 'main.tex')).toEqual(new Set());
    expect(asBuiltHeadings([...archived, archived[0]], now, body, 'main.tex')).toEqual(new Set());
    expect(
      asBuiltHeadings(archived, [{ ...now[0], from: body[1].from + 1 }], body, 'main.tex'),
    ).toEqual(new Set());
    const shifted = [{ ...now[0], from: now[0].from + 1 }];
    expect(asBuiltHeadings(archived, shifted, body, 'main.tex')).toEqual(new Set());
    const crossed = [body[0], { ...body[1], from: now[0].from - 1 }];
    expect(asBuiltHeadings(archived, now, crossed, 'main.tex')).toEqual(new Set());
    expect(asBuiltHeadings(archived, now, [], 'main.tex')).toEqual(new Set());
    expect(asBuiltHeadings(archived, now, body, null)).toBeUndefined();
  });

  test('a current poll waits for the held body pin before confirming its heading', () => {
    resetPdf();
    const built = new WeakSet<PMNode>();
    const proof = headingProof(built);
    const inserted = heading('Heading with a held paragraph');
    const live = doc(inserted);
    textChanged();
    heardBuilds(heard(build('b1')));
    proof.heard(live);
    expect(proof.map('b1', true)).toBe(false);

    heardBuilds(heard(build('b1')));
    proof.heard(live);
    expect(proof.promote()).toBe(false);
    expect(built.has(inserted)).toBe(false);
    expect(proof.map('b1', true)).toBe(false);
    expect(proof.map('b1', false)).toBe(true);
    expect(built.has(inserted)).toBe(true);
  });
});

// ---------------------------------------------------------------- The settler

/** A view, a network and a clock, all moved by hand. */
function rig(src0 = SRC) {
  // What the last test's build pane heard is not this one's.
  heardBuilds(null);
  resetPdf();
  let src = src0;
  let t = 0;
  const pins = new Map<string, Pin>();
  const applied: { build: string; pinned: string[]; unpinned: string[] }[] = [];
  const builts: string[][] = [];
  const heldPins: { build: string; held: boolean }[] = [];
  /** The blocks the view knows the build saw, as its layout reads them (features/settle.ts). */
  const known = new Set<string>();
  /** Blocks of the view a map does not have (a heading, a picture): the build saw them too. */
  const boxes: string[] = [];
  const answers = new Map<string, { status: number; body?: unknown }>();
  const asked: string[] = [];
  /** The clock when each was asked. */
  const askedAt: number[] = [];
  let timers: { at: number; fn: () => void }[] = [];
  let frames: (() => void)[] = [];
  let caret: string | null = null;
  let lastKey = -Infinity;
  let busy = false;
  const deps: SettleDeps = {
    fetch: async (url) => {
      asked.push(url);
      askedAt.push(t);
      const a = answers.get(url) ?? { status: 202 };
      return { status: a.status, json: async () => structuredClone(a.body) };
    },
    later: (fn, ms) => {
      const timer = { at: t + ms, fn };
      timers.push(timer);
      return () => void (timers = timers.filter((x) => x !== timer));
    },
    frame: (fn) => void frames.push(fn),
    now: () => t,
  };
  const s = settler<string>(
    {
      here: () => here(src),
      path: () => 'main.tex',
      caret: () => caret,
      busy: () => busy,
      lastKey: () => lastKey,
      pins,
      apply(changes, b) {
        const pinned: string[] = [];
        const unpinned: string[] = [];
        for (const [node, pin] of changes) {
          if (pin) {
            pins.set(node, pin);
            pinned.push(node);
          } else {
            pins.delete(node);
            unpinned.push(node);
          }
        }
        applied.push({ build: b, pinned, unpinned });
      },
      built(blocks, build, held) {
        builts.push([...blocks]);
        heldPins.push({ build, held });
        const had = known.size;
        for (const node of [...blocks, ...boxes]) known.add(node);
        return known.size > had;
      },
    },
    deps,
  );
  const flushFrames = () => {
    const f = frames;
    frames = [];
    for (const fn of f) fn();
  };
  const network = () => new Promise<void>((r) => setTimeout(r, 0));
  /** Let the network answer and the frames run, the clock moved on by `ms`, timer by timer. */
  const settleDown = async () => {
    for (let i = 0; i < 10; i++) {
      await network();
      flushFrames();
    }
  };
  const runTimer = (end: number) => {
    const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) return false;
    timers = timers.filter((x) => x !== next);
    t = Math.max(t, next.at);
    next.fn();
    return true;
  };
  const run = async (ms = 0) => {
    const end = t + ms;
    await settleDown();
    while (runTimer(end)) await settleDown();
    t = end;
    await settleDown();
  };
  const advance = (ms: number) => {
    const end = t + ms;
    while (runTimer(end)) {
      // Frames wait until the test flushes them.
    }
    t = end;
  };
  return {
    s,
    pins,
    applied,
    builts,
    heldPins,
    asked,
    askedAt,
    /** Timers still set. */
    waiting: () => timers.length,
    answer: (b: string, status: number, body?: unknown) =>
      answers.set(`${URL}/${b}/lines`, { status, body }),
    edit: (next: string) => {
      src = next;
      textChanged();
    },
    key: (on: string) => {
      caret = on;
      lastKey = t;
    },
    setBusy: (on: boolean) => void (busy = on),
    /** The view has a block no map has (a picture, say). */
    box: (name: string) => void boxes.push(name),
    run,
    advance,
    network,
    flushFrames,
    /** What the status says, for a page with nothing else unlike the PDF (honest.ts). */
    status: () =>
      pageStatus({
        pdf: pdfNow(),
        latest: builds()?.latest?.id ?? null,
        settled: s.settled(),
        caughtUp: true,
        reading: false,
        unlike: [],
      }).words,
  };
}

describe('the settler', () => {
  test('a map not made yet is asked for again; once it comes, the page is pinned and matches', async () => {
    const r = rig();
    r.answer('b1', 202);
    heardBuilds(heard(build('b1')));
    await r.run(100);
    expect(r.status()).toBe(BUILT);
    expect(r.applied).toEqual([]);
    r.answer('b1', 200, MAP);
    await r.run(300);
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha', 'Next'], unpinned: [] }]);
    expect(r.status()).toBe(MATCHES);
    expect(r.s.settled()).toBe('b1');
    // Heard again, nothing new: asked no more, applied no more.
    const asked = r.asked.length;
    heardBuilds(heard(build('b1')));
    await r.run(1000);
    expect(r.asked.length).toBe(asked);
    expect(r.applied).toHaveLength(1);
    r.s.stop();
  });

  // WORKER-MISSING: a worker started late (or with a queue) makes the map after the minute the
  // settler asked for. It then settled on no map, and the page kept its own line breaks until a
  // reload. It is asked for as long as the server says it is still to come.
  test('a map made more than a minute late is still asked for, less and less often, and pins the page when it comes', async () => {
    const r = rig();
    r.answer('b1', 202);
    heardBuilds(heard(build('b1')));
    await r.run(5 * 60_000);
    expect(r.applied).toEqual([]);
    expect(r.s.settled()).toBe(null);
    expect(r.status()).toBe(BUILT);
    // Every quarter of a second for the first minute, as before; then further and further apart,
    // never more than ten seconds.
    const gaps = r.askedAt.slice(1).map((at, i) => at - r.askedAt[i]!);
    const first = r.askedAt.findIndex((at) => at >= 60_000);
    expect(gaps.slice(0, first - 1).every((g) => g === 250)).toBe(true);
    const after = gaps.slice(first - 1);
    expect(after.every((g, i) => g <= 10_000 && (i === 0 || g >= after[i - 1]!))).toBe(true);
    expect(after.at(-1)).toBe(10_000);
    expect(r.askedAt.at(-1)).toBeGreaterThan(4.5 * 60_000);
    // It comes: pinned, settled, and asked for no more.
    r.answer('b1', 200, MAP);
    await r.run(10_000);
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha', 'Next'], unpinned: [] }]);
    expect(r.s.settled()).toBe('b1');
    expect(r.status()).toBe(MATCHES);
    const asked = r.asked.length;
    await r.run(60_000);
    expect(r.asked.length).toBe(asked);
    expect(r.waiting()).toBe(0);
    r.s.stop();
  });

  test('a map the server says will never come (404: it failed, or was skipped) ends the asking, however late', async () => {
    const r = rig();
    r.answer('b1', 202);
    heardBuilds(heard(build('b1')));
    await r.run(3 * 60_000);
    r.answer('b1', 404);
    await r.run(10_000);
    expect(r.s.settled()).toBe('b1');
    expect(r.applied).toEqual([]);
    const asked = r.asked.length;
    await r.run(5 * 60_000);
    expect(r.asked.length).toBe(asked);
    expect(r.waiting()).toBe(0);
    r.s.stop();
  });

  test('stopped (the view is gone) while a map is still to come, nothing more is asked', async () => {
    const r = rig();
    r.answer('b1', 202);
    heardBuilds(heard(build('b1')));
    await r.run(2 * 60_000);
    r.s.stop();
    const asked = r.asked.length;
    await r.run(5 * 60_000);
    expect(r.asked.length).toBe(asked);
    expect(r.waiting()).toBe(0);
  });

  test('a paragraph typed in during the build is not pinned, and the page is ahead until the next', async () => {
    const r = rig();
    heardBuilds(heard(build('b1', { status: 'queued' }), null));
    await r.run();
    expect(r.status()).toBe(BUILDING);
    // Typed while b1 builds: b1 read the text before it.
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha'], unpinned: [] }]);
    expect(r.status()).toBe(AHEAD);
    // The next build read it: pinned now too.
    const map2 = built(SRC.replace('Next para', 'Next long para'), [
      ...LINES.slice(0, 3),
      {
        y: 148,
        box: 5,
        words: [
          w('Next', 4),
          w('long', 4),
          w('para', 4),
          w('here', 4),
          w('and', 4),
          w('there.', 4),
        ],
      },
    ]);
    r.answer('b2', 200, map2);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: ['Next'], unpinned: [] });
    expect(r.status()).toBe(MATCHES);
    r.s.stop();
  });

  test("a newer build heard while an older one's map is awaited: only the newer is applied", async () => {
    const r = rig();
    heardBuilds(heard(build('b1')));
    await r.run(100);
    r.answer('b2', 200, MAP);
    heardBuilds(heard(build('b2')));
    // b1's map arrives late: it is not applied over b2's.
    r.answer('b1', 200, MAP);
    await r.run(1000);
    expect(r.applied.map((a) => a.build)).toEqual(['b2']);
    expect(r.s.settled()).toBe('b2');
    r.s.stop();
  });

  describe.each(['quiet', 'hold'] as const)('a queued %s retry', (wait) => {
    test.each(['before', 'after'] as const)(
      'the older timer runs %s the newer response reaches the frame queue',
      async (order) => {
        const r = rig();
        r.key('Alpha');
        r.answer('b1', 200, MAP);
        heardBuilds(heard(build('b1')));
        await r.run(wait === 'quiet' ? 0 : QUIET_MS);
        const applied = r.applied.length;
        const told = r.heldPins.length;

        if (order === 'before') r.advance(HOLD_MS);
        r.answer('b2', 200, LOWER_MAP);
        heardBuilds(heard(build('b2')));
        await r.network();
        if (order === 'after') r.advance(HOLD_MS);
        r.flushFrames();

        expect(r.applied.slice(applied)).toEqual([
          { build: 'b2', pinned: ['Alpha', 'Next'], unpinned: [] },
        ]);
        expect(r.heldPins.slice(told)).toEqual([{ build: 'b2', held: false }]);
        expect(r.s.settled()).toBe('b2');
        expect(r.pins.get('Alpha')?.lines?.map((line) => line.y)).toEqual(
          LOWER_MAP.blocks[0].lines.map((line) => line.y),
        );
        r.s.stop();
      },
    );
  });

  test.each(['moves', 'disappears', 'stays the same'] as const)(
    'a focused pin that %s tells the view whether it is held',
    async (change) => {
      const r = rig();
      r.answer('b1', 200, MAP);
      heardBuilds(heard(build('b1')));
      await r.run();
      const first = r.pins.get('Alpha');
      const equal = change === 'stays the same';
      const removed = change === 'disappears';
      const nextMap: LineMap = removed
        ? {
            ...MAP,
            blocks: [{ ...MAP.blocks[0], confidence: 'partial', lines: [] }, MAP.blocks[1]],
          }
        : equal
          ? MAP
          : LOWER_MAP;

      r.key('Alpha');
      r.answer('b2', 200, nextMap);
      heardBuilds(heard(build('b2')));
      await r.run(QUIET_MS);
      expect(r.heldPins.at(-1)).toEqual({ build: 'b2', held: !equal });
      expect(r.pins.get('Alpha')).toBe(first);

      await r.run(HOLD_MS);
      expect(r.heldPins.at(-1)).toEqual({ build: 'b2', held: false });
      if (equal) {
        expect(r.pins.get('Alpha')).toBe(first);
        expect(r.applied).toHaveLength(1);
      } else if (removed) expect(r.pins.has('Alpha')).toBe(false);
      else expect(r.pins.get('Alpha')?.lines?.[0].y).toBe(nextMap.blocks[0].lines[0].y);
      r.s.stop();
    },
  );

  test('the caret block is held back while keys arrive, and pinned once it is left alone', async () => {
    const r = rig();
    r.key('Alpha');
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    // Not in a keystroke's frame: in the first pause between keys.
    await r.run(QUIET_MS - 50);
    expect(r.applied).toEqual([]);
    await r.run(50);
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Next'], unpinned: [] }]);
    expect(r.pins.has('Alpha')).toBe(false);
    // Still typing (but not changing the text): still held.
    await r.run(HOLD_MS / 2);
    r.key('Alpha');
    await r.run(HOLD_MS / 2);
    expect(r.pins.has('Alpha')).toBe(false);
    // Left alone for a second.
    await r.run(HOLD_MS * 2);
    expect(r.pins.has('Alpha')).toBe(true);
    r.s.stop();
  });

  test('while an input method composes the caret block is held, whenever the last key was', async () => {
    const r = rig();
    r.key('Next');
    r.setBusy(true);
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run(HOLD_MS * 3);
    expect(r.pins.has('Next')).toBe(false);
    expect(r.pins.has('Alpha')).toBe(true);
    r.setBusy(false);
    await r.run(HOLD_MS * 2);
    expect(r.pins.has('Next')).toBe(true);
    r.s.stop();
  });

  test('a build with no map, or one this page cannot read, pins nothing and unpins what it no longer proves', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect([...r.pins.keys()].sort()).toEqual(['Alpha', 'Next']);
    // b2's map says "Next" is partial: it goes back to the breaker's lines.
    r.answer('b2', 200, {
      ...MAP,
      blocks: [MAP.blocks[0], { ...MAP.blocks[1], confidence: 'partial', lines: [] }],
    });
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: [], unpinned: ['Next'] });
    // b3 has none at all (terminal 404): obsolete pins from earlier builds are released.
    r.answer('b3', 404);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied).toHaveLength(3);
    expect(r.applied.at(-1)).toEqual({ build: 'b3', pinned: [], unpinned: ['Alpha'] });
    expect([...r.pins.keys()]).toEqual([]);
    expect(r.status()).toBe(MATCHES);
    r.answer('b4', 200, { v: 2, junk: true });
    heardBuilds(heard(build('b4')));
    await r.run();
    expect(r.applied).toHaveLength(3);
    expect(r.s.settled()).toBe('b4');
    r.s.stop();
  });

  test('a terminal 404 map reconciles against an empty proof set, while 202 keeps waiting', async () => {
    const r = rig();
    try {
      r.answer('b1', 200, MAP);
      heardBuilds(heard(build('b1')));
      await r.run();
      expect([...r.pins.keys()].sort()).toEqual(['Alpha', 'Next']);
      expect(r.s.settled()).toBe('b1');
      expect(r.s.proved()).toHaveLength(2);
      // Build b2 temporarily returns 202: pins and settled build stay on b1.
      r.answer('b2', 202);
      heardBuilds(heard(build('b2')));
      await r.run(RETRY_MS * 2);
      expect(r.s.settled()).toBe('b1');
      expect([...r.pins.keys()].sort()).toEqual(['Alpha', 'Next']);
      expect(r.s.proved()).toHaveLength(2);
      // Build b2 then returns terminal 404: obsolete pins are released and empty proof reconciled.
      r.answer('b2', 404);
      await r.run(RETRY_MS * 2);
      expect(r.s.settled()).toBe('b2');
      expect([...r.pins.keys()]).toEqual([]);
      expect(r.s.proved()).toEqual([]);
      expect(r.applied.at(-1)).toEqual({
        build: 'b2',
        pinned: [],
        unpinned: ['Alpha', 'Next'],
      });
      expect(r.builts.at(-1)).toEqual([]);
    } finally {
      r.s.stop();
    }
  });

  test('a map whose block was edited since is never pinned to it, whatever the order', async () => {
    // Every interleaving of: the build heard, the map answered, the block edited, a key.
    const steps = ['heard', 'answered', 'edited', 'key'] as const;
    const orders: (typeof steps)[number][][] = [];
    const permute = (left: (typeof steps)[number][], done: (typeof steps)[number][]) => {
      if (!left.length) return void orders.push(done);
      left.forEach((s, i) => permute([...left.slice(0, i), ...left.slice(i + 1)], [...done, s]));
    };
    permute([...steps], []);
    for (const order of orders) {
      const r = rig();
      const edited = SRC.replace('Next para', 'Next long para');
      for (const step of order) {
        if (step === 'heard') heardBuilds(heard(build('b1')));
        if (step === 'answered') r.answer('b1', 200, MAP);
        if (step === 'edited') r.edit(edited);
        if (step === 'key') r.key('Alpha');
        await r.run(50);
      }
      await r.run(HOLD_MS * 3);
      // The edited block is pinned only if its pin was made before the edit (a real view then
      // drops it with the block's old node; the rig names blocks by their first word).
      const before = (x: (typeof steps)[number]) => order.indexOf(x) < order.indexOf('edited');
      if (r.pins.has('Next'))
        expect(before('heard') && before('answered'), order.join(', ')).toBe(true);
      expect(r.pins.has('Alpha'), order.join(', ')).toBe(true);
      r.s.stop();
    }
  });
});

describe('what a build proves (G1-INV)', () => {
  test('every block the map proves, with the text block it was carried to', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run(300);
    expect(r.s.proved()).toEqual([
      { node: 'Alpha', lines: 3, page: 1, from: MAP.blocks[0].from },
      { node: 'Next', lines: 1, page: 1, from: MAP.blocks[1].from },
    ]);
    r.s.stop();
  });

  test('a block the map proves that the text no longer has is carried to none', () => {
    const now = here(SRC.replace('Next para', 'Next long para'));
    expect(provedOf(MAP, carry(MAP.blocks, now, 'main.tex'), 'main.tex')).toEqual([
      { node: 'Alpha', lines: 3, page: 1, from: MAP.blocks[0].from },
      { node: null, lines: 1, page: 1, from: MAP.blocks[1].from },
    ]);
    // Another file's blocks are not this view's to show.
    expect(provedOf(MAP, [], 'other.tex')).toEqual([]);
  });
});

describe('where the build set the lines (G1-F1)', () => {
  test('a pin says where the build set each line; the blocks the build saw are told, an edited one not', async () => {
    const r = rig();
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha'], unpinned: [] }]);
    // Page 1, the line boxes' left edge and baselines, in PDF points from the top left, and how
    // far into its box each line's first character is (no indent here: G1-F27).
    expect(r.pins.get('Alpha')!.lines).toEqual([
      { page: 1, x: 72, y: 100, width: 300, lead: 0 },
      { page: 1, x: 72, y: 112, width: 300, lead: 0 },
      { page: 1, x: 72, y: 124, width: 300, lead: 0 },
    ]);
    expect(r.builts).toEqual([['Alpha']]);
    r.s.stop();
  });

  test('a block the next build set lower, on the same line ends, is pinned again where it is now', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied.at(-1)!.pinned).toEqual(['Alpha', 'Next']);
    // The same text, the second paragraph a line lower (something above it grew, say).
    const lower = built(SRC, [...LINES.slice(0, 3), { ...LINES[3], y: LINES[3].y + 12 }]);
    r.answer('b2', 200, lower);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: ['Next'], unpinned: [] });
    expect(r.pins.get('Next')!.lines).toEqual([{ page: 1, x: 72, y: 160, width: 300, lead: 0 }]);
    // And the same map once more changes nothing.
    r.answer('b3', 200, lower);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied).toHaveLength(2);
    r.s.stop();
  });

  test('a map that pins nothing new has the page laid out again for what it says the build saw', async () => {
    // The pictures' rectangles and the map arrive in either order. The layout sets a picture
    // where the build put it once the settler has said the build saw it (`built`); with the
    // layout made again only for new pins, a map that pinned nothing new and came after the
    // rectangles left the pictures where the flow had put them, and the lines after them on
    // other pages than the PDF's (pages-fidelity's "lines on their page": 17 of 18 in one run
    // of four, the map held to its rectangles).
    const r = rig();
    r.box('Title');
    const rects = { ...MAP, blocks: [] };
    r.answer('b1', 200, rects);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.builts).toEqual([[]]);
    expect(r.applied).toEqual([{ build: 'b1', pinned: [], unpinned: [] }]);
    expect(r.s.settled()).toBe('b1');
    // The next build says nothing new: nothing is laid out again.
    r.answer('b2', 200, rects);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.s.settled()).toBe('b2');
    expect(r.applied).toHaveLength(1);
    // A block new since (edited: a new node) that the next build saw: laid out again for it.
    r.box('Table');
    r.answer('b3', 200, rects);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b3', pinned: [], unpinned: [] });
    expect(r.applied).toHaveLength(2);
    r.s.stop();
  });

  test('an edited block is unpinned by the next settle, the others keep their pins', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    const alpha = r.pins.get('Alpha');
    // Edited after the build, before the next one's map: that block alone is let go.
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b2', 200, MAP);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: [], unpinned: ['Next'] });
    expect(r.pins.get('Alpha')).toBe(alpha);
    expect(r.builts.at(-1)).toEqual(['Alpha']);
    r.s.stop();
  });
});

// ---------------------------------------------------------------- Asked for until it is made

// OVERTAKEN-LOOK: a build that a newer one overtook before the worker read its look has none for
// good. PagesView took that for a paper with no look of its own, and drew the page again in the
// class's look, then again in the paper's own when the next build's look came.
describe('the paper’s own look, once a build has answered for its look', () => {
  const look = (same: string) => ({ same });

  test('a build with no look leaves the page in the look it has, said to be an older one', () => {
    const had = look('article, one column');
    const kept = ownLookAfter({ build: 'a', learned: had }, 'b', { learned: null, none: true });
    expect(kept).toEqual({ build: 'b', learned: had, older: true });
    expect(kept.learned).toBe(had);
    // The next build's look, of the same setup: the same object still, and its own again.
    const next = ownLookAfter(kept, 'c', { learned: look('article, one column') });
    expect(next).toEqual({ build: 'c', learned: had });
    expect(next.learned).toBe(had);
  });

  test('where the page has no look of the paper’s, a build with none has none', () => {
    const none = { learned: null, none: true };
    expect(ownLookAfter(undefined, 'a', none)).toEqual({ build: 'a', learned: null });
    expect(ownLookAfter({ build: 'a', learned: null }, 'b', none)).toEqual({
      build: 'b',
      learned: null,
    });
  });

  test('a look of the same setup is the look the page has; another, or one that cannot be drawn, replaces it', () => {
    const had = look('article, one column');
    const was = { build: 'a', learned: had };
    expect(ownLookAfter(was, 'b', { learned: look('article, one column') }).learned).toBe(had);
    const two = look('article, two columns');
    expect(ownLookAfter(was, 'b', { learned: two })).toEqual({ build: 'b', learned: two });
    expect(ownLookAfter(was, 'b', { learned: null })).toEqual({ build: 'b', learned: null });
  });
});

// WORKER-MISSING: PagesView asked for a build's look 120 times, half a second apart, and then drew
// the page in the class's look for good: a worker that made the look later was not seen until a
// reload. `untilMade` asks while the server says it is still to come.
describe('what the worker makes after a build, asked for until it is made', () => {
  /**
   * A clock moved only by the pauses, and an answer that is pending `late` times; `gone` is told how
   * many times it has been asked.
   */
  const asking = (late: number, gone = (_asked: number) => false) => {
    let t = 0;
    let n = 0;
    const pauses: number[] = [];
    const got = untilMade(
      async () => ({ pending: ++n <= late, n }),
      () => gone(n),
      500,
      {
        pause: async (ms) => {
          pauses.push(ms);
          t += ms;
        },
        now: () => t,
      },
    );
    return { got, pauses, asked: () => n, at: () => t };
  };

  test('asked again while pending: at the given pace for a minute, then further apart, up to 10 s', async () => {
    const a = asking(200);
    expect(await a.got).toEqual({ pending: false, n: 201 });
    expect(a.pauses).toHaveLength(200);
    // The first minute as before: every half second.
    expect(a.pauses.slice(0, 120)).toEqual(Array(120).fill(500));
    const after = a.pauses.slice(120);
    expect(after.every((ms, i) => ms <= 10_000 && (i === 0 || ms >= after[i - 1]!))).toBe(true);
    expect(after.at(-1)).toBe(10_000);
    // Well past the minute the asking used to end at.
    expect(a.at()).toBeGreaterThan(10 * 60_000);
  });

  test('an answer that is not pending ends it at once, and so does a page that has moved on', async () => {
    const now = asking(0);
    expect(await now.got).toEqual({ pending: false, n: 1 });
    expect(now.pauses).toEqual([]);
    // Moved on after the third answer: no fourth ask.
    const gone = asking(1_000, (asked) => asked >= 3);
    expect(await gone.got).toBe(null);
    expect(gone.asked()).toBe(3);
  });
});
