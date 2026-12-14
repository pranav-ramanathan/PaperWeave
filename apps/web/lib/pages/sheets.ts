// Pages: the shape of a page, and the layer behind the text that draws the sheets (DESIGN 4.2:
// "Sheets, column rules, page numbers and running heads are a layer behind the text,
// `aria-hidden`"). Nothing here is in the document or the accessibility tree.
import type { HeadingStyle, Look, SpaceGlue } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import { CROP_EDGE, cropScale, renderRect } from './crops';
import type { TexBreaks } from './lines';
import { unprintedOf } from './pageone';
import type { PdfDocLike } from './pdfdoc';

/** Points to CSS pixels. */
export const PX = 96 / 72;

/** A length the browser keeps exactly: layout works in 1/64 px, so heights that are multiples
 * of it add up in the galley as they do here, and slices land where they are computed to. */
export const q = (px: number) => Math.round(px * 64) / 64;

/** How a heading of one level is set, in CSS pixels. */
export type HeadShape = {
  size: number;
  lineH: number;
  /** The glue above and below it in the galley where the PDF did not show it (`pitch`): article's. */
  above: number;
  below: number;
  /**
   * What the PDF shows (the look's `headings`, measured): from the baseline of the line above
   * the heading to its first baseline, and from its baseline to the first baseline below it. Null
   * where the look did not measure it. The view sets the glue that puts the baselines there
   * (spacing.ts).
   */
  pitch: { above: number | null; below: number | null };
  /**
   * The same for one heading of the level, by its title (`headingKey`), where the PDF set it
   * apart from the others (the look's `each`): the first after an abstract that ends with space
   * of its own. A title the paper has twice with different gaps is not here.
   */
  own: Map<string, { above: number | null; below: number | null }>;
};

/**
 * TeX's glue between blocks, natural widths in CSS pixels, as the paper's build printed them
 * (prelude.ts); null for what it did not print (a look made before the prelude printed it, a
 * build without the prelude). The view then sets what it set before it knew them (spacing.ts).
 */
export type Skips = {
  /** `\parskip`: above every paragraph, the first of a list's item and a heading's included. */
  par: number | null;
  /** `\abovedisplayskip` and `\belowdisplayskip`: around a display. */
  aboveDisplay: number | null;
  belowDisplay: number | null;
  /** `\topsep`: around a list of the first level (`\parskip` is added outside it). */
  topsep: number | null;
  /** `\itemsep` and `\parsep`: between a list's items (their sum). */
  itemsep: number | null;
  parsep: number | null;
};

/**
 * A paper's page, in CSS pixels, as the view lays it out. Learned from the paper's build in time
 * (P07, P18); until then the checked-in look of its class.
 */
export type Frame = {
  pageW: number;
  pageH: number;
  /** Between two sheets on the screen. */
  gap: number;
  /** The text block's top left corner, from the sheet's. */
  x: number;
  y: number;
  colW: number;
  colGap: number;
  cols: number;
  /** A column's height in the galley: a whole number of body lines. */
  colH: number;
  /** The body's line height (`\baselineskip`), its size, and the paragraph indent. */
  lineH: number;
  size: number;
  indent: number;
  /** TeX's normal first baseline within the row frame, and the room above it (\topskip). */
  columnBaseline?: { offset: number; topSkip: number };
  /** The body font's interword glue as TeX has it (`\fontdimen2` to `4` and `7`), at the body's
   * size; null where neither the build nor the font says (lines.ts then reads the face's). */
  glue?: SpaceGlue | null;
  texBreaks?: TexBreaks;
  /** By level: 1 is `\section`. */
  heads: Record<number, HeadShape>;
  /** The glue TeX sets between blocks (spacing.ts). */
  skips: Skips;
  /** `\leftmargini`: a first-level list's text from the column's left, or null where not printed. */
  listMargin: number | null;
  /** `\flushbottom`: TeX stretches the glue of every full column to its foot. Null: not printed. */
  flushBottom: boolean | null;
  /** The baseline of the page number, from the sheet's top, or null for none. */
  folio: number | null;
  /** The middle of the page number, from the sheet's left: the text block's, as the class sets it. */
  folioX: number;
  /** `\clubpenalty`, `\widowpenalty`. */
  club: number;
  widow: number;
};

/** What of a look the frame is made from. A served look measures `\subsubsection`s too. */
export type LookNumbers = Pick<
  Look,
  | 'page'
  | 'body'
  | 'leading'
  | 'columns'
  | 'columnSep'
  | 'margins'
  | 'textBlock'
  | 'parIndent'
  | 'folio'
> & {
  headings: Look['headings'] & { subsubsection?: HeadingStyle };
  tex?: TexBreaks | null;
};

/** Computer Modern's word space, as `cmr10.tfm` has it: a third, a sixth and a ninth of an em. */
const CM_GLUE = { width: 1 / 3, stretch: 1 / 6, shrink: 1 / 9, extra: 1 / 9 };

/**
 * The body's interword glue, in CSS pixels at the size the body is drawn (`sizePx`, from TeX's
 * size `size`): the build's own numbers where it printed them, else Computer Modern's where the
 * body is set in it, else null. In em, so that it scales with the type as drawn.
 */
function glueOf(
  font: string,
  size: number,
  sizePx: number,
  tex: (what: string) => number | null,
): SpaceGlue | null {
  const em = size; // the body's size in PDF points, as the report gives every length
  const width = tex('word space (\\fontdimen2)');
  const stretch = tex('word stretch (\\fontdimen3)');
  const shrink = tex('word shrink (\\fontdimen4)');
  const extra = tex('extra space (\\fontdimen7)');
  const ratio =
    width !== null && stretch !== null && shrink !== null && em > 0
      ? { width: width / em, stretch: stretch / em, shrink: shrink / em, extra: (extra ?? 0) / em }
      : /^(?:[A-Z]{6}\+)?(?:CM|LM)/i.test(font)
        ? CM_GLUE
        : null;
  if (!ratio) return null;
  return {
    width: ratio.width * sizePx,
    stretch: ratio.stretch * sizePx,
    shrink: ratio.shrink * sizePx,
    extra: ratio.extra * sizePx,
  };
}

/** `\footskip` of `article`'s plain page style, in points: the foot's baseline below the text. */
const FOOTSKIP = 30;

/**
 * Where the class prints the page number, as the sheet's top and the text block's middle. A look
 * says it in the PDF's own coordinates, up from the page's foot (a page's foot is where `article`
 * prints it; `amsart` prints it in its head), so it is drawn where the PDF has it, if that is
 * outside the text block. Else `article`'s plain page style: `\footskip` below the last baseline,
 * in the text block's middle. A look that found no number draws none (IEEEtran's conference
 * pages have none).
 */
function folioOf(look: LookNumbers, first: number, last: number): Pick<Frame, 'folio' | 'folioX'> {
  const f = look.folio;
  const left = look.columns[0]?.left ?? look.margins.left;
  const right = look.columns[look.columns.length - 1]?.right ?? left + look.textBlock.width;
  const middle = (left + right) / 2;
  if (!f) return { folio: null, folioX: middle * PX };
  const top = look.page.height - f.y;
  const outside = top > 0 && top < look.page.height && (top < first - 4 || top > last + 4);
  return {
    folio: (outside ? top : last + FOOTSKIP) * PX,
    folioX: (outside && f.x > left && f.x < right ? f.x : middle) * PX,
  };
}

/** The page of a paper whose look is `look` (pdf.js measurements and TeX's own numbers). */
export function frameFromLook(file: {
  look: LookNumbers;
  report?: { what: string; tex: number | null }[];
}): Frame {
  const { look } = file;
  const tex = (what: string) => file.report?.find((r) => r.what === what)?.tex ?? null;
  const leading = tex('line spacing (\\baselineskip)') ?? look.leading.value ?? 12;
  const size = tex('body size (\\f@size, nominal)') ?? look.body.size;
  const lineH = q(leading * PX);
  const sizePx = size * PX;
  const lines = look.textBlock.linesPerColumn ?? 40;
  // TeX's top of page to first baseline, where it said (the PDF's first page may have a title).
  const measuredBaseline = tex('top of page to first baseline');
  const baseline = measuredBaseline ?? look.margins.topToFirstBaseline ?? 72 + leading;
  const baselineOffset = lineH / 2 + 0.3 * sizePx;
  const topSkip = tex('column top skip (\\topskip)');
  const [col, right] = look.columns;
  // The galley uses one width for all columns. Allow the probe's rounding in equal widths.
  const two =
    look.columns.length === 2 &&
    col &&
    right &&
    right.left > col.right &&
    Math.abs(right.width - col.width) <= 1;
  const head = (kind: 'section' | 'subsection' | 'subsubsection', fallback: number): HeadShape => {
    const found = look.headings[kind];
    const s = found?.size ?? fallback;
    // LaTeX's article: 3.5ex and 2.3ex around a section, 3.25ex and 1.5ex below it (an ex is
    // about 0.43 of the body size).
    const ex = 0.43 * size;
    const [above, below] = kind === 'section' ? [3.5 * ex, 2.3 * ex] : [3.25 * ex, 1.5 * ex];
    // The PDF's baselines around a heading of the level, as the look measured them (a run-in
    // heading has nothing below it).
    const px = (pt: number | null | undefined) =>
      typeof pt === 'number' && pt > 0 ? pt * PX : null;
    const own = new Map<string, { above: number | null; below: number | null }>();
    const twice = new Set<string>();
    for (const h of found?.each ?? []) {
      const mine = { above: px(h.above), below: found?.runIn ? null : px(h.below) };
      const had = own.get(h.key);
      if (had && (had.above !== mine.above || had.below !== mine.below)) twice.add(h.key);
      own.set(h.key, mine);
    }
    for (const key of twice) own.delete(key);
    return {
      size: s * PX,
      lineH: q(1.2 * s * PX),
      above: q(above * PX),
      below: q(below * PX),
      pitch: { above: px(found?.above), below: found?.runIn ? null : px(found?.below) },
      own,
    };
  };
  const skip = (what: string) => {
    const pt = tex(what);
    return pt === null ? null : q(pt * PX);
  };
  const flush = tex('flush bottom (\\flushbottom)');
  const par = skip('paragraph skip (\\parskip)');
  // How much a column holds. TeX fills one while its last baseline is no further below its first
  // than \textheight less \topskip (`firstToLastBaseline`); the galley fills one while its last
  // row's foot is within `colH` of its top, a row being a line high with the baseline inside it.
  // So a column holds what TeX's does at that span and one line. Whole lines are as much where the
  // span is whole lines (article's sizes set \textheight so); where it is not (a style that sets
  // \textheight in inches: 9in at 12pt leading is 53.37 lines), whole lines hold up to most of a
  // line less than TeX's column, and a column TeX filled to its foot loses its last line to the
  // next one as soon as the page lays it out itself. Only where the page sets TeX's glue between
  // paragraphs: without it a column of the page is shorter than TeX's anyway, and a look without
  // the numbers keeps the column it had.
  const span = look.textBlock.firstToLastBaseline;
  const over = par === null || span === null ? 0 : span - (lines - 1) * leading;
  const colH = lines * lineH + (over > 0.01 ? q(over * PX) : 0);
  return {
    pageW: look.page.width * PX,
    pageH: look.page.height * PX,
    gap: 24,
    x: (col?.left ?? look.margins.left) * PX,
    // The line box's top: the baseline sits about half a line and a third of the size below it.
    y: baseline * PX - baselineOffset,
    colW: (col?.width ?? look.textBlock.width) * PX,
    colGap: (two ? right.left - col.right : look.columnSep) * PX,
    cols: two ? 2 : 1,
    colH,
    lineH,
    size: sizePx,
    indent: q((tex('paragraph indent (\\parindent)') ?? look.parIndent.value ?? 15) * PX),
    columnBaseline:
      measuredBaseline !== null &&
      Number.isFinite(measuredBaseline) &&
      Number.isFinite(lineH) &&
      lineH > 0 &&
      Number.isFinite(baselineOffset) &&
      baselineOffset > 0 &&
      topSkip !== null &&
      Number.isFinite(topSkip) &&
      topSkip > 0
        ? { offset: baselineOffset, topSkip: topSkip * PX }
        : undefined,
    glue: glueOf(look.body.font, size, sizePx, tex),
    texBreaks: look.tex ?? undefined,
    heads: {
      1: head('section', size * 1.44),
      2: head('subsection', size * 1.2),
      3: head('subsubsection', size),
    },
    skips: {
      par,
      aboveDisplay: skip('above a display (\\abovedisplayskip)'),
      belowDisplay: skip('below a display (\\belowdisplayskip)'),
      topsep: skip('around a list (\\topsep)'),
      itemsep: skip('between items (\\itemsep)'),
      parsep: skip('between paragraphs of an item (\\parsep)'),
    },
    listMargin: skip('list indent (\\leftmargini)'),
    flushBottom: flush === null ? null : flush > 0,
    ...folioOf(look, baseline, baseline + (lines - 1) * leading),
    club: 150,
    widow: 150,
  };
}

/**
 * `article` at 11pt on A4, as the probe measured the template's build
 * (`packages/layout/src/fixtures/article-basic.look.json`), until the paper's own look is served
 * (P07) or the class's checked-in one (P59).
 */
export const ARTICLE: Frame = frameFromLook({
  look: {
    page: { width: 595.28, height: 841.89, name: 'A4', rotate: 0 },
    body: {
      font: 'CMR10',
      type: 'Type1',
      size: 10.91,
      shareOfChars: 1,
      ascent: 0.694,
      descent: -0.194,
    },
    leading: { value: 13.55, agree: 1, n: 1 },
    columns: [{ left: 125.75, right: 484.45, width: 358.7, lines: 40 }],
    columnSep: 0,
    margins: {
      left: 125.75,
      right: 110.83,
      topToFirstBaseline: 165.09,
      bottomFromLastBaseline: 142.84,
    },
    textBlock: { width: 358.7, firstToLastBaseline: 533.95, linesPerColumn: 40 },
    parIndent: { value: 17, agree: 1, n: 1 },
    // Up from the foot, as a look says it: 30pt below the last baseline (\footskip).
    folio: { y: 140.79, x: 305.1, n: 1 },
    headings: {
      section: {
        found: 1,
        font: 'CMBX12',
        size: 14.35,
        caps: false,
        smallCaps: false,
        align: 'left',
        runIn: false,
        numberSample: [],
      },
      subsection: {
        found: 1,
        font: 'CMBX12',
        size: 11.96,
        caps: false,
        smallCaps: false,
        align: 'left',
        runIn: false,
        numberSample: [],
      },
    },
  },
  report: [
    { what: 'top of page to first baseline', tex: 140.74 },
    { what: 'line spacing (\\baselineskip)', tex: 13.6 },
    { what: 'paragraph indent (\\parindent)', tex: 17 },
    { what: 'body size (\\f@size, nominal)', tex: 10.95 },
  ],
});

/**
 * Commands whose arguments are LaTeX kept for later, not run where they stand: a `\onecolumn`
 * there switches nothing here. The number of arguments; braced ones are inside braces anyway, so
 * this is for the ones written without (`\let\a\onecolumn`, `\newcommand\a\onecolumn`).
 */
const DEFINES: Record<string, number> = {
  let: 2,
  futurelet: 3,
  newcommand: 2,
  renewcommand: 2,
  providecommand: 2,
  DeclareRobustCommand: 2,
  NewDocumentCommand: 3,
  RenewDocumentCommand: 3,
  ProvideDocumentCommand: 3,
  DeclareDocumentCommand: 3,
  def: 2,
  gdef: 2,
  edef: 2,
  xdef: 2,
  pretocmd: 4,
  apptocmd: 4,
  patchcmd: 5,
  AtBeginDocument: 1,
  AtEndDocument: 1,
  AtBeginEnvironment: 2,
  AtEndEnvironment: 2,
};

/** A control sequence: a backslash and its letters, or the one character after it. */
const CS = /\\(?:[A-Za-z@]+|[^])/y;

/** Where TeX is in the conditionals: the ones open since a `\iffalse`, itself included. */
type Reading = { skipping: number };

/** The `\onecolumn`s and `\twocolumn`s TeX runs where a command's LaTeX stands, in order. */
function switchesIn(src: string, reading: Reading): ('one' | 'two')[] {
  const code = src.replace(/(?<!\\)%.*$/gm, '');
  if (!reading.skipping && /^\s*\\begin\s*\{/.test(code)) return [];
  const out: ('one' | 'two')[] = [];
  const csAt = (at: number) => ((CS.lastIndex = at), CS.exec(code)?.[0] ?? '\\');
  /** Past the `close` that ends what stands at `at`: for braces, the one that closes them. */
  const past = (at: number, close: string) => {
    for (let d = 0; at < code.length; at++) {
      if (code[at] === '\\') at++;
      else if (close === '}' && code[at] === '{') d++;
      else if (code[at] === close && (close !== '}' || --d === 0)) return at + 1;
    }
    return code.length;
  };
  /** Past one argument from `at`: a group in braces, or one token. */
  const arg = (at: number) => {
    while (/\s/.test(code[at] ?? '')) at++;
    return code[at] === '{' ? past(at, '}') : at + (code[at] === '\\' ? csAt(at).length : 1);
  };
  let depth = 0;
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (c !== '\\') {
      if (!reading.skipping) depth = Math.max(0, depth + (c === '{' ? 1 : c === '}' ? -1 : 0));
      i++;
      continue;
    }
    const cs = csAt(i).slice(1);
    i += cs.length + 1;
    if (reading.skipping) {
      // Skipped as TeX skips it: only its conditionals count, to find the `\fi`.
      if (cs === 'fi') reading.skipping--;
      else if (/^if(?!thenelse$)/.test(cs)) reading.skipping++;
    } else if (cs === 'iffalse') reading.skipping = 1;
    else if (cs === 'verb' || cs === 'lstinline') {
      // Printed as it is written, up to the delimiter after it (`\verb|…|`, `\lstinline{…}`).
      if (code[i] === '*') i++;
      if (cs === 'lstinline' && code[i] === '[') i = past(i, ']');
      const end = code[i] === '{' ? '}' : code[i];
      if (end !== undefined) i = code.indexOf(end, i + 1) + 1 || code.length;
    } else if (cs in DEFINES) {
      // A definition's arguments: the name, its parameters (`[1]`, `#1`), the LaTeX it keeps.
      if (code[i] === '*') i++;
      for (let n = 0; n < DEFINES[cs]; n++) {
        while (/[\s=]/.test(code[i] ?? '') || (n > 0 && code[i] === '['))
          i = code[i] === '[' ? past(i, ']') : i + 1;
        if (n === 1 && /def$/.test(cs)) while (i < code.length && code[i] !== '{') i++;
        i = arg(i);
      }
    } else if (depth === 0 && (cs === 'onecolumn' || cs === 'twocolumn'))
      out.push(cs === 'onecolumn' ? 'one' : 'two');
  }
  return out;
}

/**
 * Whether a block of the document switches a paper of several columns to one column across the
 * whole text from the next block on (`\onecolumn`: 'one'), or back to its columns (`\twocolumn`:
 * 'two'), and null if it does neither: a command on a line of its own, or among the commands of a
 * paragraph (ICML's appendix: `\newpage \appendix \onecolumn`). The last one counts. Only one TeX
 * runs there: not in a comment, an environment drawn as its LaTeX (a `verbatim`), `\verb` or
 * `\lstinline`, braces, a definition (`\newcommand`, `\let`, `\pretocmd`…), a block that prints
 * nothing (the preamble), or what a `\iffalse` skips (`reading`, from the blocks before).
 */
export function columnSwitch(
  node: PMNode,
  reading: Reading = { skipping: 0 },
): 'one' | 'two' | null {
  if (unprintedOf(node)) return null;
  const raws: string[] = [];
  if (node.type.name === 'raw_block') raws.push(node.attrs.src ?? '');
  else if (node.type.name === 'paragraph')
    node.forEach((child) => {
      if (child.type.name === 'raw_inline') raws.push(child.attrs.src ?? '');
    });
  return raws.flatMap((src) => switchesIn(src, reading)).at(-1) ?? null;
}

/**
 * `columnSwitch` over a document's blocks, one after another, as TeX reads them: from a
 * `\iffalse` to its `\fi` (which can end a paragraph, or a later block) nothing counts.
 */
export function columnTurns(): (node: PMNode) => 'one' | 'two' | null {
  const reading: Reading = { skipping: 0 };
  return (node) => columnSwitch(node, reading);
}

const wide = new WeakMap<Frame, Frame>();
/** The frame of a page set across the whole text (after `\onecolumn`): one column, as wide as all
 * of `f`'s columns and the gaps between them. The same object for the same frame. */
export function wholeOf(f: Frame): Frame {
  let w = wide.get(f);
  if (!w)
    wide.set(
      f,
      (w = { ...f, colW: f.cols * f.colW + (f.cols - 1) * f.colGap, colGap: 0, cols: 1 }),
    );
  return w;
}

/** Deeper headings borrow level three's gaps and keep their body-size fallback. */
export function headOf(f: Frame, level: number): HeadShape {
  const head = f.heads[Math.max(1, Math.min(level, 3))] ?? f.heads[1];
  return level > 3 && head.size !== f.size
    ? { ...head, size: f.size, lineH: q(1.2 * f.size) }
    : head;
}

/**
 * The text block on a sheet, in CSS pixels: from TeX's top of the text (\topskip above the first
 * baseline) to the foot of a column's last row, and from the first column's left to the last's
 * right.
 */
export function bodyOf(f: Frame) {
  const baseline = f.y + f.lineH / 2 + 0.3 * f.size;
  return {
    top: baseline - (f.columnBaseline?.topSkip ?? f.size),
    bottom: f.y + f.colH,
    left: f.x,
    right: f.x + f.cols * f.colW + (f.cols - 1) * f.colGap,
  };
}

/** Room left around the text block when its furniture is drawn: a line a little past its column. */
const SLACK = CROP_EDGE * PX;

/**
 * What of a sheet is the page's furniture, in CSS pixels: everything outside the text block and
 * `SLACK` around it (the running head and its rule, a margin's line numbers, the foot). This is
 * drawn as the PDF prints it; inside is the page's own text.
 */
export function furnitureHole(f: Frame) {
  const b = bodyOf(f);
  return {
    x: b.left - SLACK,
    y: b.top,
    w: b.right - b.left + 2 * SLACK,
    h: b.bottom - b.top + SLACK,
  };
}

/** The build whose PDF the sheets take their furniture from (hardview.ts), by view. */
type Furnisher = { build: string; doc: Promise<PdfDocLike> };
const furnishers = new WeakMap<HTMLElement, Furnisher>();
const repaints = new WeakMap<HTMLElement, () => void>();

/**
 * The PDF the sheets of `root` draw their furniture from, as the build that has it lands; null
 * for none (no build yet). Each sheet near the screen shows its PDF page's furniture once that
 * page is drawn; until then, and on a sheet the PDF has no page for, the sheet is white.
 */
export function furnish(root: HTMLElement, pdf: Furnisher | null) {
  if ((furnishers.get(root)?.build ?? null) === (pdf?.build ?? null)) return;
  if (pdf) furnishers.set(root, pdf);
  else furnishers.delete(root);
  repaints.get(root)?.();
}

/** Sheets whose furniture is kept drawn at once: a full page's picture each. */
const FURNISHED = 6;

/** The sheets behind the text: one white page per page of the layout, with its number. */
export function drawSheets(root: HTMLElement) {
  const layer = document.createElement('div');
  layer.className = 'pg-sheets';
  layer.setAttribute('aria-hidden', 'true');
  root.prepend(layer);
  let drawn = '';
  let frame: Frame | null = null;

  // ---- the furniture, as the PDF prints it, on the sheets near the screen
  /** The sheets near the screen, the most recent last; at most `FURNISHED` keep their picture. */
  let near: HTMLElement[] = [];
  const clear = (sheet: HTMLElement) => {
    sheet.querySelector(':scope > .pg-furniture')?.remove();
    sheet.querySelector<HTMLElement>(':scope > .pg-folio')?.style.removeProperty('color');
  };
  /**
   * The pictures last drawn, by build, page and shape, at most `FURNISHED`: a sheet made again
   * (the layout gained a page) shows its picture at once, not white until it is drawn again.
   */
  const kept = new Map<string, HTMLCanvasElement>();
  const show = (sheet: HTMLElement, canvas: HTMLCanvasElement, f: Frame) => {
    clear(sheet);
    sheet.prepend(canvas);
    // The page number outside the text block is the PDF's own now: the folio is kept, unseen,
    // for what reads the page.
    const hole = furnitureHole(f);
    const folio = sheet.querySelector<HTMLElement>(':scope > .pg-folio');
    if (folio && f.folio !== null && (f.folio < hole.y || f.folio > hole.y + hole.h))
      folio.style.color = 'transparent';
  };
  const keyOf = (pdf: Furnisher, f: Frame, n: number) => {
    const hole = furnitureHole(f);
    return `${pdf.build}|${n}|${f.pageW}|${f.pageH}|${hole.x},${hole.y},${hole.w},${hole.h}`;
  };
  const paint = async (sheet: HTMLElement) => {
    const pdf = furnishers.get(root);
    const f = frame;
    if (!pdf || !f) return unpaint(sheet);
    const n = Number(sheet.dataset.page);
    const hole = furnitureHole(f);
    const key = keyOf(pdf, f, n);
    if (sheet.dataset.furnished === key) return;
    sheet.dataset.furnished = key;
    const had = kept.get(key);
    if (had) return show(sheet, had, f);
    const w = f.pageW / PX;
    const h = f.pageH / PX;
    const scale = cropScale(PX, window.devicePixelRatio, { w, h });
    const canvas = document.createElement('canvas');
    try {
      const doc = await pdf.doc;
      if (n > doc.numPages) throw new Error('no such page');
      await renderRect(await doc.getPage(n), { x: 0, y: 0, w, h }, scale, canvas);
    } catch {
      if (sheet.dataset.furnished === key) clear(sheet);
      return;
    }
    // The text block is the page's own. `renderRect` opens an opaque (`alpha: false`) canvas where
    // `clearRect` paints black, so cover the text block with the sheet's own white paper.
    const k = scale / PX;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(hole.x * k, hole.y * k, hole.w * k, hole.h * k);
    }
    canvas.className = 'pg-furniture';
    canvas.style.cssText = `position:absolute;left:0;top:0;width:${f.pageW}px;height:${f.pageH}px;pointer-events:none`;
    kept.set(key, canvas);
    if (kept.size > FURNISHED) kept.delete(kept.keys().next().value!);
    if (sheet.dataset.furnished === key && near.includes(sheet)) show(sheet, canvas, f);
  };
  const unpaint = (sheet: HTMLElement) => {
    delete sheet.dataset.furnished;
    clear(sheet);
  };
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver((entries) => {
          for (const e of entries) {
            const sheet = e.target as HTMLElement;
            if (!e.isIntersecting) continue;
            near = [...near.filter((s) => s !== sheet), sheet];
            void paint(sheet);
          }
          while (near.length > FURNISHED) unpaint(near.shift()!);
        });
  repaints.set(root, () => {
    for (const sheet of near) void paint(sheet);
  });

  return {
    update(pages: number, f: Frame) {
      const key = `${pages}|${f.pageW}|${f.pageH}|${f.gap}|${f.folio}|${f.folioX}`;
      if (key === drawn) return;
      drawn = key;
      frame = f;
      root.style.height = `${pages * (f.pageH + f.gap)}px`;
      root.style.width = `${f.pageW}px`;
      observer?.disconnect();
      near = [];
      layer.replaceChildren(
        ...Array.from({ length: pages }, (_, p) => {
          const sheet = document.createElement('div');
          sheet.className = 'pg-sheet';
          sheet.dataset.page = String(p + 1);
          sheet.style.top = `${p * (f.pageH + f.gap)}px`;
          sheet.style.width = `${f.pageW}px`;
          sheet.style.height = `${f.pageH}px`;
          if (f.folio !== null) {
            const no = document.createElement('span');
            no.className = 'pg-folio';
            no.style.top = `${f.folio}px`;
            no.style.left = `${f.folioX}px`;
            no.textContent = String(p + 1);
            sheet.append(no);
          }
          observer?.observe(sheet);
          // Its picture at once, where it was drawn for the sheet this one replaces.
          const pdf = furnishers.get(root);
          const had = pdf && kept.get(keyOf(pdf, f, p + 1));
          if (pdf && had) {
            sheet.dataset.furnished = keyOf(pdf, f, p + 1);
            near.push(sheet);
            show(sheet, had, f);
          }
          return sheet;
        }),
      );
    },
    destroy: () => {
      observer?.disconnect();
      kept.clear();
      repaints.delete(root);
      layer.remove();
    },
  };
}
