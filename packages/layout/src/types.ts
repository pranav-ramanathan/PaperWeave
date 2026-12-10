// Shared types of the Pages layout engine (DESIGN 4.2, 4.4, 4.5, 4.6). Pure data: no DOM, no
// Node-only APIs, so everything here can cross into a worker. Lengths are PDF points (1/72 in)
// unless a name says otherwise. Page y grows downward from the top edge, as in pdf.js.

/** A value that may be unknown; the probe writes `null` where a PDF could not tell. */
export type Maybe<T> = T | null;

// ---------------------------------------------------------------- Look (DESIGN 4.4)

/** A measured value with how many samples agreed (`agree` is a share, 0 to 1). */
export type Measured = { value: Maybe<number>; agree: number; n: number };

export type PageBoxSize = { width: number; height: number; name: string; rotate: number };

export type BodyFont = {
  font: string;
  type: string; // 'Type1', 'TrueType', 'Type3', ...
  size: number;
  shareOfChars: number;
  ascent: Maybe<number>; // em fractions
  descent: Maybe<number>;
};

export type ColumnBox = { left: number; right: number; width: number; lines: number };

export type HeadingStyle = {
  found: number;
  font: string;
  fontAgree?: number;
  size: number;
  sizeAgree?: number;
  caps: boolean;
  smallCaps: boolean;
  smallCapsAgree?: number;
  align: string; // 'left' | 'centre' | ...
  alignAgree?: number;
  runIn: boolean;
  runInAgree?: number;
  above?: Maybe<number>;
  aboveAgree?: number;
  below?: Maybe<number>;
  belowAgree?: number;
  numberSample: string[];
  /**
   * Each heading of the kind found, in the source's order, with its own gaps (baseline to
   * baseline, in points), by its title's `headingKey` (@paperweave/latex): null where the PDF
   * did not show one. Only in a paper's own look.
   */
  each?: { key: string; above: Maybe<number>; below: Maybe<number> }[];
};

export type HeadingKind = 'section' | 'subsection' | 'paragraph';

export type FontUse = { name: string; type: string; chars: number; sizes: number[] };

/** What the PDF alone tells about a paper's page (probe/look.mjs). */
export type Look = {
  pdf: string;
  pages: number;
  page: PageBoxSize;
  body: BodyFont;
  leading: Measured; // line spacing
  columns: ColumnBox[];
  columnSep: number;
  margins: {
    left: number;
    right: number;
    topToFirstBaseline: Maybe<number>;
    bottomFromLastBaseline: Maybe<number>;
  };
  textBlock: {
    width: number;
    firstToLastBaseline: Maybe<number>;
    linesPerColumn: Maybe<number>;
  };
  parIndent: Measured;
  folio: Maybe<{ x: number; y: number; n: number }>;
  headings: Partial<Record<HeadingKind, HeadingStyle>>;
  fonts: FontUse[];
  ms: number;
};

/** One heading as found on the page, matched to the source (the probe's per-heading list). */
export type FoundHeading = {
  cmd: string;
  text: string;
  font: string;
  size: number;
  smallCaps: boolean;
  caps: boolean;
  number: string;
  align: string;
  runIn: boolean;
  above: Maybe<number>;
  below: Maybe<number>;
};

/** Where a look's number came from: what TeX printed (the prelude) or what the PDF showed. */
export type LookSource = 'prelude' | 'pdf' | 'font' | 'default';

/** One row of the probe's comparison between TeX's own number and the PDF's. */
export type LookCheck = {
  what: string;
  tex: Maybe<number>;
  pdf: Maybe<number>;
  err: Maybe<number>;
};

/** The file `probe/look.mjs` writes: the look, its check against TeX, and the headings found. */
export type LookFile = { look: Look; report: LookCheck[]; headings: FoundHeading[] };

// ---------------------------------------------------------------- Paragraph truth (probe)

/** A run of text in one font. */
export type Run = { t: string; f: string };
/** A word as the PDF spelt it: usually one run, more where the font changes inside it. */
export type PdfWord = { runs: Run[]; shyAt?: number };

/**
 * A paragraph as TeX set it, read from the PDF. `breaks` has one entry per line end except the
 * last: `[index of the first word of the next line, whether the line ends in a hyphenation]`.
 */
export type ParagraphTruth = {
  page: number;
  lines: number;
  words: PdfWord[];
  breaks: [number, boolean][];
  hyphenated: number;
  indent: number; // first-line indent in points
};

// ---------------------------------------------------------------- LineMap (DESIGN 4.5)

export type PageBox = { page: number; width: number; height: number };

export type LineBox = {
  page: number;
  x: number;
  y: number; // baseline
  width: number;
  lead?: number; // how far into the box its first character is (a paragraph's indent), points
  to: number; // source offset where the line ends
  hyphen: boolean;
};

export type BlockLines = {
  file: string;
  from: number;
  to: number; // source offsets in the built revision
  hash: string; // of the block's source text, to carry it forward
  lines: LineBox[];
  confidence: 'exact' | 'partial' | 'none';
};

/** After each build: every prose block and the lines TeX made of it. */
export type LineMap = { v: 1; revision: string; blocks: BlockLines[]; pages: PageBox[] };

// ---------------------------------------------------------------- BlockRect (DESIGN 4.6)

/**
 * Where a block the projection cannot draw sits on the page (from SyncTeX), so it can be cut
 * out of the PDF. `lines` is the source line range of the block. The probe's crops file also
 * carries `records` (SyncTeX records used) and `png` (its test render); both are optional.
 */
export type BlockRect = {
  env: string; // 'figure', 'lstlisting', 'table', ...
  n: number;
  lines: [number, number];
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  records?: number;
  png?: string;
};

// ---------------------------------------------------------------- Item and Slice (DESIGN 4.2)

/**
 * The breaker's input, after Knuth and Plass: a paragraph is a list of boxes, glue and
 * penalties. The design leaves the exact shape open; this is the plain one. Widths are points.
 */
export type Item =
  | { kind: 'box'; width: number; text?: string; from?: number; to?: number }
  | { kind: 'glue'; width: number; stretch: number; shrink: number }
  | {
      kind: 'penalty';
      width: number;
      penalty: number;
      flagged: boolean;
      /** A hyphenation point found by the patterns. TeX tries these only from its second pass,
       * after a first pass without them; a hyphen the author typed is tried in both. */
      auto?: boolean;
    };

/** Penalty value that forbids a break (TeX's infinity) and that forces one. */
export const INF_PENALTY = 10000;

/**
 * A stretch of the galley, `[top, bottom)` in galley points, with its place on a sheet:
 * `{page, x, y}` is where `top` lands. A column is a slice; a page of two columns is two.
 */
export type Slice = { top: number; bottom: number; page: number; x: number; y: number };
