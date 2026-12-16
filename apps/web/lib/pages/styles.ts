// Pages: type from the paper's look (DESIGN 4.4, D4, D7). A pure map from a paper's learned look
// (packages/latex/src/look.ts, or a checked-in one) to the faces, sizes, spacing and rules the
// page is drawn with, written as CSS variables on the view's root. Nothing here names a class:
// the PDF's font names are read by shape (family, weight, slant, small capitals), the sizes are
// the look's own, and what the look does not measure (captions, lists, footnotes)
// is LaTeX's size table for the body's nominal size, marked as such in `from`.
import type { LookFrom, LookReason, PaperLook } from '@paperweave/latex';
import { listIndent } from './indent';
import type { TexBreaks } from './lines';
import { type LookNumbers, q } from './sheets';

/** Points to CSS pixels. */
const PX = 96 / 72;

// ---------------------------------------------------------------- fonts

/** The face a TeX or PDF font name is drawn in, and whether it is the font itself or a stand-in. */
export type Face = {
  /** CSS font-family list: the served font (D4), then its twin, then the app's serif. */
  family: string;
  weight: 400 | 700;
  style: 'normal' | 'italic';
  smallCaps: boolean;
  mono: boolean;
  /** False when the face is a metric twin or a fallback, so the page says "approximate fonts". */
  exact: boolean;
};

type Family = { css: string; exact: boolean; mono?: boolean };

const SERIF = 'var(--pw-font-serif), serif';
const stack = (...names: string[]) => `${names.map((n) => `"${n}"`).join(', ')}, ${SERIF}`;
/** A typewriter face's stack: in the app's monospace, not its serif, where none of it is had. */
const monoStack = (...names: string[]) =>
  `${names.map((n) => `"${n}"`).join(', ')}, var(--pw-font-mono), monospace`;

// The families of the fonts spike (docs/pages-spike-fonts.md): Latin Modern for itself and for
// Computer Modern, TeX Gyre Termes for Times, and so on. The first name is the one the font
// service serves with TeX's metrics; the others are what a machine may have meanwhile.
const LM = stack('PW Latin Modern', 'Latin Modern Roman', 'LM Roman 10', 'CMU Serif');
const TERMES = stack('PW TeX Gyre Termes', 'TeX Gyre Termes', 'Nimbus Roman', 'Times New Roman');
const PAGELLA = stack('PW TeX Gyre Pagella', 'TeX Gyre Pagella', 'P052', 'Palatino Linotype');
const HEROS = stack('PW TeX Gyre Heros', 'TeX Gyre Heros', 'Nimbus Sans', 'Helvetica', 'Arial');
const CURSOR = monoStack('PW TeX Gyre Cursor', 'TeX Gyre Cursor', 'Nimbus Mono PS', 'Courier New');
const LIBERTINE = stack('PW Linux Libertine', 'Linux Libertine O', 'Libertinus Serif');
/**
 * The sans a paper's `\textsf` is set in beside its body (G1-F27): Computer Modern's (KaTeX's copy
 * of cmss, which the app serves) beside Latin Modern, Helvetica beside the PostScript families.
 */
const CM_SANS = '"KaTeX_SansSerif", "Latin Modern Sans", "CMU Sans Serif", sans-serif';
export const sansOf = (body: string) => (body === LM ? CM_SANS : HEROS);
/**
 * The small capitals a paper's `\textsc` is set in beside its body (F27-SMALLCAPS): Latin
 * Modern's (cmcsc10, served with TeX's widths) beside Latin Modern; none served beside the others,
 * whose small capitals are drawn from their capitals (nodes/command.ts).
 */
const LM_CAPS = '"PW Latin Modern Caps", "Latin Modern Roman Caps", "LM Roman Caps 10"';
export const capsOf = (body: string) => (body === LM ? LM_CAPS : null);

/** Family by the start of the PostScript name, after the subset tag and before weight and slant. */
const FAMILIES: [RegExp, Family][] = [
  [/^(?:LM|LatinModern)(?:Mono|Typewriter)/i, { css: LM, exact: true, mono: true }],
  [/^(?:LM|LatinModern)(?:Sans)/i, { css: LM, exact: true }],
  [/^(?:LM|LMRoman|LatinModern|CM)/i, { css: LM, exact: true }],
  [/^(?:NimbusRom|Times|TeXGyreTermes|NewTX|ntx|Termes|STIX)/i, { css: TERMES, exact: true }],
  [/^(?:NimbusSan|Helvetica|TeXGyreHeros|Arial)/i, { css: HEROS, exact: true }],
  [/^(?:NimbusMon|Courier|TeXGyreCursor)/i, { css: CURSOR, exact: true, mono: true }],
  [/^(?:URWPalladio|Palatino|TeXGyrePagella|Palladio)/i, { css: PAGELLA, exact: true }],
  [/^(?:LinLibertine|Libertine|LibertinusSerif)/i, { css: LIBERTINE, exact: true }],
];

/** The Computer Modern shape codes: `CMR10` roman, `CMBX12` bold, `CMTI10` italic, `CMCSC10` caps. */
const CM = /^(?:CM|LM)(?:R|BX|B|TI|SL|CSC|SS|SSBX|SSI|TT|TT?I?)\d*$/i;

/** A font name without its subset tag ("ABCDEF+") and any trailing size or style words. */
export function fontKey(name: string): string {
  return name.replace(/^[A-Z]{6}\+/, '').replace(/[\s_]/g, '');
}

/**
 * The EC fonts (Computer Modern in T1, `\usepackage[T1]{fontenc}`: `ecrm1095`) and their Type 1
 * form in CM-Super (`SFRM1095`, the name a PDF of such a paper has): Computer Modern's shapes, by
 * their two letters, as the Computer Modern name of the same shape and what that name does not
 * say (bold, slanted). Drawn in the same served Latin Modern faces as Computer Modern (G1-F18):
 * the EC fonts' widths are Computer Modern's (over the letters of a line, ecrm1000 is 0.02%
 * narrower than cmr10; ecrm1095, an 11 pt paper's, 0.6% narrower than cmr10 at 10.95 pt, as cmr12
 * is 2% narrower than the 10 pt face at 12 pt), and Latin Modern has the accented letters as
 * glyphs of their own. Before, a T1 paper was drawn in the app's serif, and said so.
 */
const EC_SHAPES: Record<string, [cm: string, bold?: boolean, italic?: boolean]> = {
  RM: ['CMR10'],
  BX: ['CMBX10'],
  TI: ['CMTI10'],
  SL: ['CMSL10'],
  CC: ['CMCSC10'],
  XC: ['CMCSC10', true],
  BI: ['CMBX10', false, true],
  BL: ['CMBX10', false, true],
  TT: ['CMTT10'],
  IT: ['CMTT10', false, true],
  ST: ['CMTT10', false, true],
  SS: ['CMSS10'],
  SX: ['CMSSBX10'],
  SI: ['CMSSI10'],
  SO: ['CMSSI10'],
};
const EC = /^(?:SF|EC)([A-Z]{2})\d{4}$/i;

/** The face for a PDF font name, as the look gives it ("CMBX12", "NimbusRomNo9L-Medi"). */
export function faceOf(name: string, bold = false, italic = false): Face {
  const key = fontKey(name);
  const ec = EC_SHAPES[EC.exec(key)?.[1]?.toUpperCase() ?? ''];
  if (ec) return faceOf(ec[0], bold || !!ec[1], italic || !!ec[2]);
  const [base = '', rest = ''] = key.split('-', 2);
  const code = base.replace(/\d+$/, '');
  const cm = /^CM/i.test(base) && CM.test(base);
  const style = rest.toLowerCase();
  // Computer Modern codes: BX bold extended, TI text italic, SL slanted, CSC small capitals.
  const cmBold = cm && /^(?:CM|LM)(?:BX|B|SSBX)/i.test(code);
  const cmItalic = cm && /^(?:CM|LM)(?:TI|SL|SSI|TTI)/i.test(code);
  const smallCaps = cm ? /CSC/i.test(code) : /smallcap|\bsc\b|[-]sc$/i.test(key);
  const isBold = bold || cmBold || /bold|medi|semibold|demi|heavy|black|\bbx\b/.test(style);
  const isItalic = italic || cmItalic || /ital|obli|slant|\bti\b/.test(style) || /Ital$/.test(base);
  const found = FAMILIES.find(([re]) => re.test(base));
  const mono = cm ? /TT/i.test(code) : (found?.[1].mono ?? false);
  const family = cm ? { css: LM, exact: true } : found?.[1];
  const ttCss =
    mono && cm ? monoStack('PW Latin Modern Mono', 'Latin Modern Mono', 'LM Mono 10') : null;
  return {
    family: ttCss ?? family?.css ?? SERIF,
    weight: isBold ? 700 : 400,
    style: isItalic ? 'italic' : 'normal',
    smallCaps,
    mono,
    // A name we do not know is drawn in the app's serif: said so, not hidden.
    exact: !!family?.exact && !!(cm || found),
  };
}

// ---------------------------------------------------------------- sizes

/** LaTeX's size table for the classes: nominal body size to [\small, \footnotesize, \scriptsize]. */
const SIZES: Record<number, [number, number, number]> = {
  8: [7, 6, 5],
  9: [8, 7.5, 6],
  10: [9, 8, 7],
  11: [10, 9, 8],
  12: [10.95, 10, 8],
};

/** The nominal size a measured body size is: 10.91 (`11pt` after scaling) is 11. */
export function nominal(size: number): number {
  return Math.min(12, Math.max(8, Math.round(size)));
}

// ---------------------------------------------------------------- the styles

export type HeadAlign = 'left' | 'center' | 'right' | 'justify';

/** How a heading of one level is set. Lengths in CSS pixels. */
export type HeadType = {
  face: Face;
  size: number;
  lineH: number;
  /** `\MakeUppercase` in the class: the title is shown in capitals. */
  caps: boolean;
  align: HeadAlign;
  /** A run-in heading (`\paragraph`): the text goes on after it, on the same line. */
  runIn: boolean;
  /** Where the value came from: the look's measurement, or LaTeX's default for the level. */
  from: 'look' | 'default';
};

/**
 * How a theorem-like environment was printed (P32), as the look learned it from the build: its
 * head's words, number and punctuation, the faces of its head, its optional name and its body,
 * and where the head starts and how far after it the body does. Lengths in CSS pixels.
 */
export type TheoremType = {
  word: string;
  numbered: boolean;
  punct: string;
  head: Face;
  note: Face;
  body: Face;
  indent: number;
  gap: number | null;
};

/** A block set in a smaller size (captions, the abstract, footnotes). */
export type SmallType = { size: number; lineH: number; from: 'default' };

export type PageStyles = {
  body: { face: Face; size: number; lineH: number };
  /** By level: 1 is `\section`. Levels 4 and 5 are `\paragraph` and `\subparagraph`. */
  heads: Record<1 | 2 | 3 | 4 | 5, HeadType>;
  caption: SmallType;
  abstract: Omit<SmallType, 'from'> & {
    margin: number;
    indent: number;
    from: 'look' | 'default';
    title?: { size: number; pitch: number };
  };
  footnote: SmallType;
  /** The left indent of a list's text and its label's width, as the view lays lists out. */
  list: { indent: number; label: number };
  /** Each theorem-like environment the build printed, by name (P32); none where it printed none. */
  theorems: Record<string, TheoremType>;
  /** True when any face in use is a stand-in: Pages shows "approximate fonts" (D7). */
  approximate: boolean;
  /** The face a caption's head ("Figure 1.") is printed in, where the look found captions. */
  captionHead?: Face;
  /**
   * The face the paper's `\texttt` and `\verb` are printed in: its typewriter font that sets the
   * most characters (Courier beside Times, Latin Modern Mono beside Computer Modern). None where
   * the PDF has no typewriter font; they are then in the app's monospace.
   */
  mono?: Face;
};

/** What of a look the styles are made from, as `frameFromLook` takes it. */
export type StyleInput = {
  look: Pick<LookNumbers, 'body' | 'leading' | 'headings'> & {
    abstract?: PaperLook['abstract'];
    theorems?: ServedTheorems;
    captionHead?: PaperLook['captionHead'];
    fonts?: PaperLook['fonts'];
  };
  report?: { what: string; tex: number | null }[];
};

const align = (a: string): HeadAlign =>
  /^cent/i.test(a) ? 'center' : /^right/i.test(a) ? 'right' : /^just/i.test(a) ? 'justify' : 'left';

/** The styles of a paper from its look; the same numbers as `frameFromLook` for the same input. */
export function stylesFromLook(file: StyleInput): PageStyles {
  const { look } = file;
  const tex = (what: string) => file.report?.find((r) => r.what === what)?.tex ?? null;
  const leading = tex('line spacing (\\baselineskip)') ?? look.leading.value ?? 12;
  const size = tex('body size (\\f@size, nominal)') ?? look.body.size;
  const bodyFace = faceOf(look.body.font);
  const tt = (look.fonts ?? [])
    .filter((f) => faceOf(f.name).mono)
    .sort((a, b) => b.chars - a.chars)[0];
  const mono = tt
    ? { ...faceOf(tt.name), weight: 400 as const, style: 'normal' as const }
    : undefined;
  const [small, foot] = SIZES[nominal(size)] ?? [0.9 * size, 0.8 * size];
  const smaller = (pt: number): SmallType => ({
    size: pt * PX,
    // LaTeX sets \small and \footnotesize with leading in the same ratio as the body's.
    lineH: q(((leading * pt) / size) * PX),
    from: 'default',
  });

  // Defaults of article for what the look has no measurement of: sections at \Large (1.44),
  // subsections at \large (1.2), the rest at the body size, all bold sans of the body's family.
  const head = (
    level: 1 | 2 | 3 | 4 | 5,
    kind: keyof LookNumbers['headings'] | null,
    ratio: number,
  ): HeadType => {
    const h = kind ? look.headings[kind] : undefined;
    const pt = h?.size ?? ratio * size;
    const face = h
      ? faceOf(h.font)
      : { ...bodyFace, weight: 700 as const, style: 'normal' as const, smallCaps: false };
    const capsFamily = level === 3 && face.smallCaps ? capsOf(face.family) : null;
    return {
      face: {
        ...face,
        family: capsFamily ? `${capsFamily}, ${face.family}` : face.family,
        smallCaps: face.smallCaps || (h?.smallCaps ?? false),
      },
      size: pt * PX,
      lineH: q(1.2 * pt * PX),
      caps: h?.caps ?? false,
      align: h ? align(h.align) : 'left',
      runIn: h?.runIn ?? level >= 4,
      from: h ? 'look' : 'default',
    };
  };
  const heads = {
    1: head(1, 'section', 1.44),
    2: head(2, 'subsection', 1.2),
    3: head(3, 'subsubsection', 1),
    4: head(4, 'paragraph', 1),
    5: head(5, null, 1),
  };
  // Levels without a measurement take the face of the nearest level above that has one.
  if (heads[3].from === 'default' && heads[2].from === 'look')
    heads[3] = { ...heads[3], face: { ...heads[2].face, smallCaps: false } };
  if (heads[5].from === 'default') heads[5] = { ...heads[5], face: heads[4].face };

  const sizePx = size * PX;
  const listMargin = tex('list indent (\\leftmargini)');
  const abstractMargin = q(1.5 * small * PX);
  const faces = [bodyFace, ...Object.values(heads).map((h) => h.face)];
  const theorems: Record<string, TheoremType> = {};
  for (const [env, t] of Object.entries(look.theorems ?? {}))
    theorems[env] = {
      word: t.word,
      numbered: t.numbered,
      punct: t.punct,
      head: { ...faceOf(t.head), smallCaps: faceOf(t.head).smallCaps || t.smallCaps },
      note: t.note ? faceOf(t.note) : bodyFace,
      body: faceOf(t.body),
      indent: q(t.indent * PX),
      gap: t.gap === null ? null : q(t.gap * PX),
    };
  return {
    body: { face: bodyFace, size: sizePx, lineH: q(leading * PX) },
    heads,
    caption: smaller(small),
    // A measured abstract uses the PDF's size. Article's default is \small in a quotation.
    abstract: look.abstract
      ? {
          size: look.abstract.size * PX,
          lineH: q(look.abstract.leading * PX),
          margin: q(look.abstract.inset * PX),
          indent: 0,
          from: 'look',
          ...(look.abstract.title && {
            title: {
              size: look.abstract.title.size * PX,
              pitch: q(look.abstract.title.pitch * PX),
            },
          }),
        }
      : { ...smaller(small), margin: abstractMargin, indent: abstractMargin },
    footnote: smaller(foot),
    list: {
      indent: listIndent(sizePx, listMargin === null ? null : listMargin * PX),
      label: q(2 * sizePx),
    },
    theorems,
    approximate: look.body.type === 'Type3' || faces.some((f) => !f.exact),
    ...(look.captionHead && { captionHead: faceOf(look.captionHead.font) }),
    ...(mono && { mono }),
  };
}

// ---------------------------------------------------------------- CSS variables

const px = (n: number) => `${n}px`;

/** Place the title's baseline the PDF's pitch above the first abstract line, without reflow. */
export const abstractTitleShift = (titleBaseline: number, firstBaseline: number, pitch: number) =>
  q(firstBaseline - pitch - titleBaseline);

const fontVars = (prefix: string, f: Face): Record<string, string> => ({
  [`${prefix}-font`]: f.family,
  [`${prefix}-weight`]: String(f.weight),
  [`${prefix}-style`]: f.style,
  // Dedicated small-caps families (`LM_CAPS`) already draw lowercase as small capitals and carry
  // no `smcp` feature, so `small-caps` would make both CSS and canvas synthesize over them.
  [`${prefix}-variant`]: f.smallCaps && !f.family.startsWith(LM_CAPS) ? 'small-caps' : 'normal',
});

/** The variables the style sheet reads (pages-view.css), by name. */
export function styleVariables(s: PageStyles): Record<string, string> {
  const v: Record<string, string> = {
    '--pages-font-body': s.body.face.family,
    '--pg-sans': sansOf(s.body.face.family),
    ...(capsOf(s.body.face.family) ? { '--pg-caps': capsOf(s.body.face.family)! } : {}),
    '--pg-body-weight': String(s.body.face.weight),
    '--pg-body-style': s.body.face.style,
    '--pg-size': px(s.body.size),
    '--pg-line': px(s.body.lineH),
    '--pg-list': px(s.list.indent),
    '--pg-caption-size': px(s.caption.size),
    '--pg-caption-line': px(s.caption.lineH),
    '--pg-abstract-size': px(s.abstract.size),
    '--pg-abstract-line': px(s.abstract.lineH),
    '--pg-abstract-margin': px(s.abstract.margin),
    '--pg-abstract-indent': px(s.abstract.indent),
    ...(s.abstract.title && { '--pg-abstract-title-size': px(s.abstract.title.size) }),
    '--pg-footnote-size': px(s.footnote.size),
    '--pg-footnote-line': px(s.footnote.lineH),
    // Only its slant and weight: the head is in the caption's own family and size.
    ...(s.captionHead && {
      '--pg-cap-head-style': s.captionHead.style,
      '--pg-cap-head-weight': String(s.captionHead.weight),
    }),
    ...(s.mono && { '--pg-mono': s.mono.family }),
  };
  // The galley's h2 is level 1 (the title is h1).
  for (const l of [1, 2, 3, 4, 5] as const) {
    const h = s.heads[l];
    const p = `--pg-h${l + 1}`;
    Object.assign(v, fontVars(p, h.face), {
      [`${p}-size`]: px(h.size),
      [`${p}-line`]: px(h.lineH),
      [`${p}-transform`]: h.caps ? 'uppercase' : 'none',
      [`${p}-align`]: h.align === 'center' ? 'center' : h.align,
    });
  }
  return v;
}

/** The abstract's three variables alone, for a paper whose styles are not known yet. */
export function applyAbstract(
  root: HTMLElement,
  a: { size: number; lineH: number; margin: number },
): void {
  root.style.setProperty('--pg-abstract-size', px(a.size));
  root.style.setProperty('--pg-abstract-line', px(a.lineH));
  root.style.setProperty('--pg-abstract-margin', px(a.margin));
}

/** Write the styles onto the view's root. Replaces the size and line variables of the frame. */
export function applyStyles(root: HTMLElement, s: PageStyles): void {
  for (const [k, val] of Object.entries(styleVariables(s))) root.style.setProperty(k, val);
  root.dataset.approximateFonts = s.approximate ? 'true' : 'false';
}

// ---------------------------------------------------------------- the served look

/** TeX points to PDF points. */
const BP = 72 / 72.27;

/** A look's theorems as served (packages/latex `TheoremStyle`): what is read of them here. */
export type ServedTheorems = Record<
  string,
  {
    word: string;
    numbered: boolean;
    punct: string;
    head: string;
    smallCaps: boolean;
    note: string | null;
    body: string;
    indent: number;
    gap: number | null;
  }
>;

/**
 * A look as `builds/[buildId]/look` serves it (packages/latex `PaperLook`): the numbers of a
 * `Look`, and what it says about itself. Typed by what is read here, not imported, so that the
 * browser takes nothing of the worker's code.
 */
export type ServedLook = Pick<
  LookNumbers,
  | 'page'
  | 'body'
  | 'leading'
  | 'columns'
  | 'columnSep'
  | 'margins'
  | 'textBlock'
  | 'parIndent'
  | 'folio'
  | 'headings'
> & {
  /** The abstract's typography where the PDF proves it, absent in older looks. */
  abstract?: PaperLook['abstract'];
  /** The PDF's fonts and how many characters each sets. */
  fonts?: PaperLook['fonts'];
  /** How each theorem-like environment was printed (P32); absent from looks made before it. */
  theorems?: ServedTheorems;
  /** The font a caption's head is printed in; absent from looks made before it. */
  captionHead?: PaperLook['captionHead'];
  confidence: 'high' | 'low';
  reasons: string[];
  usable: boolean;
  from?: { vertical: LookFrom };
  tex:
    | (TexBreaks & {
        baselineskip?: { width: number };
        parindent?: number;
        fsize?: number;
        topskip?: { width: number };
        /** The body font's \fontdimen2, 3, 4 and 7, in TeX points. */
        space?: number;
        stretch?: number;
        shrink?: number;
        extraspace?: number;
        /** The glue between blocks (TeX points); a look made before the prelude printed one has not. */
        parskip?: { width: number };
        abovedisplayskip?: { width: number };
        belowdisplayskip?: { width: number };
        topsep?: { width: number };
        itemsep?: { width: number };
        parsep?: { width: number };
        leftmargini?: number;
        flushbottom?: boolean;
      })
    | null;
};

/** TeX's own numbers of a served look, named as `frameFromLook` and `stylesFromLook` read them. */
export function reportOf(look: ServedLook): { what: string; tex: number | null }[] {
  const t = look.tex;
  if (!t) return [];
  const bp = (x: number | undefined) => (x === undefined ? null : x * BP);
  const vertical = look.from?.vertical;
  return [
    { what: 'line spacing (\\baselineskip)', tex: bp(t.baselineskip?.width) },
    {
      what: 'top of page to first baseline',
      tex: vertical === 'prelude' || vertical === 'both' ? look.margins.topToFirstBaseline : null,
    },
    { what: 'paragraph indent (\\parindent)', tex: bp(t.parindent) },
    // \f@size is in TeX points too (`11pt` is 10.95pt, 10.91 PDF points), like every length here.
    { what: 'body size (\\f@size, nominal)', tex: bp(t.fsize) },
    { what: 'column top skip (\\topskip)', tex: bp(t.topskip?.width) },
    { what: 'word space (\\fontdimen2)', tex: bp(t.space) },
    { what: 'word stretch (\\fontdimen3)', tex: bp(t.stretch) },
    { what: 'word shrink (\\fontdimen4)', tex: bp(t.shrink) },
    { what: 'extra space (\\fontdimen7)', tex: bp(t.extraspace) },
    // The glue between blocks, natural widths (sheets.ts `Skips`, spacing.ts).
    { what: 'paragraph skip (\\parskip)', tex: bp(t.parskip?.width) },
    { what: 'above a display (\\abovedisplayskip)', tex: bp(t.abovedisplayskip?.width) },
    { what: 'below a display (\\belowdisplayskip)', tex: bp(t.belowdisplayskip?.width) },
    { what: 'around a list (\\topsep)', tex: bp(t.topsep?.width) },
    { what: 'between items (\\itemsep)', tex: bp(t.itemsep?.width) },
    { what: 'between paragraphs of an item (\\parsep)', tex: bp(t.parsep?.width) },
    { what: 'list indent (\\leftmargini)', tex: bp(t.leftmargini) },
    // Not a length: 1 where TeX stretches every full column to its foot, 0 where it does not.
    {
      what: 'flush bottom (\\flushbottom)',
      tex: t.flushbottom === undefined ? null : t.flushbottom ? 1 : 0,
    },
  ];
}

/**
 * Why the look is not to be trusted, in plain words (packages/latex look.ts `LookReason`). None of
 * them is that the class is new to PaperWeave: an ICML paper whose appendix is in one column is
 * low for its columns, not its class.
 */
export const LOOK_NOTES: Record<LookReason, string> = {
  'bitmap-fonts': 'Approximate layout: this paper is set in bitmap fonts.',
  'few-lines': 'Approximate layout: this paper has too few lines to measure its page from.',
  'columns-change': 'Approximate layout: some pages change their columns.',
  'no-columns': 'Approximate layout: the columns of the text could not be found.',
  'no-prelude': 'Approximate layout: the build did not say how TeX set the page.',
  'prelude-disagrees': 'Approximate layout: the PDF and TeX disagree on the page’s measurements.',
  'vertical-unknown':
    'Approximate layout: where the text starts and ends on the page is not known.',
};

/**
 * What the note says when the look is not to be trusted (D7), or null when it is: the first of its
 * reasons (look.ts lists them most telling first). Fixed words, never text of the paper.
 */
export function approximateNote(look: ServedLook, styles: PageStyles): string | null {
  if (look.confidence === 'high' && !styles.approximate) return null;
  const why = look.reasons.find((r): r is LookReason => r in LOOK_NOTES);
  if (why) return LOOK_NOTES[why];
  if (look.confidence === 'low')
    return 'Approximate layout: this paper’s page is measured roughly.';
  return APPROXIMATE_FONTS;
}

/** The note when a face is drawn in a stand-in (D7): also when a served face did not arrive. */
export const APPROXIMATE_FONTS =
  'Approximate fonts: some of this paper’s fonts are drawn in stand-ins.';
