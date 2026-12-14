// Pages: hard blocks in the view (P31, with P22's crops mounted; DESIGN 3.2 and 4.6). A block the
// page cannot draw (raw LaTeX: TikZ, an algorithm, a listing, an environment it does not know)
// shows the rectangle of the latest build that is its own, at the size TeX gave it, with the
// states of nodes/hard.ts. It never shows a grey box: until it was built, its source stands in.
//
// Opening: click it to select it, then Enter or a second click, and its source opens in a small
// field under the picture (mini-editor.ts, the field of the formulas). The picture stays while it
// is typed in. Nothing is written until it is left (Escape, Tab, a click elsewhere): then the new
// text goes in place of the old as ONE contained command, as a formula's does (`atomCommand`,
// `rewriteCommand`), and names the text it expects, so a co-author's concurrent change is refused
// and never overwritten. Refused, the field stays with the reason.
//
// A picture behaves as one block (G1-F16):
//
// - A press is hit-tested by the box the picture is drawn in (`pressDown`), never by the place the
//   PDF or the source would give, and selects that picture, outlined; nothing under or beside it
//   gets the caret. A selected block is where it starts (`appendTransaction`): its end is in the
//   block after it, a theorem's covered body, and the selection was moved on past it.
// - Each picture is one stop of the arrows, in reading order (`keyDown`, before keys.ts); what it
//   covers and what prints nothing are passed over. Arriving on one says its name once, as the
//   PDF prints it ("Lemma 2.1. For every…, picture from the PDF. Enter to edit its LaTeX."), and
//   that is the wrapper's accessible name. A key that would type on it says how to edit it.
// - Enter opens the LaTeX with the caret at its start, brought fully into view, its long lines
//   wrapped; the arrows stay in it; Escape closes it and gives the keyboard to the next stop after
//   the block, even where the edit made the block again as something else; an edit saved says so.
//   While the field holds an edit, it is held (held.ts) as one that applies on leaving ("Editing
//   Table 1; changes apply when you leave the box", G1-F29); one refused is "1 edit not saved".
// - It is "changed by someone else" only when the block's source is no longer the source it was
//   opened with, while it is open and not being left: the box's own edit going in is not one
//   (G1-F29). A bare `%` that hides the rest of its line is flagged as it is typed (percent.ts),
//   and Ctrl+. writes `\%` there.
// - New LaTeX stands alone if it does without the comments it ends in (regions.ts).
// - No picture is drawn over a line of text: where the text before one runs into it, it is set
//   lower (`guard`), and the status says by how much.
//
// How it sits in the layout: the layout asks `height` (the picture's, as tall as the PDF has it;
// the source's rows when it has none; the picture and the field when open) and `begin` once for the
// document it is about to lay out, which matches the build's rectangles to the blocks. The blocks
// tell the view when their height changes (a build arrives, the field grows) through `env.resize`.
//
// What M1 does not draw takes its PDF room (G1-F8):
//
// - A picture is set where the build put it (`role`: a box with `at`), as a pinned line is set at
//   its baseline, so the PDF's room is its room and the text around it is where the PDF has it.
//   A block the text has to make room for, and a place-holder, are never under a pinned line
//   (packages/layout/src/settled.ts lays the lines out below them instead).
// - A theorem is one block (regions.ts): its `\begin` block is drawn as the picture of the whole
//   environment and opens into its LaTeX; the blocks of its body and its `\end` are covered by
//   the picture: no room (`role` unprinted), not shown (`pg-covered`), and the caret is kept out of
//   them. Until it has a picture, all of it is drawn as before, its body as text.
// - A footnote's text is drawn where the build put it, at the foot of its page, over the sheet
//   (`.pg-feet`, outside the editor), and that room is kept free of the text (`footRoom`). Its mark
//   in the paragraph is drawn by the cites feature (nodes/footmark.ts), from what is read here.
// - Each picture is named by the PDF's text in its rectangle and described by how to open it.
//
// The reference list (P52) is drawn as the PDF prints it, as text (hard.ts `drawList`): its
// entries are cut from the PDF's text in its rectangles (biblist.ts) and matched, in order, to the
// keys of the .bbl the build read; each entry is a link to its record (`/citations`: its .bib file
// and line), opened the way a place in another file is (pdfsync.ts `showInEditor`). An entry that
// cannot be matched (the list reads as more or fewer entries than the .bbl has) leaves the whole
// list as its picture: a wrong link is worse than none. The block is still one block: selected by
// a click or the arrows, Enter opens its LaTeX (`\bibliography{refs}`). On the selected list, Tab
// goes to its first entry; the arrows, Home and End go from entry to entry; Enter on one opens its
// record; Escape gives the keyboard back to the list, selected. A click on an entry of the list a
// click selected opens that entry's record (a second click opens a picture's LaTeX).
import { type Bridge, type Command, type CommandResult, pasteable } from '@paperweave/bridge';
import { bblEntries, blockHash, sizedVerbatimAt } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import * as Y from 'yjs';
import type { BlockRole } from '../feature';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { bibliography, onBibliography } from '../../bibliography';
import { builds, onPdf, pdfNow } from '../../pdfstate';
import { showInEditor } from '../../pdfsync';
import { lineText, linesOf, type PdfRun, type PrintedList, printedList, runsIn } from '../biblist';
import { sliceOf } from '../anchors';
import { type AtomSaid, cut } from '../erase';
import { CROP_EDGE, Crops, cropState, type HardBlock, matchRects, type Rect } from '../crops';
import { setFootnotes } from '../footmarks';
import {
  drawnNotes,
  noteDocOf,
  type PrintedNote,
  printedBuild,
  printedNotes,
  setFootPictures,
  setPrinted,
} from '../feet';
import type { HardBuild, HardFeed } from '../hardfeed';
import type { HeldEdits } from '../held';
import { OVERLAP_SHARE } from '../honest';
import type { Row } from '../keys';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import { findPrintedText, isFootnoteText, unprintedOf } from '../pageone';
import { type PdfDocLike, PdfDocs } from '../pdfdoc';
import { edgeRules, footRuleWidth, type PdfRule, setFootRule } from '../pdf-rules';
import { escapedWords, escapePercents, percentWords, strayPercent } from '../percent';
import {
  footMark,
  isFootnote,
  regionsOf,
  theoremRegions,
  withoutTrailingComments,
} from '../regions';
import { readScreen } from '../selection';
import { bodyOf, type Frame, furnish, q } from '../sheets';
import {
  type CaptionPlace,
  Figure,
  FIGURE_CSS,
  isFigure,
  printedCaption,
  type PrintedCaption,
} from './float';
import { isTable, TABLE_CSS, TableView } from './table';
import {
  Front,
  FRONT_CSS,
  frontOf,
  type FrontField,
  type FrontLine,
  isFrontBlock,
  keyOf,
} from './title';
import {
  drawHard,
  type Hard,
  labelOf,
  linkList,
  pictureName,
  printedName,
  refName,
  spokenName,
  watchNear,
} from './hard';

/** CSS pixels to a PDF point: the sheet is drawn at 96 dpi (sheets.ts). */
const PX = 96 / 72;
/** How far a crop is drawn past its right edge, in CSS pixels (crops.ts `CROP_EDGE`), up. */
const EDGE_PX = Math.ceil(CROP_EDGE * PX);

export type HardEnv = {
  /** The galley's root. */
  root: HTMLElement;
  nonce: string;
  bridge: Bridge;
  /** A person who may change the paper. */
  editable(): boolean;
  run?(command: Command): Promise<CommandResult>;
  say?(message: string): void;
  /** Where the pictures come from; null where there is no paper to ask (a test page). */
  feed: HardFeed | null;
  historyCrop?(node: PMNode, rect: Rect): Pick<Rect, 'page' | 'x' | 'y'> | undefined;
  /** The file the view shows, as the build names it. */
  path: string;
  /** The document now. */
  doc(): PMNode;
  /** Body line height, column width and the text block's left edge on the sheet, in pixels. */
  lineH: number;
  colW: number;
  x0: number;
  /** Rows its source takes where the page sets it (the layout's own count). */
  rows(node: PMNode): number;
  /** The height of a block changed: the layout is made again. */
  resize(): void;
  /** The theorem names of the paper (regions.ts `theoremsOf`). */
  theorems: ReadonlySet<string>;
  /**
   * Theorems are drawn in place (P32, features/theorems.ts): their `\begin` and `\end` blocks
   * are not pictures, and nothing of their bodies is covered.
   */
  inPlace?: boolean;
  /** The page's shape: where a footnote's picture goes on its sheet. */
  frame: Frame;
  /** Where an edit made on the page and not in the paper is held (held.ts, G1-F16). */
  held?: HeldEdits;
  /** The person's one undo history, for the keys of a figure's caption (P29). */
  undo?: { undo(): void; redo(): void; stop?(): void };
  /** The layout's row a place is on, and how many rows block `b` has (keys.ts `KeyLayout`). */
  rowAt?(pos: number): Row;
  rowsOf?(b: number): number;
};

export type Hards = {
  nodeViews: {
    raw_block: (node: PMNode, view: EditorView, getPos: () => number | undefined) => NodeView;
  };
  plugin: Plugin;
  /** Match the build's rectangles to the blocks of the document about to be laid out. */
  begin(doc: PMNode): void;
  /** A block's height as it is shown now, in pixels. */
  height(node: PMNode): number;
  /** Where a block is not shown as the build drew it, in words (the status, G1-F7); or null. */
  unlike(node: PMNode): string | null;
  /** A block as Backspace and Delete say it before they delete it (erase.ts); not one of ours: undefined. */
  atom(node: PMNode): AtomSaid | undefined;
  /** Whether the pictures are the ones of `build`. */
  caughtUp(build: string): boolean;
  /** How a block is set where it is not as its type says: a picture where the build put it, or
   * a block a theorem's picture covers. */
  role(node: PMNode): BlockRole | undefined;
  /** Room at the foot of each slice that a footnote's picture takes, in pixels. */
  footRoom(): ReadonlyMap<number, number>;
  /** The editor took a transaction (the bridge has heard of it). */
  applied(tr: Transaction): void;
  destroy(): void;
};

const key = new PluginKey('pages-hard');

const CSS = `
.pg-hard-wrap{position:relative;overflow:hidden;text-indent:0;white-space:normal}
.pg-hard-wrap .pg-hard{position:relative}
.pg-hard-edges{position:absolute;inset:0;pointer-events:none}
.pg-hard-edge{position:absolute;display:block}
.pg-root[data-reading] .pg-hard-edges{display:none}
.pg-hard-wrap .pg-hard-body{line-height:0}
.pg-hard-wrap .pg-hard-source{margin:0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;white-space:pre-wrap;overflow:hidden;color:#2f4f7f;word-spacing:0}
.pg-hard-wrap .pg-hard-line[role=progressbar]{position:absolute;left:0;right:0;bottom:0}
.pg-hard-wrap .pg-hard-line:not([role=progressbar]){font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;margin:0}
.pg-hard-wrap .pg-hard-body:not(:empty)+.pg-hard-line:not([role=progressbar]):not(:empty){position:absolute;left:0;bottom:0;padding:0 .4em 0 0;background:rgb(255 255 255/.92)}
.pg-hard-wrap .pg-hard-log{color:#8a1c1c;text-decoration:underline}
.pg-hard-hint{font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#555;height:var(--pg-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pg-galley .pg-hard-wrap.ProseMirror-selectednode .pg-hard{outline:2px solid #146ee0;outline-offset:1px}
.pg-galley .pg-hard-wrap.pg-hard-open.ProseMirror-selectednode .pg-hard{outline:none}
.pg-hard-wrap .pw-mini{box-sizing:border-box;display:block;width:100%;margin:0;padding:0 4px;border:0;border-radius:2px;resize:none;overflow:hidden auto;white-space:pre-wrap;overflow-wrap:anywhere;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;word-spacing:0;text-indent:0}
.pg-hard-wrap .pw-mini.pg-front-source{position:absolute;left:0;z-index:4}
.pg-hard-note{font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;height:var(--pg-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pg-b:has(.pg-hard-open){content-visibility:visible}
.pg-galley .pg-covered{display:none!important}
.pg-feet{position:absolute;inset:0;pointer-events:none;z-index:1}
.pg-foot{position:absolute!important;margin:0;line-height:0}
.pg-foot .pg-hard-body{line-height:0}
.pg-foot .pg-hard-line:not([role=progressbar]){font:400 .8em/1.4 var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c}
.pg-root[data-reading] .pg-hard-crop{max-width:100%;height:auto!important;margin-left:0!important}
/* The reference list is laid out even out of sight: its runs are fitted to the PDF's by measuring
   them (hard.ts fitRuns) when it is drawn, which is when its build lands, wherever the reader is. */
.pg-b:has(.pg-bib){content-visibility:visible}
.pg-hard-wrap .pg-bib-piece{position:relative}
.pg-hard-wrap .pg-bib-head,.pg-hard-wrap .pg-bib-item,.pg-hard-wrap .pg-bib-more{position:absolute;left:0;right:0}
.pg-hard-wrap .pg-bib-entry{display:block;height:100%;color:inherit;text-decoration:none;border-radius:2px}
.pg-hard-wrap .pg-bib-entry[href]{cursor:pointer}
.pg-hard-wrap .pg-bib-entry:focus-visible,.pg-hard-wrap .pg-bib-entry:focus{outline:2px solid #146ee0;outline-offset:1px}
.pg-hard-wrap .pg-bib-run{position:absolute;white-space:pre;transform-origin:0 0}
.pg-hard-wrap .pg-bib-head .pg-bib-run{font-weight:700}
.pg-root[data-reading] .pg-bib-piece{width:auto!important;height:auto!important;margin-left:0!important}
.pg-root[data-reading] .pg-bib-head,.pg-root[data-reading] .pg-bib-item,.pg-root[data-reading] .pg-bib-more{position:static;height:auto!important;line-height:1.4;margin:0 0 .4em}
.pg-root[data-reading] .pg-bib-run{position:static;transform:none!important;font-size:inherit!important;line-height:inherit!important;white-space:normal}
.pg-root[data-reading] .pg-hard-wrap{overflow:visible}
.pg-root[data-reading] .pg-feet{position:static;max-width:44rem;margin:0 auto;padding:0 1rem;box-sizing:border-box}
.pg-root[data-reading] .pg-foot{position:static!important;margin:.5em 0}
/* The rules the PDF draws just outside a block's rectangle (pdf-rules.ts edgeRules): the block
   paints that far above and below itself, and no further to its sides. */
.pg-hard-wrap[data-ruled]{content-visibility:visible;overflow:visible;display:flow-root;clip-path:inset(var(--pg-rules-above,0) ${-EDGE_PX}px var(--pg-rules-below,0) 0)}
.pg-root:not([data-reading]) .pg-hard-wrap.pg-b[data-ruled]:not(.pg-x):has(> .pg-hard > .pg-hard-body > .pg-hard-crop){contain:size layout style}
/* A crop is drawn CROP_EDGE past its right (crops.ts): its block shows that much more there, and is
   cut as before above, below and to its left. */
.pg-root:not([data-reading]) .pg-hard-wrap.pg-b:not([data-ruled]):not(.pg-x):has(> .pg-hard > .pg-hard-body > .pg-hard-crop){contain:size layout style;overflow:visible;clip-path:inset(0 ${-EDGE_PX}px 0 0)}
.pg-hard-rules{position:absolute;inset:0;pointer-events:none}
.pg-hard-rules>div{position:absolute}
.pg-root[data-reading] .pg-hard-rules{display:none}
.pg-root[data-reading] .pg-hard-wrap[data-ruled]{clip-path:none}
`;

/** The blocks that print the reference list (P52). */
export const isReferenceList = (what: string) => /^(?:bibliography|printbibliography)$/.test(what);

/** "a theorem", "an align", "the maketitle": how the status names a block of a kind. */
const article = (what: string) => (/^[aeiou]/i.test(what) ? `an ${what}` : `a ${what}`);

/** The environment or command a block starts with ('tikzpicture', 'maketitle'), or ''. */
export const envOf = (src: string) =>
  /^\s*\\begin\s*\{([^{}]+)\}/.exec(src)?.[1] ??
  /^\s*\\([a-zA-Z]+)/.exec(src)?.[1] ??
  sizedVerbatimAt(src)?.name ??
  '';

/**
 * Why LaTeX typed in place of a block's own (`base`) is not saved, in words, or null. One block it
 * stays: it stands alone (braces in pairs, every environment closed), and in the environment it
 * was. A title block's field (`field`, P20) keeps its own command. The comments it ends in are
 * nothing to TeX (G1-F16): `\end{proof} % edited` stands. (A formula's command is `contained`,
 * checked against how the text around it is read; that check reads inline atoms and displays.
 * This command names the block's own bytes and nothing else, and the server refuses it if they are
 * not what was seen.) The head of a theorem drawn in place asks the same of its `\begin` line,
 * read with its `\end` (features/theorems.ts, P32).
 */
export function refusedBlock(base: string, next: string, field = false): string | null {
  const text = withoutTrailingComments(next).trim();
  const name = base.trimStart().startsWith('\\begin') ? envOf(base) : '';
  if (!text || !pasteable(text))
    return 'This cannot stand alone: a brace or an environment that does not close. Fix it here, press Escape again to drop it, or edit it in the source.';
  if (name && !(envOf(text) === name && text.endsWith(`\\end{${name}}`)))
    return `Keep the block's own \\begin{${name}} and \\end{${name}}. Edit around it in the source.`;
  const command = field ? (/^\\[a-zA-Z]+/.exec(base)?.[0] ?? '') : '';
  if (command && !new RegExp(`^\\${command}(?![a-zA-Z])`).test(text))
    return `Keep its own ${command}{…}. Edit around it in the source.`;
  return null;
}

/** What is said when a comment `next` ends in would hide the text after it (`commentHides`). */
export const COMMENT_HIDES =
  'A comment at its end would hide the text after it on the same line. Edit it in the source.';

/**
 * Whether a comment that `next` ends in would hide text: a comment runs to the end of its line, so
 * the text after what command `c` replaces must start on a line of its own, or the comment would
 * take it too.
 */
export function commentHides(next: string, c: Command, ytext: Y.Text): boolean {
  if (withoutTrailingComments(next) === next.trimEnd()) return false;
  const to = ytext.doc && Y.createAbsolutePositionFromRelativePosition(c.to, ytext.doc)?.index;
  if (to === undefined || to === null) return true;
  const after = ytext.toString().charAt(to);
  return !(after === '' || after === '\n' || after === '\r');
}

/**
 * Whether a raw block is one the build draws a rectangle for (blockrects.ts: an environment of its
 * own or a command that prints a block), not the preamble or the end of the document, which are
 * the paper's setup and keep their LaTeX as it is.
 */
export const isHard = (node: PMNode) =>
  node.type.name === 'raw_block' &&
  (/^\s*\\begin\s*\{(?!document\})/.test(node.attrs.src) ||
    /^\s*\\(?:bibliography|printbibliography)(?![a-zA-Z])/.test(node.attrs.src) ||
    isFrontBlock(node) ||
    !!sizedVerbatimAt(node.attrs.src));

const CHANGED =
  'That text changed before the edit arrived. Your version is kept here; press Escape again to drop it.';

/** Under a block with no picture, while a build may still draw one. */
export const NEXT_BUILD = 'Appears after the next build.';
/**
 * Under a block with no picture although the latest build read it as it is: that build drew it
 * nowhere Pages can find (a theorem, a footnote), and the next will not either (G1-F7). G1-F8 will
 * show such blocks as their PDF region; until then the label says what Pages does with them.
 */
export const NOT_DRAWN = 'Not drawn in Pages yet. Press Enter to edit its LaTeX.';

export function createHard(env: HardEnv): Hards {
  const style = document.createElement('style');
  style.nonce = env.nonce;
  style.textContent = CSS + FIGURE_CSS + FRONT_CSS + TABLE_CSS;
  document.head.append(style);

  const crops = new Crops();
  const docs = new PdfDocs();

  // ---- the reference list (P52) ---------------------------------------------------------------
  /** The keys of the .bbl a build read, in their printed order; null where it read none. */
  const bblKeys = new Map<string, Promise<string[] | null>>();
  const keysOf = (b: HardBuild) => {
    let job = bblKeys.get(b.build);
    if (!job) {
      job = fetch(b.bbl)
        .then((res) => (res.ok ? res.text() : null))
        .then((text) => (text === null ? null : bblEntries(text).map((e) => e.key)));
      job.catch(() => bblKeys.delete(b.build));
      bblKeys.set(b.build, job);
      if (bblKeys.size > 4) bblKeys.delete(bblKeys.keys().next().value!);
    }
    return job;
  };
  /** The list printed in a block's pieces, with each entry's key; null where it is not one. */
  const lists = new Map<string, Promise<(PrintedList & { keys: string[] }) | null>>();
  const listOf = (b: HardBuild, doc: Promise<PdfDocLike>, pieces: readonly Rect[]) => {
    const at = pieces.map((r) => `${r.page}:${r.x},${r.y},${r.w},${r.h}`).join(';');
    const k = `${b.build}|${at}`;
    let job = lists.get(k);
    if (!job) {
      job = (async () => {
        const [keys, runs] = await Promise.all([
          keysOf(b),
          Promise.all(
            pieces.map(async (r) => {
              const page = await (await doc).getPage(r.page);
              if (!page.getTextContent || !page.view) return [];
              const { items } = await page.getTextContent();
              const runs = items.filter((it): it is PdfRun => 'str' in it);
              return runsIn({ view: page.view, items: runs }, r);
            }),
          ),
        ]);
        const list = printedList(runs);
        // An entry is matched to its key by its place in the list: only where there are as many.
        if (!list || !keys || keys.length !== list.entries.length) return null;
        listKeys.set(b.build, keys);
        return { ...list, keys };
      })();
      job.catch(() => lists.delete(k));
      lists.set(k, job);
      if (lists.size > 8) lists.delete(lists.keys().next().value!);
    }
    return job;
  };
  /** The keys of the entries of each build's list, once read. */
  const listKeys = new Map<string, string[]>();
  /** Where entry `i` of the list of `build` links to: its record's file at its line, if known. */
  const hrefOf = (files: string, build: string, i: number) => {
    const key = listKeys.get(build)?.[i];
    const place = key === undefined ? undefined : bibliography().places?.[key];
    return place ? `${files}/${place.fileId}?line=${place.line}` : null;
  };
  /** Open the record an entry links to, as a place in another file is opened. */
  const openRecord = (a: HTMLAnchorElement) => {
    if (!a.hasAttribute('href')) {
      env.say?.('The record of this entry is not known yet.');
      return;
    }
    const url = new URL(a.href);
    const fileId = url.pathname.split('/').pop() ?? '';
    const line = Number(url.searchParams.get('line'));
    if (fileId && line) showInEditor({ fileId, line });
  };
  // ---- a figure's caption, as the build printed it (P29) --------------------------------------
  /** The caption printed in a figure's one piece, by build and rectangle; null where none is. */
  const captions = new Map<string, Promise<PrintedCaption | null>>();
  const captionOf = (b: HardBuild, doc: Promise<PdfDocLike>, r: Rect) => {
    const k = `${b.build}|${r.page}:${r.x},${r.y},${r.w},${r.h}`;
    let job = captions.get(k);
    if (!job) {
      job = (async () => {
        const page = await (await doc).getPage(r.page);
        if (!page.getTextContent || !page.view) return null;
        const { items } = await page.getTextContent();
        const runs = items.filter((it): it is PdfRun => 'str' in it);
        return printedCaption(runsIn({ view: page.view, items: runs }, r), r);
      })();
      job.catch(() => captions.delete(k));
      captions.set(k, job);
      if (captions.size > 64) captions.delete(captions.keys().next().value!);
    }
    return job;
  };

  // ---- what the build printed in a title block (P20) -------------------------------------------
  /** The lines printed in a title block's pieces, by build and rectangles, each with its piece. */
  const fronts = new Map<string, Promise<FrontLine[]>>();
  const frontLinesOf = (k: string, doc: Promise<PdfDocLike>, pieces: readonly Rect[]) => {
    let job = fronts.get(k);
    if (!job) {
      job = (async () => {
        const out: FrontLine[] = [];
        for (const [piece, r] of pieces.entries()) {
          const page = await (await doc).getPage(r.page);
          if (!page.getTextContent || !page.view) return [];
          const { items } = await page.getTextContent();
          const runs = items.filter((it): it is PdfRun => 'str' in it);
          for (const line of linesOf(runsIn({ view: page.view, items: runs }, r)))
            out.push({ ...line, piece });
        }
        return out;
      })();
      job.catch(() => fronts.delete(k));
      fronts.set(k, job);
      if (fronts.size > 16) fronts.delete(fronts.keys().next().value!);
    }
    return job;
  };

  // ---- what the build printed of a note drawn as text (P15c) --------------------------------
  /** The lines of a note in its pieces, by build, note and rectangles: the note's own size only. */
  const notesPrinted = new Map<string, Promise<PrintedNote>>();
  let feetGeneration = 0;
  /**
   * Whether a note is drawn as text whose lines are read from the build, and the build the notes
   * were last looked at for (`drawFeet`): until what that build printed is read and the notes are
   * drawn from it, they are on lines of the page's own, and the page has not caught up (`caughtUp`).
   */
  let feetAsText = false;
  let feetFor = '';
  const printedLinesOf = (k: string, doc: Promise<PdfDocLike>, pieces: readonly Rect[]) => {
    let job = notesPrinted.get(k);
    if (!job) {
      job = (async () => {
        const out: PrintedNote = { pieces: [] };
        for (const r of pieces) {
          const page = await (await doc).getPage(r.page);
          if (!page.getTextContent || !page.view) return { pieces: [] };
          const { items } = await page.getTextContent();
          const runs = items.filter((it): it is PdfRun => 'str' in it);
          const lines = linesOf(runsIn({ view: page.view, items: runs }, r));
          // Not the mark where it stands raised on a line of its own.
          const size = Math.max(0, ...lines.map((l) => l.size));
          out.pieces.push({
            page: r.page,
            x: r.x,
            lines: lines
              .filter((l) => l.size >= 0.8 * size)
              .map((l) => ({ y: l.y, text: lineText(l) })),
          });
        }
        return out;
      })();
      job.catch(() => notesPrinted.delete(k));
      notesPrinted.set(k, job);
      if (notesPrinted.size > 64) notesPrinted.delete(notesPrinted.keys().next().value!);
    }
    return job;
  };

  const live = new Set<HardView>();
  const byDom = new WeakMap<Node, HardView>();
  let open: HardView | null = null;
  /** The picture the keyboard last arrived on: said once, until it leaves (G1-F16). */
  let arrived: PMNode | null = null;
  /**
   * Where the keyboard goes back to once an edit is in, kept through the edits meanwhile: the
   * edit may make the block again (no longer a picture), and its view with it (G1-F16).
   */
  let returning: { pos: number } | null = null;
  /**
   * How far each picture is set below where the build put it so that it covers no line of text
   * (G1-F16, `guard`), in pixels.
   */
  const clears = new WeakMap<PMNode, number>();
  const clearOf = (node: PMNode) => clears.get(node) ?? 0;

  // ---- which rectangles are whose -----------------------------------------------------------
  const hashes = new WeakMap<PMNode, string>();
  /** A theorem, by its `\begin` block: where it is in the document, and its whole LaTeX. */
  type Theorem = {
    env: string;
    first: number;
    last: number;
    text: string;
    hash: string;
    /** Its blocks, from its `\begin` to its `\end`: while they are the same, so is its text. */
    nodes: PMNode[];
  };
  let theorems = new Map<PMNode, Theorem>();
  /** The blocks a theorem covers (its body and `\end`), and the `\begin` block of that theorem. */
  let covers = new Map<PMNode, PMNode>();
  /** The footnotes of the text, in order, with where each is and the block it is in. */
  let feet: { node: PMNode; pos: number; block: PMNode }[] = [];
  let read: PMNode | null = null;
  /** The `\begin` and `\end` blocks of theorems drawn in place (`HardEnv.inPlace`). */
  let inPlace = new WeakSet<PMNode>();
  /** A block the build draws a rectangle for, and that is shown as its picture here. */
  const hardHere = (node: PMNode) => isHard(node) && !inPlace.has(node);
  /**
   * The theorems and footnotes of a document. A theorem's LaTeX is the bridge's: while the
   * bridge's model is not this document (an edit on its way in), the theorems of the blocks that
   * were there before stand, and they are read again once it has heard (`applied`).
   */
  const readDoc = (doc: PMNode) => {
    if (read === doc) return;
    read = doc;
    const m = env.bridge.model;
    const inStep = m.blocks.length + (m.phantom ? 1 : 0) === doc.childCount;
    const was = theorems;
    theorems = new Map();
    covers = new Map();
    inPlace = new WeakSet();
    if (env.inPlace)
      for (const r of theoremRegions(doc, env.theorems)) {
        inPlace.add(doc.child(r.first));
        inPlace.add(doc.child(r.last));
      }
    for (const r of env.inPlace ? [] : regionsOf(doc, env.theorems)) {
      const begin = doc.child(r.first);
      const nodes: PMNode[] = [];
      for (let i = r.first; i <= r.last; i++) nodes.push(doc.child(i));
      const had = was.get(begin);
      const same =
        had && had.nodes.length === nodes.length && had.nodes.every((n, i) => n === nodes[i]);
      const span = same || !inStep ? null : env.bridge.spanOf(r.first, r.last);
      const t = span
        ? { ...r, text: span.text, hash: blockHash(span.text), nodes }
        : had && { ...r, text: had.text, hash: had.hash, nodes };
      if (!t) continue;
      theorems.set(begin, t);
      for (let i = r.first + 1; i <= r.last; i++) covers.set(doc.child(i), begin);
    }
    // Consecutive title declarations are printed in the picture that \maketitle prints: covered
    // by it (their words are drawn in it, P20).
    const declarations: PMNode[] = [];
    for (let i = 0; i < doc.childCount; i++) {
      const node = doc.child(i);
      if (node.type.name !== 'raw_block') break;
      const label = node.attrs.label;
      if (label === 'maketitle') {
        for (const field of declarations) covers.set(field, node);
        break;
      }
      if (label === 'title' || label === 'author' || label === 'date') declarations.push(node);
      else declarations.length = 0;
    }
    // (A footnote in a theorem too: its text at the foot is not in the theorem's picture.)
    feet = [];
    doc.forEach((block, start) => {
      let mine = footOf.get(block);
      if (!mine) {
        mine = [];
        const list = mine;
        if (isFootnoteText(block)) list.push({ node: block, pos: 0 });
        block.descendants((node, pos) => {
          if (isFootnote(node) || isFootnoteText(node)) list.push({ node, pos: pos + 1 });
        });
        footOf.set(block, mine);
      }
      for (const f of mine) feet.push({ node: f.node, pos: start + f.pos, block });
    });
  };
  /** The footnotes of each top-level block, from its start: read once for each block. */
  const footOf = new WeakMap<PMNode, { node: PMNode; pos: number }[]>();
  /** The theorem a `\begin` block stands for, if it does. */
  const theoremOf = (node: PMNode) => theorems.get(node);
  const hashOf = (node: PMNode) => {
    const t = theoremOf(node);
    if (t) return t.hash;
    let h = hashes.get(node);
    if (h === undefined) hashes.set(node, (h = blockHash(node.attrs.src)));
    return h;
  };
  const envOfNode = (node: PMNode) => theoremOf(node)?.env ?? envOf(node.attrs.src);
  const matched = new WeakMap<PMNode, readonly Rect[] | null>();
  let made: { nodes: PMNode[]; hashes: string[]; rects: readonly Rect[] | null } | null = null;
  const begin = (doc: PMNode) => {
    readDoc(doc);
    const rects = env.feed?.current()?.rects ?? null;
    const nodes: PMNode[] = [];
    const at: number[] = [];
    doc.forEach((node, start) => {
      if (!hardHere(node) || covers.has(node)) return;
      nodes.push(node);
      at.push(start);
    });
    for (const f of feet) {
      nodes.push(f.node);
      at.push(f.pos);
    }
    // Matched again only when a block, a theorem's text or the rectangles changed (not at every
    // key in a paragraph).
    const hashes = nodes.map((n) => theoremOf(n)?.hash ?? '');
    if (
      made &&
      made.rects === rects &&
      made.nodes.length === nodes.length &&
      made.nodes.every((n, i) => n === nodes[i] && made!.hashes[i] === hashes[i])
    ) {
      // A build with no new rectangles: its notes are still to be read for it (`caughtUp`).
      if (feetFor !== (now()?.build ?? '')) drawFeet();
      return;
    }
    made = { nodes, hashes, rects };
    // The place in the text is only used to order blocks that are alike: the document's order is
    // the file's.
    const blocks: HardBlock[] = nodes.map((node, i) => ({
      file: env.path,
      from: at[i]!,
      env: isFootnoteText(node) ? 'footnotetext' : isFootnote(node) ? 'footnote' : envOfNode(node),
      hash: hashOf(node),
    }));
    const pieces = rects ? matchRects(blocks, rects) : nodes.map(() => null);
    nodes.forEach((node, i) => matched.set(node, pieces[i] ?? null));
    drawFeet();
  };
  const piecesOf = (node: PMNode) => matched.get(node) ?? null;

  const now = () => env.feed?.current() ?? null;
  const stateOf = (node: PMNode) =>
    cropState({ pieces: piecesOf(node), hash: hashOf(node), build: now()?.now ?? 'done' });
  /** The pictures are of the latest build, and it read the text as it is now (lib/pdfstate.ts). */
  const drawnNowhere = () =>
    !!now() &&
    now()!.now === 'done' &&
    now()!.build === builds()?.latest?.id &&
    pdfNow() === 'current';
  /** Whether a block is covered by the picture of its theorem (not while it has none). */
  const covered = (node: PMNode) => {
    const by = covers.get(node);
    return !!by && stateOf(by) !== 'source';
  };

  // ---- sizes ---------------------------------------------------------------------------------
  const shownHeights = new WeakMap<PMNode, number>();
  /**
   * The picture's height as the PDF has it. One that did not compile is no taller (G1-F26): its
   * line ("This did not compile") is drawn over the foot of the old picture, in its box. With a
   * line of room of its own, the block was taller than the room the build gave it, and after a
   * failed build the blocks after it were laid out again from there, over the pictures that
   * stayed where the build had put them.
   */
  const pictureH = (node: PMNode) => {
    const pieces = piecesOf(node);
    if (stateOf(node) === 'source' || !pieces) return 0;
    // A taller canvas stays visible until the shorter replacement is ready to swap in.
    return q(
      Math.max(
        pieces.reduce((sum, r) => sum + r.h * PX, 0),
        shownHeights.get(node) ?? 0,
      ),
    );
  };
  /** The rows the open field takes: its lines, and where a long one wraps, the rows it wraps to. */
  const draftRows = (v: HardView) =>
    Math.max(v.open!.mini.value().split('\n').length, v.open!.rows);
  const height = (node: PMNode) => {
    if (!hardHere(node)) return env.rows(node) * env.lineH;
    if (open && open.node === node && open.open) {
      // A field's LaTeX opened over its part of the picture (P20): as tall as both reach.
      const at = open.open.inPlace;
      if (at !== null)
        return (
          clearOf(node) +
          Math.max(
            pictureH(node) + (open.front?.extra() ?? 0),
            at + (draftRows(open) + (open.open.problem ? 1 : 0)) * env.lineH,
          )
        );
      return (
        clearOf(node) +
          pictureH(node) +
          (draftRows(open) + (open.open.problem ? 1 : 0)) * env.lineH || env.lineH
      );
    }
    if (stateOf(node) === 'source') return (env.rows(node) + 1) * env.lineH;
    // A figure whose caption has more lines than the PDF printed is that much taller (P29), a
    // title block whose fields do (P20), and a table drawn with a row more than its picture (P30).
    const v = [...live].find((v) => v.node === node);
    const extra = v?.figure?.extra() ?? v?.front?.extra() ?? v?.table?.extra() ?? 0;
    return clearOf(node) + pictureH(node) + extra || env.lineH;
  };
  /** The block's role in the layout: covered, or a picture set where the build put it. */
  const role = (node: PMNode): BlockRole | undefined => {
    if (covered(node)) return { kind: 'unprinted' };
    if (!hardHere(node) || covers.has(node)) return undefined;
    const pieces = piecesOf(node);
    if (!pieces || stateOf(node) === 'source') return undefined;
    const what = envOfNode(node);
    const float = isFigure(what) || isTable(what);
    // Its source open under it: taller than the build's picture.
    const opened = !!open && open.node === node && open.open?.inPlace === null;
    // A picture in pieces (across a page) is set as the layout can: one box goes on one page.
    // Open, a block is set from the one before it, as one that grew is; but a float keeps its
    // place, so that the layout can leave it where the build set it if LaTeX moved it there
    // (`open`): a table at the head of a column, opened, was set a page later.
    const one = pieces.length === 1 && (float || !opened);
    const r = pieces[0]!;
    const fullWidth = r.fit === 'text' || what === 'twocolumn';
    const span = one && fullWidth && env.frame.cols > 1 ? env.frame.cols : 1;
    const restored =
      one && open?.node !== node && r.hash === hashOf(node)
        ? env.historyCrop?.(node, r)
        : undefined;
    const at = restored ?? r;
    return {
      kind: 'box',
      height: height(node),
      preserveHeight: true,
      ...(span > 1 ? { span } : {}),
      ...(float ? { float: true } : {}),
      ...(one ? { at: { page: at.page, x: at.x, y: at.y } } : {}),
      ...(one && opened ? { open: true } : {}),
    };
  };
  /** Its name where the PDF's text is not to be had: its caption, or the title, or what it is. */
  const nameOf = (node: PMNode, source: string) => {
    const what = envOfNode(node);
    const caption = /\\caption\s*(?:\[[^\]]*\])?\{([^{}]*)\}/.exec(source)?.[1];
    if (caption) return `${what}: ${caption}`;
    if (what === 'maketitle' || what === 'twocolumn') {
      const title = [...live].find((v) => v.node === node)?.titleField()?.words;
      if (title) return `Title: ${title.replace(/\s+/g, ' ').trim()}`;
    }
    const named = /^\s*\\begin\{[^{}]+\}\s*\[([^\]]*)\]/.exec(source)?.[1];
    if (named) return `${what}: ${named}`;
    return pictureName(what, source);
  };

  // ---- footnotes: their text where the build put it ------------------------------------------
  const feetLayer = document.createElement('div');
  feetLayer.className = 'pg-feet';
  env.root.append(feetLayer);
  const footViews = new Map<PMNode, Hard>();
  let room = new Map<number, number>();
  const f = env.frame;
  /** What the footnotes were last drawn from: drawn again only when that changes. */
  let feetFrom = '';
  function drawFeet() {
    const b = now();
    feetFor = b?.build ?? '';
    const from = [
      b?.build,
      b?.now,
      b?.log,
      ...feet.map(({ node }) => {
        const pieces = piecesOf(node);
        return `${hashOf(node)}:${pieces?.map((r) => `${r.n}:${r.page}:${r.x},${r.y}`).join(';')}`;
      }),
    ].join('|');
    if (from === feetFrom) return;
    feetFrom = from;
    // After the galley: in the reading layout the footnotes come after the text.
    if (env.root.lastElementChild !== feetLayer) env.root.append(feetLayer);
    const next = new Map<number, number>();
    /** The top of the highest note drawn as a picture at each slice's foot (`setFootPictures`). */
    const tops = new Map<number, number>();
    const marks = new Map<string, { mark: string | null; text: string }>();
    const keep = new Set<PMNode>();
    const occurrences: { source: string; hash: string }[] = [];
    /** The notes drawn as text at the foot (P15c, features/feet.ts): the lines the build printed. */
    const printed: Promise<[string, PrintedNote] | null>[] = [];
    let marked_ = false;
    const generation = ++feetGeneration;
    let asText = false;
    for (const { node, block } of feet) {
      const marked = isFootnote(node);
      const source = String(node.attrs.src);
      if (marked) occurrences.push({ source, hash: hashOf(node) });
      const pieces = piecesOf(node);
      const state = cropState({
        pieces,
        hash: hashOf(node),
        build: b?.now ?? 'done',
      });
      if (!pieces || state === 'source' || !b) continue;
      const r = pieces[0]!;
      const doc = (docs.open(b.build, b.pdf), docs.doc(b.build) ?? null);
      doc?.catch(() => {});
      // What its mark is, as the PDF prints it, for the mark in the text.
      if (doc && marked) {
        marked_ = true;
        void crops.text(b.build, doc, r).then(
          (text) => {
            marks.set(node.attrs.src, { mark: footMark(text), text });
            setFootnotes(env.bridge, new Map(marks));
          },
          () => {},
        );
      }
      // A note in running text is drawn as text at the foot of its mark's page (P15c), where the
      // paginator sets it: no picture, and no room kept here. Where the build printed it as the
      // text has it now, the lines it printed are read, for the note to be set on them.
      if (marked && !covered(block) && noteDocOf(String(node.attrs.src))) {
        asText = true;
        if (doc && state === 'fresh')
          printed.push(
            printedLinesOf(
              `${b.build}|${hashOf(node)}|${pieces.map((p) => p.n).join()}`,
              doc,
              pieces,
            ).then(
              (lines) => [source, lines] as [string, PrintedNote],
              () => null,
            ),
          );
        continue;
      }
      keep.add(node);
      const props = {
        build: b.build,
        doc,
        pieces,
        hash: hashOf(node),
        source: node.attrs.src as string,
        build_now: b.now,
        logUrl: b.log ?? null,
        pxPerPt: PX,
        near: true,
        env: r.env,
        name: marked
          ? `Footnote: ${String(node.attrs.src).replace(/^\\footnote(?:\[[^\]]*\])?\{|\}$/g, '')}`
          : 'Printed notice',
        text: (piece: Rect) => (doc ? crops.text(b.build, doc, piece) : Promise.resolve('')),
        how: marked ? 'Select its mark in the text, then Enter to edit the LaTeX.' : '',
      };
      let v = footViews.get(node);
      if (v) v.update(props);
      else {
        v = drawHard(crops, props);
        v.el.classList.add('pg-foot');
        v.el.dataset.crop = r.env;
        footViews.set(node, v);
        feetLayer.append(v.el);
      }
      v.el.dataset.state = v.state();
      // On its sheet, where the PDF has it.
      const top = (r.page - 1) * (f.pageH + f.gap) + r.y * PX;
      v.el.style.left = `${r.x * PX}px`;
      v.el.style.top = `${top}px`;
      // The text keeps out of its room: from half a line above it to the column's foot.
      const slice = sliceOf({ page: r.page, x: r.x, y: r.y, width: 0 }, f);
      tops.set(slice, Math.min(tops.get(slice) ?? top, top));
      const take = q(f.y + f.colH - r.y * PX + env.lineH / 2);
      if (take > 0) next.set(slice, Math.max(next.get(slice) ?? 0, take));
    }
    feetAsText = asText;
    void Promise.all(printed).then((read) => {
      if (generation !== feetGeneration) return;
      setPrinted(env.bridge, b?.build ?? '', new Map(read.filter((r) => r !== null)), {
        file: env.path,
        marks: occurrences,
        rects: b?.rects ?? [],
      });
      // The page looks again at whether it has caught up (settle.ts watches `data-notes`).
      env.root.dataset.notes = b?.build ?? '';
    });
    for (const [node, v] of footViews)
      if (!keep.has(node)) {
        v.destroy();
        footViews.delete(node);
      }
    const same = next.size === room.size && [...next].every(([k, v]) => room.get(k) === v);
    room = next;
    setFootPictures(env.bridge, tops);
    if (!marked_) setFootnotes(env.bridge, new Map());
    if (!same) queueMicrotask(() => env.resize());
  }

  // ---- the node view -------------------------------------------------------------------------
  type OpenState = {
    mini: Mini;
    /**
     * The title block's field whose LaTeX is open (P20): the title of a block not drawn as text,
     * or an author in markup. Its command is what is edited, not the block's own LaTeX.
     */
    field: { key: string; name: FrontField['name'] } | null;
    /** Where it is opened over the picture, in pixels from the block's top; null: under it. */
    inPlace: number | null;
    /** The block's LaTeX as it was when opened: what the command must find. */
    base: string;
    note: HTMLElement;
    problem: string | null;
    changed: boolean;
    busy: boolean;
    refused: boolean;
    /** The rows the field's text takes, its long lines wrapped, as last measured. */
    rows: number;
  };

  /** What is said on arriving at a picture, after its name (G1-F16). */
  const ARRIVED = ', picture from the PDF. Enter to edit its LaTeX.';
  /** And at a figure: its bar (P29). */
  const FIGURE_TOOLS = ' Tab for its caption, placement and description.';
  /** And at the reference list, drawn as its text (P52). */
  const LISTED = ', list from the PDF. Tab to go to its entries; Enter to edit its LaTeX.';
  /** What a block is in the status's "not saved" (held.ts): "table", "lemma", "title". */
  const whatOf = (what: string) =>
    what === 'maketitle' ? 'title' : /bibliography$/.test(what) ? 'references' : what || 'block';
  /** A title block's field, as the status and the box name it: "title", "authors", "keywords". */
  const fieldWhat = (name: FrontField['name']) => (name === 'author' ? 'authors' : name);

  /**
   * Give the keyboard back to the page beside a block (G1-F16), from `pos`, where the block ends
   * (`dir` 1) or starts (-1): the next stop that way, as an arrow would reach it (text, with the
   * caret at its near end; or the picture next to it, selected), past what prints nothing or is
   * covered.
   */
  const toText = (view: EditorView, pos: number, dir: 1 | -1) => {
    const { doc } = view.state;
    const $at = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    const j = nextBlock(doc, $at.index(0) + (dir > 0 ? 0 : -1), dir);
    view.focus();
    // A damaged paragraph cannot take the caret. Leave a writable paragraph beside the picture.
    if (j >= 0 && dir === 1 && env.editable() && doc.child(j).type.name === 'frozen') {
      const at = startOf(doc, j);
      const tr = view.state.tr.insert(at, view.state.schema.nodes.paragraph.create());
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView());
      return;
    }
    if (j >= 0 && arriveAt(view, j, dir)) return;
    const sel =
      findPrintedText($at, dir) ??
      findPrintedText($at, dir > 0 ? -1 : 1) ??
      Selection.findFrom($at, dir, true) ??
      Selection.findFrom($at, dir > 0 ? -1 : 1, true) ??
      Selection.near($at, dir);
    view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
  };

  class HardView implements NodeView {
    dom: HTMLElement;
    node: PMNode;
    open: OpenState | null = null;
    dead = false;
    private readonly drawing: Hard;
    /** A figure's caption, bar and description (P29); null for any other block. */
    figure: Figure | null = null;
    /** A simple table drawn as a table, its cells typed in (P30); null for any other block. */
    table: TableView | null = null;
    /** A title block's fields, drawn as text where the PDF printed them (P20); null for others. */
    front: Front | null = null;
    /** What the fields were last set over: the build and pieces their lines were read from. */
    private frontFor = '';
    private frontLines: FrontLine[] | null = null;
    /**
     * Whether what the build printed in this title block is still being read (P20). Until it is,
     * the block does not know whether it is its fields as text or its picture, and the page has
     * not caught up with the build (`caughtUp`): arriving on it then said it was a picture.
     */
    reading(): boolean {
      return !!this.front && this.frontFor !== '' && this.frontLines === null;
    }
    /** What the caption was last set over: the build and piece it was read from. */
    private captionFor = '';
    private readonly hint: HTMLElement;
    private readonly stop: () => void;
    near = true;
    private shown = '';

    private readonly view: EditorView;
    private readonly getPos: () => number | undefined;

    constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
      this.view = view;
      this.getPos = getPos;
      this.node = node;
      this.dom = document.createElement('div');
      this.dom.className = 'pg-hard-wrap';
      // One block, as a person sees it: a group named by what the PDF prints there (G1-F16).
      this.dom.setAttribute('role', 'group');
      this.dom.dataset.crop = envOfNode(node);
      byDom.set(this.dom, this);
      live.add(this);
      this.drawing = drawHard(crops, this.props());
      this.hint = document.createElement('div');
      this.hint.className = 'pg-hard-hint';
      this.dom.append(this.drawing.el, this.hint);
      if (isFigure(envOfNode(node))) {
        // A figure is a figure to a screen reader, named by its caption and described by its
        // picture's description (P29): the box its picture is drawn in is none of its own.
        this.dom.setAttribute('role', 'figure');
        this.drawing.el.setAttribute('role', 'none');
        this.figure = new Figure(
          {
            bridge: env.bridge,
            view,
            getPos,
            editable: env.editable,
            run: env.run,
            say: env.say,
            undo: env.undo,
            printed: () => this.printed(),
            openLatex: () => this.openAt('start'),
            select: () => this.selectAgain(),
            hold: () => this.selectQuietly(),
            leave: (dir) => {
              const pos = this.getPos();
              if (pos === undefined || this.view.isDestroyed) return;
              toText(this.view, dir > 0 ? pos + this.node.nodeSize : pos, dir);
            },
            resize: () => queueMicrotask(() => !this.dead && this.size()),
          },
          this.drawing.el,
          node.attrs.src,
        );
        this.dom.setAttribute('aria-describedby', this.figure.said.id);
      }
      if (['maketitle', 'twocolumn'].includes(envOfNode(node)))
        this.front = new Front(
          {
            bridge: env.bridge,
            view,
            getPos,
            editable: env.editable,
            say: env.say,
            undo: env.undo,
            fields: () => this.fields(),
            startOf: (i) => startOf(this.view.state.doc, i),
            openSource: (f, top) => this.openAt('start', f, top),
            select: () => this.selectAgain(),
            leave: (dir) => {
              const pos = this.getPos();
              if (pos === undefined || this.view.isDestroyed) return;
              toText(this.view, dir > 0 ? pos + this.node.nodeSize : pos, dir);
            },
            resize: () => queueMicrotask(() => !this.dead && this.size()),
          },
          this.drawing.el,
        );
      if (isTable(envOfNode(node))) {
        // A table is drawn over its picture where the parser reads it cell by cell (P30). Its
        // cells take no keys while its LaTeX is open under it.
        this.table = new TableView(
          {
            bridge: env.bridge,
            view,
            getPos,
            editable: () => env.editable() && !this.open,
            run: env.run,
            say: env.say,
            undo: env.undo,
            printed: () => this.printed(),
            openLatex: () => this.openAt('start'),
            select: () => this.selectAgain(),
            hold: () => this.selectQuietly(),
            leave: (dir) => {
              const pos = this.getPos();
              if (pos === undefined || this.view.isDestroyed) return;
              toText(this.view, dir > 0 ? pos + this.node.nodeSize : pos, dir);
            },
            resize: () => queueMicrotask(() => !this.dead && this.size()),
          },
          this.drawing.el,
          node.attrs.src,
        );
      }
      this.dom.addEventListener('keydown', (e) => this.listKey(e));
      this.dom.addEventListener('click', (e) => this.listClick(e));
      this.stop =
        typeof IntersectionObserver === 'undefined'
          ? () => {}
          : watchNear(this.dom, (near) => {
              this.near = near;
              this.draw();
            });
      this.draw();
    }

    /** Where it starts in the document, or undefined. */
    pos() {
      return this.getPos();
    }

    /** A title block's fields as the text has them now (P20); none for any other block. */
    fields(): FrontField[] {
      const pos = this.getPos();
      if (!this.front || pos === undefined || this.view.isDestroyed) return [];
      const { doc } = this.view.state;
      return frontOf(env.bridge.model, doc, doc.resolve(pos).index(0));
    }

    /** The title it prints, as the text has it now; null for a block that is not a title block. */
    titleField(): FrontField | null {
      return this.fields().find((f) => f.name === 'title') ?? null;
    }

    /** A field of the title block now, by its key (`keyOf`). */
    private fieldNow(key: string): FrontField | null {
      const fields = this.fields();
      return fields.find((f) => keyOf(fields, f) === key) ?? null;
    }

    /** What an open box edits, as the text has it now: its field's command, or the block's LaTeX. */
    private baseNow(o: OpenState): string | null {
      if (o.field) return this.fieldNow(o.field.key)?.source ?? null;
      return theoremOf(this.node)?.text ?? this.node.attrs.src;
    }

    private props() {
      const b = now();
      const kind = envOfNode(this.node);
      const src: string = this.node.attrs.src;
      const doc = b ? (docs.open(b.build, b.pdf), docs.doc(b.build) ?? null) : null;
      return {
        build: b?.build ?? null,
        doc,
        pieces: piecesOf(this.node),
        hash: hashOf(this.node),
        // A theorem with no picture shows its `\begin` line: its body is drawn as text below.
        source: src,
        build_now: b?.now ?? 'done',
        logUrl: b?.log ?? null,
        pxPerPt: PX,
        near: this.near,
        env: kind,
        name: nameOf(this.node, theoremOf(this.node)?.text ?? src),
        text: (piece: Rect) => (b && doc ? crops.text(b.build, doc, piece) : Promise.resolve('')),
        onHeightChange: () =>
          queueMicrotask(() => {
            if (this.dead) return;
            shownHeights.set(this.node, this.drawing.height());
            this.size();
          }),
        swapPerBuild: envOfNode(this.node) === 'twocolumn',
        painted:
          kind === 'twocolumn' || kind === 'maketitle'
            ? () => queueMicrotask(() => !this.dead && this.draw())
            : undefined,
        // A picture sits where its rectangle sat on the page: a centred figure stays centred.
        offset: (r: Rect) =>
          Math.max(0, Math.min(env.colW - r.w * PX, Math.round(r.x * PX - env.x0))),
        // The reference list is drawn as the PDF prints it, each entry a link to its record.
        ...(b && doc && isReferenceList(kind)
          ? {
              list: (pieces: readonly Rect[]) => listOf(b, doc, pieces),
              entry: (i: number) => hrefOf(b.files, b.build, i),
            }
          : {}),
      };
    }

    /** The reference list shown (P52), or null (a picture, its source). */
    private list() {
      return this.drawing.el.querySelector<HTMLElement>('.pg-bib');
    }
    /** The entries of the list shown, in order. */
    private entries() {
      return [...(this.list()?.querySelectorAll<HTMLAnchorElement>('a.pg-bib-entry') ?? [])];
    }
    /** Where the list's entries link to, again: the records may be known now. */
    relink() {
      const list = this.list();
      const b = now();
      if (list && b) linkList(list, (i) => hrefOf(b.files, list.dataset.build ?? '', i));
    }
    /** Tab on the selected list: the keyboard goes to its first entry. */
    enterList() {
      const first = this.entries()[0];
      if (!first || this.open) return false;
      first.focus();
      first.scrollIntoView({ block: 'nearest' });
      return true;
    }
    /** Open the record of an entry (a click on the selected list, or Enter on the entry). */
    openEntry(a: HTMLAnchorElement) {
      if (!this.dom.contains(a)) return false;
      openRecord(a);
      return true;
    }
    /** The keys of the list's entries: from entry to entry, Enter opens one, Escape leaves. */
    private listKey(e: KeyboardEvent) {
      const a = e.target instanceof Element ? e.target.closest('a.pg-bib-entry') : null;
      if (!(a instanceof HTMLAnchorElement) || e.altKey || e.ctrlKey || e.metaKey) return;
      const all = this.entries();
      const i = all.indexOf(a);
      const go = (j: number) => {
        e.preventDefault();
        const to = all[Math.max(0, Math.min(all.length - 1, j))]!;
        to.focus();
        to.scrollIntoView({ block: 'nearest' });
      };
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') return go(i + 1);
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') return go(i - 1);
      if (e.key === 'Home') return go(0);
      if (e.key === 'End') return go(all.length - 1);
      if (e.key === 'Tab' && !e.shiftKey && i < all.length - 1) return go(i + 1);
      if (e.key === 'Tab' && e.shiftKey && i > 0) return go(i - 1);
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        openRecord(a);
        return;
      }
      if (e.key === 'Escape' || e.key === 'Tab') {
        // Back to the list, selected, in the text.
        e.preventDefault();
        const pos = this.getPos();
        this.view.focus();
        if (pos !== undefined && !this.view.isDestroyed)
          this.view.dispatch(
            this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
          );
      }
    }
    /** A link's own click is never followed: a mouse's is the page's (`pressUp`); one with no
     * pointer (a screen reader's) opens the record. */
    private listClick(e: MouseEvent) {
      const a = e.target instanceof Element ? e.target.closest('a.pg-bib-entry') : null;
      if (!(a instanceof HTMLAnchorElement)) return;
      e.preventDefault();
      if (e.detail === 0) openRecord(a);
    }

    /** The text the PDF prints in its first piece, once it is read; '' until then. */
    private pdfText() {
      const list = this.list();
      if (list) return list.dataset.said ?? '';
      const c = this.drawing.el.querySelector('canvas');
      return c?.dataset.named === 'pdf' ? (c.getAttribute('aria-label') ?? '') : '';
    }

    /** What the PDF calls it: "Lemma 2.1", "Table 1", "Title" (hard.ts `printedName`). */
    printed() {
      // A figure's, from its caption's head where that is read (P29): "Figure 1".
      const head = this.captionAt?.printed.label;
      if (head) return printedName(envOfNode(this.node), head);
      return printedName(envOfNode(this.node), this.pdfText());
    }

    /** Its name as it is said: its printed name and the start of what the PDF prints there. */
    spoken() {
      // A figure is named by its caption as it is now (P29).
      const named = this.figure?.name();
      if (named) return named;
      const src: string = theoremOf(this.node)?.text ?? this.node.attrs.src;
      return spokenName(envOfNode(this.node), this.pdfText(), nameOf(this.node, src));
    }

    /** What is drawn, as it stands; only when something it is made from changed. */
    draw() {
      const props = this.props();
      props.doc?.catch(() => {});
      const k = [
        props.build,
        props.build_now,
        props.hash,
        props.near,
        props.logUrl,
        props.pieces?.map((r) => `${r.n}:${r.page}:${r.x},${r.y},${r.w},${r.h}`).join(';'),
      ].join('|');
      if (k !== this.shown) {
        this.shown = k;
        this.drawing.update(props);
      }
      shownHeights.set(this.node, this.drawing.height());
      const state = this.drawing.state();
      this.dom.dataset.state = state;
      this.caption(props);
      this.titleBlock(props);
      this.ruled(props);
      this.tabled(props);
      this.dom.dataset.crop = envOfNode(this.node);
      this.dom.setAttribute('aria-label', this.spoken());
      const never = state === 'source' && !this.open;
      this.hint.hidden = !never;
      // The latest build read the text as it is and has no picture of it: none will come.
      const words = !never ? '' : drawnNowhere() ? NOT_DRAWN : NEXT_BUILD;
      if (this.hint.textContent !== words) this.hint.textContent = words;
      this.drawing.el.hidden = !!this.open && state === 'source';
      // Lower than the build put it, by as much as the text before it would be under it.
      const clear = clearOf(this.node);
      this.drawing.el.style.marginTop = clear ? `${clear}px` : '';
    }

    /**
     * A title block's fields set over the lines the build printed them on (P20), once the PDF's
     * text in its pieces is read; until then, and where the title is not found there, the
     * picture shows.
     */
    private titleBlock(props: ReturnType<HardView['props']>) {
      const f = this.front;
      if (!f) return;
      const b = now();
      const pieces = props.pieces;
      if (!pieces?.length || !b || !props.doc || this.drawing.state() === 'source') {
        this.frontFor = '';
        this.frontLines = null;
        f.show(null);
        return;
      }
      const k = `${b.build}|${pieces.map((r) => `${r.page}:${r.x},${r.y},${r.w},${r.h}`).join(';')}`;
      const print = (lines: FrontLine[]) => ({ key: k, lines, rects: pieces, px: PX });
      if (this.frontFor === k) {
        if (this.frontLines) f.show(print(this.frontLines));
        return;
      }
      this.frontFor = k;
      this.frontLines = null;
      // Read, or not to be read (the PDF failed): either way the block knows what it is, and the
      // page looks again at whether it has caught up (settle.ts watches `data-front`).
      const read = (lines: FrontLine[]) => {
        if (this.dead || this.frontFor !== k) return;
        this.frontLines = lines;
        f.show(print(lines));
        this.dom.setAttribute('aria-label', this.spoken());
        this.dom.dataset.front = k;
      };
      frontLinesOf(k, props.doc, pieces).then(read, () => read([]));
    }

    /** The build and pieces the rules outside the picture were last drawn for. */
    private ruledFor = '';
    /**
     * The rules the PDF draws just above its first piece and just below its last, which SyncTeX
     * leaves out of its rectangle (a title block's bars: pdf-rules.ts `edgeRules`), drawn where
     * the PDF has them beside the picture, which itself stays where it is.
     */
    private ruled(props: ReturnType<HardView['props']>) {
      const b = now();
      const pieces = props.pieces;
      const doc = props.doc;
      const k =
        b && doc && pieces?.length && this.drawing.state() !== 'source'
          ? `${b.build}|${pieces.map((r) => `${r.page}:${r.x},${r.y},${r.w},${r.h}`).join(';')}`
          : '';
      if (k === this.ruledFor) return;
      this.ruledFor = k;
      this.drawing.el.querySelector(':scope > .pg-hard-rules')?.remove();
      delete this.dom.dataset.ruled;
      if (!k || !b || !doc || !pieces) return;
      const first = pieces[0]!;
      const last = pieces[pieces.length - 1]!;
      const others = b.rects.filter((r) => r.n !== first.n);
      const box = bodyOf(env.frame);
      const body = { top: box.top / PX, bottom: box.bottom / PX };
      Promise.all([
        crops.printed(b.build, doc, first.page),
        crops.printed(b.build, doc, last.page),
      ]).then(
        ([one, two]) => {
          if (this.dead || this.ruledFor !== k) return;
          const { above } = edgeRules(first, one.rules, one.runs, one.view, others, body);
          const { below } = edgeRules(last, two.rules, two.runs, two.view, others, body);
          if (!above.length && !below.length) return;
          const layer = document.createElement('div');
          layer.className = 'pg-hard-rules';
          layer.setAttribute('aria-hidden', 'true');
          let up = 0;
          let down = 0;
          const bar = (r: PdfRule, piece: Rect, at: string) => {
            const el = document.createElement('div');
            el.style.cssText = `${at};left:${props.offset(piece) + (r.x - piece.x) * PX}px;width:${r.w * PX}px;height:${r.h * PX}px;background:${r.color}`;
            layer.append(el);
          };
          for (const r of above) {
            up = Math.max(up, (first.y - r.y) * PX);
            bar(r, first, `top:${(r.y - first.y) * PX}px`);
          }
          // From the foot of the block: below it still when what is above it grows (P20).
          for (const r of below) {
            const past = (r.y + r.h - last.y - last.h) * PX;
            down = Math.max(down, past);
            bar(r, last, `bottom:${-past}px`);
          }
          this.drawing.el.append(layer);
          this.dom.style.setProperty('--pg-rules-above', `${-Math.ceil(up + 1)}px`);
          this.dom.style.setProperty('--pg-rules-below', `${-Math.ceil(down + 1)}px`);
          this.dom.dataset.ruled = '';
        },
        () => {},
      );
    }

    /** Where a figure's printed caption is, once read (P29): undefined until then. */
    private captionAt: CaptionPlace | null | undefined = undefined;

    /**
     * A figure's caption set over the one the build printed (P29), once the PDF's text in its
     * rectangle is read; until then, and where it has none, the PDF's own caption shows.
     */
    private caption(props: ReturnType<HardView['props']>) {
      const f = this.figure;
      if (!f) return;
      const b = now();
      const r = props.pieces?.length === 1 ? props.pieces[0]! : null;
      if (!r || !b || !props.doc || this.drawing.state() === 'source') {
        this.captionFor = '';
        this.captionAt = undefined;
        f.show(null);
        return;
      }
      const k = `${b.build}|${r.page}:${r.x},${r.y},${r.w},${r.h}`;
      // As the build printed it, the caption keeps to the printed lines (float.ts `measure`).
      const at = () =>
        this.captionAt ? { ...this.captionAt, fresh: this.drawing.state() === 'fresh' } : null;
      if (this.captionFor === k) {
        if (this.captionAt !== undefined) f.show(at());
        return;
      }
      this.captionFor = k;
      captionOf(b, props.doc, r).then(
        (printed) => {
          if (this.dead || this.captionFor !== k) return;
          this.captionAt = printed && { printed, rect: r, px: PX };
          f.show(at());
          this.dom.setAttribute('aria-label', this.spoken());
        },
        () => {},
      );
    }

    /** What a table is drawn over (P30): the build and piece its picture's text was read from. */
    private tableFor = '';
    private tablePlace: { said: string; h: number } | null = null;

    /**
     * A simple table drawn over its picture (P30), once the PDF's text in its rectangle is read
     * (the caption's head, "Table 1:"); until then, and where it has no picture, the picture or
     * the source shows as before.
     */
    private tabled(props: ReturnType<HardView['props']>) {
      const t = this.table;
      if (!t) return;
      const r = props.pieces?.length === 1 ? props.pieces[0]! : null;
      if (!r || !props.build || !props.doc || this.drawing.state() === 'source') {
        this.tableFor = '';
        this.tablePlace = null;
        t.show(null);
        return;
      }
      const k = `${props.build}|${r.page}:${r.x},${r.y},${r.w},${r.h}`;
      if (this.tableFor === k) {
        t.show(this.tablePlace);
        return;
      }
      this.tableFor = k;
      props.text(r).then(
        (said) => {
          if (this.dead || this.tableFor !== k) return;
          this.tablePlace = { said, h: r.h * PX };
          t.show(this.tablePlace);
        },
        () => {},
      );
    }

    /** The figure the page's selection, the keyboard back on the page, nothing said (P29). */
    private selectAgain() {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      this.view.focus();
      this.selectQuietly();
    }

    /** The figure the page's selection, quietly: its caption or bar has the keyboard (P29). */
    private selectQuietly() {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      arrived = this.node;
      const sel = this.view.state.selection;
      if (!(sel instanceof NodeSelection && sel.from === pos))
        this.view.dispatch(
          this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
        );
    }

    update(node: PMNode) {
      // No longer a block the build draws: it is made again as the plain atom it is.
      if (node.type !== this.node.type || !isHard(node)) return false;
      const was = this.node;
      this.node = node;
      if (this.open) {
        // A co-author changed this very block while it is open. Nothing typed here is touched;
        // leaving will find the text changed and refuse to overwrite it. Its source against the
        // source it was opened with, never its picture or the build (G1-F29). Not while the box
        // is being left (`busy`): what changes it then is the box's own edit going in. A
        // co-author's change that comes first, the server refuses the edit over (`commit`).
        readDoc(this.view.state.doc);
        if (this.baseNow(this.open) !== this.open.base && !this.open.changed && !this.open.busy) {
          this.open.changed = true;
          this.note(
            'This block was changed by someone else while it was open. What you type is not applied over it.',
          );
          // An edit typed in it is now one that cannot go in as it is: the status says so.
          if (env.held?.holds(this)) this.hold(this.open, true, true);
        }
        if (was !== node) queueMicrotask(() => !this.dead && this.size());
      }
      this.figure?.update(node.attrs.src);
      this.front?.sync();
      this.table?.update(node.attrs.src);
      this.draw();
      // The layout asked this block's height by its new node before the view had it (`height`
      // finds the view by its node): where it is taller than its picture, it is asked again.
      if (was !== node && this.table?.extra()) queueMicrotask(() => !this.dead && this.size());
      return true;
    }

    selectNode() {
      this.dom.classList.add('ProseMirror-selectednode');
      // Arriving on a picture is said once, by its name (G1-F16); not while its LaTeX is open,
      // nor for a block shown as its LaTeX (it reads as it is).
      this.dom.setAttribute('aria-label', this.spoken());
      if (arrived === this.node || this.open || this.dom.dataset.state === 'source') return;
      arrived = this.node;
      env.say?.(
        this.front?.matched()
          ? 'Paper title. Enter to edit it.'
          : `${this.spoken()}${this.entries().length ? LISTED : ARRIVED}${this.figure ? FIGURE_TOOLS : ''}`,
      );
    }
    deselectNode() {
      this.dom.classList.remove('ProseMirror-selectednode');
      if (arrived === this.node) arrived = null;
    }
    stopEvent(event: Event) {
      // A figure's caption and bar are their own (P29), and a title block's fields (P20).
      if (this.figure?.contains(event.target) || this.front?.contains(event.target)) return true;
      // A table's cells and bar are their own once it is selected (P30); a press on the table
      // before that selects it, as on any picture.
      if (
        this.table?.contains(event.target) &&
        (this.table.active() || !/^(mouse|click|dblclick|pointer)/.test(event.type))
      )
        return true;
      return !!this.open && event.target instanceof Node && this.dom.contains(event.target);
    }
    ignoreMutation() {
      return true;
    }
    destroy() {
      this.dead = true;
      live.delete(this);
      this.stop();
      if (open === this) open = null;
      const o = this.open;
      // An edit still in the field when its block goes (a co-author deleted it) is kept, not lost.
      if (o && !o.busy && o.mini.value() !== o.base) this.hold(o, o.changed, false);
      else if (!o?.busy) env.held?.release(this);
      o?.mini.destroy();
      this.figure?.destroy();
      this.front?.destroy();
      this.table?.destroy();
      this.drawing.destroy();
    }

    private size() {
      if (!this.view.isDestroyed) env.resize();
    }

    /**
     * The box its picture is shown in, on the screen; null where nothing is. Only the part inside
     * its block is shown (`.pg-hard-wrap` clips, but in the reading layout): a picture the PDF
     * prints across pages is one page's box in the layout (`role`), and the rest of it, drawn on
     * below, is under the text after it, which is what a press there is on.
     */
    drawn(): DOMRect | null {
      if (!this.dom.isConnected) return null;
      let r = this.drawing.el.getBoundingClientRect();
      if (!this.dom.closest('.pg-root[data-reading]')) {
        const w = this.dom.getBoundingClientRect();
        const top = Math.max(r.top, w.top);
        r = new DOMRect(r.left, top, r.width, Math.min(r.bottom, w.bottom) - top);
      }
      return r.width > 0 && r.height > 0 ? r : null;
    }

    /**
     * How far down its picture must be set for no line of the text before it to be under it, in
     * pixels (G1-F16): how far the lowest such line runs into it, measured on the screen, from
     * where the picture would be without it. Lines beside it or on another page are not counted;
     * nor a line that reaches into it by less than OVERLAP_SHARE of a line (a line box is taller
     * than its ink). While it is far from the window or open, what it has stands.
     */
    spill(): number {
      const had = clearOf(this.node);
      if (this.open || !this.near || this.dead) return had;
      const shown = this.drawing.el.querySelector('canvas, .pg-hard-source, .pg-bib');
      const box = shown?.getBoundingClientRect();
      if (!box || box.height <= 0) return had;
      const top = box.top - had;
      const bottom = top + box.height;
      let spill = 0;
      const range = document.createRange();
      let el = this.dom.previousElementSibling;
      for (let i = 0; el && i < 3; i++, el = el.previousElementSibling) {
        if (el.classList.contains('pg-hard-wrap')) break;
        range.selectNodeContents(el);
        for (const r of range.getClientRects()) {
          if (r.width <= 1 || r.height <= 1 || r.right <= box.left || r.left >= box.right) continue;
          if (r.bottom <= top || r.top >= bottom) continue;
          spill = Math.max(spill, r.bottom - top);
        }
      }
      return spill > OVERLAP_SHARE * env.lineH ? Math.ceil(spill) : 0;
    }

    /** Where the block ends in the document: for a theorem, after its `\end`. */
    private after(): number | null {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return null;
      const { doc } = this.view.state;
      readDoc(doc);
      const t = theoremOf(this.node);
      return t && t.last < doc.childCount
        ? startOf(doc, t.last) + doc.child(t.last).nodeSize
        : pos + this.node.nodeSize;
    }

    /** The command that puts `latex` in place of the block (or its whole theorem), or null. */
    private commandFor(latex: string): Command | null {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return null;
      const field = this.open?.field;
      if (field) {
        // Only the field's command, in the block that holds it (the preamble, its own line).
        const f = this.fieldNow(field.key);
        if (!f || f.source !== this.open!.base) return null;
        const { state } = this.view;
        return env.bridge.atomCommand(state, startOf(state.doc, f.index), latex, {
          at: f.s,
          end: f.e,
        });
      }
      readDoc(this.view.state.doc);
      const theorem = theoremOf(this.node);
      return theorem
        ? env.bridge.spanCommand(theorem.first, theorem.last, latex)
        : env.bridge.atomCommand(this.view.state, pos, latex);
    }

    /**
     * Open its source under the picture, with the caret at one end: the start, from Enter or a
     * click (G1-F16). The bar says whose LaTeX it is, by its printed name, its environment and its
     * label; the field is brought fully into view.
     *
     * A title block (P20) whose title is drawn as text puts the caret in the title instead. One
     * that is its picture opens its title's LaTeX (`\title{…}`), and an author in markup opens its
     * own over its part of the picture (`field`, `inPlace`): the command alone is edited.
     */
    openAt(at: 'start' | 'end', which?: FrontField, inPlace?: number) {
      if (this.open || this.dead) return;
      const pos = this.getPos();
      if (pos === undefined) return;
      if (!which && this.front?.focusTitle('end')) return;
      if (open && open !== this) void open.leave('blur');
      // A theorem opens into all of its LaTeX, from its \begin to its \end.
      readDoc(this.view.state.doc);
      const f = which ?? (this.front ? this.titleField() : null);
      const fields = f ? this.fields() : [];
      const field = f
        ? {
            key: keyOf(fields, fields.find((g) => g.index === f.index && g.field === f.field) ?? f),
            name: f.name,
          }
        : null;
      const base: string = f ? f.source : (theoremOf(this.node)?.text ?? this.node.attrs.src);
      const can = env.editable() && !!env.run;
      const named = f ? `the ${fieldWhat(f.name)}` : refName(this.printed());
      const label = labelOf(base);
      const mini = miniEditor({
        label: `LaTeX of ${named}`,
        value: base,
        multiline: true,
        readOnly: !can,
        // The arrows move in the LaTeX and never leave it: Escape does (G1-F16).
        arrowsLeave: false,
        onInput: () => this.typed(),
        onExit: (how) => void this.leave(how),
      });
      const note = document.createElement('div');
      note.className = 'pg-hard-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      // Ctrl+. (Cmd+. on a Mac) puts right the bare `%` the box flags (G1-F29).
      mini.dom.addEventListener('keydown', (e) => {
        if (e.key !== '.' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        if (this.fixPercent()) e.preventDefault();
      });
      this.open = {
        mini,
        field,
        inPlace: f && inPlace !== undefined ? inPlace : null,
        base,
        note,
        problem: null,
        changed: false,
        busy: false,
        refused: false,
        rows: 1,
      };
      open = byDom.get(this.dom) ?? null;
      this.dom.classList.add('pg-hard-open');
      const top = this.open.inPlace;
      if (top !== null) {
        // Over its part of the picture, where the field is printed.
        mini.dom.classList.add('pg-front-source');
        mini.dom.style.top = `${top + clearOf(this.node)}px`;
      }
      this.dom.append(mini.dom, note);
      this.fit();
      this.draw();
      // The selection is the block itself, so that the editor knows where the caret is.
      if (!(
        this.view.state.selection instanceof NodeSelection && this.view.state.selection.from === pos
      ))
        this.view.dispatch(
          this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
        );
      env.say?.(
        f
          ? `Editing LaTeX of ${named}.`
          : `Editing LaTeX of ${named} (${envOf(base) || 'block'}${label ? `, label ${label}` : ''}).`,
      );
      this.size();
      mini.focus(at);
      // In the page now: its long lines wrapped, as many rows as they take.
      if (this.fit()) this.size();
      this.reveal();
    }

    /** Bring the open field fully into view, and its picture with it where both fit. */
    private reveal() {
      const o = this.open;
      if (!o || !this.dom.isConnected) return;
      this.dom.scrollIntoView({ block: 'nearest' });
      o.mini.dom.scrollIntoView({ block: 'nearest' });
    }

    /** The field as tall as its text, long lines wrapped; whether the rows it takes changed. */
    private fit() {
      const o = this.open!;
      const field = o.mini.dom;
      let rows = o.mini.value().split('\n').length;
      if (field.isConnected) {
        field.style.height = '0px';
        const measured = field.scrollHeight / env.lineH;
        rows = Math.max(rows, Math.round(measured));
      }
      field.style.height = `${rows * env.lineH}px`;
      // A status: said when what it says changes, not at every key that leaves it as it was.
      if (o.note.textContent !== (o.problem ?? '')) o.note.textContent = o.problem ?? '';
      o.note.hidden = !o.problem;
      const changed = rows !== o.rows;
      o.rows = rows;
      return changed;
    }

    private note(text: string) {
      const o = this.open;
      if (!o) return;
      o.problem = text;
      this.fit();
      queueMicrotask(() => !this.dead && this.size());
    }

    private typed() {
      const o = this.open;
      if (!o) return;
      // Typing again after a refusal: the refusal was about the text it was.
      if (o.problem !== null && !o.changed) o.problem = null;
      o.refused = false;
      // A bare `%` that hides the rest of its line is said in the box as it is typed (G1-F29).
      const pct = o.problem === null ? strayPercent(o.mini.value()) : null;
      if (pct) o.problem = percentWords(pct);
      this.fit();
      this.size();
      // While the field holds an edit, it is not in the paper, and the status says so (G1-F16):
      // as an edit that applies when the box is left, not as one that failed (G1-F29).
      if (o.mini.value() === o.base) env.held?.release(this);
      else if (!env.held?.holds(this)) this.hold(o, false, true, true);
    }

    /** Ctrl+. in the box: the bare `%` it flags is written `\%`, as typed (undo takes it back). */
    private fixPercent() {
      const o = this.open;
      const pct = o && strayPercent(o.mini.value());
      if (!o || !pct) return false;
      const field = o.mini.dom;
      const [a, b] = [field.selectionStart, field.selectionEnd];
      field.setSelectionRange(pct.at, pct.at + 1);
      // As if typed: the field's own undo has it, and `input` is heard (`typed`).
      if (!document.execCommand('insertText', false, '\\%')) {
        field.setRangeText('\\%');
        this.typed();
      }
      const shift = (n: number) => (n > pct.at ? n + 1 : n);
      field.setSelectionRange(shift(a), shift(b));
      env.say?.('Written \\% for a percent sign.');
      return true;
    }

    /** Hold the field's edit (held.ts) until it is in the paper or dropped. */
    private hold(o: OpenState, conflict: boolean, shown: boolean, editing = false) {
      if (!env.held || !env.editable()) return;
      const draft = o.mini.value();
      const c = shown ? this.commandFor(draft) : null;
      env.held.hold(
        this,
        {
          what: o.field ? fieldWhat(o.field.name) : whatOf(envOfNode(this.node)),
          draft,
          conflict,
          from: c?.from ?? null,
          to: c?.to ?? null,
          editing: editing ? refName(this.printed()) : null,
        },
        shown ? { mine: () => this.useMine(), theirs: () => this.close('blur') } : null,
      );
    }

    /** Use mine: what was typed goes in over what is there now. */
    private useMine() {
      const o = this.open;
      if (!o || o.busy) return;
      readDoc(this.view.state.doc);
      const base = this.baseNow(o);
      if (base === null)
        return this.note('That field is not in the text any more. Copy your edit before closing.');
      o.base = base;
      o.changed = false;
      o.problem = null;
      o.refused = false;
      void this.leave('blur');
    }

    /** Leave: put what was typed in place of the block (if it changed), then draw it again. */
    async leave(how: MiniExit) {
      const o = this.open;
      if (!o || o.busy || this.dead) return;
      const typed = o.mini.value();
      // A second Escape after a refusal drops what was typed.
      const dropping = how === 'escape' && o.refused;
      if (typed === o.base || dropping) return this.close(how);
      // A bare `%` still hiding the rest of its line is written `\%` as it is saved, and said:
      // saved as typed, the row it hides breaks the build (F29-PERCENT).
      const { text: next, lines: escaped } = escapePercents(typed);
      const what = o.field && fieldWhat(o.field.name);
      const printed = what ? `The ${what}` : this.printed();
      o.busy = true;
      // Where the keyboard goes back to, followed through the edit (`applied`).
      const end = this.after();
      returning = end === null ? null : { pos: end };
      const problem = await this.commit(o, next);
      o.busy = false;
      const back = returning;
      returning = null;
      if (problem) {
        if (this.dead) return;
        o.problem = problem;
        o.refused = true;
        this.hold(o, problem === CHANGED, true);
        o.mini.stay();
        this.fit();
        this.size();
        if (how !== 'blur') o.mini.focus('end');
        return;
      }
      env.feed?.poke();
      if (this.dead) {
        // The edit made the block again as something else (its LaTeX is no longer a picture's):
        // its view went with the field that had the keyboard. The keyboard goes back to the text
        // after it all the same, never to the page (G1-F16).
        env.held?.release(this);
        if (how !== 'blur' && back && !this.view.isDestroyed) toText(this.view, back.pos, 1);
        env.say?.(
          `${printed} saved. It is shown as its LaTeX until the next build.${escapedWords(escaped)}`,
        );
        return;
      }
      this.close(how);
      // Where the keyboard is now, when that is a picture (the next stop after this one).
      const on = how === 'blur' ? null : selectedView(this.view);
      env.say?.(
        `${printed} saved. Its picture is redrawn after the next build.${escapedWords(escaped)}${on ? ` The keyboard is on ${refName(on.printed())}: Enter edits it.` : ''}`,
      );
    }

    /** The new LaTeX as a command; null when it was made, else what is wrong, in words. */
    private async commit(o: OpenState, next: string): Promise<string | null> {
      if (!env.editable() || !env.run) return null;
      const pos = this.getPos();
      if (pos === undefined) return 'This block is not in the text any more.';
      readDoc(this.view.state.doc);
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if (this.baseNow(o) !== o.base) return CHANGED;
      // One block it stays (`refusedBlock`); a title block's field stays that field (P20): its
      // `\\title`, `\\author` or `\\keywords`.
      const refused = refusedBlock(o.base, next, !!o.field);
      if (refused) return refused;
      const c = this.commandFor(next);
      if (!c) return 'That block cannot be edited here. Edit it in the source.';
      if (commentHides(next, c, env.bridge.ytext)) return COMMENT_HIDES;
      const made: Command = { ...c, key: crypto.randomUUID() };
      try {
        const result = await env.run(made);
        return result === 'conflict' ? CHANGED : null;
      } catch {
        return 'That edit could not be made. Check the connection and try again.';
      }
    }

    private close(how: MiniExit) {
      const o = this.open;
      if (!o) return;
      env.held?.release(this);
      o.mini.destroy();
      o.note.remove();
      this.open = null;
      this.dom.classList.remove('pg-hard-open');
      if (open === this) open = null;
      this.draw();
      this.size();
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      if (how === 'blur') return;
      // The keyboard goes back to the text beside the block, on the side it left by: after it
      // (after the whole theorem) for Escape and Tab, before it for Shift+Tab.
      if (how === 'before') toText(this.view, pos, -1);
      else toText(this.view, this.after() ?? pos + this.node.nodeSize, 1);
    }
  }

  /**
   * A picture never covers a line of text (G1-F16). The layout keeps text and pictures apart
   * (packages/layout/src/settled.ts) by the heights it gives the blocks; where a paragraph is drawn
   * taller than the room the layout gave it, its last lines run on into the picture after it.
   * Measured on the screen after the page is drawn: that picture is set lower by as much as the
   * text runs into it (`clears`), the layout is made again around it, and the status says it is
   * not where the PDF has it.
   */
  const guard = () => {
    let moved = false;
    for (const v of live) {
      const want = v.spill();
      if (Math.abs(want - clearOf(v.node)) < 1) continue;
      if (want > 0) clears.set(v.node, want);
      else clears.delete(v.node);
      v.draw();
      moved = true;
    }
    if (moved) env.resize();
  };

  /** The picture drawn under a point of the window (by the box it is drawn in), or null. */
  const pictureAt = (x: number, y: number) => {
    for (const v of live) {
      if (v.dead || v.dom.closest('.pg-covered')) continue;
      const r = v.drawn();
      if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return v;
    }
    return null;
  };

  /** The picture selected, or null. */
  const selectedView = (view: EditorView) => {
    const sel = view.state.selection;
    if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'raw_block') return null;
    const hv = byDom.get(view.nodeDOM(sel.from) as Node);
    return hv && !hv.dead ? hv : null;
  };

  /** Whether the arrows pass over a top-level block: it prints nothing, or a picture covers it. */
  const passed = (node: PMNode) =>
    !!unprintedOf(node) || inPlace.has(node) || (covers.has(node) && covered(node));

  /** The first top-level block from index `i` on, that way, that the arrows stop at; or -1. */
  const nextBlock = (doc: PMNode, i: number, dir: 1 | -1) => {
    for (let j = i; j >= 0 && j < doc.childCount; j += dir) if (!passed(doc.child(j))) return j;
    return -1;
  };

  /**
   * Arrive at top-level block `j`, coming that way: a picture (or any atom) is selected whole,
   * and text gets the caret at its near end.
   */
  const arriveAt = (view: EditorView, j: number, dir: 1 | -1) => {
    const { doc } = view.state;
    const node = doc.child(j);
    const start = startOf(doc, j);
    const sel =
      node.isAtom && NodeSelection.isSelectable(node)
        ? NodeSelection.create(doc, start)
        : Selection.findFrom(doc.resolve(dir > 0 ? start : start + node.nodeSize), dir, true);
    if (!sel) return false;
    view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
    return true;
  };

  /**
   * Whether the caret is at the edge of its top-level block that `key` leaves by: its last (or
   * first) place for Right (Left), its last (or first) line for Down (Up), as the layout has its
   * lines; as the browser has them in the reading layout, where the galley is shown as laid out
   * by the browser.
   */
  const atEdge = (view: EditorView, sel: TextSelection, key: string) => {
    const { doc } = view.state;
    const $h = sel.$head;
    if ($h.depth < 1) return false;
    const [first, end] = [$h.before(1), $h.after(1)];
    if (key === 'ArrowRight') {
      if ($h.parentOffset < $h.parent.content.size) return false;
      const n = Selection.findFrom(doc.resolve(Math.min($h.after(), doc.content.size)), 1, true);
      return !n || n.from >= end;
    }
    if (key === 'ArrowLeft') {
      if ($h.parentOffset > 0) return false;
      const n = Selection.findFrom(doc.resolve($h.before()), -1, true);
      return !n || n.from <= first;
    }
    const down = key === 'ArrowDown';
    const lastText = (dir: 1 | -1) => {
      const n = Selection.findFrom(doc.resolve(dir > 0 ? $h.after() : $h.before()), dir, true);
      return !n || (dir > 0 ? n.from >= end : n.from <= first);
    };
    if (env.root.hasAttribute('data-reading') || !env.rowAt || !env.rowsOf)
      return view.endOfTextblock(down ? 'down' : 'up') && lastText(down ? 1 : -1);
    const r = env.rowAt(sel.head);
    return down ? r.row >= env.rowsOf(r.b) - 1 : r.row === 0;
  };

  /**
   * The keys of pictures (G1-F16), before the layout's (keys.ts) and the editor's: each picture is
   * one stop of the arrows, in reading order, and what it covers and what prints nothing are
   * passed over. On a picture: Enter opens its LaTeX at its start; an arrow goes on to the next
   * stop that way (the end of the paper is said); a key that would type is not typed over it, and
   * the page says how to edit it. From the text, an arrow at the edge of its block goes onto the
   * picture next to it.
   */
  /** Keys that only hold a modifier down. */
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);
  /** The keys typed on the selected picture and refused, not yet taken back by Backspace. */
  let refused: { hv: HardView; keys: number } | null = null;
  const keyDown = (view: EditorView, event: KeyboardEvent) => {
    if (event.defaultPrevented || view.composing || event.isComposing) return false;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
    const dir: 0 | 1 | -1 =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0;
    const move = dir && plain && !event.shiftKey;
    // A click into text moves the browser's caret before the editor hears of it.
    // Read it before the previously selected picture can consume the next key.
    let hv = selectedView(view);
    if (move || (plain && hv)) {
      readScreen(view);
      hv = selectedView(view);
    }
    if (hv) {
      if (hv.open || !plain) return false;
      // The reference list: Tab goes to its entries (P52).
      if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        (hv.enterList() || hv.figure?.enterBar() || hv.table?.enterBar())
      ) {
        event.preventDefault();
        refused = null;
        return true;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        refused = null;
        hv.openAt('start');
        return true;
      }
      if (move) {
        event.preventDefault();
        refused = null;
        const { doc } = view.state;
        const i = doc.resolve(view.state.selection.from).index(0);
        const j = nextBlock(doc, dir > 0 ? (theoremOf(doc.child(i))?.last ?? i) + 1 : i - 1, dir);
        if (j < 0) env.say?.(dir > 0 ? 'End of paper' : 'Start of paper');
        else arriveAt(view, j, dir);
        return true;
      }
      if ([...event.key].length === 1) {
        event.preventDefault();
        refused = { hv, keys: (refused?.hv === hv ? refused.keys : 0) + 1 };
        // Said with what became of the key (G1-F25: "Press Enter to edit Lemma 2." alone read
        // as a hint, and the keys typed after Escape from a proof were taken to have vanished).
        env.say?.(
          `Press Enter to edit ${refName(hv.printed())}. Pictures are edited with Enter: nothing was typed.`,
        );
        return true;
      }
      if (event.key === 'Backspace' && refused?.hv === hv && refused.keys > 0) {
        // Taking back a key that was refused (G1-INV): there is nothing of it to delete, and the
        // picture is not what the person means to. A word typed onto a selected figure and
        // taken back with as many Backspaces deleted the figure, the table before it and the
        // end of the paragraph before that.
        event.preventDefault();
        refused.keys--;
        env.say?.(
          `Nothing was typed on ${refName(hv.printed())}, so Backspace deleted nothing. Pictures are edited with Enter.`,
        );
        return true;
      }
      // Shift going down for a capital is part of the typing, not another key.
      if (MODIFIERS.has(event.key)) return false;
      // Any other key (Backspace or Delete on the picture itself: erase.ts) starts afresh.
      refused = null;
      return false;
    }
    refused = null;
    if (!move) return false;
    const sel = view.state.selection;
    if (!(sel instanceof TextSelection) || !sel.empty || !atEdge(view, sel, event.key))
      return false;
    const { doc } = view.state;
    const j = nextBlock(doc, sel.$head.index(0) + dir, dir);
    if (j < 0 || !byDom.has(view.nodeDOM(startOf(doc, j)) as Node)) return false;
    event.preventDefault();
    return arriveAt(view, j, dir);
  };

  /**
   * A press on a picture (G1-F16), found by the box it is drawn in, never by the place the PDF or
   * the source would give: the first selects it, a second opens its LaTeX at the start. Nothing
   * under it, or beside it, is given the caret: the press is taken (and the layout's own press,
   * view.ts, leaves it be). It is carried out when the button comes up on the same picture, as the
   * editor does its own clicks on a block: carried out on the press, from one picture selected to
   * another, Chrome then put the caret at the start of the text, and the editor read it so.
   */
  const pressDown = (view: EditorView, event: MouseEvent) => {
    pending = null;
    refused = null;
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)
      return false;
    const t = event.target;
    if (t instanceof Element && t.closest('.pw-mini, .pg-hard-note, a:not(.pg-bib-entry)'))
      return false;
    const hv = pictureAt(event.clientX, event.clientY);
    if (!hv || hv.pos() === undefined) return false;
    event.preventDefault();
    const entry = t instanceof Element ? t.closest('a.pg-bib-entry') : null;
    if (!hv.open)
      pending = {
        hv,
        twice: event.detail > 1,
        entry: entry instanceof HTMLAnchorElement ? entry : null,
      };
    return true;
  };
  /**
   * A press taken on a picture, carried out when the button comes up (`pressUp`); and the entry
   * of the reference list it was on.
   */
  let pending: { hv: HardView; twice: boolean; entry: HTMLAnchorElement | null } | null = null;
  const pressUp = (view: EditorView, event: MouseEvent) => {
    const p = pending;
    pending = null;
    if (!p || event.button !== 0 || pictureAt(event.clientX, event.clientY) !== p.hv) return false;
    const { hv } = p;
    const pos = hv.pos();
    if (pos === undefined || hv.open || hv.dead) return false;
    event.preventDefault();
    const sel = view.state.selection;
    // A second press on what a press selected opens it (not one the keyboard is on: a click on
    // the picture Escape left the keyboard on selects it, as any first click does).
    if (sel instanceof NodeSelection && sel.from === pos && (pressedOn === sel || p.twice)) {
      // On an entry of the reference list, its record; elsewhere on it, its LaTeX.
      if (p.entry && hv.openEntry(p.entry)) return true;
      hv.openAt('start');
      return true;
    }
    if (!view.hasFocus()) view.focus();
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    pressedOn = view.state.selection;
    return true;
  };
  /** The selection a press on a picture made, while it stands. */
  let pressedOn: Selection | null = null;

  /**
   * What the build's PDF prints around the text: the sheets' furniture (sheets.ts `furnish`), and
   * the width of its footnote rule (features/feet.ts), read from the pages its notes are on.
   */
  const readPrinted = () => {
    const b = now();
    const doc = b ? (docs.open(b.build, b.pdf), docs.doc(b.build) ?? null) : null;
    doc?.catch(() => {});
    furnish(env.root, b && doc ? { build: b.build, doc } : null);
    if (!b || !doc) return setFootRule(env.root, null);
    const notes = b.rects.filter((r) => r.env === 'footnote' || r.env === 'footnotetext');
    const pages = [...new Set(notes.map((r) => r.page))];
    Promise.all(pages.map((n) => crops.printed(b.build, doc, n))).then(
      (read) => {
        if (now()?.build !== b.build) return;
        const rules = new Map(pages.map((n, i) => [n, read[i]!.rules]));
        setFootRule(
          env.root,
          footRuleWidth(notes, (n) => rules.get(n) ?? []),
        );
      },
      () => {},
    );
  };
  // ---- the build changed: every block is drawn again, and the layout with it -----------------
  let last: string | null = null;
  const heard = (landed: boolean) => {
    const build = now()?.build ?? null;
    // The pictures of a build that is no longer the one shown are let go.
    if (last && last !== build) {
      crops.cache.dropBuild(last);
      crops.dropTexts(last);
    }
    last = build;
    readPrinted();
    begin(env.doc());
    shownVersion++;
    for (const v of live) v.draw();
    if (!landed) env.resize();
  };
  const unsubscribe = env.feed?.subscribe(heard);
  readPrinted();
  // Whether a block with no picture will get one says the PDF against the text: drawn again as
  // that changes (only the label under a block without a picture can).
  // The records of the list's entries are known once the bibliography is read (P52).
  const offBibliography = onBibliography(() => {
    for (const v of live) v.relink();
  });
  const offPdf = onPdf(() => {
    for (const v of live) if (!v.open && v.dom.dataset.state === 'source') v.draw();
  });

  // ---- what a theorem's picture covers: not shown, and the caret kept out ---------------------
  /** Changes when what is covered may have (a build's pictures came). */
  let shownVersion = 0;
  let decos: { doc: PMNode; version: number; set: DecorationSet } | null = null;
  const coveredDecos = (doc: PMNode) => {
    if (decos && decos.doc === doc && decos.version === shownVersion) return decos.set;
    readDoc(doc);
    if (!covers.size) return DecorationSet.empty;
    const marks: Decoration[] = [];
    doc.forEach((node, pos) => {
      if (covered(node))
        marks.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pg-covered' }));
    });
    decos = { doc, version: shownVersion, set: DecorationSet.create(doc, marks) };
    return decos.set;
  };
  /** Where the top-level block `i` of `doc` starts. */
  const startOf = (doc: PMNode, i: number) => {
    let at = 0;
    for (let k = 0; k < i; k++) at += doc.child(k).nodeSize;
    return at;
  };

  // ---- the plugin: how a block is opened -----------------------------------------------------
  const plugin = new Plugin({
    key,
    // The caret never stays in what a picture covers: coming from before the picture (or from the
    // picture itself) it goes on past it; from after it, it stops on the picture, which opens on
    // Enter as any picture does.
    appendTransaction(trs, old, state) {
      if (!trs.some((tr) => tr.selectionSet || tr.docChanged)) return null;
      const sel = state.selection;
      const { doc } = state;
      // A selected block is where it starts: its `head` is past its end, in the block after it
      // (for a theorem's `\begin`, its covered body), and a picture clicked was taken for the
      // caret in what it covers, and the selection moved on past it (G1-F16).
      const i = doc.resolve(sel instanceof NodeSelection ? sel.from : sel.head).index(0);
      if (i >= doc.childCount) return null;
      readDoc(doc);
      const by = covers.get(doc.child(i));
      if (!by || !covered(doc.child(i))) return null;
      const t = theoremOf(by);
      if (!t) {
        let at: number | undefined;
        doc.forEach((node, pos) => {
          if (node === by && at === undefined) at = pos;
        });
        return at === undefined ? null : state.tr.setSelection(NodeSelection.create(doc, at));
      }
      const from = startOf(doc, t.first);
      const to = startOf(doc, t.last) + doc.child(t.last).nodeSize;
      const had = old.selection;
      const was = trs.reduce(
        (at, tr) => tr.mapping.map(at, -1),
        had instanceof NodeSelection ? had.from : had.head,
      );
      const onward = was <= from;
      const past = onward && to < doc.content.size ? Selection.findFrom(doc.resolve(to), 1) : null;
      return state.tr.setSelection(past ?? NodeSelection.create(doc, from));
    },
    props: {
      decorations: (state) => coveredDecos(state.doc),
      // Before the editor's handlers, and the layout's keys (keys.ts): a picture is one block.
      handleDOMEvents: {
        keydown: keyDown,
        mousedown: pressDown,
        mouseup: pressUp,
      },
    },
    // After the page is drawn: no picture over a line of text (`guard`), measured once a frame.
    view: () => {
      let frame = 0;
      return {
        update() {
          if (!frame)
            frame = requestAnimationFrame(() => {
              frame = 0;
              guard();
            });
        },
        destroy: () => cancelAnimationFrame(frame),
      };
    },
  });

  return {
    nodeViews: {
      // Not a block of the build's: the editor's own drawing of an atom stands.
      raw_block: (node, view, getPos) =>
        (isHard(node) ? new HardView(node, view, getPos) : undefined) as NodeView,
    },
    plugin,
    begin,
    height,
    role,
    footRoom: () => room,
    applied(tr) {
      if (!tr.docChanged) return;
      if (returning) returning = { pos: tr.mapping.map(returning.pos, 1) };
      // The bridge has heard of the edit now: a theorem's LaTeX is read again from it, and if that
      // is not what the layout was made with, it is made again.
      const was = new Map([...theorems.values()].map((t) => [t.first, t.hash]));
      read = null;
      const doc = env.doc();
      readDoc(doc);
      // A title block's fields are in other blocks (the preamble): they follow the text (P20).
      for (const v of live) v.front?.sync();
      const fresh = [...theorems.values()];
      if (fresh.length !== was.size || fresh.some((t) => was.get(t.first) !== t.hash)) {
        made = null;
        shownVersion++;
        queueMicrotask(() => env.resize());
      }
    },
    atom(node) {
      if (node.type.name !== 'raw_block') return undefined;
      const doc = env.doc();
      readDoc(doc);
      // A theorem's `\begin` or `\end` drawn in place is named where it is drawn (P32).
      if (inPlace.has(node)) return undefined;
      const src = String(node.attrs.src ?? '');
      // What a picture covers, and what prints nothing: the page shows nothing of it.
      if (passed(node)) return { name: cut(src), hidden: true };
      const hv = [...live].find((v) => v.node === node);
      const t = theoremOf(node);
      return {
        name: hv && !hv.dead ? refName(hv.printed()) : `Block ${cut(src)}`,
        more: !!t && t.last > t.first,
      };
    },
    unlike(node) {
      if (covers.has(node) && covered(node)) return null;
      if (!hardHere(node)) return null;
      const what = envOfNode(node) || 'block';
      const state = stateOf(node);
      if (state === 'source') return `${article(what)} is not drawn in Pages yet`;
      if (state !== 'fresh') return `${article(what)} is drawn from an older build`;
      // Set lower than the build put it, so as not to cover a line of text (G1-F16).
      // By how much, and why, said of it by the name the PDF prints (G1-F22).
      const clear = clearOf(node);
      if (clear > 0) {
        const name = [...live].find((v) => v.node === node)?.printed();
        const pt = Math.max(1, Math.round(clear / PX));
        return `${name ? refName(name) : article(what)} is drawn ${pt} pt lower than in the PDF, clear of the text before it`;
      }
      return null;
    },
    // With no hard block on the page there is no picture to wait for.
    // Nor, until what each title block printed is read, is the page caught up (P20); nor, where a
    // note is drawn as text, until it is drawn from what this build printed of it (P15c): read is
    // not drawn, and before the notes are looked at for a build they are drawn on lines of their own.
    caughtUp: (build) => {
      if (!env.feed) return true;
      if (live.size > 0 && (now()?.build !== build || [...live].some((v) => v.reading())))
        return false;
      const drawn = drawnNotes(env.bridge);
      return (
        (!feetAsText && !drawn.asText) ||
        (printedBuild(env.bridge) === build && drawn.printed === printedNotes(env.bridge))
      );
    },
    destroy() {
      offPdf();
      offBibliography();
      unsubscribe?.();
      furnish(env.root, null);
      setFootRule(env.root, null);
      for (const v of [...live]) v.destroy();
      for (const v of footViews.values()) v.destroy();
      feetLayer.remove();
      setFootnotes(env.bridge, new Map());
      setFootPictures(env.bridge, new Map());
      docs.close();
      crops.cache.clear();
      style.remove();
    },
  };
}
