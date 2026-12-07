// The spike's view: a galley of real text in prosemirror-view, its line ends forced by widget
// decorations, shown through per-column slices that are moved into place by relative offsets
// (the design's section 4.2). No bridge and no LaTeX: the question is only how the view behaves.
// What was found, and why the code is shaped as it is, is in docs/pages-spike-view.md.
import { baseKeymap } from '@tiptap/pm/commands';
import { history, redo, undo } from '@tiptap/pm/history';
import { keymap } from '@tiptap/pm/keymap';
import { type Node as PMNode, Schema } from '@tiptap/pm/model';
import { EditorState, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import {
  type Block,
  breakParagraph,
  type Geometry,
  type Line,
  type Measure,
  offset,
  paginate,
  type Paged,
  slice,
  target,
} from './layout';
import { heading, paragraph, seeded } from './text';

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    heading: { group: 'block', content: 'text*', toDOM: () => ['h2', 0] },
    text: {},
  },
});

/** What the page is asked to do differently, from the address. */
export type Options = {
  /** Up and Down at the edge of a column are left to the browser. */
  nativeVertical: boolean;
  /** A press outside a line's text is left to the browser. */
  nativeMouse: boolean;
  /** No slices: the galley as one column. */
  unsliced: boolean;
  /** Line ends are kept where they are while an input method is composing. */
  holdWhileComposing: boolean;
  /** Pages far from the screen are brought up to date between keys, not in them. */
  deferFar: boolean;
  /** Line ends are places where the line may break (`<wbr>`), not breaks (`<br>`). */
  softEnds: boolean;
  /** Blocks far from the screen are not laid out or painted (`content-visibility`). */
  skipFar: boolean;
  /** Pages of text to generate. */
  pages: number;
};

type Laid = {
  blocks: { node: PMNode; start: number; lines: Line[] | null }[];
  paged: Paged;
  decos: DecorationSet;
  /** Per block, what its decorations were made from. */
  made: Map<PMNode, { from: string; lines: Line[] | null }>;
  /** The first block whose decorations are behind the layout, or -1. */
  stale: number;
};

/** What a transaction may say to the layout. */
type Told = { flush: number } | { rebreak: true };

export const layoutKey = new PluginKey<Laid>('pages-spike-layout');

type Context = {
  g: Geometry;
  measure: Measure;
  sliced: boolean;
  /** Line ends are places where the line may break, not breaks. */
  soft: boolean;
  /** The lines of each paragraph, kept for as long as the paragraph is. */
  broken: WeakMap<PMNode, Line[]>;
  /** Paragraphs whose lines were kept through a composition, to be broken again after it. */
  held: Set<PMNode>;
};

/** The slice a line of a block is in. */
function sliceOf(paged: Paged, b: number, li: number) {
  let s = paged.at[b].slice;
  for (const [unit, k] of paged.cross[b] ?? []) if (li >= unit) s = k;
  return s;
}

/**
 * The end of a line: a break, after a hyphen if the line ends inside a word. Where the next
 * line is in another column the break is a block, whose margin moves the flow there.
 */
function lineEnd(hyphen: boolean, jump: number | null, soft: boolean) {
  return () => {
    let end: HTMLElement;
    if (jump === null) end = document.createElement(soft ? 'wbr' : 'br');
    else {
      end = document.createElement('span');
      end.className = 'pg-jump';
      end.style.marginTop = `${jump}px`;
    }
    if (!hyphen) return end;
    // The hyphen is drawn by the style sheet, so it is in no text: not found, not copied, not read.
    const span = document.createElement('span');
    span.className = 'pg-hy';
    span.setAttribute('aria-hidden', 'true');
    span.append(end);
    return span;
  };
}

/** The decorations of one block: its slice, and for a paragraph its line ends and word spaces. */
function decorate(
  node: PMNode,
  start: number,
  lines: Line[] | null,
  paged: Paged,
  b: number,
  { g, sliced, soft }: Context,
) {
  const out: Decoration[] = [];
  const { slice: own, pad } = paged.at[b];
  // A paragraph in two columns has a box as wide as the text block and as high as its lines,
  // and each line of it is set in from the box's edge to its own column. The lines in the
  // later column are moved there by a jump in the flow inside the box (`lineEnd`), not by an
  // offset of their own.
  const cross = paged.cross[b];
  // Every block is told its height, which the layout knows: a block far from the screen is
  // then not laid out or painted at all (content-visibility), and still takes its room.
  const height = ((lines ? lines.length : 2) + pad) * g.lineH;
  out.push(
    Decoration.node(start, start + node.nodeSize, {
      class: `pg-b${sliced ? ` s${own}` : ''}${cross ? ' pg-x' : ''}`,
      style: `height:${height}px` + (pad ? `;padding-top:${(1 + pad) * g.lineH}px` : ''),
    }),
  );
  if (!lines) return out;
  const text = start + 1;
  // A line end can be left to the browser where the next line cannot be set beside this one:
  // together they are wider than the column. Not in a split paragraph, whose box is wider.
  const full = (li: number) => !cross && lines[li].natural + lines[li + 1].natural > g.colW + 1;
  lines.forEach((line, li) => {
    if (li < lines.length - 1) {
      const jump = cross?.find(([unit]) => unit === li + 1)?.[2] ?? null;
      const wraps = soft && full(li);
      // Where the line may wrap after the spaces it ends in, nothing is needed: the browser
      // wraps there, there being no room for the next line.
      if (!(wraps && line.trail && !line.hyphen))
        out.push(
          Decoration.widget(text + line.to, lineEnd(line.hyphen, jump, wraps), {
            side: -1,
            key: `${line.hyphen ? 'hy' : 'br'}${jump ?? ''}${wraps ? 's' : ''}`,
          }),
        );
    }
    const space = line.space > 0 ? `word-spacing:${line.space.toFixed(3)}px` : undefined;
    if (cross) {
      // One element for the whole line, the spaces it ends in too: it is set in once.
      if (line.to > line.from)
        out.push(
          Decoration.inline(text + line.from, text + line.to, {
            class: `pg-l c${slice(sliceOf(paged, b, li), g).col}`,
            ...(space ? { style: space } : {}),
          }),
        );
    } else if (soft) {
      // Every line is one element that does not wrap; the spaces after it are outside it.
      if (line.to - line.trail > line.from)
        out.push(
          Decoration.inline(text + line.from, text + line.to - line.trail, {
            class: 'pg-l',
            ...(space ? { style: space } : {}),
          }),
        );
    } else if (space && line.to - line.trail > line.from)
      out.push(Decoration.inline(text + line.from, text + line.to - line.trail, { style: space }));
  });
  return out;
}

/**
 * A paragraph's lines after a change made while an input method is composing: the same line
 * ends, moved with the text, and only the word spaces worked out again. Breaking the paragraph
 * afresh could move a line end past the text being composed, and the editor would have to
 * redraw that text, which ends the composition.
 */
function keptLines(
  node: PMNode,
  start: number,
  before: Laid,
  mapping: Mapping,
  { g, measure }: Context,
): Line[] | null {
  const old = before.blocks[blockAt(before, start)];
  if (!old || old.start !== start || !old.lines) return null;
  const text = node.textContent;
  const lines: Line[] = [];
  let from = 0;
  for (let li = 0; li < old.lines.length; li++) {
    const last = li === old.lines.length - 1;
    const to = last ? text.length : mapping.map(start + 1 + old.lines[li].to, -1) - start - 1;
    if (to < from || to > text.length) return null;
    let trail = 0;
    while (!last && to - trail > from && text[to - trail - 1] === ' ') trail++;
    const hyphen = !last && old.lines[li].hyphen;
    const shown = text.slice(from, to - trail);
    const gaps = shown.split(' ').length - 1;
    const natural = measure(shown + (hyphen ? '-' : ''));
    const room = g.colW - (li === 0 ? g.indent : 0) - natural;
    const space = last || !gaps ? 0 : Math.max(0, room / gaps);
    lines.push({ from, to, trail, hyphen, space, natural });
    from = to;
  }
  return lines;
}

/**
 * Lay the document out and bring the decorations up to date: all of them for a block whose
 * text changed, and for the others only up to slice `upTo`. A block further on whose place
 * changed keeps its old decorations for now (`stale`).
 */
function lay(
  doc: PMNode,
  before: Laid | null,
  mapped: DecorationSet,
  ctx: Context,
  upTo: number,
  composing: Mapping | null,
): Laid {
  const blocks: Laid['blocks'] = [];
  const units: Block[] = [];
  doc.forEach((node, start) => {
    let lines: Line[] | null = null;
    if (node.type.name === 'paragraph') {
      lines = ctx.broken.get(node) ?? null;
      if (!lines) {
        const kept = composing && before ? keptLines(node, start, before, composing, ctx) : null;
        if (kept) ctx.held.add(node);
        lines = kept ?? breakParagraph(node.textContent, ctx.g.colW, ctx.g.indent, ctx.measure);
        ctx.broken.set(node, lines);
      }
    }
    blocks.push({ node, start, lines });
    units.push({ units: lines ? lines.length : 2, heading: !lines });
  });
  const paged = paginate(units, ctx.g);
  const made: Laid['made'] = new Map();
  const drop: Decoration[] = [];
  const add: Decoration[] = [];
  let stale = -1;
  blocks.forEach(({ node, start, lines }, b) => {
    const cross = paged.cross[b];
    const from = `${paged.at[b].slice}|${paged.at[b].pad}|${cross ? cross.join(';') : ''}`;
    const was = made.has(node) ? undefined : before?.made.get(node);
    if (was && was.lines === lines) {
      if (was.from === from) return void made.set(node, was);
      if (paged.at[b].slice >= upTo) {
        if (stale < 0) stale = b;
        return void made.set(node, was);
      }
    }
    made.set(node, { from, lines });
    const end = start + node.nodeSize;
    for (const d of mapped.find(start, end)) if (d.from >= start && d.to <= end) drop.push(d);
    add.push(...decorate(node, start, lines, paged, b, ctx));
  });
  const decos = drop.length || add.length ? mapped.remove(drop).add(doc, add) : mapped;
  return { blocks, paged, decos, made, stale };
}

/** The block a position is in. */
function blockAt(laid: Laid, pos: number) {
  let lo = 0;
  let hi = laid.blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (laid.blocks[mid].start <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The block a position is in, and the line of it. */
export function lineAt(laid: Laid, pos: number) {
  const b = blockAt(laid, pos);
  const { start, lines } = laid.blocks[b];
  if (!lines) return { b, li: 0 };
  const o = pos - start - 1;
  let li = 0;
  while (li < lines.length - 1 && lines[li].to <= o) li++;
  return { b, li };
}

/** Where a line is shown, from the galley element's top left corner. */
export function lineBox(laid: Laid, g: Geometry, b: number, li: number) {
  const k = sliceOf(laid.paged, b, li);
  // A heading's own line is its second: the first is the space above it.
  const unit = laid.paged.at[b].line + li + (laid.blocks[b].lines ? 0 : 1);
  const to = target(slice(k, g), g);
  return { x: to.x, y: to.y + (unit - k * g.colLines) * g.lineH, slice: k };
}

/** The first and last place a caret can be on a line. */
function lineRange(laid: Laid, b: number, li: number) {
  const { start, node, lines } = laid.blocks[b];
  if (!lines) return { first: start + 1, last: start + node.nodeSize - 1 };
  const line = lines[li];
  const first = start + 1 + line.from;
  // A line that ends inside a word has no place of its own at its end: that place is the
  // next line's start.
  const last = start + 1 + line.to - line.trail - (line.hyphen ? 1 : 0);
  return { first, last: Math.max(first, last) };
}

/**
 * The place in the text nearest a point of the window, found from the layout: which sheet and
 * column, which line of it, and only then, from the text's own boxes, which letter of the line.
 * `view.posAtCoords` cannot be used: it takes a point outside a paragraph's box to be before or
 * after the paragraph, and the lines of a split paragraph are outside it.
 */
export function posAtPoint(view: EditorView, g: Geometry, left: number, top: number) {
  const laid = layoutKey.getState(view.state)!;
  const { at } = laid.paged;
  const origin = view.dom.getBoundingClientRect();
  const x = left - origin.left;
  const y = top - origin.top;
  const pages = Math.ceil(laid.paged.slices / g.cols);
  const page = Math.min(pages - 1, Math.max(0, Math.floor(y / (g.pageH + g.gap))));
  const col = Math.min(
    g.cols - 1,
    Math.max(0, Math.floor((x - g.left + g.gutter / 2) / (g.colW + g.gutter))),
  );
  const k = Math.min(laid.paged.slices - 1, page * g.cols + col);
  const row = Math.floor((y - target(slice(k, g), g).y) / g.lineH);
  const unit = Math.min(
    laid.paged.lines - 1,
    k * g.colLines + Math.min(g.colLines - 1, Math.max(0, row)),
  );
  let lo = 0;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (at[mid].line <= unit) lo = mid;
    else hi = mid - 1;
  }
  const b = lo;
  const lines = laid.blocks[b].lines;
  // Below a column's last line (the room a heading left) is that line.
  const li = lines ? Math.min(lines.length - 1, unit - at[b].line) : 0;
  const { first, last } = lineRange(laid, b, li);
  const caret = (pos: number) => view.coordsAtPos(pos, pos === first ? 1 : -1).left;
  let from = first;
  let to = last;
  while (from < to) {
    const mid = (from + to + 1) >> 1;
    if (caret(mid) <= left) from = mid;
    else to = mid - 1;
  }
  const pos = from < last && left - caret(from) > caret(from + 1) - left ? from + 1 : from;
  return { pos, b, li };
}

const CSS = (g: Geometry) => `
.pg-root { position: relative; width: ${g.pageW}px; margin: 0 auto; overflow: clip; }
.pg-root.pg-unsliced { width: ${g.colW}px; background: #fff; overflow: visible; }
.pg-sheets { position: absolute; inset: 0; }
.pg-sheet { position: absolute; left: 0; width: ${g.pageW}px; height: ${g.pageH}px; background: #fff; box-shadow: 0 1px 4px rgb(0 0 0 / 25%); }
.pg-sheet span { position: absolute; left: 0; right: 0; bottom: 28px; text-align: center; font: 12px var(--pw-font-serif), serif; color: #333; }
.pg-galley { position: relative; z-index: 0; width: ${g.colW}px; margin: 0; padding: 0; outline: none; color: #111;
  font: 400 13.3333px/${g.lineH}px var(--pw-font-serif), serif; font-kerning: normal; font-variant-ligatures: normal;
  white-space: pre; overflow-wrap: normal; caret-color: rgb(255 0 0); }
.pg-galley ::selection { background: rgb(0 220 0); color: #111; }
.pg-galley p { margin: 0; padding: 0; min-height: ${g.lineH}px; text-indent: ${g.indent}px; }
.pg-galley h2 { margin: 0; padding: ${g.lineH}px 0 0; height: ${2 * g.lineH}px; box-sizing: border-box; font: inherit; font-weight: 700; }
.pg-hy::before { content: '-'; }
.pg-jump { display: block; }
.pg-soft p { white-space: pre-wrap; }
.pg-soft .pg-l { white-space: pre; }
.pg-b { position: relative; }
.pg-skip .pg-b:not(.pg-x) { content-visibility: auto; }
.pg-b.pg-x { left: ${g.left}px; width: ${g.cols * g.colW + (g.cols - 1) * g.gutter}px; min-height: 0; z-index: -1; pointer-events: none; }
.pg-x > .pg-l { pointer-events: auto; }
${Array.from({ length: g.cols }, (_, c) => `.pg-x > .c${c} { margin-left: ${c * (g.colW + g.gutter)}px; }`).join('\n')}
`;

/** Draws what is behind the text (the sheets) and keeps one style rule per slice. */
function surroundings(view: EditorView, root: HTMLElement, g: Geometry, nonce: string) {
  const fixed = document.createElement('style');
  fixed.nonce = nonce;
  fixed.textContent = CSS(g);
  const moved = document.createElement('style');
  moved.nonce = nonce;
  document.head.append(fixed, moved);
  const sheets = document.createElement('div');
  sheets.className = 'pg-sheets';
  sheets.setAttribute('aria-hidden', 'true');
  root.prepend(sheets);
  let pages = 0;
  const draw = () => {
    const { slices } = layoutKey.getState(view.state)!.paged;
    const sheet = moved.sheet!;
    // A slice's rule is written once: where slice k goes does not depend on the text.
    for (let k = sheet.cssRules.length; k < slices; k++) {
      const o = offset(k, g);
      sheet.insertRule(`.s${k}{left:${o.x}px;top:${o.y}px}`, k);
    }
    const count = Math.ceil(slices / g.cols);
    if (count === pages) return;
    pages = count;
    root.style.height = `${count * (g.pageH + g.gap)}px`;
    sheets.replaceChildren(
      ...Array.from({ length: count }, (_, p) => {
        const el = document.createElement('div');
        el.className = 'pg-sheet';
        el.style.top = `${p * (g.pageH + g.gap)}px`;
        const no = document.createElement('span');
        no.textContent = String(p + 1);
        el.append(no);
        return el;
      }),
    );
  };
  draw();
  return {
    update: draw,
    destroy() {
      fixed.remove();
      moved.remove();
      sheets.remove();
    },
  };
}

/** The generated paper: paragraphs and headings until the columns of `pages` pages are full. */
function generate(pages: number, g: Geometry, measure: Measure) {
  const rnd = seeded(20261203);
  const nodes: PMNode[] = [];
  const units: Block[] = [];
  let section = 1;
  let until = 0;
  const want = pages * g.cols;
  for (;;) {
    if (until === 0) {
      nodes.push(schema.node('heading', null, schema.text(heading(rnd, section++))));
      units.push({ units: 2, heading: true });
      until = 5 + Math.floor(rnd() * 5);
    }
    const text = paragraph(rnd);
    nodes.push(schema.node('paragraph', null, schema.text(text)));
    units.push({ units: breakParagraph(text, g.colW, g.indent, measure).length, heading: false });
    until--;
    const { slices, lines } = paginate(units, g);
    // Full, but for some room in the last column, so that typing does not add a page at once.
    if (slices > want || (slices === want && lines > want * g.colLines - 20)) break;
  }
  while (paginate(units, g).slices > want || nodes[nodes.length - 1].type.name === 'heading') {
    nodes.pop();
    units.pop();
  }
  return schema.node('doc', null, nodes);
}

/** One change, in milliseconds: the state, the DOM, the browser's layout, and all since the key. */
export type KeyTime = { apply: number; update: number; layout: number; sinceKey: number };

export type Mounted = {
  view: EditorView;
  geometry: Geometry;
  options: Options;
  /** One entry per change to the text. */
  keys: KeyTime[];
  /** One entry per step that brought far pages up to date, in milliseconds. */
  steps: number[];
  /** Compositions started and ended, as the browser said. */
  compositions: { started: number; ended: number };
  /** The layout as plain data, for the tests. */
  layout(): {
    slices: number;
    /** Far pages are still to be brought up to date. */
    pending: boolean;
    blocks: { start: number; line: number; slice: number; pad: number; lines: Line[] | null }[];
  };
  /** Where a line is, in the window. */
  box(b: number, li: number): { left: number; top: number; slice: number };
  posAtPoint(left: number, top: number): number;
  /** Lay out and paint every block, or go back to skipping the far ones: to measure them all. */
  drawAll(on: boolean): void;
  select(anchor: number, head?: number): void;
  destroy(): void;
};

/** How many slices past the screen are kept up to date in the key itself: two pages' worth. */
const NEAR_PAGES = 2;
/** How many slices one step between keys brings up to date. */
const STEP_PAGES = 2;

export function mount(
  root: HTMLElement,
  shape: Geometry,
  options: Options,
  nonce: string,
): Mounted {
  const sliced = !options.unsliced;
  // Without slices the same code lays out one endless column at the galley's own place.
  const g: Geometry = sliced
    ? shape
    : { ...shape, cols: 1, colLines: 1e9, pageH: 1e12, left: 0, top: 0 };
  root.classList.toggle('pg-unsliced', !sliced);
  root.classList.toggle('pg-soft', options.softEnds);
  root.classList.toggle('pg-skip', options.skipFar);
  const host = document.createElement('div');
  root.append(host);

  // Widths are measured with the galley's own font, so that what is measured is what is drawn.
  const canvas = document.createElement('canvas').getContext('2d')!;
  const probe = document.createElement('div');
  probe.style.cssText = `font: 400 13.3333px var(--pw-font-serif), serif; position: absolute; visibility: hidden`;
  root.append(probe);
  const cs = getComputedStyle(probe);
  canvas.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  probe.remove();
  const widths = new Map<string, number>();
  const measure: Measure = (text) => {
    let w = widths.get(text);
    if (w === undefined) widths.set(text, (w = canvas.measureText(text).width));
    return w;
  };

  const ctx: Context = {
    g,
    measure,
    sliced,
    soft: options.softEnds,
    broken: new WeakMap(),
    held: new Set(),
  };
  // The slices that are kept up to date as the text changes: those on the screen and a little on.
  let near = Infinity;
  // Up and Down keep to one distance from the column's edge while they follow each other.
  let goal: { x: number; at: number } | null = null;

  const layout = new Plugin<Laid>({
    key: layoutKey,
    state: {
      init: (_, state) => lay(state.doc, null, DecorationSet.empty, ctx, Infinity, null),
      apply(tr, before, _old, state) {
        const told = tr.getMeta(layoutKey) as Told | undefined;
        if (told && 'rebreak' in told) {
          for (const node of ctx.held) ctx.broken.delete(node);
          ctx.held.clear();
          return lay(state.doc, before, before.decos, ctx, near, null);
        }
        if (tr.docChanged) {
          const composing =
            options.holdWhileComposing && tr.getMeta('composition') !== undefined
              ? tr.mapping
              : null;
          const mapped = before.decos.map(tr.mapping, tr.doc);
          return lay(state.doc, before, mapped, ctx, options.deferFar ? near : Infinity, composing);
        }
        if (told) return lay(state.doc, before, before.decos, ctx, told.flush, null);
        return before;
      },
    },
    props: {
      decorations: (state) => layoutKey.getState(state)!.decos,
      handleKeyDown(view, event) {
        if (
          (event.key === 'Home' || event.key === 'End') &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !view.composing
        ) {
          // Native Home can scroll instead of moving the caret. Native End goes behind the
          // trailing spaces, where a line-end widget draws the caret on the next line.
          const laid = layoutKey.getState(view.state)!;
          const { head, anchor } = view.state.selection;
          const { b, li } = lineAt(laid, head);
          const lines = laid.blocks[b].lines;
          const end = event.key === 'End';
          const line = lines?.[li];
          if (!line) return false;
          const trail = line.hyphen || li === lines.length - 1 ? 0 : line.trail;
          const to = laid.blocks[b].start + 1 + (end ? line.to - trail : line.from);
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, event.shiftKey ? anchor : to, to),
            ),
          );
          return true;
        }
        const down = event.key === 'ArrowDown';
        if ((!down && event.key !== 'ArrowUp') || event.altKey || event.ctrlKey || event.metaKey)
          return false;
        if (options.nativeVertical || !sliced || view.composing) return false;
        const laid = layoutKey.getState(view.state)!;
        const { head, anchor } = view.state.selection;
        const at = lineAt(laid, head);
        const b = at.b;
        let li = at.li;
        const lines = laid.blocks[b].lines;
        // After End the caret is behind the space a line ends in: the same place in the text
        // as the next line's start, but drawn on this one.
        const focus = document.getSelection();
        if (
          lines &&
          li > 0 &&
          head === laid.blocks[b].start + 1 + lines[li].from &&
          lines[li - 1].trail > 0 &&
          focus?.focusNode?.nodeType === 3 &&
          focus.focusOffset === (focus.focusNode as Text).length
        )
          li--;
        // The next line in the text, which may be the next block's first.
        let nb = b;
        let nli = li + (down ? 1 : -1);
        if (nli < 0 || nli >= (lines ? lines.length : 1)) {
          nb = b + (down ? 1 : -1);
          if (nb < 0 || nb >= laid.blocks.length) return false;
          nli = down ? 0 : (laid.blocks[nb].lines?.length ?? 1) - 1;
        }
        const here = lineBox(laid, g, b, li);
        const there = lineBox(laid, g, nb, nli);
        // Inside one column the browser moves the caret itself, and well.
        if (here.slice === there.slice) return false;
        const origin = view.dom.getBoundingClientRect();
        const x =
          goal && goal.at === head ? goal.x : view.coordsAtPos(head).left - origin.left - here.x;
        // The next line in the text, at the same distance from its column's edge.
        const { first, last } = lineRange(laid, nb, nli);
        const found = posAtPoint(
          view,
          g,
          origin.left + there.x + x,
          origin.top + there.y + g.lineH / 2,
        ).pos;
        const to = Math.min(last, Math.max(first, found));
        goal = { x, at: to };
        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.create(view.state.doc, event.shiftKey ? anchor : to, to))
            .scrollIntoView(),
        );
        return true;
      },
    },
    view: (view) => {
      const around = surroundings(view, root, g, nonce);
      // A press that is not on a line's own text: in a margin, between the columns, after a
      // short line. The browser would look for the nearest text in the galley as it is laid
      // out, not as it is shown, so the place is found from the layout instead.
      const press = (event: MouseEvent) => {
        if (event.button !== 0 || !sliced || options.nativeMouse) return;
        const laid = layoutKey.getState(view.state)!;
        const want = posAtPoint(view, g, event.clientX, event.clientY);
        const hit = document.caretPositionFromPoint?.(event.clientX, event.clientY);
        if (hit && view.dom.contains(hit.offsetNode) && hit.offsetNode !== view.dom) {
          try {
            const native = lineAt(laid, view.posAtDOM(hit.offsetNode, hit.offset, -1));
            if (native.b === want.b && native.li === want.li) return;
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
      // The slices on the screen, and two pages on.
      const look = () => {
        const top = root.getBoundingClientRect().top;
        const page = Math.floor((innerHeight - top) / (g.pageH + g.gap));
        near = sliced ? (Math.max(0, page) + 1 + NEAR_PAGES) * g.cols : Infinity;
      };
      // Pages further on are brought up to date between keys, a few at a time.
      let waiting = 0;
      const step = () => {
        waiting = 0;
        const laid = layoutKey.getState(view.state)!;
        if (laid.stale < 0 || view.composing) return;
        const t0 = performance.now();
        const upTo = Math.max(near, laid.paged.at[laid.stale].slice + STEP_PAGES * g.cols);
        view.dispatch(view.state.tr.setMeta(layoutKey, { flush: upTo } satisfies Told));
        void root.offsetHeight;
        steps.push(performance.now() - t0);
      };
      const later = () => {
        if (!waiting && layoutKey.getState(view.state)!.stale >= 0)
          waiting = window.setTimeout(step, 30);
      };
      // Scrolled to: what comes into view is brought up to date at once.
      const scrolled = () => {
        look();
        const laid = layoutKey.getState(view.state)!;
        if (laid.stale >= 0 && laid.paged.at[laid.stale].slice < near)
          view.dispatch(view.state.tr.setMeta(layoutKey, { flush: near } satisfies Told));
      };
      // When a composition is over its paragraph is broken again. (After the editor has read
      // what the input method left, which it does a little later.)
      const composed = () => {
        compositions.ended++;
        window.setTimeout(() => {
          if (ctx.held.size && !view.isDestroyed)
            view.dispatch(view.state.tr.setMeta(layoutKey, { rebreak: true } satisfies Told));
        }, 60);
      };
      const composes = () => compositions.started++;
      look();
      root.addEventListener('mousedown', press);
      view.dom.addEventListener('compositionstart', composes);
      view.dom.addEventListener('compositionend', composed);
      addEventListener('scroll', scrolled, { passive: true });
      addEventListener('resize', scrolled);
      return {
        update(v, prev) {
          if (layoutKey.getState(v.state) !== layoutKey.getState(prev)) around.update();
          later();
        },
        destroy() {
          clearTimeout(waiting);
          root.removeEventListener('mousedown', press);
          view.dom.removeEventListener('compositionstart', composes);
          view.dom.removeEventListener('compositionend', composed);
          removeEventListener('scroll', scrolled);
          removeEventListener('resize', scrolled);
          around.destroy();
        },
      };
    },
  });

  const keys: KeyTime[] = [];
  const steps: number[] = [];
  const compositions = { started: 0, ended: 0 };
  let pressed = 0;
  const onKey = () => (pressed = performance.now());
  document.addEventListener('keydown', onKey, true);

  const view = new EditorView(host, {
    state: EditorState.create({
      // As much text as fills the pages asked for, sliced or not.
      doc: generate(options.pages, shape, measure),
      plugins: [
        layout,
        history(),
        keymap({ 'Mod-z': undo, 'Mod-y': redo, 'Shift-Mod-z': redo }),
        keymap(baseKeymap),
      ],
    }),
    attributes: { class: 'pg-galley', 'aria-label': 'Paper', spellcheck: 'false' },
    dispatchTransaction(tr) {
      const t0 = performance.now();
      const next = view.state.apply(tr);
      const t1 = performance.now();
      view.updateState(next);
      const t2 = performance.now();
      if (!tr.docChanged) return;
      // Ask for a measurement, so that the browser's own layout is done and counted.
      void root.offsetHeight;
      const t3 = performance.now();
      keys.push({ apply: t1 - t0, update: t2 - t1, layout: t3 - t2, sinceKey: t3 - pressed });
    },
  });

  return {
    view,
    geometry: g,
    options,
    keys,
    steps,
    compositions,
    layout() {
      const laid = layoutKey.getState(view.state)!;
      return {
        slices: laid.paged.slices,
        pending: laid.stale >= 0,
        blocks: laid.blocks.map(({ start, lines }, b) => ({ start, lines, ...laid.paged.at[b] })),
      };
    },
    box(b, li) {
      const origin = view.dom.getBoundingClientRect();
      const at = lineBox(layoutKey.getState(view.state)!, g, b, li);
      return { left: origin.left + at.x, top: origin.top + at.y, slice: at.slice };
    },
    posAtPoint: (left, top) => posAtPoint(view, g, left, top).pos,
    drawAll: (on) => void root.classList.toggle('pg-skip', !on && options.skipFar),
    select(anchor, head = anchor) {
      view.focus();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)));
    },
    destroy() {
      document.removeEventListener('keydown', onKey, true);
      view.destroy();
      host.remove();
    },
  };
}
