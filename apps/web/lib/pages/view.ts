// Pages: the view (DESIGN 4.1 to 4.3). One `prosemirror-view` over the bridge's projection of
// the file's LaTeX, laid out as a galley of real text cut into slices that are moved onto sheets.
//
// - Editing is the bridge's, unchanged: every transaction is filtered and translated to splices of
//   the file's Yjs text (`Bridge.filter`, `Bridge.applied`); the text's changes, ours and anyone's,
//   come back as projection transactions (`Bridge.sync`). Undo is the person's one Yjs history,
//   shared with the source view. Nothing of the layout is in the document, the history or Yjs.
// - The layout is a plugin's state: each text block broken into lines (lines.ts, by the policy
//   that is on, policy.ts; the lines above the caret kept while its block is typed in), the blocks
//   paginated (packages/layout) and placed on the grid of slices (slices.ts), and the result as
//   decorations. Far slices are brought up to date between keys (far.ts).
// - Where the browser or the editor answers from the galley as laid out, not as shown, the layout
//   answers instead (spike change 5): the keys that move by lines and pages (keys.ts), a press
//   beside the text, `posAtCoords` (a click while a change is pending, a drop), and the line ends
//   held while an input method composes.
// - What else takes part (formulas drawn in place, the paper's type, settling on the builds...)
//   is a feature, mounted from the one ordered list in features.ts (feature.ts says what a
//   feature is): the view asks each for its plugins, node views, sizes and teardown.
//
// Why each piece is shaped as it is: docs/pages-spike-view.md.
import {
  Bridge,
  type Command,
  type CommandResult,
  fromSrc,
  nestItem,
  schema,
  toSrc,
} from '@paperweave/bridge';
import { type Block, quietEnd, type Rules } from '@paperweave/layout';
import { DEFAULT_TRANSPARENT, headingKey } from '@paperweave/latex';
import { baseKeymap } from '@tiptap/pm/commands';
import { keymap } from '@tiptap/pm/keymap';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import {
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import { Decoration, DecorationSet, EditorView } from '@tiptap/pm/view';
import type * as Y from 'yjs';
import { inFrame } from '../shown';
import { VISUAL_SHORTCUTS } from '../visual';
import { requestCompile } from '../workspace-bus';
import {
  type FeatureEnv,
  footRoomOf,
  glueAfterOf,
  leadOf,
  leadTextOf,
  mountFeatures,
  noteRulesOf,
  notesOf,
  type Parts,
  roleOf,
  sameNotes,
} from './feature';
import { namedBySource } from './erase';
import { FEATURES } from './features';
import { nearOf, roughLines, watchFar } from './far';
import { type DrawingPins, restoredCrop } from './history-pins';
import {
  breakLines,
  breakText,
  canBreakOverfull,
  canvasMeasure,
  type FontKey,
  keepLines,
  type Line,
  lineDecorations,
  type Para,
  readPara,
  squeezedLine,
  type Setting,
  splitsAcrossLines,
} from './lines';
import {
  type BreakPolicy,
  breakPolicy,
  onBreakPolicy,
  otherPolicy,
  POLICY_NAMES,
  setBreakPolicy,
} from './policy';
import {
  indentedInPdf,
  listPrefixOf,
  NO_TEXT,
  pxOf,
  type Settled,
  settledFor,
  type SettledFrom,
  sliceOf,
} from './anchors';
import { reveal, SCROLLED, scrollBy, scrollerOf, sight } from './eye';
import { flushOf, listIndent } from './indent';
import { listBoxOf } from './nodes/list';
import { envOf, isHard, isReferenceList } from './nodes/hardview';
import { hasInlineNotice, isBeginAbstract, textAtEdge, unprintedOf } from './pageone';
import { pressOf } from './press';
import { caretClick, openParagraphAt, readScreen, selectionPlace } from './selection';
import { type Pin, pinnedLines, rebreakBeforeTail, sameEnds, tooWide } from './settle';
import type { CitationBlock } from './printed';
import { shownOnPage } from './shown';
import { ARTICLE, columnTurns, drawSheets, type Frame, headOf, q, wholeOf } from './sheets';
import { spaceBetween, type Stacked } from './spacing';
import {
  apartWidth,
  itemMargins,
  jumpAt,
  place,
  type Placement,
  pressSlice,
  rowBox,
  sliceOfRow,
  sliceRules,
  target,
} from './slices';
import type { HeldEdits } from './held';
import { altTool, type Held, hold, type PagesTool, TOOL_KEYS, whereHeld } from './tools';
import { type Refused, refusedWords, type SourceRange, stretchOf } from './stretch';
import { abstractTitleShift } from './styles';
import { MINI_CLASS } from './mini-editor';

/** The file the view shows, and the person's history of it. */
export type PagesSource = {
  ytext: Y.Text;
  /** The person's one undo history, shared with the source view. */
  undo: Y.UndoManager;
  /** Environments the paper declares as theorems: prose, as in the visual view. */
  prose?: string[];
  /**
   * Say something in the editor's status line. With `note`, it stays until the next thing is
   * said or `unsay` takes it away (not until the text changes), beside a button that undoes what
   * it is about (G1-F24: what was kept as text).
   */
  say?(message: string, note?: { label: string; undo(): void }): void;
  /** Take `message` away, if it is what is shown. */
  unsay?(message: string): void;
  /** The file's path in the paper, as a build's line map names it (settle.ts). */
  path?: string;
  /**
   * Why the page shows this file alone where it is a file of a paper of several (paper.ts: too
   * many files, or they did not arrive): said in a note above the pages.
   */
  alone?: string;
  /** Carry out a structural edit on the server (a formula's new LaTeX, P25). */
  run?(command: Command): Promise<CommandResult>;
  /** Where an edit made on the page and refused is held until the person chooses (held.ts). */
  held?: HeldEdits;
  /** The paper's own macros, for drawing formulas that use them. */
  macros?(): Record<string, string> | undefined;
  /** Preamble definitions known to the same reader but unavailable for expansion. */
  opaqueMacros?(): ReadonlySet<string> | undefined;
  /**
   * The person asked for a tool of the editor's toolbar by its shortcut (tools.ts, G1-F6), or by a
   * command typed in the text (`\cite{`, G1-F20). `over`: the typed letters, as two places in the
   * file's text, which the tool's insert takes in place; the caret stays where it is.
   * `cancelled` is called if the tool's window is closed with nothing inserted.
   */
  tool?(what: PagesTool, over?: { anchor: number; head: number }, cancelled?: () => void): void;
  /** Called when a Pages view mounts or destroys its handle, so the toolbar can invoke its commands. */
  onMount?(mounted: Mounted | null): void;
};

/** A text block of a block: a paragraph or heading is one, a list one per item. */
type Part = {
  node: PMNode;
  /** Where its content starts in the document. */
  pos: number;
  /** The text cache key for the setting and faces these lines were measured with. */
  key: string;
  para: Para;
  lines: Line[];
  /** Its first line's row in the block. */
  row: number;
  /** The width its lines are set to. */
  width: number;
  /** Its lines are TeX's, from a build's pin (settle.ts). */
  pinned: boolean;
  /**
   * Its lines are TeX's without a pin: on the line ends the build's PDF proves around a citation
   * it breaks across lines (printed.ts `printedReading`), which the line map cannot pin.
   */
  cited?: boolean;
  /** It has a pin, but TeX's lines are too wide for the face drawn (settle.ts `tooWide`). */
  wide?: boolean;
  /**
   * It is on its pin's lines, and one exceeds its room at the normal fit limits (for example,
   * a formula open for editing): the browser can wrap it onto a row TeX did not make.
   */
  over?: boolean;
  /** Its lines are an estimate (far.ts): it is far from the screen and not broken yet. */
  rough?: boolean;
};

type Laid = {
  node: PMNode;
  start: number;
  kind: Block['kind'];
  parts: Part[];
  /** Rows: lines of a text block, 1 for a box. */
  rows: number;
  /** A row's height (a box's whole height). */
  lh: number;
  /** No indent on its first line (after a heading or a display). */
  flush: boolean;
  /**
   * Where a build set it (DESIGN 4.2, "Vertical glue"; anchors.ts): its rows' places from the
   * line map and how far right of the galley's place its lines are drawn, when its text blocks
   * are as the build saw them and the first is pinned; or whether it changed since. The paginator
   * says whether the pages before it let it be where the build set it.
   */
  settled: Settled;
  /** Laid out on an estimate (far.ts): estimated lines, or a box's height not asked for yet. */
  rough?: boolean;
  /** Set across the whole text, on a page of one column (after `\onecolumn`: `columnTurns`). */
  whole?: boolean;
  /** What the glue above and below it is set from (spacing.ts); none for what prints nothing. */
  stacked?: Stacked;
};

type Layout = {
  blocks: Laid[];
  placement: Placement;
  decos: DecorationSet;
  /** Per block node: what its decorations were made from; `far`: drawn in the cheap form. */
  made: Map<PMNode, { from: string; lines: Line[][]; far?: boolean; titleShift?: number }>;
  /** The first block whose decorations are behind the layout, or -1. */
  stale: number;
  /** Every block whose decorations are behind the layout, in order (`stale` is the first). */
  behind: number[];
  /** The document this is the layout of. */
  doc: PMNode;
  /** The first block laid out on estimated lines (far.ts), or -1. */
  rough: number;
};

/** What a transaction may tell the layout. */
type Told =
  | { flush: number; budget?: number }
  | { rebreak: true }
  | { remeasure: true }
  | { policy: BreakPolicy }
  | { settle: true };

const layoutKey = new PluginKey<Layout>('pages-layout');

/** The fonts the galley draws with, read from it. */
type Fonts = {
  /** For a text node's marks, in a block of the kind given (`p`, `h2`…`h6`, `li`). */
  of(tag: string, marks: readonly string[]): FontKey;
  /** Inline and block atoms (their LaTeX, until P25 and P22 draw them). */
  atom: FontKey;
  /** The size, in CSS pixels, of a block of a tag. */
  size(tag: string): number;
  /** Every family named in those fonts, as `familyName` writes it: a face that loads in one of
   * them can change a width the layout measured. */
  families: ReadonlySet<string>;
  /** How far below the top of a line's row its baseline is, in a block of the kind given. */
  baseline(tag: string): number;
};

/** A font family's name, compared without quotes or case. */
const familyName = (name: string) =>
  name
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();

type Ctx = {
  f: Frame;
  /** PDF baseline pitch from the abstract heading to its first line, in CSS pixels. */
  abstractTitlePitch?: number;
  measure: ReturnType<typeof canvasMeasure>;
  fonts: Fonts;
  /** Changes when the fonts do: every cached line is then stale. */
  version: number;
  /** Changes when the formulas' faces (KaTeX's) arrive: their sizes are then stale. */
  mathsVersion: number;
  /** Lines of each text block, kept for as long as the node is. */
  texts: WeakMap<PMNode, Cached>;
  /** Block atoms' rows (`boxRows`), kept for as long as their node is and the fonts are the same. */
  rows: WeakMap<PMNode, { version: number; width: number; rows: number }>;
  /** Paginator blocks, kept for as long as their node is (the paginator knows them by identity). */
  units: WeakMap<PMNode, Block>;
  ids: WeakMap<PMNode, string>;
  next: number;
  /** Text blocks whose lines were held through a composition, to be broken again after it. */
  held: Set<PMNode>;
  /** The line breaker that is on (policy.ts). */
  policy: BreakPolicy;
  /** The caret's text block, if its first lines were kept frozen while it was typed in: broken
   * whole again once the caret leaves it (DESIGN 4.2). */
  frozen: PMNode | null;
  /** Text blocks pinned to TeX's lines by a build (settle.ts): layout, never in the text. */
  pins: WeakMap<PMNode, Pin>;
  /** Blocks as a settled build saw them (settle.ts): the others changed since. */
  built: WeakSet<PMNode>;
  /** Text blocks whose line ends the last settle moved, for the style sheet to mark. */
  moved: Set<PMNode>;
  /** The features' parts (features.ts): sizes of atoms they draw, and words before a layout. */
  parts: Parts;
  /**
   * Whether an atom of the text block whose content starts at `pos` is open (its LaTeX in a
   * field), from the view once there is one: its line is then not TeX's in any case.
   */
  opened?: (pos: number) => boolean;
  /** The text block holding an inline command's open LaTeX field. */
  openCommandPart?: () => number | undefined;
  /** Text blocks whose pins were last found too wide for the face drawn (`tooWide`). */
  wide: WeakSet<PMNode>;
  /** Text blocks last broken looser than TeX's breaker would, its lines too wide as drawn. */
  loose: WeakSet<PMNode>;
  /** An average character's width in a font, for estimated lines (`roughLines`). */
  charW: Map<FontKey, number>;
  /** A block atom's height as a feature last gave it, and when (`sizes`). */
  boxH: WeakMap<PMNode, { v: number; h: number }>;
  /** Changes when a feature may have changed a size: the faces, or a relayout it asked for. */
  sizes: number;
  /** What `settledOf` last said of each block, and from what (`settledFor`). */
  settled: WeakMap<PMNode, SettledFrom>;
  /** The line counts proved by the current build, independent of the pins in force. */
  provedLines: WeakMap<PMNode, number>;
  /** Counts handed on through edits (`Typing.from`) since the current build. */
  carried: WeakMap<PMNode, number> | null;
  /** A box set where the build put it (`boxSettled`): what it was made from, and the answer. */
  boxAt: WeakMap<
    PMNode,
    { said: Settled; page: number; x: number; y: number; whole?: boolean; out: Settled }
  >;
};

/**
 * A text block's lines as cached: `key` says what they were broken for, `pin` from what (and
 * `pinned`, whether they are the pin's). `rough`: an estimate (far.ts), to be broken.
 */
type Cached = {
  key: string;
  para: Para;
  lines: Line[];
  pin?: Pin;
  pinned: boolean;
  cited?: boolean;
  wide?: boolean;
  over?: boolean;
  rough?: boolean;
  citationRows?: boolean;
};

/** Text whose width, over its length, is an average character's in a font. */
const SAMPLE = 'the measured value of a signal improves when its noise is estimated well';

function charWidth(ctx: Ctx, font: FontKey) {
  let w = ctx.charW.get(font);
  if (w === undefined) ctx.charW.set(font, (w = ctx.measure(SAMPLE, font) / SAMPLE.length));
  return w;
}

/**
 * The text block the caret is in after a change, where in it, and its lines before the change:
 * the lines above the caret's line whose text the change left alone are kept as they were.
 * `from`: the text block it was before the change, when both block edges survived. What the
 * build knew of that one is known of this one (`Ctx.carried`).
 */
type Typing = { node: PMNode; offset: number; was: Cached; from?: PMNode };

/** The caret's text block after a change, and its lines before it (see `Typing`). */
export function typingOf(
  old: EditorState,
  state: EditorState,
  texts: Ctx['texts'],
  mapping: Mapping,
): Typing | null {
  const $head = state.selection.$head;
  if (!$head.parent.inlineContent) return null;
  // Its lines before: those of the block that started where it starts, if one did (a block
  // joined to the one before it by Backspace goes on from that one's lines), else of the block
  // the caret was in. Only lines whose text the change left alone are kept (`frozenOf`).
  const at = $head.start();
  const $at = at <= old.doc.content.size ? old.doc.resolve(at) : null;
  const $was = old.selection.$head;
  const startedHere = $at?.parent.inlineContent && $at.start() === at ? $at.parent : null;
  const was = texts.get(startedHere ?? $was.parent);
  // A forward Delete can keep the start but consume the boundary at the end of the block.
  const start = mapping.mapResult($was.start(), -1);
  const end = mapping.mapResult($was.end(), 1);
  const sameBlock =
    $was.start() === at &&
    start.pos === at &&
    end.pos === $head.end() &&
    !start.deleted &&
    !end.deleted;
  const from = sameBlock ? $was.parent : undefined;
  return was ? { node: $head.parent, offset: $head.parentOffset, was, from } : null;
}

/** Where two versions of a text block first differ, in text or in font. */
function sameUpTo(a: Para, b: Para): number {
  let same = 0;
  const n = Math.min(a.text.length, b.text.length);
  while (same < n && a.text.charCodeAt(same) === b.text.charCodeAt(same)) same++;
  for (let i = 0; i < a.runs.length && i < b.runs.length; i++) {
    const x = a.runs[i];
    const y = b.runs[i];
    if (x.from >= same) break;
    if (x.font !== y.font || x.atom !== y.atom || x.from !== y.from)
      return Math.min(same, Math.min(x.from, y.from));
    if (x.to !== y.to) return Math.min(same, x.to, y.to);
  }
  return same;
}

/** A citation or reference split across lines (printed.ts) still shows what the PDF printed. */
const citationStillDrawn = (node: PMNode, offset: number, text: string) => {
  const atom = node.nodeAt(offset);
  return splitsAcrossLines(atom) && shownOnPage(atom.type.name, atom.attrs.src, atom) === text;
};

const currentCitations = (node: PMNode, lines: readonly Line[]) =>
  lines.every((line) => !line.citation || citationStillDrawn(node, line.to, line.citation.text));

/** The exact measurement of a paragraph a proven inverse join has restored. */
export function restoredLines(
  original: PMNode,
  current: PMNode,
  key: string,
  para: Para,
  texts: Ctx['texts'],
): Line[] | undefined {
  const was = texts.get(original);
  if (
    !was ||
    was.rough ||
    was.pin ||
    was.pinned ||
    was.key !== key ||
    !original.eq(current) ||
    was.para.text !== para.text ||
    was.para.runs.length !== para.runs.length
  )
    return;
  if (
    para.runs.every((run, i) => {
      const old = was.para.runs[i];
      return (
        run.from === old.from &&
        run.to === old.to &&
        run.font === old.font &&
        run.atom === old.atom &&
        run.italic === old.italic
      );
    })
  )
    return was.lines;
}

/** The lines to keep frozen: before the caret's line, and before the first change. */
function frozenOf(typing: Typing, para: Para): Line[] {
  const upTo = Math.min(sameUpTo(typing.was.para, para), typing.offset);
  const keep: Line[] = [];
  const old = typing.was.lines;
  for (let li = 0; li < old.length - 1 && old[li].to <= upTo; li++) {
    const line = old[li];
    if (line.citation) {
      const atom = typing.node.nodeAt(line.to);
      const was = typing.from?.nodeAt(line.to);
      if (
        line.to >= upTo ||
        !atom ||
        !was?.eq(atom) ||
        !citationStillDrawn(typing.node, line.to, line.citation.text)
      )
        break;
    }
    keep.push(line);
  }
  return keep;
}

/**
 * The text styles a feature may set a block in (`TextStyle.tag`), and the copy of the galley's
 * element each is measured from: the style sheet gives the face, as it does the body's.
 */
const FONT_PROBES: Record<string, string> = { abstract: 'p.pg-abs', 'thm-it': 'p.pg-thm-it' };

const fontOfStyle = (cs: CSSStyleDeclaration) =>
  `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;

/**
 * Read the galley's fonts from hidden copies of its elements, so that what is measured is what is
 * drawn (the style sheet, and later the paper's look, decide the faces; P18).
 */
export function readFonts(root: HTMLElement): Fonts {
  const probes = { ...FONT_PROBES };
  if (root.style.getPropertyValue('--pg-abstract-title-size'))
    probes['abstract-title'] = 'div.pw-atom.pg-abs-title';
  const probe = document.createElement('div');
  probe.className = 'pg-galley pg-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.innerHTML =
    '<p>x<code>x</code><strong>x</strong><span class="pw-atom">x</span></p>' +
    '<ul><li>x</li></ul><h2>x</h2><h3>x</h3><h4>x</h4><h5>x</h5><h6>x</h6>';
  // A line of one letter in each kind of text block, with a mark of no size on its baseline: how
  // far below the top of its row the baseline is (settling sets a line's row so that its baseline
  // is the PDF's). Read once for each face, never for a line.
  const lines = new Map<string, HTMLElement>();
  const tags = ['p', 'li', 'h2', 'h3', 'h4', 'h5', 'h6', ...Object.keys(probes)];
  for (const tag of tags) {
    const [name, ...classes] = (probes[tag] ?? tag).split('.');
    const el = document.createElement(name);
    if (classes.length) el.className = classes.join(' ');
    const mark = document.createElement('span');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    el.append('x', mark);
    if (name === 'li') probe.append(document.createElement('ul'));
    (name === 'li' ? probe.lastElementChild! : probe).append(el);
    lines.set(tag, el);
  }
  root.append(probe);
  const baselines = new Map<string, number>();
  for (const [tag, el] of lines) {
    const mark = el.lastElementChild!.getBoundingClientRect();
    baselines.set(tag, mark.bottom - el.getBoundingClientRect().top);
  }
  const read = (sel: string) => getComputedStyle(probe.querySelector(sel)!);
  const bold = read('strong').fontWeight;
  const mono = read('code').fontFamily;
  type Face = {
    fontStyle: string;
    fontWeight: string;
    fontSize: string;
    fontFamily: string;
    smallCaps: boolean;
  };
  const bases = new Map<string, Face>();
  for (const tag of tags) {
    // Copied: a computed style follows its element, which is removed below.
    const { fontStyle, fontWeight, fontSize, fontFamily, fontVariantCaps, fontVariant } = read(
      probes[tag] ?? tag,
    );
    bases.set(tag, {
      fontStyle,
      fontWeight,
      fontSize,
      fontFamily,
      smallCaps: (fontVariantCaps || fontVariant) === 'small-caps',
    });
  }
  const atom = fontOfStyle(read('.pw-atom'));
  probe.remove();
  const families = new Set<string>();
  for (const list of [...[...bases.values()].map((b) => b.fontFamily), mono, atom])
    for (const name of list.split(',')) families.add(familyName(name));
  const cache = new Map<string, FontKey>();
  return {
    atom,
    size: (tag) => parseFloat((bases.get(tag) ?? bases.get('p')!).fontSize),
    families,
    baseline: (tag) => baselines.get(tag) ?? baselines.get('p')!,
    of(tag, marks) {
      const key = `${tag}|${marks.join(',')}`;
      let font = cache.get(key);
      if (font === undefined) {
        const cs = bases.get(tag) ?? bases.get('p')!;
        // `\emph` in italic text (a theorem's body, P32) is upright, as TeX sets it.
        const upright = cs.fontStyle === 'italic' && marks.includes('emph');
        const italic = !upright && (marks.includes('emph') || marks.includes('textit'));
        const weight = marks.includes('textbf') ? bold : cs.fontWeight;
        const family = marks.includes('texttt') ? mono : cs.fontFamily;
        const style = upright ? 'normal' : italic ? 'italic' : cs.fontStyle;
        const variant = cs.smallCaps ? 'small-caps ' : '';
        font = `${style} ${variant}${weight} ${cs.fontSize} ${family}`;
        cache.set(key, font);
      }
      return font;
    },
  };
}

/** The tag a text block is drawn as, which decides its font. */
const tagOf = (node: PMNode) =>
  node.type.name === 'heading'
    ? `h${Math.min(node.attrs.level + 1, 6)}`
    : node.type.name === 'list_item'
      ? 'li'
      : 'p';

/**
 * A block as the glue around it sees it (spacing.ts): what it is, and where its first row's
 * baseline is and how far its last row goes below its own. A box stands as a body row at each end.
 * `styleTag`: the style a paragraph is set in (the abstract's), whose rows are its own.
 */
function stackedOf(
  laid: Laid,
  ctx: Ctx,
  styleTag: string | undefined,
  newPar: () => boolean,
): Stacked {
  const name = laid.node.type.name;
  if (laid.kind === 'box') {
    const base = ctx.fonts.baseline('p');
    return { kind: name === 'math_block' ? 'display' : 'box', base, depth: ctx.f.lineH - base };
  }
  const heading = laid.kind === 'heading';
  const tag = heading ? tagOf(laid.node) : name === 'list' ? 'li' : (styleTag ?? 'p');
  const base = ctx.fonts.baseline(tag);
  return {
    kind: heading ? 'heading' : name === 'list' ? 'list' : 'text',
    level: heading ? laid.node.attrs.level : undefined,
    key: heading ? headingKey(laid.node.textContent) : undefined,
    base,
    depth: laid.lh - base,
    newPar: name === 'paragraph' ? newPar() : undefined,
  };
}

// A font change invalidates the breaker entry and gives the heading a new Para.
const headingAscents = new WeakMap<Para, number>();
/** The top of a flowing heading's row when TeX's top skip sets its first baseline. */
export function headingColumnStart(laid: Laid, base: number, ctx: Ctx): number | undefined {
  const origin = ctx.f.columnBaseline;
  if (
    !origin ||
    laid.kind !== 'heading' ||
    laid.rows !== 1 ||
    laid.whole ||
    !Number.isFinite(base) ||
    base <= 0 ||
    !ctx.built.has(laid.node)
  )
    return;
  const { para, lines, rough } = laid.parts[0]!;
  const [run] = para.runs;
  // Tall headings and inline objects need their own top metrics.
  if (
    rough ||
    !run ||
    para.runs.length !== 1 ||
    run.atom !== undefined ||
    lines[0]!.fit !== undefined
  )
    return;
  let ascent = headingAscents.get(para);
  if (ascent === undefined) {
    ascent = ctx.measure.ascent(para.text, run.font);
    headingAscents.set(para, ascent);
  }
  const number = leadTextOf(ctx.parts, laid.node);
  const numberAscent = number ? ctx.measure.ascent(number, ctx.fonts.of(tagOf(laid.node), [])) : 0;
  return Math.max(ascent, numberAscent) <= origin.topSkip ? q(origin.offset - base) : undefined;
}

/**
 * A block atom's LaTeX, broken into rows as the style sheet sets it (`pre-wrap`, no stretch).
 * Asked for every block atom at every layout (a hard block not built yet is its source): kept.
 */
function boxRows(node: PMNode, ctx: Ctx, width = ctx.f.colW) {
  const had = ctx.rows.get(node);
  if (had && had.version === ctx.version && had.width === width) return had.rows;
  const src: string = node.attrs.src ?? '';
  let rows = 0;
  for (const text of src.split('\n')) {
    const para: Para = { text, runs: [{ from: 0, to: text.length, font: ctx.fonts.atom }] };
    rows += breakLines(para, { width, indent: 0, justify: false }, ctx.measure).length;
  }
  rows = Math.max(1, rows);
  ctx.rows.set(node, { version: ctx.version, width, rows });
  return rows;
}

/** How the lines of a text block are set. */
function settingOf(node: PMNode, flush: boolean, f: Frame): Setting {
  if (node.type.name === 'heading') return { width: f.colW, indent: 0, justify: false };
  // The body's text: TeX's word space for the tex breaker (lines.ts), where the frame knows it.
  const space = f.glue ?? null;
  // A nested list's item is one list indent further in for each level (P28).
  if (node.type.name === 'list_item')
    return {
      width: f.colW - listIndent(f.size, f.listMargin, node.attrs.depth),
      indent: 0,
      justify: true,
      space,
    };
  return { width: f.colW, indent: flush ? 0 : f.indent, justify: true, space };
}

/** The old lines of the text block now at `pos`, kept while an editor uses them, or null. */
type Hold = (part: Pick<Part, 'node' | 'pos' | 'key' | 'para'>, set: Setting) => Line[] | null;

const builtLinesOf = (node: PMNode, ctx: Ctx) =>
  ctx.provedLines.get(node) ?? ctx.carried?.get(node);

/** The lines of a text block: from the cache, held for an active editor, or broken now. */
export function partOf(
  node: PMNode,
  pos: number,
  set: Setting,
  ctx: Ctx,
  hold: Hold | null,
  typing: Typing | null,
  tag = tagOf(node),
  /** Whether it is broken now if it has to be broken (asked only then). */
  exact: () => boolean = () => true,
  restored?: PMNode,
  splitPrefix?: Part,
): Omit<Part, 'row'> {
  const { space } = set;
  const key = `${set.width}|${set.indent}|${set.justify}|${space?.width}|${space?.stretch}|${space?.shrink}|${space?.extra}|${ctx.policy}|${ctx.version}|${tag}`;
  const width = set.width;
  const had = ctx.texts.get(node);
  const pin = ctx.pins.get(node);
  if (
    had &&
    !had.rough &&
    had.key === key &&
    had.pin === pin &&
    (!had.citationRows || currentCitations(node, had.lines))
  )
    return {
      node,
      pos,
      key,
      para: had.para,
      lines: had.lines,
      width,
      pinned: had.pinned,
      cited: had.cited,
      wide: had.wide,
      over: had.over,
    };
  const caret = typing !== null && typing.node === node;
  // A plain edit keeps the line count of the block it was typed from.
  if (caret && !pin && typing.from) {
    const lines = builtLinesOf(typing.from, ctx);
    if (lines !== undefined) (ctx.carried ??= new WeakMap()).set(node, lines);
  }
  // Far from the screen and not broken for this setting: the lines it had stand for now, or an
  // estimate (far.ts). It is broken in a later step, or once it comes near.
  if (!caret && !hold && !restored && !exact()) {
    if (had)
      return {
        node,
        pos,
        key: had.key,
        para: had.para,
        lines: had.lines,
        width,
        pinned: false,
        rough: true,
      };
    const guess = readPara(
      node,
      (marks) => ctx.fonts.of(tag, marks),
      (atom) =>
        ((atom.attrs.src as string | undefined)?.length ?? 1) * charWidth(ctx, ctx.fonts.atom),
    );
    const lines = roughLines(guess, set, (font) => charWidth(ctx, font));
    ctx.texts.set(node, { key: '', para: guess, lines, pin, pinned: false, rough: true });
    return { node, pos, key: '', para: guess, lines, width, pinned: false, rough: true };
  }
  // The size of the block's text over the body's: an atom is sized at the body's (G1-F18).
  const scale = ctx.fonts.size(tag) / ctx.fonts.size('p');
  const para = readPara(
    node,
    (marks) => ctx.fonts.of(tag, marks),
    (atom) => {
      const sized = ctx.parts.inlineWidth.get(atom.type.name);
      return sized ? sized(atom, scale, width) : ctx.measure(atom.attrs.src ?? '', ctx.fonts.atom);
    },
  );
  const kept = hold?.({ node, pos, key, para }, set) ?? null;
  if (kept) ctx.held.add(node);
  const resumed =
    restored && !pin && !ctx.held.has(restored)
      ? restoredLines(restored, node, key, para, ctx.texts)
      : undefined;
  let citation: CitationBlock | undefined;
  for (const read of ctx.parts.citationBlock) {
    const proof = read(node);
    if (proof && (proof.width === undefined || Math.abs(pxOf(proof.width) - width) <= 0.5)) {
      citation = proof;
      break;
    }
  }
  if (
    !citation &&
    splitPrefix?.key === key &&
    sameUpTo(splitPrefix.para, para) === para.text.length
  )
    citation = citationPrefix(splitPrefix.lines, para.text.length);
  if (
    citation &&
    ![...citation.splits].every(([at, split]) => citationStillDrawn(node, at, split.text))
  )
    citation = undefined;
  const shown =
    citation &&
    pinnedLines(para, citation.ends, set, ctx.measure, {
      splits: citation.splits,
      width(offset, text) {
        const marks = node.nodeAt(offset)?.marks.map((mark) => mark.type.name) ?? [];
        return ctx.measure(text, ctx.fonts.of(tag, marks));
      },
    });
  let lines = shown && !tooWide(para, shown, set) ? shown : null;
  const cited = !!lines;
  if (!lines && kept && currentCitations(node, kept)) lines = kept;
  if (!lines && resumed && currentCitations(node, resumed)) lines = resumed;
  // On TeX's lines, where a build pinned the block (settle.ts); marked if that moved a line end.
  let pinned = false;
  let wide = false;
  let wraps = false;
  // Keep the built lines under an open field. When a closed command is drawn wider than the
  // PDF, break its overfull line where it has room for a word break.
  let other: boolean | undefined;
  const unlike = () => (other ??= unlikeOf(ctx, node));
  const open = () => !!ctx.opened?.(pos);
  if (!lines && pin) {
    // Justified to TeX's line width where the pin says it (a list's, the abstract's).
    const tex = pin.lines?.[0]?.width;
    const at = tex ? { ...set, width: pxOf(tex) } : set;
    lines = pinnedLines(para, pin.ends, at, ctx.measure);
    // Too wide for the face drawn: the page's own lines, never a line past the column or hidden.
    // Pure arithmetic first: the features and the DOM are asked only of a block that is, or
    // was, too wide (a key costs what it did: G1-F18's CI timing).
    const over = !!lines && tooWide(para, lines, at);
    if (lines && (over || ctx.wide.has(node))) {
      if (ctx.built.has(node) && !unlike()) {
        if (!open()) {
          if (over) ctx.wide.add(node);
          else ctx.wide.delete(node);
        }
        if (ctx.wide.has(node)) [lines, wide] = [null, true];
      } else if (over && unlike() && canBreakOverfull(para, lines, at) && !open()) {
        [lines, wide] = [null, true];
      }
    }
    pinned = !!lines;
    wraps = pinned && over;
    if (lines && had && !had.rough && !sameEnds(had.lines, lines)) ctx.moved.add(node);
  }
  if (!lines) {
    // In the caret's block, the lines above the caret stay as they are (DESIGN 4.2).
    const frozen = caret && typing.was.key === key ? frozenOf(typing, para) : undefined;
    // An unlike atom may be too wide for a line of its own. Where there is a word break, count
    // the rows ourselves: an overfull line can wrap in the browser at the atom's edge, over the
    // next paragraph or picture. An open field keeps the lines it was opened on.
    const options = {
      policy: ctx.policy,
      tex: ctx.f.texBreaks,
      frozen,
      overfull: (canWrap: boolean) =>
        open() ? unlike() || !ctx.loose.has(node) : unlike() && !canWrap,
      keepFittingPrefix: () => !open() && unlike(),
    };
    let broken = breakText(para, set, ctx.measure, options);
    if (wide && pin && !caret && !open() && broken.lines.length > 1) {
      const withTail = rebreakBeforeTail(para, pin.ends, set, ctx.measure, options);
      if (withTail && withTail.lines.length <= broken.lines.length) broken = withTail;
    }
    // Asked only where it fell back, or had: `overfull` above has asked `unlike` already then.
    if ((broken.loose || ctx.loose.has(node)) && !unlike() && !open()) {
      if (broken.loose) ctx.loose.add(node);
      else ctx.loose.delete(node);
    }
    lines = broken.lines;
    if (caret) ctx.frozen = broken.frozen ? node : null;
  } else if (caret && ctx.frozen) ctx.frozen = node;
  const citationRows = lines.some((line) => line.citation);
  ctx.texts.set(node, { key, para, lines, pin, pinned, cited, wide, over: wraps, citationRows });
  return { node, pos, key, para, lines, width, pinned, cited, wide, over: wraps };
}

function citationPrefix(lines: readonly Line[], end: number): CitationBlock | undefined {
  const complete = lines.filter((line) => line.to < end);
  const splits = new Map(
    complete.flatMap((l) => (l.citation ? [[l.to, l.citation] as const] : [])),
  );
  if (!splits.size) return;
  return {
    ends: complete.map((l) => ({
      to: l.to,
      hyphen: l.hyphen,
      ...(l.citation && { citation: true }),
    })),
    splits,
  };
}

/** A paragraph split at the caret, or its source projection dropping the separator. */
function citationSplitPrefix(
  before: readonly Laid[] | undefined,
  index: number,
  left: PMNode,
  right: PMNode | null,
  start: number,
  typing: Typing | null,
): Part | undefined {
  const old = before?.[index];
  if (
    !old ||
    old.start !== start ||
    old.node.type.name !== 'paragraph' ||
    !old.parts[0]?.lines.some((line) => line.citation) ||
    right?.type.name !== 'paragraph' ||
    typing?.node !== right ||
    typing.offset !== 0
  )
    return;
  const size = left.content.size;
  if (size >= old.node.content.size || !old.node.content.cut(0, size).eq(left.content)) return;
  const rest = old.node.content.cut(size);
  if (
    rest.eq(right.content) ||
    (before?.[index + 1]?.node.eq(right) &&
      /^ +$/.test(rest.textBetween(0, rest.size, '', '\ufffc')))
  )
    return old.parts[0];
}

/** Whether a feature says something in a block is not as wide as the PDF set it (an atom by its key). */
const unlikeOf = (ctx: Ctx, node: PMNode) =>
  ctx.parts.unlike.some((unlike) => !!unlike(node, true));

/** The paginator's block for a document block: the same object while nothing in it changed. */
function unitOf(node: PMNode, want: Omit<Block, 'id'>, ctx: Ctx): Block {
  const had = ctx.units.get(node);
  if (
    had &&
    had.kind === want.kind &&
    had.lines === want.lines &&
    had.lineHeight === want.lineHeight &&
    had.height === want.height &&
    had.preserveHeight === want.preserveHeight &&
    had.blank === want.blank &&
    had.span === want.span &&
    had.float === want.float &&
    had.open === want.open &&
    had.space === want.space &&
    had.columnStart === want.columnStart &&
    had.penalty === want.penalty &&
    had.at === want.at &&
    had.atPrefix === want.atPrefix &&
    had.changed === want.changed &&
    had.built === want.built &&
    had.whole === want.whole &&
    sameNotes(had.notes, want.notes)
  )
    return had;
  let id = ctx.ids.get(node);
  if (!id) ctx.ids.set(node, (id = `b${ctx.next++}`));
  const unit: Block = { id, ...want };
  ctx.units.set(node, unit);
  return unit;
}

/** A change inside one paragraph can replace its node while keeping its outer boundaries. */
export function keepsParagraph(
  was: Pick<Laid, 'node' | 'start'> | undefined,
  now: Pick<Laid, 'node' | 'start'>,
  mapping: Mapping | undefined,
) {
  if (was?.node.type.name !== 'paragraph' || now.node.type.name !== 'paragraph') return false;
  if (was.node === now.node && was.start === now.start) return true;
  if (!mapping) return false;
  let from = was.start;
  let to = was.start + was.node.nodeSize;
  let edited = false;
  for (const step of mapping.maps.slice(mapping.from, mapping.to)) {
    let inside = true;
    step.forEach((start, end) => {
      inside &&= start > from && end < to;
      edited = true;
    });
    if (!inside) return false;
    from = step.map(from, -1);
    to = step.map(to, 1);
  }
  return (
    (edited || was.node === now.node) && now.start === from && now.start + now.node.nodeSize === to
  );
}

/**
 * How many lines the build set a block's text blocks in (`Block.built`), counting edits that
 * carried the build's count. Undefined if that count is missing for any text block.
 */
function builtOf(parts: readonly Part[], ctx: Ctx): number | undefined {
  let lines = 0;
  for (const part of parts) {
    const n = builtLinesOf(part.node, ctx);
    if (n === undefined) return undefined;
    lines += n;
  }
  return parts.length ? lines : undefined;
}

/**
 * Lay the document out and bring the decorations up to date before slice `upTo`: all of them for
 * a block whose lines changed, and for the others only before slice `upTo`. A later block whose
 * place or lines changed keeps its old decorations for now, or is drawn in the cheap form
 * (`stale`; far.ts).
 *
 * Text blocks are broken up to `upTo`, and after that for `budget` milliseconds more, counted from
 * the first block (so that a step always breaks one at least); the others are laid out on the
 * lines they had, or on an estimate (`rough`).
 */
export function lay(
  doc: PMNode,
  before: Layout | null,
  mapped: DecorationSet,
  ctx: Ctx,
  upTo: number,
  change: {
    mapping: Mapping;
    composing: boolean;
    restored?: { original: PMNode; current: PMNode };
  } | null,
  typing: Typing | null = null,
  budget = 0,
  /**
   * A step between keys (far.ts): nothing changed but how far the decorations are to reach.
   * `'break'`: only break and size blocks on estimated lines (`breakAhead`).
   */
  step: boolean | 'break' = false,
): Layout {
  const { f } = ctx;
  // A step over a layout that is whole (no block on estimated lines): the document, the faces
  // and what the features say are as they were when it was made (each of those lays the paper
  // out itself when it changes), so its lines and places stand, and only the blocks whose
  // decorations are behind are looked at. Before, every step measured and placed every block of
  // the paper again, to redraw the few on the pages it had come to: after a key that added a
  // line that was dozens of walks over a 180-page paper.
  if (step === true && before && before.doc === doc && before.rough < 0)
    return drawn(doc, before, before.blocks, before.placement, mapped, ctx, upTo, before.behind);
  for (const begin of ctx.parts.begin) begin(doc, change?.mapping);
  // While composing, a text block keeps its line ends, moved with the text (spike finding 8).
  let hold: Hold | null = null;
  const composing = change?.composing ? change.mapping : null;
  if (composing && before) {
    const old = new Map<number, { lines: Line[]; pos: number }>();
    for (const b of before.blocks)
      for (const p of b.parts) old.set(composing.map(p.pos, -1), { lines: p.lines, pos: p.pos });
    hold = ({ pos, para }, set) => {
      const was = old.get(pos);
      if (!was) return null;
      const map = (o: number) => composing.map(was.pos + o, -1) - pos;
      return keepLines(para, was.lines, map, set, ctx.measure);
    };
  }
  // A field's width can move line boundaries across its command. That can replace the
  // command's node view, taking the field and its keyboard with it. Keep the boundaries of
  // the active field's paragraph while laying out the same document. A pinned part already
  // keeps its TeX lines. Closing an unpinned field breaks the paragraph again.
  const command = before && !change ? ctx.openCommandPart?.() : undefined;
  const commandPart =
    command === undefined
      ? undefined
      : before?.blocks[blockAt(before, command)].parts.find((part) => part.pos === command);
  const holdAt = (pos: number): Hold | null =>
    commandPart && !commandPart.pinned && !commandPart.rough && commandPart.pos === pos
      ? ({ node, key, para }, set) =>
          keepLines(
            para,
            commandPart.lines,
            (offset) => offset,
            set,
            ctx.measure,
            commandPart.node === node && commandPart.key === key ? commandPart.para : undefined,
          )
      : hold;

  // Blocks are broken while the column they are about to fall in (their height so far over a
  // column's: an estimate) is before `upTo`, and always to `through`; one the estimate put
  // before `upTo` after all is broken in a second pass (below).
  const horizon = upTo;
  const measured = (through: number) => {
    // The step's time, counted from the first block that has something to break or to size: the
    // walk to it over blocks that are done takes none of it. Counted from the first block of the
    // paper, a step on a long paper spent its time getting to where the work was, did a block or
    // two, and hundreds of steps (each a walk of the paper) followed every build (G1-F23).
    let until = 0;
    const inTime = () => {
      if (budget <= 0) return false;
      if (!until) until = performance.now() + budget;
      return performance.now() < until;
    };
    const blocks: Laid[] = [];
    const units: Block[] = [];
    let prev: Laid | null = null;
    let height = 0;
    /** The blocks from here on are set across the whole text (after `\onecolumn`). */
    let across = false;
    const turns = columnTurns();
    doc.forEach((node, start) => {
      const name = node.type.name;
      const role = roleOf(ctx.parts, node);
      const bi = blocks.length;
      const close = bi <= through || Math.floor(height / f.colH) < horizon;
      /** Whether this block is broken (or sized) now: asked only if it has to be. */
      const exact = () => close || inTime();
      // A page of one column across the whole text, in a paper of several (`\onecolumn`, until a
      // `\twocolumn`): its blocks are set as wide as the text (`fw`), from the block after the
      // command; the paginator starts a page there (`Block.whole`).
      const whole = across || undefined;
      const fw = whole ? wholeOf(f) : f;
      // Every block is read, for the `\iffalse` it may open; one that prints nothing turns nothing.
      const turn = f.cols > 1 ? turns(node) : null;
      if (turn && role?.kind !== 'unprinted') across = turn === 'one';
      // Printed nothing: no room, no glue, and not between the blocks around it. It stays in the
      // document (a box of no height), and the next block is set as if it were not there.
      if (role?.kind === 'unprinted') {
        units.push(unitOf(node, { kind: 'box', height: 0, space: 0, whole }, ctx));
        const settled = { changed: false };
        blocks.push({
          node,
          start,
          kind: 'box',
          parts: [],
          rows: 1,
          lh: 0,
          flush: false,
          settled,
          whole,
        });
        return;
      }
      const flush = flushOf(prev, node, () =>
        ctx.parts.newParagraph.some((starts) => starts(node)),
      );
      let laid: Laid;
      if (name === 'paragraph' || name === 'heading') {
        const style = name === 'paragraph' && role?.kind === 'text' ? role.style : null;
        const base: Setting = style
          ? { width: fw.colW - style.left - style.right, indent: style.indent, justify: true }
          : settingOf(node, flush, fw);
        // A heading's number is drawn before its text, in the room its first line gives it.
        const set: Setting =
          name === 'heading' ? { ...base, indent: base.indent + leadOf(ctx.parts, node) } : base;
        const part = partOf(
          node,
          start + 1,
          set,
          ctx,
          holdAt(start + 1),
          typing,
          style?.tag,
          exact,
          node === change?.restored?.current ? change.restored.original : undefined,
          name === 'paragraph' && change
            ? citationSplitPrefix(before?.blocks, bi, node, doc.maybeChild(bi + 1), start, typing)
            : undefined,
        );
        const lh = style
          ? style.lineH
          : name === 'heading'
            ? headOf(f, node.attrs.level).lineH
            : f.lineH;
        const settled = settledFor(ctx.settled, node, [part], ctx, {
          f,
          text: name === 'paragraph',
          baseline: ctx.fonts.baseline(style?.tag ?? 'p'),
          inset: style?.left ?? 0,
          indent: name === 'paragraph' ? set.indent : undefined,
        });
        laid = {
          node,
          start,
          kind: name === 'heading' ? 'heading' : 'text',
          parts: [{ ...part, row: 0 }],
          rows: part.lines.length,
          lh,
          flush,
          settled,
          whole,
        };
      } else if (name === 'list') {
        const parts: Part[] = [];
        let row = 0;
        node.forEach((item, off) => {
          const pos = start + off + 2;
          const part = partOf(
            item,
            pos,
            settingOf(item, false, fw),
            ctx,
            holdAt(pos),
            typing,
            undefined,
            exact,
          );
          parts.push({ ...part, row });
          row += part.lines.length;
        });
        const set = {
          f,
          text: true,
          baseline: ctx.fonts.baseline('li'),
          inset: listIndent(f.size, f.listMargin),
        };
        let settled = settledFor(ctx.settled, node, parts, ctx, set);
        const old = before?.blocks[bi];
        const placed = before?.placement.blocks[bi];
        const fixed = before?.placement.pag.places[bi]?.fixed;
        if (
          !whole &&
          old?.start === start &&
          placed &&
          fixed === 0 &&
          (old.settled.prefix || (old.node !== node && typing))
        ) {
          const prefix = listPrefixOf(
            node,
            parts,
            settled,
            old,
            placed,
            typing?.node,
            ctx.pins,
            set,
          );
          if (prefix) settled = { changed: true, prefix };
        }
        laid = {
          node,
          start,
          kind: 'text',
          parts,
          rows: Math.max(1, row),
          lh: f.lineH,
          flush,
          settled,
          whole,
        };
      } else {
        // An atom block (a display, a float, raw LaTeX): a box of known height, as the feature
        // that draws it says, or its LaTeX drawn in it. Never taller than a column.
        // Far from the screen, one whose feature has not sized it for these faces stands at the
        // height it had, or at its LaTeX's rows, until a step asks (a formula is drawn to be
        // measured).
        const sized = ctx.parts.blockHeight.get(name);
        const v = ctx.sizes;
        const had = ctx.boxH.get(node);
        let h: number;
        let rough = false;
        if (role?.kind === 'box') h = role.height;
        else if (!sized) h = boxRows(node, ctx, fw.colW) * f.lineH;
        else if (close || (had?.v !== v && inTime())) {
          h = sized(node);
          ctx.boxH.set(node, { v, h });
        } else if (had?.v === v) h = had.h;
        else {
          h = had?.h ?? boxRows(node, ctx, fw.colW) * f.lineH;
          rough = true;
        }
        const settled = boxSettled(
          ctx,
          node,
          settledFor(ctx.settled, node, [], ctx, NO_TEXT(f)),
          role?.kind === 'box' ? role.at : undefined,
          whole,
        );
        laid = {
          node,
          start,
          kind: 'box',
          parts: [],
          rows: 1,
          lh: Math.min(f.colH, h),
          flush,
          rough,
          settled,
          whole,
        };
      }
      // The glue above: the paper's, as its build printed it (spacing.ts).
      laid.stacked = stackedOf(laid, ctx, role?.kind === 'text' ? role.style.tag : undefined, () =>
        prev?.node.type.name === 'math_block'
          ? ctx.parts.newParagraph.some((starts) => starts(node))
          : false,
      );
      let space = spaceBetween(prev?.stacked ?? null, laid.stacked, f);
      // Room something drawn after the block before it takes (a callout, G1-F19).
      const glue = prev ? glueAfterOf(ctx.parts, prev.node) : 0;
      space += glue;
      height += space + laid.rows * laid.lh;
      const { at, prefix } = laid.settled;
      // With that room above it, the block is not where the build set it: it is set from the
      // block before, as one that changed is. On a page settled on a build it was kept at the
      // build's place, and the callout was drawn over it: the paragraph after a formula left
      // with a refused edit could not be read or clicked (G1-F25).
      const changed = laid.settled.changed || glue > 0;
      units.push(
        unitOf(
          node,
          laid.kind === 'box'
            ? {
                kind: 'box',
                height: laid.lh,
                preserveHeight: role?.kind === 'box' ? role.preserveHeight : undefined,
                blank: role?.kind === 'box' ? role.blank : undefined,
                space,
                at,
                changed,
                // Across the whole text, a picture as wide as it is in its one column.
                span: role?.kind === 'box' && !whole ? role.span : undefined,
                float: role?.kind === 'box' ? role.float : undefined,
                open: role?.kind === 'box' ? role.open : undefined,
                whole,
              }
            : {
                kind: laid.kind,
                lines: laid.rows,
                lineHeight: laid.lh,
                space,
                columnStart: headingColumnStart(laid, laid.stacked.base, ctx),
                penalty: laid.kind === 'heading' && node.attrs.level === 1 ? -300 : 0,
                at,
                atPrefix: glue ? undefined : prefix?.at,
                changed,
                built: laid.settled.changed ? builtOf(laid.parts, ctx) : undefined,
                // Its footnotes, set at the foot of the page their marks are on (P15c).
                notes: notesOf(ctx.parts, laid.parts),
                whole,
              },
          ctx,
        ),
      );
      blocks.push(laid);
      prev = laid;
    });
    // What prints nothing after the last block that prints something goes with it, as the
    // paginator sets it (`quietEnd`: `\end{document}` after a `\onecolumn` starts no page).
    quietEnd(units).forEach((unit, b) => {
      if (unit !== units[b]) blocks[b].whole = unit.whole || undefined;
    });
    return { blocks, units };
  };

  const notes = noteRulesOf(ctx.parts);
  const rules: Rules = { leading: f.lineH, club: f.club, widow: f.widow, ...(notes && { notes }) };
  let { blocks, units } = measured(-1);
  if (step === 'break') return { ...before!, rough: blocks.findIndex(roughOf) };
  const room = footRoomOf(ctx.parts);
  const put = (previous?: Placement) =>
    place(units, rules, f, previous, room, {
      fontVersion: ctx.version,
      stackedAt: (b) => blocks[b].stacked,
      paragraphContinues: (b) => keepsParagraph(before?.blocks[b], blocks[b], change?.mapping),
    });
  let placement = put(before?.placement);
  // A block on estimated lines that the estimate put before `upTo` after all is broken now, with
  // every block before it: the slices before `upTo` are drawn, on their lines.
  for (;;) {
    let last = -1;
    blocks.forEach((laid, b) => {
      if (placement.blocks[b].slice < upTo && roughOf(laid)) last = b;
    });
    if (last < 0) break;
    ({ blocks, units } = measured(last));
    placement = put(placement);
  }

  return drawn(doc, before, blocks, placement, mapped, ctx, upTo, null);
}

/**
 * A step over a layout with blocks on estimated lines (far.ts): they are broken and sized, in
 * order, for `budget` milliseconds, into what the next layout reads (`ctx.texts`, `ctx.boxH`), and
 * nothing is laid out, placed or drawn. The first block still on estimated lines, or -1: then the
 * paper is laid out, once. Before, every such step laid out, placed and redrew the whole paper,
 * in an editor update, to break a block or two (steps of 9 to 15 ms at CI's speed after a key on
 * a long paper, one after another for 150 ms).
 */
export function breakAhead(
  doc: PMNode,
  before: Layout,
  ctx: Ctx,
  upTo: number,
  budget: number,
): number {
  return lay(doc, before, before.decos, ctx, upTo, null, null, budget, 'break').rough;
}

/**
 * The layout with its decorations brought up to date before slice `upTo` (see `lay`). `only`:
 * the blocks to look at, where the lines and places are the layout before's own (a step): those
 * whose decorations were behind; every other block's stay as they are.
 */
function drawn(
  doc: PMNode,
  before: Layout | null,
  blocks: Laid[],
  placement: Placement,
  mapped: DecorationSet,
  ctx: Ctx,
  upTo: number,
  only: readonly number[] | null,
): Layout {
  const { f } = ctx;
  const made: Layout['made'] = only && before ? new Map(before.made) : new Map();
  const drop: Decoration[] = [];
  const add: Decoration[] = [];
  const behind: number[] = [];
  let rough = -1;
  const draw = (laid: Laid, b: number) => {
    const p = placement.blocks[b];
    if (rough < 0 && roughOf(laid)) rough = b;
    // On TeX's lines from a build; not where they are too wide for the face drawn (G1-F18).
    const pinned = laid.parts.some((part) => ctx.pins.has(part.node) && !part.wide);
    const prefix =
      p.shown && laid.settled.prefix?.items.map(({ shift, width }) => `${shift}:${width}`);
    // A node that stands twice in the document is drawn once for each place.
    const was = only
      ? before?.made.get(laid.node)
      : made.has(laid.node)
        ? undefined
        : before?.made.get(laid.node);
    let titleShift = 0;
    if (ctx.abstractTitlePitch !== undefined && isBeginAbstract(laid.node)) {
      let i = b + 1;
      while (blocks[i]?.lh === 0) i++;
      const next = blocks[i];
      const role = next && roleOf(ctx.parts, next.node);
      const first = placement.blocks[i];
      if (role?.kind === 'text' && role.style.tag === 'abstract') {
        // While the paragraph reflows, keep the correction to the heading's own flow position.
        // Recompute it only when the first line is back at the build's baseline.
        titleShift = was?.titleShift ?? 0;
        if (first.slice === p.slice && placement.pag.places[i]?.fixed === 0) {
          const titleBaseline = rowBox(p, 0, laid.lh, f).y + ctx.fonts.baseline('abstract-title');
          const firstBaseline = rowBox(first, 0, next.lh, f).y + ctx.fonts.baseline('abstract');
          titleShift = abstractTitleShift(titleBaseline, firstBaseline, ctx.abstractTitlePitch);
        }
      }
    }
    const from = `${p.slice}|${p.pad}|${p.height}|${laid.flush}|${p.splits.map((s) => `${s.row}:${s.slice}:${s.jump}`).join(';')}|${p.jumps?.join(',')}|${laid.settled.shift}|${laid.settled.width}|${pinned}|${p.apart ? p.shown![0] : ''}|${p.span ?? ''}|${laid.whole ?? ''}|${prefix?.join(';') ?? ''}${titleShift ? `|${titleShift}` : ''}`;
    const lines = laid.parts.map((part) => part.lines);
    const same =
      was && was.lines.length === lines.length && was.lines.every((l, i) => l === lines[i]);
    const far = p.slice >= upTo;
    if (was && same) {
      const saved = (was.titleShift ?? 0) === titleShift ? was : { ...was, titleShift };
      if (was.from === from) return void made.set(laid.node, saved);
      if (far) {
        behind.push(b);
        return void made.set(laid.node, saved);
      }
    } else if (far && was?.far) {
      // Already drawn in the cheap form, which does not show the lines: it stays as it is.
      behind.push(b);
      return void made.set(laid.node, was);
    }
    const end = laid.start + laid.node.nodeSize;
    for (const d of mapped.find(laid.start, end))
      if (d.from >= laid.start && d.to <= end) drop.push(d);
    if (far) {
      // Far from the screen, and new or changed: the cheap form, brought up to date later.
      behind.push(b);
      made.set(laid.node, { from: '', lines, far: true, ...(titleShift ? { titleShift } : {}) });
      add.push(decorateFar(laid, p, f));
      return;
    }
    made.set(laid.node, { from, lines, ...(titleShift ? { titleShift } : {}) });
    const moved = laid.parts.some((part) => ctx.moved.has(part.node));
    add.push(...decorate(laid, p, f, ctx.pins, pinned, moved, titleShift));
  };
  if (only) for (const b of only) draw(blocks[b], b);
  else blocks.forEach(draw);
  ctx.moved.clear();
  const decos = drop.length || add.length ? mapped.remove(drop).add(doc, add) : mapped;
  const stale = behind.length ? behind[0] : -1;
  return { blocks, placement, decos, made, stale, rough, behind, doc };
}

/**
 * How a box is settled: as `settledOf` says, and where its feature says the build put it (`at`,
 * G1-F8), so that it takes the PDF's room there. The same object while nothing it is made from
 * changed (the paginator's blocks stay the same objects, `unitOf`).
 *
 * A box edited since the build that still shows the build's picture of it (its feature gives its
 * place: the old picture, marked as being redrawn, or as not compiled) keeps that place and is
 * not `changed` (G1-F26): until a build says otherwise it is where it was, and so is everything
 * after it. Before, the edit took its place from it: a float was laid out where it is written,
 * every block after it moved, and the page opened again (where the layout takes every box for
 * built) drew them all back, so one failed build had two layouts.
 */
function boxSettled(
  ctx: Ctx,
  node: PMNode,
  said: Settled,
  at: { page: number; x: number; y: number } | undefined,
  whole?: boolean,
): Settled {
  if (!at) return said;
  const had = ctx.boxAt.get(node);
  if (
    had &&
    had.said === said &&
    had.page === at.page &&
    had.x === at.x &&
    had.y === at.y &&
    had.whole === whole
  )
    return had.out;
  // On a page across the whole text, in its one column, the first, wherever the picture is in it.
  const slice = sliceOf({ ...at, width: 0 }, ctx.f);
  const out: Settled = {
    ...said,
    changed: false,
    at: [{ slice: whole ? slice - (slice % ctx.f.cols) : slice, top: q(pxOf(at.y) - ctx.f.y) }],
  };
  ctx.boxAt.set(node, { said, ...at, whole, out });
  return out;
}

/** Whether a block is laid out on an estimate. */
const roughOf = (laid: Laid) => !!laid.rough || laid.parts.some((part) => part.rough);

const hasOwnBox = (node: PMNode) =>
  node.type.name === 'frozen' || (isHard(node) && !isReferenceList(envOf(node.attrs.src)));

/**
 * A block far from the screen, drawn cheaply (far.ts): its slice and box only. Its text wraps as
 * the browser likes, in a box of its height that is neither laid out nor painted off the screen.
 */
function decorateFar(laid: Laid, p: Placement['blocks'][number], f: Frame): Decoration {
  return Decoration.node(laid.start, laid.start + laid.node.nodeSize, {
    class: `pg-b pg-far s${p.slice}${laid.flush ? ' pg-ni' : ''}${laid.whole ? ' pg-wide' : ''}`,
    style: placeOf(p, f, hasOwnBox(laid.node)),
  });
}

/**
 * A block's box where the layout put it. Set where a build set it (slices.ts): a padding less
 * than nothing is a margin, and its lines start where TeX's do. So is the room above a block that
 * draws its own box (`boxed`: a framed source block or a PDF crop). With padding, the frame or
 * crop wrapper would cover the preceding text or floats even when the crop itself starts lower.
 * Reference lists use the text flow's padding to the heading that starts the list.
 *
 * So is the room down to the head of the column a block starts (a block that did not fit in what
 * was left of the column before, slices.ts `place`): that room is above its slice, and a slice is
 * drawn moved to its column (`.s${k}`), the block's box with it, so as padding the room was drawn
 * above the column the block starts, over the foot of the page before it, as far up as it was
 * tall; a click on the text there went to the block (a paper's references after its last
 * column's room, 345 px: the conclusion above them could not be clicked).
 */
export const placeOf = (p: Placement['blocks'][number], f: Frame, boxed = false) => {
  // A float: out of the flow, where the build set it (slices.ts `Placed.apart`). Above the boxes
  // of the blocks in the flow (G1-F26): the first block set below a float at the head of a page
  // has the float's room as its padding, and its box was over the float, so a click on the table,
  // or on its "This did not compile", went to the equation below it.
  if (p.apart)
    return `position:absolute;left:${target(p.slice, f).x}px;top:${p.shown![0]}px;width:${apartWidth(p, f)}px;height:${p.height}px;padding-top:0;z-index:1`;
  if (p.pad < 0 || (boxed && p.pad > 0))
    return `height:${p.height - p.pad}px;padding-top:0;margin-top:${p.pad}px`;
  // The room above the head of its slice.
  const above = Math.min(p.pad, Math.max(0, p.slice * f.colH - p.top));
  return above > 0
    ? `height:${p.height - above}px;padding-top:${p.pad - above}px;margin-top:${above}px`
    : `height:${p.height}px;padding-top:${p.pad}px`;
};

/** The decorations of one block: its slice and box, and the lines of its text blocks. */
function decorate(
  laid: Laid,
  p: Placement['blocks'][number],
  f: Frame,
  pins: WeakMap<PMNode, Pin>,
  pinned = false,
  moved = false,
  titleShift = 0,
): Decoration[] {
  const split = p.splits.length > 0;
  const splitClass = split ? (f.cols > 1 ? ' pg-x pg-multicolumn' : ' pg-x') : '';
  const where =
    placeOf(p, f, hasOwnBox(laid.node)) +
    (titleShift ? `;--pg-abstract-title-shift:0 ${titleShift}px` : '');
  const list = laid.node.type.name === 'list';
  // A paragraph's box is TeX's line box too: as wide as its lines (the abstract's is narrower).
  const { shift, width, firstLineInset } = laid.settled;
  // A single line's horizontal position is still known when earlier edits reflow it vertically.
  const measured = p.shown || firstLineInset;
  // Every line of it ends in a jump (slices.ts): a line wider on the page than TeX's (a citation
  // drawn as its source) runs on past the column rather than wrap onto the next line's row
  // (`pg-set`, pages-view.css).
  const citationRows = laid.parts.some((part) => part.lines.some((line) => !!line.citation));
  const whole =
    citationRows ||
    (!laid.settled.prefix && p.jumps?.every((j, row) => row === 0 || j !== undefined));
  // Not for a block split across columns whose lines may wrap (rows the build did not set, before
  // the ones it did): its box is the text block's, from the first column, and a line in the second
  // starts past an offset a column wide (`pg-x`, pages-view.css), which a column-wide box would
  // wrap onto a row of its own.
  const across = split && f.cols > 1 && !whole;
  const left =
    measured && shift && !across && !list
      ? `;left:${target(p.slice, f).x + shift}px;--pg-shift:${shift}px`
      : '';
  const wide =
    measured && width && laid.node.type.name === 'paragraph' && !across ? `;width:${width}px` : '';
  const out = [
    Decoration.node(laid.start, laid.start + laid.node.nodeSize, {
      class: `pg-b s${p.slice}${splitClass}${laid.flush ? ' pg-ni' : ''}${moved ? ' pg-settled' : ''}${whole ? ' pg-set' : ''}${laid.whole ? ' pg-wide' : ''}`,
      style: where + left + wide,
      // On TeX's lines from a build (settle.ts).
      ...(pinned ? { 'data-pinned': '' } : {}),
    }),
  ];
  // A list item after the first starts where its row goes by the margin above it.
  const margins = itemMargins(
    p,
    laid.parts.map((part) => ({ row: part.row, lines: part.lines.length })),
    laid.lh,
  );
  const splitList = split && f.cols > 1 && list;
  const itemFrame = laid.whole ? wholeOf(f) : f;
  laid.parts.forEach((part, i) => {
    const jump = margins[i];
    const column = (li: number) => target(sliceOfRow(p, part.row + li).slice, f).col;
    // A split item's box includes the offset for its later-column rows. Its marker belongs
    // beside its first row and its lines already have explicit ends (`pg-set`).
    const rightItem = splitList && column(0) > 0;
    const goesOn = rightItem || (splitList && part.lines.some((_, li) => column(li) > 0));
    const kept = p.shown ? laid.settled.prefix?.items[i] : undefined;
    const line = list && part.pinned ? pins.get(part.node)?.lines?.[0] : undefined;
    const box = kept ?? (line && listBoxOf(line, itemFrame, part.node.attrs.depth ?? 0));
    if (jump !== null || goesOn || box) {
      const columnOffset = goesOn ? f.colW + f.colGap : 0;
      const style = [
        jump === null ? '' : `margin-top:${jump}px`,
        box ? `--pg-item-left:${box.shift}px;--pg-item-width:${box.width + columnOffset}px` : '',
      ]
        .filter(Boolean)
        .join(';');
      const classes = [
        rightItem && 'pg-list-right',
        box && 'pg-list-measured',
        (goesOn || kept) && 'pg-set',
      ]
        .filter(Boolean)
        .join(' ');
      out.push(
        Decoration.node(part.pos - 1, part.pos - 1 + part.node.nodeSize, {
          ...(style ? { style } : {}),
          ...(classes ? { class: classes } : {}),
        }),
      );
    }
    out.push(
      ...lineDecorations(
        part.pos,
        part.lines,
        {
          soft: true,
          citationRows,
          split,
          width: box?.width ?? part.width,
          jumpBefore: (li) => jumpAt(p, part.row + li),
          column,
        },
        part.para,
      ),
    );
  });
  return out;
}

/** The block a document position is in. */
function blockAt(layout: Layout, pos: number) {
  let lo = 0;
  let hi = layout.blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.blocks[mid].start <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The part and line of a block that a row is, or null for a box. */
function lineOfRow(laid: Laid, row: number) {
  for (let i = laid.parts.length - 1; i >= 0; i--)
    if (row >= laid.parts[i].row) {
      const part = laid.parts[i];
      return { part, li: Math.min(part.lines.length - 1, row - part.row) };
    }
  return null;
}

/** The block and row a position is on. */
function rowAt(layout: Layout, pos: number) {
  const b = blockAt(layout, pos);
  const laid = layout.blocks[b];
  if (!laid || !laid.parts.length) return { b, row: 0 };
  let part = laid.parts[0];
  for (const p of laid.parts) if (p.pos - 1 <= pos) part = p;
  const o = pos - part.pos;
  let li = 0;
  while (li < part.lines.length - 1 && part.lines[li].to <= o) li++;
  return { b, row: part.row + li };
}

/** The first and last place a caret can be on a row (null for a box). */
function rowRange(layout: Layout, b: number, row: number) {
  const at = lineOfRow(layout.blocks[b], row);
  if (!at) return null;
  const line = at.part.lines[at.li];
  const first = at.part.pos + line.from;
  // A line that ends inside a word has no place of its own at its end: that is the next line's.
  const last = at.part.pos + line.to - line.trail - (line.hyphen ? 1 : 0);
  return { first, last: Math.max(first, last) };
}

/**
 * Whether a feature shows the galley as it is laid out (the reading layout, P44a): the layout's
 * own answers about places are then off.
 */
const asLaidOut = (ctx: Ctx) => ctx.parts.asLaidOut.some((on) => on());

/**
 * The place a point is on where it is on a glyph of the text as drawn: beside the character whose
 * box holds it, on the side nearer the point (G1-F18). Null off the text's own glyphs, and on an
 * atom's (its node view answers for itself). A line drawn otherwise than the layout has it (TeX's
 * line in a face wider than TeX's, wrapped) is then still clicked where it is seen: from the rows
 * of the layout, a click on a squeezed line put the caret on another line.
 */
function glyphAt(view: EditorView, left: number, top: number): number | null {
  const hit = view.dom.ownerDocument.caretPositionFromPoint?.(left, top);
  const text = hit?.offsetNode;
  if (!(text instanceof Text) || !view.dom.contains(text)) return null;
  if (
    text.parentElement?.closest('[contenteditable="false"]') !==
    view.dom.closest('[contenteditable="false"]')
  )
    return null;
  const range = view.dom.ownerDocument.createRange();
  for (const i of [hit!.offset - 1, hit!.offset]) {
    if (i < 0 || i >= text.length) continue;
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    for (const r of range.getClientRects())
      if (left >= r.left - 0.5 && left <= r.right + 0.5 && top >= r.top && top < r.bottom)
        try {
          return view.posAtDOM(text, hit!.offset);
        } catch {
          return null;
        }
  }
  return null;
}

/**
 * The place in the text nearest a point of the window: on a glyph, beside it (`glyphAt`); else
 * found from the layout: which sheet and column, which row of it, and only then, from the text's
 * own boxes, which letter of the row. Null where the point is on a box (the editor's own answer
 * is right there) or off the sheets, or while the galley is shown as laid out.
 */
function posAtPoint(view: EditorView, ctx: Ctx, left: number, top: number) {
  if (asLaidOut(ctx)) return null;
  const { f } = ctx;
  const layout = layoutKey.getState(view.state)!;
  const { placement, blocks } = layout;
  if (!blocks.length) return null;
  const glyph = glyphAt(view, left, top);
  if (glyph !== null) return { pos: glyph, ...rowAt(layout, glyph) };
  const origin = view.dom.getBoundingClientRect();
  const x = left - origin.left;
  const y = top - origin.top;
  const pages = Math.ceil(placement.slices / f.cols);
  const page = Math.min(pages - 1, Math.max(0, Math.floor(y / (f.pageH + f.gap))));
  const col = Math.min(
    f.cols - 1,
    Math.max(0, Math.floor((x - f.x + f.colGap / 2) / (f.colW + f.colGap))),
  );
  // A page across the whole text (after `\onecolumn`) has its rows in its first column.
  const k = pressSlice(placement.pag, Math.min(placement.slices - 1, page * f.cols + col), f.cols);
  // The rows of slice k, in order, from the block its column starts with.
  const first = placement.pag.columns[Math.min(k, placement.pag.columns.length - 1)]?.block ?? 0;
  let found: { b: number; row: number } | null = null;
  for (let b = first; b < blocks.length; b++) {
    const p = placement.blocks[b];
    // A float is a box out of the rows' order (and maybe on another slice): never a row of text.
    if (p.apart) continue;
    if (p.slice > k) break;
    const rows = blocks[b].rows;
    for (let row = 0; row < rows; row++) {
      const s = sliceOfRow(p, row).slice;
      if (s < k) continue;
      if (s > k) break;
      found = { b, row };
      const box = rowBox(p, row, blocks[b].lh, f);
      if (y < box.y + blocks[b].lh) break;
    }
    if (found && found.b === b && y < rowBox(p, found.row, blocks[b].lh, f).y + blocks[b].lh) break;
  }
  if (!found) return null;
  const range = rowRange(layout, found.b, found.row);
  if (!range) return null;
  const { first: a, last: z } = range;
  const caret = (pos: number) => view.coordsAtPos(pos, pos === a ? 1 : -1).left;
  let lo = a;
  let hi = z;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (caret(mid) <= left) lo = mid;
    else hi = mid - 1;
  }
  const pos = lo < z && left - caret(lo) > caret(lo + 1) - left ? lo + 1 : lo;
  return { pos, b: found.b, row: found.row };
}

/**
 * Bring the caret (or the box selected) into view below the bars that stay on screen over the
 * pages: the least scroll that does it, or with it a third of the way down (`third`: a jump).
 */
function revealCaret(view: EditorView, how: 'nearest' | 'third' = 'nearest') {
  if (view.isDestroyed) return;
  const { selection } = view.state;
  let rect: { top: number; bottom: number; left: number; right: number } | null = null;
  let box = false;
  if (selection instanceof NodeSelection) {
    const dom = view.nodeDOM(selection.from);
    if (dom instanceof HTMLElement) {
      rect = dom.getBoundingClientRect();
      box = true;
    }
  }
  try {
    rect ??= view.coordsAtPos(selection.head);
  } catch {
    return;
  }
  // A box in sight in part stays put: a press on it, or an arrow to it, never moves the page.
  reveal(view.dom, rect, how, box && how === 'nearest');
}

/**
 * Take the selection as the screen has it. The browser tells the editor of a click's new caret
 * in a task of its own, and a key can be handled first (input comes first in Chromium): Enter
 * pressed just after a click would split the paragraph the caret was in before. The visual view
 * does the same before its commands (`catchUp` in lib/visual.ts).
 *
 * Only for the first key after a press, and for a key that moves the caret (keys.ts), which may
 * follow a move the browser made itself just as closely (Down inside a column, then Home). At
 * any other key the editor's selection is the newer one: while text typed into an empty
 * paragraph is being redrawn the browser's caret stands before it for a moment, and taking that
 * put the rest of a word in front of its first letter.
 */
function catchUp(view: EditorView) {
  if (keepBlock(view)) return;
  const sel = view.dom.ownerDocument.getSelection();
  if (!sel?.anchorNode || !sel.focusNode) return;
  if (!view.dom.contains(sel.anchorNode) || !view.dom.contains(sel.focusNode)) return;
  try {
    const a = view.posAtDOM(sel.anchorNode, sel.anchorOffset);
    const b = view.posAtDOM(sel.focusNode, sel.focusOffset);
    const { anchor, head } = view.state.selection;
    if (a === anchor && b === head) return;
    const { doc } = view.state;
    const at = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    const next = TextSelection.between(at(a), at(b), 1);
    if (next.anchor !== anchor || next.head !== head)
      view.dispatch(view.state.tr.setSelection(next));
  } catch {
    // A selection the editor cannot place: its own stands.
  }
}

/**
 * Put a selected block's selection on the screen again where the browser dropped it by itself,
 * before the screen is read (`catchUp`, `keepsBlocks`). Returns whether it had.
 *
 * Chrome drops it whenever the page is given the focus and it holds the selection to be none: the
 * window comes back to the front, or a driver sends a key or a mouse event (DevTools'
 * `Input.dispatch…Event` focuses the page before each). `WebViewImpl::SetPageFocus` then "sets
 * the selection explicitly", a caret at `Position(element, 0)` of the focused editable element,
 * "moving the caret back to the beginning of the text". No script runs and no focus event is
 * sent; only `selectionchange` says so. A selected block was none to it where only pictures stand
 * between it and a block that prints nothing: the lemma and the proof once `\end{proof} % …` had
 * put a comment's block after the proof (with that block hidden, they were not).
 *
 * Read back, that caret is the start of the paper's first text: the picture just clicked was no
 * longer selected, and the Enter meant to open its LaTeX split the first heading. It is told from
 * a caret of the person's by where it is: at offset 0 of the editable element itself, in none of
 * its text, where no press or key puts one (theirs go in a text), and a selected block's own
 * selection on the screen is never collapsed.
 */
function keepBlock(view: EditorView) {
  if (!(view.state.selection instanceof NodeSelection) || !view.hasFocus()) return false;
  const sel = view.dom.ownerDocument.getSelection();
  if (!sel?.isCollapsed || sel.anchorNode !== view.dom || sel.anchorOffset !== 0) return false;
  // The editor writes its own selection to the screen (the text has the keyboard already).
  view.focus();
  return true;
}

/**
 * Every reading the editor makes of the screen (its DOM observer's `flush`: when the browser says
 * the selection changed, when the page under it changed, and for `readScreen`) keeps a selected
 * block selected first (`keepBlock`). The one place all of them pass; like `readScreen`'s, it is
 * the editor's own and not in the package's types.
 */
function keepsBlocks(view: EditorView) {
  const observer = (view as unknown as { domObserver: { flush(): void } }).domObserver;
  const flush = observer.flush;
  observer.flush = function (this: unknown) {
    if (!view.isDestroyed) keepBlock(view);
    flush.call(this);
  };
}

/** What the view gives its owner. */
export type Mounted = {
  view: EditorView;
  setEditable(on: boolean): void;
  /**
   * The selection as two places in the file's text (for the toggle to Source, P23), as it is
   * shown: a caret the browser has just moved is taken first.
   */
  place(destination?: 'source'): { anchor: number; head: number };
  /**
   * Select between two places in the file's text, and bring them into view (P23); with `focus`
   * (the default) the view takes the keyboard too. With `scroll` false the view is not moved.
   */
  select(anchor: number, head: number, focus?: boolean, scroll?: boolean): void;
  /**
   * The keyboard back to the text after a window or a tool put something in, with the caret at a
   * place in the file's text (`select`). A caret just after a block put in at a paragraph's end
   * (a display, a figure, a table) is in a new paragraph after it, not in what follows (G1-F17).
   */
  land(anchor: number, head: number, how?: 'nearest' | 'third'): void;
  /**
   * The keyboard back to the text, at its caret, with the caret's line brought into view below
   * the bars that stay on screen (G1-F28: after the PDF overlay, Find or "Skip to the text" the
   * caret was off screen, or under those bars).
   */
  focus(): void;
  /**
   * Where the toolbar's tools act (tools.ts, G1-F6): the selection as it is while the text has
   * the keyboard, or else as it was when the keyboard left it, followed through the edits since.
   * 'gone' if the text it stood by has been deleted since; 'new' in a paragraph just opened with
   * Enter and empty, which is not in the file yet; null if no place was ever chosen.
   */
  held(): { anchor: number; head: number } | 'gone' | 'new' | null;
  /**
   * The stretch of the file's text a comment or a proposal made now is about (stretch.ts, G1-F30):
   * the selection where the tools act (`held`), as the exact source range under it, or why it has
   * none. Null if no place was ever chosen; refused if the text it stood by has gone since.
   */
  stretch(): SourceRange | Refused | null;
  /** Undo in Pages: dismisses an empty Enter-opened paragraph before stepping Yjs history. */
  undo(): void;
  /** Redo in Pages. */
  redo(): void;
  destroy(): void;
};

/**
 * One Pages undo step: dismisses an empty paragraph just opened with Enter (not in Yjs yet),
 * otherwise steps the shared Yjs undo history. Used by both keyboard shortcuts and the toolbar.
 */
export function undoPages(
  bridge: Pick<Bridge, 'model'>,
  view: Pick<EditorView, 'state' | 'dispatch'>,
  undo: Pick<Y.UndoManager, 'undo'>,
): boolean {
  const { state } = view;
  const sel = state.selection;
  // A paragraph just opened with Enter is not in the paper yet: taking it back is the undo.
  if (bridge.model.phantom && sel.empty && !sel.$head.parent.content.size) {
    const near =
      Selection.findFrom(state.doc.resolve(sel.$head.before(1)), -1, true) ??
      Selection.findFrom(state.doc.resolve(sel.$head.after(1)), 1, true);
    if (near) {
      view.dispatch(state.tr.setSelection(near));
      return true;
    }
  }
  undo.undo();
  return true;
}

/**
 * How the view is mounted. A feature declares its own options here from its own module
 * (`declare module '../view'`, as features/styles.ts does).
 */
export interface PagesOptions {
  label: string;
  editable: boolean;
  nonce: string;
  frame?: Frame;
  marked?: HTMLElement;
}

/** A replace step can take a notice that the browser included in its selection without drawing it. */
function replacesInlineNotice(tr: Transaction): boolean {
  return tr.mapping.maps.some((map, i) => {
    let found = false;
    map.forEach((from, to) => {
      if (!found) found = hasInlineNotice(tr.docs[i], from, to);
    });
    return found;
  });
}

export function pageEditGuard(bridge: Bridge, editable: () => boolean): Plugin {
  return new Plugin({
    filterTransaction(tr, state) {
      if (tr.getMeta('projection')) return true;
      if (tr.docChanged) {
        if (!editable()) return false;
        if (replacesInlineNotice(tr)) {
          bridge.onReject();
          return false;
        }
      }
      // A key that only moves the selection must not leave the caret where nothing can be typed
      // (between blocks). A selected atom is still allowed.
      if (
        !tr.docChanged &&
        tr.selectionSet &&
        ((tr.selection instanceof TextSelection && !tr.selection.$head.parent.inlineContent) ||
          (tr.selection instanceof NodeSelection && !tr.selection.node.isAtom))
      )
        return false;
      return bridge.filter(tr, state);
    },
  });
}

export function mountPages(root: HTMLElement, source: PagesSource, opts: PagesOptions): Mounted {
  const f = opts.frame ?? ARTICLE;
  const { undo } = source;
  let editable = opts.editable;
  root.classList.add('pg-root');
  setVariables(root, f);
  const host = document.createElement('div');
  root.append(host);

  // Where the screen ends, before anything is drawn (far.ts). The first layout breaks the lines
  // on the screen and a page past it, and draws the rest cheaply: the next steps bring the pages
  // after it up to date before a key would.
  const near0 = nearOf(root, f);
  const first = nearOf(root, f, 0);
  let near = () => near0;
  /** Bring what is in view up to date now (far.ts `now`), once the view has a watcher. */
  let farNow = () => {};
  // A press in the text, whose caret the editor may not have heard of at the next key.
  let pressed = false;
  // When a key was last pressed in the text: settling holds the caret's block back after one.
  let lastKey = -Infinity;

  const transparent: ReadonlySet<string> = source.prose?.length
    ? new Set([...DEFAULT_TRANSPARENT, ...source.prose])
    : DEFAULT_TRANSPARENT;
  const bridge = new Bridge(source.ytext, schema, {
    transparent,
    ligatures: true,
    preserveSplitSeparator: true,
  });
  undo.addTrackedOrigin(bridge);
  bridge.onReject = () =>
    source.say?.('That edit spans LaTeX structure. Make it in the source editor.');

  // The features (features.ts), in their order. The view tells them nothing but what they ask
  // for; they tell it when a size or a pin changes.
  const pins = new WeakMap<PMNode, Pin>();
  const built = new WeakSet<PMNode>();
  let historyDrawing: DrawingPins | undefined;
  let lineBuild: string | null = null;
  const now = () => layoutKey.getState(view.state)!;
  /**
   * Lay the view out again: a transaction that changes nothing but what is drawn. Every
   * transaction writes the editor's selection to the screen, and the browser may have moved the
   * selection since the editor last heard of it (it says where Shift+Arrow took it in a task of
   * its own). That move is read first; without it, a relayout landing between the keys put the
   * screen's selection back where it was, and Mod+B made "G\\textbf{annet}" of "Gannet".
   */
  const layAgain = (told: Told) => {
    if (press.on()) {
      press.wait(told);
      // The view says it is behind until then (`data-pending`).
      afterPress();
      return;
    }
    if (!view.composing) readScreen(view);
    view.dispatch(view.state.tr.setMeta(layoutKey, told));
  };
  /**
   * A press on the pages, during which the layout is not made again (`pressOf`): what asks for
   * one meanwhile is answered once the press is over.
   */
  const press = pressOf<Told>(root, (tolds) => {
    if (view.isDestroyed) return;
    for (const told of tolds) layAgain(told);
    // The block the caret left with the press, its first lines still as they were typed.
    if (frozenLeft()) {
      if (!view.composing) readScreen(view);
      view.dispatch(view.state.tr);
    }
    afterPress();
  });
  /** The caret has left the block it was typing in, which is not broken whole again yet. */
  const frozenLeft = () => !!ctx.frozen && ctx.frozen !== view.state.selection.$head.parent;
  /** The pages out of sight are gone on with after a press (far.ts), once the view has them. */
  let afterPress = () => {};
  const env: FeatureEnv = {
    root,
    source,
    opts,
    frame: f,
    bridge,
    editable: () => editable,
    view: () => view,
    sourceWidth: (text) => ctx.measure(text, ctx.fonts.atom),
    sourceRows: (node) => boxRows(node, ctx),
    face: (tag) => ({
      width: (text) => ctx.measure(text, ctx.fonts.of(tag, [])),
      size: ctx.fonts.size(tag),
    }),
    // Both only grow: the sum changes when either does.
    version: () => ctx.version + ctx.mathsVersion,
    lastKey: () => lastKey,
    pins,
    built,
    drawHistory(history) {
      historyDrawing = history;
      ctx.pins = history?.pins ?? pins;
      ctx.built = history?.built ?? built;
    },
    historyCrop(node, rect) {
      if (historyDrawing?.built.has(node)) return restoredCrop(historyDrawing.crops, rect);
    },
    setBuiltLines(build, proved) {
      const expired = lineBuild !== build && ctx.carried !== null;
      if (lineBuild !== build) {
        lineBuild = build;
        ctx.carried = null;
      }
      ctx.provedLines = new WeakMap();
      for (const { node, lines } of proved) if (node !== null) ctx.provedLines.set(node, lines);
      return expired;
    },
    layout: {
      count: () => now().blocks.length,
      rows: (b) => now().blocks[b].rows,
      rowAt: (pos) => rowAt(now(), pos),
      line(b, row) {
        const at = lineOfRow(now().blocks[b], row);
        return at && { pos: at.part.pos, li: at.li, lines: at.part.lines };
      },
      shown(b, row) {
        const l = now();
        const box = rowBox(l.placement.blocks[b], row, l.blocks[b].lh, f);
        // A box the paginator gave less room than its height is drawn in that room (G1-F22).
        const h = l.placement.pag.places[b]?.room ?? l.blocks[b].lh;
        return { slice: box.slice, x: box.x, y: box.y, h };
      },
      head(k) {
        const c = now().placement.pag.columns[k];
        return c ? { b: c.block, row: c.line } : null;
      },
      slices: () => now().placement.slices,
      block: (b) => ({ start: now().blocks[b].start, node: now().blocks[b].node }),
      placed(b) {
        const l = now();
        const laid = l.blocks[b];
        return {
          node: laid.node,
          text: laid.kind === 'text',
          pinned: laid.parts.length > 0 && laid.parts.every((part) => part.pinned || part.cited),
          wide: laid.parts.some((part) => part.wide),
          squeezed: laid.parts.some(
            (part) => squeezedLine(part.para, part.lines, ctx.measure) >= 0,
          ),
          parts: laid.parts.map((part) => ({
            node: part.node,
            rows: part.lines.length,
            pinned: part.pinned,
            over: !!part.over,
          })),
          open: () => laid.parts.some((part) => !!ctx.opened?.(part.pos)),
          unindented:
            laid.flush &&
            laid.node.type.name === 'paragraph' &&
            !!laid.parts[0]?.pinned &&
            !roleOf(parts, laid.node) &&
            indentedInPdf(ctx.pins.get(laid.node), f),
          fixed: l.placement.pag.places[b]?.fixed !== undefined,
          anchored: !!laid.settled.at,
          built: laid.settled.at ?? null,
          apart: !!l.placement.pag.places[b]?.apart,
          changed: laid.settled.changed,
          role: roleOf(parts, laid.node)?.kind,
          rows: laid.rows,
          lh: laid.lh,
        };
      },
      rough: () => now().rough >= 0,
      sync: () => farNow(),
      foot(k) {
        const l = now();
        const { pag } = l.placement;
        const c = pag.columns[k];
        if (!c || k >= l.placement.slices) return null;
        // The last row of the slice: the one before the next slice's first, or the paper's last,
        // past blocks that take no row.
        const next = pag.columns[k + 1] ?? { block: pag.blocks.length, line: 0 };
        let b = next.line > 0 ? next.block : next.block - 1;
        let row = next.line > 0 ? next.line - 1 : (l.blocks[b]?.rows ?? 0) - 1;
        while (b >= c.block && (row < 0 || !l.blocks[b]!.lh)) row = (l.blocks[--b]?.rows ?? 0) - 1;
        const top = target(k, f).y;
        if (b < c.block) return { feet: c.feet ?? [], top, bottom: top };
        const box = rowBox(l.placement.blocks[b]!, row, l.blocks[b]!.lh, f);
        const h = pag.places[b]?.room ?? l.blocks[b]!.lh;
        return { feet: c.feet ?? [], top, bottom: box.slice === k ? box.y + h : top };
      },
    },
    unlike(node) {
      for (const unlike of parts.unlike) {
        const said = unlike(node);
        if (said) return said;
      }
      return null;
    },
    atomSaid(node, pos) {
      for (const atom of parts.atom) {
        const said = atom(node, pos);
        if (said) return said;
      }
      return { name: namedBySource(node), hidden: !!unprintedOf(node) };
    },
    caughtUp: (build) => parts.caughtUp.every(({ up }) => up(build)),
    behind: (build) => parts.caughtUp.find(({ up }) => !up(build))?.name ?? null,
    forget: (node) => void ctx.texts.delete(node),
    relayout(why, before) {
      if (before) press.stageBeforeLayout(before);
      layAgain(why === 'rebreak' ? { rebreak: true } : { settle: true });
    },
    toolsAfter: (pos) => keepAfter?.(pos),
  };
  /** Set once the view is made (`keepAfter`, below). */
  let keepAfter: ((pos: number) => void) | null = null;
  const parts = mountFeatures(FEATURES, env);

  // The faces are read once the features have set the look.
  const ctx: Ctx = {
    f,
    abstractTitlePitch: opts.styles?.abstract.title?.pitch,
    measure: canvasMeasure(),
    fonts: readFonts(root),
    version: 0,
    mathsVersion: 0,
    texts: new WeakMap(),
    rows: new WeakMap(),
    units: new WeakMap(),
    ids: new WeakMap(),
    next: 0,
    held: new Set(),
    policy: breakPolicy(),
    frozen: null,
    pins,
    built,
    wide: new WeakSet(),
    loose: new WeakSet(),
    moved: new Set(),
    parts,
    charW: new Map(),
    boxH: new WeakMap(),
    sizes: 0,
    settled: new WeakMap(),
    provedLines: new WeakMap(),
    carried: null,
    boxAt: new WeakMap(),
  };
  root.dataset.breaker = ctx.policy;

  const layout = new Plugin<Layout>({
    key: layoutKey,
    state: {
      init: (_, state) => lay(state.doc, null, DecorationSet.empty, ctx, first, null),
      apply(tr, before, old, state) {
        const told = tr.getMeta(layoutKey) as Told | undefined;
        press.beforeLayout(
          tr.docChanged,
          Boolean(told),
          ctx.frozen !== null && ctx.frozen !== state.selection.$head.parent,
        );
        if (told && ('remeasure' in told || 'policy' in told)) {
          if ('remeasure' in told) {
            ctx.measure.clear();
            ctx.charW.clear();
            ctx.fonts = readFonts(root);
          } else ctx.policy = told.policy;
          ctx.version++;
          ctx.sizes++;
          ctx.frozen = null;
          // Broken again near the screen; elsewhere on the lines they had until a step comes.
          return lay(state.doc, before, before.decos, ctx, near(), null);
        }
        const original = tr.docChanged ? bridge.restoredParagraph(tr) : undefined;
        const change = tr.docChanged
          ? {
              mapping: tr.mapping,
              composing: tr.getMeta('composition') !== undefined,
              restored: original && { original, current: state.selection.$head.parent },
            }
          : null;
        let next = before;
        if (told && 'rebreak' in told) {
          ctx.sizes++;
          const typing = typingOf(old, state, ctx.texts, tr.mapping);
          for (const node of ctx.held) ctx.texts.delete(node);
          ctx.held.clear();
          next = lay(state.doc, before, before.decos, ctx, near(), null, typing);
        } else if (tr.docChanged) {
          next = lay(
            state.doc,
            before,
            before.decos.map(tr.mapping, tr.doc),
            ctx,
            near(),
            change,
            typingOf(old, state, ctx.texts, tr.mapping),
          );
        } else if (told && 'settle' in told) {
          next = lay(state.doc, before, before.decos, ctx, near(), null);
        } else if (told)
          next = lay(
            state.doc,
            before,
            before.decos,
            ctx,
            told.flush,
            null,
            null,
            told.budget,
            true,
          );
        // The caret has left the block it was typing in: that block is broken whole again. Not
        // while the press that took the caret out of it is under way (`pressOf`): broken again,
        // the block may be a line shorter, and every line below it, the one pressed on too,
        // would move from under the pointer.
        if (ctx.frozen && ctx.frozen !== state.selection.$head.parent && !press.on()) {
          ctx.texts.delete(ctx.frozen);
          ctx.frozen = null;
          next = lay(
            state.doc,
            next,
            next.decos,
            ctx,
            near(),
            change && { mapping: change.mapping, composing: false },
          );
        }
        return next;
      },
    },
    props: {
      decorations: (state) => layoutKey.getState(state)!.decos,
      handleKeyDown: (view, event) => ((lastKey = performance.now()), keyDown(view, event)),
      handleKeyPress: (view, event) => firstLetter(view, event),
    },
    view: (view) => {
      const sheets = drawSheets(root);
      const rules = sliceRules(opts.nonce);
      const draw = () => {
        const { placement } = layoutKey.getState(view.state)!;
        rules.update(placement.slices, f);
        sheets.update(Math.ceil(placement.slices / f.cols), f);
      };
      draw();
      const far = watchFar({
        root,
        marked: opts.marked ?? root,
        frame: () => f,
        near: near0,
        behind: () => {
          const l = layoutKey.getState(view.state)!;
          const at = [l.stale, l.rough]
            .filter((b) => b >= 0)
            .map((b) => l.placement.blocks[b].slice);
          if (fontsDue) at.push(0);
          return at.length ? Math.min(...at) : null;
        },
        rough: () => layoutKey.getState(view.state)!.rough >= 0,
        flush: (upTo, budget) => {
          // Estimated lines are broken out of the editor's sight; the paper is laid out again
          // once none is left (`data-pending` stays until then: `behind` reads the layout).
          const l = layoutKey.getState(view.state)!;
          if (budget > 0 && l.rough >= 0 && breakAhead(view.state.doc, l, ctx, upTo, budget) >= 0)
            return;
          layAgain({ flush: upTo, budget });
        },
        busy: () => view.composing || fontsDue !== null || press.on(),
        held: () => press.waiting() || (press.on() && frozenLeft()),
        lastKey: () => lastKey,
      });
      afterPress = far.later;
      // Faces that arrived since the last layout, not laid out for yet (`fontsChanged`).
      let fontsDue: 'all' | 'maths' | null = null;
      /** Cancels the layout for faces that arrived, while it is to come. */
      let fontsFrame: (() => void) | null = null;
      near = far.near;
      farNow = far.now;
      far.later();
      // A press that is not on a line's own text (a margin, after a short line, below a column's
      // last line): the browser would look for the nearest text in the galley as it is laid out,
      // not as it is shown, so the place is found from the layout instead.
      const beside = (event: MouseEvent) => {
        pressed = true;
        // Taken already: a press on a picture selects it (nodes/hardview.ts, G1-F16).
        if (event.button !== 0 || event.detail > 1 || event.defaultPrevented) return;
        const want = posAtPoint(view, ctx, event.clientX, event.clientY);
        if (!want) return;
        const l = layoutKey.getState(view.state)!;
        const hit = document.caretPositionFromPoint?.(event.clientX, event.clientY);
        if (hit && view.dom.contains(hit.offsetNode) && hit.offsetNode !== view.dom) {
          try {
            const native = rowAt(l, view.posAtDOM(hit.offsetNode, hit.offset, -1));
            if (native.b === want.b && native.row === want.row) return;
          } catch {
            // Not a place in the text: ours it is.
          }
        }
        event.preventDefault();
        view.focus();
        const anchor = event.shiftKey ? view.state.selection.anchor : want.pos;
        view.dispatch(
          view.state.tr
            .setSelection(TextSelection.create(view.state.doc, anchor, want.pos))
            .setMeta(caretClick, { y: event.clientY }),
        );
      };
      // After a composition its text blocks are broken again, once the editor has read what the
      // input method left (which it does a little later).
      let rebreak = 0;
      const composed = () => {
        clearTimeout(rebreak);
        rebreak = window.setTimeout(() => {
          if (ctx.held.size && !view.isDestroyed) layAgain({ rebreak: true });
        }, 60);
      };
      // A face that arrives after the first layout changes the widths drawn in it: every width,
      // if it is a face of the galley's text. KaTeX's faces change only the formulas: those and
      // the blocks they are in are measured again. Any other (pdf.js's, for the pictures of hard
      // blocks) changes nothing measured here, and is not a reason to lay the paper out again.
      //
      // Laid out again after the next paint, not in the task the faces arrive in: they arrive
      // just after the paper is first laid out, and the two in one frame made the longest frame
      // of its opening. Until then the view says a page is behind (`busy`, far.ts).
      const fontsChanged = (event: Event) => {
        if (view.isDestroyed) return;
        const loaded = (event as FontFaceSetLoadEvent).fontfaces;
        const names = loaded?.map((face) => familyName(face.family));
        const all = !names || names.some((name) => ctx.fonts.families.has(name));
        if (!all && !names.some((name) => name.startsWith('katex_'))) return;
        fontsDue = fontsDue === 'all' || all ? 'all' : 'maths';
        if (fontsFrame) return;
        // In a tab behind others, which draws no frame, at once (lib/shown.ts `inFrame`): busy
        // until then, its estimated lines were never broken.
        fontsFrame = inFrame(() => {
          const after = window.setTimeout(() => {
            const due = fontsDue;
            fontsFrame = null;
            fontsDue = null;
            if (view.isDestroyed || !due) return;
            if (due === 'all') layAgain({ remeasure: true });
            else facesOfMaths();
          });
          fontsFrame = () => clearTimeout(after);
        });
        far.later();
      };
      const facesOfMaths = () => {
        ctx.mathsVersion++;
        view.state.doc.descendants((node) => {
          if (!node.isTextblock) return true;
          let maths = false;
          node.forEach((child) => void (maths ||= child.type.name === 'math_inline'));
          if (maths) ctx.texts.delete(node);
          return false;
        });
        layAgain({ rebreak: true });
      };
      // The other line breaker, switched on here or anywhere else in this browser.
      const offPolicy = onBreakPolicy((policy) => {
        if (view.isDestroyed) return;
        root.dataset.breaker = policy;
        layAgain({ policy });
        source.say?.(`Line breaking: ${POLICY_NAMES[policy]}.`);
      });
      root.addEventListener('mousedown', beside);
      view.dom.addEventListener('compositionend', composed);
      document.fonts.addEventListener('loadingdone', fontsChanged);
      return {
        update(v, prev) {
          if (layoutKey.getState(v.state) !== layoutKey.getState(prev)) draw();
          far.later();
        },
        destroy() {
          clearTimeout(rebreak);
          fontsFrame?.();
          offPolicy();
          far.destroy();
          root.removeEventListener('mousedown', beside);
          view.dom.removeEventListener('compositionend', composed);
          document.fonts.removeEventListener('loadingdone', fontsChanged);
          rules.destroy();
          sheets.destroy();
        },
      };
    },
  });

  /** Mod+Alt+Shift+B: the other line breaker, until gate G1 keeps one (policy.ts). */
  const switchPolicy = () => (setBreakPolicy(otherPolicy(ctx.policy)), true);

  /**
   * A letter typed into an empty paragraph (or heading, or item) is put in by the editor, not the
   * browser. The browser writes it in place of the paragraph's placeholder break, and the editor
   * then moves it into its line's element; in Chromium the caret was then left in front of the
   * letter in most runs, and the rest of the word went there ("resh words.F"). Any other letter
   * is the browser's to put in (that is how input methods and spell checkers work).
   */
  const firstLetter = (view: EditorView, event: KeyboardEvent) => {
    const { selection } = view.state;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;
    const { parent } = selection.$from;
    if (!parent.isTextblock || parent.content.size) return false;
    if (event.ctrlKey || event.metaKey || [...event.key].length !== 1 || event.key < ' ')
      return false;
    view.dispatch(view.state.tr.insertText(event.key).scrollIntoView());
    return true;
  };

  /**
   * The keys that move by lines and pages: the features' (keys.ts). As laid out (the reading
   * layout) they are told so, and answer only what the browser's own moves get wrong: the ends of
   * the paper (G1-F17). The caret is caught up first in either layout: in the reading layout it
   * was not, and the first keys after a click went to the caret from before it (the browser had
   * not said yet where the click put it), where the bridge refused them as an edit of the LaTeX
   * around the text.
   */
  const keyDown = (view: EditorView, event: KeyboardEvent) => {
    if ((pressed || parts.moves.some((moves) => moves(event))) && !view.composing) catchUp(view);
    pressed = false;
    const laidOut = asLaidOut(ctx);
    return parts.keyDown.some((down) => down(view, event, laidOut));
  };

  // The person's own undo history, shared with the source view (as the visual view does).
  const runUndo = () => {
    if (view.isDestroyed) return;
    undoPages(bridge, view, undo);
    if (!view.hasFocus()) keep();
  };
  const runRedo = () => {
    if (view.isDestroyed) return;
    undo.redo();
  };
  const undoKey = () => (runUndo(), true);
  const redoKey = () => (runRedo(), true);
  const compile = () => (requestCompile(), true);
  /** A tool of the editor's toolbar, asked for by its shortcut: the editor's to do (tools.ts). */
  const tool = (what: PagesTool) => {
    if (!editable || !source.tool) return false;
    source.tool(what);
    return true;
  };
  const tools = new Plugin({
    props: {
      handleKeyDown(view, event) {
        const what = view.composing ? null : altTool(event);
        return what !== null && tool(what);
      },
    },
  });

  /**
   * Keep the eye still through a change of the layout (G1-F28). Whatever moves the lines (a build
   * settling, a page laid out after the keys, someone else's edit, the person's own key moving a
   * paragraph to the other page) moves the view by as much, in the same frame: the line the eye
   * is on stays at its height in the window. The eye is on the caret's line while the text has
   * the keyboard and the caret is in sight, otherwise on the top of the paper if it is still
   * visible, or the first line in sight after scrolling. Before, a settle that moved Results
   * between pages 1 and 2 moved the line being typed 404 px down the screen, and under first fit
   * off it (pi-reviewer F3).
   *
   * For a key the person typed the layout answers, from the rows before and after, with nothing
   * read from the screen (a key's cost, DESIGN 5): the line the caret was on is followed, from its
   * first place, so that a line wrapped by the key is not taken for a move. For anything else the
   * screen is read before and after, to the pixel (a pinned line is set at the build's baseline).
   * Gives what to do once the change is drawn, which is done once (`still`), or null.
   */
  const keepEye = (
    was: EditorState,
    state: EditorState,
    trs: readonly Transaction[],
  ): (() => void) | null => {
    const before = layoutKey.getState(was)!;
    const after = layoutKey.getState(state)!;
    if (before === after || view.isDestroyed || !before.blocks.length || asLaidOut(ctx))
      return null;
    const map = (pos: number) => trs.reduce((at, t) => t.mapping.map(at, -1), pos);
    let done = false;
    const once = (fn: () => void) => () => {
      if (done) return;
      done = true;
      fn();
    };
    // A key typed, or a step of the pages out of sight being laid out (far.ts, many a second on a
    // long paper after an edit): from the layout alone. Read from the screen, each step forced a
    // layout of the whole view before and after it, and bringing the 27 other pages of a 30-page
    // paper up to date after an edit took 1319 ms, not 400 (pages.perf, P16).
    const typed = trs.some((t) => t.docChanged && !t.getMeta('projection'));
    const far = trs.some((t) => {
      const told = t.getMeta(layoutKey) as Told | undefined;
      return !!told && 'flush' in told;
    });
    if (typed || far) {
      const top = (l: Layout, r: { b: number; row: number }) =>
        rowBox(l.placement.blocks[r.b], r.row, l.blocks[r.b].lh, f).y;
      // The caret's line while the text has the keyboard and it is in sight (a key's always is),
      // otherwise the first line in sight once the top of the paper has passed out of view.
      const band = inSight ?? readSight();
      let r: { b: number; row: number } | null = null;
      if (view.hasFocus()) {
        const c = rowAt(before, was.selection.head);
        const y = top(before, c);
        if (typed || !band || (y + before.blocks[c.b].lh > band.top && y < band.bottom)) r = c;
      }
      if (!r && !typed && band && band.top > 0) r = firstInSight(before, band);
      if (!r) return null;
      const at = lineOfRow(before.blocks[r.b], r.row);
      const first = at ? at.part.pos + at.part.lines[at.li].from : before.blocks[r.b].start;
      const y0 = top(before, r);
      return once(() => {
        const moved = top(after, rowAt(after, map(first))) - y0;
        if (Math.abs(moved) >= 1) scrollBy(scrollerOf(view.dom), moved);
      });
    }
    const scroller = scrollerOf(view.dom);
    const shown = sight(scroller);
    const coords = (pos: number) => {
      try {
        return view.coordsAtPos(pos);
      } catch {
        return null;
      }
    };
    let pos: number | null = null;
    if (view.hasFocus()) {
      const c = coords(was.selection.head);
      if (c && c.bottom > shown.top && c.top < shown.bottom) pos = was.selection.head;
    }
    if (pos === null) {
      const o = view.dom.getBoundingClientRect();
      if (o.top >= shown.top) return null;
      pos = view.posAtCoords({ left: o.left + f.x + 2, top: shown.top + 2 })?.pos ?? null;
    }
    const y0 = pos === null ? null : coords(pos)?.top;
    if (pos === null || y0 == null) return null;
    const eye = pos;
    return once(() => {
      const y1 = coords(map(eye))?.top;
      if (y1 != null && Math.abs(y1 - y0) > 0.5) scrollBy(scrollerOf(view.dom), y1 - y0);
    });
  };
  /**
   * The band of the galley in sight (from its top, in CSS pixels), as last read off the screen: at
   * every scroll, when the screen is laid out anyway. Read from it, a key or a step of the far
   * pages forces no layout (`keepEye`).
   */
  let inSight: { top: number; bottom: number } | null = null;
  const readSight = () => {
    if (view.isDestroyed) return null;
    const s = sight(scrollerOf(view.dom));
    const o = view.dom.getBoundingClientRect().top;
    inSight = { top: s.top - o, bottom: s.bottom - o };
    return inSight;
  };
  /** The first row of a layout whose top is in the band `band` (galley pixels). */
  const firstInSight = (l: Layout, band: { top: number; bottom: number }) => {
    for (let b = 0; b < l.blocks.length; b++) {
      const p = l.placement.blocks[b];
      const { rows, lh } = l.blocks[b];
      if (p.apart || rowBox(p, rows - 1, lh, f).y < band.top) continue;
      for (let row = 0; row < rows; row++) {
        const y = rowBox(p, row, lh, f).y;
        if (y >= band.top && y < band.bottom) return { b, row };
      }
    }
    return null;
  };
  // Read again after a scroll, when it is next needed.
  const scrolled = () => void (inSight = null);
  document.addEventListener('scroll', scrolled, { capture: true, passive: true });
  addEventListener('resize', scrolled);
  addEventListener(SCROLLED, scrolled);

  /**
   * What keeps the eye still through the change being drawn now (`keepEye`). A change drawn while
   * another is (a feature's view dispatching as it is updated) has its own, and the outer one is
   * kept for after it: one in place of the other lost the outer change's move.
   */
  /** The change being drawn changes the text (a key typed): see `handleScrollToSelection`. */
  let typing = false;
  let still: (() => void) | null = null;

  const opening = bridge.doc();
  const view: EditorView = new EditorView(host, {
    state: EditorState.create({
      doc: opening,
      // The caret before the first text, where a person starts. ProseMirror's own start selects
      // the first block whole when it is an atom (the preamble), and the view toggle carried that
      // to Source: the preamble selected, never chosen, with the selection's menu over the toolbar.
      selection: textAtEdge(opening) ?? undefined,
      plugins: [
        layout,
        pageEditGuard(bridge, () => editable),
        ...parts.plugins,
        keymap({
          [VISUAL_SHORTCUTS.undo]: undoKey,
          'Mod-y': redoKey,
          [VISUAL_SHORTCUTS.redo]: redoKey,
          [VISUAL_SHORTCUTS.compile]: compile,
          [VISUAL_SHORTCUTS.compileAlso]: compile,
          Enter: (state) => aboveHeading(state),
          Tab: (state, dispatch) => nestKey(1, state, dispatch),
          'Shift-Tab': (state, dispatch) => nestKey(-1, state, dispatch),
          // Shift makes the letter a capital; on a Mac, Option makes it another character, and
          // the key's code is read as the lower case letter.
          'Mod-Alt-Shift-B': switchPolicy,
          'Mod-Alt-Shift-b': switchPolicy,
          // The toolbar's shortcuts, which it advertises on the page too.
          ...Object.fromEntries(
            Object.entries(TOOL_KEYS).map(([key, what]) => [key, () => tool(what)]),
          ),
        }),
        tools,
        keymap(baseKeymap),
      ],
    }),
    editable: () => editable,
    nodeViews: parts.nodeViews,
    attributes: () => ({
      class: 'pg-galley',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': opts.label,
      spellcheck: 'false',
      ...(editable ? {} : { 'aria-readonly': 'true' }),
    }),
    // The caret brought into view below the bars that stay on screen over the pages (their
    // heights are the scroller's scroll padding, PagesView): the editor's own scroll put a line
    // it brought into view under them (G1-F28, keyboard-sr F4).
    // The eye is kept still first, if the change moved it: then the caret is where it was.
    handleScrollToSelection: (view) => {
      still?.();
      revealCaret(view);
      // A caret put somewhere (not a key typed) is looked at again a frame on: what it came back
      // from may still change size then (a picture's LaTeX closed, its picture drawn again), and in
      // the reading layout nothing follows that. Brought back into view if it is out of it.
      if (!typing) {
        const { selection } = view.state;
        requestAnimationFrame(() => {
          if (!view.isDestroyed && view.hasFocus() && view.state.selection.eq(selection))
            revealCaret(view);
        });
      }
      return true;
    },
    dispatchTransaction(tr) {
      const was = view.state;
      const { state, transactions } = was.applyTransaction(tr);
      typing = transactions.some((t) => t.docChanged);
      const keep = keepEye(was, state, transactions);
      const outer = still;
      still = keep;
      view.updateState(state);
      keep?.();
      still = outer;
      // A transaction the filters refused was not applied: its document and caret are not the
      // view's. Told of one, the bridge took the caret of the refused change for a move out of a
      // paragraph just opened with Enter, dropped that paragraph, and the caret fell into the
      // next block: Enter twice, then a letter, wrote `\section{XConclusion}` (walk W9).
      if (!transactions.length) return;
      bridge.applied(tr);
      for (const applied of parts.applied) applied(tr);
    },
  });
  // The editor asks for a place under a point when a click lands while a change is pending, and
  // where something is dropped. Its own answer takes a point outside a paragraph's box to be
  // before or after it; the lines of a split paragraph are outside it. Where both agree on the
  // row (a click on an atom, say) its own answer, which knows about atoms, is kept.
  const native = view.posAtCoords.bind(view);
  view.posAtCoords = (coords) => {
    const own = native(coords);
    const want = posAtPoint(view, ctx, coords.left, coords.top);
    if (!want) return own;
    if (own) {
      const l = layoutKey.getState(view.state)!;
      const at = rowAt(l, own.pos);
      if (at.b === want.b && at.row === want.row) return own;
    }
    return { pos: want.pos, inside: -1 };
  };
  ctx.opened = (pos) => {
    try {
      return !!(view.nodeDOM(pos - 1) as HTMLElement | null)?.querySelector?.('.pw-open');
    } catch {
      return false;
    }
  };
  ctx.openCommandPart = () => {
    // A co-author can replace the command while this field is still focused. The projected
    // replacement maps its NodeSelection to text before the field asks to be measured again.
    const active = view.dom.ownerDocument.activeElement?.closest('.pw-c.pw-open');
    if (active && view.dom.contains(active))
      return view.state.doc.resolve(view.posAtDOM(active, 0, -1)).start();
    const { selection } = view.state;
    if (!(selection instanceof NodeSelection) || !selection.node.isInline) return;
    const dom = view.nodeDOM(selection.from);
    if (dom instanceof HTMLElement && dom.matches('.pw-c.pw-open')) return selection.$from.start();
  };
  // A selection the browser dropped by itself is never read as the person's (`keepBlock`).
  keepsBlocks(view);
  bridge.attach({ getState: () => view.state, dispatch: (tr) => view.dispatch(tr) });
  bridge.sync();

  for (const start of parts.start) start(view);

  /** The selection as two places in the file's text, as it is shown (`place`). */
  const placeNow = (destination?: 'source') => {
    // The caret as it is shown, which the editor may not have heard of yet (`readScreen`).
    readScreen(view);
    const { doc, selection } = view.state;
    return selectionPlace(bridge.model, doc, selection, destination);
  };
  /**
   * The caret is in a paragraph just opened with Enter, which is not in the file until something
   * is typed in it (the bridge's phantom): its place in the file is the start of the next block.
   */
  const inNew = () => {
    const { selection } = view.state;
    const phantom = bridge.model.phantom;
    return !!phantom && selection.$head.depth === 1 && selection.$head.index(0) === phantom.index;
  };
  /**
   * Whether a caret at `$at` stands just after a block that was put in at a paragraph's end: at
   * the start of a heading, or of a paragraph of its own (a blank line before it in the file),
   * right after a printed block that is not text. A paragraph that a display is in the middle of
   * goes on after it with no blank line: there the caret stays, to go on with the sentence.
   */
  const afterBlock = ($at: ResolvedPos) => {
    if ($at.depth !== 1 || $at.parentOffset || !$at.parent.isTextblock) return false;
    const i = $at.index(0);
    const prev = i > 0 ? $at.doc.child(i - 1) : null;
    if (!prev || prev.isTextblock || unprintedOf(prev)) return false;
    if ($at.parent.type.name !== 'paragraph') return true;
    const { blocks, phantom, parsed } = bridge.model;
    const [a, b] = [blocks[i - 1], blocks[i]];
    if (phantom || !a || !b) return false;
    return /\n[ \t]*\n/.test(parsed.src.slice(a.start + a.body.text.length, b.start));
  };
  /**
   * Enter at the start of a heading opens a paragraph above it, with the caret in it (G1-F17).
   * The editor's own split made the empty paragraph above and kept the caret in the heading, and
   * an empty paragraph without the caret is not kept: Enter did nothing.
   */
  const aboveHeading = (state: EditorState) => {
    const { selection } = state;
    const $h = selection.$head;
    if (!selection.empty || $h.depth !== 1 || $h.parentOffset) return false;
    if ($h.parent.type.name !== 'heading' || !editable) return false;
    return openParagraphAt(view, $h.before(1));
  };

  /**
   * Tab and Shift+Tab in a list item move it, with the items under it, one level in or out
   * (DESIGN 3.2 "Lists"). In an item that cannot move (the first of its list, or one not nested)
   * the key does nothing, rather than taking the focus out of the text. Anywhere else the key is
   * the browser's.
   */
  const nestKey = (by: 1 | -1, state: EditorState, dispatch?: (tr: Transaction) => void) => {
    if (state.selection.$from.parent.type.name !== 'list_item' || !editable) return false;
    const tr = nestItem(state, by);
    if (tr && dispatch) dispatch(tr.scrollIntoView());
    return true;
  };

  /**
   * A picture (a block of LaTeX) is selected: there is no caret, and no place for a tool to act
   * at. Typed keys are refused there, with words (nodes/hardview.ts); a tool is too, as with no
   * place chosen (G1-INV: a footnote asked for on a selected figure went in at the start of the
   * paragraph after it, or between two pictures, where no caret was drawn).
   */
  const onBlock = () => {
    const { selection } = view.state;
    return selection instanceof NodeSelection && selection.node.type.name === 'raw_block';
  };
  /** Where the toolbar's tools act, now (`held`). */
  const heldNow = () => (inNew() ? 'new' : onBlock() ? null : placeNow());
  /**
   * Where the keyboard left the text from, kept as it went (tools.ts): the toolbar's tools act
   * there. Not when it goes into a field of the text's own (a formula's LaTeX, opened in place);
   * when it leaves such a field for the toolbar, they act just after the field's construct.
   */
  let left: Held | 'new' | null = null;
  const keep = () => {
    const at = heldNow();
    left = at === 'new' || !at ? at : hold(source.ytext, at);
  };
  /** The place just after what ends at `pos` (an open formula, a picture) is where the tools act. */
  const keepAt = (pos: number) => {
    const at = toSrc(bridge.model, view.state.doc, pos, -1);
    left = hold(source.ytext, { anchor: at, head: at });
  };
  const leave = (e: FocusEvent) => {
    if (e.relatedTarget instanceof Node && root.contains(e.relatedTarget)) return;
    if (e.target instanceof Element && e.target.classList.contains(MINI_CLASS)) {
      // The keyboard leaves a field of the text's own for somewhere outside the page: the
      // formula (or picture) it is the LaTeX of is what the editor has selected, and the tools
      // act just after it. Read from the editor, not the screen: the screen's selection is the
      // field's. (This listens to `blur` on its way down: the field goes off the page as it
      // loses the keyboard, and a `focusout` from it never came up here. The place then kept was
      // the one from the time before, and a table asked for with a formula open in the
      // Conclusion went in after the footnote put in the Introduction: G1-F25.)
      // After a formula or a command in the line, that is. A block's LaTeX (a picture's, the
      // setup's) has no such place in the text: no place is kept, and a tool asked for then
      // says to put the caret in the text first, never acting at a place kept earlier.
      const { selection } = view.state;
      const beside =
        selection instanceof NodeSelection &&
        (selection.node.isInline || selection.node.type.name === 'math_block');
      if (beside) keepAt(selection.to);
      else left = null;
      return;
    }
    // The selection as the screen has it. The browser says where Shift+Arrow moved it in a task
    // of its own (`selectionchange`), and Shift+Tab pressed straight after can take the keyboard
    // away first; the editor, no longer focused, then ignores that word. The selection kept was
    // the one from before the keys, and Emphasise found nothing selected (G1-F6, seen in CI).
    // The screen's selection stays in the text as the keyboard leaves it, so it is read here.
    catchUp(view);
    keep();
  };
  root.addEventListener('blur', leave, true);
  // A reader's selection. A page that is not the person's to write never has the keyboard, so it
  // is never left (`leave`) and nothing was kept: a reviewer who selected words on it was told to
  // select the text first when they asked to comment on it or propose a change. It is kept as it
  // is made, as the keyboard's is as it goes; a selection made elsewhere leaves it as it was.
  // Listened for only while the page cannot be written: with the listener on a writer's page too,
  // doing nothing, the keys that add a line in pages.perf's "edit on page 3" changed (37, 55, 55,
  // 43, 55 on main; 37, 1, 15, 2, 23 with it).
  const readerSelects = () => {
    if (view.isDestroyed || view.hasFocus()) return;
    const sel = document.getSelection();
    if (!sel?.anchorNode || !sel.focusNode) return;
    if (!view.dom.contains(sel.anchorNode) || !view.dom.contains(sel.focusNode)) return;
    keep();
  };
  const readerListens = (on: boolean) => {
    if (on) document.addEventListener('selectionchange', readerSelects);
    else document.removeEventListener('selectionchange', readerSelects);
  };
  readerListens(!editable);
  // A formula that was left for the toolbar and has just been written: its text is new, and the
  // place kept as the keyboard left (tied to its old text) is gone with the old.
  keepAfter = (pos) => {
    const active = document.activeElement;
    if (view.isDestroyed || (active && root.contains(active))) return;
    keepAt(pos);
  };

  const mounted: Mounted = {
    view,
    setEditable(on) {
      if (on === editable) return;
      editable = on;
      readerListens(!on);
      view.setProps({});
    },
    place: placeNow,
    select(anchor, head, focus = true, scroll = true) {
      const { doc } = view.state;
      const at = (off: number) => Selection.near(doc.resolve(fromSrc(bridge.model, doc, off)));
      const [a, h] = [at(anchor), at(head)];
      const sel = a.eq(h) ? a : TextSelection.between(a.$anchor, h.$head);
      if (focus) view.focus();
      const tr = view.state.tr.setSelection(sel);
      view.dispatch(scroll ? tr.scrollIntoView() : tr);
      // Put there without the keyboard (the view drawn again while the toolbar has it): that is
      // where the keyboard left the text.
      if (!view.hasFocus()) keep();
    },
    land(anchor, head, how = 'nearest') {
      const { blocks, phantom } = bridge.model;
      // (Not on a jump, G1-F28: the outline's heading is where the caret goes.)
      if (how === 'nearest' && anchor === head && !phantom) {
        // In the blank lines just after a block that is not text (a display just put in at a
        // paragraph's end, a figure, a table), or after a heading (one just put in at a
        // paragraph's end, walk W9): a new paragraph right there, whatever comes after
        // it. `select` puts the caret in the nearest text, and after a display that a picture
        // follows that is past the picture: the sentence typed after a display went in after
        // the Definition below it (G1-F25). The place is read off the file's blocks: the
        // document has no place between two blocks for a caret to be asked about.
        const { doc } = view.state;
        let i = -1;
        while (i + 1 < blocks.length) {
          const b = blocks[i + 1];
          if (b.start + b.body.text.length > head) break;
          i++;
        }
        const next = blocks[i + 1];
        const node = i >= 0 && i < doc.childCount ? doc.child(i) : null;
        const between =
          !next || head < next.start || (i + 1 < doc.childCount && !doc.child(i + 1).isTextblock);
        const after = node && (!node.isTextblock || node.type.name === 'heading');
        if (after && !unprintedOf(node) && between) {
          let pos = 0;
          for (let k = 0; k <= i; k++) pos += doc.child(k).nodeSize;
          view.focus();
          openParagraphAt(view, pos);
          return;
        }
      }
      this.select(anchor, head, true, how === 'nearest');
      const { selection } = view.state;
      // (Not on a jump: the outline's heading after a list is where the caret goes, not a new
      // paragraph before it.)
      if (how === 'nearest' && selection.empty && afterBlock(selection.$head))
        openParagraphAt(view, selection.$head.before(1));
      // A jump (the outline, a link to a line): the place a third of the way down the view, not
      // at its edge, where the eye has to look for it (G1-F28).
      if (how === 'third') revealCaret(view, 'third');
    },
    focus() {
      view.focus();
      revealCaret(view);
      // The browser may scroll after the keyboard has come back ("Skip to the text" is a link to
      // the text's frame, which it scrolls to the top once the focus is there): the caret is
      // brought into view again after it, unless something has moved it since.
      const { selection } = view.state;
      requestAnimationFrame(() => {
        if (!view.isDestroyed && view.hasFocus() && view.state.selection.eq(selection))
          revealCaret(view);
      });
    },
    held() {
      if (view.hasFocus()) return heldNow();
      return left === 'new' ? left : left && whereHeld(source.ytext, left);
    },
    stretch() {
      const at = this.held();
      if (at === null) return null;
      if (at === 'gone') return { refused: refusedWords.gone };
      if (at === 'new') return { refused: refusedWords.new };
      const { from, to } = view.state.selection;
      return stretchOf(bridge.model, view.state.doc, from, to);
    },
    undo: runUndo,
    redo: runRedo,
    destroy() {
      source.onMount?.(null);
      press.destroy();
      document.removeEventListener('scroll', scrolled, { capture: true });
      removeEventListener('resize', scrolled);
      removeEventListener(SCROLLED, scrolled);
      root.removeEventListener('blur', leave, true);
      readerListens(false);
      keepAfter = null;
      undo.removeTrackedOrigin(bridge);
      bridge.destroy();
      view.destroy();
      for (const destroy of parts.destroy) destroy();
      host.remove();
    },
  };
  source.onMount?.(mounted);
  return mounted;
}

/** The frame's numbers as the style sheet reads them. */
function setVariables(root: HTMLElement, f: Frame) {
  const set = (name: string, px: number) => root.style.setProperty(name, `${px}px`);
  set('--pg-col', f.colW);
  set('--pg-line', f.lineH);
  set('--pg-size', f.size);
  set('--pg-indent', f.indent);
  set('--pg-list', listIndent(f.size, f.listMargin));
  set('--pg-x0', f.x);
  set('--pg-block', f.cols * f.colW + (f.cols - 1) * f.colGap);
  for (let level = 1; level <= 5; level++) {
    const h = headOf(f, level);
    set(`--pg-h${level + 1}-size`, h.size);
    set(`--pg-h${level + 1}-line`, h.lineH);
  }
  for (let c = 0; c < f.cols; c++) set(`--pg-c${c}`, c * (f.colW + f.colGap));
}
