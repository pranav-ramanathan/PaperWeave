// Pages: hard blocks in the view (P31, with P22's crops mounted; DESIGN 3.2 and 4.6). A block the
// page cannot draw (raw LaTeX: TikZ, an algorithm, a listing, an environment it does not know)
// shows the rectangle of the latest build that is its own, at the size TeX gave it, with the
// states of nodes/hard.ts. It never shows a grey box: until it was built, its source stands in.
//
// Opening: click it to select it, then Enter or a second click, and its source opens in a small
// field under the picture (mini-editor.ts, the field of the formulas). The picture stays while it
// is typed in. Nothing is written until it is left (Escape, Tab, an arrow past either end, a click
// elsewhere): then the new text goes in place of the old as ONE contained command, as a formula's
// does (`atomCommand`, `rewriteCommand`), and names the text it expects, so a co-author's concurrent
// change is refused and never overwritten. Refused, the field stays with the reason.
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
import { type Bridge, type Command, type CommandResult, pasteable } from '@paperweave/bridge';
import { blockHash } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection, type Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import type { BlockRole } from '../feature';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { builds, onPdf, pdfNow } from '../../pdfstate';
import { sliceOf } from '../anchors';
import { Crops, cropState, type HardBlock, matchRects, type Rect } from '../crops';
import { setFootnotes } from '../footmarks';
import type { HardFeed } from '../hardfeed';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import { PdfDocs } from '../pdfdoc';
import { footMark, isFootnote, regionsOf } from '../regions';
import { type Frame, q } from '../sheets';
import { drawHard, type Hard, pictureName, watchNear } from './hard';

/** CSS pixels to a PDF point: the sheet is drawn at 96 dpi (sheets.ts). */
const PX = 96 / 72;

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
  /** The page's shape: where a footnote's picture goes on its sheet. */
  frame: Frame;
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
.pg-hard-wrap .pg-hard-body{line-height:0}
.pg-hard-wrap .pg-hard-source{margin:0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;white-space:pre-wrap;overflow:hidden;color:#2f4f7f;word-spacing:0}
.pg-hard-wrap .pg-hard-line[role=progressbar]{position:absolute;left:0;right:0;bottom:0}
.pg-hard-wrap .pg-hard-line:not([role=progressbar]){font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;margin:0}
.pg-hard-wrap .pg-hard-log{color:#8a1c1c;text-decoration:underline}
.pg-hard-hint{font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#555;height:var(--pg-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pg-galley .pg-hard-wrap.ProseMirror-selectednode{outline:2px solid rgb(20 110 220 / 60%);outline-offset:-2px}
.pg-galley .pg-hard-wrap.pg-hard-open.ProseMirror-selectednode{outline:none}
.pg-hard-wrap .pw-mini{box-sizing:border-box;display:block;width:100%;margin:0;padding:0 4px;border:0;border-radius:2px;resize:none;overflow:hidden auto;white-space:pre;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;word-spacing:0;text-indent:0}
.pg-hard-note{font:400 .8em/var(--pg-line) var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;height:var(--pg-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pg-b:has(.pg-hard-open){content-visibility:visible}
.pg-galley .pg-covered{display:none!important}
.pg-feet{position:absolute;inset:0;pointer-events:none;z-index:1}
.pg-foot{position:absolute!important;margin:0;line-height:0}
.pg-foot .pg-hard-body{line-height:0}
.pg-foot .pg-hard-line:not([role=progressbar]){font:400 .8em/1.4 var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c}
.pg-root[data-reading] .pg-hard-crop{max-width:100%;height:auto!important;margin-left:0!important}
.pg-root[data-reading] .pg-hard-wrap{overflow:visible}
.pg-root[data-reading] .pg-feet{position:static;max-width:44rem;margin:0 auto;padding:0 1rem;box-sizing:border-box}
.pg-root[data-reading] .pg-foot{position:static!important;margin:.5em 0}
`;

/** "a theorem", "an align", "the maketitle": how the status names a block of a kind. */
const article = (what: string) => (/^[aeiou]/i.test(what) ? `an ${what}` : `a ${what}`);

/** The environment or command a block starts with ('tikzpicture', 'maketitle'), or ''. */
export const envOf = (src: string) =>
  /^\s*\\begin\s*\{([^{}]+)\}/.exec(src)?.[1] ?? /^\s*\\([a-zA-Z]+)/.exec(src)?.[1] ?? '';

/**
 * Whether a raw block is one the build draws a rectangle for (blockrects.ts: an environment of its
 * own or a command that prints a block), not the preamble or the end of the document, which are
 * the paper's setup and keep their LaTeX as it is.
 */
export const isHard = (node: PMNode) =>
  node.type.name === 'raw_block' &&
  (/^\s*\\begin\s*\{(?!document\})/.test(node.attrs.src) ||
    /^\s*\\(?:maketitle|bibliography|printbibliography)(?![a-zA-Z])/.test(node.attrs.src));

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
  style.textContent = CSS;
  document.head.append(style);

  const crops = new Crops();
  const docs = new PdfDocs();
  const live = new Set<HardView>();
  const byDom = new WeakMap<Node, HardView>();
  let open: HardView | null = null;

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
  /** The footnotes of the text, in order, with where each is. */
  let feet: { node: PMNode; pos: number }[] = [];
  let read: PMNode | null = null;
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
    for (const r of regionsOf(doc, env.theorems)) {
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
    // (A footnote in a theorem too: its text at the foot is not in the theorem's picture.)
    feet = [];
    doc.forEach((block, start) => {
      let mine = footOf.get(block);
      if (!mine) {
        mine = [];
        const list = mine;
        block.descendants((node, pos) => {
          if (isFootnote(node)) list.push({ node, pos: pos + 1 });
        });
        footOf.set(block, mine);
      }
      for (const f of mine) feet.push({ node: f.node, pos: start + f.pos });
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
      if (!isHard(node) || covers.has(node)) return;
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
    )
      return;
    made = { nodes, hashes, rects };
    // The place in the text is only used to order blocks that are alike: the document's order is
    // the file's.
    const blocks: HardBlock[] = nodes.map((node, i) => ({
      file: env.path,
      from: at[i]!,
      env: isFootnote(node) ? 'footnote' : envOfNode(node),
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
  /** The picture's height as the PDF has it (and the line under one that did not compile). */
  const pictureH = (node: PMNode) => {
    const state = stateOf(node);
    const pieces = piecesOf(node);
    if (state === 'source' || !pieces) return 0;
    return q(pieces.reduce((sum, r) => sum + r.h * PX, 0) + (state === 'failed' ? env.lineH : 0));
  };
  const draftRows = (v: HardView) => v.open!.mini.value().split('\n').length;
  const height = (node: PMNode) => {
    if (!isHard(node)) return env.rows(node) * env.lineH;
    if (open && open.node === node && open.open)
      return (
        pictureH(node) + (draftRows(open) + (open.open.problem ? 1 : 0)) * env.lineH || env.lineH
      );
    if (stateOf(node) === 'source') return (env.rows(node) + 1) * env.lineH;
    return pictureH(node) || env.lineH;
  };
  /** The block's role in the layout: covered, or a picture set where the build put it. */
  const role = (node: PMNode): BlockRole | undefined => {
    if (covered(node)) return { kind: 'unprinted' };
    if (!isHard(node) || covers.has(node)) return undefined;
    const pieces = piecesOf(node);
    if (!pieces || stateOf(node) === 'source') return undefined;
    // A picture in pieces (across a page) is set as the layout can: one box goes on one page.
    const one = pieces.length === 1 && !(open && open.node === node);
    const r = pieces[0]!;
    return {
      kind: 'box',
      height: height(node),
      ...(one ? { at: { page: r.page, x: r.x, y: r.y } } : {}),
    };
  };
  /** Its name where the PDF's text is not to be had: its caption, or the title, or what it is. */
  const nameOf = (node: PMNode, source: string) => {
    const what = envOfNode(node);
    const caption = /\\caption\s*(?:\[[^\]]*\])?\{([^{}]*)\}/.exec(source)?.[1];
    if (caption) return `${what}: ${caption}`;
    if (what === 'maketitle') {
      const title = /\\title\s*\{([^{}]*)\}/.exec(env.bridge.model.parsed.src)?.[1];
      if (title) return `Title: ${title}`;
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
    const marks = new Map<string, { mark: string | null; text: string }>();
    const keep = new Set<PMNode>();
    for (const { node } of feet) {
      const pieces = piecesOf(node);
      const state = cropState({
        pieces,
        hash: hashOf(node),
        build: b?.now ?? 'done',
      });
      if (!pieces || state === 'source' || !b) continue;
      keep.add(node);
      const r = pieces[0]!;
      const doc = (docs.open(b.build, b.pdf), docs.doc(b.build) ?? null);
      doc?.catch(() => {});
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
        env: 'footnote',
        name: `Footnote: ${String(node.attrs.src).replace(/^\\footnote(?:\[[^\]]*\])?\{|\}$/g, '')}`,
        text: (piece: Rect) => (doc ? crops.text(b.build, doc, piece) : Promise.resolve('')),
        how: 'Select its mark in the text, then Enter to edit the LaTeX.',
      };
      let v = footViews.get(node);
      if (v) v.update(props);
      else {
        v = drawHard(crops, props);
        v.el.classList.add('pg-foot');
        v.el.dataset.crop = 'footnote';
        footViews.set(node, v);
        feetLayer.append(v.el);
      }
      v.el.dataset.state = v.state();
      // On its sheet, where the PDF has it.
      v.el.style.left = `${r.x * PX}px`;
      v.el.style.top = `${(r.page - 1) * (f.pageH + f.gap) + r.y * PX}px`;
      // The text keeps out of its room: from half a line above it to the column's foot.
      const slice = sliceOf({ page: r.page, x: r.x, y: r.y, width: 0 }, f);
      const take = q(f.y + f.colH - r.y * PX + env.lineH / 2);
      if (take > 0) next.set(slice, Math.max(next.get(slice) ?? 0, take));
      // What its mark is, as the PDF prints it, for the mark in the text.
      if (doc)
        void crops.text(b.build, doc, r).then(
          (text) => {
            marks.set(node.attrs.src, { mark: footMark(text), text });
            setFootnotes(env.bridge, new Map(marks));
          },
          () => {},
        );
    }
    for (const [node, v] of footViews)
      if (!keep.has(node)) {
        v.destroy();
        footViews.delete(node);
      }
    const same = next.size === room.size && [...next].every(([k, v]) => room.get(k) === v);
    room = next;
    if (!keep.size) setFootnotes(env.bridge, new Map());
    if (!same) queueMicrotask(() => env.resize());
  }

  // ---- the node view -------------------------------------------------------------------------
  type OpenState = {
    mini: Mini;
    /** The block's LaTeX as it was when opened: what the command must find. */
    base: string;
    note: HTMLElement;
    problem: string | null;
    changed: boolean;
    busy: boolean;
    refused: boolean;
  };

  class HardView implements NodeView {
    dom: HTMLElement;
    node: PMNode;
    open: OpenState | null = null;
    private dead = false;
    private readonly drawing: Hard;
    private readonly hint: HTMLElement;
    private readonly stop: () => void;
    private near = true;
    private shown = '';

    private readonly view: EditorView;
    private readonly getPos: () => number | undefined;

    constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
      this.view = view;
      this.getPos = getPos;
      this.node = node;
      this.dom = document.createElement('div');
      this.dom.className = 'pg-hard-wrap';
      this.dom.dataset.crop = envOfNode(node);
      byDom.set(this.dom, this);
      live.add(this);
      this.drawing = drawHard(crops, this.props());
      this.hint = document.createElement('div');
      this.hint.className = 'pg-hard-hint';
      this.dom.append(this.drawing.el, this.hint);
      this.stop =
        typeof IntersectionObserver === 'undefined'
          ? () => {}
          : watchNear(this.dom, (near) => {
              this.near = near;
              this.draw();
            });
      this.draw();
    }

    private props() {
      const b = now();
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
        env: envOfNode(this.node),
        name: nameOf(this.node, theoremOf(this.node)?.text ?? src),
        text: (piece: Rect) => (b && doc ? crops.text(b.build, doc, piece) : Promise.resolve('')),
        // A picture sits where its rectangle sat on the page: a centred figure stays centred.
        offset: (r: Rect) =>
          Math.max(0, Math.min(env.colW - r.w * PX, Math.round(r.x * PX - env.x0))),
      };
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
      const state = this.drawing.state();
      this.dom.dataset.state = state;
      this.dom.dataset.crop = envOfNode(this.node);
      const never = state === 'source' && !this.open;
      this.hint.hidden = !never;
      // The latest build read the text as it is and has no picture of it: none will come.
      const words = !never ? '' : drawnNowhere() ? NOT_DRAWN : NEXT_BUILD;
      if (this.hint.textContent !== words) this.hint.textContent = words;
      this.drawing.el.hidden = !!this.open && state === 'source';
    }

    update(node: PMNode) {
      // No longer a block the build draws: it is made again as the plain atom it is.
      if (node.type !== this.node.type || !isHard(node)) return false;
      const was = this.node;
      this.node = node;
      if (this.open) {
        // A co-author changed this very block while it is open. Nothing typed here is touched;
        // leaving will find the text changed and refuse to overwrite it.
        readDoc(this.view.state.doc);
        const text = theoremOf(node)?.text ?? node.attrs.src;
        if (text !== this.open.base && !this.open.changed) {
          this.open.changed = true;
          this.note(
            'This block was changed by someone else while it was open. What you type is not applied over it.',
          );
        }
        if (was !== node) queueMicrotask(() => !this.dead && this.size());
      }
      this.draw();
      return true;
    }

    selectNode() {
      this.dom.classList.add('ProseMirror-selectednode');
    }
    deselectNode() {
      this.dom.classList.remove('ProseMirror-selectednode');
    }
    stopEvent(event: Event) {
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
      this.open?.mini.destroy();
      this.drawing.destroy();
    }

    private size() {
      if (!this.view.isDestroyed) env.resize();
    }

    /** Open its source under the picture, with the caret at one end. */
    openAt(at: 'start' | 'end') {
      if (this.open || this.dead) return;
      const pos = this.getPos();
      if (pos === undefined) return;
      if (open && open !== this) void open.leave('blur');
      // A theorem opens into all of its LaTeX, from its \begin to its \end.
      readDoc(this.view.state.doc);
      const base: string = theoremOf(this.node)?.text ?? this.node.attrs.src;
      const can = env.editable() && !!env.run;
      const mini = miniEditor({
        label: `LaTeX of ${envOf(base) || 'block'}`,
        value: base,
        multiline: true,
        readOnly: !can,
        onInput: () => this.typed(),
        onExit: (how) => void this.leave(how),
      });
      const note = document.createElement('div');
      note.className = 'pg-hard-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      this.open = { mini, base, note, problem: null, changed: false, busy: false, refused: false };
      open = byDom.get(this.dom) ?? null;
      this.dom.classList.add('pg-hard-open');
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
      env.say?.(`Editing LaTeX of ${envOf(base) || 'block'}.`);
      this.size();
      mini.focus(at);
    }

    private fit() {
      const o = this.open!;
      o.mini.dom.style.height = `${draftRows(this) * env.lineH}px`;
      o.note.textContent = o.problem ?? '';
      o.note.hidden = !o.problem;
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
      this.fit();
      this.size();
    }

    /** Leave: put what was typed in place of the block (if it changed), then draw it again. */
    async leave(how: MiniExit) {
      const o = this.open;
      if (!o || o.busy || this.dead) return;
      const next = o.mini.value();
      // A second Escape after a refusal drops what was typed.
      const dropping = how === 'escape' && o.refused;
      if (next !== o.base && !dropping) {
        o.busy = true;
        const problem = await this.commit(o, next);
        o.busy = false;
        if (this.dead) return;
        if (problem) {
          o.problem = problem;
          o.refused = true;
          o.mini.stay();
          this.fit();
          this.size();
          if (how !== 'blur') o.mini.focus('end');
          return;
        }
        env.feed?.poke();
      }
      this.close(how);
    }

    /** The new LaTeX as a command; null when it was made, else what is wrong, in words. */
    private async commit(o: OpenState, next: string): Promise<string | null> {
      if (!env.editable() || !env.run) return null;
      const pos = this.getPos();
      if (pos === undefined) return 'This block is not in the text any more.';
      readDoc(this.view.state.doc);
      const theorem = theoremOf(this.node);
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if ((theorem?.text ?? this.node.attrs.src) !== o.base) return CHANGED;
      const text = next.trim();
      const name = o.base.trimStart().startsWith('\\begin') ? envOf(o.base) : '';
      // One block it stays: closed, and in the environment it was. (A formula's command is
      // `contained`, checked against how the text around it is read; that check reads inline
      // atoms and displays. This command names the block's own bytes and nothing else, and the
      // server refuses it if they are not what was seen.)
      if (!text || !pasteable(text))
        return 'This cannot stand alone: a brace or an environment that does not close. Fix it here, or edit it in the source.';
      if (name && !(envOf(text) === name && text.endsWith(`\\end{${name}}`)))
        return `Keep the block's own \\begin{${name}} and \\end{${name}}. Edit around it in the source.`;
      const c = theorem
        ? env.bridge.spanCommand(theorem.first, theorem.last, next)
        : env.bridge.atomCommand(this.view.state, pos, next);
      if (!c) return 'That block cannot be edited here. Edit it in the source.';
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
      o.mini.destroy();
      o.note.remove();
      this.open = null;
      this.dom.classList.remove('pg-hard-open');
      if (open === this) open = null;
      this.draw();
      this.size();
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      const { doc } = this.view.state;
      if (how === 'blur') return;
      // The caret goes beside the block, on the side it left by, and the keyboard back to the text.
      const side = how === 'before' ? pos : pos + this.node.nodeSize;
      const sel = Selection.near(
        doc.resolve(Math.min(side, doc.content.size)),
        how === 'before' ? -1 : 1,
      );
      this.view.focus();
      this.view.dispatch(this.view.state.tr.setSelection(sel).scrollIntoView());
    }
  }

  // ---- the build changed: every block is drawn again, and the layout with it -----------------
  let last: string | null = null;
  const heard = () => {
    const build = now()?.build ?? null;
    // The pictures of a build that is no longer the one shown are let go.
    if (last && last !== build) {
      crops.cache.dropBuild(last);
      crops.dropTexts(last);
    }
    last = build;
    begin(env.doc());
    shownVersion++;
    for (const v of live) v.draw();
    env.resize();
  };
  const unsubscribe = env.feed?.subscribe(heard);
  // Whether a block with no picture will get one says the PDF against the text: drawn again as
  // that changes (only the label under a block without a picture can).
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
      const i = doc.resolve(sel.head).index(0);
      if (i >= doc.childCount) return null;
      readDoc(doc);
      const by = covers.get(doc.child(i));
      if (!by || !covered(doc.child(i))) return null;
      const t = theoremOf(by);
      if (!t) return null;
      const from = startOf(doc, t.first);
      const to = startOf(doc, t.last) + doc.child(t.last).nodeSize;
      const was = trs.reduce((at, tr) => tr.mapping.map(at, -1), old.selection.head);
      const onward = was <= from;
      const past = onward && to < doc.content.size ? Selection.findFrom(doc.resolve(to), 1) : null;
      return state.tr.setSelection(past ?? NodeSelection.create(doc, from));
    },
    props: {
      decorations: (state) => coveredDecos(state.doc),
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view.composing)
          return false;
        if (event.key !== 'Enter') return false;
        const sel = view.state.selection;
        if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'raw_block') return false;
        const hv = byDom.get(view.nodeDOM(sel.from) as Node);
        if (!hv) return false;
        event.preventDefault();
        hv.openAt('end');
        return true;
      },
      handleClickOn(view, _pos, node, nodePos, event) {
        if (node.type.name !== 'raw_block' || event.button !== 0) return false;
        const hv = byDom.get(view.nodeDOM(nodePos) as Node);
        if (!hv || hv.open) return false;
        const sel = view.state.selection;
        // The first click selects it (the editor does that); a second opens it.
        if (!(sel instanceof NodeSelection) || sel.from !== nodePos) return false;
        hv.openAt('end');
        return true;
      },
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
      // The bridge has heard of the edit now: a theorem's LaTeX is read again from it, and if that
      // is not what the layout was made with, it is made again.
      const was = new Map([...theorems.values()].map((t) => [t.first, t.hash]));
      read = null;
      const doc = env.doc();
      readDoc(doc);
      const fresh = [...theorems.values()];
      if (fresh.length !== was.size || fresh.some((t) => was.get(t.first) !== t.hash)) {
        made = null;
        shownVersion++;
        queueMicrotask(() => env.resize());
      }
    },
    unlike(node) {
      if (covers.has(node) && covered(node)) return null;
      if (!isHard(node)) return null;
      const what = envOfNode(node) || 'block';
      const state = stateOf(node);
      if (state === 'source') return `${article(what)} is not drawn in Pages yet`;
      if (state !== 'fresh') return `${article(what)} is drawn from an older build`;
      return null;
    },
    // With no hard block on the page there is no picture to wait for.
    caughtUp: (build) => !env.feed || live.size === 0 || now()?.build === build,
    destroy() {
      offPdf();
      unsubscribe?.();
      for (const v of [...live]) v.destroy();
      for (const v of footViews.values()) v.destroy();
      feetLayer.remove();
      setFootnotes(env.bridge, new Map());
      docs.close();
      crops.cache.clear();
      style.remove();
    },
  };
}
