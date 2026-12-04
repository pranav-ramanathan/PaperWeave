// Pages: the view (DESIGN 4.1 to 4.3). One `prosemirror-view` over the bridge's projection of
// the file's LaTeX, laid out as a galley of real text cut into slices that are moved onto sheets.
//
// - Editing is the bridge's, unchanged: every transaction is filtered and translated to splices of
//   the file's Yjs text (`Bridge.filter`, `Bridge.applied`); the text's changes, ours and anyone's,
//   come back as projection transactions (`Bridge.sync`). Undo is the person's one Yjs history,
//   shared with the source view. Nothing of the layout is in the document, the history or Yjs.
// - The layout is a plugin's state: each text block broken into lines (lines.ts, by the policy
//   that is on, policy.ts; the lines above the caret kept while its block is typed in), the blocks
//   paginated (packages/layout) and placed on the grid of slices (slices.ts), and the result as
//   decorations. Far slices are brought up to date between keys (far.ts).
// - Where the browser or the editor answers from the galley as laid out, not as shown, the layout
//   answers instead (spike change 5): Up and Down across a slice's edge, End, a press beside the
//   text, `posAtCoords` (a click while a change is pending, a drop), and the line ends held while
//   an input method composes.
//
// Why each piece is shaped as it is: docs/pages-spike-view.md.
import {
  Bridge,
  type Command,
  type CommandResult,
  fromSrc,
  schema,
  toSrc,
} from '@paperweave/bridge';
import type { Block, Rules } from '@paperweave/layout';
import { DEFAULT_TRANSPARENT } from '@paperweave/latex';
import { baseKeymap } from '@tiptap/pm/commands';
import { keymap } from '@tiptap/pm/keymap';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import type * as Y from 'yjs';
import { VISUAL_SHORTCUTS } from '../visual';
import { requestCompile } from '../workspace-bus';
import { watchFar } from './far';
import { createHard, type Hards } from './nodes/hardview';
import { createMaths, type Maths } from './nodes/math';
import type { HardFeed } from './hardfeed';
import {
  breakLines,
  breakText,
  canvasMeasure,
  type FontKey,
  keepLines,
  type Line,
  lineDecorations,
  type Para,
  readPara,
  type Setting,
} from './lines';
import {
  type BreakPolicy,
  breakPolicy,
  onBreakPolicy,
  otherPolicy,
  POLICY_NAMES,
  setBreakPolicy,
} from './policy';
import type { Here } from './carry';
import { type Pin, pinnedLines, sameEnds, settler } from './settle';
import { applyStyles, type PageStyles } from './styles';
import { ARTICLE, drawSheets, type Frame, headOf, q } from './sheets';
import {
  place,
  type Placement,
  rowBox,
  sliceOfRow,
  sliceRules,
  target,
  watchReading,
} from './slices';

/** The file the view shows, and the person's history of it. */
export type PagesSource = {
  ytext: Y.Text;
  /** The person's one undo history, shared with the source view. */
  undo: Y.UndoManager;
  /** Environments the paper declares as theorems: prose, as in the visual view. */
  prose?: string[];
  /** Say something in the editor's status line. */
  say?(message: string): void;
  /** The file's path in the paper, as a build's line map names it (settle.ts). */
  path?: string;
  /** Carry out a structural edit on the server (a formula's new LaTeX, P25). */
  run?(command: Command): Promise<CommandResult>;
  /** The paper's own macros, for drawing formulas that use them. */
  macros?(): Record<string, string> | undefined;
};

/** A text block of a block: a paragraph or heading is one, a list one per item. */
type Part = {
  node: PMNode;
  /** Where its content starts in the document. */
  pos: number;
  para: Para;
  lines: Line[];
  /** Its first line's row in the block. */
  row: number;
};

type Laid = {
  node: PMNode;
  start: number;
  kind: Block['kind'];
  parts: Part[];
  /** Rows: lines of a text block, 1 for a box. */
  rows: number;
  /** A row's height (a box's whole height). */
  lh: number;
  /** No indent on its first line (after a heading or a display). */
  flush: boolean;
};

type Layout = {
  blocks: Laid[];
  placement: Placement;
  decos: DecorationSet;
  /** Per block node: what its decorations were made from. */
  made: Map<PMNode, { from: string; lines: Line[][] }>;
  /** The first block whose decorations are behind the layout, or -1. */
  stale: number;
};

/** What a transaction may tell the layout. */
type Told =
  | { flush: number }
  | { rebreak: true }
  | { remeasure: true }
  | { policy: BreakPolicy }
  | { settle: true };

const layoutKey = new PluginKey<Layout>('pages-layout');

/** The fonts the galley draws with, read from it. */
type Fonts = {
  /** For a text node's marks, in a block of the kind given (`p`, `h2`…`h6`, `li`). */
  of(tag: string, marks: readonly string[]): FontKey;
  /** Inline and block atoms (their LaTeX, until P25 and P22 draw them). */
  atom: FontKey;
  /** Every family named in those fonts, as `familyName` writes it: a face that loads in one of
   * them can change a width the layout measured. */
  families: ReadonlySet<string>;
};

/** A font family's name, compared without quotes or case. */
const familyName = (name: string) => name.trim().replace(/^["']|["']$/g, '').toLowerCase();

type Ctx = {
  f: Frame;
  measure: ReturnType<typeof canvasMeasure>;
  fonts: Fonts;
  /** Changes when the fonts do: every cached line is then stale. */
  version: number;
  /** Changes when the formulas' faces (KaTeX's) arrive: their sizes are then stale. */
  mathsVersion: number;
  /** Lines of each text block, kept for as long as the node is. */
  texts: WeakMap<PMNode, Cached>;
  /** Block atoms' rows (`boxRows`), kept for as long as their node is and the fonts are the same. */
  rows: WeakMap<PMNode, { version: number; rows: number }>;
  /** Paginator blocks, kept for as long as their node is (the paginator knows them by identity). */
  units: WeakMap<PMNode, Block>;
  ids: WeakMap<PMNode, string>;
  next: number;
  /** Text blocks whose lines were held through a composition, to be broken again after it. */
  held: Set<PMNode>;
  /** The line breaker that is on (policy.ts). */
  policy: BreakPolicy;
  /** The caret's text block, if its first lines were kept frozen while it was typed in: broken
   * whole again once the caret leaves it (DESIGN 4.2). */
  frozen: PMNode | null;
  /** Text blocks pinned to TeX's lines by a build (settle.ts): layout, never in the text. */
  pins: WeakMap<PMNode, Pin>;
  /** Text blocks whose line ends the last settle moved, for the style sheet to mark. */
  moved: Set<PMNode>;
  /** Formulas as drawn: their widths and heights (nodes/math.ts). */
  maths: Maths | null;
  /** Blocks drawn from the build's PDF (nodes/hardview.ts), where there is a paper to ask. */
  hard: Hards | null;
};

/** A text block's lines as cached: `key` says what they were broken for, `pin` from what. */
type Cached = { key: string; para: Para; lines: Line[]; pin?: Pin };

/**
 * The text block the caret is in after a change, where in it, and its lines before the change:
 * the lines above the caret's line whose text the change left alone are kept as they were.
 */
type Typing = { node: PMNode; offset: number; was: Cached };

/** Where two versions of a text block first differ, in text or in font. */
function sameUpTo(a: Para, b: Para): number {
  let same = 0;
  const n = Math.min(a.text.length, b.text.length);
  while (same < n && a.text.charCodeAt(same) === b.text.charCodeAt(same)) same++;
  for (let i = 0; i < a.runs.length && i < b.runs.length; i++) {
    const x = a.runs[i];
    const y = b.runs[i];
    if (x.from >= same) break;
    if (x.font !== y.font || x.atom !== y.atom || x.from !== y.from)
      return Math.min(same, Math.min(x.from, y.from));
    if (x.to !== y.to) return Math.min(same, x.to, y.to);
  }
  return same;
}

/** The lines to keep frozen: before the caret's line, and before the first change. */
function frozenOf(typing: Typing, para: Para): Line[] {
  const upTo = Math.min(sameUpTo(typing.was.para, para), typing.offset);
  const keep: Line[] = [];
  const old = typing.was.lines;
  for (let li = 0; li < old.length - 1 && old[li].to <= upTo; li++) keep.push(old[li]);
  return keep;
}

const fontOfStyle = (cs: CSSStyleDeclaration) =>
  `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;

/**
 * Read the galley's fonts from hidden copies of its elements, so that what is measured is what is
 * drawn (the style sheet, and later the paper's look, decide the faces; P18).
 */
function readFonts(root: HTMLElement): Fonts {
  const probe = document.createElement('div');
  probe.className = 'pg-galley pg-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.innerHTML =
    '<p>x<code>x</code><strong>x</strong><span class="pw-atom">x</span></p>' +
    '<ul><li>x</li></ul><h2>x</h2><h3>x</h3><h4>x</h4><h5>x</h5><h6>x</h6>';
  root.append(probe);
  const read = (sel: string) => getComputedStyle(probe.querySelector(sel)!);
  const bold = read('strong').fontWeight;
  const mono = read('code').fontFamily;
  type Face = { fontStyle: string; fontWeight: string; fontSize: string; fontFamily: string };
  const bases = new Map<string, Face>();
  for (const tag of ['p', 'li', 'h2', 'h3', 'h4', 'h5', 'h6']) {
    // Copied: a computed style follows its element, which is removed below.
    const { fontStyle, fontWeight, fontSize, fontFamily } = read(tag);
    bases.set(tag, { fontStyle, fontWeight, fontSize, fontFamily });
  }
  const atom = fontOfStyle(read('.pw-atom'));
  probe.remove();
  const families = new Set<string>();
  for (const list of [...[...bases.values()].map((b) => b.fontFamily), mono, atom])
    for (const name of list.split(',')) families.add(familyName(name));
  const cache = new Map<string, FontKey>();
  return {
    atom,
    families,
    of(tag, marks) {
      const key = `${tag}|${marks.join(',')}`;
      let font = cache.get(key);
      if (font === undefined) {
        const cs = bases.get(tag) ?? bases.get('p')!;
        const italic = marks.includes('emph') || marks.includes('textit');
        const weight = marks.includes('textbf') ? bold : cs.fontWeight;
        const family = marks.includes('texttt') ? mono : cs.fontFamily;
        font = `${italic ? 'italic' : cs.fontStyle} ${weight} ${cs.fontSize} ${family}`;
        cache.set(key, font);
      }
      return font;
    },
  };
}

/** The tag a text block is drawn as, which decides its font. */
const tagOf = (node: PMNode) =>
  node.type.name === 'heading'
    ? `h${Math.min(node.attrs.level + 1, 6)}`
    : node.type.name === 'list_item'
      ? 'li'
      : 'p';

/**
 * A block atom's LaTeX, broken into rows as the style sheet sets it (`pre-wrap`, no stretch).
 * Asked for every block atom at every layout (a hard block not built yet is its source): kept.
 */
function boxRows(node: PMNode, ctx: Ctx) {
  const had = ctx.rows.get(node);
  if (had && had.version === ctx.version) return had.rows;
  const src: string = node.attrs.src ?? '';
  let rows = 0;
  for (const text of src.split('\n')) {
    const para: Para = { text, runs: [{ from: 0, to: text.length, font: ctx.fonts.atom }] };
    rows += breakLines(para, { width: ctx.f.colW, indent: 0, justify: false }, ctx.measure).length;
  }
  rows = Math.max(1, rows);
  ctx.rows.set(node, { version: ctx.version, rows });
  return rows;
}

/** How the lines of a text block are set. */
function settingOf(node: PMNode, flush: boolean, f: Frame): Setting {
  if (node.type.name === 'heading') return { width: f.colW, indent: 0, justify: false };
  if (node.type.name === 'list_item')
    return { width: f.colW - listIndent(f), indent: 0, justify: true };
  return { width: f.colW, indent: flush ? 0 : f.indent, justify: true };
}

const listIndent = (f: Frame) => q(2.5 * f.size);

/** The old lines of the text block now at `pos`, kept through a composition, or null. */
type Hold = (pos: number, para: Para, set: Setting) => Line[] | null;

/** The lines of a text block: from the cache, or held through a composition, or broken now. */
function partOf(
  node: PMNode,
  pos: number,
  set: Setting,
  ctx: Ctx,
  hold: Hold | null,
  typing: Typing | null,
): Omit<Part, 'row'> {
  const key = `${set.width}|${set.indent}|${set.justify}|${ctx.policy}|${ctx.version}`;
  const had = ctx.texts.get(node);
  const pin = ctx.pins.get(node);
  if (had && had.key === key && had.pin === pin)
    return { node, pos, para: had.para, lines: had.lines };
  const tag = tagOf(node);
  const para = readPara(
    node,
    (marks) => ctx.fonts.of(tag, marks),
    (atom) =>
      atom.type.name === 'math_inline' && ctx.maths
        ? ctx.maths.width(atom)
        : ctx.measure(atom.attrs.src ?? '', ctx.fonts.atom),
  );
  const kept = hold?.(pos, para, set) ?? null;
  if (kept) ctx.held.add(node);
  let lines = kept;
  const caret = typing !== null && typing.node === node;
  // On TeX's lines, where a build pinned the block (settle.ts); marked if that moved a line end.
  if (!lines && pin) {
    lines = pinnedLines(para, pin.ends, set, ctx.measure);
    if (lines && had && !sameEnds(had.lines, lines)) ctx.moved.add(node);
  }
  if (!lines) {
    // In the caret's block, the lines above the caret stay as they are (DESIGN 4.2).
    const frozen = caret && typing.was.key === key ? frozenOf(typing, para) : undefined;
    const broken = breakText(para, set, ctx.measure, { policy: ctx.policy, frozen });
    lines = broken.lines;
    if (caret) ctx.frozen = broken.frozen ? node : null;
  } else if (caret && ctx.frozen) ctx.frozen = node;
  ctx.texts.set(node, { key, para, lines, pin });
  return { node, pos, para, lines };
}

/** The paginator's block for a document block: the same object while nothing in it changed. */
function unitOf(node: PMNode, want: Omit<Block, 'id'>, ctx: Ctx): Block {
  const had = ctx.units.get(node);
  if (
    had &&
    had.kind === want.kind &&
    had.lines === want.lines &&
    had.lineHeight === want.lineHeight &&
    had.height === want.height &&
    had.space === want.space &&
    had.penalty === want.penalty
  )
    return had;
  let id = ctx.ids.get(node);
  if (!id) ctx.ids.set(node, (id = `b${ctx.next++}`));
  const unit: Block = { id, ...want };
  ctx.units.set(node, unit);
  return unit;
}

/**
 * Lay the document out and bring the decorations up to date: all of them for a block whose lines
 * changed, and for the others only before slice `upTo`. A later block whose place changed keeps
 * its old decorations for now (`stale`).
 */
function lay(
  doc: PMNode,
  before: Layout | null,
  mapped: DecorationSet,
  ctx: Ctx,
  upTo: number,
  composing: Mapping | null,
  typing: Typing | null = null,
): Layout {
  const { f } = ctx;
  // The build's rectangles are matched to the blocks about to be laid out (P31).
  ctx.hard?.begin(doc);
  // While composing, a text block keeps its line ends, moved with the text (spike finding 8).
  let hold: Hold | null = null;
  if (composing && before) {
    const old = new Map<number, { lines: Line[]; pos: number }>();
    for (const b of before.blocks)
      for (const p of b.parts) old.set(composing.map(p.pos, -1), { lines: p.lines, pos: p.pos });
    hold = (pos, para, set) => {
      const was = old.get(pos);
      if (!was) return null;
      const map = (o: number) => composing.map(was.pos + o, -1) - pos;
      return keepLines(para, was.lines, map, set, ctx.measure);
    };
  }

  // The displays not measured yet are measured together, not one forced layout each.
  if (ctx.maths) {
    const displays: PMNode[] = [];
    doc.forEach((node) => void (node.type.name === 'math_block' && displays.push(node)));
    ctx.maths.measureAll(displays);
  }
  const blocks: Laid[] = [];
  const units: Block[] = [];
  let prev: Laid | null = null;
  doc.forEach((node, start) => {
    const name = node.type.name;
    const flush = !prev || prev.kind === 'heading' || prev.node.type.name === 'math_block';
    let laid: Laid;
    if (name === 'paragraph' || name === 'heading') {
      const part = partOf(node, start + 1, settingOf(node, flush, f), ctx, hold, typing);
      const lh = name === 'heading' ? headOf(f, node.attrs.level).lineH : f.lineH;
      laid = {
        node,
        start,
        kind: name === 'heading' ? 'heading' : 'text',
        parts: [{ ...part, row: 0 }],
        rows: part.lines.length,
        lh,
        flush,
      };
    } else if (name === 'list') {
      const parts: Part[] = [];
      let row = 0;
      node.forEach((item, off) => {
        const part = partOf(
          item,
          start + 1 + off + 1,
          settingOf(item, false, f),
          ctx,
          hold,
          typing,
        );
        parts.push({ ...part, row });
        row += part.lines.length;
      });
      laid = { node, start, kind: 'text', parts, rows: Math.max(1, row), lh: f.lineH, flush };
    } else {
      // An atom block (a display, a float, raw LaTeX): a box of known height, its LaTeX drawn
      // in it until P22 and P25 draw it. Never taller than a column.
      const lh = Math.min(
        f.colH,
        name === 'math_block' && ctx.maths
          ? ctx.maths.height(node)
          : name === 'raw_block' && ctx.hard
            ? ctx.hard.height(node)
            : boxRows(node, ctx) * f.lineH,
      );
      laid = { node, start, kind: 'box', parts: [], rows: 1, lh, flush };
    }
    // The glue above: a heading's, the room below the heading before, half a line around a list
    // or a box (`\topsep`, `\abovedisplayskip`, roughly; the look will say, P18).
    const loose = (l: Laid) => l.kind === 'box' || l.node.type.name === 'list';
    let space = 0;
    if (!prev) space = 0;
    else if (laid.kind === 'heading') space = headOf(f, node.attrs.level).above;
    else if (prev.kind === 'heading') space = headOf(f, prev.node.attrs.level).below;
    else if (loose(laid) || loose(prev)) space = q(f.lineH / 2);
    units.push(
      unitOf(
        node,
        laid.kind === 'box'
          ? { kind: 'box', height: laid.lh, space }
          : {
              kind: laid.kind,
              lines: laid.rows,
              lineHeight: laid.lh,
              space,
              penalty: laid.kind === 'heading' && node.attrs.level === 1 ? -300 : 0,
            },
        ctx,
      ),
    );
    blocks.push(laid);
    prev = laid;
  });

  const rules: Rules = { leading: f.lineH, club: f.club, widow: f.widow };
  const placement = place(units, rules, f, before?.placement);
  const made: Layout['made'] = new Map();
  const drop: Decoration[] = [];
  const add: Decoration[] = [];
  let stale = -1;
  blocks.forEach((laid, b) => {
    const p = placement.blocks[b];
    const from = `${p.slice}|${p.pad}|${p.height}|${laid.flush}|${p.splits.map((s) => `${s.row}:${s.slice}:${s.jump}`).join(';')}`;
    const lines = laid.parts.map((part) => part.lines);
    const was = made.has(laid.node) ? undefined : before?.made.get(laid.node);
    if (was && was.lines.length === lines.length && was.lines.every((l, i) => l === lines[i])) {
      if (was.from === from) return void made.set(laid.node, was);
      if (p.slice >= upTo) {
        if (stale < 0) stale = b;
        return void made.set(laid.node, was);
      }
    }
    made.set(laid.node, { from, lines });
    const end = laid.start + laid.node.nodeSize;
    for (const d of mapped.find(laid.start, end))
      if (d.from >= laid.start && d.to <= end) drop.push(d);
    const pinned = laid.parts.some((part) => ctx.pins.has(part.node));
    const moved = laid.parts.some((part) => ctx.moved.has(part.node));
    add.push(...decorate(laid, p, f, pinned, moved));
  });
  ctx.moved.clear();
  const decos = drop.length || add.length ? mapped.remove(drop).add(doc, add) : mapped;
  return { blocks, placement, decos, made, stale };
}

/** The decorations of one block: its slice and box, and the lines of its text blocks. */
function decorate(
  laid: Laid,
  p: Placement['blocks'][number],
  f: Frame,
  pinned = false,
  moved = false,
): Decoration[] {
  const split = p.splits.length > 0;
  const out = [
    Decoration.node(laid.start, laid.start + laid.node.nodeSize, {
      class: `pg-b s${p.slice}${split ? ' pg-x' : ''}${laid.flush ? ' pg-ni' : ''}${moved ? ' pg-settled' : ''}`,
      style: `height:${p.height}px;padding-top:${p.pad}px`,
      // On TeX's lines from a build (settle.ts).
      ...(pinned ? { 'data-pinned': '' } : {}),
    }),
  ];
  for (const part of laid.parts)
    out.push(
      ...lineDecorations(part.pos, part.lines, {
        soft: true,
        split,
        width: settingOf(part.node, laid.flush, f).width,
        jumpBefore: (li) => p.splits.find((s) => s.row === part.row + li)?.jump ?? null,
        column: (li) => target(sliceOfRow(p, part.row + li).slice, f).col,
      }),
    );
  return out;
}

/** The block a document position is in. */
function blockAt(layout: Layout, pos: number) {
  let lo = 0;
  let hi = layout.blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.blocks[mid].start <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The part and line of a block that a row is, or null for a box. */
function lineOfRow(laid: Laid, row: number) {
  for (let i = laid.parts.length - 1; i >= 0; i--)
    if (row >= laid.parts[i].row) {
      const part = laid.parts[i];
      return { part, li: Math.min(part.lines.length - 1, row - part.row) };
    }
  return null;
}

/** The block and row a position is on. */
function rowAt(layout: Layout, pos: number) {
  const b = blockAt(layout, pos);
  const laid = layout.blocks[b];
  if (!laid || !laid.parts.length) return { b, row: 0 };
  let part = laid.parts[0];
  for (const p of laid.parts) if (p.pos - 1 <= pos) part = p;
  const o = pos - part.pos;
  let li = 0;
  while (li < part.lines.length - 1 && part.lines[li].to <= o) li++;
  return { b, row: part.row + li };
}

/** The first and last place a caret can be on a row (null for a box). */
function rowRange(layout: Layout, b: number, row: number) {
  const at = lineOfRow(layout.blocks[b], row);
  if (!at) return null;
  const line = at.part.lines[at.li];
  const first = at.part.pos + line.from;
  // A line that ends inside a word has no place of its own at its end: that is the next line's.
  const last = at.part.pos + line.to - line.trail - (line.hyphen ? 1 : 0);
  return { first, last: Math.max(first, last) };
}

/** Where a row is shown, in the window. */
function rowRect(view: EditorView, f: Frame, b: number, row: number) {
  const layout = layoutKey.getState(view.state)!;
  const origin = view.dom.getBoundingClientRect();
  const laid = layout.blocks[b];
  const box = rowBox(layout.placement.blocks[b], row, laid.lh, f);
  // The galley's left edge is the root's; the box's x is from the sheet's left, as is the root's.
  return { left: origin.left + box.x, top: origin.top + box.y, slice: box.slice, h: laid.lh };
}

/**
 * The place in the text nearest a point of the window, found from the layout: which sheet and
 * column, which row of it, and only then, from the text's own boxes, which letter of the row.
 * Null where the point is on a box (the editor's own answer is right there) or off the sheets.
 */
function posAtPoint(view: EditorView, f: Frame, left: number, top: number) {
  if (view.dom.closest('[data-reading]')) return null;
  const layout = layoutKey.getState(view.state)!;
  const { placement, blocks } = layout;
  if (!blocks.length) return null;
  const origin = view.dom.getBoundingClientRect();
  const x = left - origin.left;
  const y = top - origin.top;
  const pages = Math.ceil(placement.slices / f.cols);
  const page = Math.min(pages - 1, Math.max(0, Math.floor(y / (f.pageH + f.gap))));
  const col = Math.min(
    f.cols - 1,
    Math.max(0, Math.floor((x - f.x + f.colGap / 2) / (f.colW + f.colGap))),
  );
  const k = Math.min(placement.slices - 1, page * f.cols + col);
  // The rows of slice k, in order, from the block its column starts with.
  const first = placement.pag.columns[Math.min(k, placement.pag.columns.length - 1)]?.block ?? 0;
  let found: { b: number; row: number } | null = null;
  for (let b = first; b < blocks.length && placement.blocks[b].slice <= k; b++) {
    const p = placement.blocks[b];
    const rows = blocks[b].rows;
    for (let row = 0; row < rows; row++) {
      const s = sliceOfRow(p, row).slice;
      if (s < k) continue;
      if (s > k) break;
      found = { b, row };
      const box = rowBox(p, row, blocks[b].lh, f);
      if (y < box.y + blocks[b].lh) break;
    }
    if (found && found.b === b && y < rowBox(p, found.row, blocks[b].lh, f).y + blocks[b].lh) break;
  }
  if (!found) return null;
  const range = rowRange(layout, found.b, found.row);
  if (!range) return null;
  const { first: a, last: z } = range;
  const caret = (pos: number) => view.coordsAtPos(pos, pos === a ? 1 : -1).left;
  let lo = a;
  let hi = z;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (caret(mid) <= left) lo = mid;
    else hi = mid - 1;
  }
  const pos = lo < z && left - caret(lo) > caret(lo + 1) - left ? lo + 1 : lo;
  return { pos, b: found.b, row: found.row };
}

/**
 * Take the selection as the screen has it. The browser tells the editor of a click's new caret
 * in a task of its own, and a key can be handled first (input comes first in Chromium): Enter
 * pressed just after a click would split the paragraph the caret was in before. The visual view
 * does the same before its commands (`catchUp` in lib/visual.ts).
 *
 * Only for the first key after a press: at any other key the editor's selection is the newer
 * one. While text typed into an empty paragraph is being redrawn the browser's caret stands
 * before it for a moment, and taking that put the rest of a word in front of its first letter.
 */
function catchUp(view: EditorView) {
  const sel = view.dom.ownerDocument.getSelection();
  if (!sel?.anchorNode || !sel.focusNode) return;
  if (!view.dom.contains(sel.anchorNode) || !view.dom.contains(sel.focusNode)) return;
  try {
    const a = view.posAtDOM(sel.anchorNode, sel.anchorOffset);
    const b = view.posAtDOM(sel.focusNode, sel.focusOffset);
    const { anchor, head } = view.state.selection;
    if (a === anchor && b === head) return;
    const { doc } = view.state;
    const at = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    const next = TextSelection.between(at(a), at(b), 1);
    if (next.anchor !== anchor || next.head !== head)
      view.dispatch(view.state.tr.setSelection(next));
  } catch {
    // A selection the editor cannot place: its own stands.
  }
}

/**
 * Have the editor read the screen now, as it does when the browser tells it the caret moved.
 * The browser moves the caret itself for an arrow key or a click and says so in a task of its
 * own (`selectionchange`); input comes first in Chromium, so a key pressed just after can be
 * handled before that, while the editor's selection is still the one from before the move.
 * Mod+Shift+L pressed just after ArrowLeft carried the caret from before the arrow to Source.
 *
 * This is the editor's own reading (prosemirror-view's DOM observer, which that event runs; it is
 * not in the package's types), not `catchUp`'s: it takes the screen's caret only where the browser
 * moved it, not where the screen is behind a change the editor made itself.
 */
function readScreen(view: EditorView) {
  const observer = (view as unknown as { domObserver: { forceFlush(): void; flush(): void } })
    .domObserver;
  // A reading already due (after typed text) is done now; otherwise read the caret.
  observer.forceFlush();
  observer.flush();
}

/** What the view gives its owner. */
export type Mounted = {
  view: EditorView;
  setEditable(on: boolean): void;
  /**
   * The selection as two places in the file's text (for the toggle to Source, P23), as it is
   * shown: a caret the browser has just moved is taken first.
   */
  place(): { anchor: number; head: number };
  /**
   * Select between two places in the file's text, and bring them into view (P23); with `focus`
   * (the default) the view takes the keyboard too.
   */
  select(anchor: number, head: number, focus?: boolean): void;
  destroy(): void;
};

export function mountPages(
  root: HTMLElement,
  source: PagesSource,
  opts: {
    label: string;
    editable: boolean;
    nonce: string;
    frame?: Frame;
    /** The paper's type from its look (styles.ts); the class's defaults when absent. */
    styles?: PageStyles;
    marked?: HTMLElement;
    /** Where the pictures of hard blocks come from, and the file's path as the build names it. */
    feed?: HardFeed;
    path?: string;
  },
): Mounted {
  const f = opts.frame ?? ARTICLE;
  const { undo } = source;
  let editable = opts.editable;
  root.classList.add('pg-root');
  setVariables(root, f);
  if (opts.styles) applyStyles(root, opts.styles);
  // The reading layout (slices.ts): while it is on, the layout's own answers about places are off.
  const reading = watchReading(root, opts.marked ?? root, opts.nonce);
  const host = document.createElement('div');
  root.append(host);

  const ctx: Ctx = {
    f,
    measure: canvasMeasure(),
    fonts: readFonts(root),
    version: 0,
    mathsVersion: 0,
    texts: new WeakMap(),
    rows: new WeakMap(),
    units: new WeakMap(),
    ids: new WeakMap(),
    next: 0,
    held: new Set(),
    policy: breakPolicy(),
    frozen: null,
    pins: new WeakMap(),
    moved: new Set(),
    maths: null,
    hard: null,
  };
  root.dataset.breaker = ctx.policy;
  let near = () => Infinity;
  // A press in the text, whose caret the editor may not have heard of at the next key.
  let pressed = false;
  // When a key was last pressed in the text: settling holds the caret's block back after one.
  let lastKey = -Infinity;
  // Settling on the builds as they come (settle.ts), and the status line it keeps.
  let settling: ReturnType<typeof settler<PMNode>> | null = null;
  // Up and Down keep to one distance from the column's edge while they follow each other.
  let goal: { x: number; at: number } | null = null;

  const transparent: ReadonlySet<string> = source.prose?.length
    ? new Set([...DEFAULT_TRANSPARENT, ...source.prose])
    : DEFAULT_TRANSPARENT;
  const bridge = new Bridge(source.ytext, schema, { transparent });
  undo.addTrackedOrigin(bridge);
  bridge.onReject = () =>
    source.say?.('That edit spans LaTeX structure. Make it in the source editor.');

  // Formulas are drawn by KaTeX and open into their LaTeX where they sit (P25). The view tells
  // them nothing but what they ask for; they tell it when their size changes.
  const maths = createMaths({
    root,
    nonce: opts.nonce,
    bridge,
    ytext: source.ytext,
    editable: () => editable,
    run: source.run,
    macros: source.macros,
    say: source.say,
    source: (text) => ctx.measure(text, ctx.fonts.atom),
    lineH: f.lineH,
    colW: f.colW,
    // Both only grow: the sum changes when either does.
    version: () => ctx.version + ctx.mathsVersion,
    resize(pos) {
      // The text block the formula is in is broken again (a display is a box, sized afresh).
      ctx.texts.delete(view.state.doc.resolve(pos).parent);
      view.dispatch(view.state.tr.setMeta(layoutKey, { rebreak: true } satisfies Told));
    },
  });
  ctx.maths = maths;

  // Raw blocks (TikZ, algorithms, unknown environments) show their rectangle of the latest build
  // and open into their source under it (P31). Without a paper to ask there are no pictures: the
  // blocks show their source, as before.
  const hard = createHard({
    root,
    nonce: opts.nonce,
    bridge,
    editable: () => editable,
    run: source.run,
    say: source.say,
    feed: opts.feed ?? null,
    path: opts.path ?? 'main.tex',
    doc: () => view.state.doc,
    lineH: f.lineH,
    colW: f.colW,
    x0: f.x,
    rows: (node) => boxRows(node, ctx),
    resize: () => view.dispatch(view.state.tr.setMeta(layoutKey, { rebreak: true } satisfies Told)),
  });
  ctx.hard = hard;

  const layout = new Plugin<Layout>({
    key: layoutKey,
    state: {
      init: (_, state) => lay(state.doc, null, DecorationSet.empty, ctx, Infinity, null),
      apply(tr, before, old, state) {
        const told = tr.getMeta(layoutKey) as Told | undefined;
        if (told && ('remeasure' in told || 'policy' in told)) {
          if ('remeasure' in told) {
            ctx.measure.clear();
            ctx.fonts = readFonts(root);
          } else ctx.policy = told.policy;
          ctx.version++;
          ctx.frozen = null;
          return lay(state.doc, null, DecorationSet.empty, ctx, Infinity, null);
        }
        let next = before;
        if (told && 'rebreak' in told) {
          const typing = typingOf(old, state);
          for (const node of ctx.held) ctx.texts.delete(node);
          ctx.held.clear();
          next = lay(state.doc, before, before.decos, ctx, near(), null, typing);
        } else if (tr.docChanged) {
          const composing = tr.getMeta('composition') !== undefined ? tr.mapping : null;
          next = lay(
            state.doc,
            before,
            before.decos.map(tr.mapping, tr.doc),
            ctx,
            near(),
            composing,
            typingOf(old, state),
          );
        } else if (told && 'settle' in told)
          next = lay(state.doc, before, before.decos, ctx, near(), null);
        else if (told) next = lay(state.doc, before, before.decos, ctx, told.flush, null);
        // The caret has left the block it was typing in: that block is broken whole again.
        if (ctx.frozen && ctx.frozen !== state.selection.$head.parent) {
          ctx.texts.delete(ctx.frozen);
          ctx.frozen = null;
          next = lay(state.doc, next, next.decos, ctx, near(), null);
        }
        return next;
      },
    },
    props: {
      decorations: (state) => layoutKey.getState(state)!.decos,
      handleKeyDown: (view, event) => ((lastKey = performance.now()), keyDown(view, event)),
      handleKeyPress: (view, event) => firstLetter(view, event),
    },
    view: (view) => {
      const sheets = drawSheets(root);
      const rules = sliceRules(opts.nonce);
      const draw = () => {
        const { placement } = layoutKey.getState(view.state)!;
        rules.update(placement.slices, f);
        sheets.update(Math.ceil(placement.slices / f.cols), f);
      };
      draw();
      const far = watchFar({
        root,
        marked: opts.marked ?? root,
        frame: () => f,
        behind: () => {
          const l = layoutKey.getState(view.state)!;
          return l.stale < 0 ? null : l.placement.blocks[l.stale].slice;
        },
        flush: (upTo) =>
          view.dispatch(view.state.tr.setMeta(layoutKey, { flush: upTo } satisfies Told)),
        busy: () => view.composing,
      });
      near = far.near;
      far.later();
      // A press that is not on a line's own text (a margin, after a short line, below a column's
      // last line): the browser would look for the nearest text in the galley as it is laid out,
      // not as it is shown, so the place is found from the layout instead.
      const press = (event: MouseEvent) => {
        pressed = true;
        if (event.button !== 0 || event.detail > 1) return;
        const want = posAtPoint(view, f, event.clientX, event.clientY);
        if (!want) return;
        const l = layoutKey.getState(view.state)!;
        const hit = document.caretPositionFromPoint?.(event.clientX, event.clientY);
        if (hit && view.dom.contains(hit.offsetNode) && hit.offsetNode !== view.dom) {
          try {
            const native = rowAt(l, view.posAtDOM(hit.offsetNode, hit.offset, -1));
            if (native.b === want.b && native.row === want.row) return;
          } catch {
            // Not a place in the text: ours it is.
          }
        }
        event.preventDefault();
        view.focus();
        const anchor = event.shiftKey ? view.state.selection.anchor : want.pos;
        view.dispatch(
          view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, want.pos)),
        );
      };
      // After a composition its text blocks are broken again, once the editor has read what the
      // input method left (which it does a little later).
      let rebreak = 0;
      const composed = () => {
        clearTimeout(rebreak);
        rebreak = window.setTimeout(() => {
          if (ctx.held.size && !view.isDestroyed)
            view.dispatch(view.state.tr.setMeta(layoutKey, { rebreak: true } satisfies Told));
        }, 60);
      };
      // A face that arrives after the first layout changes the widths drawn in it: every width,
      // if it is a face of the galley's text. KaTeX's faces change only the formulas: those and
      // the blocks they are in are measured again. Any other (pdf.js's, for the pictures of hard
      // blocks) changes nothing measured here, and is not a reason to lay the paper out again.
      const fontsChanged = (event: Event) => {
        if (view.isDestroyed) return;
        const loaded = (event as FontFaceSetLoadEvent).fontfaces;
        const names = loaded?.map((face) => familyName(face.family));
        if (!names || names.some((name) => ctx.fonts.families.has(name)))
          return view.dispatch(view.state.tr.setMeta(layoutKey, { remeasure: true } satisfies Told));
        if (!names.some((name) => name.startsWith('katex_'))) return;
        ctx.mathsVersion++;
        view.state.doc.descendants((node) => {
          if (!node.isTextblock) return true;
          let maths = false;
          node.forEach((child) => void (maths ||= child.type.name === 'math_inline'));
          if (maths) ctx.texts.delete(node);
          return false;
        });
        view.dispatch(view.state.tr.setMeta(layoutKey, { rebreak: true } satisfies Told));
      };
      // The other line breaker, switched on here or anywhere else in this browser.
      const offPolicy = onBreakPolicy((policy) => {
        if (view.isDestroyed) return;
        root.dataset.breaker = policy;
        view.dispatch(view.state.tr.setMeta(layoutKey, { policy } satisfies Told));
        source.say?.(`Line breaking: ${POLICY_NAMES[policy]}.`);
      });
      root.addEventListener('mousedown', press);
      view.dom.addEventListener('compositionend', composed);
      document.fonts.addEventListener('loadingdone', fontsChanged);
      return {
        update(v, prev) {
          if (layoutKey.getState(v.state) !== layoutKey.getState(prev)) draw();
          far.later();
        },
        destroy() {
          clearTimeout(rebreak);
          offPolicy();
          far.destroy();
          root.removeEventListener('mousedown', press);
          view.dom.removeEventListener('compositionend', composed);
          document.fonts.removeEventListener('loadingdone', fontsChanged);
          rules.destroy();
          sheets.destroy();
        },
      };
    },
  });

  /** The caret's text block after a change, and its lines before it (see `Typing`). */
  const typingOf = (old: EditorState, state: EditorState): Typing | null => {
    const $head = state.selection.$head;
    if (!$head.parent.inlineContent) return null;
    const was = ctx.texts.get(old.selection.$head.parent);
    return was ? { node: $head.parent, offset: $head.parentOffset, was } : null;
  };

  /** Mod+Alt+Shift+B: the other line breaker, until gate G1 keeps one (policy.ts). */
  const switchPolicy = () => (setBreakPolicy(otherPolicy(ctx.policy)), true);

  /**
   * A letter typed into an empty paragraph (or heading, or item) is put in by the editor, not the
   * browser. The browser writes it in place of the paragraph's placeholder break, and the editor
   * then moves it into its line's element; in Chromium the caret was then left in front of the
   * letter in most runs, and the rest of the word went there ("resh words.F"). Any other letter
   * is the browser's to put in (that is how input methods and spell checkers work).
   */
  const firstLetter = (view: EditorView, event: KeyboardEvent) => {
    const { selection } = view.state;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const { parent } = selection.$from;
    if (!parent.isTextblock || parent.content.size) return false;
    if (event.ctrlKey || event.metaKey || [...event.key].length !== 1 || event.key < ' ')
      return false;
    view.dispatch(view.state.tr.insertText(event.key).scrollIntoView());
    return true;
  };

  /** Up and Down across a slice's edge, and End: answered from the layout (spike finding 3). */
  const keyDown = (view: EditorView, event: KeyboardEvent) => {
    if (reading.reading()) return false;
    if (pressed && !view.composing) catchUp(view);
    pressed = false;
    if (event.altKey || event.ctrlKey || event.metaKey) return false;
    const l = layoutKey.getState(view.state)!;
    const { head, anchor } = view.state.selection;
    if (event.key === 'End') {
      // The browser's End goes behind the spaces a line ends in, which in the text is the next
      // line's first place, and is drawn there. Before the spaces it is drawn at this line's end.
      const { b, row } = rowAt(l, head);
      const at = lineOfRow(l.blocks[b], row);
      if (!at || at.li === at.part.lines.length - 1 || at.part.lines[at.li].hyphen) return false;
      const line = at.part.lines[at.li];
      const to = at.part.pos + line.to - line.trail;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, event.shiftKey ? anchor : to, to),
        ),
      );
      return true;
    }
    const down = event.key === 'ArrowDown';
    if ((!down && event.key !== 'ArrowUp') || view.composing) return false;
    const at = rowAt(l, head);
    let row = at.row;
    const b = at.b;
    const laid = l.blocks[b];
    if (!laid) return false;
    // After End the caret is behind the space a line ends in: the next line's first place in the
    // text, but drawn on this line.
    const line = lineOfRow(laid, row);
    const sel = document.getSelection();
    if (
      line &&
      line.li > 0 &&
      head === line.part.pos + line.part.lines[line.li].from &&
      line.part.lines[line.li - 1].trail > 0 &&
      sel?.focusNode?.nodeType === 3 &&
      sel.focusOffset === (sel.focusNode as Text).length
    )
      row--;
    // The next row in the text, which may be the next block's first.
    let nb = b;
    let nrow = row + (down ? 1 : -1);
    if (nrow < 0 || nrow >= laid.rows) {
      nb = b + (down ? 1 : -1);
      if (nb < 0 || nb >= l.blocks.length) return false;
      nrow = down ? 0 : l.blocks[nb].rows - 1;
    }
    const here = rowRect(view, f, b, row);
    const there = rowRect(view, f, nb, nrow);
    // Inside one column the browser moves the caret itself, and well.
    if (here.slice === there.slice) return false;
    const range = rowRange(l, nb, nrow);
    if (!range) return false;
    const x = goal && goal.at === head ? goal.x : view.coordsAtPos(head).left - here.left;
    const found = posAtPoint(view, f, there.left + x, there.top + there.h / 2)?.pos ?? range.first;
    const to = Math.min(range.last, Math.max(range.first, found));
    goal = { x, at: to };
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.create(view.state.doc, event.shiftKey ? anchor : to, to))
        .scrollIntoView(),
    );
    return true;
  };

  // The person's own undo history, shared with the source view (as the visual view does).
  const undoKey = (
    _state: EditorState,
    _dispatch?: (tr: Transaction) => void,
    view?: EditorView,
  ) => {
    const state = view!.state;
    const sel = state.selection;
    // A paragraph just opened with Enter is not in the paper yet: taking it back is the undo.
    if (bridge.model.phantom && sel.empty && !sel.$head.parent.content.size) {
      const near = Selection.findFrom(state.doc.resolve(sel.$head.before(1)), -1, true);
      if (near) {
        view!.dispatch(state.tr.setSelection(near));
        return true;
      }
    }
    undo.undo();
    return true;
  };
  const redoKey = () => (undo.redo(), true);
  const compile = () => (requestCompile(), true);

  const guard = new Plugin({
    filterTransaction(tr, state) {
      if (!editable && tr.docChanged && !tr.getMeta('projection')) return false;
      // A key that only moves the selection must not leave the caret where nothing can be typed
      // (between blocks). A selected atom is still allowed.
      if (
        !tr.docChanged &&
        tr.selectionSet &&
        !tr.getMeta('projection') &&
        ((tr.selection instanceof TextSelection && !tr.selection.$head.parent.inlineContent) ||
          (tr.selection instanceof NodeSelection && !tr.selection.node.isAtom))
      )
        return false;
      return bridge.filter(tr, state);
    },
  });

  const view: EditorView = new EditorView(host, {
    state: EditorState.create({
      doc: bridge.doc(),
      plugins: [
        layout,
        guard,
        maths.plugin,
        hard.plugin,
        keymap({
          [VISUAL_SHORTCUTS.undo]: undoKey,
          'Mod-y': redoKey,
          [VISUAL_SHORTCUTS.redo]: redoKey,
          [VISUAL_SHORTCUTS.compile]: compile,
          [VISUAL_SHORTCUTS.compileAlso]: compile,
          // Shift makes the letter a capital; on a Mac, Option makes it another character, and
          // the key's code is read as the lower case letter.
          'Mod-Alt-Shift-B': switchPolicy,
          'Mod-Alt-Shift-b': switchPolicy,
        }),
        keymap(baseKeymap),
      ],
    }),
    editable: () => editable,
    nodeViews: { ...maths.nodeViews, ...hard.nodeViews },
    attributes: () => ({
      class: 'pg-galley',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': opts.label,
      spellcheck: 'false',
      ...(editable ? {} : { 'aria-readonly': 'true' }),
    }),
    dispatchTransaction(tr) {
      const { state } = view.state.applyTransaction(tr);
      view.updateState(state);
      bridge.applied(tr);
      if (tr.docChanged) settling?.changed();
    },
  });
  // The editor asks for a place under a point when a click lands while a change is pending, and
  // where something is dropped. Its own answer takes a point outside a paragraph's box to be
  // before or after it; the lines of a split paragraph are outside it. Where both agree on the
  // row (a click on an atom, say) its own answer, which knows about atoms, is kept.
  const native = view.posAtCoords.bind(view);
  view.posAtCoords = (coords) => {
    const own = native(coords);
    const want = posAtPoint(view, f, coords.left, coords.top);
    if (!want) return own;
    if (own) {
      const l = layoutKey.getState(view.state)!;
      const at = rowAt(l, own.pos);
      if (at.b === want.b && at.row === want.row) return own;
    }
    return { pos: want.pos, inside: -1 };
  };
  bridge.attach({ getState: () => view.state, dispatch: (tr) => view.dispatch(tr) });
  bridge.sync();

  // The status line: what the page is against the PDF, in words (DESIGN 4.5, step 5). Not a live
  // region: settling says nothing (DESIGN 3.4), and the editor's one status is its save status.
  const status = document.createElement('p');
  status.className = 'pg-status';
  root.before(status);
  settling = settler<PMNode>({
    here: () => textBlocks(bridge, view.state.doc),
    path: () => source.path ?? null,
    caret: () => {
      const { $head } = view.state.selection;
      return view.hasFocus() && $head.parent.inlineContent ? $head.parent : null;
    },
    busy: () => view.composing,
    lastKey: () => lastKey,
    pins: ctx.pins,
    apply(changes) {
      // The eye is kept still: what it is on is put back at the same height in the window.
      const eye = eyeOn(view);
      for (const [node, pin] of changes) {
        if (pin) ctx.pins.set(node, pin);
        else ctx.pins.delete(node);
      }
      view.dispatch(view.state.tr.setMeta(layoutKey, { settle: true } satisfies Told));
      if (eye) {
        const moved = eye.top() - eye.was;
        if (Math.abs(moved) > 0.01) scrollerOf(root).scrollBy({ top: moved, behavior: 'instant' });
      }
    },
    settledOn: (build) => void (root.dataset.settled = build),
    say: (words) => void (status.textContent = words),
  });

  return {
    view,
    setEditable(on) {
      if (on === editable) return;
      editable = on;
      view.setProps({});
    },
    place() {
      // The caret as it is shown, which the editor may not have heard of yet (`readScreen`).
      readScreen(view);
      const { doc, selection } = view.state;
      const head = toSrc(bridge.model, doc, selection.head, -1);
      const anchor = selection.empty ? head : toSrc(bridge.model, doc, selection.anchor, -1);
      return { anchor, head };
    },
    select(anchor, head, focus = true) {
      const { doc } = view.state;
      const at = (off: number) => Selection.near(doc.resolve(fromSrc(bridge.model, doc, off)));
      const [a, h] = [at(anchor), at(head)];
      const sel = a.eq(h) ? a : TextSelection.between(a.$anchor, h.$head);
      if (focus) view.focus();
      view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
    },
    destroy() {
      settling?.stop();
      status.remove();
      undo.removeTrackedOrigin(bridge);
      bridge.destroy();
      view.destroy();
      reading.destroy();
      maths.destroy();
      hard.destroy();
      host.remove();
    },
  };
}

/**
 * The text blocks of the document with their source, as the bridge's model has them: what
 * settling carries a build's line map to (settle.ts, carry.ts). Headings are not in a line map.
 */
function textBlocks(bridge: Bridge, doc: PMNode): Here<PMNode>[] {
  const m = bridge.model;
  const out: Here<PMNode>[] = [];
  m.blocks.forEach((b, i) => {
    const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
    if (child >= doc.childCount) return;
    const node = doc.child(child);
    const { body, start } = b;
    if (body.kind === 'para' && node.type.name === 'paragraph')
      out.push({ node, text: body.text, pieces: body.pieces, start });
    else if (body.kind === 'list' && node.type.name === 'list')
      body.items.forEach((item, k) => {
        if (k < node.childCount)
          out.push({ node: node.child(k), text: body.text, pieces: item.pieces, start });
      });
  });
  return out;
}

/** The nearest box that scrolls the view up and down: the window's, if none inside it does. */
function scrollerOf(el: HTMLElement): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight)
      return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * What the eye is on: the caret, with focus, or else the first line in sight. `top` measures it
 * again (after a settle) and `was` is where it was.
 */
function eyeOn(view: EditorView): { was: number; top: () => number } | null {
  const at = (pos: number) => () => view.coordsAtPos(pos).top;
  if (view.hasFocus()) {
    const top = at(view.state.selection.head);
    return { was: top(), top };
  }
  const box = scrollerOf(view.dom as HTMLElement);
  const sight = box === document.scrollingElement ? 0 : box.getBoundingClientRect().top;
  for (const line of view.dom.querySelectorAll<HTMLElement>('[data-line]')) {
    const r = line.getBoundingClientRect();
    if (r.bottom <= sight) continue;
    try {
      const top = at(view.posAtDOM(line, 0));
      return { was: top(), top };
    } catch {
      return null;
    }
  }
  return null;
}

/** The frame's numbers as the style sheet reads them. */
function setVariables(root: HTMLElement, f: Frame) {
  const set = (name: string, px: number) => root.style.setProperty(name, `${px}px`);
  set('--pg-col', f.colW);
  set('--pg-line', f.lineH);
  set('--pg-size', f.size);
  set('--pg-indent', f.indent);
  set('--pg-list', listIndent(f));
  set('--pg-x0', f.x);
  set('--pg-block', f.cols * f.colW + (f.cols - 1) * f.colGap);
  for (let level = 1; level <= 5; level++) {
    const h = headOf(f, level);
    set(`--pg-h${level + 1}-size`, h.size);
    set(`--pg-h${level + 1}-line`, h.lineH);
  }
  for (let c = 0; c < f.cols; c++) set(`--pg-c${c}`, c * (f.colW + f.colGap));
}
