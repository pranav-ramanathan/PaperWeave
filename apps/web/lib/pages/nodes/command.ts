// Pages: a command that prints a short text, drawn as the text and opened into the command (P26;
// DESIGN 2.3 and 3.2). Citations and references (cite.ts, ref.ts) are the two kinds. Each is an
// inline atom whose text is what the build printed for it, or its key, muted, where it has not.
//
// How it is drawn: one unbreakable run of text, in the paper's face, with no stretch of its own
// (the line's word spacing is not added to the space in "[1, 2]": TeX's line was not stretched
// there, and the breaker counts the atom as one box). The layout asks `width` for the size of that
// box, and it is measured from the very characters drawn, in a hidden copy of the galley, so that
// a line set on TeX's line ends is exactly as wide as TeX's.
//
// How it opens: Enter on it when selected, or a double click, puts its command in a small field
// where it sits (the same field as a formula's, mini-editor.ts). Leaving, by Enter, Tab, an arrow
// or a click elsewhere, puts the new command in place of the old as ONE contained command
// (`Bridge.atomCommand`, then `rewriteCommand`), only if it is still one citation or reference by
// itself and the text around it is read as before. It names the text it expects, so a co-author's
// concurrent change to the same command is refused and never overwritten. Either way the field
// stays open with the problem named, and what was typed is kept in it. Nothing is written while it
// is open.
import { type Bridge, type Command, type CommandResult } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';

/** What an atom shows, and where that came from. */
export type Shown = {
  text: string;
  /** `build`: printed by the build; `key`: not yet, the key stands in; `unknown`: the build or the
   * bibliography knows no such thing; `quiet`: it prints nothing. */
  how: 'build' | 'key' | 'unknown' | 'quiet';
  /** For a screen reader: what it names. */
  says: string;
};

/** One kind of atom: its node type and what it shows for its command. */
export type Kind = {
  type: 'cite' | 'ref';
  noun: 'citation' | 'reference';
  shown(src: string): Shown;
};

export type AtomEnv = {
  /** The galley's root: the hidden copy that sizes the atoms goes in it. */
  root: HTMLElement;
  nonce: string;
  bridge: Bridge;
  /** A person who may change the paper. */
  editable(): boolean;
  /** Carry out a structural edit on the server; absent where nothing can be changed. */
  run?(command: Command): Promise<CommandResult>;
  say?(message: string): void;
  /** The width of one line of LaTeX as the page sets it (monospaced). */
  source(text: string): number;
  /** Changes when the faces do: every size measured before is stale. */
  version(): number;
  /** The command at this place changed size: the text block it is in is broken again. */
  resize(pos: number): void;
  /** The view's colum width, for the hidden copy. */
  colW: number;
};

export type Atoms = {
  nodeViews: Record<
    string,
    (node: PMNode, view: EditorView, getPos: () => number | undefined) => NodeView
  >;
  plugin: Plugin;
  /** The width of an atom as drawn, by node type. */
  widths: Record<string, (node: PMNode) => number>;
  /** What an atom shows has changed (a build, the bibliography): draw them all again. */
  redraw(): void;
  destroy(): void;
};

const key = new PluginKey('pages-command-atoms');

/** Room the open field adds to its text, each side, and the field's least width. */
const PAD = 4;
const FIELD_MIN = 24;
export const MUTED = '#595959';

const CSS = `
.pw-c-probe{font:400 var(--pg-size)/var(--pg-line) var(--pages-font-body,var(--pw-font-serif)),serif;font-kerning:normal;text-indent:0}
.pw-c-probe em,.pw-c-probe i{font-style:italic}
.pw-c-probe strong{font-weight:700}
.pw-c-probe code{font-family:var(--pw-font-mono),monospace}
.pw-c{position:relative;white-space:nowrap;word-spacing:0!important;letter-spacing:0;text-indent:0}
.pw-c-key,.pw-c-unknown{color:${MUTED}}
.pw-c-quiet{display:inline-block;width:0;overflow:visible}
.pw-c-quiet::before{content:'\\00b7';color:${MUTED};position:absolute;left:0}
.pw-c.pw-open{display:inline-block;vertical-align:top;height:var(--pg-line)}
.pg-galley .pw-c.pw-open.ProseMirror-selectednode{outline:none}
.pw-c .pw-mini{box-sizing:border-box;display:block;margin:0;padding:0 ${PAD}px;border:0;border-radius:2px;resize:none;overflow:hidden;white-space:pre;text-indent:0;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;font-style:normal;word-spacing:0;height:var(--pg-line)}
.pw-c-note{position:absolute;left:0;top:calc(100% + 3px);z-index:6;width:max-content;max-width:300px;background:#fff;border:1px solid #c58b8b;border-radius:3px;padding:2px 6px;font:400 .8em/1.3 var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;text-indent:0;white-space:normal}
`;

const CHANGED =
  'That text changed before the edit arrived. Your version is kept here; press Escape again to drop it.';

/** Whether `next` is one citation or reference by itself, as the parser reads it. */
export function oneCommand(next: string): boolean {
  if (next !== next.trim() || !next) return false;
  const blocks = parse(next).blocks.filter((b) => b.body.kind !== 'ws');
  if (blocks.length !== 1) return false;
  const body = blocks[0].body;
  if (body.kind !== 'para') return false;
  const pieces = body.pieces.filter((p) => p.k !== 'ws');
  return (
    pieces.length === 1 &&
    pieces[0].k === 'atom' &&
    (pieces[0].type === 'cite' || pieces[0].type === 'ref') &&
    pieces[0].s === 0 &&
    pieces[0].e === next.length
  );
}

type OpenState = {
  mini: Mini;
  /** The command as it was when opened: what the edit must find. */
  base: string;
  note: HTMLElement;
  problem: string | null;
  changed: boolean;
  busy: boolean;
  /** Leaving was refused: Escape again drops what was typed. */
  refused: boolean;
};

export function createAtoms(env: AtomEnv, kinds: readonly Kind[]): Atoms {
  const style = document.createElement('style');
  style.nonce = env.nonce;
  style.textContent = CSS;
  document.head.append(style);

  const probe = document.createElement('div');
  probe.className = 'pg-probe pw-c-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.width = `${env.colW}px`;
  env.root.append(probe);

  const byType = new Map(kinds.map((k) => [k.type, k]));
  const live = new Set<AtomView>();
  const byDom = new WeakMap<Node, AtomView>();
  /** The command that is open (one at a time: opening another leaves the first). */
  let current: AtomView | null = null;

  // ---- sizes ---------------------------------------------------------------------------------
  const sizes = new Map<string, number>();
  let sizesFor = -1;
  /** The width of `text` as drawn, in the faces of the marks it is under. */
  const measure = (text: string, marks: readonly string[]) => {
    const v = env.version();
    if (v !== sizesFor) {
      sizes.clear();
      sizesFor = v;
    }
    const k = `${marks.join(',')}|${text}`;
    let n = sizes.get(k);
    if (n === undefined) {
      const holder = document.createElement('span');
      holder.className = 'pw-c';
      holder.textContent = text;
      let top: HTMLElement = holder;
      for (const m of marks) {
        const wrap = document.createElement(
          m === 'textbf' ? 'strong' : m === 'texttt' ? 'code' : 'em',
        );
        wrap.append(top);
        top = wrap;
      }
      probe.append(top);
      n = holder.getBoundingClientRect().width;
      top.remove();
      sizes.set(k, n);
      if (sizes.size > 2000) sizes.delete(sizes.keys().next().value!);
    }
    return n;
  };
  const marksOf = (node: PMNode) => node.marks.map((m) => m.type.name);
  const fieldWidth = (draft: string) =>
    Math.min(env.colW, Math.max(FIELD_MIN, Math.ceil(env.source(draft || ' ')) + 2 * PAD + 2));
  const width = (node: PMNode) => {
    if (current && current.node === node && current.open)
      return fieldWidth(current.open.mini.value());
    const shown = byType.get(node.type.name as Kind['type'])!.shown(node.attrs.src);
    return shown.how === 'quiet' ? 0 : measure(shown.text, marksOf(node));
  };

  // ---- the node view -------------------------------------------------------------------------
  class AtomView implements NodeView {
    dom: HTMLElement;
    node: PMNode;
    open: OpenState | null = null;
    private dead = false;
    private readonly view: EditorView;
    private readonly getPos: () => number | undefined;
    private readonly kind: Kind;

    constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
      this.view = view;
      this.getPos = getPos;
      this.node = node;
      this.kind = byType.get(node.type.name as Kind['type'])!;
      this.dom = document.createElement('span');
      byDom.set(this.dom, this);
      live.add(this);
      this.show();
    }

    /** The atom drawn: what the build printed, or its key. */
    show() {
      const src: string = this.node.attrs.src;
      const shown = this.kind.shown(src);
      const dom = this.dom;
      dom.className = `pw-c pw-${this.kind.type} pw-c-${shown.how}`;
      dom.textContent = shown.text;
      dom.title = src;
      dom.setAttribute('role', 'group');
      dom.setAttribute(
        'aria-label',
        shown.how === 'build'
          ? `${this.kind.noun} ${shown.text}: ${shown.says}`
          : shown.how === 'quiet'
            ? `${this.kind.noun}, not printed: ${shown.says}`
            : `${this.kind.noun} ${shown.says}`,
      );
    }

    update(node: PMNode) {
      if (node.type !== this.node.type) return false;
      const was = this.node;
      this.node = node;
      if (this.open) {
        // A co-author changed this very command while it is open. Nothing typed here is touched;
        // leaving will find the text changed and refuse to overwrite it.
        if (node.attrs.src !== this.open.base && !this.open.changed) {
          this.open.changed = true;
          this.say(
            'This was changed by someone else while it was open. What you type is not applied over it.',
          );
        }
        // The layout was made for the node that was; ask for it again for this one.
        if (was !== node) this.later(() => this.size());
      } else if (node.attrs.src !== was.attrs.src) this.show();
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
      if (current === this) current = null;
      this.open?.mini.destroy();
    }

    private later(f: () => void) {
      queueMicrotask(() => !this.dead && f());
    }
    /** Tell the view this atom's size changed. */
    private size() {
      const pos = this.getPos();
      if (pos !== undefined && !this.view.isDestroyed) env.resize(pos);
    }

    private say(text: string) {
      const o = this.open;
      if (!o) return;
      o.problem = text;
      o.note.textContent = text;
      o.note.hidden = !text;
      this.later(() => this.size());
    }

    /** Open into the command, with the caret at one end. */
    openAt(at: 'start' | 'end') {
      if (this.open || this.dead) return;
      const pos = this.getPos();
      if (pos === undefined) return;
      if (current && current !== this) void current.leave('blur');
      const base: string = this.node.attrs.src;
      const can = env.editable() && !!env.run;
      const mini = miniEditor({
        label: `LaTeX of ${this.kind.noun}`,
        value: base,
        multiline: false,
        readOnly: !can,
        onInput: () => this.typed(),
        onExit: (how) => void this.leave(how),
      });
      const note = document.createElement('div');
      note.className = 'pw-c-note';
      note.setAttribute('role', 'status');
      note.hidden = true;
      this.open = { mini, base, note, problem: null, changed: false, busy: false, refused: false };
      current = byDom.get(this.dom) ?? null;
      const dom = this.dom;
      dom.className = `pw-c pw-${this.kind.type} pw-open`;
      dom.replaceChildren(mini.dom, note);
      dom.removeAttribute('role');
      dom.removeAttribute('aria-label');
      dom.removeAttribute('title');
      mini.dom.style.width = `${fieldWidth(base)}px`;
      // The selection is the atom itself, so that the editor knows where the caret is.
      if (!(
        this.view.state.selection instanceof NodeSelection && this.view.state.selection.from === pos
      ))
        this.view.dispatch(
          this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)),
        );
      env.say?.(`Editing LaTeX of ${this.kind.noun}.`);
      this.size();
      mini.focus(at);
    }

    private typed() {
      const o = this.open;
      if (!o) return;
      // Typing again after a refusal: the refusal was about the text it was.
      if (o.problem !== null && !o.changed) this.say('');
      o.refused = false;
      o.mini.dom.style.width = `${fieldWidth(o.mini.value())}px`;
      this.size();
    }

    /** Leave: put what was typed in place of the command (if it changed), then draw it again. */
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
          o.refused = true;
          o.mini.stay();
          this.say(problem);
          if (how !== 'blur') o.mini.focus('end');
          return;
        }
      }
      this.close(how);
    }

    /** The new command, put in place; null when it was made, else what is wrong, in words. */
    private async commit(o: OpenState, next: string): Promise<string | null> {
      if (!env.editable() || !env.run) return null;
      const pos = this.getPos();
      if (pos === undefined) return `This ${this.kind.noun} is not in the text any more.`;
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if (this.node.attrs.src !== o.base) return CHANGED;
      if (!oneCommand(next))
        return 'This is not one citation or reference by itself: a brace that does not close, or other text with it. Fix it here, or edit it in the source.';
      const c = env.bridge.atomCommand(this.view.state, pos, next);
      if (!c) return `This ${this.kind.noun} cannot be edited here. Edit it in the source.`;
      const made = env.bridge.rewriteCommand(c, next);
      if (made === 'conflict') return CHANGED;
      if (made === 'spills')
        return 'This would change how the text around it is read. Edit it in the source.';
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
      this.open = null;
      if (current === this) current = null;
      this.show();
      this.size();
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      const { doc } = this.view.state;
      if (how === 'blur') return;
      // The caret goes beside the atom, on the side it left by, and the keyboard back to the text.
      const side = how === 'before' ? pos : pos + this.node.nodeSize;
      const sel = Selection.near(
        doc.resolve(Math.min(side, doc.content.size)),
        how === 'before' ? -1 : 1,
      );
      this.view.focus();
      this.view.dispatch(this.view.state.tr.setSelection(sel).scrollIntoView());
    }
  }

  // ---- the plugin: how an atom is opened -----------------------------------------------------
  const mine = (node: PMNode) => byType.has(node.type.name as Kind['type']);
  const plugin = new Plugin({
    key,
    props: {
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view.composing)
          return false;
        if (event.key !== 'Enter') return false;
        const sel = view.state.selection;
        if (!(sel instanceof NodeSelection) || !mine(sel.node)) return false;
        const av = byDom.get(view.nodeDOM(sel.from) as Node);
        if (!av) return false;
        event.preventDefault();
        av.openAt('end');
        return true;
      },
      handleDoubleClickOn(view, _pos, node, nodePos, event) {
        if (!mine(node) || event.button !== 0) return false;
        const av = byDom.get(view.nodeDOM(nodePos) as Node);
        if (!av || av.open) return false;
        av.openAt('end');
        return true;
      },
    },
  });

  return {
    nodeViews: Object.fromEntries(
      kinds.map((k) => [k.type, (node, view, getPos) => new AtomView(node, view, getPos)]),
    ),
    plugin,
    widths: Object.fromEntries(kinds.map((k) => [k.type, width])),
    redraw() {
      for (const a of live) if (!a.open) a.show();
    },
    destroy() {
      for (const a of [...live]) a.destroy();
      style.remove();
      probe.remove();
    },
  };
}
