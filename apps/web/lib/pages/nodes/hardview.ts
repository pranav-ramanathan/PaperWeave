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
// How it sits in the layout: the layout asks `height` (the picture's, rounded up to whole lines;
// the source's rows when it has none; the picture and the field when open) and `begin` once for the
// document it is about to lay out, which matches the build's rectangles to the blocks. The blocks
// tell the view when their height changes (a build arrives, the field grows) through `env.resize`.
import { type Bridge, type Command, type CommandResult, pasteable } from '@paperweave/bridge';
import { blockHash } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { builds, onPdf, pdfNow } from '../../pdfstate';
import { Crops, cropState, type HardBlock, matchRects, type Rect } from '../crops';
import type { HardFeed } from '../hardfeed';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import { PdfDocs } from '../pdfdoc';
import { drawHard, type Hard, watchNear } from './hard';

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
  const hashOf = (node: PMNode) => {
    let h = hashes.get(node);
    if (h === undefined) hashes.set(node, (h = blockHash(node.attrs.src)));
    return h;
  };
  const matched = new WeakMap<PMNode, readonly Rect[] | null>();
  let made: { nodes: PMNode[]; rects: readonly Rect[] | null } | null = null;
  const begin = (doc: PMNode) => {
    const nodes: PMNode[] = [];
    const at: number[] = [];
    doc.forEach((node, start) => {
      if (!isHard(node)) return;
      nodes.push(node);
      at.push(start);
    });
    const rects = env.feed?.current()?.rects ?? null;
    if (
      made &&
      made.rects === rects &&
      made.nodes.length === nodes.length &&
      made.nodes.every((n, i) => n === nodes[i])
    )
      return;
    made = { nodes, rects };
    // The place in the text is only used to order blocks that are alike: the document's order is
    // the file's.
    const blocks: HardBlock[] = nodes.map((node, i) => ({
      file: env.path,
      from: at[i]!,
      env: envOf(node.attrs.src),
      hash: hashOf(node),
    }));
    const pieces = rects ? matchRects(blocks, rects) : nodes.map(() => null);
    nodes.forEach((node, i) => matched.set(node, pieces[i] ?? null));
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

  // ---- sizes ---------------------------------------------------------------------------------
  const lines = (px: number) => Math.ceil(px / env.lineH - 1e-6);
  const pictureRows = (node: PMNode) => {
    const state = stateOf(node);
    const pieces = piecesOf(node);
    if (state === 'source' || !pieces) return 0;
    const h = pieces.reduce((sum, r) => sum + r.h * PX, 0);
    // The line under a picture that did not compile is a line of text.
    return lines(h + (state === 'failed' ? env.lineH : 0));
  };
  const draftRows = (v: HardView) => v.open!.mini.value().split('\n').length;
  const height = (node: PMNode) => {
    let rows: number;
    if (!isHard(node)) return env.rows(node) * env.lineH;
    if (open && open.node === node && open.open)
      rows = pictureRows(node) + draftRows(open) + (open.open.problem ? 1 : 0);
    else if (stateOf(node) === 'source') rows = env.rows(node) + 1;
    else rows = pictureRows(node);
    return Math.max(1, rows) * env.lineH;
  };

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
      return {
        build: b?.build ?? null,
        doc: b ? (docs.open(b.build, b.pdf), docs.doc(b.build) ?? null) : null,
        pieces: piecesOf(this.node),
        hash: hashOf(this.node),
        source: src,
        build_now: b?.now ?? 'done',
        logUrl: b?.log ?? null,
        pxPerPt: PX,
        near: this.near,
        env: envOf(src),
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
        if (node.attrs.src !== this.open.base && !this.open.changed) {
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
      const base: string = this.node.attrs.src;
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
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if (this.node.attrs.src !== o.base) return CHANGED;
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
      const c = env.bridge.atomCommand(this.view.state, pos, next);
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
    if (last && last !== build) crops.cache.dropBuild(last);
    last = build;
    begin(env.doc());
    for (const v of live) v.draw();
    env.resize();
  };
  const unsubscribe = env.feed?.subscribe(heard);
  // Whether a block with no picture will get one says the PDF against the text: drawn again as
  // that changes (only the label under a block without a picture can).
  const offPdf = onPdf(() => {
    for (const v of live) if (!v.open && v.dom.dataset.state === 'source') v.draw();
  });

  // ---- the plugin: how a block is opened -----------------------------------------------------
  const plugin = new Plugin({
    key,
    props: {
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
    unlike(node) {
      if (!isHard(node)) return null;
      const what = envOf(node.attrs.src) || 'block';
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
      docs.close();
      crops.cache.clear();
      style.remove();
    },
  };
}
