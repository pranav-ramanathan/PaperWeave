// Pages: a paragraph's lines (DESIGN 4.2, "Lines are data", as the view spike changed it:
// docs/pages-spike-view.md, change 3). We choose where every line ends; the browser only draws.
//
// A text block (a paragraph, a heading, a list item) is read as one string, its inline atoms as one
// object-replacement character each, so that an offset in the string is an offset in the node's
// content. `breakLines` chooses the line ends; `lineDecorations` turns them into decorations:
//
// - the block is `white-space: pre-wrap`, and each line one element that does not wrap (`pg-l`),
//   with a `word-spacing` that justifies it, as TeX does (one glue ratio per line);
// - a line that ends in a space, where the next line could not fit beside it, needs nothing
//   more: the browser wraps there, having no room. Elsewhere the end is a `<br>`, or a `<wbr>`
//   after a hyphen drawn by the style sheet (so it is in no text: not found or copied);
// - a screen reader reads by drawn lines, and must not hear a word in two halves (A11Y-WORDS). The
//   hyphen says the rest of the word on its line, and the next line's first piece of text, which
//   holds that rest, is `aria-hidden`: the hyphen's widget says the rest of that piece after its
//   break. All of it is said by the style sheet (`pages-view.css`, `.pg-hy`), so it is in no text
//   either, and no line gets one more element than it is drawn with;
// - where the next line is in another slice, the end is a block (`pg-jump`) whose margin moves
//   the flow to that slice's head (slices.ts says by how much).
//
// Two ways to choose the line ends (decision D1, both until gate G1; which one is on is
// `policy.ts`'s): `first-fit`, as a browser breaks (`breakLines`), and `tex`, TeX's own total fit
// with its hyphenation (`packages/layout`'s breaker, read through `texLines` here). `breakText`
// takes either, and keeps the lines it is told to keep (the lines above the caret while a block is
// typed in, DESIGN 4.2): only the rest is broken again.
//
// Emphasis (G1-F2). Where `\emph{…}` or `\textit{…}` ends before upright type, TeX puts its
// italic correction (`\/`) after the last italic letter, unless a `.` or `,` follows. A run
// carries it (`Run.italic`); it counts in every width here and is drawn as a margin on that
// letter, except where a line ends right after the emphasis: TeX breaks at the kern there, and
// the line leaves it out (packages/layout items.ts). And every font change is one more box the
// browser lays out and rounds on its own, so a line keeps a little room per box (`slackOf`).
import {
  breakParagraph,
  breaksAtOffsets,
  faceGlue,
  type FontRef,
  italicCorrection,
  type Item,
  LATEX_BREAK_PARAMS,
  type MetricsProvider,
  NOCORR,
  paragraphItems,
  type SpaceGlue,
  type TexItalicFace,
  type TextRun,
  type WordInput,
} from '@paperweave/layout';
import type { Prelude } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { Decoration } from '@tiptap/pm/view';
import type { CitationPieces } from './printed';
// Not in the package's index; the same module the layout worker's cache loads.
import { hyphenateEnglish } from '../../../../packages/layout/src/hyphenate.ts';

/** One line of a text block, as offsets into its content. */
export type Line = {
  from: number;
  /** Where the next line starts: after the spaces this one ends in, or inside a word. */
  to: number;
  /** Spaces at the end, which are in the line but take no room in it. */
  trail: number;
  /** The line ends inside a word and shows a hyphen that is not in the text. */
  hyphen: boolean;
  /** The first piece of the citation whose atom starts the next line, with its tail measured. */
  citation?: CitationPieces & { tailWidth: number };
  /** Added to every word space of the line so that it fills its width. 0: not stretched. */
  space: number;
  /** The line's width before that is added (its indent not counted, its hyphen counted). */
  natural: number;
  /**
   * A line of TeX's that its word spaces alone could not fit to its width (`fitLine`): its
   * letters, and the spaces' own width with them, are drawn at this share of their size. Absent:
   * at their size.
   */
  fit?: number;
  /**
   * `natural` as drawn with the letters at `fit` of their size, measured at that size (`atShare`);
   * its atoms, italic corrections and hyphen are at their own. Set with `fit`.
   */
  fitted?: number;
};

/** A CSS font, as `ctx.font` and the `font` property write it. */
export type FontKey = string;
/** The width of a string in a font, in CSS pixels. */
export type Measure = (text: string, font: FontKey) => number;

/** A stretch of a text block's content in one font, or one inline atom of a known width. */
export type Run = {
  from: number;
  to: number;
  font: FontKey;
  atom?: number;
  /** TeX's italic correction after the run, in pixels: it ends an `\emph` or `\textit`. */
  italic?: number;
};

/** A text block as the breaker reads it. */
export type Para = { text: string; runs: Run[] };

/** What an inline atom is in `Para.text`: one place, as in the document. */
export const ATOM = '￼';

/** An atom whose print TeX may break across a line end: a citation or a reference (printed.ts). */
export const splitsAcrossLines = (atom: PMNode | null | undefined): atom is PMNode =>
  atom?.type.name === 'cite' || atom?.type.name === 'ref';

/**
 * Where the word that goes on at `from` in a text block's text ends: at the first space, or the
 * first atom, from there on; else at the end of the text. A word is what spaces part, so its
 * punctuation is in it ("durability." ends after the full stop). (G1-F31: End on a line that
 * ends inside a word.)
 */
export function wordEnd(text: string, from: number): number {
  const rest = text.slice(from).search(/[\s\u00a0\ufffc]/);
  return rest < 0 ? text.length : from + rest;
}

/** The tie (`~`) as the projection writes it: a space no line may end at. */
const TIE = '\u00a0';

/** Characters that `word-spacing` widens: the spaces a line may break at and the tie (`~`). */
const isGap = (c: string) => c === ' ' || c === TIE;

/** The marks that set their text in italic, and add TeX's italic correction after it. */
const SLANTED = ['emph', 'textit'];

/**
 * Read a text block's inline content: its text, and the font of every stretch of it. `fontOf`
 * gives the font for a text node's marks; `atomWidth` the width of an inline atom as drawn.
 */
export function readPara(
  node: PMNode,
  fontOf: (marks: readonly string[]) => FontKey,
  atomWidth: (atom: PMNode) => number,
): Para {
  let text = '';
  const runs: Run[] = [];
  const slanted: boolean[] = [];
  node.forEach((child) => {
    const from = text.length;
    if (child.isText) {
      const marks = child.marks.map((m) => m.type.name);
      text += child.text!;
      runs.push({ from, to: text.length, font: fontOf(marks) });
      slanted.push(marks.some((m) => SLANTED.includes(m)));
    } else {
      text += ATOM;
      runs.push({ from, to: from + 1, font: '', atom: atomWidth(child) });
      slanted.push(false);
    }
  });
  // LaTeX's \maybe@ic: after the group, where the type is upright again and the next character
  // is not in \nocorrlist (the end of the block counts as \par, which is not).
  runs.forEach((r, i) => {
    if (!slanted[i] || slanted[i + 1] || NOCORR.includes(text[r.to] || '\n')) return;
    const px = italicPx(text.slice(r.from, r.to), r.font);
    if (px > 0) r.italic = px;
  });
  return { text, runs };
}

/** Whether a run's italic correction is in `[from, to)`: the run ends inside it, or ends the
 * block. A range that ends right after the run is a line ending at the kern, without it. */
const correctionIn = (r: Run, from: number, to: number, n: number) =>
  r.italic !== undefined && r.to > from && (r.to < to || (r.to === to && to === n));

/** The width of `[from, to)` of a paragraph, each stretch in its own font. */
export function widthOf(para: Para, from: number, to: number, measure: Measure): number {
  if (to <= from) return 0;
  let w = 0;
  // Runs are few and in order: a short walk from the first that reaches `from`.
  for (const r of para.runs) {
    if (r.to <= from) continue;
    if (r.from >= to) break;
    if (r.atom !== undefined) w += r.atom;
    else w += measure(para.text.slice(Math.max(from, r.from), Math.min(to, r.to)), r.font);
    if (correctionIn(r, from, to, para.text.length)) w += r.italic!;
  }
  return w;
}

/**
 * The room a line of `[from, to)` keeps at its end. The browser lays out each inline box of a
 * line (a stretch in one font, the letter that carries an italic correction) on its own, and
 * rounds each one's width to its layout unit (1/64 px): a line of several boxes set to the last
 * hundredth of a pixel can come out a few hundredths wider than measured, and wrap at a box's
 * edge (measured: 0.04 px over on a line of three). So each box keeps `SLACK`.
 */
export function slackOf(para: Para, from: number, to: number): number {
  let boxes = 1;
  let first = true;
  for (const r of para.runs) {
    if (r.to <= from) continue;
    if (r.from >= to) break;
    if (!first) boxes++;
    first = false;
    if (correctionIn(r, from, to, para.text.length)) boxes++;
  }
  return SLACK * boxes;
}

/** How a block's lines are set. */
export type Setting = {
  /** The width of every line, in CSS pixels. */
  width: number;
  /** Taken off the first line (the paragraph indent). */
  indent: number;
  /** Lines but the last are stretched to the full width (TeX's justification). */
  justify: boolean;
  /**
   * The paper's interword glue in its body font, in CSS pixels: TeX's `\fontdimen2` to `4` and
   * `7`, not the drawn face's space character. The `tex` policy breaks with it; without it, the
   * glue is the face's space (see `metricsOf`), which a stand-in face can make far too tight.
   */
  space?: SpaceGlue | null;
};

/** Room left at a justified line's end, so that rounding in the browser never wraps it. */
const SLACK = 0.02;

/** How a block's lines are chosen: as a browser would, or as TeX does (decision D1). */
export type BreakPolicy = 'first-fit' | 'tex';

/** TeX's paragraph settings from the build, with lengths in TeX points. */
export type TexBreaks = Pick<
  Prelude,
  'tolerance' | 'pretolerance' | 'hyphenpenalty' | 'emergencystretch'
>;

/** A line to keep as it was: one `breakText` made for the same setting, its text unchanged since.
 * Where it still starts and ends where it did, it is kept as the very object, not set again. */
export type Kept = Line;

export type BreakOptions = {
  /** Default `first-fit`. */
  policy?: BreakPolicy;
  tex?: TexBreaks;
  /**
   * Lines to keep at the block's start, in order: the lines above the caret while the block is
   * typed in (DESIGN 4.2), whose text has not changed. Each is kept while it still ends where it
   * can end in the same way (after spaces, or inside a word with a hyphen); the first that does
   * not, and every line after it, is broken again.
   */
  frozen?: readonly Kept[];
  /**
   * Whether to keep TeX's lines where one is too wide as drawn, asked only then. `canWrap`
   * reports an overfull line after the frozen prefix with room for a break between words.
   */
  overfull?: (canWrap: boolean) => boolean;
  /** Whether an overfull retry can start after the lines that already fit. */
  keepFittingPrefix?: () => boolean;
};

/** A text block's lines, and how many of them were kept frozen. */
export type Broken = {
  lines: Line[];
  frozen: number;
  /** TeX's lines were too wide as drawn, and these are looser ones (`breakText`). */
  loose?: boolean;
};

/**
 * Break a text block into lines by the policy given, keeping the frozen lines asked for. The last
 * line is not stretched, a line always ends after all the spaces at a break, and an empty block
 * has one empty line, by either policy.
 */
export function breakText(
  para: Para,
  set: Setting,
  measure: Measure,
  opts: BreakOptions = {},
): Broken {
  const split = opts.frozen?.findLastIndex((line) => line.citation) ?? -1;
  if (split >= 0) return breakContinuation(para, set, measure, opts, split);
  if (opts.policy === 'tex' && /[^ \u00a0]/.test(para.text)) {
    const tex = texLines(para, set, measure, opts.frozen ?? [], opts.tex);
    const firstOverfull = tex.lines.findIndex((line, i) => lineTooWide(para, line, set, i));
    if (firstOverfull < 0) return tex;
    if (opts.overfull?.(canBreakOverfull(para, tex.lines, set, tex.frozen))) return tex;
    // A line TeX's model lets be wider than the page draws it (its last pass keeps overfull
    // lines; with a command at the PDF's width, CellFormer's paragraph did): TeX's lines with
    // any looseness allowed (`\sloppy`), which never runs a line past its column where another
    // break can be had. Where one still is, after the lines kept frozen, first fit's.
    // A wide source command can spoil the line that holds it without spoiling those above it.
    // Hold those earlier lines for this retry only; the view tracks only the caret's frozen lines.
    const prefix = opts.keepFittingPrefix?.()
      ? tex.lines.slice(0, Math.max(tex.frozen, firstOverfull))
      : null;
    const sloppy = texLines(para, set, measure, prefix ?? opts.frozen ?? [], {
      ...opts.tex,
      tolerance: 10000,
    });
    if (!tooWide(para, sloppy.lines, set))
      return { ...sloppy, frozen: Math.min(tex.frozen, sloppy.frozen), loose: true };
    const kept = prefix ?? tex.lines.slice(0, tex.frozen);
    return { frozen: tex.frozen, lines: firstFit(para, set, measure, kept), loose: true };
  }
  // First fit never breaks inside a word or at a tie: a kept line must end after spaces.
  const kept: Line[] = [];
  let from = 0;
  for (const k of opts.frozen ?? []) {
    const end = keptEnd(para.text, from, k);
    if (!end || end.hyphen) break;
    if (k.from === from && k.trail === end.trail) kept.push(k);
    else {
      const avail = set.width - (kept.length ? 0 : set.indent);
      const natural = widthOf(para, from, end.to - end.trail, measure);
      kept.push(finish(para, from, end.to, end.trail, false, natural, avail, set.justify));
    }
    from = end.to;
  }
  return { lines: firstFit(para, set, measure, kept), frozen: kept.length };
}

/**
 * The head of a continued citation is already fixed above the caret. Break from its tail, with
 * the atom at that piece's width and every offset still referring to the one source node.
 */
function breakContinuation(
  para: Para,
  set: Setting,
  measure: Measure,
  opts: BreakOptions,
  split: number,
): Broken {
  const frozen = opts.frozen!;
  const { to: start, citation } = frozen[split];
  const runs = para.runs
    .filter((run) => run.to > start)
    .map((run) => ({
      ...run,
      from: Math.max(0, run.from - start),
      to: run.to - start,
      ...(run.from === start && { atom: citation!.tailWidth }),
    }));
  const before = frozen.slice(split + 1);
  const shifted = before.map((line) => ({ ...line, from: line.from - start, to: line.to - start }));
  const broken = breakText({ text: para.text.slice(start), runs }, { ...set, indent: 0 }, measure, {
    ...opts,
    frozen: shifted,
  });
  const lines = broken.lines.map((line, i) =>
    line === shifted[i] ? before[i] : { ...line, from: line.from + start, to: line.to + start },
  );
  return {
    ...broken,
    lines: [...frozen.slice(0, split + 1), ...lines],
    frozen: split + 1 + broken.frozen,
  };
}

/**
 * Where a kept line ends in the text as it is now, or null if it can no longer end there in the
 * way it did: the next line must start with something, and a line that ended after spaces must
 * still, one that ended inside a word (a hyphen, or after a dash) must still be inside one.
 */
function keptEnd(text: string, from: number, k: Kept) {
  const { to } = k;
  if (to <= from || to >= text.length || text[to] === ' ') return null;
  let trail = 0;
  while (to - trail > from && text[to - trail - 1] === ' ') trail++;
  if (trail === to - from) return null;
  if (k.trail > 0 !== trail > 0 || (k.hyphen && trail > 0)) return null;
  if (trail === 0 && (text[to - 1] === TIE || text[to] === TIE)) return null;
  return { to, trail, hyphen: k.hyphen };
}

/**
 * Break a text block into lines by first fit: each line takes as many words as fit. The last line
 * is not stretched. A line always ends after all the spaces at a break, so no line but the first
 * starts with one. A word wider than the line stands on a line of its own. An empty block has one
 * empty line.
 */
export function breakLines(para: Para, set: Setting, measure: Measure): Line[] {
  return firstFit(para, set, measure, []);
}

/**
 * How far the sum of a line's words, each measured alone, may be from the line measured whole:
 * a kern between a word's last letter and the space after it, and the rounding of each piece.
 * Far less than this in any text face; the decisions taken on the sum are taken only outside it.
 */
const pieceError = (width: number) => 2 + 0.03 * width;

/**
 * First fit, after the lines already set (`lines`, which it adds to).
 *
 * Whether a word still fits is decided on the line measured whole, as the browser sets it, so
 * that kerns across a space count. Measuring every line again at every word is most of the cost
 * of laying out a paper (each is a new string, never cached): so the line is first summed from
 * its words with the space before each (`" word"`, short and met again and again, so cached), and
 * measured whole only where that sum is within `pieceError` of the line's end, and once more for
 * the natural width of the line as it ends. The lines are the ones measuring every word would give.
 */
function firstFit(para: Para, set: Setting, measure: Measure, lines: Line[]): Line[] {
  const { text } = para;
  const n = text.length;
  let from = lines.length ? lines[lines.length - 1].to : 0;
  let avail = set.width - (lines.length ? 0 : set.indent);
  // The natural width of what the line holds so far, without its spaces at the end: summed from
  // its pieces, and whether that is the line measured whole.
  let x = 0;
  let exact = true;
  const end = (to: number, trail: number, last: boolean) => {
    // The line ends after `held`: its natural width is the line measured whole.
    const natural = exact ? x : widthOf(para, from, held, measure);
    lines.push(finish(para, from, to, trail, false, natural, avail, set.justify && !last));
    from = to;
    avail = set.width;
    x = 0;
    exact = true;
  };
  let i = from;
  // Where what the line holds so far ends (`x` is its width).
  let held = from;
  while (i < n) {
    let j = i;
    while (j < n && text[j] === ' ') j++;
    let k = j;
    while (k < n && text[k] !== ' ') k++;
    // The line as it would be with this word.
    let w: number;
    if (i === from) w = widthOf(para, from, k, measure);
    else {
      const sum = x + widthOf(para, i, k, measure);
      const err = pieceError(sum);
      if (sum + err <= avail + 0.01) {
        // Fits, whatever the kerns: the line is not measured.
        x = sum;
        exact = false;
        held = i = k;
        continue;
      }
      // Clearly too wide, or near the end: then measured whole.
      w = sum - err > avail + 0.01 ? Infinity : widthOf(para, from, k, measure);
      if (w > avail + 0.01) {
        end(j, j - i, false);
        held = i = j;
        continue;
      }
    }
    x = w;
    exact = true;
    held = i = k;
  }
  end(n, 0, true);
  return lines;
}

// ---------------------------------------------------------------- The `tex` policy

/** CSS pixels to TeX points: the breaker works in TeX's units, so its tolerances are TeX's. */
const PT = (72 / 96) * (72.27 / 72);

/** The font name an inline atom's run is given: its width is the run's `size`, in pixels. */
const ATOM_FONT = '\u0000atom';

/** The served italic faces whose TeX numbers are known (packages/layout texfonts.ts), by the
 * first family of a font's stack: the face and its bold. */
const TEX_ITALIC: Record<string, [TexItalicFace, TexItalicFace]> = {
  'PW Latin Modern': ['cmti10', 'cmbxti10'],
  'PW TeX Gyre Termes': ['ptmri7t', 'ptmbi7t'],
};

/** The TeX italic face a CSS font is (as `readFonts` in view.ts writes it: style, weight, size
 * in pixels, family stack), and its size; null for an upright face or one not known. */
function texItalicOf(font: FontKey): { face: TexItalicFace; px: number } | null {
  const m = /^(\S+) (\S+) ([\d.]+)px (.+)$/.exec(font);
  if (!m || (m[1] !== 'italic' && m[1] !== 'oblique')) return null;
  const faces =
    TEX_ITALIC[
      m[4]
        .split(',')[0]
        .trim()
        .replace(/^["']|["']$/g, '')
    ];
  if (!faces) return null;
  const bold = m[2] === 'bold' || Number(m[2]) >= 600;
  return { face: faces[bold ? 1 : 0], px: Number(m[3]) };
}

/** TeX's italic correction after `text` in `font`, in pixels: 0 where the face is not known. */
function italicPx(text: string, font: FontKey): number {
  const tex = texItalicOf(font);
  return tex ? italicCorrection(text, tex.face) * tex.px : 0;
}

/**
 * The page's fonts as the breaker reads them: widths from the canvas that measures what the page
 * draws (`measure`), and a space's glue as XeTeX gives a font it loads by name (stretch a half,
 * shrink and extra a third of the space), which is also TeX's ratio in Computer Modern roman.
 * An italic face whose TeX numbers are known has TeX's ratios (cmti10's are 3/7 and 2/7) and
 * its italic corrections.
 */
function metricsOf(measure: Measure, body: FontKey): MetricsProvider {
  const space = (font: FontKey) => {
    const width = measure(' ', font) * PT;
    const tex = texItalicOf(font);
    if (!tex) return { width, stretch: width / 2, shrink: width / 3, extra: width / 3 };
    const g = faceGlue(tex.face);
    const r = width / g.space;
    return { width, stretch: g.stretch * r, shrink: g.shrink * r, extra: g.extra * r };
  };
  return {
    has: () => true,
    width(text, font) {
      if (font.name !== ATOM_FONT) return measure(text, font.name) * PT;
      let atoms = 0;
      for (const c of text) if (c === ATOM) atoms++;
      return atoms * font.size * PT;
    },
    space: (font) => space(font.name === ATOM_FONT ? body : font.name),
    italic: (text, font) => (font.name === ATOM_FONT ? 0 : italicPx(text, font.name) * PT),
  };
}

const fontRef = (run: Run): FontRef =>
  run.atom === undefined ? { name: run.font, size: 1 } : { name: ATOM_FONT, size: run.atom };

/** The block's words, as the breaker's items are made from: text between spaces and ties. */
function wordsOf(para: Para): WordInput[] {
  const { text, runs } = para;
  const n = text.length;
  const words: WordInput[] = [];
  let r = 0;
  let i = 0;
  while (i < n) {
    while (i < n && isGap(text[i])) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && !isGap(text[j])) j++;
    const parts: TextRun[] = [];
    while (r < runs.length && runs[r].to <= i) r++;
    for (let k = r; k < runs.length && runs[k].from < j; k++) {
      const run = runs[k];
      parts.push({
        text: text.slice(Math.max(i, run.from), Math.min(j, run.to)),
        font: fontRef(run),
        // Its italic correction, where the run ends in this word (the items place it).
        ...(run.italic && run.to <= j ? { italic: true } : {}),
      });
    }
    let g = j;
    let tie = false;
    while (g < n && isGap(text[g])) if (text[g++] === TIE) tie = true;
    words.push({ runs: parts, from: i, to: j, ...(tie && g < n ? { tie } : {}) });
    i = g;
  }
  return words;
}

/** The text font most of a block is in: the space between words in two fonts is its. */
function bodyOf(para: Para): FontKey {
  const count = new Map<FontKey, number>();
  let best = '';
  let most = -1;
  for (const r of para.runs) {
    if (r.atom !== undefined) continue;
    const c = (count.get(r.font) ?? 0) + r.to - r.from;
    count.set(r.font, c);
    if (c > most) [best, most] = [r.font, c];
  }
  return best;
}

/** Where the line after a break at item `end` starts in the text: its first box's offset. */
function nextFrom(items: readonly Item[], end: number, n: number): number {
  for (let i = end + 1; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'box' && it.from !== undefined) return it.from;
  }
  return n;
}

/**
 * Break a text block by TeX's total fit (`packages/layout`'s breaker, the paper's parameters,
 * TeX's English hyphenation), keeping the frozen lines that still end where they did.
 * The breaker chooses the line ends with TeX's widths and glue; each line is then drawn with one
 * word spacing that makes what the browser draws fill it, as for first fit, which may be negative
 * (TeX shrinks a line's spaces as well as stretching them, the last line's too).
 */
function texLines(
  para: Para,
  set: Setting,
  measure: Measure,
  frozen: readonly Kept[],
  settings: TexBreaks = {},
): Broken {
  const { text } = para;
  const n = text.length;
  const body = bodyOf(para);
  const {
    tolerance = LATEX_BREAK_PARAMS.tolerance,
    pretolerance = LATEX_BREAK_PARAMS.pretolerance,
    emergencystretch = LATEX_BREAK_PARAMS.emergencystretch,
    hyphenpenalty,
  } = settings;
  // Between words of the body font, TeX's own glue where the setting has it: TeX's space is a
  // number of the font (\fontdimen2-4), not the width of a space character. A face that stands in
  // for the paper's own (the app's serif, before the look has come) has a space of 0.2 em where
  // Computer Modern's is a third; breaking with that, a paragraph has too little stretch and
  // shrink to fit TeX's tolerance and the last pass keeps an overfull line, as TeX would with it.
  const glue = set.space;
  const items = paragraphItems(wordsOf(para), {
    metrics: metricsOf(measure, body),
    indent: set.indent * PT,
    hyphenate: hyphenateEnglish,
    ...(hyphenpenalty === undefined ? {} : { hyphenpenalty }),
    body: { name: body, size: 1 },
    ...(glue
      ? {
          bodySpace: {
            width: glue.width * PT,
            stretch: glue.stretch * PT,
            shrink: glue.shrink * PT,
            extra: glue.extra * PT,
          },
        }
      : {}),
  });
  // The frozen lines that can still end as they did, as the breaks that end them.
  const ends: number[] = [];
  let at = 0;
  for (const k of frozen) {
    const end = keptEnd(text, at, k);
    if (!end) break;
    ends.push(end.to - end.trail);
    at = end.to;
  }
  const breaks = ends.length ? breaksAtOffsets(items, ends) : [];
  const result = breakParagraph(items, set.width * PT, {
    policy: 'tex',
    frozen: breaks,
    params: { tolerance, pretolerance, emergencystretch },
  });
  const face = measure(' ', body);
  const lines: Line[] = [];
  let from = 0;
  result.lines.forEach((l, li) => {
    const last = li === result.lines.length - 1;
    const to = last ? n : nextFrom(items, l.end, n);
    const trail = last || l.hyphen ? 0 : Math.max(0, to - (l.to ?? to));
    // A frozen line that is where it was: the same line, its text unchanged.
    const was = li < result.frozen ? frozen[li] : undefined;
    if (
      was &&
      was.from === from &&
      was.to === to &&
      was.trail === trail &&
      was.hyphen === l.hyphen
    ) {
      lines.push(was);
      from = to;
      return;
    }
    const avail = set.width - (li === 0 ? set.indent : 0);
    lines.push(
      texLine(para, from, to, trail, l.hyphen, avail, set.justify && !last, measure, face),
    );
    from = to;
  });
  return { lines, frozen: result.frozen };
}

/** A line's width as drawn: its letters at their size (`fit`), its spaces stretched. */
export function drawnWidth(para: Para, l: Line): number {
  let gaps = 0;
  for (let c = l.from; c < l.to - l.trail; c++) if (isGap(para.text[c])) gaps++;
  return (l.fitted ?? l.natural) + l.space * gaps;
}

const lineTooWide = (para: Para, l: Line, set: Setting, i: number) =>
  drawnWidth(para, l) > set.width - (i === 0 ? set.indent : 0) + 0.01;

/** Whether an overfull line has a word break after the lines that are to stay in place. */
export function canBreakOverfull(para: Para, lines: readonly Line[], set: Setting, from = 0) {
  return lines.some(
    (line, i) =>
      i >= from &&
      lineTooWide(para, line, set, i) &&
      para.text.slice(line.from, line.to - line.trail).includes(' '),
  );
}

/**
 * Whether any of a block's lines is wider than its room even fitted as far as it may be
 * (`fitLine`): the page draws the text wider than TeX's lines or TeX's model of them have it (a
 * stand-in face, a command drawn wider than it printed). Such lines are never drawn (G1-F18):
 * they ran past the column, or wrapped inside a box made for their number and hid the rest of
 * the paragraph. A block pinned on such lines is set on the page's own (settle.ts), and TeX's
 * breaker gives way to first fit (`breakText`). A hundredth of a pixel is rounding, not room.
 */
export function tooWide(para: Para, lines: readonly Line[], set: Setting): boolean {
  return lines.some((l, i) => lineTooWide(para, l, set, i));
}

/**
 * How far a word space may be drawn from the face's own, as shares of it: a third less, TeX's
 * least (the shrink of Computer Modern's and of Times's space), and as much again, where a space
 * reads as a hole. A space is never drawn outside them, so that the words of a line of TeX's
 * stand as far apart as TeX may set them, whatever the page's face makes of its width.
 */
export const SHRINK = 1 / 3;
export const STRETCH = 1;

/**
 * How much smaller or larger a line's letters may be drawn where its word spaces cannot take
 * what is left of its width (`fitLine`). TeX with microtype draws its glyphs up to 2% narrower or
 * wider to fit a line; the page's face, measured, differs from TeX's metrics by a few tenths of
 * a percent more. Three percent is not seen as a smaller type.
 */
export const FIT = 0.03;

/**
 * How a line of TeX's is fitted to its room (`room`): by its word spaces (`gaps` of them, the
 * face's own `face` wide) as far as `SHRINK` and `STRETCH` let them go; what they cannot take is
 * taken out of the letters, or given to them, within `FIT`. `sized` is the width that is drawn
 * with the letters (the spaces' own in it), `fixed` the rest of the line; `at` gives `sized` as
 * drawn at a share of its size (`atShare`). Gives the word spacing added to each space, the
 * letters' share of their size (`Line.fit`) and the line's width so drawn before its spacing
 * (`Line.fitted`). Where even that is not enough the spaces stay at their least or most: the line
 * is then wider than its room (`tooWide`), or ends short of it. A line without spaces is only
 * narrowed.
 */
export function fitLine(
  sized: number,
  fixed: number,
  gaps: number,
  face: number,
  room: number,
  at: (share: number) => number = (share) => share * sized,
): { space: number; fit: number; drawn: number } {
  const least = (1 - SHRINK) * face;
  const most = (1 + STRETCH) * face;
  let fit = 1;
  let drawn = sized;
  if (sized - gaps * face > 0) {
    const plain = room - sized - fixed;
    const narrow = gaps ? plain < gaps * (least - face) : plain < 0;
    if (narrow || (gaps && plain > gaps * (most - face))) {
      // The share that draws every space at `gap`: the letters without their spaces then take
      // `want`. Drawn at a share of their size they are not that share of their width: the
      // browser's width moves in steps as the size does (`atShare`), and a share within a step
      // of their size may draw them as wide as at it. So the share is found from what they
      // measure at it, going on from there by a step that doubles, until the spaces are inside.
      // Kept to four places, as the style writes it, on the side that keeps them so.
      const want = room - fixed - gaps * (narrow ? least : most);
      const round = narrow ? Math.floor : Math.ceil;
      const away = narrow ? -1 : 1;
      let letters = sized - gaps * face;
      for (let step = 1e-4; ; step *= 2) {
        const guess = round(((fit * want) / letters) * 1e4) / 1e4;
        const further = Math.round(away * Math.max(away * guess, away * fit + step) * 1e4) / 1e4;
        const next = Math.min(1 + FIT, Math.max(1 - FIT, further));
        if (next === fit) break;
        fit = next;
        drawn = at(fit);
        letters = drawn - gaps * fit * face;
        if (narrow ? letters <= want : letters >= want) break;
      }
    }
  }
  if (!gaps) return { space: 0, fit, drawn: drawn + fixed };
  const space = (room - drawn - fixed) / gaps;
  return {
    space: Math.min(most - fit * face, Math.max(least - fit * face, space)),
    fit,
    drawn: drawn + fixed,
  };
}

/** The size a CSS font names, in pixels. */
const FONT_PX = /(\d*\.?\d+)px/;

/**
 * `measure` for text drawn at `share` of its font's size (`Line.fit`), measured at that size: the
 * browser rounds each glyph's advance to its layout unit at the size it draws it (1/64 px), so
 * letters at 98% of their size are not 98% of their width, by up to half a pixel over a line
 * (measured in Chromium: Termes at 13 to 27 px, shares 0.97 to 1.03). A font that names no size
 * (a test's, a font table's) is scaled.
 */
export function atShare(measure: Measure, share: number): Measure {
  return (text, font) => {
    const px = FONT_PX.exec(font);
    return px
      ? measure(text, font.replace(FONT_PX, `${+px[1] * share}px`))
      : share * measure(text, font);
  };
}

/**
 * A line of TeX's, `[from, to)` of a block with `trail` spaces at its end, set in `avail`: a
 * justified one (`justify`) fitted to its width as TeX fitted it (`fitLine`), and any line wider
 * than its room fitted into it (TeX shrinks the last line and an unjustified one too). `face` is
 * the space of the block's body face. Used for TeX's breaks here and for a build's (settle.ts).
 */
export function texLine(
  para: Para,
  from: number,
  to: number,
  trail: number,
  hyphen: boolean,
  avail: number,
  justify: boolean,
  measure: Measure,
  face: number,
  atomDelta = 0,
): Line {
  const end = to - trail;
  const dash = hyphen ? measure('-', fontAt(para, to)) : 0;
  const natural = widthOf(para, from, end, measure) + dash + atomDelta;
  // Room left at the line's end: a little per box the line is drawn in (`slackOf`).
  const room = avail - slackOf(para, from, end);
  if (!justify && natural <= room) return { from, to, trail, hyphen, space: 0, natural };
  let gaps = 0;
  let fixed = dash + atomDelta;
  for (let c = from; c < end; c++) if (isGap(para.text[c])) gaps++;
  for (const r of para.runs) {
    if (r.to <= from) continue;
    if (r.from >= end) break;
    if (r.atom !== undefined) fixed += r.atom;
    if (correctionIn(r, from, end, para.text.length)) fixed += r.italic!;
  }
  // The letters at a share of their size, measured so: what of the line is not at its own size.
  const at = (share: number) =>
    widthOf(para, from, end, atShare(measure, share)) - fixed + dash + atomDelta;
  const { space, fit, drawn } = fitLine(natural - fixed, fixed, gaps, face, room, at);
  return { from, to, trail, hyphen, space, natural, ...(fit !== 1 ? { fit, fitted: drawn } : {}) };
}

/**
 * The least a word space may be drawn at, as a share of the face's space, for a line to count as
 * drawn as the PDF has it (G1-F27). TeX never shrinks a space below two thirds (Computer
 * Modern's shrink is a third); a line drawn tighter than half a space is TeX's line squeezed to
 * fit something the page draws wider than the PDF does, and reads as words run together
 * ("forthecovarianceofarandomvector"): the status counts it.
 */
export const MIN_SPACE = 1 / 2;

/**
 * The first line of a block whose word spaces are drawn below `MIN_SPACE` of its body face's
 * space, or -1. Pure arithmetic on the lines as set: nothing is drawn or read.
 */
export function squeezedLine(para: Para, lines: readonly Line[], measure: Measure): number {
  const body = bodyOf(para);
  if (!body) return -1;
  const face = measure(' ', body);
  return lines.findIndex((l) => (l.fit ?? 1) * face + l.space < MIN_SPACE * face - 0.01);
}

/** A line, its word spaces counted and its stretch worked out (never below the face's). */
function finish(
  para: Para,
  from: number,
  to: number,
  trail: number,
  hyphen: boolean,
  natural: number,
  avail: number,
  stretch: boolean,
): Line {
  const { text } = para;
  let gaps = 0;
  for (let c = from; c < to - trail; c++) if (isGap(text[c])) gaps++;
  const room = avail - natural - slackOf(para, from, to - trail);
  const space = stretch && gaps ? Math.max(0, room / gaps) : 0;
  return { from, to, trail, hyphen, space, natural };
}

/**
 * Hold line ends so they do not redraw text an input method is composing, or an open field.
 * Composition maps the ends with the text. A field changes only atom widths: with the same node
 * and setting (`sameNode`), keep the exact fit of the lines whose widths did not change.
 * Null if the old ends no longer fit the text.
 */
export function keepLines(
  para: Para,
  old: readonly Line[],
  map: (offset: number) => number,
  set: Setting,
  measure: Measure,
  sameNode?: Para,
): Line[] | null {
  const { text } = para;
  const changedAtoms = sameNode?.runs.filter((run, i) => run.atom !== para.runs[i].atom);
  const lines: Line[] = [];
  let from = 0;
  for (let li = 0; li < old.length; li++) {
    const line = old[li];
    const last = li === old.length - 1;
    const to = last ? text.length : map(line.to);
    if (to < from || to > text.length) return null;
    if (
      changedAtoms &&
      from === line.from &&
      to === line.to &&
      !changedAtoms.some((run) => run.from >= from && run.from < to)
    ) {
      lines.push(line);
      from = to;
      continue;
    }
    let trail = 0;
    while (!last && to - trail > from && text[to - trail - 1] === ' ') trail++;
    const hyphen = !last && line.hyphen;
    const natural =
      widthOf(para, from, to - trail, measure) + (hyphen ? measure('-', fontAt(para, to)) : 0);
    const avail = set.width - (li === 0 ? set.indent : 0);
    lines.push(finish(para, from, to, trail, hyphen, natural, avail, set.justify && !last));
    from = to;
  }
  return lines;
}

const fontAt = (para: Para, at: number) =>
  para.runs.find((r) => r.from < at && r.to >= at && r.atom === undefined)?.font ?? '';

/** Where the lines of a block are set, beyond their ends: what `lineDecorations` needs. */
export type LineSetting = {
  /** Lines are elements that do not wrap, in a block that does (`pre-wrap`): find-in-page
   * finds a phrase across a line end. Off: every line end is a `<br>` (spike's `ends=hard`). */
  soft: boolean;
  citationRows?: boolean;
  /** The block is split across slices: it is as wide as the text block, and each of its lines
   * is set in to its column (spike change 1). */
  split: boolean;
  /** The width the lines are set in, to tell whether two lines could stand on one row. */
  width: number;
  /** For a line that has one: the jump in the flow before it, to the head of its slice. */
  jumpBefore(li: number): number | null;
  /** The column of a line's slice (0 in one column). */
  column(li: number): number;
};

/** Ends that need no element: a line that ends in spaces, too wide to share a row with the next. */
const wraps = (lines: readonly Line[], li: number, s: LineSetting) =>
  s.soft && !s.split && lines[li].natural + lines[li + 1].natural > s.width + 1;

/**
 * The decorations of a text block's lines: one inline decoration per line (`pg-l`, with its word
 * spacing), a widget at each line end that needs one, and the italic corrections of `para`'s runs
 * the lines count (a margin after the letter). `pos` is where the block's content starts in the
 * document.
 */
export function lineDecorations(
  pos: number,
  lines: readonly Line[],
  s: LineSetting,
  para?: Para,
): Decoration[] {
  const out: Decoration[] = [];
  for (const r of para?.runs ?? []) {
    if (r.italic === undefined) continue;
    const line = lines.find((l) => l.from < r.to && r.to <= l.to);
    if (!line || !correctionIn(r, line.from, line.to - line.trail, para!.text.length)) continue;
    // The run's last letter (both halves of one outside the basic plane).
    const at = /[\udc00-\udfff]/.test(para!.text[r.to - 1]) ? r.to - 2 : r.to - 1;
    out.push(
      Decoration.inline(pos + at, pos + r.to, {
        class: 'pg-ic',
        style: `margin-right:${r.italic.toFixed(3)}px`,
      }),
    );
  }
  // The spaces a line ends in are outside its element, in the block (`pre-wrap`), where they
  // hang past the column. Inside it (`pre`) they would not: the line would be a space wider
  // than its column and wrap where it changes font, at an emphasis (G1-F2). With every end a
  // `<br>` (`soft` off), the element is the whole line.
  const ends = lines.map((line) => (!s.soft ? line.to : line.to - line.trail));
  // What the hyphen at a line's end says, for a screen reader: see `goesOn`.
  const said = lines.map((line, li) =>
    line.hyphen && para && li < lines.length - 1
      ? goesOn(para, lines[li + 1].from, ends[li + 1])
      : null,
  );
  lines.forEach((line, li) => {
    const column = s.split ? s.column(li) : 0;
    if (column > 0) {
      // Inline decorations split around marks and atoms. Shift the line once at its start.
      out.push(
        Decoration.widget(
          pos + line.from,
          () => {
            const offset = document.createElement('span');
            offset.className = 'pg-column-offset';
            offset.setAttribute('aria-hidden', 'true');
            return offset;
          },
          { side: 1, key: 'column-offset', ignoreSelection: true },
        ),
      );
    }
    if (li < lines.length - 1) {
      const jump = s.jumpBefore(li + 1);
      const soft = !s.citationRows && wraps(lines, li, s);
      if (line.citation) {
        const pieces = line.citation;
        out.push(
          Decoration.widget(
            pos + line.to,
            (view, getPos) => {
              const first = document.createElement('span');
              first.className = 'pg-l pw-c pg-cite-head';
              first.dataset.line = '';
              first.textContent = pieces.head;
              first.setAttribute('aria-hidden', 'true');
              first.onmousedown = (event) => {
                const at = getPos();
                if (
                  at === undefined ||
                  event.button !== 0 ||
                  !splitsAcrossLines(view.state.doc.nodeAt(at))
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
                view.focus();
              };
              first.ondblclick = (event) => {
                const at = getPos();
                const atom = at === undefined ? null : view.state.doc.nodeAt(at);
                if (event.button !== 0 || at === undefined || !splitsAcrossLines(atom)) return;
                view.someProp('handleDoubleClickOn', (handle) =>
                  handle(view, at, atom, at, event, true),
                );
              };
              return first;
            },
            { side: -2, key: 'cite-head:' + pieces.head, marks: [], ignoreSelection: true },
          ),
          Decoration.node(
            pos + line.to,
            pos + line.to + 1,
            { 'data-citation-tail': pieces.tail, 'data-citation-text': pieces.text },
            { citationTail: pieces },
          ),
        );
      }
      // Where the line may wrap after the spaces it ends in, the browser wraps there itself.
      if (!(soft && line.trail && !line.hyphen && jump === null))
        out.push(
          Decoration.widget(
            pos + line.to,
            lineEnd(line.hyphen, jump, soft, said[li], s.citationRows),
            {
              side: -1,
              key: `${line.hyphen ? 'hy' : 'br'}${jump ?? ''}${soft ? 's' : ''}${s.citationRows ? 'c' : ''}${said[li] ? `:${said[li]!.rest}:${said[li]!.after}` : ''}`,
            },
          ),
        );
    }
    const spacing = line.space !== 0 ? `word-spacing:${line.space.toFixed(3)}px` : '';
    const attrs = { class: 'pg-l', 'data-line': '', ...(spacing ? { style: spacing } : {}) };
    const to = ends[li];
    // The piece the hyphen before says is hidden; it ends where the line's element is already
    // parted (`goesOn`), so the line is drawn with the same elements as before.
    const hidden = li > 0 ? (said[li - 1]?.end ?? line.from) : line.from;
    const piece = (from: number, end: number, a: Record<string, string>) => {
      if (line.fit === undefined || !para) {
        out.push(Decoration.inline(pos + from, pos + end, a));
        return;
      }
      // A fitted line's letters are drawn at their share of their size (`Line.fit`), and its
      // spaces' own width with them. On its text only: the editor puts a decoration's attributes
      // on an atom's own element, which is drawn at its size (`Line.fitted`).
      const sized = {
        ...a,
        style: `${spacing}${spacing ? ';' : ''}font-size:${+line.fit.toFixed(4)}em`,
      };
      let start = from;
      for (let c = from; c <= end; c++) {
        if (c < end && para.text[c] !== ATOM) continue;
        if (c > start) out.push(Decoration.inline(pos + start, pos + c, sized));
        if (c < end) out.push(Decoration.inline(pos + c, pos + c + 1, a));
        start = c + 1;
      }
    };
    if (hidden > line.from)
      piece(line.from, hidden, { ...attrs, class: 'pg-l pg-hy-next', 'aria-hidden': 'true' });
    if (to > hidden) piece(hidden, to, attrs);
  });
  return out;
}

/** What a hyphen says to a screen reader (`goesOn`). */
type Said = { rest: string; after: string; end: number };

/**
 * Where a word broken by a hyphen goes on, at `from` on the next line, for a screen reader: the
 * `rest` of the word, said by the hyphen on the line before, and the text `after` it, said after
 * the break, up to `end`, where the next line's first piece ends. That piece (up to the end of
 * the text node `from` is in, or `to`, where the line's element ends) is hidden from the reader,
 * so the word is said whole and once. Null where the line goes on with no text (an atom).
 */
export function goesOn(para: Para, from: number, to: number): Said | null {
  const run = para.runs.find((r) => r.from <= from && from < r.to);
  if (!run || run.atom !== undefined) return null;
  const end = Math.min(run.to, to);
  if (end <= from) return null;
  const word = Math.min(wordEnd(para.text, from), end);
  return { rest: para.text.slice(from, word), after: para.text.slice(word, end), end };
}

/**
 * The end of a line: a break, after a hyphen if the line ends inside a word. Where the next line
 * is in another slice the break is a block, whose margin moves the flow there. The hyphen says
 * the rest of its word (`said`) to a screen reader, and what follows it on the next line, in
 * place of the piece hidden there.
 */
function lineEnd(
  hyphen: boolean,
  jump: number | null,
  soft: boolean,
  said: Said | null,
  citationRows?: boolean,
) {
  return () => {
    let end: HTMLElement;
    if (jump === null) {
      end = document.createElement(soft ? 'wbr' : 'br');
      if (citationRows) end.className = 'pg-cite-break';
    } else {
      end = document.createElement('span');
      end.className = 'pg-jump';
      end.style.marginTop = `${jump}px`;
    }
    if (!hyphen) return end;
    const span = document.createElement('span');
    span.className = 'pg-hy';
    // A jump up, to the head of the next column beside this one (P15b): Chromium does not carry it
    // out of an inline box, and the rows after it stayed below. So the span is no box of its own.
    if (jump !== null && jump < 0) span.style.display = 'contents';
    span.append(end);
    if (said) {
      span.dataset.rest = said.rest;
      // An empty element after the break, so on the next line, where its words are said.
      if (said.after) {
        const after = document.createElement('span');
        after.dataset.after = said.after;
        span.append(after);
      }
    }
    return span;
  };
}

/**
 * Widths measured with a canvas in the fonts the page draws with, cached per font for short
 * strings: a paragraph being typed in asks for the same words again at every key.
 */
export function canvasMeasure(): Measure & {
  ascent(text: string, font: FontKey): number;
  clear(): void;
} {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const cache = new Map<FontKey, Map<string, number>>();
  // The canvas writes `font` back in its own spelling, so what was set is remembered here.
  let set = '';
  const metrics = (text: string, font: FontKey) => {
    if (set !== font) ctx.font = set = font;
    ctx.fontKerning = 'normal';
    // As the page draws its text (pages-view.css): each glyph at its design width, not rounded
    // to a whole pixel, as TeX's metrics have it.
    ctx.textRendering = 'geometricPrecision';
    return ctx.measureText(text);
  };
  const measure: Measure = (text, font) => {
    let words = cache.get(font);
    if (!words) cache.set(font, (words = new Map()));
    let w = words.get(text);
    if (w === undefined) {
      w = metrics(text, font).width;
      // Words come back again and again; a whole line seldom does, and would only fill the cache.
      if (text.length <= 24) words.set(text, w);
    }
    return w;
  };
  return Object.assign(measure, {
    ascent: (text: string, font: FontKey) => metrics(text, font).actualBoundingBoxAscent,
    clear: () => cache.clear(),
  });
}
