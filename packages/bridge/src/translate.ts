// Visual edit -> source splices. The bridge never regenerates LaTeX: it works out which source
// characters an edit touched and replaces exactly those.
import { commentOpen, escape, type Item, parse, TEXT_WORDS, type Piece } from '@paperweave/latex';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Transform } from '@tiptap/pm/transform';
import { isEmptyBody, locate, markKey, type Model, type Phantom, width } from './project.ts';

/** Replace source [from, to) with insert. A list is sorted and never overlaps. */
export type Edit = { from: number; to: number; insert: string };
export type Translation = {
  edits: Edit[];
  phantom: Phantom | null;
  /** Backspace reversed the recorded Enter insertion. */
  restoresSplit?: true;
  /** The caret is to be put in the phantom paragraph once the edits are in (leaving a list). */
  leave?: boolean;
};

// An odd run of backslashes then letters is a control word; an even run is a line break.
const AFTER_WORD = /(^|[^\\])(\\\\)*\\[a-zA-Z]+$/;
const AFTER_BREAK = /(^|[^\\])(\\\\)+$/;
// A text symbol such as \ldots followed by spaces: TeX skips them, so a space typed there would vanish.
const AFTER_EATEN = new RegExp('(^|[^\\\\])(\\\\\\\\)*\\\\(' + TEXT_WORDS.join('|') + ')[ \\t]+$');

/** The smallest changed range between two documents: before[a, endA) became after[a, endB). */
export function diff(before: PMNode, after: PMNode) {
  const a = before.content.findDiffStart(after.content);
  if (a == null) return null;
  let { a: endA, b: endB } = before.content.findDiffEnd(after.content)!;
  const overlap = a - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  return { a, endA, endB };
}

/**
 * Where text with the given styles goes when typed at a display offset: the source offset
 * (relative to the block) and the piece index it sits before. Null if no such place exists.
 */
function gapFor(pieces: Piece[], off: number, marks: string): { at: number; gap: number } | null {
  let d = 0;
  let lo = 0;
  let hi = pieces.length;
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const w = width(p);
    if (p.k === 'text' && d < off && off < d + w)
      return markKey(p.marks) === marks ? { at: p.s + off - d, gap: i + 0.5 } : null;
    if (w && d + w <= off) lo = i + 1;
    if (w && d >= off) {
      hi = i;
      break;
    }
    d += w;
  }
  const stack: string[] = [];
  for (let g = 0; g <= hi; g++) {
    // Never before the block's own opening (\item, \section{) or after its closing.
    const inside = pieces[g]?.k !== 'pre' && pieces[g - 1]?.k !== 'post';
    if (g >= lo && inside && markKey(stack) === marks)
      return { at: g < pieces.length ? pieces[g].s : (pieces[g - 1]?.e ?? 0), gap: g };
    const p = pieces[g];
    if (p?.k === 'open') stack.push(p.mark!);
    else if (p?.k === 'close') stack.pop();
  }
  return null;
}

/** Replace display range [off, offEnd) of one text block with plain text carrying `marks`. */
function replaceText(
  text: string,
  pieces: Piece[],
  off: number,
  offEnd: number,
  ins: string,
  marks: string,
  before = '',
  /** `ins` is paragraphs a blank line apart, which stay apart (a paste of several). */
  paragraphs = false,
): Edit[] | null {
  // Invisible characters escape to nothing: typing one must change nothing in the source.
  const esc = paragraphs ? ins.split('\n\n').map(escape).join('\n\n') : escape(ins);
  const del: [number, number][] = [];
  const gone = pieces.map(() => false);
  let fixed = false;
  let d = 0;
  pieces.forEach((p, i) => {
    const w = width(p);
    const x = Math.max(off, d);
    const y = Math.min(offEnd, d + w);
    if (w && x < y) {
      // A macro definition can break the whole build if it goes: only the source editor may.
      if (p.type === 'def') fixed = true;
      gone[i] = x === d && y === d + w;
      del.push(p.k === 'text' ? [p.s + x - d, p.s + y - d] : [p.s, p.e]);
    }
    d += w;
  });

  if (fixed) return null;

  let at = -1;
  let gap = -1;
  if (esc) {
    const g = gapFor(pieces, off, marks);
    if (!g) return null;
    ({ at, gap } = g);
    // A space typed just after a line break would vanish into the next line's indentation, so
    // it goes before the break instead. Both places show the same thing.
    const prev = pieces[gap - 1];
    if (prev?.k === 'ws' && /^ +$/.test(esc)) at = prev.s;
  }

  // A style group left with nothing in it goes too: \emph{} is noise.
  const open: number[] = [];
  pieces.forEach((p, j) => {
    if (p.k === 'open') open.push(j);
    if (p.k !== 'close' || !open.length) return;
    const i = open.pop()!;
    let shown = 0;
    let kept = gap > i && gap <= j ? 1 : 0;
    for (let k = i + 1; k < j; k++) {
      if (width(pieces[k])) shown++;
      if (width(pieces[k]) && !gone[k]) kept++;
    }
    if (shown && !kept) del.push([pieces[i].s, pieces[i].e], [p.s, p.e]);
  });

  del.sort((x, y) => x[0] - y[0]);
  const edits: Edit[] = [];
  for (const [from, to] of del) {
    const prev = edits[edits.length - 1];
    if (prev && from <= prev.to) prev.to = Math.max(prev.to, to);
    else edits.push({ from, to, insert: '' });
  }
  if (esc) {
    const host = edits.find((e) => e.from <= at && at <= e.to);
    if (host) host.insert = esc;
    else edits.push({ from: at, to: at, insert: esc });
    edits.sort((x, y) => x.from - y.from);
  }
  for (const e of edits) {
    // Deleting everything on a line must not leave a blank line: that would split the paragraph.
    const eol = /^[ \t]*\n/.exec(text.slice(e.to, e.to + 80));
    if (!e.insert && eol && /\n[ \t]*$/.test(text.slice(Math.max(0, e.from - 80), e.from)))
      e.to += eol[0].length;
  }
  for (const e of edits)
    e.insert = guard(before + text.slice(0, e.from), e.insert || text[e.to] || '') + e.insert;
  return edits;
}

/** What must go between `tail` and `next` so that joining them does not change their meaning. */
export function guard(tail: string, next: string) {
  const c = next[0] ?? '';
  // Anything placed after a comment on the same line would become part of the comment.
  const line = tail.slice(tail.lastIndexOf('\n') + 1);
  if (c && c !== '\n' && commentOpen(line)) return '\n';
  // A letter after a command name would extend the name; * or [ would become its argument; a
  // space or tab would be swallowed (a line break is not, so it is left alone).
  tail = tail.slice(-64);
  // LaTeX looks past spaces and one line break (not a blank line) for a [ or a star.
  if (c === '[' || c === '*') {
    tail = tail.replace(/[ \t]*(\n[ \t]*)?$/, '');
    if (c === '[' && /\\begin\{[^{}]*\}$/.test(tail)) return '{}';
  }
  if (c === ' ' && AFTER_EATEN.test(tail)) return '\\';
  if (c === '\t' && AFTER_EATEN.test(tail)) return '{}';
  const word = AFTER_WORD.test(tail);
  if (word && /[A-Za-z]/.test(c)) return '{}';
  if (word && (c === ' ' || c === '\t')) return '{}';
  if ((word || AFTER_BREAK.test(tail)) && (c === '*' || c === '[')) return '{}';
  return '';
}

const breakBefore = (src: string, at: number) =>
  at === 0 || /(^|\n)[ \t]*\n[ \t]*$/.test(src.slice(Math.max(0, at - 200), at));
// A paragraph needs no blank line before the `\end` line of the environment it is in (a theorem's
// last paragraph, P32): the `\end` ends it.
const breakAfter = (src: string, at: number) =>
  at >= src.length || /^[ \t]*\n[ \t]*(\n|$|\\end\{)/.test(src.slice(at, at + 200));

const hasBlank = (ws: string) => /\n[ \t]*\n/.test(ws);

/**
 * Words put in the empty paragraph of an empty environment (project.ts `model`), at `at`: on a
 * line of their own between its `\begin` line and its `\end` line. `k` is the paragraph's block.
 */
function intoEmpty(m: Model, k: number, at: number, esc: string): Edit {
  const src = m.parsed.src;
  const open = m.blocks[k - 1];
  const before = src.slice(open.start + open.body.text.length, at);
  const after = src.slice(at, m.blocks[k + 1].start);
  const lead = before.includes('\n') ? '' : '\n';
  const tail = after.includes('\n') ? '' : '\n';
  return { from: at, to: at, insert: lead + guard(src.slice(0, at) + lead, esc) + esc + tail };
}
const TOP_WHOLE = /^\\begin\{([^{}]+)\}[\s\S]*\\end\{([^{}]+)\}$/;

/**
 * Deleting exactly one top-level block takes its source and one stretch of the whitespace beside
 * it: the one after, unless that alone holds the blank line between paragraphs (then the one
 * before), and at the end of the file the one before. So no blank line is lost or gained, and
 * a stretch left with more than one blank line is cut back to one.
 */
function removeBlock(
  m: Model,
  before: PMNode,
  after: PMNode,
  a: number,
  endA: number,
  endB: number,
  hint?: { from: number; to: number; size: number },
): Translation | null {
  if (endB !== a) return null;
  // Two equal blocks side by side cannot be told apart by comparing documents: the editor knows.
  if (hint && !hint.size && before.resolve(hint.from).depth === 0) {
    a = hint.from;
    endA = hint.to;
  }
  const $a = before.resolve(a);
  const node = $a.nodeAfter;
  if ($a.depth !== 0 || !node) return null;
  const i = $a.index(0);
  const ph = m.phantom;
  if (ph && i === ph.index) return null;
  const k = ph && i > ph.index ? i - 1 : i;
  // An empty environment goes whole: its `\begin` line, its empty paragraph and its `\end` line.
  const box = isEmptyBody(m.blocks[k + 1]) && !(ph && ph.index > i && ph.index <= i + 3);
  const z = box ? k + 2 : k;
  const size = box ? node.nodeSize + 2 + before.child(i + 2).nodeSize : node.nodeSize;
  if (endA !== a + size) return null;
  if (!before.copy(before.content.cut(0, a).append(before.content.cut(endA))).eq(after))
    return null;
  const blk = m.blocks[k];
  const body = blk?.body;
  if (!body) return null;
  let ok = box;
  const name = node.type.name;
  if (box) ok = body.text === node.attrs.src;
  else if (name === 'math_block') ok = body.kind === 'math' && body.text === node.attrs.src;
  else if (name === 'raw_block' && body.kind === 'raw' && body.text === node.attrs.src) {
    const w = TOP_WHOLE.exec(body.text);
    ok = w
      ? w[1] === w[2] &&
        w[1] === body.label &&
        w[1] !== 'document' &&
        !m.parsed.transparent.has(w[1])
      : body.label === 'label' && /^\\label\{[^{}]*\}$/.test(body.text);
  } else if (name === 'heading') ok = body.kind === 'heading' && !node.content.size;
  else if (name === 'list')
    ok = body.kind === 'list' && node.childCount === 1 && !node.child(0).content.size;
  if (!ok) return null;
  const src = m.parsed.src;
  const s = blk.start;
  const e = m.blocks[z].start + m.blocks[z].body.text.length;
  const prev = m.blocks[k - 1];
  const next = m.blocks[z + 1];
  const prevEnd = prev ? prev.start + prev.body.text.length : 0;
  const nextStart = next ? next.start : src.length;
  const useBefore =
    !!prev && (!next || (hasBlank(src.slice(e, nextStart)) && !hasBlank(src.slice(prevEnd, s))));
  let from = useBefore ? prevEnd : s;
  let to = useBefore ? e : nextStart;
  // The stretch that stays can hold more than one blank line (an equation put in the middle of
  // a break leaves `\n` on one side and `\n\n\n` on the other). Line breaks beyond one blank
  // line go too, if the stretch removed had a line break of its own: they were made around the block.
  const kept = useBefore ? src.slice(e, nextStart) : src.slice(prevEnd, s);
  const gone = useBefore ? src.slice(prevEnd, s) : src.slice(e, nextStart);
  const excess = (kept.match(/\n/g)?.length ?? 0) - 2;
  if (excess > 0 && gone.includes('\n')) {
    if (useBefore && /^\n+$/.test(src.slice(e, e + excess))) to += excess;
    else if (!useBefore && /^\n+$/.test(src.slice(s - excess, s))) from -= excess;
  }
  const insert = guard(src.slice(0, from), src[to] ?? '');
  // A just-opened empty paragraph further down moves up with the block that went.
  return {
    edits: [{ from, to, insert }],
    phantom: ph && { ...ph, index: ph.index - (i < ph.index ? z - k + 1 : 0) },
  };
}

/** How deep a list may go: LaTeX's itemize and enumerate stop at four levels. */
const DEEPEST = 3;

/**
 * Tab (`by` 1) or Shift+Tab (-1) on the list item the selection starts in: the item and the items
 * under it one level deeper, or one less deep, as a change to the visual document that the bridge
 * writes as LaTeX (`nestEdit`). Null where the selection is not in a list item, or where the item
 * has nothing to go under (the first item of a list) or is not nested.
 */
export function nestItem(state: EditorState, by: 1 | -1): Transaction | null {
  const $f = state.selection.$from;
  if ($f.depth !== 2 || $f.parent.type.name !== 'list_item') return null;
  const list = $f.node(1);
  const k = $f.index(1);
  const d: number = list.child(k).attrs.depth;
  if (by > 0 ? !k || list.child(k - 1).attrs.depth < d : !d) return null;
  const tr = state.tr;
  let pos = $f.before(2);
  for (let q = k; q < list.childCount && (q === k || list.child(q).attrs.depth > d); q++) {
    const node = list.child(q);
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, depth: node.attrs.depth + by });
    pos += node.nodeSize;
  }
  return tr;
}

/**
 * The source edits for `nestItem`'s change: item k and the items under it, k to e-1, one level
 * deeper or less deep. Undefined if the change is not that; null to refuse.
 *
 * The items are flat (`Item`); the nested lists are in the gaps between them. A gap holds the
 * `\end` of each list that closes there, or the `\begin` of the one that opens. Moving k..e-1
 * changes two gaps and nothing else: the one before k and the one after e-1. Each gains or loses
 * one `\begin` or one `\end` line, and lines that move go as they were written. The text of
 * every item, its `\item`, label and indentation stay as they are.
 */
function nestEdit(m: Model, before: PMNode, after: PMNode): Translation | null | undefined {
  if (before.childCount !== after.childCount) return undefined;
  let i = -1;
  for (let k = 0; k < before.childCount; k++)
    if (!before.child(k).eq(after.child(k))) {
      if (i >= 0) return undefined;
      i = k;
    }
  if (i < 0) return undefined;
  const was = before.child(i);
  const now = after.child(i);
  if (was.type.name !== 'list' || !was.sameMarkup(now)) return undefined;
  if (was.childCount !== now.childCount) return undefined;
  const moved: number[] = [];
  for (let k = 0; k < was.childCount; k++) {
    const x = was.child(k);
    const y = now.child(k);
    if (!x.content.eq(y.content) || x.attrs.env !== y.attrs.env || x.attrs.label !== y.attrs.label)
      return undefined;
    if (x.attrs.depth !== y.attrs.depth) moved.push(k);
  }
  if (!moved.length) return undefined;
  const blk = m.blocks[m.phantom && i > m.phantom.index ? i - 1 : i];
  if (blk?.body.kind !== 'list' || blk.body.items.length !== was.childCount) return null;
  const { text, items } = blk.body;
  const k = moved[0];
  const d = items[k].depth;
  const by = now.child(k).attrs.depth - d;
  let e = k + 1;
  while (e < items.length && items[e].depth > d) e++;
  if (
    (by !== 1 && by !== -1) ||
    moved.length !== e - k ||
    moved.some((q, j) => q !== k + j || now.child(q).attrs.depth !== items[q].depth + by)
  )
    return null;

  const shut = (p: Piece) => /^\\end\{[^{}]*\}/.exec(text.slice(p.s, p.e))?.[0];
  /** The posts of an item that close a list, in order: the deepest list first. */
  const ends = (it: Item) => it.pieces.filter((p) => p.k === 'post' && shut(p));
  const contentEnd = (it: Item) => [...it.pieces].reverse().find((p) => p.k !== 'post')!.e;
  /** After item q and the `\end` of each list it is in that is deeper than `depth`. */
  const subEnd = (q: number, depth: number) => {
    const n = items[q].depth - depth;
    if (!n) return contentEnd(items[q]);
    const p = ends(items[q])[n - 1];
    return p.s + shut(p)!.length;
  };
  /** The line of a list's `\end`, as a stretch to take out: from the line break before it. */
  const endLine = (p: Piece) => {
    let from = p.s;
    while (text[from - 1] === ' ' || text[from - 1] === '\t') from--;
    from = text[from - 1] === '\n' ? from - 1 : p.s;
    return { from, to: p.s + shut(p)!.length };
  };
  /** The spaces that indent the line at p, or '' if something is written before p on it. */
  const lead = (p: number) => {
    const line = text.slice(text.lastIndexOf('\n', p - 1) + 1, p);
    return /^[ \t]*$/.test(line) ? line : '';
  };
  /** Where item q's own `\item` is: the last one in its pre before its label. */
  const itemAt = (q: number) => {
    const { label, pieces } = items[q];
    const end = label === undefined ? pieces[0].e : text.lastIndexOf(`[${label}]`, pieces[0].e);
    return text.lastIndexOf('\\item', end - 1);
  };
  const line = (r: { from: number; to: number }) => text.slice(r.from, r.to);

  const edits: Edit[] = [];
  const X = itemAt(k);
  if (X < items[k].pieces[0].s) return null;
  if (by > 0) {
    // Under the item before at k's level: into the list that item already has, or a new one.
    if (!k || items[k - 1].depth < d) return null;
    if (Math.max(...items.slice(k, e).map((it) => it.depth)) >= DEEPEST) return null;
    let close: string;
    const c = items[k - 1].depth - d;
    if (!c) {
      const ind = lead(X);
      const env = items[k].env;
      edits.push({ from: X, to: X, insert: `\\begin{${env}}\n${ind}  ` });
      close = `\n${ind}\\end{${env}}`;
    } else {
      // The item before has a list of its own, closed just before k: k joins it, and its \end
      // moves to after k's own items.
      const r = endLine(ends(items[k - 1])[c - 1]);
      edits.push({ ...r, insert: '' });
      close = line(r).startsWith('\n') ? line(r) : `\n${line(r)}`;
    }
    const y = subEnd(e - 1, d);
    edits.push({ from: y, to: y, insert: close });
  } else {
    if (!d) return null;
    // The first item of k's list: the item after the last one that is less deep.
    let first = k;
    while (items[first - 1].depth >= d) first--;
    const begin = items[first].pieces[0].s;
    if (!text.startsWith('\\begin{', begin)) return null;
    const ind = lead(begin);
    const env = items[k].env;
    let open: string;
    if (first === k) {
      // k opens its list: the list's \begin goes, with the option on its line.
      const head = text.slice(begin, X);
      if (!/^\\begin\{[^{}]*\}(\[[^\n%]*\])?\s*$/.test(head)) return null;
      edits.push({ from: begin, to: X, insert: '' });
      open = `\n${ind}${head.trimEnd()}`;
    } else {
      // The items before k stay in the list, which now ends before k.
      const y = subEnd(k - 1, d);
      edits.push({ from: y, to: y, insert: `\n${ind}\\end{${env}}` });
      open = `\n${ind}\\begin{${env}}`;
    }
    const last = items[e - 1];
    const n = last.depth - d;
    const siblings = e < items.length && items[e].depth === d;
    if (siblings && !n) {
      // The items after k in its list go on in a list of k's.
      const y = contentEnd(last);
      edits.push({ from: y, to: y, insert: open });
    } else {
      // The list goes on after k (closed by its own \end), or k's own list does (with the items
      // after k in it): one \end fewer after k's items.
      const r = endLine(ends(last)[siblings ? n - 1 : n]);
      edits.push({ ...r, insert: '' });
    }
  }
  edits.sort((x, y) => x.from - y.from);

  // What the edits give must read as the same items, at the depths asked for.
  let out = '';
  let at = 0;
  for (const ed of edits) {
    out += text.slice(at, ed.from) + ed.insert;
    at = ed.to;
  }
  out += text.slice(at);
  const res = parse(out, m.parsed.transparent, { ligatures: m.parsed.ligatures }).blocks;
  const body = res[0]?.body;
  const shown = (t: string, it: Item) =>
    JSON.stringify([
      it.label,
      it.pieces.filter((p) => p.k !== 'pre' && p.k !== 'post').map((p) => [p.k, t.slice(p.s, p.e)]),
    ]);
  if (
    res.length !== 1 ||
    body?.kind !== 'list' ||
    body.items.length !== items.length ||
    body.items.some(
      (it, q) => it.depth !== now.child(q).attrs.depth || shown(out, it) !== shown(text, items[q]),
    )
  )
    return null;
  const base = blk.start;
  return {
    edits: edits.map((ed) => ({ from: ed.from + base, to: ed.to + base, insert: ed.insert })),
    phantom: m.phantom,
  };
}

/** Commands on a line of their own that only make room or break a page: they go with what is around them. */
const SPACING = new Set([
  ...['vspace', 'vskip', 'smallskip', 'medskip', 'bigskip', 'noindent', 'newpage', 'clearpage'],
  ...['pagebreak', 'par', 'vfill', 'bigbreak', 'medbreak', 'smallbreak', 'cleardoublepage'],
]);

/** A selection that was replaced: its ends in the document before, and the plain paragraphs put in. */
export type Across = { from: number; to: number; paras: string[] };

const hasDef = (pieces: Piece[], lo: number, hi: number) =>
  pieces.some((p) => p.type === 'def' && p.e > lo && p.s < hi);

/**
 * Whether removing source `[from, to)` would delete a protected macro definition (`def`) or a
 * non-removable block (preamble, command line, unmatched transparent environment, frozen block).
 * Shared by `translate()` and selection replacement paths (`pasteSource`, `insertCommand`).
 */
export function hasProtectedSource(m: Model, from: number, to: number): boolean {
  if (from >= to) return false;
  const open: string[] = [];
  for (const blk of m.blocks) {
    const end = blk.start + blk.body.text.length;
    if (end <= from) continue;
    if (blk.start >= to) break;
    const lo = Math.max(0, from - blk.start);
    const hi = Math.min(blk.body.text.length, to - blk.start);
    const { body } = blk;
    if (body.kind === 'para' || body.kind === 'heading') {
      if (hasDef(body.pieces, lo, hi)) return true;
    } else if (body.kind === 'list') {
      if (body.items.some((it) => hasDef(it.pieces, lo, hi))) return true;
    } else if (body.kind === 'raw') {
      if (from > blk.start || to < end) return true;
      const w = TOP_WHOLE.exec(body.text);
      if (w && w[1] === w[2] && w[1] === body.label && w[1] !== 'document') continue;
      if (body.label === 'label' && /^\\label\{[^{}]*\}$/.test(body.text)) continue;
      if (body.label === 'comment' || SPACING.has(body.label)) continue;
      // A theorem or an abstract: its \begin line and its \end line, both inside.
      if (m.parsed.transparent.has(body.label) && body.text.startsWith('\\begin'))
        open.push(body.label);
      else if (body.label === 'end' && open.length && body.text === `\\end{${open.at(-1)}}`)
        open.pop();
      else return true;
    } else if (body.kind !== 'math') return true;
  }
  return open.length > 0;
}

/**
 * Plain unmarked text or plain paragraphs in `slice`: `[]` when empty, `[text]` for inline text,
 * or one string per paragraph. Null if any mark, atom, or non-paragraph block appears.
 */
export function plainSlice(slice: Slice): string[] | null {
  const { content, openStart, openEnd } = slice;
  if (!content.childCount) return [];
  if (!openStart && !openEnd) {
    let text = '';
    let inline = true;
    content.forEach((n) => {
      if (!n.isText || n.marks.length) inline = false;
      else text += n.text ?? '';
    });
    if (inline) return [text];
  }
  if (openStart > 1 || openEnd > 1) return null;
  const paras: string[] = [];
  let ok = true;
  content.forEach((n) => {
    if (n.type.name !== 'paragraph') {
      ok = false;
      return;
    }
    let text = '';
    n.forEach((c) => {
      if (!c.isText || c.marks.length) ok = false;
      else text += c.text ?? '';
    });
    paras.push(text);
  });
  return ok ? paras : null;
}

/**
 * A selection that runs from one block into another, deleted or typed over, where the blocks are
 * not all paragraphs: a formula, a figure, a heading or a list lies between the ends, or an end is
 * in a heading or a list. Undefined if the older rules decide (paragraphs only, or one list);
 * null to refuse.
 *
 * Each end either keeps what is left of its paragraph, or stands at the edge of a heading or a
 * list, which then goes or stays whole. Everything between goes, and must be something that may:
 * text, formulas, whole environments, lone labels, comments, spacing.
 */
function acrossBlocks(m: Model, before: PMNode, across: Across): Translation | null | undefined {
  const $f = before.resolve(across.from);
  const $t = before.resolve(across.to);
  if (!$f.parent.isTextblock || !$t.parent.isTextblock) return undefined;
  const bi = $f.index(0);
  const bj = $t.index(0);
  if (bi === bj) return undefined;
  const name = (i: number) => before.child(i).type.name;
  let paras = true;
  for (let k = bi; k <= bj; k++) if (name(k) !== 'paragraph') paras = false;
  if (paras) return undefined;
  if (m.phantom) return null;
  const src = m.parsed.src;
  const end = (k: number) => m.blocks[k].start + m.blocks[k].body.text.length;

  // The left end: inside a paragraph (its head stays), or at the very start of a heading or list.
  let from: number;
  let first: number; // the first block that goes whole
  // A paragraph selected from its first character goes whole, as a heading does.
  const openL = name(bi) === 'paragraph' && $f.parentOffset > 0;
  if (name(bi) === 'paragraph' && !openL) {
    from = m.blocks[bi].start;
    first = bi;
  } else if (openL) {
    const x = locate(m, before, across.from)!;
    const g = gapFor(x.pieces, x.off, '');
    if (!g) return null;
    from = x.base + g.at;
    first = bi + 1;
  } else {
    const atStart = !$f.parentOffset && ($f.depth === 1 || $f.index(1) === 0);
    if (!atStart) return null;
    from = m.blocks[bi].start;
    first = bi;
  }

  // The right end: inside a paragraph (its tail stays), at the very end of a heading or list
  // (it goes), or at its very start (it stays whole).
  let to: number;
  let last: number; // the last block that goes whole
  // A paragraph selected to its last character goes whole too.
  const openR = name(bj) === 'paragraph' && $t.parentOffset < $t.parent.content.size;
  if (name(bj) === 'paragraph' && !openR) {
    last = bj;
    to = end(bj);
  } else if (openR) {
    const y = locate(m, before, across.to)!;
    const g = gapFor(y.pieces, y.off, '');
    if (!g) return null;
    to = y.base + g.at;
    last = bj - 1;
  } else {
    const top = before.child(bj);
    const atStart = !$t.parentOffset && ($t.depth === 1 || $t.index(1) === 0);
    const atEnd =
      $t.parentOffset === $t.parent.content.size &&
      ($t.depth === 1 || $t.index(1) === top.childCount - 1);
    if (atEnd && $t.parent.content.size) {
      last = bj;
      to = end(bj);
    } else if (atStart) {
      last = bj - 1;
      // Nothing between: the left paragraph's own tail is all that goes.
      to = last >= first ? end(last) : end(bi);
    } else return null;
  }

  if (hasProtectedSource(m, from, to)) return null;

  let insert = across.paras.map(escape).join('\n\n');
  if (!openL && !openR) {
    if (across.paras.every((p) => !p)) insert = '';
    const prevEnd = first > 0 ? end(first - 1) : 0;
    const nextStart = m.blocks[last + 1]?.start ?? src.length;
    if (insert)
      // The words typed are a paragraph of their own.
      insert =
        (breakBefore(src, from) ? '' : '\n\n') + insert + (breakAfter(src, to) ? '' : '\n\n');
    else if (hasBlank(src.slice(prevEnd, from)) && hasBlank(src.slice(to, nextStart)))
      // One blank line is left where there were two.
      to = nextStart;
  }
  // Nothing of the source is selected (the end of a paragraph to the start of the heading after
  // it): nothing changes, and the view is drawn again from the source.
  if (from === to && !insert) return { edits: [], phantom: null };
  const lead = guard(src.slice(0, from), insert || src[to] || '');
  return { edits: [{ from, to, insert: lead + insert }], phantom: null };
}

/** What pieces show, one entry per place, with its marks: a character, or an atom whole. */
function shownOf(text: string, pieces: Piece[]): string[] {
  const out: string[] = [];
  for (const p of pieces) {
    const marks = p.marks.join(',');
    if (p.k === 'text') for (const ch of text.slice(p.s, p.e)) out.push(`${marks}:${ch}`);
    else if (p.k === 'ws') out.push(`${marks}: `);
    else if (p.k === 'esc') out.push(`${marks}:${p.ch}`);
    else if (p.k === 'atom') out.push(`${marks}:${p.type}:${text.slice(p.s, p.e)}`);
  }
  return out;
}

/**
 * The paragraph after a heading joined to the end of its title (Backspace at the paragraph's
 * start, Delete at the title's end). `a` is the end of the title, `b` the start of the paragraph.
 * The closing brace goes after the paragraph's words, with nothing between the two blocks but
 * what keeps the last word of the title one. Null (refused) where a title cannot hold what the
 * paragraph has: a footnote, a command the page shows as LaTeX, a comment at its end, anything
 * that would not read back as the same title.
 */
function headingJoin(m: Model, before: PMNode, a: number, b: number): Translation | null {
  if (m.phantom) return null;
  const x = locate(m, before, a);
  const y = locate(m, before, b);
  if (!x || !y || x.block < 0 || y.block !== x.block + 1) return null;
  const post = x.pieces.at(-1);
  if (post?.k !== 'post') return null;
  const src = m.parsed.src;
  if (!/^\s*$/.test(src.slice(x.base + x.text.length, y.base))) return null;
  if (
    y.pieces.some(
      (p) => p.k === 'pre' || p.k === 'post' || p.note || p.type === 'raw' || p.type === 'def',
    )
  )
    return null;
  const close = x.base + post.s;
  const lead = guard(src.slice(0, close), src[y.base] ?? '');
  // What the heading becomes must read back as the title's words, then the paragraph's.
  const text = x.text.slice(0, post.s) + lead + y.text + '}';
  const res = parse(text, m.parsed.transparent, { ligatures: m.parsed.ligatures }).blocks;
  const head = res[0]?.body;
  const was = m.blocks[x.block].body;
  if (
    res.length !== 1 ||
    head?.kind !== 'heading' ||
    was.kind !== 'heading' ||
    head.level !== was.level ||
    head.text !== text ||
    shownOf(text, head.pieces).join('\n') !==
      [...shownOf(x.text, x.pieces), ...shownOf(y.text, y.pieces)].join('\n')
  )
    return null;
  const end = y.base + y.text.length;
  return {
    edits: [
      { from: close, to: y.base, insert: lead },
      { from: end, to: end, insert: '}' },
    ],
    phantom: m.phantom,
  };
}

/**
 * Work out the source edits for a change to the visual document, or null if the change is not one
 * the visual editor can express (the caller then refuses it and points the author to source mode).
 */
export function translate(
  m: Model,
  before: PMNode,
  after: PMNode,
  /** Where a single plain replacement happened, if the change was one. */
  hint?: { from: number; to: number; size: number },
  /** The selection the change replaced, if it ran from one text block into another. */
  across?: Across,
  /** Where the change split a block in two (Enter), if that is all it did. */
  cut?: number,
  /** Where the preceding Enter inserted two LFs, for an inverse join from either direction. */
  splitAt?: number,
): Translation | null {
  const res = translateInner(m, before, after, hint, across, cut, splitAt);
  return res && !res.edits.some((e) => hasProtectedSource(m, e.from, e.to)) ? res : null;
}

function translateInner(
  m: Model,
  before: PMNode,
  after: PMNode,
  hint?: { from: number; to: number; size: number },
  across?: Across,
  cut?: number,
  splitAt?: number,
): Translation | null {
  const dd = diff(before, after);
  if (across) {
    const s = acrossBlocks(m, before, across);
    if (s !== undefined) return s;
  }
  if (!dd) return { edits: [], phantom: m.phantom };
  const nest = nestEdit(m, before, after);
  if (nest !== undefined) return nest;
  // Comparing documents cannot tell where "ab" went into "abab". When the editor says exactly
  // where it replaced text, use that, so the splice lands under the caret and nowhere else.
  const $from = hint && before.resolve(hint.from);
  if ($from?.parent.isTextblock && before.resolve(hint!.to).parent.isTextblock)
    Object.assign(dd, { a: hint!.from, endA: hint!.to, endB: hint!.from + hint!.size });
  const { a, endA, endB } = dd;
  const src = m.parsed.src;
  const $a = before.resolve(a);
  const $endA = before.resolve(endA);
  const abs = (base: number, edits: Edit[]) =>
    edits.map((e) => ({ from: e.from + base, to: e.to + base, insert: e.insert }));
  const para = (n: PMNode | null | undefined) => n?.type.name === 'paragraph';

  // A new empty paragraph before block i. It is anchored to the end of the block before it.
  const open = (i: number): Translation | null => {
    if (m.phantom) return null;
    const prev = m.blocks[i - 1];
    const srcPos = prev ? prev.start + prev.body.text.length : (m.blocks[0]?.start ?? src.length);
    return { edits: [], phantom: { index: i, srcPos } };
  };

  // Enter at the end of a block: a new empty paragraph appears between blocks.
  if (endA === a && $a.depth === 0 && endB === a + 2 && para(after.nodeAt(a)))
    return open($a.index(0));

  // Enter inside a paragraph.
  const $x = after.resolve(a);
  const $y = after.resolve(endB);
  if (endA === a && endB === a + 2 && $a.depth === 1 && para($a.parent) && !$x.sameParent($y)) {
    if (
      !para($x.parent) ||
      !para($y.parent) ||
      $x.parentOffset !== $x.parent.content.size ||
      $y.parentOffset
    )
      return null;
    const spot = locate(m, before, a)!;
    if (spot.block < 0) return null;
    // Enter at the end of one paragraph and Enter at the start of the next produce the same
    // document. The bridge keeps the new paragraph only if the caret ends up inside it.
    if (spot.off === 0) return open($a.index(0));
    const g = gapFor(spot.pieces, spot.off, '');
    return (
      g && { edits: abs(spot.base, [{ from: g.at, to: g.at, insert: '\n\n' }]), phantom: m.phantom }
    );
  }

  // Enter inside a list item: a new \item opens at the caret, in the same indentation.
  const item = (n: PMNode | null | undefined) => n?.type.name === 'list_item';
  if (endA === a && endB === a + 2 && ($a.depth === 1 || $a.depth === 2)) {
    // The same document comes from Enter at the end of an item and at the start of the next, and
    // the comparison puts the change at the second. Take the end of the item before.
    const c =
      $a.depth === 1
        ? $a.parent.type.name === 'list' && $a.index() > 0 && a - 1
        : item($a.parent) && $a.parentOffset === 0 && $a.index(1) > 0
          ? a - 2
          : item($a.parent) && $a.parentOffset > 0 && a;
    // Enter at the very start of a list's first item, or of an item that follows an empty one:
    // an empty \item opens above it, and the caret stays with the text. (After an empty item the
    // same document comes from Enter in that empty item, which does nothing: only where the
    // split was made tells them apart.)
    if (
      $a.depth === 2 &&
      item($a.parent) &&
      !$a.parentOffset &&
      $a.parent.content.size &&
      (!$a.index(1) || (cut === a && !$a.node(1).child($a.index(1) - 1).content.size))
    ) {
      let above: PMNode | null;
      try {
        above = new Transform(before).split(a).doc;
      } catch {
        above = null;
      }
      const spot = above?.eq(after) ? locate(m, before, a) : null;
      if (!spot || spot.block < 0) return null;
      const head = spot.pieces[0];
      const label: string | null = $a.parent.attrs.label;
      const end = label === null ? head.e : spot.text.lastIndexOf(`[${label}]`, head.e);
      const at = spot.text.lastIndexOf('\\item', end - 1);
      // Only spaces, and its label, may stand between this \item and its text: a comment there
      // could hold another.
      const rest = spot.text.slice(at + 5, head.e);
      if (head.k !== 'pre' || at < head.s || !/^\s*$/.test(rest.replace(`[${label}]`, '')))
        return null;
      const lead = spot.text.slice(spot.text.lastIndexOf('\n', at - 1) + 1, at);
      const indent = /^[ \t]*$/.test(lead) ? lead : '';
      return {
        edits: abs(spot.base, [{ from: at, to: at, insert: `\\item \n${indent}` }]),
        phantom: m.phantom,
      };
    }
    // The new item is a copy of the old one, or, split at its end, a new item with no depth or
    // label (ProseMirror's splitBlock): the projection of what is written puts them right.
    let split = false;
    for (const types of [undefined, [{ type: before.resolve(c || 0).parent.type }]])
      try {
        split ||= !!c && new Transform(before).split(c, 1, types).doc.eq(after);
      } catch {
        // Not a place a block splits.
      }
    if (c && split) {
      const $c = before.resolve(c);
      if (!$c.parent.content.size) {
        // Enter in the empty last item of a list of two or more takes that \item away (as
        // Backspace at its start does) and leaves the caret in a new paragraph after the list.
        // The new paragraph is anchored to the list's end as it is now; the bridge moves the
        // anchor along with the edit. Any other empty item does nothing.
        const list = $c.node(1);
        const last = $c.index(1) === list.childCount - 1;
        // Not out of a nested list: the \item before it is in another list.
        if (
          !m.phantom &&
          list.type.name === 'list' &&
          last &&
          list.childCount > 1 &&
          list.child($c.index(1) - 1).attrs.depth === $c.parent.attrs.depth
        ) {
          const x = locate(m, before, $c.before(2) - 1);
          const y = locate(m, before, c);
          const blk = m.blocks[$c.index(0)];
          if (x && y && x.block >= 0 && y.block === x.block && blk) {
            const from = x.base + [...x.pieces].reverse().find((p) => p.k !== 'post')!.e;
            const to = y.base + y.pieces[0].e;
            return {
              edits: [{ from, to, insert: guard(src.slice(0, from), src[to] ?? '') }],
              phantom: { index: $c.index(0) + 1, srcPos: blk.start + blk.body.text.length },
              leave: true,
            };
          }
        }
        return { edits: [], phantom: m.phantom };
      }
      const spot = locate(m, before, c)!;
      const g = gapFor(spot.pieces, spot.off, '');
      if (spot.block < 0 || !g) return null;
      // The indentation of this item's \item: the spaces between its line start and the word.
      const at = spot.text.lastIndexOf('\\item', spot.pieces[0].e - 1);
      const lead = spot.text.slice(spot.text.lastIndexOf('\n', at - 1) + 1, at);
      const indent = /^[ \t]*$/.test(lead) ? lead : '';
      return {
        edits: abs(spot.base, [
          {
            from: g.at,
            to: g.at,
            insert: `\n${indent}\\item ${guard(`${spot.text.slice(0, g.at)}\n${indent}\\item `, spot.text[g.at] ?? '')}`,
          },
        ]),
        phantom: m.phantom,
      };
    }
  }

  // Backspace at the start of a list item after the first: it joins the item before.
  if (
    endB === a &&
    endA === a + 2 &&
    $a.depth === 2 &&
    $endA.depth === 2 &&
    !$a.sameParent($endA) &&
    item($a.parent) &&
    item($endA.parent) &&
    !$endA.parentOffset &&
    $a.parentOffset === $a.parent.content.size &&
    $a.index(0) === $endA.index(0) &&
    $a.index(1) + 1 === $endA.index(1) &&
    // Two items of one list: a nested list's \begin or \end is not taken away with an \item.
    $a.parent.attrs.depth === $endA.parent.attrs.depth
  ) {
    const x = locate(m, before, a)!;
    const y = locate(m, before, endA)!;
    // After an empty item with no label, an item with one keeps it: the empty \item goes instead.
    if (
      !$a.parent.content.size &&
      $a.parent.attrs.label === null &&
      $endA.parent.attrs.label !== null
    ) {
      const at = x.text.lastIndexOf('\\item', x.pieces[0].e - 1);
      if (at >= x.pieces[0].s && y.text.startsWith('\\item', y.pieces[0].s))
        return {
          edits: [{ from: x.base + at, to: y.base + y.pieces[0].s, insert: '' }],
          phantom: m.phantom,
        };
    }
    const from = x.base + [...x.pieces].reverse().find((p) => p.k !== 'post')!.e;
    const to = y.base + y.pieces[0].e;
    return {
      edits: [{ from, to, insert: guard(src.slice(0, from), src[to] ?? '') }],
      phantom: m.phantom,
    };
  }

  // Backspace at the start of a paragraph after a heading (or Delete at the heading's end): the
  // paragraph's words go on the end of the title, as in a word processor. The heading's closing
  // brace moves to after them; the words' own bytes stay as they are.
  if (
    endB === a &&
    endA === a + 2 &&
    $a.depth === 1 &&
    $endA.depth === 1 &&
    $a.parent.type.name === 'heading' &&
    para($endA.parent)
  )
    return headingJoin(m, before, a, endA);

  // Backspace at the start of a paragraph: it joins the one before.
  if (
    endB === a &&
    endA === a + 2 &&
    $a.depth === 1 &&
    $endA.depth === 1 &&
    !$a.sameParent($endA)
  ) {
    if (!para($a.parent) || !para($endA.parent) || $endA.parentOffset) return null;
    if ($a.parentOffset !== $a.parent.content.size) return null;
    const x = locate(m, before, a)!;
    const y = locate(m, before, endA)!;
    if (x.block < 0 || y.block < 0) return { edits: [], phantom: null };
    const from = x.base + x.text.length;
    // This is the inverse of the recorded insertion. The rest of the gap was already there.
    if (
      splitAt !== undefined &&
      from <= splitAt &&
      splitAt + 2 <= y.base &&
      src.slice(splitAt, splitAt + 2) === '\n\n'
    )
      return {
        edits: [{ from: splitAt, to: splitAt + 2, insert: '' }],
        phantom: m.phantom,
        restoresSplit: true,
      };
    const insert = guard(src.slice(0, from), src[y.base] ?? '');
    return { edits: [{ from, to: y.base, insert }], phantom: m.phantom };
  }

  // Delete or type across items of one list: the first item's tail, the items between and the
  // last item's \item and head go, and the typed text joins the two ends.
  if (
    $a.depth === 2 &&
    $endA.depth === 2 &&
    item($a.parent) &&
    item($endA.parent) &&
    $a.index(0) === $endA.index(0) &&
    $a.index(1) !== $endA.index(1)
  ) {
    // The ends are in one list, and every item between is in it or deeper: whole nested lists
    // go, and no \begin or \end is left without the other.
    const d = $a.parent.attrs.depth;
    const list = $a.node(1);
    for (let k = $a.index(1); k <= $endA.index(1); k++)
      if (list.child(k).attrs.depth < d) return null;
    if ($endA.parent.attrs.depth !== d) return null;
    let text = '';
    let plain = true;
    after.slice(a, endB).content.forEach((n) => {
      if (!n.isText || n.marks.length) plain = false;
      text += n.text ?? '';
    });
    if (!plain) return null;
    const x = locate(m, before, a)!;
    const y = locate(m, before, endA)!;
    const gx = gapFor(x.pieces, x.off, '');
    const gy = gapFor(y.pieces, y.off, '');
    if (x.block < 0 || !gx || !gy) return null;
    const body = m.blocks[x.block].body;
    if (body.kind !== 'list') return null;
    const from = x.base + gx.at;
    const to = y.base + gy.at;
    if (hasProtectedSource(m, from, to)) return null;
    const insert = text ? escape(text) : '';
    const lead = guard(src.slice(0, from), insert || src[to] || '');
    return { edits: [{ from, to, insert: lead + insert }], phantom: m.phantom };
  }

  // Delete, type or paste plain paragraphs across paragraphs: one splice from the first end to the second.
  if ($a.depth === 1 && $endA.depth === 1 && !$a.sameParent($endA)) {
    const i = $a.index(0);
    const j = $endA.index(0);
    if (m.phantom && m.phantom.index >= i && m.phantom.index <= j) return null;
    for (let k = i; k <= j; k++) if (!para(before.child(k))) return null;
    const paras = plainSlice(after.slice(a, endB));
    if (!paras) return null;
    const x = locate(m, before, a)!;
    const y = locate(m, before, endA)!;
    const gx = gapFor(x.pieces, x.off, '');
    const gy = gapFor(y.pieces, y.off, '');
    if (!gx || !gy) return null;
    const from = x.base + gx.at;
    const to = y.base + gy.at;
    if (hasProtectedSource(m, from, to)) return null;
    const insert = paras.map(escape).join('\n\n');
    const lead = guard(src.slice(0, from), insert || src[to] || '');
    return { edits: [{ from, to, insert: lead + insert }], phantom: m.phantom };
  }

  // Enter over a selection inside one paragraph: the selected text goes and a break takes its place.
  if (
    endA > a &&
    endB === a + 2 &&
    $a.depth === 1 &&
    $endA.depth === 1 &&
    $a.sameParent($endA) &&
    para($a.parent) &&
    !$x.sameParent($y) &&
    para($x.parent) &&
    para($y.parent) &&
    $x.parentOffset === $x.parent.content.size &&
    !$y.parentOffset
  ) {
    const x = locate(m, before, a)!;
    const y = locate(m, before, endA)!;
    if (x.block < 0) return null;
    const gx = gapFor(x.pieces, x.off, '');
    const gy = gapFor(y.pieces, y.off, '');
    if (!gx || !gy) return null;
    if (x.pieces.some((p) => p.type === 'def' && p.e > gx.at && p.s < gy.at)) return null;
    return {
      edits: abs(x.base, [{ from: gx.at, to: gy.at, insert: '\n\n' }]),
      phantom: m.phantom,
    };
  }

  // Deleting one whole block: a formula, a figure or table (any \begin{L}...\end{L}), a lone
  // \label, an empty heading or a list of one empty item. Anything else is refused.
  const gone = removeBlock(m, before, after, a, endA, endB, hint);
  if (gone) return gone;

  // A paste of plain paragraphs into one paragraph (or a paragraph just opened with Enter): the
  // text goes in where it was put, its paragraphs a blank line apart. The tail of the paragraph
  // pasted into goes on after the last of them, as the editor shows it (G1-F17: two paragraphs
  // pasted at the end of the last paragraph were refused).
  if (
    $a.depth === 1 &&
    $a.sameParent($endA) &&
    para($a.parent) &&
    $x.depth === 1 &&
    $y.depth === 1 &&
    !$x.sameParent($y)
  ) {
    const paras: string[] = [];
    let plain = true;
    after.slice(a, endB).content.forEach((n) => {
      if (!para(n)) plain = false;
      let text = '';
      n.forEach((c) => {
        if (!c.isText || c.marks.length) plain = false;
        text += c.text ?? '';
      });
      paras.push(text);
    });
    if (!plain || paras.length < 2) return null;
    const spot = locate(m, before, a)!;
    if (isEmptyBody(m.blocks[spot.block]))
      return {
        edits: [intoEmpty(m, spot.block, spot.base, paras.map(escape).join('\n\n'))],
        phantom: m.phantom,
      };
    if (spot.block < 0) {
      if (endA !== a) return null;
      const at = spot.base;
      const esc = paras.map(escape).join('\n\n');
      const insert =
        (breakBefore(src, at) ? '' : '\n\n') + esc + (breakAfter(src, at) ? '' : '\n\n');
      return { edits: [{ from: at, to: at, insert }], phantom: null };
    }
    const edits = replaceText(
      spot.text,
      spot.pieces,
      spot.off,
      spot.off + endA - a,
      paras.join('\n\n'),
      '',
      src.slice(Math.max(0, spot.base - 64), spot.base),
      true,
    );
    return edits && { edits: abs(spot.base, edits), phantom: m.phantom };
  }

  // Typing, deleting or replacing text inside one text block.
  if (!$a.parent.isTextblock || !$a.sameParent($endA)) return null;
  if (!$x.parent.isTextblock || !$x.sameParent($y)) return null;
  let ins = '';
  let marks: string | null = null;
  let plain = true;
  after.slice(a, endB).content.forEach((n) => {
    const key = markKey(n.marks.map((k) => k.type.name));
    if (!n.isText || (marks !== null && marks !== key)) plain = false;
    marks = key;
    ins += n.text ?? '';
  });
  if (!plain) return null;
  const spot = locate(m, before, a)!;
  if (isEmptyBody(m.blocks[spot.block])) {
    // As in a paragraph just opened: plain words only, and a space alone writes nothing.
    if (marks) return null;
    const esc = escape(ins);
    if (!esc.trim()) return { edits: [], phantom: m.phantom };
    return { edits: [intoEmpty(m, spot.block, spot.base, esc)], phantom: m.phantom };
  }
  if (spot.block < 0) {
    if (marks) return null;
    const esc = escape(ins);
    if (!esc.trim()) return { edits: [], phantom: m.phantom };
    const at = spot.base;
    const insert = (breakBefore(src, at) ? '' : '\n\n') + esc + (breakAfter(src, at) ? '' : '\n\n');
    return { edits: [{ from: at, to: at, insert }], phantom: null };
  }
  const edits = replaceText(
    spot.text,
    spot.pieces,
    spot.off,
    spot.off + endA - a,
    ins,
    marks ?? '',
    src.slice(Math.max(0, spot.base - 64), spot.base),
  );
  return edits && { edits: abs(spot.base, edits), phantom: m.phantom };
}

/**
 * Source range and replacement for wrapping the display range in \emph{...} (or \textbf{...}), or
 * for removing the one that exactly encloses it, even with other groups in between: toggling
 * \emph off \emph{\textbf{x}} leaves \textbf{x}. Null if the range does not nest cleanly.
 */
export function emphEdit(
  text: string,
  pieces: Piece[],
  off: number,
  offEnd: number,
  mark: 'emph' | 'textbf' = 'emph',
): Edit | null {
  let d = 0;
  let first = -1;
  let last = -1;
  let from = 0;
  let to = 0;
  pieces.forEach((p, i) => {
    const w = width(p);
    const x = Math.max(off, d);
    const y = Math.min(offEnd, d + w);
    if (w && x < y) {
      if (first < 0) {
        first = i;
        from = p.k === 'text' ? p.s + x - d : p.s;
      }
      last = i;
      to = p.k === 'text' ? p.s + y - d : p.e;
    }
    d += w;
  });
  if (first < 0) return null;
  // Inside a group a definition would become local to it and vanish afterwards.
  if (pieces.slice(first, last + 1).some((p) => p.type === 'def')) return null;
  let depth = 0;
  for (let i = first + 1; i < last; i++) {
    if (pieces[i].k === 'open') depth++;
    if (pieces[i].k === 'close' && --depth < 0) return null;
  }
  if (depth) return null;
  const whole = from === pieces[first].s && to === pieces[last].e;
  for (let j = 0; whole; j++) {
    const open = pieces[first - 1 - j];
    const close = pieces[last + 1 + j];
    if (open?.k !== 'open' || close?.k !== 'close') break;
    if (open.mark === mark)
      return { from: open.s, to: close.e, insert: text.slice(open.e, close.s) };
  }
  return { from, to, insert: `\\${mark}{${text.slice(from, to)}}` };
}
