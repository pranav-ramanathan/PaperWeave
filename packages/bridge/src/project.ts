// LaTeX blocks -> ProseMirror document, and positions between the two.
import type { Block, Body, Mark, Parsed, Piece } from '@paperweave/latex';
import { Fragment, Mark as PMMark, type Node as PMNode, type Schema } from '@tiptap/pm/model';

/**
 * An empty paragraph the author just opened with Enter. LaTeX cannot store an empty paragraph, so
 * it lives only in the visual document until something is typed into it.
 */
export type Phantom = { index: number; srcPos: number };
export type Model = { parsed: Parsed; blocks: Block[]; phantom: Phantom | null };

/** The name of the environment a block opens, if its body is read as blocks (a theorem, an abstract). */
const opened = (parsed: Parsed, b: Block | undefined) =>
  b?.body.kind === 'raw' &&
  parsed.transparent.has(b.body.label) &&
  b.body.text.startsWith('\\begin')
    ? b.body.label
    : null;

/**
 * Where the words of the empty environment that block `k` opens go, or -1 if block `k` does not
 * open one: after the indentation of its first line, where a paragraph emptied there began.
 */
function emptyBody(parsed: Parsed, blocks: Block[], k: number): number {
  const env = opened(parsed, blocks[k]);
  const end = blocks[k + 1];
  if (!env || end?.body.kind !== 'raw' || end.body.text !== `\\end{${env}}`) return -1;
  const from = blocks[k].start + blocks[k].body.text.length;
  return from + /^[ \t]*(\n[ \t]*)?/.exec(parsed.src.slice(from, end.start))![0].length;
}

/**
 * The blocks the visual document is made of. An environment with nothing in it
 * (`\begin{abstract}`, blank lines, `\end{abstract}`) gets an empty paragraph of no source text
 * between its two lines: the place its words are typed. Without one, emptying an abstract left
 * nowhere inside it for the caret, and the next words went in before its `\begin`.
 */
export function model(parsed: Parsed, phantom: Phantom | null = null): Model {
  const blocks = parsed.blocks.filter((b) => b.body.kind !== 'ws');
  for (let k = blocks.length - 2; k >= 0; k--) {
    const start = emptyBody(parsed, blocks, k);
    if (start >= 0)
      blocks.splice(k + 1, 0, { start, body: { kind: 'para', text: '', pieces: [] } });
  }
  return { parsed, blocks, phantom };
}

/** The empty paragraph of an empty environment (`model`): it has no source text of its own. */
export const isEmptyBody = (b: Block | undefined) => b?.body.kind === 'para' && !b.body.text;

export const markKey = (marks: readonly string[]) => [...new Set(marks)].sort().join(',');
/**
 * Whether two lists of marks are the same set, as `markKey` compares them. Most pieces in a row
 * have the very same list, or none: those are answered without making the keys (a paper's
 * projection compared every piece's key with the last one's).
 */
const sameMarks = (a: readonly string[], b: readonly string[]) =>
  a === b || (a.length === b.length && a.every((m, i) => m === b[i])) || markKey(a) === markKey(b);
/** How many positions a piece takes up in the visual document. */
export const width = (p: Piece) =>
  p.k === 'text' ? p.e - p.s : p.k === 'ws' || p.k === 'esc' || p.k === 'atom' ? 1 : 0;

const ATOM = {
  math: 'math_inline',
  ref: 'ref',
  cite: 'cite',
  raw: 'raw_inline',
  def: 'raw_inline',
} as const;

/**
 * Builds the visual document for a model. The editor owns the schema instance, so the projector is
 * made per editor; unchanged blocks keep their parsed body object across edits, so their nodes are
 * reused as they are.
 */
export function projector(schema: Schema): (m: Model) => PMNode {
  const pmMarks = (marks: Mark[]) => PMMark.setFrom(marks.map((m) => schema.marks[m].create()));
  const inline = (pieces: Piece[], text: string): Fragment => {
    const out: PMNode[] = [];
    let buf = '';
    let bufMarks: Mark[] = [];
    const flush = () => {
      if (buf) out.push(schema.text(buf, pmMarks(bufMarks)));
      buf = '';
    };
    for (const p of pieces) {
      if (p.k === 'atom') {
        flush();
        const src = text.slice(p.s, p.e);
        out.push(schema.nodes[ATOM[p.type!]].create({ src }, null, pmMarks(p.marks)));
        continue;
      }
      const shown =
        p.k === 'text' ? text.slice(p.s, p.e) : p.k === 'ws' ? ' ' : p.k === 'esc' ? p.ch! : '';
      if (!shown) continue;
      if (!sameMarks(p.marks, bufMarks)) flush();
      buf += shown;
      bufMarks = p.marks;
    }
    flush();
    return Fragment.fromArray(out);
  };
  const cache = new WeakMap<Body, PMNode>();
  const node = (body: Body): PMNode => {
    let n = cache.get(body);
    if (n) return n;
    const { nodes } = schema;
    if (body.kind === 'para') n = nodes.paragraph.create(null, inline(body.pieces, body.text));
    else if (body.kind === 'heading')
      n = nodes.heading.create({ level: body.level }, inline(body.pieces, body.text));
    else if (body.kind === 'list')
      n = nodes.list.create(
        { ordered: body.ordered },
        body.items.map((it) =>
          nodes.list_item.create(
            { depth: it.depth, env: it.env, label: it.label ?? null },
            inline(it.pieces, body.text),
          ),
        ),
      );
    else if (body.kind === 'math') n = nodes.math_block.create({ src: body.text });
    else if (body.kind === 'error')
      n = nodes.frozen.create({ src: body.text, message: body.message });
    else n = nodes.raw_block.create({ src: body.text, label: (body as { label: string }).label });
    cache.set(body, n);
    return n;
  };
  return (m) => {
    const children = m.blocks.map((b) => node(b.body));
    if (m.phantom) children.splice(m.phantom.index, 0, schema.nodes.paragraph.create());
    return schema.topNodeType.create(null, children);
  };
}

export type Spot = {
  /** Index into model.blocks, or -1 for the phantom paragraph. */
  block: number;
  /** Position of the text block's first character in the visual document. */
  contentStart: number;
  /** Display offset inside the text block. */
  off: number;
  pieces: Piece[];
  /** Source text and absolute start of the block the pieces index into. */
  text: string;
  base: number;
};

/** The text block around a visual position, or null if the position is not inside one. */
export function locate(m: Model, doc: PMNode, pos: number): Spot | null {
  const $p = doc.resolve(pos);
  if (!$p.parent.isTextblock) return null;
  const i = $p.index(0);
  const spot = { contentStart: $p.start(), off: $p.parentOffset };
  if (m.phantom && i === m.phantom.index)
    return { ...spot, block: -1, pieces: [], text: '', base: m.phantom.srcPos };
  const block = m.phantom && i > m.phantom.index ? i - 1 : i;
  const { start, body } = m.blocks[block];
  const pieces =
    body.kind === 'list' ? body.items[$p.index(1)].pieces : (body as { pieces: Piece[] }).pieces;
  return { ...spot, block, pieces, text: body.text, base: start };
}

/**
 * Source offset of a visual position. Markup such as `\emph{` sits between two visible
 * characters; `side` says which of them the offset should stay next to: -1 the one before (a
 * caret, or the end of a selection), 1 the one after (the start of a selection).
 */
export function toSrc(m: Model, doc: PMNode, pos: number, side: -1 | 1 = -1): number {
  const spot = locate(m, doc, pos);
  if (!spot) {
    const i = doc.resolve(pos).index(0);
    const b = m.blocks[m.phantom && i > m.phantom.index ? i - 1 : i];
    return b ? b.start : m.parsed.src.length;
  }
  let d = 0;
  let at = spot.pieces.find((p) => p.k !== 'pre')?.s ?? 0;
  for (const p of spot.pieces) {
    const w = width(p);
    if (!w) continue;
    if (spot.off < d + w) {
      if (p.k === 'text' && spot.off > d) return spot.base + p.s + spot.off - d;
      return spot.base + (side > 0 ? p.s : at);
    }
    d += w;
    at = p.e;
  }
  return spot.base + at;
}

/** Visual position of a caret at a source offset. */
export function fromSrc(m: Model, doc: PMNode, src: number): number {
  let i = m.blocks.findIndex((b) => b.start + b.body.text.length > src);
  if (i < 0) i = m.blocks.length - 1;
  if (i < 0) return 0;
  // A caret in the whitespace between two blocks belongs to the end of the earlier one; in an
  // empty environment, to its empty paragraph, which may start where its `\end` does.
  const { start: next } = m.blocks[i];
  if (i > 0 && (next > src || (next === src && isEmptyBody(m.blocks[i - 1])))) i--;
  const { start, body } = m.blocks[i];
  const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
  let pos = 0;
  for (let k = 0; k < child; k++) pos += doc.child(k).nodeSize;
  const tbs =
    body.kind === 'list'
      ? body.items.map((it) => it.pieces)
      : 'pieces' in body
        ? [body.pieces]
        : [];
  if (!tbs.length) return pos;
  const rel = Math.max(0, src - start);
  pos += body.kind === 'list' ? 1 : 0;
  for (const pieces of tbs) {
    const last = pieces[pieces.length - 1];
    let d = 0;
    if (pieces === tbs[tbs.length - 1] || rel < last.e) {
      for (const p of pieces) {
        if (rel < p.e) return pos + 1 + d + (p.k === 'text' ? Math.max(0, rel - p.s) : 0);
        d += width(p);
      }
      return pos + 1 + d;
    }
    pos += pieces.reduce((n, p) => n + width(p), 2);
  }
  return pos;
}

/**
 * The note of the footnote whose mark is the atom at `pos` (P27), as a model of its own: one text
 * block, the note's pieces, at the source offsets of the block the mark is in. Its `pre`
 * (`\footnote{`) and `post` (`}`) keep every edit inside the braces, as a heading's do. Null where
 * the atom at `pos` is no footnote whose words are running text (the parser gave it no `note`).
 */
export function noteOf(m: Model, doc: PMNode, pos: number): Model | null {
  const node = doc.nodeAt(pos);
  if (!node || !node.isInline || !node.isAtom) return null;
  const spot = locate(m, doc, pos);
  if (!spot || spot.block < 0) return null;
  let d = 0;
  for (const p of spot.pieces) {
    const w = width(p);
    if (w && d === spot.off) {
      if (p.k !== 'atom' || !p.note) return null;
      const body: Body = { kind: 'para', text: spot.text, pieces: p.note };
      return { parsed: m.parsed, blocks: [{ start: spot.base, body }], phantom: null };
    }
    d += w;
    if (d > spot.off) return null;
  }
  return null;
}

/** Which part of a float a person types in (P29a): its caption, or a cell of its table. */
export type FloatPart = 'caption' | { row: number; column: number };
/**
 * A field of a block's front matter a person types in (P20a): the title, an author or the
 * keywords, by its place in the block's `front`.
 */
export type TitlePart = { field: number };
/** A part of a raw block that is typed in as words. */
export type Part = FloatPart | TitlePart;

/**
 * A part of the figure or table that is the block at `pos` (P29a), as a model of its own: one
 * text block, the part's pieces, at the source offsets of the float's block, as `noteOf` gives a
 * footnote's note. Its `pre` and `post` keep every edit inside the part: a caption's braces, or a
 * cell's own words, never its `&` or `\\`. Null where the block at `pos` is no float, or the parser
 * did not read that part as words (a table that is not a plain grid has no cells). A title, an
 * author or the keywords of the block (P20a) are parts in the same way, inside their braces; one
 * written in a class's own markup is not read as words, and has none.
 */
export function partOf(m: Model, doc: PMNode, pos: number, which: Part): Model | null {
  const node = doc.nodeAt(pos);
  const $p = doc.resolve(pos);
  if (!node || node.type.name !== 'raw_block' || $p.depth) return null;
  const i = $p.index(0);
  if (m.phantom && i === m.phantom.index) return null;
  const block = m.blocks[m.phantom && i > m.phantom.index ? i - 1 : i];
  return block && block.body.text === node.attrs.src ? partAt(m, block.start, which) : null;
}

/** The part `which` of the float whose block starts at `start` (see `partOf`), or null. */
export function partAt(m: Model, start: number, which: Part): Model | null {
  const block = m.blocks.find((b) => b.start === start);
  const body = block?.body;
  if (body?.kind !== 'raw') return null;
  const pieces =
    which === 'caption'
      ? body.caption
      : 'field' in which
        ? body.front?.[which.field]?.pieces
        : body.cells?.[which.row]?.[which.column];
  if (!pieces) return null;
  const part: Body = { kind: 'para', text: body.text, pieces };
  return { parsed: m.parsed, blocks: [{ start, body: part }], phantom: null };
}
