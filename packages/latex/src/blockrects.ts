// Block rectangles (Pages, DESIGN 4.6): where each block the page view cannot draw itself sits on
// the pages of a build, so that it can be cut out of the PDF and shown in place. A float, an
// environment the projection does not know (TikZ, an algorithm, a listing, a table), the title
// block and the bibliography; and, until Pages draws them itself (G1-F8; P32, P27), a theorem-like
// environment from its \begin to its \end, and the text of a footnote at the foot of its page.
//
// The rule above all: a rectangle shows nothing but its block. A rectangle that is too small
// loses some white space or the overhang of a picture; one that is too big shows another block's
// ink, which is the wrong picture. So every doubt makes it smaller.
//
// Made from SyncTeX and the source, with PDF text to resolve a footnote on a shared source line:
//
// 1. The block's records: those of its source lines, and of every line of a file it \inputs.
// 2. Only boxes count, and only boxes that hold nothing else. A record is a point or a box; a box
//    tagged with a line of the block may still hold another block's lines (a paragraph's line
//    box is tagged where the paragraph ended; a column may be made while TeX reads the block). So
//    a box counts only if every record inside it, at any depth, is the block's. Glue, kerns and
//    characters are points, or lines with no height, inside such boxes: they add nothing. (The
//    probe took a kern's record as starting where it ends: its rectangles were 81 pt too wide.)
// 3. Not the page's frame, head or foot. LaTeX makes a page's head and foot, and the boxes that
//    place it on the paper, when it ships the page out, tagged with whatever line it is reading
//    then: sometimes a line of the block. They are outside the body, the part of the page where
//    the columns are, and a box wholly outside it is dropped. (The probe's page-sized rectangle
//    for a listing was this.)
// 4. Cut to its column: to the column each piece starts in, or to the text width when a piece
//    reaches well into a second column (a figure* in two columns, a title block). A block that
//    goes on in the next column or page has a rectangle in each.
//
// Pure: no I/O, no Node-only API.
import { declaredTheorems } from './envs.ts';
import { argumentsOf } from './floats.ts';
import { includes } from './graph.ts';
import { assignPdfText, blockHash, literalNoteRun, type LineMapPage } from './linemap.ts';
import {
  type Block,
  DEFAULT_TRANSPARENT,
  parse,
  sizedVerbatimAt,
  textblocks,
  THEOREM_LIKE,
} from './parse.ts';
import { printsFootnoteText, QUIET_LINE } from './quiet.ts';
import type { SyncBox, SyncTeX } from './synctex.ts';

/**
 * Where a block sits on one page: PDF points from the page's top-left corner, `y` its top. Its
 * shape is `BlockRect` of `@paperweave/layout`, with the block's place in the source added.
 */
export type BlockRect = {
  file: string;
  /** The block, as UTF-16 offsets into the file as it was built. */
  from: number;
  to: number;
  /** blockHash() of the block's source text, to find it again in the text as it is now. */
  hash: string;
  /** The environment ('figure', 'tikzpicture', 'lstlisting', ...) or command ('maketitle'). */
  env: string;
  /** The block's number among the blocks with rectangles, from 1: the same on each of its pieces. */
  n: number;
  /** The block's first and last source line, from 1. */
  lines: [number, number];
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** How many boxes of SyncTeX it was made from. */
  records: number;
  /** What it was cut to: one column, or the text width across the columns. */
  fit: 'column' | 'text';
};

/**
 * The rectangles of a build. `sync` is its SyncTeX read with parseSyncTeX(), and `synctex` the
 * same file as text, for the sizes of vertical boxes, which parseSyncTeX() does not keep. Without
 * it the body is learned from the lines alone, a little less exactly. `texts` are the revision's
 * source files that can be read as text, by path. `pdfPages` can disambiguate lines sharing a
 * note's source line.
 */
export function blockRects(input: {
  sync: SyncTeX;
  synctex?: string;
  texts: Record<string, string>;
  pdfPages?: LineMapPage[];
}): BlockRect[] {
  const { sync, texts } = input;
  if (!sync.boxes) throw new Error('block rectangles need SyncTeX read by parseSyncTeX()');
  const boxes = input.synctex === undefined ? sync.boxes : sized(input.synctex, sync.boxes);
  const tree = boxTree(sync, boxes, quiet(sync, texts));
  const pages = pagesOf(boxes);
  const out: BlockRect[] = [];
  let n = 0;
  for (const block of hardBlocks(sync, texts)) {
    const rects = rectsOf(block, sync, boxes, tree, pages, input.pdfPages);
    if (!rects.length) continue;
    n++;
    const hash = blockHash(texts[block.path].slice(block.from, block.to));
    for (const r of rects)
      out.push({
        file: block.path,
        from: block.from,
        to: block.to,
        hash,
        env: block.env,
        n,
        lines: [block.first, block.last],
        ...r,
      });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Which blocks

/** A block that gets a rectangle, with the source lines it owns. */
type Hard = {
  path: string;
  /** Index into the SyncTeX's inputs. */
  file: number;
  from: number;
  to: number;
  env: string;
  /** Its first and last line, from 1. */
  first: number;
  last: number;
  /**
   * The last line whose records are its: its last line, and the quiet lines after it.
   * TeX may read on before it sets what a line asked for (\maketitle looks for what follows), and
   * tags what it sets with the line it has reached.
   */
  tail: number;
  /** Files it reads whole (an \input inside it, the bibliography's .bbl), as input indexes. */
  whole: Set<number>;
  /**
   * A footnote: its text, set at the foot of the page. Only lines of text that are wholly its own
   * count (see FOOT), not the mark it leaves in the paragraph, whose line is the paragraph's.
   */
  foot?: boolean;
  /** The braced text of a footnote that shares a source line with other ink, and its surrounding source. */
  sharedNote?: { text: string; surrounding: string };
};

/** Commands alone on their line that print a block of their own. */
const PRINTS = new Set(['maketitle', 'bibliography', 'printbibliography']);

/**
 * The hard blocks of every source file: environments that are blocks of their own (not one the
 * parser looks through, such as center), the title and bibliography commands, each theorem-like
 * environment whole (THEOREM_LIKE and the paper's own `\newtheorem`s: the parser reads through
 * most of them, as a \begin block, the blocks of the body and an \end block), and each footnote
 * of running text. A block inside a theorem has its own rectangle too, inside the theorem's: the
 * page shows the theorem's (apps/web/lib/pages/regions.ts).
 */
function hardBlocks(sync: SyncTeX, texts: Record<string, string>): Hard[] {
  const out: Hard[] = [];
  const bbl = new Set<number>();
  sync.inputs.forEach((p, i) => p.endsWith('.bbl') && bbl.add(i));
  /** The input an \input names: as written or with .tex, from the root or a folder below it. */
  const resolve = (target: string) => {
    const t = target.replace(/^\.\//, '');
    return sync.inputs.findIndex(
      (p) => p === t || p === `${t}.tex` || p.endsWith(`/${t}`) || p.endsWith(`/${t}.tex`),
    );
  };
  const theorems = new Set([...THEOREM_LIKE, ...declaredTheorems(texts)]);
  sync.inputs.forEach((path, file) => {
    const src = Object.hasOwn(texts, path) ? texts[path] : undefined;
    if (!path.endsWith('.tex') || src === undefined) return;
    const lineOf = lines(src);
    const rows = src.split('\n');
    const blocks = parse(src).blocks;
    const add = (
      from: number,
      to: number,
      env: string,
      text: string,
      foot = false,
      source?: Block,
    ) => {
      // What the block reads from other files is the block's, and what those read, and so on.
      const whole = new Set<number>();
      const walk = (t: string) => {
        for (const inc of includes(t)) {
          if (inc.kind !== 'input' || inc.dynamic) continue;
          const f = resolve(inc.target);
          if (f < 0 || f === file || whole.has(f)) continue;
          whole.add(f);
          const more = texts[sync.inputs[f]];
          if (more !== undefined) walk(more);
        }
      };
      walk(text);
      if (env === 'bibliography') for (const f of bbl) whole.add(f);
      const last = lineOf(to - 1);
      let tail = last;
      // (A footnote is inside its paragraph: what TeX tags with the lines after it is the
      // paragraph's, which may end on the next, blank, line.)
      if (!foot) while (tail < rows.length && QUIET_LINE.test(rows[tail])) tail++;
      let sharedNote: Hard['sharedNote'];
      if (
        source &&
        env === 'footnotetext' &&
        (text.startsWith('\\footnotetext') || text.startsWith('{'))
      ) {
        const start = src.lastIndexOf('\n', from - 1) + 1;
        const nextLine = src.indexOf('\n', to - 1);
        const end = nextLine < 0 ? src.length : nextLine;
        if (!QUIET_LINE.test(src.slice(start, from)) || !QUIET_LINE.test(src.slice(to, end))) {
          const note = argumentsOf(text, /\\footnotetext(?![a-zA-Z])/g)[0]?.text;
          if (note) {
            const before = src.slice(Math.min(start, source.start), from);
            const after = src.slice(to, Math.max(end, source.start + source.body.text.length));
            sharedNote = { text: note, surrounding: before + after };
          }
        }
      }
      out.push({
        path,
        file,
        from,
        to,
        env,
        first: lineOf(from),
        last,
        tail,
        whole,
        foot,
        sharedNote,
      });
    };
    blocks.forEach((b, i) => {
      // A footnote in running text: its text, where the build set it.
      for (const pieces of textblocks(b.body))
        for (const p of pieces) {
          const atom = p.k === 'atom' ? b.body.text.slice(p.s, p.e) : '';
          if (p.type === 'raw' && /^\\footnote(?![a-zA-Z])/.test(atom))
            add(b.start + p.s, b.start + p.e, 'footnote', atom, true);
          else if (p.type === 'raw' && printsFootnoteText(atom))
            add(b.start + p.s, b.start + p.e, 'footnotetext', atom, true, b);
        }
      if (b.body.kind !== 'raw') return;
      const { label } = b.body;
      const text = b.body.text.trimEnd();
      if (printsFootnoteText(text)) {
        add(b.start, b.start + text.length, 'footnotetext', text, true, b);
        return;
      }
      // A theorem the parser reads through: its \begin line, the blocks of its body, its \end.
      if (theorems.has(label) && DEFAULT_TRANSPARENT.has(label) && text.startsWith('\\begin{')) {
        const end = endOf(blocks, i, label);
        if (end < 0) return;
        const e = blocks[end];
        const to = e.start + e.body.text.trimEnd().length;
        add(b.start, to, label, src.slice(b.start, to));
        return;
      }
      const env =
        text.startsWith('\\begin{') &&
        !DEFAULT_TRANSPARENT.has(label) &&
        text.endsWith(`\\end{${label}}`);
      const spanning = label === 'twocolumn' && /^\\twocolumn\s*\[/.test(text);
      const sized = text.startsWith('{') && sizedVerbatimAt(text)?.name === label;
      if (!env && !spanning && !sized && !PRINTS.has(label)) return;
      // (A theorem of the paper's own, that the parser does not read through, is one such block.)
      add(b.start, b.start + text.length, label, text);
    });
  });
  return out;
}

/**
 * The block that ends the theorem `blocks[at]` begins (the parser's `\end` block of the same
 * name, with any of the same name inside it closed first), or -1 if it is not closed.
 */
function endOf(blocks: readonly Block[], at: number, name: string): number {
  let depth = 0;
  for (let i = at; i < blocks.length; i++) {
    const body = blocks[i].body;
    if (body.kind !== 'raw') continue;
    if (body.label === name && body.text.startsWith(`\\begin{${name}}`)) depth++;
    else if (body.label === 'end' && body.text.trimEnd() === `\\end{${name}}` && --depth === 0)
      return i;
  }
  return -1;
}

/** The 1-based line of an offset of `src`. */
function lines(src: string) {
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

// ---------------------------------------------------------------------------------------------
// Boxes: their sizes, and what is inside each

/** Scaled points in a PDF point (as synctex.ts). */
const SP = 65781.76;
const VBOX = /^\[\d+,\d+(?:,\d+)?:(-?\d+),(-?\d+):(-?\d+),(-?\d+),(-?\d+)/;

/**
 * The boxes with the size of each vertical box filled in from the file's text. Boxes are counted
 * as parseSyncTeX() counts them, one per `(` or `[` line inside a page, so the n-th box line is
 * `boxes[n]`. If the count does not agree, the boxes are given back as they were.
 */
function sized(text: string, boxes: SyncBox[]): SyncBox[] {
  const out = boxes.map((b) => ({ ...b }));
  let unit = 1;
  let offset = 0;
  let page = 0;
  let k = 0;
  for (const line of text.split('\n')) {
    const c = line[0];
    if (c === 'U' && line.startsWith('Unit:')) unit = Number(line.slice(5)) || 1;
    else if (c === 'M' && line.startsWith('Magnification:'))
      unit *= (Number(line.slice(14)) || 1000) / 1000;
    else if (c === 'O' && line.startsWith('Output:')) offset = line.slice(7) === 'pdf' ? 0 : 72.27;
    else if (c === '{') page = Number(line.slice(1));
    else if (page && (c === '(' || c === '[')) {
      if (k >= out.length) return boxes;
      const m = c === '[' ? VBOX.exec(line) : null;
      if (m) {
        const pt = (v: string) => (Number(v) * unit) / SP;
        Object.assign(out[k], {
          x: pt(m[1]) + offset,
          y: pt(m[2]) + offset,
          w: pt(m[3]),
          h: pt(m[4]),
          d: pt(m[5]),
        });
      }
      k++;
    }
  }
  return k === out.length ? out : boxes;
}

/** Files of the paper that hold no block: its own class and style files, what LaTeX writes. */
const SUPPORT = /\.(?:sty|cls|clo|cfg|def|aux|out|toc|lof|lot)$/;

/** Whether a line of an input is quiet: it holds no ink of any block. */
type Quiet = (file: number, line: number) => boolean;

// TeX can tag a box with a quiet line it read while looking ahead, such as a table's cells with
// a \clearpage after the table. The quiet line has no ink to claim the box.
function quiet(sync: SyncTeX, texts: Record<string, string>): Quiet {
  const lines = new Map<number, Set<number>>();
  const all = new Set<number>();
  sync.inputs.forEach((path, file) => {
    if (SUPPORT.test(path)) all.add(file);
    else if (Object.hasOwn(texts, path)) {
      const set = new Set<number>();
      texts[path].split('\n').forEach((row, i) => QUIET_LINE.test(row) && set.add(i + 1));
      lines.set(file, set);
    }
  });
  return (file, line) => all.has(file) || !!lines.get(file)?.has(line);
}

/**
 * For every box: the source lines inside it at any depth, as [file, lowest, highest] per file.
 * For every record: the box it is (for a box's own record) or is directly inside.
 */
type Tree = {
  inside: [number, number, number][][];
  home: number[];
  /** For a box with a record of its own: the record's index. */
  own: Map<number, number>;
  /** The records of each file, and of each line of a file (key: `at(file, line)`), by index. */
  byFile: Map<number, number[]>;
  byLine: Map<number, number[]>;
};

/** One number for a file and a line of it. */
const at = (file: number, line: number) => file * 2 ** 24 + line;
const push = <K>(map: Map<K, number[]>, key: K, i: number) => {
  const list = map.get(key);
  if (list) list.push(i);
  else map.set(key, [i]);
};

function boxTree(sync: SyncTeX, boxes: SyncBox[], quiet: Quiet): Tree {
  const inside: [number, number, number][][] = boxes.map(() => []);
  const add = (at: number, file: number, lo: number, hi: number) => {
    const span = inside[at].find((s) => s[0] === file);
    if (!span) inside[at].push([file, lo, hi]);
    else {
      if (lo < span[1]) span[1] = lo;
      if (hi > span[2]) span[2] = hi;
    }
  };
  // A box's own record says which box it is only by where it is. Boxes and records are both in
  // the order of the file, so it is the next horizontal box at that place, inside the same box.
  const home: number[] = [];
  const own = new Map<number, number>();
  let j = 0;
  for (const r of sync.records) {
    let at = r.in ?? -1;
    if (r.kind === '(') {
      const b = (i: number) => boxes[i];
      while (
        j < boxes.length &&
        !(
          b(j).kind === '(' &&
          b(j).page === r.page &&
          b(j).up === r.in &&
          b(j).x === r.x &&
          b(j).y === r.y
        )
      )
        j++;
      if (j < boxes.length) {
        at = j++;
        own.set(at, home.length);
      }
    }
    home.push(at);
    if (at >= 0 && !quiet(r.file, r.line)) add(at, r.file, r.line, r.line);
  }
  // A box comes after the box it is in: from the last back, each is whole before it is added up.
  for (let i = boxes.length - 1; i >= 0; i--) {
    const up = boxes[i].up;
    if (up >= 0) for (const [file, lo, hi] of inside[i]) add(up, file, lo, hi);
  }
  const byFile = new Map<number, number[]>();
  const byLine = new Map<number, number[]>();
  sync.records.forEach((r, i) => {
    push(byFile, r.file, i);
    push(byLine, at(r.file, r.line), i);
  });
  return { inside, home, own, byFile, byLine };
}

// ---------------------------------------------------------------------------------------------
// The page: lines, columns, head and foot

type Span = { left: number; right: number };
/**
 * What is known of the pages. `lines` are the paper's lines of text on each page, as box indexes.
 * `odd` and `even` are the columns of odd and of even pages (a two-sided paper has two margins).
 * `head` is where the running head ends and `foot` where the running foot begins, when the paper
 * has them.
 */
type Pages = {
  lines: Map<number, number[]>;
  /** For every box: the line it is or is inside (an index of `boxes`), or -1. */
  lineOf: number[];
  odd: Span[];
  even: Span[];
  head: number;
  foot: number;
};

/** How far left of a column a box may start and still be in it. */
const SLACK = 6;

/**
 * A line is the outermost horizontal box with text of the paper set in it (a script is a box with
 * text inside a line). A box that holds three lines or more is a column or a part of one (a float,
 * a minipage); a page's head and foot are lines on their own and are in none.
 *
 * The columns are the parts found on the most pages, then the tallest, that do not overlap. When
 * the vertical boxes' sizes are known a column is the box TeX made for it, \textheight tall;
 * otherwise it is as wide as its lines.
 *
 * The running head is the lines above every part of their page, at the same height on at least
 * half the pages and two of them; the foot is the same below. A title block is above the columns
 * on one page only, so it is neither.
 */
function pagesOf(boxes: SyncBox[]): Pages {
  const isLine = boxes.map((b) => {
    if (b.kind !== '(' || !b.text || b.w <= 0) return false;
    for (let n = b.up; n >= 0; n = boxes[n].up)
      if (boxes[n].kind === '(' && boxes[n].text) return false;
    return true;
  });
  const lines = new Map<number, number[]>();
  const kids = new Map<number, number[]>();
  boxes.forEach((b, i) => {
    if (!isLine[i]) return;
    const onPage = lines.get(b.page);
    if (onPage) onPage.push(i);
    else lines.set(b.page, [i]);
    const list = kids.get(b.up);
    if (list) list.push(i);
    else kids.set(b.up, [i]);
  });
  type Part = Span & { top: number; bottom: number; page: number; lines: number; sized: boolean };
  const parts: Part[] = [];
  for (const [at, list] of kids) {
    if (at < 0 || list.length < 3) continue;
    const p = boxes[at];
    const sized = p.w > 0 && p.h + p.d > 0;
    const of = sized ? [p] : list.map((i) => boxes[i]);
    parts.push({
      sized,
      left: Math.min(...of.map((b) => b.x)),
      right: Math.max(...of.map((b) => b.x + b.w)),
      top: Math.min(...of.map((b) => b.y - b.h)),
      bottom: Math.max(...of.map((b) => b.y + b.d)),
      page: p.page,
      lines: list.length,
    });
  }
  const columns = (side: Part[]): Span[] => {
    const groups = new Map<string, Span & { pages: Set<number>; height: number; lines: number }>();
    for (const p of side) {
      const key = `${Math.round(p.left)}:${Math.round(p.right)}`;
      const g = groups.get(key);
      if (!g)
        groups.set(key, {
          ...p,
          pages: new Set([p.page]),
          height: p.bottom - p.top,
          lines: p.lines,
        });
      else {
        g.pages.add(p.page);
        g.height = Math.max(g.height, p.bottom - p.top);
        g.lines += p.lines;
      }
    }
    const ranked = [...groups.values()].sort(
      (a, b) => b.pages.size - a.pages.size || b.height - a.height || b.lines - a.lines,
    );
    const pick = (from: typeof ranked) => {
      const out: Span[] = [];
      for (const g of from)
        if (!out.some((o) => g.left < o.right - 1 && g.right > o.left + 1))
          out.push({ left: g.left, right: g.right });
      return out.sort((a, b) => a.left - b.left);
    };
    const out = pick(ranked);
    // A paper of columns whose pages across the whole text (after `\onecolumn`: ICML's appendix)
    // outnumber its pages in columns: the whole text's box won, and its columns are the parts
    // inside it, side by side from its left edge to its right (`ofOne` finds its pages of one).
    if (out.length !== 1) return out;
    const [all] = out;
    const inside = pick(
      ranked.filter(
        (g) =>
          g.left >= all.left - 1.5 &&
          g.right <= all.right + 1.5 &&
          g.right - g.left < all.right - all.left - 3,
      ),
    );
    return inside.length > 1 &&
      Math.abs(inside[0].left - all.left) <= 1.5 &&
      Math.abs(inside.at(-1)!.right - all.right) <= 1.5
      ? inside
      : out;
  };
  const lineOf = boxes.map((_, i) => {
    for (let n = i; n >= 0; n = boxes[n].up) if (isLine[n]) return n;
    return -1;
  });
  const all = columns(parts);
  // A side with too few pages in columns to show them all (two columns that end in the first on
  // its last page of them): the paper's, where they divide the one span the side has.
  const sided = (side: Span[]) =>
    side.length === 1 &&
    all.length > 1 &&
    Math.abs(all[0].left - side[0].left) <= 1.5 &&
    Math.abs(all.at(-1)!.right - side[0].right) <= 1.5
      ? all
      : side;
  const odd = sided(columns(parts.filter((p) => p.page % 2 === 1)));
  const even = sided(columns(parts.filter((p) => p.page % 2 === 0)));
  // The body runs from the highest column to the lowest. On a paper of one page it is not known
  // where the columns would start without what is above them (a title block), and nothing is
  // cut: the page's head and foot are made when the page is shipped out, at \end{document}.
  const slack = parts.every((p) => p.sized) ? 0 : SLACK;
  const several = lines.size > 1;
  const head = several ? Math.min(...parts.map((p) => p.top)) - slack : -Infinity;
  const foot = several ? Math.max(...parts.map((p) => p.bottom)) + slack : Infinity;
  return {
    lines,
    lineOf,
    odd: odd.length ? odd : all,
    even: even.length ? even : all,
    head,
    foot,
  };
}

// ---------------------------------------------------------------------------------------------
// One block

type Rect = Pick<BlockRect, 'page' | 'x' | 'y' | 'w' | 'h' | 'records' | 'fit'>;
type Box = SyncBox;

/**
 * Where another block's line starts is inside the box: a line's box may be wider than its ink
 * (a table's cell runs on past its text), but where it starts there is ink of it.
 */
const covers = (b: Box, l: Box) =>
  l.x >= b.x && l.x < b.x + b.w - 1 && l.y > b.y - b.h + 1 && l.y < b.y + b.d - 1;

function rectsOf(
  block: Hard,
  sync: SyncTeX,
  boxes: Box[],
  tree: Tree,
  pages: Pages,
  pdfPages?: LineMapPage[],
): Rect[] {
  const owns = (file: number, lo: number, hi: number) =>
    block.whole.has(file) || (file === block.file && lo >= block.first && hi <= block.tail);
  // A box TeX made while reading the block (its own record is the block's) holds what TeX read
  // before it made it: lines of the block, or later ones it read on to (a tabularx cell's words
  // have been seen tagged 50 lines on). Lines before the block in it are another block's.
  const pure = (at: number) => {
    const r = tree.own.get(at);
    const made =
      r !== undefined && owns(sync.records[r].file, sync.records[r].line, sync.records[r].line);
    return tree.inside[at].every(
      ([file, lo, hi]) => owns(file, lo, hi) || (made && file === block.file && lo >= block.first),
    );
  };
  // Every box around one of the block's records that holds nothing but the block.
  const taken = new Set<number>();
  const seen = new Set<number>();
  // The block's records, by index.
  const mine: number[] = [];
  for (let line = block.first; line <= block.tail; line++)
    for (const i of tree.byLine.get(at(block.file, line)) ?? []) mine.push(i);
  for (const file of block.whole) for (const i of tree.byFile.get(file) ?? []) mine.push(i);
  for (const i of mine)
    for (let n = tree.home[i]; n >= 0 && !seen.has(n); n = boxes[n].up) {
      seen.add(n);
      if (!pure(n)) break;
      taken.add(n);
    }
  // FOOT: a footnote's text is lines of its own at the foot of the page. Its mark is a box of its
  // own too, but inside a line of the paragraph, which is not the footnote's: only boxes in a line
  // that is wholly the footnote's count. The lines of its text are made when its group closes,
  // and tagged with its last line; the paragraph's are made where the paragraph ends, after it.
  // So a line counts only if TeX made it while reading the footnote: its own record is one of
  // the footnote's lines (a paragraph's line may hold nothing but the footnote's lines too).
  const madeHere = (line: number) => {
    const r = tree.own.get(line);
    return (
      r !== undefined && owns(sync.records[r].file, sync.records[r].line, sync.records[r].line)
    );
  };
  if (block.foot)
    for (const n of taken) {
      const line = pages.lineOf[n];
      if (line < 0 || !taken.has(line) || !madeHere(line)) taken.delete(n);
    }
  const outsideNote = new Set<number>();
  if (pdfPages && block.sharedNote) {
    // A same-line \par tags the paragraph and the note with the same source line.
    const ids = [...taken].filter((i) => pages.lineOf[i] === i).sort((a, b) => a - b);
    if (ids.length > 1) {
      const text = ids.map((i) => ({ ...boxes[i], chars: '', dirty: false, lead: Infinity }));
      assignPdfText(text, pdfPages);
      const run = literalNoteRun(block.sharedNote.text, block.sharedNote.surrounding, text);
      if (run) {
        ids.forEach((i, j) => {
          if (j < run.from || j > run.to) outsideNote.add(i);
        });
        for (const n of taken) if (outsideNote.has(pages.lineOf[n])) taken.delete(n);
      }
    }
  }
  /** The lines of other blocks on a page. */
  const foreign = new Map<number, Box[]>();
  const others = (page: number) => {
    let list = foreign.get(page);
    if (!list) {
      list = (pages.lines.get(page) ?? [])
        .filter((i) => outsideNote.has(i) || !pure(i))
        .map((i) => boxes[i]);
      foreign.set(page, list);
    }
    return list;
  };
  // Per page: the boxes with an area, outside the head and foot, inside the columns' span, and
  // over no other block's line (a box TeX made for the page, empty but as large as it). Not a box
  // taller or wider than a horizontal box around it: that is a picture the PDF draws scaled
  // (graphicx scales in a horizontal box), and its own size is not where its ink is. (A smaller
  // one may stick out of the box around it.) A vertical box may say it is smaller than what is set
  // in it, which is printed where it is set: `\twocolumn[…]`'s title is a line 15.35 pt tall in a
  // box of 7.33, and its rectangle was the top of its letters. Each goes with the outermost box
  // around it, so that all of a float is in the column the float is in.
  const sizedBox = (b: Box) => b.w > 0 && b.h + b.d > 0;
  const byPage = new Map<number, { b: Box; root: Box }[]>();
  const kept = new Map<number, Box>();
  const keep = (b: Box, root: Box) => {
    const list = byPage.get(b.page);
    if (list) list.push({ b, root });
    else byPage.set(b.page, [{ b, root }]);
  };
  for (const at of taken) {
    const b = boxes[at];
    if (!sizedBox(b)) continue;
    let scaled = false;
    let root = b;
    for (let up = b.up; up >= 0 && taken.has(up) && !scaled; up = boxes[up].up) {
      const u = boxes[up];
      if (!sizedBox(u)) continue;
      scaled = u.kind === '(' && (b.w > u.w + 1 || b.h + b.d > u.h + u.d + 1);
      root = u;
    }
    if (scaled) continue;
    if (b.y + b.d <= pages.head + 0.5 || b.y - b.h >= pages.foot - 0.5) continue;
    const cols = b.page % 2 ? pages.odd : pages.even;
    if (cols.length && (b.x + b.w <= cols[0].left || b.x >= cols.at(-1)!.right)) continue;
    if (others(b.page).some((l) => covers(b, l))) continue;
    kept.set(at, root);
    keep(b, root);
  }
  // What is set in a box of no width, as an item's label is (\llap), sticks out of it: the
  // block's characters and kerns, on the line of the box with an area they are in. A kern's
  // record is where it ends, so it runs back from there by its width.
  for (const i of mine) {
    const r = sync.records[i];
    if (r.kind !== 'x' && r.kind !== 'k') continue;
    let line = tree.home[i];
    while (line >= 0 && taken.has(line) && !kept.has(line)) line = boxes[line].up;
    const root = kept.get(line);
    if (!root) continue;
    const l = boxes[line];
    const [x0, x1] =
      r.kind === 'k' ? [Math.min(r.x, r.x - r.w), Math.max(r.x, r.x - r.w)] : [r.x, r.x];
    keep({ ...l, x: x0, w: x1 - x0 }, root);
  }
  const out: Rect[] = [];
  for (const [page, list] of [...byPage].sort((a, b) => a[0] - b[0])) {
    const cols = page % 2 ? pages.odd : pages.even;
    const wide = new Set<Box>();
    let right = cols.at(-1)?.right ?? Infinity;
    if (cols.length === 1) {
      const col = cols[0];
      // A short paper may never set body lines in its second column. An enclosing box that
      // passed the ownership checks can still prove the block spans beyond the known column.
      const beyond = col.right + (col.right - col.left) / 2;
      for (const { b, root } of list)
        if (b === root && Math.abs(b.x - col.left) <= SLACK && b.x + b.w > beyond) {
          wide.add(b);
          right = Math.max(right, b.x + b.w);
        }
    }
    const whole = { left: cols[0]?.left ?? -Infinity, right };
    // A page across the whole text in a paper of columns (after `\onecolumn`, or a page of floats
    // as wide as the text): fewer than half its lines are in a column. All on it is across them.
    const lines = (pages.lines.get(page) ?? []).map((i) => boxes[i]);
    const ofOne =
      cols.length > 1 &&
      lines.filter((l) => cols.some((c) => l.x >= c.left - SLACK && l.x + l.w <= c.right + SLACK))
        .length <
        lines.length / 2;
    // Each box in the column its left edge is in; across the columns if it reaches more than
    // halfway into another.
    const columnOf = (b: Box) => {
      if (ofOne) return -1;
      const c = Math.max(
        0,
        cols.findLastIndex((col) => b.x >= col.left - SLACK),
      );
      const across =
        wide.has(b) ||
        cols.some(
          (col, i) =>
            i !== c &&
            Math.min(b.x + b.w, col.right) - Math.max(b.x, col.left) > (col.right - col.left) / 2,
        );
      return across ? -1 : c;
    };
    const which = list.map((e) => columnOf(e.root));
    const groups: [Box[], Span, Rect['fit']][] = [...new Set(which)].map((c) => [
      list.filter((_, i) => which[i] === c).map((e) => e.b),
      c < 0 ? whole : (cols[c] ?? whole),
      c < 0 ? 'text' : 'column',
    ]);
    for (const [group, span, fit] of groups)
      for (const piece of pieces(group, span, others(page)))
        out.push(rect(page, piece, span, pages, fit));
  }
  return out.filter((r) => r.w > 0 && r.h > 0);
}

/**
 * The boxes of one column of a page, top to bottom, in pieces: a new piece where the next box
 * would take in another block's line between them.
 */
function pieces(group: Box[], span: Span, others: Box[]): Box[][] {
  const sorted = [...group].sort((a, b) => a.y - a.h - (b.y - b.h));
  const out: Box[][] = [];
  let piece: Box[] = [];
  let bottom = -Infinity;
  for (const b of sorted) {
    const top = b.y - b.h;
    const between =
      piece.length > 0 &&
      others.some((l) => {
        const [lt, lb] = [l.y - l.h, l.y + l.d];
        return lb > bottom + 1 && lt < top - 1 && l.x >= span.left - 1 && l.x < span.right;
      });
    if (between) {
      out.push(piece);
      piece = [];
    }
    piece.push(b);
    bottom = Math.max(bottom, b.y + b.d);
  }
  if (piece.length) out.push(piece);
  return out;
}

/**
 * The union of the boxes, cut to the span and to the part of the page between head and foot. A
 * vertical box may add a rule or a skip to what is set in it, but not more than SLACK: a column
 * that holds nothing but the block (a page of floats) is as large as the page, and white.
 */
function rect(page: number, list: Box[], span: Span, pages: Pages, fit: Rect['fit']): Rect {
  let x0 = Math.max(span.left, Math.min(...list.map((b) => b.x)));
  let x1 = Math.min(span.right, Math.max(...list.map((b) => b.x + b.w)));
  let y0 = Math.max(pages.head, Math.min(...list.map((b) => b.y - b.h)));
  let y1 = Math.min(pages.foot, Math.max(...list.map((b) => b.y + b.d)));
  const set = list.filter((b) => b.kind === '(');
  if (set.length) {
    x0 = Math.max(x0, Math.min(...set.map((b) => b.x)) - SLACK);
    x1 = Math.min(x1, Math.max(...set.map((b) => b.x + b.w)) + SLACK);
    y0 = Math.max(y0, Math.min(...set.map((b) => b.y - b.h)) - SLACK);
    y1 = Math.min(y1, Math.max(...set.map((b) => b.y + b.d)) + SLACK);
  }
  return {
    page,
    x: round(x0),
    y: round(y0),
    w: round(x1 - x0),
    h: round(y1 - y0),
    records: list.length,
    fit,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;
