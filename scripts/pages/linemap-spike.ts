/* eslint-disable @typescript-eslint/no-explicit-any */
// Pages spike P02: TeX's lines as source offsets (the "line map" of the Pages design, 4.5).
//
// For every prose block of a paper (a paragraph or a list item, as packages/latex parse() sees
// it) this finds the lines TeX made of it and says, for each line, the source offset where the
// line ends. Inputs: the PDF's text (pdf.js), the SyncTeX file and the parser's pieces. Nothing
// is guessed: a block is `exact` only if every one of its line ends is proven by the rules in
// mapBlock(); otherwise it is `partial` or `none` and would not be pinned.
//
//   node --experimental-strip-types scripts/pages/linemap-spike.ts <command> [papers] [flags]
//
//   build   [--marked]   compile in the TeX image (PAPERWEAVE_TEX_IMAGE, default paperweave-tex)
//   map                  write research/pages/linemap/maps/<paper>.json and print coverage
//   truth                compare the map with TeX's own positions (needs build --marked)
//   sample  [--n 80]     draw the lines to check by hand, with the PDF's words as poppler reads them
//   score                labels + maps + truth -> research/pages/linemap/summary.json
//
// Papers are the six of research/pdf-edit/corpus2.json. The two held-out papers are refused
// unless --heldout is given: they are run once, after the rules are frozen.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse, textblocks, type Piece } from '../../packages/latex/src/parse.ts';
import { parseSyncTeX, type SyncTeX } from '../../packages/latex/src/synctex.ts';
import { MARKER_PREAMBLE, markProject, preambleFiles } from '../../packages/latex/src/markers.ts';
import { comparePage } from '../../packages/latex/src/markmap.ts';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'research/pages/linemap');
const IMAGE = process.env.PAPERWEAVE_TEX_IMAGE ?? 'paperweave-tex';
const read = (path: string) => readFileSync(path, 'utf8');
const json = (path: string, value: unknown, pretty = true) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, pretty ? 2 : undefined) + '\n');
};

// ---------------------------------------------------------------------------------------------
// Papers and builds

type Paper = { name: string; dir: string; root: string; heldOut: boolean; columns: number };

function papers(): Paper[] {
  const corpus = JSON.parse(read(join(REPO, 'research/pdf-edit/corpus2.json')));
  return corpus.papers.map((p: any) => ({
    name: basename(p.dir),
    dir: join(REPO, p.dir),
    root: relative(p.dir, p.rootFile),
    heldOut: p.heldOut,
    columns: p.columns,
  }));
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path, base) : [relative(base, path)];
  });
}

const buildDir = (p: Paper, variant: string) => join(OUT, 'builds', p.name, variant);

/** Copy the paper, put `files` over it, and run latexmk as apps/workers compile.ts sandbox() does. */
function compile(p: Paper, variant: 'plain' | 'marked', files: Record<string, string> = {}) {
  const dir = buildDir(p, variant);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(p.dir, dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const t = performance.now();
  const run = spawnSync(
    'docker',
    [
      ...['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,size=64m'],
      ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256'],
      ...['--memory', '1g', '--cpus', '1', '--user', `${process.getuid!()}:${process.getgid!()}`],
      ...['-v', `${dir}:/work`, '-w', '/work', '-e', 'HOME=/tmp', '-e', 'TEXMFVAR=/tmp/texmf-var'],
      ...['-e', 'max_print_line=10000', IMAGE, 'timeout', '-s', 'KILL', '300', 'latexmk', '-norc'],
      ...['-cd', '-pdf', '-no-shell-escape', '-bibtex-cond', '-interaction=nonstopmode'],
      ...['-file-line-error', '-synctex=1', `./${p.root}`],
    ],
    { encoding: 'utf8', maxBuffer: 256 << 20 },
  );
  writeFileSync(join(dir, 'build-output.txt'), run.stdout + run.stderr);
  const seconds = (performance.now() - t) / 1000;
  console.log(`${p.name} ${variant}: exit ${run.status} in ${seconds.toFixed(1)} s`);
  return run.status === 0;
}

type Item = { str: string; x: number; y: number; width: number; height: number; rotated: boolean };
type RawItem = { str: string; transform: number[]; width: number; height: number };
type Page = { height: number; width: number; items: Item[]; raw: RawItem[] };
type Build = {
  sync: SyncTeX;
  syncText: string;
  pages: Page[];
  texts: Record<string, string>;
  pdf: string;
};

let pdfjs: any;
async function load(p: Paper, variant: 'plain' | 'marked'): Promise<Build> {
  const dir = buildDir(p, variant);
  const base = join(dir, p.root.replace(/\.tex$/, ''));
  if (!existsSync(base + '.pdf')) throw Error(`${p.name}: no ${variant} build; run "build" first`);
  const syncText = gunzipSync(readFileSync(base + '.synctex.gz')).toString();
  const sync = parseSyncTeX(syncText);
  pdfjs ??= await import('../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(base + '.pdf')),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  }).promise;
  const pages: Page[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const height = page.view[3] - page.view[1];
    const raw: RawItem[] = (await page.getTextContent()).items.filter((i: any) => 'str' in i);
    pages.push({
      height,
      width: page.view[2] - page.view[0],
      raw,
      // y from the top of the page, as SyncTeX counts.
      items: raw.map((i) => ({
        str: i.str,
        x: i.transform[4],
        y: height - i.transform[5],
        width: i.width,
        height: i.height,
        rotated: Math.abs(i.transform[1]) > 1e-3 || Math.abs(i.transform[2]) > 1e-3,
      })),
    });
  }
  await doc.cleanup();
  const texts: Record<string, string> = {};
  for (const f of walk(dir)) if (f.endsWith('.tex')) texts[f] = read(join(dir, f));
  return { sync, syncText, pages, texts, pdf: base + '.pdf' };
}

// ---------------------------------------------------------------------------------------------
// The PDF's lines: SyncTeX's line boxes, each with the characters pdf.js found on it

/** One character of a line as printed, white space left out. */
type PChar = { c: string; line: number };
type LineBox = {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  d: number;
  /** Place in SyncTeX's order, which is the order of the page's content. */
  order: number;
  /** Source lines of what TeX put on this line: [file index, line]. */
  recs: [number, number][];
  /** The line's text, white space left out, in the canonical spelling of canon(). */
  chars: string;
  /** An item begins on this line and runs past its end: the text cannot be trusted. */
  dirty: boolean;
};

/** Text may stick out of its line box by this much (margin kerning, an overfull line). */
const OVERHANG = 3;

/**
 * One spelling for what TeX and the PDF write differently: ligatures apart, no accents, every
 * quote a straight one, a dash as the hyphens that made it, no white space.
 */
function canon(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2018\u2019\u201a\u2032\u00b4`]/g, "'")
    .replace(/[\u201c\u201d\u201e"]/g, "''")
    .replace(/\u2013/g, '--')
    .replace(/\u2014/g, '---')
    .replace(/[\u2010\u2011\u00ad]/g, '-')
    .replace(/\s+/g, '');
}

/**
 * For every record of parseSyncTeX(), in its order, the line it is on: the outermost horizontal
 * box around it that holds characters itself. (A column or a wrapper holds only boxes and glue;
 * a sub- or superscript is a box with characters inside a line that has its own.) parseSyncTeX()
 * keeps no nesting, so the file is walked again here, taking the same records.
 */
function nesting(text: string, sync: SyncTeX) {
  type Node = { up: Node | null; hbox: boolean; chars: boolean; order: number; geo: number[] };
  const known = new Set<number>();
  const lineOf: (Node | null)[] = [];
  const pending: { at: number; node: Node | null }[] = [];
  const record =
    /^([(hvxkg$])(\d+),(\d+)(?:,\d+)?:(-?\d+),(-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?/;
  let top = null as Node | null;
  let page = 0;
  let unit = 1;
  for (const line of text.split('\n')) {
    const c = line[0];
    if (c === 'I' && line.startsWith('Input:')) {
      const colon = line.indexOf(':', 6);
      if (line.slice(colon + 1).startsWith('/work/')) known.add(Number(line.slice(6, colon)));
    } else if (c === 'U' && line.startsWith('Unit:')) unit = Number(line.slice(5)) || 1;
    else if (c === 'M' && line.startsWith('Magnification:'))
      unit *= (Number(line.slice(14)) || 1000) / 1000;
    else if (c === '{') {
      page = Number(line.slice(1));
      top = null;
    } else if (page) {
      if (c === ')' || c === ']') {
        top = top?.up ?? null;
        continue;
      }
      const m = record.exec(line);
      const taken = !!m && known.has(Number(m[2]));
      if (c === '(' || c === '[') {
        const geo = m ? [4, 5, 6, 7, 8].map((k) => (Number(m[k] ?? 0) * unit) / 65781.76) : [];
        top = { up: top, hbox: c === '(' && !!m, chars: false, order: pending.length, geo };
        if (taken) pending.push({ at: page, node: null });
      } else if (taken) {
        if (c === 'x' && top) top.chars = true;
        pending.push({ at: page, node: top });
      }
    }
  }
  if (pending.length !== sync.records.length) throw Error('SyncTeX nesting: records differ');
  for (const p of pending) {
    let line: Node | null = null;
    for (let n = p.node; n; n = n.up) if (n.hbox && n.chars) line = n;
    lineOf.push(line);
  }
  return lineOf;
}

function lineBoxes(build: Build) {
  const boxes: LineBox[] = [];
  const lineOf = nesting(build.syncText, build.sync);
  const made0 = new Map<object, LineBox>();
  build.sync.records.forEach((r, i) => {
    const node = lineOf[i];
    if (r.box || r.stale || !node) return;
    let line = made0.get(node);
    if (!line) {
      const [x, y, w, h, d] = node.geo;
      line = { page: r.page, x, y, w, h, d, order: node.order, recs: [], chars: '', dirty: false };
      made0.set(node, line);
      boxes.push(line);
    }
    line.recs.push([r.file, r.line]);
  });
  boxes.sort((a, b) => a.order - b.order);
  // The words on a line: the items whose baseline is in the box, left to right.
  const onPage = new Map<number, LineBox[]>();
  for (const b of boxes) onPage.set(b.page, [...(onPage.get(b.page) ?? []), b]);
  const parts = new Map<LineBox, { x: number; str: string }[]>();
  build.pages.forEach((page, n) => {
    for (const it of page.items) {
      if (!it.str.trim() || it.rotated) continue;
      let best: LineBox | null = null;
      for (const b of onPage.get(n + 1) ?? [])
        if (
          it.x >= b.x - OVERHANG &&
          it.x <= b.x + b.w + OVERHANG &&
          it.y >= b.y - b.h - 1 &&
          it.y <= b.y + b.d + 1 &&
          (!best || Math.abs(it.y - b.y) < Math.abs(it.y - best.y))
        )
          best = b;
      if (!best) continue;
      if (it.x + it.width > best.x + best.w + 2 * OVERHANG) best.dirty = true;
      parts.set(best, [...(parts.get(best) ?? []), { x: it.x, str: it.str }]);
    }
  });
  for (const [b, list] of parts)
    b.chars = canon(
      list
        .map((v, i) => ({ ...v, i }))
        .sort((p, q) => p.x - q.x || p.i - q.i)
        .map((v) => v.str)
        .join(''),
    );
  // Which lines hold something of a given source line.
  const made = new Map<string, Set<LineBox>>();
  for (const b of boxes)
    for (const [file, line] of b.recs) {
      const key = `${file}:${line}`;
      let set = made.get(key);
      if (!set) made.set(key, (set = new Set()));
      set.add(b);
    }
  return { boxes, made };
}

// ---------------------------------------------------------------------------------------------
// The block as the source says it: literal characters and atoms

/** A printed character of the source with its place in the file, or an atom (anything may print). */
type Unit = {
  /** '' for an atom. */
  c: string;
  from: number;
  to: number;
  /** White space (a space, a line end, a tie) lies between the unit before and this one. */
  space: boolean;
  /** An atom's kind: math, cite, ref, raw (any other command or group), label (of an item). */
  kind?: string;
  /** An atom that always prints something: a formula, a citation, a reference. */
  prints?: boolean;
};

function units(text: string, pieces: Piece[], start: number): Unit[] {
  const out: Unit[] = [];
  let space = false;
  const push = (c: string, from: number, to: number, kind?: string) => {
    const prints = kind === 'math' || kind === 'cite' || kind === 'ref';
    out.push({ c, from: start + from, to: start + to, space, ...(kind && { kind, prints }) });
    space = false;
  };
  for (const q of pieces) {
    if (q.k === 'ws') space = true;
    else if (q.k === 'atom' || q.k === 'pre') {
      // A pre piece is an \item and its label, or a heading's command: something else prints.
      if (q.k === 'atom' || /\\/.test(text.slice(q.s, q.e)))
        push('', q.s, q.e, q.k === 'pre' ? 'label' : (q.type ?? 'raw'));
    } else if (q.k === 'esc') {
      const c = canon(q.ch ?? '');
      if (!c) space = true;
      for (const ch of c) push(ch, q.s, q.e);
    } else if (q.k === 'text') {
      for (let i = q.s; i < q.e; i++) {
        const c = text[i] === '~' ? '' : canon(text[i]);
        if (!c) space = true;
        for (const ch of c) push(ch, i, i + 1);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One block: find its lines and prove each line end

type MapLine = {
  page: number;
  x: number;
  y: number;
  width: number;
  /** Source offset where what is on the line ends; null if this line end was not proven. */
  to: number | null;
  /** Source offset where the next line begins (after the space that the break ate). */
  next: number | null;
  hyphen: boolean;
  /** How the end was proven: text, hyphen, after an atom, before an atom, end of the block. */
  how: 'text' | 'hyphen' | 'after-atom' | 'before-atom' | 'end' | null;
  /** Not proven: what the line end is inside of or next to (kinds of atom, or 'text'). */
  inside?: string;
};
type BlockLines = {
  file: string;
  from: number;
  to: number;
  hash: string;
  kind: 'para' | 'item';
  lines: MapLine[];
  confidence: 'exact' | 'partial' | 'none';
  /** Why it is not exact (the first reason found). */
  why?: string;
  /** Printed characters before the block's own on its first line (a run-in heading, a label). */
  lead?: number;
  /** Lines whose SyncTeX records name a source line the map does not put there. */
  syncOdd?: number;
};

type Ctx = {
  build: Build;
  boxes: ReturnType<typeof lineBoxes>;
};

/**
 * Where `seg` (units lo..hi) can be read in `P` from `pos` on. A hyphen that ends a line and is
 * not in the source is stepped over: TeX put it there. Returns the end and what each unit matched.
 */
function matchAt(
  U: Unit[],
  lo: number,
  hi: number,
  P: PChar[],
  pos: number,
): { end: number; at: number[] } | null {
  const at: number[] = [];
  let p = pos;
  for (let u = lo; u < hi; u++) {
    if (p < P.length && P[p].c !== U[u].c && u > lo) {
      const lineEnd = p + 1 < P.length && P[p + 1].line !== P[p].line;
      if (P[p].c === '-' && lineEnd) p++;
    }
    if (p >= P.length || P[p].c !== U[u].c) return null;
    at.push(p++);
  }
  return { end: p, at };
}

function mapBlock(
  ctx: Ctx,
  file: string,
  src: string,
  lineOf: (offset: number) => number,
  text: string,
  start: number,
  pieces: Piece[],
  kind: 'para' | 'item',
): BlockLines | null {
  const U = units(text, pieces, start);
  // Prose: something to read. A block of commands only (\maketitle, \input{...}) is not.
  if (U.filter((u) => /\p{L}/u.test(u.c)).length < 2) return null;
  const from = U[0].from;
  const to = U.at(-1)!.to;
  const block: BlockLines = {
    file,
    from,
    to,
    hash: createHash('sha256').update(src.slice(from, to)).digest('hex').slice(0, 16),
    kind,
    lines: [],
    confidence: 'none',
  };
  let note = '';
  let shown: LineBox[] = [];
  const fail = (why: string, confidence: BlockLines['confidence'] = 'partial') => {
    if (process.env.LINEMAP_DEBUG && why.includes(process.env.LINEMAP_DEBUG))
      console.log(
        `-- ${file}:${lineOf(from)} ${why} ${note}\n   src ${JSON.stringify(src.slice(from, to).slice(0, 400))}\n   pdf ${shown
          .map((b) => b.chars)
          .join(' | ')
          .slice(0, 600)}\n   ends ${block.lines.map((l) => l.how ?? '?').join(' ')}`,
      );
    block.why ??= why;
    block.confidence = confidence;
    return block;
  };
  // The lines TeX made of these source lines. SyncTeX names a word by the source line TeX was
  // reading when it finished with it, so a block's last words carry the line after its last.
  const fileIndex = ctx.build.sync.inputs.indexOf(file);
  const first = lineOf(from);
  const last = lineOf(to - 1);
  const set = new Set<LineBox>();
  for (let l = first; l <= last + 1; l++)
    for (const b of ctx.boxes.made.get(`${fileIndex}:${l}`) ?? []) set.add(b);
  let lines = [...set].sort((a, b) => a.order - b.order);
  if (!lines.length) return fail('no line in the PDF', 'none');
  let P: PChar[] = [];
  let lineStart: number[] = [];
  const read = () => {
    P = [];
    lineStart = [];
    lines.forEach((b, i) => {
      lineStart.push(P.length);
      for (const c of b.chars) P.push({ c, line: i });
    });
    lineStart.push(P.length);
    shown = lines;
  };
  read();
  const lineEnd = (p: number) => p === P.length || P[p].line !== P[p - 1].line;

  // Segments: runs of literal units between atoms.
  type Seg = { lo: number; hi: number; left: number; right: number; at: number[]; end: number };
  const segs: Seg[] = [];
  for (let i = 0; i < U.length;) {
    if (!U[i].c) {
      i++;
      continue;
    }
    let j = i;
    while (j < U.length && U[j].c) j++;
    segs.push({ lo: i, hi: j, left: -1, right: -1, at: [], end: -1 });
    i = j;
  }
  // Lines that are not the block's.
  // What carries only the line after the block's last, and comes before a line that carries one
  // of the block's own, was set when the block was over (a page's head and foot): not its text.
  const own = (b: LineBox) => b.recs.some(([f, n]) => f === fileIndex && n >= first && n <= last);
  const lastOwn = lines.findLastIndex(own);
  if (lastOwn < 0) return fail('no line in the PDF', 'none');
  if (lines.some((b, i) => i < lastOwn && !own(b))) {
    lines = lines.filter((b, i) => i > lastOwn || own(b));
    read();
  }
  // What was set while TeX read the block's first line (the end of the block before, a heading,
  // a page's head and foot) comes before its first text: cut at the earliest place the first
  // text can be read. If a formula, citation or reference comes first, it must print on that
  // same line.
  const head0 = segs[0];
  if (head0.lo === 0 || U.slice(0, head0.lo).every((u) => u.prints)) {
    let at = -1;
    for (let p = 0; p < P.length && at < 0; p++) if (matchAt(U, head0.lo, head0.hi, P, p)) at = p;
    if (at >= 0 && P[at].line > 0 && (head0.lo === 0 || at > lineStart[P[at].line])) {
      lines = lines.slice(P[at].line);
      read();
    }
  }
  // What carries the line after the block's last comes after its last text. It is cut only
  // among lines that carry no line of the block, and only if the block's last text ends exactly
  // one of the lines left.
  const tail0 = segs.at(-1)!;
  if (tail0.hi === U.length) {
    const core = lines.findLastIndex(own);
    const ends: number[] = [];
    for (let p = 0; p < P.length; p++) {
      const m = matchAt(U, tail0.lo, tail0.hi, P, p);
      if (m && lineEnd(m.end) && P[m.end - 1].line >= core) ends.push(P[m.end - 1].line);
    }
    if (ends.length === 1 && ends[0] < lines.length - 1) {
      lines = lines.slice(0, ends[0] + 1);
      read();
    }
  }
  block.lines = lines.map((b) => ({
    page: b.page,
    x: +b.x.toFixed(2),
    y: +b.y.toFixed(2),
    width: +b.w.toFixed(2),
    to: null,
    next: null,
    hyphen: false,
    how: null,
  }));
  const seg = (s: Seg) =>
    U.slice(s.lo, s.hi)
      .map((u) => u.c)
      .join('');
  // Leftmost reading: each segment as early as it can be after the one before.
  let pos = 0;
  for (const [i, s] of segs.entries()) {
    // The first segment may start anywhere on the first line (after a run-in heading or a label).
    const limit = i === 0 && s.lo === 0 ? lineStart[1] - 1 : P.length - 1;
    for (let p = pos; p <= limit; p++) {
      const m = matchAt(U, s.lo, s.hi, P, p);
      if (m) {
        [s.left, s.at, s.end] = [p, m.at, m.end];
        break;
      }
    }
    if (s.left < 0) {
      // Where the longest reading stops, for the report.
      let best = { p: pos, n: 0 };
      for (let p = pos; p < P.length; p++) {
        let n = 0;
        while (n < s.hi - s.lo && matchAt(U, s.lo, s.lo + n + 1, P, p)) n++;
        if (n > best.n) best = { p, n };
      }
      const stop = matchAt(U, s.lo, s.lo + best.n, P, best.p)?.end ?? pos;
      const text = (a: number, b: number) =>
        P.slice(Math.max(0, a), b)
          .map((c, k) => (k && c.line !== P[Math.max(0, a) + k - 1].line ? '|' : '') + c.c)
          .join('');
      note = `segment ${i} of ${segs.length} stops after ${best.n} of ${s.hi - s.lo}: source ${JSON.stringify(seg(s).slice(Math.max(0, best.n - 25), best.n + 25))} pdf ${JSON.stringify(text(stop - 25, stop))} then ${JSON.stringify(text(stop, stop + 40))}`;
      return fail(i === 0 ? 'start not found' : 'text not found in the PDF');
    }
    pos = s.end;
  }
  // Rightmost reading: each segment as late as it can be before the one after.
  let bound = P.length;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    for (let p = Math.min(bound - 1, P.length - 1); p >= s.left; p--) {
      const m = matchAt(U, s.lo, s.hi, P, p);
      if (m && m.end <= bound) {
        s.right = p;
        break;
      }
    }
    if (s.right < 0) return fail('text not found in the PDF');
    bound = s.right;
  }
  // A segment is pinned if both readings put it at the same place. The block's first text at
  // the very start of its first line, and its last text at the very end of its last line, are
  // where they must be: pinned there.
  const head = segs[0];
  const tail = segs.at(-1)!;
  if (head.lo === 0 && head.left === 0) head.right = 0;
  if (tail.hi === U.length) {
    const m = matchAt(U, tail.lo, tail.hi, P, tail.right);
    if (m?.end === P.length) [tail.left, tail.at, tail.end] = [tail.right, m.at, m.end];
  }
  const pinned = (s: Seg | undefined) => !!s && s.left === s.right;
  const lead = head.lo === 0 ? head.left : 0;
  if (lead) block.lead = lead;
  note = `tail ${JSON.stringify(seg(tail).slice(-30))} left ${tail.left} right ${tail.right} of ${P.length}, ${lines.length} lines; after: ${JSON.stringify(
    P.slice(tail.end, tail.end + 60)
      .map((c) => c.c)
      .join(''),
  )}`;
  // The end: the block's last text ends on the last line, or an atom ends the block there.
  if (!pinned(tail) || P[tail.end - 1].line !== lines.length - 1)
    return fail(
      tail.hi === U.length
        ? 'end of the block is not on its last line'
        : 'an atom ends the block on another line',
    );
  if (head.lo > 0 && (!pinned(head) || P[head.left].line !== 0))
    return fail('an atom starts the block on another line');
  if (head.lo === 0 && !pinned(head)) return fail('start can be read in two places');

  // Which unit each printed character is: >= 0 a unit of a pinned segment, else unknown.
  const unit = new Array<number>(P.length).fill(-1);
  const segOf = new Array<number>(P.length).fill(-1);
  segs.forEach((s, i) => {
    if (!pinned(s)) return;
    s.at.forEach((p, k) => {
      unit[p] = s.lo + k;
      segOf[p] = i;
    });
    // A hyphen stepped over inside the segment.
    for (let k = 1; k < s.at.length; k++) if (s.at[k] === s.at[k - 1] + 2) segOf[s.at[k] - 1] = i;
  });
  let proven = 0;
  for (let j = 0; j + 1 < lines.length; j++) {
    const p = lineStart[j + 1];
    const out = block.lines[j];
    if (p === lineStart[j] || p === lineStart[j + 2]) continue; // a line with no text
    const a = unit[p - 1];
    const b = unit[p];
    const accept = (how: MapLine['how'], end: number, next: number, hyphen = false) => {
      Object.assign(out, { to: end, next, hyphen, how });
      proven++;
    };
    if (a >= 0 && b === a + 1) {
      // Both sides are the block's own text, next to each other in the source.
      accept('text', U[a].to, U[b].from);
    } else if (a < 0 && b >= 0 && segOf[p - 1] === segOf[p] && p >= 2 && unit[p - 2] === b - 1) {
      // The same, with TeX's hyphen between: the break is inside a word.
      if (!U[b].space) accept('hyphen', U[b - 1].to, U[b].from, true);
    } else if (b >= 0 && a < 0 && segOf[p - 1] < 0) {
      // The line ends with what an atom printed and the next begins with the text after it.
      const s = segs[segOf[p]];
      const before = segs[segOf[p] - 1];
      if (b !== s.lo || !before || !pinned(before)) continue;
      // The atoms' print must begin on this same line, after text of the block: a whole line
      // between two texts may be a foreign line (a footnote, a page's foot), not an atom's print.
      if (before.end >= p || P[before.end].line !== j || P[before.end - 1].line !== j) continue;
      accept('after-atom', U[b - 1].to, U[b].from);
    } else if (a >= 0 && b < 0 && segOf[p] < 0) {
      // The line ends with the block's text and the next begins with what an atom printed.
      const s = segs[segOf[p - 1]];
      const after = segs[segOf[p - 1] + 1];
      if (a !== s.hi - 1 || !after || !pinned(after)) continue;
      // The atoms' print must end on that next line, before text of the block.
      if (after.left <= p || P[after.left - 1].line !== j + 1 || P[after.left].line !== j + 1)
        continue;
      accept('before-atom', U[a].to, U[a + 1].from);
    }
  }
  // Why a line end is not proven: what lies between the block's text on either side of it.
  block.lines.slice(0, -1).forEach((l, j) => {
    if (l.how) return;
    const p = lineStart[j + 1];
    const before = segs.findLast((s) => pinned(s) && s.end <= p);
    const after = segs.find((s) => pinned(s) && s.left >= p);
    const between = U.slice(before ? before.hi : 0, after ? after.lo : U.length);
    const kinds = new Set(between.map((u) => u.kind ?? 'text'));
    l.inside = kinds.size ? [...kinds].sort().join('+') : 'text';
  });
  Object.assign(block.lines.at(-1)!, { to, next: null, how: 'end' });
  if (lines.some((b) => b.dirty)) return fail('a text item runs past its line');
  if (proven < lines.length - 1) {
    note = block.lines
      .slice(0, -1)
      .flatMap((l, j) => {
        if (l.how) return [];
        const p = lineStart[j + 1];
        const show = (lo: number, hi: number) =>
          P.slice(Math.max(0, lo), hi)
            .map((c, k) => (unit[Math.max(0, lo) + k] >= 0 ? c.c : `\u00b7${c.c}`))
            .join('');
        const near = [unit[p - 1], unit[p]].find((u) => u >= 0);
        const where = near === undefined ? '' : src.slice(U[near].from - 30, U[near].to + 30);
        return [
          `\n   end ${j}: ${show(p - 14, p)} | ${show(p, p + 14)}   src ${JSON.stringify(where)}`,
        ];
      })
      .join('');
    return fail('a line end is not proven');
  }
  // SyncTeX's own word on each line: the source lines it names must be the ones the map says.
  let odd = 0;
  block.lines.forEach((l, j) => {
    const lo = lineOf(j ? block.lines[j - 1].next! : from) - 1;
    const hi = lineOf(l.to! - 1) + 1;
    if (
      lines[j].recs.some(
        ([f, n]) => f === fileIndex && n >= first && n <= last && (n < lo || n > hi),
      )
    )
      odd++;
  });
  if (odd) {
    block.syncOdd = odd;
    return fail('SyncTeX names another source line');
  }
  block.confidence = 'exact';
  return block;
}

/** Every prose block of a file. */
function mapFile(ctx: Ctx, file: string): BlockLines[] {
  const src = ctx.build.texts[file];
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const out: BlockLines[] = [];
  for (const b of parse(src).blocks) {
    if (b.body.kind !== 'para' && b.body.kind !== 'list') continue;
    for (const pieces of textblocks(b.body)) {
      const kind = b.body.kind === 'para' ? 'para' : 'item';
      const block = mapBlock(ctx, file, src, lineOf, b.body.text, b.start, pieces, kind);
      if (block) out.push(block);
    }
  }
  return out;
}

async function lineMap(p: Paper) {
  const t0 = performance.now();
  const build = await load(p, 'plain');
  const t1 = performance.now();
  const ctx: Ctx = { build, boxes: lineBoxes(build) };
  const blocks = build.sync.inputs
    .filter((f) => f.endsWith('.tex') && f in build.texts)
    .flatMap((f) => mapFile(ctx, f));
  const ms = { read: Math.round(t1 - t0), map: Math.round(performance.now() - t1) };
  return { build, blocks, ms };
}

// ---------------------------------------------------------------------------------------------
// Commands

function coverage(blocks: BlockLines[]) {
  const count = (c: string) => blocks.filter((b) => b.confidence === c).length;
  const why: Record<string, number> = {};
  for (const b of blocks) if (b.why) why[b.why] = (why[b.why] ?? 0) + 1;
  const exact = blocks.filter((b) => b.confidence === 'exact');
  const how: Record<string, number> = {};
  for (const b of exact) for (const l of b.lines) how[l.how!] = (how[l.how!] ?? 0) + 1;
  const unproven: Record<string, number> = {};
  for (const b of blocks)
    for (const l of b.lines) if (l.inside) unproven[l.inside] = (unproven[l.inside] ?? 0) + 1;
  return {
    blocks: blocks.length,
    exact: count('exact'),
    partial: count('partial'),
    none: count('none'),
    share: +(count('exact') / Math.max(1, blocks.length)).toFixed(4),
    lines: blocks.reduce((n, b) => n + b.lines.length, 0),
    exactLines: exact.reduce((n, b) => n + b.lines.length, 0),
    how,
    unproven,
    why: Object.fromEntries(Object.entries(why).sort((a, b) => b[1] - a[1])),
  };
}

async function cmdMap(list: Paper[]) {
  for (const p of list) {
    const { blocks, ms } = await lineMap(p);
    const summary = coverage(blocks);
    json(join(OUT, 'maps', `${p.name}.json`), { v: 1, paper: p.name, ms, summary, blocks }, false);
    console.log(p.name, JSON.stringify({ ...summary, ms }));
  }
}

// ---------------------------------------------------------------------------------------------
// TeX's own word: a second build with a position marker after every word and atom

type WordMark = { id: number; file: string; at: number };

/**
 * The paper with \pwmark{id}{e} after every word that a space follows and after every formula,
 * citation and reference of its prose blocks. In horizontal mode the marker is two whatsits
 * (\pdfsavepos and a \write, packages/latex markers.ts): no glue, no penalty, and TeX's
 * hyphenation looks past a whatsit, so the lines break where they did. That is checked, not
 * assumed: a page counts only if its text sits where it does in the plain PDF.
 */
function markWords(p: Paper, build: Build) {
  const skip = new Set(preambleFiles(build.texts, p.root));
  const marks: WordMark[] = [];
  const files: Record<string, string> = {};
  for (const file of build.sync.inputs) {
    const src = build.texts[file];
    if (!file.endsWith('.tex') || src === undefined || skip.has(file)) continue;
    const at: number[] = [];
    for (const b of parse(src).blocks) {
      if (b.body.kind !== 'para' && b.body.kind !== 'list') continue;
      const text = b.body.text;
      for (const pieces of textblocks(b.body)) {
        const shown = pieces.filter((q) => q.k !== 'open' && q.k !== 'close');
        shown.forEach((q, i) => {
          const blank = (r?: Piece) => !r || r.k === 'ws' || !text.slice(r.s, r.e).trim();
          const word = q.k === 'text' && !blank(q) && blank(shown[i + 1]);
          const atom = q.k === 'atom' && ['math', 'cite', 'ref'].includes(q.type!);
          if (word || atom) at.push(b.start + q.e);
        });
      }
    }
    let marked = '';
    let k = 0;
    for (const offset of at) {
      marked += src.slice(k, offset) + `\\pwmark{${marks.length}}{e}`;
      marks.push({ id: marks.length, file, at: offset });
      k = offset;
    }
    files[file] = marked + src.slice(k);
  }
  // The marker macros go where markProject() puts them: after the \documentclass line.
  const root = markProject({ [p.root]: build.texts[p.root] }, p.root).files[p.root];
  const pre = root.indexOf(MARKER_PREAMBLE);
  if (pre < 0 || root.slice(0, pre) !== build.texts[p.root].slice(0, pre))
    throw Error(`${p.name}: no place for the marker macros`);
  const text = files[p.root] ?? build.texts[p.root];
  files[p.root] = text.slice(0, pre) + MARKER_PREAMBLE + text.slice(pre);
  return { files, marks };
}

async function cmdBuildMarked(p: Paper) {
  const build = await load(p, 'plain');
  const { files, marks } = markWords(p, build);
  const ok = compile(p, 'marked', files);
  json(join(buildDir(p, 'marked'), 'pw-wordmarks.json'), marks, false);
  return ok;
}

const POS = /\\pwpos\{(\d+)\}\{e\}\{(-?\d+)\}\{.*?\}\{(-?\d+)\}\{(-?\d+)\}/g;

async function truth(p: Paper, blocks: BlockLines[], plain: Build) {
  const marked = await load(p, 'marked');
  const dir = buildDir(p, 'marked');
  const marks: WordMark[] = JSON.parse(read(join(dir, 'pw-wordmarks.json')));
  const pos = new Map<number, { page: number; y: number }>();
  for (const f of walk(dir))
    if (f.endsWith('.aux'))
      for (const m of read(join(dir, f)).matchAll(POS)) {
        const page = Number(m[2]);
        const height = marked.pages[page - 1]?.height ?? 0;
        // sp from the bottom of the page to PDF points from its top.
        pos.set(Number(m[1]), { page, y: height - ((Number(m[4]) / 65536) * 72) / 72.27 });
      }
  // A page counts if it has the same lines: every text item with the same text, in the same
  // order, on the same baseline, and no more than 2 pt along it from where it was. (Stricter,
  // as the edit map asks: nothing moved by more than 0.05 pt. Counted too.)
  const strict = plain.pages.map(
    (page, i) => !!marked.pages[i] && comparePage(page.raw, marked.pages[i].raw).matches,
  );
  const same = plain.pages.map((page, i) => {
    const other = marked.pages[i]?.items;
    return (
      other?.length === page.items.length &&
      page.items.every(
        (it, k) =>
          it.str === other[k].str &&
          Math.abs(it.y - other[k].y) <= 0.05 &&
          Math.abs(it.x - other[k].x) <= 2,
      )
    );
  });
  const byFile = new Map<string, WordMark[]>();
  for (const m of marks) byFile.set(m.file, [...(byFile.get(m.file) ?? []), m]);
  const stats = {
    pages: plain.pages.length,
    pagesSameLines: same.filter(Boolean).length,
    pagesNothingMoved: strict.filter(Boolean).length,
    marks: marks.length,
    marksPlaced: pos.size,
    exactBlocks: 0,
    exactBlocksChecked: 0,
    lineEnds: 0,
    lineEndsChecked: 0,
    lineEndsTight: 0,
    lineEndsWrong: 0,
    lastLines: 0,
    lastLinesChecked: 0,
    lastLinesWrong: 0,
    otherBlocksLineEnds: 0,
    otherBlocksLineEndsChecked: 0,
    otherBlocksLineEndsWrong: 0,
    marksOffInside: 0,
  };
  const wrong: any[] = [];
  for (const b of blocks) {
    const exact = b.confidence === 'exact';
    const src = plain.texts[b.file];
    const mine = (byFile.get(b.file) ?? []).filter((m) => m.at > b.from && m.at <= b.to);
    // Where TeX put each line's marks: 'on' the line, 'off' it, or unknown.
    const lines = b.lines.map((l, j) => {
      const lo = j ? b.lines[j - 1].next : b.from;
      if (l.to === null || lo === null) return null;
      const here = mine.filter((m) => m.at > lo && m.at <= l.to!);
      const seen = here
        .map((m) => ({ m, at: pos.get(m.id) }))
        .filter((v) => v.at && same[v.at.page - 1] && same[l.page - 1]);
      const off = seen.filter((v) => v.at!.page !== l.page || Math.abs(v.at!.y - l.y) > 0.5);
      return { seen, off, first: seen[0]?.m.at, last: seen.at(-1)?.m.at };
    });
    if (exact) stats.exactBlocks++;
    let checked = 0;
    b.lines.forEach((l, j) => {
      const a = lines[j];
      const last = j === b.lines.length - 1;
      const next = last ? null : lines[j + 1];
      if (l.to === null) return;
      const key = last ? 'lastLines' : exact ? 'lineEnds' : 'otherBlocksLineEnds';
      if (last && !exact) return;
      (stats as any)[key]++;
      if (!a?.seen.length || (!last && !next?.seen.length)) return;
      (stats as any)[key + 'Checked']++;
      checked++;
      // Wrong: the last thing the map puts on this line is not on it, or the first thing it
      // puts on the next line is not there. A mark off its line in between is counted apart.
      const lastOff = a.off.some((v) => v.m.at === a.last);
      const firstOff = !!next && next.off.some((v) => v.m.at === next.first);
      if (a.off.length && !lastOff && !a.off.some((v) => v.m.at === a.first))
        stats.marksOffInside++;
      if (lastOff || firstOff) {
        (stats as any)[key + 'Wrong']++;
        wrong.push({
          file: b.file,
          confidence: b.confidence,
          line: j,
          page: l.page,
          y: l.y,
          how: l.how,
          to: l.to,
          source: `${src.slice(l.to - 40, l.to)}‖${src.slice(l.to, l.to + 40)}`,
          off: [...a.off, ...(next?.off ?? [])].map((v) => ({ at: v.m.at, ...v.at })),
        });
      } else if (!last && exact && /^[\s~]*\S+$/.test(src.slice(a.last!, next!.first!)))
        stats.lineEndsTight++;
    });
    if (exact && checked) stats.exactBlocksChecked++;
  }
  return { stats, wrong, pagesDiffer: same.flatMap((ok, i) => (ok ? [] : [i + 1])) };
}

async function cmdTruth(list: Paper[]) {
  for (const p of list) {
    const { build, blocks } = await lineMap(p);
    // Self-test of the check: move every proven line end one word on. All must come out wrong.
    if (process.env.LINEMAP_SABOTAGE) {
      let moved = 0;
      for (const b of blocks)
        for (const l of b.lines.slice(0, -1)) {
          if (b.confidence !== 'exact' || l.how !== 'text') continue;
          const word = /^\s*[^\s\\{}$~%]+(?=\s+[^\s\\{}$~%]+\s)/.exec(
            build.texts[b.file].slice(l.to!, l.to! + 60),
          );
          if (!word) continue;
          l.to! += word[0].length;
          l.next = l.to! + 1;
          moved++;
        }
      const sabotaged = await truth(p, blocks, build);
      console.log(p.name, 'sabotaged', moved, JSON.stringify(sabotaged.stats));
      continue;
    }
    const result = await truth(p, blocks, build);
    json(join(OUT, 'truth', `${p.name}.json`), { paper: p.name, ...result });
    console.log(p.name, JSON.stringify(result.stats));
    for (const w of result.wrong.slice(0, 12)) console.log('  wrong', JSON.stringify(w));
  }
}

// ---------------------------------------------------------------------------------------------
// The sample to check by hand, and the score

/** A line of the PDF as poppler reads it: a second reader, not the one the map was made with. */
function poppler(pdf: string, l: { page: number; x: number; y: number; width: number }) {
  const run = spawnSync(
    'pdftotext',
    [
      ...['-f', String(l.page), '-l', String(l.page), '-x', String(Math.round(l.x - 6))],
      ...['-y', String(Math.round(l.y - 7)), '-W', String(Math.round(l.width + 12)), '-H', '8'],
      ...[pdf, '-'],
    ],
    { encoding: 'utf8' },
  );
  return run.stdout.replace(/\s+/g, ' ').trim();
}

/** Deterministic random numbers (mulberry32), seeded by the paper's name. */
function random(seed: string) {
  let a = parseInt(createHash('sha256').update(seed).digest('hex').slice(0, 8), 16);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How many lines of each kind to draw from a paper, of `n`. Kinds that run short go to 'text'. */
const SHARES = { hyphen: 0.2, 'after-atom': 0.15, 'before-atom': 0.15, end: 0.1 } as const;

async function cmdSample(list: Paper[], n: number) {
  for (const p of list) {
    const { build, blocks } = await lineMap(p);
    const rand = random(`linemap:${p.name}`);
    const pool = blocks
      .filter((b) => b.confidence === 'exact')
      .flatMap((b) => b.lines.map((l, j) => ({ b, l, j })));
    const pick = (how: string, count: number) => {
      const of = pool.filter((v) => v.l.how === how);
      for (let i = of.length - 1; i > 0; i--) {
        const k = Math.floor(rand() * (i + 1));
        [of[i], of[k]] = [of[k], of[i]];
      }
      return of.slice(0, count);
    };
    const drawn = Object.entries(SHARES).flatMap(([how, share]) =>
      pick(how, Math.round(n * share)),
    );
    drawn.push(...pick('text', n - drawn.length));
    const rows = drawn.map(({ b, l, j }, i) => {
      const src = build.texts[b.file];
      const next = b.lines[j + 1];
      const show = (t: string) => t.replace(/\n/g, '⏎');
      return {
        id: `${p.name}:${i + 1}`,
        file: b.file,
        block: [b.from, b.to],
        line: j,
        of: b.lines.length,
        page: l.page,
        y: l.y,
        x: l.x,
        how: l.how,
        to: l.to,
        next: l.next,
        // What the map says: the source up to the line end, what the break ate, what follows.
        sourceBefore: show(src.slice(Math.max(b.from, l.to! - 70), l.to!)),
        sourceBetween: show(src.slice(l.to!, l.next ?? l.to!)),
        sourceAfter: show(src.slice(l.next ?? l.to!, (l.next ?? l.to!) + 60)),
        // What the page says: this line and the next one of the block, read by poppler.
        pdfLine: poppler(build.pdf, l),
        pdfNext: next ? poppler(build.pdf, next) : null,
      };
    });
    json(join(OUT, 'sample', `${p.name}.json`), {
      paper: p.name,
      heldOut: p.heldOut,
      population: Object.fromEntries(
        ['text', 'hyphen', 'after-atom', 'before-atom', 'end'].map((how) => [
          how,
          pool.filter((v) => v.l.how === how).length,
        ]),
      ),
      rows,
    });
    console.log(p.name, 'sampled', rows.length, 'of', pool.length);
  }
}

/** Wilson 95% interval for k of n. */
function wilson(k: number, n: number) {
  if (!n) return null;
  const z = 1.959963984540054;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { lower: Math.max(0, centre - half), upper: Math.min(1, centre + half) };
}

function cmdScore(list: Paper[]) {
  const per = list.map((p) => {
    const map = JSON.parse(read(join(OUT, 'maps', `${p.name}.json`)));
    const file = (dir: string) => join(OUT, dir, `${p.name}.json`);
    const truth = existsSync(file('truth')) ? JSON.parse(read(file('truth'))) : null;
    const sample = existsSync(file('sample')) ? JSON.parse(read(file('sample'))) : null;
    const labels: { id: string; verdict: string }[] = existsSync(file('labels'))
      ? JSON.parse(read(file('labels'))).labels
      : [];
    const verdict = new Map(labels.map((l) => [l.id, l.verdict]));
    const rows: any[] = sample?.rows ?? [];
    const kinds = ['text', 'hyphen', 'after-atom', 'before-atom', 'end'];
    return {
      paper: p.name,
      heldOut: p.heldOut,
      columns: p.columns,
      ms: map.ms,
      ...map.summary,
      truth: truth?.stats ?? null,
      hand: {
        sampled: rows.length,
        checked: rows.filter((r) => verdict.has(r.id)).length,
        right: rows.filter((r) => verdict.get(r.id) === 'right').length,
        wrong: rows.filter((r) => verdict.get(r.id) === 'wrong').length,
        byKind: Object.fromEntries(
          kinds.map((k) => [
            k,
            {
              checked: rows.filter((r) => r.how === k && verdict.has(r.id)).length,
              wrong: rows.filter((r) => r.how === k && verdict.get(r.id) === 'wrong').length,
            },
          ]),
        ),
      },
    };
  });
  const pool = (rows: typeof per) => {
    const sum = (f: (r: (typeof per)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const blocks = sum((r) => r.blocks);
    const exact = sum((r) => r.exact);
    const checked = sum((r) => r.hand.checked);
    const wrong = sum((r) => r.hand.wrong);
    const ends = sum((r) => (r.truth?.lineEndsChecked ?? 0) + (r.truth?.lastLinesChecked ?? 0));
    const endsWrong = sum((r) => (r.truth?.lineEndsWrong ?? 0) + (r.truth?.lastLinesWrong ?? 0));
    return {
      papers: rows.length,
      blocks,
      exact,
      share: +(exact / Math.max(1, blocks)).toFixed(4),
      shareInterval: wilson(exact, blocks),
      lines: sum((r) => r.lines),
      exactLines: sum((r) => r.exactLines),
      hand: { checked, wrong, wrongUpper95: wilson(wrong, checked)?.upper ?? null },
      markers: {
        checked: ends,
        wrong: endsWrong,
        wrongUpper95: wilson(endsWrong, ends)?.upper ?? null,
      },
    };
  };
  const summary = {
    generated: new Date().toISOString().slice(0, 10),
    papers: per,
    tuning: pool(per.filter((r) => !r.heldOut)),
    heldOut: pool(per.filter((r) => r.heldOut)),
    all: pool(per),
  };
  json(join(OUT, 'summary.json'), summary);
  for (const k of ['tuning', 'heldOut', 'all'] as const) console.log(k, JSON.stringify(summary[k]));
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const names = rest.filter(
    (a, i) => !a.startsWith('--') && !/^--(n|seed)$/.test(rest[i - 1] ?? ''),
  );
  const all = papers();
  const list = all.filter((p) => (names.length ? names.includes(p.name) : !p.heldOut));
  for (const p of list)
    if (p.heldOut && !flags.has('--heldout'))
      throw Error(`${p.name} is held out: pass --heldout, once, after the rules are frozen`);
  if (command === 'build') {
    for (const p of list) {
      if (flags.has('--marked')) await cmdBuildMarked(p);
      else compile(p, 'plain');
    }
  } else if (command === 'map') await cmdMap(list);
  else if (command === 'truth') await cmdTruth(list);
  else if (command === 'sample') {
    const at = rest.indexOf('--n');
    await cmdSample(list, at >= 0 ? Number(rest[at + 1]) : 80);
  } else if (command === 'score') cmdScore(list);
  else throw Error('usage: linemap-spike.ts build|map|truth|sample|score [papers] [--heldout]');
}

await main();
