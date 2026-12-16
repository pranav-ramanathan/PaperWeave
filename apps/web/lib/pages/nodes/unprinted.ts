// Pages: what TeX prints nothing for, on the page (G1-F3; DESIGN 3.2 and 3.4; pageone.ts says
// which blocks these are). Each takes no room. They stay in the document, as they are in the
// text, and are reached as DESIGN says:
//
// - a `\label` and a `% comment` on a line of its own: a small mark in the margin where it is,
//   drawn only under the pointer, with the keyboard on it, or with its block selected (a PDF has
//   no marks; the owner's decision of 9 December). It sits in the margin of a first column and in
//   the middle of the room between two others, clear of any line's text, so that a line end of
//   the column before is never under it (on two columns it was drawn over them).
//   Click it, or select the block and press Enter, or press Alt+M (the next one after the caret):
//   its LaTeX opens in a small field under it, and what is typed replaces the block's own bytes
//   when the field is left, as one contained command (`atomCommand`, as a hard block's source
//   does), refused if the text under it changed meanwhile;
// - a `% comment` inside a paragraph: no width, no mark (Alt+M reaches it);
// - a `\label{…}`, `\@` or `\/` inside a paragraph (`printsNothing`): no width, no mark; it is
//   reached in Source;
// - the preamble: the "Paper setup" strip, in the details of the page's indicator (PagesView; above
//   page 1 where the view has no bar of the frame's), which opens it in the same field;
// - the abstract's `\begin{abstract}`: the heading the build printed ("Abstract").
//
// None of them shows its LaTeX in the page, and none leaves a row in it.
import type { Bridge, Command, CommandResult } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { reveal } from '../eye';
import type { SharedNodeView } from '../feature';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import {
  hiddenInline,
  isBeginAbstract,
  isInlineComment,
  marked,
  mayBecome,
  nameOf,
  setupSummary,
  type Unprinted,
  unprintedOf,
} from '../pageone';

export type UnprintedEnv = {
  /** The view's root: the field opens in it. */
  root: HTMLElement;
  nonce: string;
  bridge: Bridge;
  editable(): boolean;
  run?(command: Command): Promise<CommandResult>;
  say?(message: string): void;
  view(): EditorView;
  /** Where the text block starts and how wide it is, from the root's left edge, in pixels. */
  x0: number;
  colW: number;
  /** How many columns, and the room between two, in pixels (where the marks go). */
  cols: number;
  colGap: number;
};

export type Unprinteds = {
  sharedNodeViews: { raw_block: SharedNodeView };
  nodeViews: { raw_inline: (node: PMNode) => NodeView };
  plugin: Plugin;
  /** The strip that says what the paper is set up as (PagesView puts it in the details). */
  strip: HTMLElement;
  /** The editor's document changed: the strip is made again. */
  changed(doc: PMNode): void;
  destroy(): void;
};

const key = new PluginKey('pages-unprinted');

const CSS = `
.pg-galley div.pw-atom.pg-nil{position:relative;height:0;overflow:visible;content-visibility:visible;text-indent:0;white-space:normal}
.pg-galley div.pg-nil.ProseMirror-selectednode .pg-mark{box-shadow:0 0 0 2px rgb(20 110 220 / 60%)}
.pg-mark{position:absolute;left:calc(-1 * var(--pg-mark-x,30px));top:calc(-0.5 * var(--pg-mark-size,18px));box-sizing:border-box;width:var(--pg-mark-size,18px);height:var(--pg-mark-size,18px);margin:0;padding:0;border:1px solid #b7c0d3;border-radius:9px;background:#f3f5fa;color:#44506f;font:600 11px/16px var(--pw-font-sans,system-ui),sans-serif;text-align:center;text-indent:0;cursor:pointer;opacity:0}
.pg-mark::before{content:attr(data-mark)}
.pg-mark:hover,.pg-mark:focus-visible,.pg-galley div.pg-nil.ProseMirror-selectednode .pg-mark{opacity:1}
.pg-mark:hover,.pg-mark:focus-visible{background:#e5ebf8;outline:2px solid rgb(20 110 220 / 60%);outline-offset:1px}
.pg-galley span.pw-atom.pg-nil-inline{display:inline-block;width:0;height:var(--pg-line);overflow:hidden;vertical-align:top;text-indent:0;white-space:nowrap;font-size:0}
.pg-galley p.pg-abs{font-size:var(--pg-abstract-size);line-height:var(--pg-abstract-line)}
.pg-galley p.pg-b.pg-abs{margin:0 var(--pg-abstract-margin);--pg-margin:var(--pg-abstract-margin);text-indent:var(--pg-abstract-indent,var(--pg-abstract-margin))}
.pg-galley p.pg-empty-box::before{content:attr(data-placeholder);color:#767676;pointer-events:none}
.pg-galley div.pw-atom.pg-abs-title{font:700 var(--pg-abstract-title-size,var(--pg-abstract-size))/var(--pg-line) var(--pages-font-body,var(--pw-font-serif)),serif;text-align:center;text-indent:0;white-space:normal;color:#111}
.pg-root:not([data-reading]) .pg-galley .pg-abs-title{translate:var(--pg-abstract-title-shift,none)}
.pg-setup{box-sizing:border-box;display:flex;gap:12px;align-items:baseline;width:fit-content;max-width:calc(100% - 2rem);margin:0 auto 12px;padding:4px 10px;border-radius:4px;border:1px solid var(--border);background:var(--secondary);color:var(--secondary-foreground);font:400 13px/1.4 var(--pw-font-sans,system-ui),sans-serif}
.pg-details .pg-setup{max-width:100%;margin:0;padding:4px 0;border:0;background:none;color:inherit}
.pg-setup[hidden]{display:none}
.pg-setup-sum{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pg-setup button{font:inherit;color:inherit;background:none;border:0;padding:0;text-decoration:underline;cursor:pointer}
.pg-note{position:absolute;z-index:8;box-sizing:border-box;padding:6px;border:1px solid #8aa3c8;border-radius:4px;background:#fff;box-shadow:0 2px 10px rgb(0 0 0 / 22%);font:400 13px/1.4 var(--pw-font-sans,system-ui),sans-serif;color:#222}
.pg-note-name{display:block;margin:0 0 4px;font-weight:600}
.pg-note .pw-mini{box-sizing:border-box;display:block;width:100%;margin:0;padding:2px 4px;border:0;border-radius:2px;resize:none;overflow:auto;white-space:pre;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 13px/1.4 var(--pw-font-mono),monospace}
.pg-note-problem{margin:4px 0 0;color:#8a1c1c}
.pg-note-problem:empty{display:none}
`;

const CHANGED =
  'That text changed before the edit arrived. Your version is kept here; press Escape again to drop it.';

/** Every block and inline comment the person can reach, in the order of the text. */
function reachable(doc: PMNode): { pos: number; node: PMNode }[] {
  const out: { pos: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      node.forEach((child, off) => {
        if (isInlineComment(child)) out.push({ pos: pos + 1 + off, node: child });
      });
      return false;
    }
    const k = unprintedOf(node);
    if (k && (marked(k) || k === 'preamble')) out.push({ pos, node });
    return false;
  });
  return out;
}

export function createUnprinted(env: UnprintedEnv): Unprinteds {
  const style = document.createElement('style');
  style.nonce = env.nonce;
  style.textContent = CSS;
  document.head.append(style);
  // Where a mark goes, left of its block: in a first column's margin, 30 px out; in a column after
  // one, in the middle of the room between them, and no wider than that room leaves clear (a mark
  // is a column's, and every column's is placed alike, so the first one's is there too).
  const size = env.cols > 1 ? Math.max(8, Math.min(18, env.colGap - 4)) : 18;
  const out = env.cols > 1 ? env.colGap / 2 + size / 2 : 30;
  env.root.style.setProperty('--pg-mark-size', `${size}px`);
  env.root.style.setProperty('--pg-mark-x', `${out}px`);

  // ---- the field ------------------------------------------------------------------------------
  type Open = {
    pos: number;
    base: string;
    kind: Unprinted | 'inline-comment';
    mini: Mini;
    box: HTMLElement;
    problem: HTMLElement;
    busy: boolean;
    refused: boolean;
  };
  let open: Open | null = null;

  const kindAt = (doc: PMNode, pos: number): Open['kind'] | null => {
    const node = doc.nodeAt(pos);
    if (!node) return null;
    if (isInlineComment(node)) return 'inline-comment';
    return unprintedOf(node);
  };

  function place(box: HTMLElement, view: EditorView, pos: number, kind: Open['kind']) {
    const rootBox = env.root.getBoundingClientRect();
    let top = 0;
    if (kind !== 'preamble') {
      const dom = view.nodeDOM(pos);
      const rect =
        dom instanceof HTMLElement
          ? dom.getBoundingClientRect()
          : (() => {
              const c = view.coordsAtPos(pos);
              return { bottom: c.bottom } as DOMRect;
            })();
      top = rect.bottom - rootBox.top + 6;
    }
    box.style.top = `${Math.max(0, top)}px`;
    box.style.left = `${env.x0}px`;
    box.style.width = `${env.colW}px`;
  }

  function leave(how: MiniExit | 'close') {
    const o = open;
    if (!o || o.busy) return;
    const next = o.mini.value();
    // A second Escape after a refusal drops what was typed.
    if (next === o.base || (how === 'escape' && o.refused)) return close(how);
    const problem = mayBecome(o.kind, next);
    if (problem) return refuse(o, problem, how);
    o.busy = true;
    void commit(o, next).then((why) => {
      o.busy = false;
      if (open !== o) return;
      if (why) return refuse(o, why, how);
      close(how);
    });
  }

  function refuse(o: Open, why: string, how: MiniExit | 'close') {
    o.problem.textContent = why;
    o.refused = true;
    o.mini.stay();
    if (how !== 'blur') o.mini.focus('end');
  }

  async function commit(o: Open, next: string): Promise<string | null> {
    const view = env.view();
    if (!env.editable() || !env.run) return null;
    const node = view.state.doc.nodeAt(o.pos);
    if (!node || node.attrs.src !== o.base) return CHANGED;
    const c = env.bridge.atomCommand(view.state, o.pos, next);
    if (!c) return 'That cannot be edited here. Edit it in the source.';
    try {
      const result = await env.run({ ...c, key: crypto.randomUUID() });
      return result === 'conflict' ? CHANGED : null;
    } catch {
      return 'That edit could not be made. Check the connection and try again.';
    }
  }

  function close(how: MiniExit | 'close') {
    const o = open;
    if (!o) return;
    open = null;
    o.mini.destroy();
    o.box.remove();
    const view = env.view();
    if (view.isDestroyed || how === 'blur') return;
    // The keyboard goes back to the text, at the block, on the side it left by.
    const { doc } = view.state;
    const at = Math.min(doc.content.size, how === 'before' ? o.pos : o.pos + 1);
    view.focus();
    view.dispatch(view.state.tr.setSelection(Selection.near(doc.resolve(at), -1)).scrollIntoView());
  }

  function focus({ mini, kind, box }: Open) {
    mini.focus('end');
    if (kind === 'preamble') reveal(box, box.getBoundingClientRect());
  }

  function openAt(pos: number) {
    const view = env.view();
    const kind = kindAt(view.state.doc, pos);
    if (!kind || view.isDestroyed) return;
    if (open) {
      if (open.pos === pos) return focus(open);
      leave('blur');
      if (open) return;
    }
    const node = view.state.doc.nodeAt(pos)!;
    const base: string = node.attrs.src;
    const box = document.createElement('div');
    box.className = 'pg-note';
    box.setAttribute('role', 'group');
    const name = kind === 'inline-comment' ? 'Source comment' : nameOf(node);
    box.setAttribute('aria-label', name);
    const title = document.createElement('span');
    title.className = 'pg-note-name';
    title.textContent = name;
    const problem = document.createElement('p');
    problem.className = 'pg-note-problem';
    problem.setAttribute('role', 'status');
    const mini = miniEditor({
      label: `LaTeX of ${name.toLowerCase()}`,
      value: base,
      multiline: kind === 'comment' || kind === 'inline-comment' || kind === 'preamble',
      readOnly: !env.editable() || !env.run,
      onInput: () => {
        problem.textContent = '';
        if (open) open.refused = false;
        fit();
      },
      onExit: (how) => leave(how),
    });
    const fit = () => {
      const rows = Math.min(14, Math.max(1, mini.value().split('\n').length));
      mini.dom.rows = rows;
      mini.dom.style.height = `${rows * 19 + 4}px`;
    };
    box.append(title, mini.dom, problem);
    env.root.append(box);
    open = { pos, base, kind, mini, box, problem, busy: false, refused: false };
    fit();
    place(box, view, pos, kind);
    env.say?.(`Editing ${name.toLowerCase()}.`);
    focus(open);
  }

  // ---- the node views -------------------------------------------------------------------------
  const MARK: Record<string, string> = { label: '#', comment: '%', bibliographystyle: 'B' };

  class UnprintedView implements NodeView {
    dom: HTMLElement;
    private button: HTMLButtonElement | null = null;
    private node: PMNode;
    private kind: Unprinted;
    private getPos: () => number | undefined;
    constructor(node: PMNode, getPos: () => number | undefined, kind: Unprinted) {
      this.node = node;
      this.getPos = getPos;
      this.kind = kind;
      this.dom = document.createElement('div');
      this.dom.className = `pw-atom pw-raw_block pg-nil`;
      this.dom.dataset.unprinted = kind;
      this.draw();
    }
    private draw() {
      if (!marked(this.kind)) return;
      if (!this.button) {
        const b = (this.button = document.createElement('button'));
        b.type = 'button';
        b.className = 'pg-mark';
        b.dataset.mark = MARK[this.kind] ?? '';
        b.addEventListener('click', (e) => {
          e.preventDefault();
          const pos = this.getPos();
          if (pos !== undefined) openAt(pos);
        });
        this.dom.append(b);
      }
      this.button.setAttribute('aria-label', `${nameOf(this.node)}. Edit`);
    }
    update(node: PMNode) {
      if (node.type !== this.node.type || unprintedOf(node) !== this.kind) return false;
      this.node = node;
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
      return (
        this.button !== null && event.target instanceof Node && this.button.contains(event.target)
      );
    }
    ignoreMutation() {
      return true;
    }
  }

  const rawBlock: SharedNodeView = (node, _view, getPos) => {
    if (isBeginAbstract(node)) return abstractTitle(node);
    const kind = unprintedOf(node);
    return kind ? new UnprintedView(node, getPos as () => number | undefined, kind) : undefined;
  };

  const abstractTitle = (first: PMNode): NodeView => {
    const dom = document.createElement('div');
    dom.className = 'pw-atom pw-raw_block pg-abs-title';
    dom.setAttribute('role', 'heading');
    dom.setAttribute('aria-level', '2');
    dom.textContent = 'Abstract';
    let node = first;
    return {
      dom,
      update(next: PMNode) {
        if (next.type !== node.type || !isBeginAbstract(next)) return false;
        node = next;
        return true;
      },
      selectNode: () => dom.classList.add('ProseMirror-selectednode'),
      deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
      ignoreMutation: () => true,
    };
  };

  const rawInline = (node: PMNode): NodeView | undefined => {
    if (!hiddenInline(node)) return undefined;
    const dom = document.createElement('span');
    dom.className = 'pw-atom pw-raw_inline pg-nil-inline';
    dom.setAttribute('aria-hidden', 'true');
    let now = node;
    return {
      dom,
      update(next: PMNode) {
        if (next.type !== now.type || !hiddenInline(next)) return false;
        now = next;
        return true;
      },
      selectNode: () => dom.classList.add('ProseMirror-selectednode'),
      deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
      ignoreMutation: () => true,
    };
  };

  // ---- the strip above page 1 -----------------------------------------------------------------
  const strip = document.createElement('section');
  strip.className = 'pg-setup';
  strip.setAttribute('role', 'region');
  strip.setAttribute('aria-label', 'Paper setup');
  strip.hidden = true;
  const sum = document.createElement('span');
  sum.className = 'pg-setup-sum';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edit setup';
  edit.addEventListener('click', () => {
    const at = reachable(env.view().state.doc).find((r) => unprintedOf(r.node) === 'preamble');
    if (at) openAt(at.pos);
  });
  strip.append(sum, edit);
  let summary = '';
  const changed = (doc: PMNode) => {
    const first = doc.firstChild;
    const pre = first && unprintedOf(first) === 'preamble' ? first : null;
    const text = pre ? setupSummary(pre.attrs.src) : '';
    if (text === summary && strip.hidden === !pre) return;
    summary = text;
    strip.hidden = !pre;
    sum.textContent = text || 'Paper setup';
  };

  // ---- keys and clicks ------------------------------------------------------------------------
  const plugin = new Plugin({
    key,
    props: {
      handleKeyDown(view, event) {
        if (view.composing || event.ctrlKey || event.metaKey || event.shiftKey) return false;
        // Alt+M: the next mark in the margin after the caret, round to the first.
        if (event.altKey && (event.code === 'KeyM' || event.key.toLowerCase() === 'm')) {
          const list = reachable(view.state.doc);
          if (!list.length) return false;
          const at = view.state.selection.from;
          const next =
            list.find((r) => r.pos >= at && !(r.pos === at && open?.pos === at)) ?? list[0]!;
          event.preventDefault();
          openAt(next.pos);
          return true;
        }
        if (event.altKey || event.key !== 'Enter') return false;
        const sel = view.state.selection;
        if (!(sel instanceof NodeSelection)) return false;
        const k = unprintedOf(sel.node);
        if (!k || !(marked(k) || k === 'preamble')) return false;
        event.preventDefault();
        openAt(sel.from);
        return true;
      },
    },
  });

  return {
    sharedNodeViews: { raw_block: rawBlock },
    nodeViews: { raw_inline: rawInline as (node: PMNode) => NodeView },
    plugin,
    strip,
    changed,
    destroy() {
      if (open) {
        open.mini.destroy();
        open.box.remove();
        open = null;
      }
      strip.remove();
      style.remove();
    },
  };
}
