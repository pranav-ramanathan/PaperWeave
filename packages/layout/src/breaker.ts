// The line breaker (DESIGN 4.2, "The line breaker"; decision D1). Pure, no DOM: a paragraph as
// boxes, glue and penalties (`items.ts`) goes in, the lines come out. Two policies behind one
// call, until gate G1 decides between them:
//
//  - `tex`: Knuth and Plass's total-fit algorithm as TeX's `line_break` runs it (tex.web parts 38
//    and 39): a first pass at `\pretolerance` without the patterns' hyphenation points, a second
//    at `\tolerance` with them, and a third with `\emergencystretch` added to every line's
//    stretch; TeX's integer badness, its four fitness classes, `\adjdemerits`,
//    `\doublehyphendemerits` and `\finalhyphendemerits`; and, in the last pass, the one overfull
//    line TeX accepts when nothing else is left. Same parameters, same metrics, same items: the
//    same lines as TeX, which is what makes "instant, then corrected" mostly invisible (4.5).
//  - `first-fit`: what a browser does. Each line takes as much as fits at the natural width
//    (no shrinking), breaking at the last place that fits. Kept as the baseline and the
//    fallback the design asks for.
//
// Frozen lines. While keys arrive in a paragraph, the lines above the caret's line must not
// move (total-fit would otherwise reshuffle them for a word typed lower down). The caller passes
// the breaks that end those lines; they are kept as they are, and only the rest is broken, from
// a start that remembers the last frozen line's fitness and hyphen so the demerits carry on.
//
// Units: whatever the items and the width share. `items.ts` gives TeX points; badness is worked
// out in TeX's scaled points (65536 to the point) with TeX's own integer formula, so lines on the
// edge of a fitness class or of the tolerance fall the way TeX's do.

import { INF_PENALTY, type Item } from './types.ts';

export type BreakPolicy = 'tex' | 'first-fit';

/** TeX's parameters for breaking paragraphs into lines, as the prelude prints them. */
export type BreakParams = {
  tolerance: number;
  /** Negative: no first pass. */
  pretolerance: number;
  linepenalty: number;
  adjdemerits: number;
  doublehyphendemerits: number;
  finalhyphendemerits: number;
  emergencystretch: number;
};

/** LaTeX's values (latex.ltx), for a paper whose prelude has not been read yet. */
export const LATEX_BREAK_PARAMS: BreakParams = {
  tolerance: 200,
  pretolerance: 100,
  linepenalty: 10,
  adjdemerits: 10000,
  doublehyphendemerits: 10000,
  finalhyphendemerits: 5000,
  emergencystretch: 0,
};

export type BreakOptions = {
  policy?: BreakPolicy; // default 'tex'
  params?: Partial<BreakParams>;
  /**
   * Item indices of the breaks ending the lines to keep, in order (the lines above the caret).
   * `breaksAtOffsets` finds them from the line ends of an earlier result. A break that is not
   * a legal one here ends the frozen run: the lines before it stay frozen.
   */
  frozen?: readonly number[];
};

export type Line = {
  /** Index of the line's first item and of the break that ends it (glue or penalty). */
  start: number;
  end: number;
  /** TeX's glue set ratio: the share of the line's stretch (>0) or shrink (<0) used. Spaces
   * are set at `width + ratio * stretch` (or `* shrink`); 0 on a last line. At most 1 in shrink. */
  ratio: number;
  /** Natural width of the line. */
  natural: number;
  /** The line ends in a hyphenation: a hyphen is drawn that is not in the text. */
  hyphen: boolean;
  /** The line ends at a flagged penalty (a hyphenation, or after a hyphen the author typed). */
  flagged: boolean;
  /** Source offset where the line ends (the `to` of its last box), if the boxes carry offsets. */
  to?: number;
  /** TeX's badness of the line, 0 to 10000 (10001: overfull). */
  badness: number;
};

export type BreakResult = {
  lines: Line[];
  /** Which pass found the breaks: TeX's three, or first-fit. */
  pass: 'first' | 'second' | 'emergency' | 'first-fit';
  /** How many of the lines were kept frozen. */
  frozen: number;
  /** Lines wider than the column even at full shrink. */
  overfull: number;
  /** Total demerits of the chosen breaks (tex only; after the frozen lines). */
  demerits: number;
};

const SP = 65536;
const INF_BAD = 10000;
const AWFUL_BAD = Number.MAX_SAFE_INTEGER;
const VERY_LOOSE = 0;
const LOOSE = 1;
const DECENT = 2;
const TIGHT = 3;

/** TeX's badness of stretching or shrinking by `t` given `s` available, in scaled points
 * (tex.web section 108): about 100 (t/s)^3, in integers, capped at 10000. */
export function badness(t: number, s: number): number {
  if (t === 0) return 0;
  if (s <= 0) return INF_BAD;
  let r: number;
  if (t <= 7230584) r = Math.floor((t * 297) / s);
  else if (s >= 1663497) r = Math.floor(t / Math.floor(s / 297));
  else r = t;
  if (r > 1290) return INF_BAD;
  return Math.floor((r * r * r + 0o400000) / 0o1000000);
}

/** Running totals before each item: natural width, finite stretch, infinite stretch, shrink. */
type Sums = { w: Float64Array; y: Float64Array; f: Float64Array; z: Float64Array };

function sums(items: readonly Item[]): Sums {
  const n = items.length;
  const s = {
    w: new Float64Array(n + 1),
    y: new Float64Array(n + 1),
    f: new Float64Array(n + 1),
    z: new Float64Array(n + 1),
  };
  for (let i = 0; i < n; i++) {
    const it = items[i]!;
    let w = 0;
    let y = 0;
    let f = 0;
    let z = 0;
    if (it.kind === 'box') w = it.width;
    else if (it.kind === 'glue') {
      w = it.width;
      if (it.stretch === Infinity) f = 1;
      else y = it.stretch;
      z = it.shrink;
    }
    s.w[i + 1] = s.w[i]! + w;
    s.y[i + 1] = s.y[i]! + y;
    s.f[i + 1] = s.f[i]! + f;
    s.z[i + 1] = s.z[i]! + z;
  }
  return s;
}

/** Where the line after a break at `i` starts: glue and penalties after a break are dropped. */
function nextStart(items: readonly Item[], i: number): number {
  let j = i + 1;
  while (j < items.length && items[j]!.kind !== 'box') j++;
  return j;
}

/** A break at `i` is legal: glue right after a box, or a penalty below 10000. */
function legal(items: readonly Item[], i: number, hyphenate: boolean): boolean {
  const it = items[i]!;
  if (it.kind === 'glue') return i > 0 && items[i - 1]!.kind === 'box';
  if (it.kind === 'penalty') return it.penalty < INF_PENALTY && (hyphenate || !it.auto);
  return false;
}

type Fit = { b: number; fit: number; shortfall: number };

/** Badness and fitness class of a line from `start` to a break at `i` (tex.web 851 to 853). */
function judge(
  items: readonly Item[],
  s: Sums,
  start: number,
  i: number,
  width: number,
  background: number,
): Fit {
  const it = items[i]!;
  const natural = s.w[i]! - s.w[start]! + (it.kind === 'penalty' ? it.width : 0);
  const shortfall = Math.round((width - natural) * SP);
  if (shortfall > 0) {
    if (s.f[i]! - s.f[start]! > 0) return { b: 0, fit: DECENT, shortfall };
    const stretch = Math.round((s.y[i]! - s.y[start]! + background) * SP);
    if (shortfall > 7230584 && stretch < 1663497) return { b: INF_BAD, fit: VERY_LOOSE, shortfall };
    const b = badness(shortfall, stretch);
    return { b, fit: b > 12 ? (b > 99 ? VERY_LOOSE : LOOSE) : DECENT, shortfall };
  }
  const shrink = Math.round((s.z[i]! - s.z[start]!) * SP);
  const b = -shortfall > shrink ? INF_BAD + 1 : badness(-shortfall, shrink);
  return { b, fit: b > 12 ? TIGHT : DECENT, shortfall };
}

type Node = {
  pos: number; // the break, -1 for the paragraph's start
  start: number; // first item of the line after it
  fit: number;
  hyph: boolean;
  total: number;
  prev: Node | null;
};

type Pass = { threshold: number; hyphenate: boolean; background: number; final: boolean };

/** One of TeX's passes over the paragraph; the last break's node, or null if none is feasible. */
function pass(
  items: readonly Item[],
  s: Sums,
  width: number,
  p: BreakParams,
  run: Pass,
  from: Node,
): Node | null {
  const n = items.length;
  let active: Node[] = [from];
  const minimal = [AWFUL_BAD, AWFUL_BAD, AWFUL_BAD, AWFUL_BAD];
  const best: (Node | null)[] = [null, null, null, null];

  for (let i = from.pos + 1; i < n && active.length > 0; i++) {
    if (!legal(items, i, run.hyphenate)) continue;
    const it = items[i]!;
    let pi = it.kind === 'penalty' ? it.penalty : 0;
    if (pi <= -INF_PENALTY) pi = -INF_PENALTY;
    const forced = pi === -INF_PENALTY;
    const flagged = it.kind === 'penalty' && it.flagged;
    const last = i === n - 1;

    let minimum = AWFUL_BAD;
    const kept: Node[] = [];
    for (let k = 0; k < active.length; k++) {
      const a = active[k]!;
      const start = Math.min(a.start, i);
      const { b, fit } = judge(items, s, start, i, width, run.background);
      let artificial = false;
      let stays = true;
      if (b > INF_BAD || forced) {
        // tex.web 854: the only node left, in the last pass, with nothing better: take it.
        if (run.final && minimum === AWFUL_BAD && k === active.length - 1 && kept.length === 0)
          artificial = true;
        else if (b > run.threshold) continue; // deactivate
        stays = false;
      } else if (b > run.threshold) {
        kept.push(a);
        continue;
      }
      let d = 0;
      if (!artificial) {
        d = p.linepenalty + b;
        d = Math.abs(d) >= 10000 ? 100000000 : d * d;
        if (pi > 0) d += pi * pi;
        else if (pi < 0 && pi > -INF_PENALTY) d -= pi * pi;
        if (flagged && a.hyph) d += last ? p.finalhyphendemerits : p.doublehyphendemerits;
        if (Math.abs(fit - a.fit) > 1) d += p.adjdemerits;
      }
      const total = a.total + d;
      if (total <= minimal[fit]!) {
        minimal[fit] = total;
        best[fit] = a;
      }
      if (total < minimum) minimum = total;
      if (stays) kept.push(a);
    }
    if (minimum < AWFUL_BAD) {
      const limit = minimum + Math.abs(p.adjdemerits);
      const start = nextStart(items, i);
      for (let fit = VERY_LOOSE; fit <= TIGHT; fit++) {
        if (minimal[fit]! <= limit)
          kept.push({ pos: i, start, fit, hyph: flagged, total: minimal[fit]!, prev: best[fit]! });
        minimal[fit] = AWFUL_BAD;
        best[fit] = null;
      }
    }
    active = kept;
  }
  let chosen: Node | null = null;
  for (const a of active) if (a.pos === n - 1 && (!chosen || a.total < chosen.total)) chosen = a;
  return chosen;
}

function lineOf(items: readonly Item[], s: Sums, start: number, end: number, width: number): Line {
  const it = items[end]!;
  const penalty = it.kind === 'penalty';
  const natural = s.w[end]! - s.w[start]! + (penalty ? it.width : 0);
  const short = width - natural;
  const stretch = s.y[end]! - s.y[start]!;
  const shrink = s.z[end]! - s.z[start]!;
  let ratio = 0;
  if (short > 0 && s.f[end]! - s.f[start]! === 0 && stretch > 0) ratio = short / stretch;
  else if (short < 0 && shrink > 0) ratio = Math.max(-1, short / shrink);
  let to: number | undefined;
  for (let j = end - 1; j >= start; j--) {
    const b = items[j]!;
    if (b.kind === 'box') {
      to = b.to;
      break;
    }
  }
  return {
    start,
    end,
    ratio,
    natural,
    hyphen: penalty && it.flagged && it.width > 0,
    flagged: penalty && it.flagged,
    ...(to === undefined ? {} : { to }),
    badness: judge(items, s, start, end, width, 0).b,
  };
}

/** Item indices of the breaks that end at the given source offsets (line `to`s of an earlier
 * result), as far as they are found in order: the `frozen` option for the same paragraph after
 * an edit below them. */
export function breaksAtOffsets(items: readonly Item[], ends: readonly number[]): number[] {
  const out: number[] = [];
  let i = 0;
  for (const end of ends) {
    let found = -1;
    for (; i < items.length; i++) {
      const it = items[i]!;
      if (it.kind === 'box' && it.to === end) {
        // The break is the first legal place after the box (a penalty, or the glue).
        for (let j = i + 1; j < items.length && items[j]!.kind !== 'box'; j++)
          if (legal(items, j, true)) {
            found = j;
            break;
          }
        if (found >= 0) break;
      }
    }
    if (found < 0 || found >= items.length - 1) break;
    out.push(found);
    i = found + 1;
  }
  return out;
}

/** Break a paragraph's items into lines of `width`. */
export function breakParagraph(
  items: readonly Item[],
  width: number,
  options: BreakOptions = {},
): BreakResult {
  const p = { ...LATEX_BREAK_PARAMS, ...options.params };
  const s = sums(items);
  const n = items.length;

  // The frozen lines, as long as their breaks are legal and in order.
  const lines: Line[] = [];
  let from: Node = { pos: -1, start: 0, fit: DECENT, hyph: false, total: 0, prev: null };
  for (const b of options.frozen ?? []) {
    if (b <= from.pos || b < from.start || b >= n - 1 || !legal(items, b, true)) break;
    const line = lineOf(items, s, from.start, b, width);
    lines.push(line);
    from = {
      pos: b,
      start: nextStart(items, b),
      fit: judge(items, s, from.start, b, width, 0).fit,
      hyph: line.flagged,
      total: 0,
      prev: null,
    };
  }
  const frozen = lines.length;
  const done = (pass: BreakResult['pass'], demerits: number): BreakResult => ({
    lines,
    pass,
    frozen,
    overfull: lines.filter((l) => l.badness > INF_BAD).length,
    demerits,
  });

  if (options.policy === 'first-fit') {
    let start = from.start;
    let fit = -1;
    for (let i = from.pos + 1; i < n; i++) {
      if (i < start || !legal(items, i, true)) continue;
      const it = items[i]!;
      const forced = it.kind === 'penalty' && it.penalty <= -INF_PENALTY;
      const natural = s.w[i]! - s.w[start]! + (it.kind === 'penalty' ? it.width : 0);
      if (natural <= width + 1e-9) {
        fit = i;
        if (!forced) continue;
      }
      const b = fit >= 0 ? fit : i; // nothing fitted: an overfull line, as a browser makes
      lines.push(lineOf(items, s, start, b, width));
      start = nextStart(items, b);
      fit = -1;
      if (b !== i) i--; // look at this break again from the new line
    }
    return done('first-fit', 0);
  }

  const runs: [BreakResult['pass'], Pass][] = [];
  const emergency = p.emergencystretch > 0;
  if (p.pretolerance >= 0)
    runs.push([
      'first',
      { threshold: p.pretolerance, hyphenate: false, background: 0, final: false },
    ]);
  runs.push([
    'second',
    { threshold: p.tolerance, hyphenate: true, background: 0, final: !emergency },
  ]);
  if (emergency)
    runs.push([
      'emergency',
      { threshold: p.tolerance, hyphenate: true, background: p.emergencystretch, final: true },
    ]);

  for (const [name, run] of runs) {
    const end = pass(items, s, width, p, run, from);
    if (!end) continue;
    const found: Node[] = [];
    for (let a: Node | null = end; a && a !== from; a = a.prev) found.push(a);
    let start = from.start;
    for (const a of found.reverse()) {
      lines.push(lineOf(items, s, start, a.pos, width));
      start = a.start;
    }
    return done(name, end.total);
  }
  // The last pass always ends with a break (tex.web 854), so this is only reached for items
  // without the final forced break.
  throw new Error('breakParagraph: the items must end with a forced break');
}
