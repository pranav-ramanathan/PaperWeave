// Hyphenation as TeX does it: Liang's pattern algorithm with TeX's English patterns, the built-in
// exception list, and the paper's own \hyphenation{...} words on top.
//
// What the line breaker gets is a list of offsets: `hyphenate('hyphenation')` is [2, 5, 6] for
// hy-phen-a-tion, meaning a hyphen may follow the 2nd, 5th and 6th letter. Offsets count letters, so
// the caller maps them back onto the text itself (ligatures, kerns and accents are its business).
//
// Rules taken from TeX (the TeXbook, Appendix H, and tex.web section 891 onward):
//  - only a word of letters is hyphenated; the caller cuts the run out of the line, and a word with
//    anything else in it gets no points here;
//  - a word of 63 letters or more is left alone (tex.web's hn limit);
//  - a break needs `left` letters before it and `right` after it, 2 and 3 by default
//    (\lefthyphenmin, \righthyphenmin as LaTeX's English leaves them); this holds for exceptions too;
//  - an exception word wins outright over the patterns, and a later \hyphenation of the same word
//    wins over an earlier one;
//  - case is folded, which is TeX's behaviour with the usual \lccode values; whether a capitalised
//    word may be hyphenated at all (\uchyph) is the caller's choice.

import { exceptions as texExceptions, patterns as texPatterns } from './patterns/en-us.ts';

/** TeX's \lefthyphenmin and \righthyphenmin defaults for English. */
export const DEFAULT_LEFT_MIN = 2;
export const DEFAULT_RIGHT_MIN = 3;
/** A word this long or longer is not hyphenated (tex.web: hn must stay below 64). */
const MAX_WORD = 63;

const LETTERS = /^[a-z]+$/;

export interface Hyphenator {
  /** Offsets, in letters from the start of the word, at which a hyphen may be put. */
  (word: string, left?: number, right?: number): number[];
}

export interface HyphenatorSource {
  /** Liang patterns, white-space separated, as TeX's \patterns lists them. */
  patterns: string;
  /** Exception words, white-space separated, with `-` at each allowed break. */
  exceptions: string;
}

const words = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** Parse one exception word (`ta-ble`) into its letters and break offsets, or null if it is not one. */
function parseException(entry: string): { word: string; points: number[] } | null {
  const lower = entry.toLowerCase();
  if (!/^[a-z](?:[a-z-]*[a-z])?$/.test(lower) || lower.includes('--')) return null;
  const points: number[] = [];
  let letters = 0;
  for (const ch of lower) {
    if (ch === '-') points.push(letters);
    else letters++;
  }
  return { word: lower.replaceAll('-', ''), points };
}

/**
 * The words of every `\hyphenation{...}` in a piece of TeX source, ready for `extraExceptions`.
 * Comments are dropped first. An entry TeX could not use as a plain word (a macro, an accent, a
 * digit) is skipped, as it would not apply to the letters we hyphenate.
 */
export function parseHyphenationCommands(tex: string): string[] {
  const body = tex.replace(/(^|[^\\])%.*$/gm, '$1');
  const found: string[] = [];
  for (const m of body.matchAll(/\\hyphenation\s*\{([^{}]*)\}/g)) {
    for (const entry of words(m[1] ?? '')) if (parseException(entry)) found.push(entry);
  }
  return found;
}

/**
 * Build a hyphenator from pattern and exception text. `extraExceptions` are the paper's own
 * \hyphenation words, in source order; they override the built-in exceptions and the patterns.
 */
export function createHyphenator(
  source: HyphenatorSource,
  extraExceptions: readonly string[] = [],
): Hyphenator {
  // Pattern `a1b2c` becomes key `abc` with weights [0, 1, 2, 0] (one more weight than letters).
  const table = new Map<string, number[]>();
  let longest = 0;
  for (const p of words(source.patterns)) {
    const letters = p.replace(/\d/g, '');
    const weights = new Array<number>(letters.length + 1).fill(0);
    let k = 0;
    for (const ch of p) {
      if (ch >= '0' && ch <= '9') weights[k] = Number(ch);
      else k++;
    }
    table.set(letters, weights);
    longest = Math.max(longest, letters.length);
  }

  const known = new Map<string, number[]>();
  for (const entry of [...words(source.exceptions), ...extraExceptions]) {
    const e = parseException(entry);
    if (e) known.set(e.word, e.points); // later wins, as in TeX
  }

  return (word, left = DEFAULT_LEFT_MIN, right = DEFAULT_RIGHT_MIN) => {
    const lower = word.toLowerCase();
    const n = lower.length;
    if (!LETTERS.test(lower) || n >= MAX_WORD || n < left + right) return [];

    let points = known.get(lower);
    if (!points) {
      // score[i] is the weight between letter i-1 and letter i of the word, i = 0..n; the word is
      // matched as `.word.` so that patterns anchored at either edge apply.
      const w = `.${lower}.`;
      const score = new Array<number>(n + 2).fill(0);
      for (let i = 0; i < w.length; i++) {
        const stop = Math.min(w.length, i + longest);
        for (let j = i + 1; j <= stop; j++) {
          const weights = table.get(w.slice(i, j));
          if (!weights) continue;
          for (let k = 0; k < weights.length; k++) {
            const wk = weights[k] as number;
            if (wk > (score[i + k] as number)) score[i + k] = wk;
          }
        }
      }
      // score[m + 1] sits after letter m of the word, because w has the leading `.`.
      points = [];
      for (let m = 1; m < n; m++) if ((score[m + 1] as number) % 2 === 1) points.push(m);
    }
    return points.filter((m) => m >= left && n - m >= right);
  };
}

/** TeX's English hyphenator with no paper exceptions. */
export const hyphenateEnglish: Hyphenator = createHyphenator({
  patterns: texPatterns,
  exceptions: texExceptions,
});

/** TeX's English hyphenator plus the paper's own `\hyphenation` words found in its source. */
export function hyphenatorForPaper(tex: string): Hyphenator {
  const own = parseHyphenationCommands(tex);
  return own.length === 0
    ? hyphenateEnglish
    : createHyphenator({ patterns: texPatterns, exceptions: texExceptions }, own);
}
