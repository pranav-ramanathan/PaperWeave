// Pages, settling (DESIGN 4.5, step 1, "Carry"): find each block of a build's line map in the
// text as it is now. A block is carried only where that is certain, and a block that is carried is
// pinned to TeX's lines; every other block stays live (the page's own breaker sets it).
//
// Certain means: the block's printed text now hashes to the hash the build gave it, and no other
// block makes that ambiguous. Blocks are matched by hash, in order, and only where the map and the
// text have as many blocks with that hash as each other: of two identical paragraphs, one deleted,
// the one that is left could be either, and either way its lines would be the same text set the
// same way, so nothing is lost by pairing in order only when the counts agree, and nothing is
// guessed when they do not.
//
// The block's span is found here exactly as the worker found it (`units` in
// packages/latex/src/linemap.ts): from its first printed unit to its last. A span found otherwise
// would hash differently, and the block would only not be pinned: never pinned wrongly.
//
// Pure: no DOM, no editor. view.ts gives the text blocks as the bridge's model has them.
import type { BlockLines, LineMap, Piece } from '@paperweave/latex';
import { blockHash } from '@paperweave/latex';
// Not in the package's index; the spelling the line map compares the PDF and the source in.
import { canon } from '../../../../packages/latex/src/linemap.ts';

/** How many places a piece takes in the editor's text block (as `width` in the bridge). */
const shown = (p: Piece) =>
  p.k === 'text' ? p.e - p.s : p.k === 'ws' || p.k === 'esc' || p.k === 'atom' ? 1 : 0;

/**
 * Where a text block prints, as source offsets: from its first printed unit to the end of its
 * last, as linemap.ts's `units` reads the pieces (`text` is the block's body text, `start` where
 * it begins in the file). Null where the worker would make no block of it: nothing printed. A
 * block with fewer than two letters (`\verb|...|` alone) has a span: the worker records it, with no
 * lines, so that it is known as built.
 */
export function printedSpan(
  text: string,
  pieces: readonly Piece[],
  start: number,
): { from: number; to: number } | null {
  let from = -1;
  let to = -1;
  const unit = (_c: string, s: number, e: number) => {
    if (from < 0) from = s;
    to = e;
  };
  for (const q of pieces) {
    if (q.k === 'atom' || q.k === 'pre') {
      if (q.k === 'atom' || /\\/.test(text.slice(q.s, q.e))) unit('', q.s, q.e);
    } else if (q.k === 'esc') {
      for (const ch of canon(q.ch ?? '')) unit(ch, q.s, q.e);
    } else if (q.k === 'text') {
      for (let i = q.s; i < q.e; i++) {
        if (text[i] === '~') continue;
        for (const ch of canon(text[i])) unit(ch, i, i + 1);
      }
    }
  }
  if (from < 0) return null;
  return { from: start + from, to: start + to };
}

/** The offset in a text block's editor content of a source offset `rel` of its body text. */
export function contentOffset(pieces: readonly Piece[], rel: number): number {
  let d = 0;
  for (const p of pieces) {
    if (rel < p.e) return d + (p.k === 'text' ? Math.max(0, rel - p.s) : 0);
    d += shown(p);
  }
  return d;
}

/** A text block of the text as it is now: what carrying needs of it. */
export type Here<T> = {
  /** The editor's node for it (the caller's handle; compared by identity). */
  node: T;
  /** Its body text and pieces, and where the body starts in the file. */
  text: string;
  pieces: readonly Piece[];
  start: number;
};

/** A line end of a pinned block, in its editor content: where the next line starts. */
export type End = { to: number; hyphen: boolean; citation?: true };

/** A block of the map carried to the text as it is now. */
export type Carried<T> = { node: T; block: BlockLines; ends: End[]; from: number };

export type HereHeading<T> = { node: T; from: number; hash: string };

/**
 * The blocks of a line map that can be pinned in the text as it is now, with their line ends in
 * each text block's content. Only `exact` blocks of `file` (when given) are looked at.
 */
export function carry<T>(
  blocks: readonly BlockLines[],
  here: readonly Here<T>[],
  file?: string | null,
): Carried<T>[] {
  const out: Carried<T>[] = [];
  for (const { h, block, from } of matchBlocks(
    blocks,
    here,
    (b) => b.confidence === 'exact' && b.lines.length > 0,
    file,
  )) {
    const ends = endsOf(block, from - block.from, h);
    if (ends) out.push({ node: h.node, block, ends, from });
  }
  return out;
}

/** Pair unchanged blocks by source hash, in order when the count on both sides agrees. */
export function matchBlocks<T>(
  blocks: readonly BlockLines[],
  here: readonly Here<T>[],
  include: (block: BlockLines) => boolean,
  file?: string | null,
): { h: Here<T>; block: BlockLines; from: number }[] {
  const want = new Map<string, BlockLines[]>();
  for (const b of blocks) {
    if (!include(b)) continue;
    if (file && b.file !== file) continue;
    const list = want.get(b.hash);
    if (list) list.push(b);
    else want.set(b.hash, [b]);
  }
  if (!want.size) return [];
  const have = new Map<string, { h: Here<T>; from: number }[]>();
  for (const h of here) {
    const span = printedSpan(h.text, h.pieces, h.start);
    if (!span) continue;
    const hash = blockHash(h.text.slice(span.from - h.start, span.to - h.start));
    if (!want.has(hash)) continue;
    const list = have.get(hash);
    if (list) list.push({ h, from: span.from });
    else have.set(hash, [{ h, from: span.from }]);
  }
  const out: { h: Here<T>; block: BlockLines; from: number }[] = [];
  for (const [hash, found] of have) {
    const built = want.get(hash)!;
    if (built.length !== found.length) continue;
    found.forEach(({ h, from }, i) => out.push({ h, block: built[i], from }));
  }
  return out;
}

/**
 * The text blocks the build saw as they are now: those whose printed text hashes to the hash of
 * a block of the map (of `file`, when given), whatever the map could prove of its lines. A block
 * edited since, or new, is not one of them.
 */
export function asBuilt<T>(
  blocks: readonly BlockLines[],
  here: readonly Here<T>[],
  file?: string | null,
): Set<T> {
  const hashes = new Set<string>();
  for (const b of blocks) if (!file || b.file === file) hashes.add(b.hash);
  const out = new Set<T>();
  for (const h of here) {
    const span = printedSpan(h.text, h.pieces, h.start);
    if (span && hashes.has(blockHash(h.text.slice(span.from - h.start, span.to - h.start))))
      out.add(h.node);
  }
  return out;
}

/** Recover unchanged headings when only the last good map is available. */
export function asBuiltHeadings<T>(
  records: LineMap['headings'],
  here: readonly HereHeading<T>[],
  carried: readonly Pick<Carried<unknown>, 'block' | 'from'>[],
  file: string | null,
): Set<T> | undefined {
  if (!file || !Array.isArray(records)) return;
  const built = records
    .filter(
      (h) =>
        h?.file === file &&
        typeof h.hash === 'string' &&
        Number.isSafeInteger(h.from) &&
        h.from >= 0,
    )
    .sort((a, b) => a.from - b.from);
  const counts = <R extends { hash: string }>(rows: readonly R[]) => {
    const count = new Map<string, number>();
    for (const { hash } of rows) count.set(hash, (count.get(hash) ?? 0) + 1);
    return count;
  };
  const seen = counts(built);
  const liveCount = counts(here);
  const live = new Map(here.map((h) => [h.hash, h]));
  const body = carried
    .filter((c) => c.block.file === file)
    .sort((a, b) => a.block.from - b.block.from);
  const out = new Set<T>();
  let right = 0;
  for (const heading of built) {
    if (seen.get(heading.hash) !== 1 || liveCount.get(heading.hash) !== 1) continue;
    const now = live.get(heading.hash)!;
    while (right < body.length && body[right].block.from < heading.from) right++;
    const before = body[right - 1];
    const after = body[right];
    if ((before && before.from >= now.from) || (after && after.from <= now.from)) continue;
    // An unchanged heading is still the same distance from at least one neighboring prose pin.
    const shift = now.from - heading.from;
    if ([before, after].some((c) => c && c.from - c.block.from === shift)) out.add(now.node);
  }
  return out;
}

/**
 * A block's line ends moved to where the block is now (`shift`), as offsets into its text block's
 * content: where each line but the last ends. Null if they are not strictly increasing inside the
 * block (a map this page cannot use).
 */
export function endsOf<T>(
  block: BlockLines,
  shift: number,
  h: Here<T>,
  lines: NonNullable<BlockLines['citationLines']> = block.lines,
): End[] | null {
  const ends: End[] = [];
  let last = 0;
  const size = contentOffset(h.pieces, h.text.length);
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    if (!Number.isFinite(line.next)) return null;
    const to = contentOffset(h.pieces, line.next! + shift - h.start);
    if (to <= last || to >= size) return null;
    ends.push({
      to,
      hyphen: line.hyphen,
      ...(line.how === 'inside-cite' ? { citation: true } : {}),
    });
    last = to;
  }
  return ends;
}
