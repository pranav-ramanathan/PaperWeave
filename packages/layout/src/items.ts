// A paragraph as boxes, glue and penalties (DESIGN 4.2, "The line breaker"): what the breaker in
// `breaker.ts` reads. Pure, no DOM. Lengths are TeX points, as `MetricsProvider` gives them; a
// caller with a column width in PDF points multiplies it by 72.27 / 72 before breaking.
//
// What TeX would make of the same words, rule by rule (the TeXbook, chapters 12 and 14, and
// tex.web parts 38 to 40):
//
//  - A word is a box as wide as TeX sets it: the font's ligatures and kerns, from `metrics`.
//  - The space after a word is the font's interword glue, changed by the space factor of the
//    word's last character (`\sfcode`): stretch times sf/1000, shrink times 1000/sf, and the
//    font's extra space added when sf is 2000 or more. A tie (`~`) cannot be broken and is a
//    plain space whatever came before it, as `\ ` is.
//  - A hyphen, en dash or em dash the author typed may end a line: an empty discretionary after
//    it, `\exhyphenpenalty`, tried in the first pass.
//  - In the second pass TeX hyphenates by the patterns. Only a word that follows a space is
//    tried (never the paragraph's first word), only its letters in one font, from its first
//    letter up to the first character that is not one, and not at all if the word also has a
//    typed hyphen. Each point is `\hyphenpenalty` with the hyphen's width, marked `auto`.
//  - Where `\emph{…}` or `\textit{…}` ends before upright type, LaTeX adds TeX's italic
//    correction (`\/`: a kern, the last italic letter's lean), unless the next character is a
//    `.` or a `,` (`\nocorrlist`; ltfntcmd's `\maybe@ic`). It is an explicit kern, so where a
//    space follows it TeX may break AT the kern, and not at the space after it (glue after an
//    explicit kern is no breakpoint): a line that ends after the emphasis leaves the kern out,
//    and one that goes on has it. That kern is a glue item of its width with no stretch or
//    shrink, before the space. Inside a word, or before a tie or the paragraph's end, the kern is
//    no breakpoint and is part of the box. The space after it is the upright font's, with the
//    space factor of the word's last character (a kern leaves the space factor alone).
//  - The end of the paragraph is `\penalty10000 \hskip\parfillskip` and a forced break.
//
// Widths across a cut. A word cut into pieces at its hyphenation points has piece widths that
// add up to the whole word as TeX sets it (each piece is "width up to here" minus "width up to
// the last cut"), so a word that is not broken costs exactly its own width. A broken word's first
// line ends with exactly the prefix and its hyphen; its next line starts with the rest of the
// whole word's width, which can differ from the suffix set alone by a ligature or kern across the
// cut (a few hundredths of a point; TeX reconstitutes it).

import type { Hyphenator } from './hyphenate.ts';
import type { FontRef, MetricsProvider, SpaceGlue } from './metrics.ts';
import { INF_PENALTY, type Item } from './types.ts';

/** A stretch of text in one font. */
export type TextRun = {
  text: string;
  font: FontRef;
  /** `\emph{…}` or `\textit{…}` ends after this run, before upright type: TeX's italic
   * correction follows it, unless the next character is in `\nocorrlist` (see `NOCORR`). */
  italic?: boolean;
};

/** LaTeX's `\nocorrlist`: before these, `\emph` and `\textit` add no italic correction. */
export const NOCORR = '.,';

/** One word of a paragraph: text between two spaces, perhaps in several fonts. */
export type WordInput = {
  runs: TextRun[];
  /** Source offsets of the word: its first character and just after its last. */
  from?: number;
  to?: number;
  /** The space after this word is a tie (`~`): no break there, and a plain space. */
  tie?: boolean;
};

/** `\sfcode` of the characters that change the space factor. Others are 1000; capitals 999. */
export type SfCodes = Readonly<Record<string, number>>;

/** LaTeX's `\nonfrenchspacing`, its default: wider space after a sentence. Closing brackets
 * and quotes are 0 (they leave the space factor alone). */
export const NONFRENCH_SPACING: SfCodes = {
  '.': 3000,
  '?': 3000,
  '!': 3000,
  ':': 2000,
  ';': 1500,
  ',': 1250,
  ')': 0,
  ']': 0,
  "'": 0,
  '’': 0,
  '”': 0,
};

/** LaTeX's `\frenchspacing` since 2020: every space the same, but each mark keeps a code of its
 * own just above 1000 (so `\@` can still tell them apart). Stretch grows by at most 0.6%. */
export const FRENCH_SPACING: SfCodes = {
  '.': 1006,
  '?': 1005,
  '!': 1004,
  ':': 1003,
  ';': 1002,
  ',': 1001,
  ')': 0,
  ']': 0,
  "'": 0,
  '’': 0,
  '”': 0,
};

/** Plain `\frenchspacing` (and LaTeX's before 2020, and IEEEtran's): every mark 1000. */
export const PLAIN_FRENCH_SPACING: SfCodes = {
  '.': 1000,
  '?': 1000,
  '!': 1000,
  ':': 1000,
  ';': 1000,
  ',': 1000,
  ')': 0,
  ']': 0,
  "'": 0,
  '’': 0,
  '”': 0,
};

/** The space codes a paper uses, from the `\sfcode` of `.` the prelude prints. */
export function sfcodesFor(periodSfcode: number): SfCodes {
  if (periodSfcode >= 2000) return NONFRENCH_SPACING;
  return periodSfcode > 1000 ? FRENCH_SPACING : PLAIN_FRENCH_SPACING;
}

export type ItemOptions = {
  metrics: MetricsProvider;
  /** `\parindent`: the first line starts with a box this wide. 0 or absent: `\noindent`. */
  indent?: number;
  /** Hyphenation points of a word (P13). Absent: no automatic hyphenation at all. */
  hyphenate?: Hyphenator;
  hyphenpenalty?: number; // \hyphenpenalty, 50
  exhyphenpenalty?: number; // \exhyphenpenalty, 50
  lefthyphenmin?: number; // \lefthyphenmin, 2
  righthyphenmin?: number; // \righthyphenmin, 3
  /** `\uchyph`: whether a word starting with a capital may be hyphenated. LaTeX: yes. */
  uchyph?: boolean;
  sfcodes?: SfCodes; // default NONFRENCH_SPACING
  /** The font in effect between words of different fonts (the paragraph's own). Absent: the
   * font of the word before the space. */
  body?: FontRef;
  /** The body font's interword glue as the paper set it, if it differs from the font's own:
   * IEEEtran, for one, sets `\fontdimen2` to 3.5 pt. From the prelude. */
  bodySpace?: SpaceGlue;
};

/** Characters after which the author's own line break may come (TeX's `\hyphenchar`, and the
 * dashes made of it). */
const DASH = /[-–—]/;
const LETTER = /\p{L}/u;
const UPPER = /\p{Lu}/u;

/** The space factor after a word, as TeX's main loop leaves it (tex.web section 1034). */
export function spaceFactor(text: string, sfcodes: SfCodes): number {
  let sf = 1000;
  for (const ch of text) {
    const code = sfcodes[ch] ?? (UPPER.test(ch) ? 999 : 1000);
    if (code === 1000) sf = 1000;
    else if (code < 1000) {
      if (code > 0) sf = code;
    } else sf = sf < 1000 ? 1000 : code;
  }
  return sf;
}

/** The interword glue after a word with space factor `sf` (tex.web section 1044). */
export function spaceGlue(g: SpaceGlue, sf: number): Item {
  if (sf === 1000) return { kind: 'glue', width: g.width, stretch: g.stretch, shrink: g.shrink };
  return {
    kind: 'glue',
    width: g.width + (sf >= 2000 ? g.extra : 0),
    stretch: (g.stretch * sf) / 1000,
    shrink: (g.shrink * 1000) / sf,
  };
}

const sameFont = (a: FontRef, b: FontRef) => a.name === b.name && a.size === b.size;

type Cut = { at: number; auto: boolean };

/** Where a word may be cut, in characters of its text. `hyphenatable` is false for the
 * paragraph's first word (TeX only tries a word that follows glue). */
function cutsOf(word: WordInput, text: string, o: Required<ItemOptions>, hyphenatable: boolean) {
  const cuts: Cut[] = [];
  const chars = [...text];
  // The author's own hyphens and dashes: a break after each one that has text on both sides.
  let k = 0;
  for (let i = 0; i < chars.length; i++) {
    k += chars[i]!.length;
    if (DASH.test(chars[i]!) && i > 0 && i < chars.length - 1 && !DASH.test(chars[i + 1]!))
      cuts.push({ at: k, auto: false });
  }
  if (cuts.length > 0 || !hyphenatable || !o.hyphenate) return cuts;

  // The patterns: letters from the first letter on, all in the first letter's run.
  let start = 0;
  for (; start < text.length; start++) {
    if (LETTER.test(text[start]!)) break;
  }
  if (start === text.length) return cuts;
  // Find the run that holds `start`, and how far into it.
  let run = 0;
  let inRun = start;
  while (run < word.runs.length && inRun >= word.runs[run]!.text.length) {
    inRun -= word.runs[run]!.text.length;
    run++;
  }
  const runText = word.runs[run]!.text;
  let end = inRun;
  while (end < runText.length && /[A-Za-z]/.test(runText[end]!)) end++;
  const letters = runText.slice(inRun, end);
  if (letters.length === 0 || (!o.uchyph && UPPER.test(letters[0]!))) return cuts;
  for (const p of hyphenated(o.hyphenate, letters, o.lefthyphenmin, o.righthyphenmin))
    cuts.push({ at: start + p, auto: true });
  return cuts;
}

// The words of a paragraph come back keystroke after keystroke, so their hyphenation points are
// kept per hyphenator (a paper's own \hyphenation list makes a hyphenator of its own).
const memo = new WeakMap<Hyphenator, Map<string, number[]>>();
const MEMO_WORDS = 20000;
function hyphenated(h: Hyphenator, word: string, left: number, right: number): number[] {
  let m = memo.get(h);
  if (!m) memo.set(h, (m = new Map()));
  const key = `${left},${right},${word}`;
  let points = m.get(key);
  if (!points) {
    if (m.size >= MEMO_WORDS) m.clear();
    m.set(key, (points = h(word, left, right)));
  }
  return points;
}

const DEFAULTS = {
  indent: 0,
  hyphenpenalty: 50,
  exhyphenpenalty: 50,
  lefthyphenmin: 2,
  righthyphenmin: 3,
  uchyph: true,
  sfcodes: NONFRENCH_SPACING,
};

/** The paragraph's words as items, ending in `\parfillskip` and the forced last break. */
export function paragraphItems(words: readonly WordInput[], options: ItemOptions): Item[] {
  const o = {
    ...DEFAULTS,
    hyphenate: undefined,
    body: undefined,
    bodySpace: undefined,
    ...options,
  } as Required<ItemOptions>;
  const m = o.metrics;
  const out: Item[] = [];
  if (o.indent > 0) out.push({ kind: 'box', width: o.indent });

  words.forEach((word, wi) => {
    const text = word.runs.map((r) => r.text).join('');
    if (text.length === 0) return;
    // The italic correction after each run that has one: the next character, in this word or
    // after it (a space, or the end of the paragraph), is not in \nocorrlist.
    const kerns = word.runs.map((r, ri) => {
      if (!r.italic || !m.italic) return 0;
      const next = word.runs[ri + 1]?.text[0] ?? '';
      return next && NOCORR.includes(next) ? 0 : m.italic(r.text, r.font);
    });
    // The one after the word, before a space that may break: an item of its own (see above).
    const last = word.runs.length - 1;
    const breakable = wi < words.length - 1 && !word.tie ? kerns[last]! : 0;
    if (breakable) kerns[last] = 0;
    // Width of the word up to character `at`, each run in its own font, with the italic
    // correction of every run that ends by then.
    const upTo = (at: number, extra = '') => {
      let w = 0;
      let n = 0;
      word.runs.forEach((r, ri) => {
        if (n >= at) return;
        const part = r.text.slice(0, at - n);
        const last = n + r.text.length >= at;
        w += m.width(last ? part + extra : part, r.font);
        n += r.text.length;
        if (n <= at) w += kerns[ri]!;
      });
      return w;
    };
    const offset = (at: number) =>
      word.from === undefined ? undefined : Math.min(word.from + at, word.to ?? Infinity);

    let prev = 0;
    let prevWidth = 0;
    for (const c of cutsOf(word, text, o, wi > 0)) {
      const w = upTo(c.at);
      out.push({
        kind: 'box',
        width: w - prevWidth,
        text: text.slice(prev, c.at),
        from: offset(prev),
        to: offset(c.at),
      });
      out.push({
        kind: 'penalty',
        width: c.auto ? upTo(c.at, '-') - w : 0,
        penalty: c.auto ? o.hyphenpenalty : o.exhyphenpenalty,
        flagged: true,
        ...(c.auto ? { auto: true } : {}),
      });
      prev = c.at;
      prevWidth = w;
    }
    out.push({
      kind: 'box',
      width: upTo(text.length) - prevWidth,
      text: text.slice(prev),
      from: offset(prev),
      to: word.to ?? offset(text.length),
    });

    if (breakable) out.push({ kind: 'glue', width: breakable, stretch: 0, shrink: 0 });
    if (wi === words.length - 1) return;
    const next = words[wi + 1]!;
    const before = word.runs.at(-1)!.font;
    const after = next.runs[0]?.font;
    const font = after && sameFont(after, before) ? before : (o.body ?? before);
    const glue = o.bodySpace && o.body && sameFont(font, o.body) ? o.bodySpace : m.space(font);
    if (word.tie) {
      out.push({ kind: 'penalty', width: 0, penalty: INF_PENALTY, flagged: false });
      out.push(spaceGlue(glue, 1000));
    } else out.push(spaceGlue(glue, spaceFactor(text, o.sfcodes)));
  });

  out.push({ kind: 'penalty', width: 0, penalty: INF_PENALTY, flagged: false });
  out.push({ kind: 'glue', width: 0, stretch: Infinity, shrink: 0 }); // \parfillskip
  out.push({ kind: 'penalty', width: 0, penalty: -INF_PENALTY, flagged: true });
  return out;
}
