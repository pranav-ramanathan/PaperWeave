// Seeded randomness for tests: a failure prints its seed and replays exactly.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type Body, type Parsed, type Piece, textblocks } from './parse.ts';

export const FIXTURES = join(import.meta.dirname, '../../../fixtures');

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { next, int, pick: <T>(xs: readonly T[]) => xs[int(xs.length)] };
}
export type Rng = ReturnType<typeof rng>;

/** Every fixture file as bytes, keyed by path relative to fixtures/. */
export function fixtureFiles(dir = FIXTURES): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(FIXTURES, p)] = readFileSync(p);
    }
  };
  walk(dir);
  return out;
}

const FRAGMENTS = [
  ...['\\begin{itemize}', '\\end{itemize}', '\\item ', '\\section{', '\\subsection*{', '}', '{'],
  ...['$', '$$', '%', '\n', '\n\n', ' ', '\\emph{', '\\textbf{', '\\[', '\\]', '\\(', '\\)'],
  ...['\\begin{document}', '\\end{document}', '\\verb|', '\\cite{', '\\ref{', '[', ']', '\\\\'],
  ...[
    '\\begin{equation}',
    '\\end{equation}',
    '\\begin{abstract}',
    '\\end{abstract}',
    '\\begin{frontmatter}',
    '~',
    '\\%',
  ],
  ...[
    '\\foo',
    '\\begin{verbatim}',
    '\\end{verbatim}',
    '&',
    '_',
    '^',
    '#',
    '\\',
    '*',
    '\t',
    '<',
    '>',
    '|',
    '"',
    '\\symbol{34}',
  ],
  ...['\\url{', '%20', '\\href{', '\\text{', '\\lstinline|', '\\crefrange{'],
  ...['$\\d', '$\\d}', '\\(lta$', '$\\delta$', '\\😀', '\\😀 x'],
  ...["\\'e", '\\"{o}', '{\\ss}', '\\ss', "\\'", '\\c{c}'],
  ...['\\ldots', '\\ldots ', '\\,', '\\ss ', '\\LaTeX{}'],
  ...['word', 'a', 'é', '😀', 'two words', '\\label{x}', '\\textbackslash{}', '\\begin{', '\\end{'],
];
export const fragment = (r: Rng) => r.pick(FRAGMENTS);
export const soup = (r: Rng, n: number) => Array.from({ length: n }, () => fragment(r)).join('');

/** Throws if any block or piece boundary of p falls between the two halves of a surrogate pair. */
export function assertNoSplitPair(p: Parsed) {
  const split = (at: number) => {
    const a = p.src.charCodeAt(at - 1);
    const b = p.src.charCodeAt(at);
    return a >= 0xd800 && a < 0xdc00 && b >= 0xdc00 && b < 0xe000;
  };
  for (const b of p.blocks) {
    if (split(b.start)) throw new Error(`block starts inside a surrogate pair at ${b.start}`);
    for (const piece of [
      ...textblocks(b.body),
      ...floatParts(b.body),
      ...fieldParts(b.body),
    ].flat())
      for (const at of [piece.s, piece.e])
        if (split(b.start + at)) throw new Error(`piece boundary inside a pair at ${b.start + at}`);
  }
}

/** A float's caption and cells (P29a), in the order they are in its text. */
const floatParts = (body: Body): Piece[][] =>
  body.kind === 'raw'
    ? [...(body.caption ? [body.caption] : []), ...(body.cells?.flat() ?? [])].sort(
        (a, b) => a[0].s - b[0].s,
      )
    : [];

/**
 * Throws unless each part of a float (P29a) tiles its own stretch of the block's text, a `pre`,
 * its words, a `post`, and the parts are in the block, one after another, never overlapping.
 */
function assertPartsTile(body: Body, at: number) {
  let q = 0;
  for (const part of floatParts(body)) {
    if (part[0]?.k !== 'pre' || part[part.length - 1].k !== 'post')
      throw new Error(`float part at ${at}+${part[0]?.s} is not pre, words, post`);
    if (part[0].s < q) throw new Error(`float parts overlap at ${at}+${part[0].s}`);
    q = part[0].s;
    for (const n of part) {
      if (n.s !== q || n.e < n.s) throw new Error(`float part piece gap at ${at}+${q}`);
      q = n.e;
      assertNoteTiles(n, at);
    }
  }
  if (q > body.text.length) throw new Error(`float parts end at ${at}+${q}, past the block`);
}

/** The words of a block's title, authors and keywords that are read (P20a), in order. */
const fieldParts = (body: Body): Piece[][] =>
  body.kind === 'raw' ? (body.front ?? []).flatMap((f) => (f.pieces ? [f.pieces] : [])) : [];

/**
 * Throws unless each field of a block's front matter (P20a) is in the block, after the one before
 * it, and its words, where they are read, tile the inside of its command's braces: a `pre` (`{`),
 * its words, a `post` (`}`).
 */
function assertFieldsTile(body: Body, at: number) {
  if (body.kind !== 'raw' || !body.front) return;
  let q = 0;
  for (const f of body.front) {
    if (f.s < q || f.e <= f.s || f.e > body.text.length)
      throw new Error(`front matter field at ${at}+${f.s} is out of place`);
    q = f.e;
    const pieces = f.pieces;
    if (!pieces) continue;
    const pre = pieces[0];
    const post = pieces[pieces.length - 1];
    if (pre.k !== 'pre' || body.text.slice(pre.s, pre.e) !== '{' || pre.s <= f.s)
      throw new Error(`field at ${at}+${f.s} does not start with its brace`);
    if (post.k !== 'post' || body.text.slice(post.s, post.e) !== '}' || post.e > f.e)
      throw new Error(`field at ${at}+${f.s} does not end with its brace`);
    let p = pre.s;
    for (const n of pieces) {
      if (n.s !== p || n.e < n.s) throw new Error(`field piece gap at ${at}+${p}`);
      p = n.e;
      assertNoteTiles(n, at);
    }
  }
}

/** Throws unless a footnote's note (P27) tiles its atom: a `pre`, its words, a `post`. */
function assertNoteTiles(piece: Piece, at: number) {
  const note = piece.note;
  if (!note) return;
  if (note[0]?.k !== 'pre' || note[note.length - 1].k !== 'post')
    throw new Error(`note at ${at}+${piece.s} is not pre, words, post`);
  let q = piece.s;
  for (const n of note) {
    if (n.s !== q || n.e < n.s) throw new Error(`note piece gap at ${at}+${q}`);
    q = n.e;
    assertNoteTiles(n, at);
  }
  if (q !== piece.e) throw new Error(`note ends at ${at}+${q}, its atom at ${at}+${piece.e}`);
}

/** Throws unless every source character belongs to exactly one piece of exactly one block. */
export function assertLossless(p: Parsed) {
  assertNoSplitPair(p);
  let at = 0;
  for (const b of p.blocks) {
    if (b.start !== at) throw new Error(`block gap at ${at}`);
    if (!b.body.text.length) throw new Error(`empty block at ${at}`);
    if (p.src.slice(at, at + b.body.text.length) !== b.body.text) throw new Error(`text at ${at}`);
    const tbs = textblocks(b.body);
    if (tbs.length) {
      let q = 0;
      for (const piece of tbs.flat()) {
        if (piece.s !== q || piece.e < piece.s) throw new Error(`piece gap at ${at}+${q}`);
        q = piece.e;
        assertNoteTiles(piece, at);
      }
      if (q !== b.body.text.length) throw new Error(`pieces end at ${at}+${q}`);
    }
    assertPartsTile(b.body, at);
    assertFieldsTile(b.body, at);
    at += b.body.text.length;
  }
  if (at !== p.src.length) throw new Error(`blocks end at ${at} of ${p.src.length}`);
}
