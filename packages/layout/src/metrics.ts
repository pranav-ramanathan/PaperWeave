// Metrics: how wide text is, for the line breaker (DESIGN 4.2, "Metrics"). Pure: no DOM, so the
// same code runs in a worker. One interface, two providers:
//
//   a. `TableMetrics`, here: tables made from the `.tfm` files TeX itself used (pdfLaTeX). Widths,
//      kerns and ligatures come out the way TeX's main loop computes them, so a word has the
//      width TeX gives it.
//   b. the browser's own measurement of a loaded font, cached per word (XeLaTeX and LuaLaTeX,
//      whose fonts are OpenType): `apps/web/lib/pages/measure.ts`. It needs a canvas, so it lives
//      in the web app and implements `MetricsProvider` from here.
//
// All lengths are TeX points, as TeX prints them; callers that want PDF points multiply by 72/72.27.

/** A font as the paper names it (`cmr10`, `ptmr7t`) at a size in points (TeX's `at` size). */
export type FontRef = { name: string; size: number };

/** TeX's glue between words in a font: `\fontdimen2` to `4` and `7`, at the font's size. */
export type SpaceGlue = { width: number; stretch: number; shrink: number; extra: number };

export interface MetricsProvider {
  /** True if this provider can measure the font; `width` and `space` throw for a font it lacks. */
  has(font: FontRef): boolean;
  /** Width of a run of text in one font, with the font's ligatures and kerns applied. */
  width(text: string, font: FontRef): number;
  /** The interword glue of the font. */
  space(font: FontRef): SpaceGlue;
  /**
   * TeX's italic correction after `text` set in `font` (what `\/` adds): that of its last
   * character as TeX sets it, a ligature's if it ends in one. 0 where the font gives none.
   * Optional: a provider without it adds none.
   */
  italic?(text: string, font: FontRef): number;
}

// ---------------------------------------------------------------- Tables from .tfm

/**
 * What the font service makes of one `.tfm` (`tftopl`): a few kilobytes of JSON. Lengths are
 * fractions of the design size, as in the file (multiply by the font's size). `lig` and `krn` are
 * keyed `"left,right"` by character code: a `lig` entry replaces the pair by one character, a
 * `krn` entry puts that much space between them. The first entry TeX's ligature program has for
 * a pair is the only one kept.
 */
export type FontTable = {
  name: string;
  design: number; // design size in points
  fontdimen: { space: number; stretch: number; shrink: number; extraspace: number } & Record<
    string,
    number
  >;
  chars: Record<string, number[]>; // [width] or [width, italic correction]
  lig: Record<string, number>;
  krn: Record<string, number>;
};

/** Maps a Unicode character to the code the font has it at. `-1` if the font has none. */
export type Encoding = (ch: string) => number;

const OT1_SPECIAL: Record<string, number> = {
  '“': 0o134, // “
  '”': 0o42, // ”
  '‘': 0o140, // ‘
  '’': 0o47, // ’
  '–': 0o173, // –
  '—': 0o174, // —
  ﬀ: 0o13, // ff
  ﬁ: 0o14, // fi
  ﬂ: 0o15, // fl
  ﬃ: 0o16, // ffi
  ﬄ: 0o17, // ffl
};

/** OT1, which is also the layout of `ptmr7t`: ASCII where TeX's fonts have it, plus the specials. */
export const ot1: Encoding = (ch) => {
  const special = OT1_SPECIAL[ch];
  if (special !== undefined) return special;
  const c = ch.codePointAt(0)!;
  return c < 128 ? c : -1;
};

const pair = (a: number, b: number) => a * 256 + b;

class Face {
  readonly width = new Map<number, number>();
  readonly italic = new Map<number, number>();
  readonly lig = new Map<number, number>();
  readonly krn = new Map<number, number>();
  /** Stand-in for a character the font lacks: the width of `x`, like the probe. */
  readonly fallback: number;
  readonly table: FontTable;
  constructor(table: FontTable) {
    this.table = table;
    for (const [c, v] of Object.entries(table.chars)) {
      this.width.set(Number(c), v[0]);
      if (v[1]) this.italic.set(Number(c), v[1]);
    }
    for (const [k, v] of Object.entries(table.lig)) this.lig.set(pairKey(k), v);
    for (const [k, v] of Object.entries(table.krn)) this.krn.set(pairKey(k), v);
    this.fallback = this.width.get(0x78) ?? 0.5;
  }
}
const pairKey = (k: string) => {
  const [a, b] = k.split(',').map(Number);
  return pair(a!, b!);
};

/** The `.tfm` provider. Give it the tables of the fonts a paper uses, keyed by their TeX name. */
export class TableMetrics implements MetricsProvider {
  private readonly faces = new Map<string, Face>();

  private readonly encoding: Encoding;

  constructor(tables: Iterable<FontTable>, encoding: Encoding = ot1) {
    this.encoding = encoding;
    for (const t of tables) this.faces.set(t.name, new Face(t));
  }

  has(font: FontRef): boolean {
    return this.faces.has(font.name);
  }

  private face(font: FontRef): Face {
    const f = this.faces.get(font.name);
    if (!f) throw new Error(`no metrics table for font ${font.name}`);
    return f;
  }

  /** TeX's main loop for one word: the ligature program first (`fi` becomes one character, and
   * that may ligate again, `ff` + `i`), else a kern, else nothing; then the character's width. */
  width(text: string, font: FontRef): number {
    return this.set(text, font).width * font.size;
  }

  italic(text: string, font: FontRef): number {
    const f = this.face(font);
    const { last } = this.set(text, font);
    return last < 0 ? 0 : (f.italic.get(last) ?? 0) * font.size;
  }

  /** A word as TeX's main loop sets it: its width in design units, and the code of the last
   * character it ends in (after ligatures; -1 if none, or one the font lacks). */
  private set(text: string, font: FontRef): { width: number; last: number } {
    const f = this.face(font);
    const codes: number[] = [];
    for (const ch of text) {
      const c = this.encoding(ch);
      codes.push(f.width.has(c) ? c : -1); // -1: the font lacks it
    }
    let w = 0;
    let last = -1;
    for (let i = 0; i < codes.length; i++) {
      let c = codes[i]!;
      if (c < 0) {
        w += f.fallback;
        last = -1;
        continue;
      }
      for (let next = codes[i + 1]; next !== undefined && next >= 0; next = codes[i + 1]) {
        const l = f.lig.get(pair(c, next));
        if (l === undefined) break;
        c = l;
        i++;
      }
      w += f.width.get(c) ?? f.fallback;
      last = c;
      const next = codes[i + 1];
      if (next !== undefined && next >= 0) w += f.krn.get(pair(c, next)) ?? 0;
    }
    return { width: w, last };
  }

  space(font: FontRef): SpaceGlue {
    const d = this.face(font).table.fontdimen;
    const s = font.size;
    return {
      width: d.space * s,
      stretch: d.stretch * s,
      shrink: d.shrink * s,
      extra: d.extraspace * s,
    };
  }
}
