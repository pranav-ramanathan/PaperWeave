// From a click on the built PDF to the piece of the source that made what was clicked: a formula,
// a displayed equation, a citation, a reference, a heading, a caption or a sentence of prose.
//
// SyncTeX says which line of which file made what is at a point, to the nearest space. The words
// on the page around the point, read from the PDF's text, are then looked for on that line, and
// the words beside them tell two places with the same word apart. Where the source does not hold
// what the page shows (a number LaTeX worked out, a title \maketitle set, a bibliography BibTeX
// wrote) the answer is a refusal that says why, never a guess.

import { accented, LIGATURES } from './bib.ts';
import { argumentsOf, floatParts } from './floats.ts';
import { citeIndex, labelIndex } from './labels.ts';
import { parse, type Parsed, type Piece } from './parse.ts';
import { sentencesOf } from './sentences.ts';
import { toSource, type SyncTeX } from './synctex.ts';

/**
 * A text item of a page, as pdf.js's `getTextContent` gives it: PDF points, with the origin at
 * the page's bottom-left corner. `transform[4]` is where the text starts, `transform[5]` its
 * baseline.
 */
export type TextItem = { str: string; transform: number[]; width: number; height: number };
export type PieceKind = 'math' | 'display' | 'cite' | 'ref' | 'heading' | 'caption' | 'sentence';
/**
 * The piece clicked, as offsets into the file's text (JavaScript string offsets, UTF-16 units,
 * as `parse` uses), and the text there; or why there is no answer.
 */
export type Resolved =
  | { file: string; from: number; to: number; kind: PieceKind; text: string }
  | { refused: true; why: string; file?: string; line?: number };
export type ResolveOptions = {
  /**
   * The page's height in PDF points, to turn the text items' bottom-left coordinates into the
   * top-left ones SyncTeX and the click use. Without it, it is worked out from the page's line
   * boxes and text items.
   */
  pageHeight?: number;
};

// ---------------------------------------------------------------------------------------------
// Tokens. The page and the source are both cut into the same kind of tokens: runs of letters and
// digits (NFKC, lower case, so "ﬁ" is "fi" and a heading set in capitals still matches), and
// single other characters, with dashes and quotes folded to one of each.

const WORD = /^[\p{L}\p{N}\p{M}]+$/u;
const inWord = (ch: string) => WORD.test(ch);
const SPACE = /^\s$/u;

/** One character as a token's text: dashes are '-', quotes are '"' or "'". */
function symbol(ch: string): string {
  if ('-‐‑‒–—―−­'.includes(ch)) return '-';
  if ('"“”„«»'.includes(ch)) return '"';
  if ("'`‘’‚".includes(ch)) return "'";
  return ch;
}

type PdfToken = {
  t: string;
  word: boolean;
  /** The text items it is in (more than one when a word was cut into items). */
  items: number[];
  /** Its row: a line of text on the page. */
  row: number;
  /** Where it starts and ends across the page, estimated from the item's width. */
  x0: number;
  x1: number;
};

/** Rough widths of characters, in ems, so a place in an item can be turned into a character. */
function charWidth(ch: string): number {
  if (SPACE.test(ch)) return 0.33;
  if ("ijl.,;:!'|`’‘".includes(ch)) return 0.28;
  if ('ftr()[]-'.includes(ch)) return 0.38;
  if ('mwMW'.includes(ch)) return 0.83;
  if (/\p{Lu}/u.test(ch)) return 0.72;
  return 0.5;
}

function pdfTokens(items: TextItem[]): PdfToken[] {
  const out: PdfToken[] = [];
  let row = 0;
  let prev: TextItem | null = null;
  /** Whether the last token ended at the very end of the previous item. */
  let tail = false;
  items.forEach((it, n) => {
    if (!it.str) return;
    const e = it.transform[4] ?? 0;
    const f = it.transform[5] ?? 0;
    let joins = false;
    if (prev) {
      const pe = (prev.transform[4] ?? 0) + prev.width;
      const pf = prev.transform[5] ?? 0;
      const h = Math.max(it.height, prev.height, 1);
      // Back to the left, or far up or down (another column): a new line. A superscript is a
      // little up and further along: the same line.
      if (e < pe - 2 || Math.abs(f - pf) > 1.5 * h) row++;
      else joins = tail && Math.abs(f - pf) < 0.5 && Math.abs(e - pe) < 0.5;
    }
    const chars = [...it.str];
    const weights = chars.map(charWidth);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const xAt: number[] = [e];
    for (const w of weights) xAt.push(xAt[xAt.length - 1] + (it.width * w) / total);
    let cur: PdfToken | null = null;
    tail = false;
    chars.forEach((ch, k) => {
      const folded = ch.normalize('NFKC');
      const last = k === chars.length - 1;
      for (const c of folded) {
        if (inWord(c)) {
          if (!cur && k === 0 && joins && out.length && out[out.length - 1].word) {
            cur = out[out.length - 1];
            cur.items.push(n);
          }
          if (!cur) {
            cur = { t: '', word: true, items: [n], row, x0: xAt[k], x1: xAt[k + 1] };
            out.push(cur);
          }
          cur.t += c.toLowerCase();
          cur.x1 = xAt[k + 1];
          if (last) tail = true;
        } else {
          cur = null;
          if (SPACE.test(c)) continue;
          out.push({ t: symbol(c), word: false, items: [n], row, x0: xAt[k], x1: xAt[k + 1] });
        }
      }
    });
    prev = it;
  });
  return out;
}

type SourceToken = {
  t: string;
  word: boolean;
  from: number;
  to: number;
  line: number;
};

const ACCENT_SYM = /\\([`'^"~=.])(?:([a-zA-Z])|\{([a-zA-Z]|\\[ij])\})/y;
const ACCENT_LET = /\\([cvHkurdb])\{([a-zA-Z]|\\[ij])\}/y;
const ELLIPSIS = new Set(['ldots', 'dots', 'textellipsis']);

/**
 * The source as tokens. Comments, command names, braces, `$`, ties and the like make none;
 * accents are joined to their letter; a `\label` makes nothing, and a citation or reference is
 * one token no click can match (what it prints is not in the source).
 */
function sourceTokens(src: string): SourceToken[] {
  const skip = new Map<number, number>();
  const { labels, refs } = labelIndex(src);
  for (const s of [...labels, ...refs, ...citeIndex(src)])
    skip.set(s.at, Math.max(skip.get(s.at) ?? 0, s.end));
  const starts = [0];
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
  const lineOf = (at: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const out: SourceToken[] = [];
  let cur: SourceToken | null = null;
  const letters = (text: string, from: number, to: number) => {
    if (!cur) {
      cur = { t: '', word: true, from, to, line: lineOf(from) };
      out.push(cur);
    }
    cur.t += text.normalize('NFKC').toLowerCase();
    cur.to = to;
  };
  const sym = (t: string, from: number, to: number) => {
    cur = null;
    out.push({ t, word: false, from, to, line: lineOf(from) });
  };
  const n = src.length;
  let i = 0;
  while (i < n) {
    const end = skip.get(i);
    if (end !== undefined) {
      // A label prints nothing; a citation or reference prints what the source does not say.
      cur = null;
      if (!src.startsWith('\\label', i)) sym('\u0000', i, end);
      i = end;
      continue;
    }
    const c = src[i];
    if (c === '%') {
      const eol = src.indexOf('\n', i);
      cur = null;
      i = eol < 0 ? n : eol;
      continue;
    }
    if (c === '\\') {
      let accent = 0;
      for (const re of [ACCENT_SYM, ACCENT_LET]) {
        re.lastIndex = i;
        const m = re.exec(src);
        if (m) {
          letters(accented(m[1], m[2] ?? m[3]), i, re.lastIndex);
          accent = re.lastIndex;
          break;
        }
      }
      if (accent) {
        i = accent;
        continue;
      }
      let j = i + 1;
      while (j < n && /[a-zA-Z@]/.test(src[j])) j++;
      const name = src.slice(i + 1, j);
      if (name) {
        if (Object.hasOwn(LIGATURES, name) && name.length > 1) {
          letters(LIGATURES[name], i, j);
          if (src.startsWith('{}', j)) j += 2;
        } else if (ELLIPSIS.has(name)) {
          for (let k = 0; k < 3; k++) sym('.', i, j);
        } else {
          cur = null;
          // An environment's name is not printed.
          const env =
            (name === 'begin' || name === 'end') && /^\{[^{}\n]*\}/.exec(src.slice(j, j + 80));
          if (env) j += env[0].length;
        }
        i = j;
        continue;
      }
      const d = src[i + 1] ?? '';
      // \- is a place a word may break: the word goes on.
      if (d !== '-') {
        cur = null;
        if ('%&$#_{}'.includes(d) && d) sym(d, i, i + 2);
      }
      i += 2;
      continue;
    }
    if ('{}$~^_&#'.includes(c) || /\s/.test(c)) {
      cur = null;
      i++;
      continue;
    }
    if (c === '-' || c === '`' || c === "'") {
      let j = i;
      while (src[j] === c) j++;
      if (c === '-') sym('-', i, j);
      else
        for (let k = i; k < j;) {
          const two = j - k >= 2;
          sym(two ? '"' : "'", k, k + (two ? 2 : 1));
          k += two ? 2 : 1;
        }
      i = j;
      continue;
    }
    const cp = src.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    const folded = ch.normalize('NFKC');
    if ([...folded].every(inWord)) letters(folded, i, i + ch.length);
    else {
      cur = null;
      for (const f of folded) if (!SPACE.test(f)) sym(symbol(f), i, i + ch.length);
    }
    i += ch.length;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The page.

/** The page's height, from which offset between line boxes' and text items' baselines is most common. */
function estimateHeight(sync: SyncTeX, page: number, items: TextItem[]): number | null {
  const ys = [
    ...new Set(
      sync.records
        .filter((r) => r.page === page && r.box && r.w > 0 && r.h + r.d <= 30)
        .map((r) => Math.round(r.y * 4) / 4),
    ),
  ];
  const fs = [
    ...new Set(
      items.filter((i) => i.str.trim()).map((i) => Math.round((i.transform[5] ?? 0) * 4) / 4),
    ),
  ];
  const votes = new Map<number, number>();
  for (const y of ys)
    for (const f of fs) {
      const k = Math.round(y + f);
      votes.set(k, (votes.get(k) ?? 0) + 1);
    }
  let best: number | null = null;
  let most = 1;
  for (const k of votes.keys()) {
    const v = (votes.get(k - 1) ?? 0) + (votes.get(k) ?? 0) + (votes.get(k + 1) ?? 0);
    if (v > most) [best, most] = [k, v];
  }
  if (best === null) return null;
  let sum = 0;
  let count = 0;
  for (const y of ys)
    for (const f of fs)
      if (Math.abs(y + f - best) <= 1.5) {
        sum += y + f;
        count++;
      }
  return count ? sum / count : best;
}

/** The token under a point, as an index into `tokens`; -1 if there is none. */
function tokenAt(tokens: PdfToken[], items: TextItem[], height: number, x: number, y: number) {
  let hit = -1;
  let area = Infinity;
  items.forEach((it, n) => {
    if (!it.str.trim() || it.width <= 0) return;
    const left = it.transform[4] ?? 0;
    const base = height - (it.transform[5] ?? 0);
    const h = Math.max(it.height, 1);
    if (x < left - 1 || x > left + it.width + 1 || y < base - h - 1 || y > base + 0.3 * h + 1)
      return;
    if (it.width * h < area) [hit, area] = [n, it.width * h];
  });
  if (hit < 0) return -1;
  let best = -1;
  let far = Infinity;
  tokens.forEach((t, k) => {
    if (!t.items.includes(hit)) return;
    const d = x < t.x0 ? t.x0 - x : x > t.x1 ? x - t.x1 : 0;
    // Of two a click is between, the word rather than the punctuation.
    const score = d + (t.word ? 0 : 0.01);
    if (score < far) [best, far] = [k, score];
  });
  return far <= 2 ? best : -1;
}

/** A word cut by a hyphen at the end of a line, whole again: its text and its first and last token. */
function hyphenated(tokens: PdfToken[], k: number) {
  const cut = (a: number) => {
    const [p, h, q] = [tokens[a], tokens[a + 1], tokens[a + 2]];
    return (
      !!p && !!h && !!q && p.word && q.word && h.t === '-' && h.row === p.row && q.row !== h.row
    );
  };
  if (!tokens[k].word) return null;
  if (cut(k)) return { t: tokens[k].t + tokens[k + 2].t, first: k, last: k + 2 };
  if (k >= 2 && cut(k - 2)) return { t: tokens[k - 2].t + tokens[k].t, first: k - 2, last: k };
  return null;
}

// ---------------------------------------------------------------------------------------------
// The source.

/**
 * The sentence that holds `at`, as offsets into `src`; `base` is where the pieces' offsets start.
 * Where sentences end is `sentencesOf`'s call, the same as the marker build's.
 */
function sentence(src: string, pieces: Piece[], base: number, at: number): Found {
  const hit = sentencesOf(pieces, src.slice(base), base).find((r) => r.from <= at && at < r.to);
  return hit ? { kind: 'sentence', ...hit } : { why: 'not in a sentence' };
}

type Found = { kind: PieceKind; from: number; to: number } | { why: string };

/** The piece of a run of pieces (a paragraph, a heading, a list item) that holds `at`. */
function inPieces(
  src: string,
  pieces: Piece[],
  base: number,
  at: number,
  heading: boolean,
): Found | null {
  const k = pieces.findIndex((p) => base + p.s <= at && at < base + p.e);
  if (k < 0) return null;
  const p = pieces[k];
  if (p.k === 'atom' && (p.type === 'math' || p.type === 'cite' || p.type === 'ref'))
    return { kind: p.type, from: base + p.s, to: base + p.e };
  if (heading) {
    const first = pieces.findIndex((q) => q.k !== 'pre');
    let last = pieces.length - 1;
    while (last > 0 && pieces[last].k === 'post') last--;
    if (first < 0 || first > last) return { why: 'heading without a title' };
    return { kind: 'heading', from: base + pieces[first].s, to: base + pieces[last].e };
  }
  return sentence(src, pieces, base, at);
}

/** Every formula, citation and reference in the parsed text, by offset. */
function atoms(parsed: Parsed) {
  const out: { kind: PieceKind; from: number; to: number }[] = [];
  const add = (pieces: Piece[], base: number) => {
    for (const p of pieces)
      if (p.k === 'atom' && (p.type === 'math' || p.type === 'cite' || p.type === 'ref'))
        out.push({ kind: p.type, from: base + p.s, to: base + p.e });
  };
  for (const b of parsed.blocks) {
    const body = b.body;
    if (body.kind === 'para' || body.kind === 'heading') add(body.pieces, b.start);
    else if (body.kind === 'list') for (const it of body.items) add(it.pieces, b.start);
    else if (body.kind === 'raw') {
      const caption = floatParts(body.text)?.caption;
      if (caption)
        for (const c of atoms(parse(caption.text)))
          out.push({ ...c, from: c.from + b.start + caption.at, to: c.to + b.start + caption.at });
    }
  }
  return out;
}

const TITLE =
  /\\(?:title|subtitle|author|date|affiliation|institute|institution|email|thanks)(?![a-zA-Z])\*?/g;

/** What piece of the source the characters from `from` are in. */
function classify(src: string, parsed: Parsed, from: number): Found {
  if (argumentsOf(src, TITLE).some((s) => s.at <= from && from < s.end))
    return { why: 'title block (\\maketitle output)' };
  const b = parsed.blocks.find((b) => b.start <= from && from < b.start + b.body.text.length);
  if (!b) return { why: 'outside the document' };
  const body = b.body;
  switch (body.kind) {
    case 'raw': {
      if (body.label === 'preamble') return { why: 'preamble' };
      const caption = floatParts(body.text)?.caption;
      const at = from - b.start;
      if (caption && caption.at <= at && at < caption.end) {
        const base = b.start + caption.at;
        const inner = parse(caption.text);
        const ib = inner.blocks.find(
          (x) => x.start <= at - caption.at && at - caption.at < x.start + x.body.text.length,
        );
        if (ib && (ib.body.kind === 'para' || ib.body.kind === 'heading')) {
          const f = inPieces(caption.text, ib.body.pieces, ib.start, at - caption.at, false);
          if (f && 'kind' in f && f.kind !== 'sentence')
            return { kind: f.kind, from: f.from + base, to: f.to + base };
        }
        return { kind: 'caption', from: base, to: base + caption.text.length };
      }
      return { why: `not a prose piece (${body.label})` };
    }
    case 'math': {
      return { kind: 'display', from: b.start, to: b.start + body.text.trimEnd().length };
    }
    case 'para':
    case 'heading':
      return (
        inPieces(src, body.pieces, b.start, from, body.kind === 'heading') ?? {
          why: 'between pieces',
        }
      );
    case 'list': {
      for (const it of body.items) {
        const f = inPieces(src, it.pieces, b.start, from, false);
        if (f) return f;
      }
      return { why: 'between list items' };
    }
    case 'error':
      return { why: 'the source does not parse here' };
    default:
      return { why: 'white space' };
  }
}

// ---------------------------------------------------------------------------------------------

/** How many of the page's neighbours of a word are beside the source token `i`, in order. */
function support(
  tokens: SourceToken[],
  i: number,
  last: number,
  before: string[],
  after: string[],
) {
  let score = 0;
  let k = i;
  for (const w of before)
    for (let j = k - 1; j >= Math.max(0, k - 3); j--)
      if (tokens[j].t === w) {
        score++;
        k = j;
        break;
      }
  k = last;
  for (const w of after)
    for (let j = k + 1; j <= Math.min(tokens.length - 1, k + 3); j++)
      if (tokens[j].t === w) {
        score++;
        k = j;
        break;
      }
  return score;
}

const NUMBERISH = /^[\p{N}\p{P}\p{S}]+$/u;

/**
 * What piece of the source made what is at a point of a page. `x` and `y` are PDF points from the
 * page's top-left corner, as SyncTeX counts (`toSource`); `items` are that page's text items as
 * pdf.js gives them; `sources` the text of each file of the build, by its path in the project.
 */
export function resolvePoint(
  sync: SyncTeX,
  page: number,
  x: number,
  y: number,
  items: TextItem[],
  sources: Record<string, string>,
  options: ResolveOptions = {},
): Resolved {
  const at = toSource(sync, page, x, y);
  if (!at) return { refused: true, why: 'no SyncTeX record near the point' };
  const { path: file, line } = at;
  const refuse = (why: string): Resolved => ({ refused: true, why, file, line });
  const src = sources[file];
  if (src === undefined)
    return refuse(
      /\.bbl$/i.test(file) ? 'generated: bibliography' : 'generated: not a source file',
    );

  const lineFrom = line <= 1 ? 0 : nthLine(src, line);
  const lineTo = src.indexOf('\n', lineFrom) < 0 ? src.length : src.indexOf('\n', lineFrom);
  const text = src.slice(lineFrom, lineTo);
  const doc = src.indexOf('\\begin{document}');
  if (doc >= 0 && lineTo <= doc) return refuse('preamble');
  if (/\\maketitle(?![a-zA-Z])/.test(text)) return refuse('title block (\\maketitle output)');

  const height = options.pageHeight ?? estimateHeight(sync, page, items);
  if (!height) return refuse('page height unknown');
  const page_ = pdfTokens(items);
  const k = tokenAt(page_, items, height, x, y);
  if (k < 0) return refuse('no text at the point');

  const tokens = sourceTokens(src);
  const parsed = parse(src);
  const ctx = new Set(tokens.filter((t) => Math.abs(t.line - line) <= 2).map((t) => t.t));
  const neighbours = (first: number, last: number) => ({
    before: [page_[first - 1], page_[first - 2]].filter(Boolean).map((t) => t.t),
    after: [page_[last + 1], page_[last + 2]].filter(Boolean).map((t) => t.t),
  });
  const occurrences = (word: string) => {
    const on: number[] = [];
    const by: number[] = [];
    tokens.forEach((t, i) => {
      if (t.t !== word) return;
      if (t.line === line) on.push(i);
      else if (Math.abs(t.line - line) === 1) by.push(i);
    });
    return on.length ? on : by;
  };

  const clicked = page_[k];
  const whole = hyphenated(page_, k);
  const tries = [
    ...(whole ? [{ t: whole.t, first: whole.first, last: whole.last }] : []),
    { t: clicked.t, first: k, last: k },
  ];
  for (const { t, first, last } of tries) {
    const found = occurrences(t);
    if (!found.length) continue;
    const { before, after } = neighbours(first, last);
    const scored = found.map((i) => ({ i, s: support(tokens, i, i, before, after) }));
    const best = Math.max(...scored.map((s) => s.s));
    const top = scored.filter((s) => s.s === best);
    const real = /\p{L}/u.test(t) && [...t].length >= 2;
    // A digit or a letter alone could be anything's: only with a neighbour to vouch for it.
    if (!real && best === 0) continue;
    if (top.length > 1) return refuse('ambiguous');
    const tok = tokens[top[0].i];
    return answer(file, src, classify(src, parsed, tok.from), refuse);
  }

  // Not in the source as such: between the words that are, is there one citation, reference or
  // formula? Then it printed this.
  const between = anchored(page_, k, tokens, ctx, atoms(parsed), line);
  if (between) return answer(file, src, between, refuse);
  if (NUMBERISH.test(clicked.t) || /^\p{N}/u.test(clicked.t))
    return refuse(
      'number or label rendering (\\ref or \\cite output, or a section or equation number)',
    );
  return refuse('word not on its source line (macro output)');
}

function answer(file: string, src: string, f: Found, refuse: (why: string) => Resolved): Resolved {
  if ('why' in f) return refuse(f.why);
  return { file, from: f.from, to: f.to, kind: f.kind, text: src.slice(f.from, f.to) };
}

/** The offset where line `n` (from 1) begins. */
function nthLine(src: string, n: number) {
  let at = 0;
  for (let l = 1; l < n; l++) {
    const nl = src.indexOf('\n', at);
    if (nl < 0) return src.length;
    at = nl + 1;
  }
  return at;
}

/**
 * For a click on what the source does not spell out: the nearest words before and after it that
 * the source does have, and the one formula, citation or reference between them there.
 */
function anchored(
  page: PdfToken[],
  k: number,
  tokens: SourceToken[],
  ctx: Set<string>,
  all: { kind: PieceKind; from: number; to: number }[],
  line: number,
): Found | null {
  const known = (t: PdfToken) => t.word && ctx.has(t.t);
  let a = -1;
  for (let j = k - 1; j >= Math.max(0, k - 6); j--)
    if (known(page[j])) {
      a = j;
      break;
    }
  let b = -1;
  for (let j = k + 1; j <= Math.min(page.length - 1, k + 6); j++)
    if (known(page[j])) {
      b = j;
      break;
    }
  if (a < 0 || b < 0) return null;
  const hits = new Map<number, { kind: PieceKind; from: number; to: number }>();
  tokens.forEach((t, i) => {
    if (t.t !== page[a].t || Math.abs(t.line - line) > 2) return;
    for (let j = i + 1; j < Math.min(tokens.length, i + 12); j++) {
      if (tokens[j].t !== page[b].t) continue;
      const lo = tokens[i].to;
      const hi = tokens[j].from;
      const inGap = all.filter((x) => x.from >= lo && x.to <= hi);
      if (inGap.length === 1) {
        const g = inGap[0];
        const rest = tokens.slice(i + 1, j);
        if (rest.every((r) => (r.from >= g.from && r.to <= g.to) || !r.word)) hits.set(g.from, g);
      }
      break;
    }
  });
  return hits.size === 1 ? [...hits.values()][0] : null;
}
