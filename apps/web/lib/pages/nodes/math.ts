// Pages: maths in place (P25; DESIGN 2.3 and 3.2). A formula is drawn by KaTeX (with its MathML for
// screen readers, the paper's macros, and the build's equation numbers) and opens into its LaTeX
// where it sits: a click, Enter on it, or an arrow into it. Inline, a small rendering floats above;
// a display keeps its rendering under its source. Leaving (Escape, Tab, an arrow past either end,
// a click elsewhere) draws it again.
//
// What is written, and when: nothing while it is open. Leaving puts the new LaTeX in place of the
// old as ONE contained command (`Bridge.atomCommand`, then `rewriteCommand`: the very contract of
// the visual view's `editMath`). It names the text it expects, so a co-author's concurrent change
// to the same formula is refused ("That text changed before the edit arrived") and never
// overwritten; it is refused too if the new text would change how the text around it is read.
// Either way the field stays open with the problem named, and what was typed is kept in it.
//
// The field holds what is inside the formula's delimiters (`$ … $`, `$$ … $$`, `\( … \)`,
// `\[ … \]`): they are not shown and cannot be deleted (G1-F19). Never written: a draft the
// box marks invalid (a brace that does not close, a `$` inside a `$` formula, an unclosed `$`,
// nothing at all): leaving it is refused and the draft is held, with the reason. A formula KaTeX
// cannot draw is only warned of: it may compile in the PDF, and is saved.
//
// With a co-author (G1-F9): while nothing has been typed in the open field, it follows their
// changes to the formula as they arrive. Once something has been typed, their change is named in
// the field, and leaving is refused as above. A refused edit is held (held.ts): the field says
// "Not saved", the status line says "1 edit not saved" and offers Use mine, Use theirs and Open in
// Source, and if the field goes before the person chooses, the edit is kept in memory there.
// Under the field a callout draws the person's version and theirs side by side, with the same
// buttons (Use mine is disabled, with the reason, for a draft that is invalid; Fix it here goes
// back to the field). The page's chip, and Pages drawn again after a trip to Source, reopen it.
//
// Once the keyboard has left a formula, no key goes back into it (G1-F25). A formula left (a
// click elsewhere) with an edit that is refused is parked: it is drawn as the paper has it, in
// the text as it is saved, and the draft is kept beside it, in the callout under it, with no
// field on the page for a key to go into. The editor's selection is the formula only while its
// field has the keyboard: a formula opened again by the page itself (its line broken again while
// the person types elsewhere) once took the selection with it, and the next key replaced the
// formula with what was typed. Fix it here, the chip, a click on the formula or an arrow into it
// bring the field back with the draft.
//
// How it sits in the layout: the layout (view.ts) asks `width` (inline) and `height` (display) for
// the size of a formula as drawn, and the formula tells the view when its size changes (opened,
// typed in, left) so that the paragraph is broken again. The size of a closed formula is measured
// from KaTeX's own output in a hidden copy of the galley.
import {
  type Bridge,
  type Command,
  type CommandResult,
  formulaText,
  fromSrc,
} from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import * as Y from 'yjs';
import { TooLong } from '../../mathlimit';
import { numbers, onNumbers } from '../../numbers';
import { renderMath } from '../../visual';
import type { Held, HeldEdits } from '../held';
import { type Mini, miniEditor, type MiniExit } from '../mini-editor';
import { readScreen } from '../selection';
import { NEAR_MARGIN } from './hard';
import { countedOf } from '../counted';
import { numberAt, type Numbered } from '../numbers';

export type MathPiece = { readonly kind: 'math' };

/** What the formulas need of the view that holds them. */
export type MathEnv = {
  /** The galley's root: the hidden copy that sizes formulas goes in it. */
  root: HTMLElement;
  nonce: string;
  bridge: Bridge;
  /** The file's shared text. */
  ytext: Y.Text;
  /** A person who may change the paper. */
  editable(): boolean;
  /** Carry out a structural edit on the server; absent where nothing can be changed. */
  run?(command: Command): Promise<CommandResult>;
  macros?(): Record<string, string> | undefined;
  say?(message: string): void;
  /** Where an edit that is refused is held until the person chooses (held.ts). */
  held?: HeldEdits;
  /** The width of one line of LaTeX as the page sets it (monospaced). */
  source(text: string): number;
  /** The paper's body line height and column width, in pixels. */
  lineH: number;
  colW: number;
  /** Changes when the faces do: every size measured before is stale. */
  version(): number;
  /** The formula at this place changed size: the text block it is in is broken again. */
  resize(pos: number): void;
  /**
   * A formula was left by a click outside the text (the toolbar) and is closed or parked now:
   * `pos` is just after it, where what the toolbar inserts goes (G1-F25).
   */
  left?(pos: number): void;
  /**
   * Whether the arrows pass over the block atom at `pos`: it prints nothing, or is drawn as part
   * of something else (a theorem's `\end` line, P32). A formula left that way does not put the
   * caret on it.
   */
  passed?(node: PMNode, pos: number): boolean;
};

export type Maths = {
  nodeViews: Record<
    'math_inline' | 'math_block',
    (node: PMNode, view: EditorView, getPos: () => number | undefined) => NodeView
  >;
  plugin: Plugin;
  /** An inline formula's width, as drawn or as open (`scale`: its text block's size over the body's). */
  width(node: PMNode, scale?: number): number;
  /** A display formula's height, as drawn or as open. */
  height(node: PMNode): number;
  /**
   * Measure, in one pass, the display formulas whose heights are not known yet: each measured
   * alone costs the page a style and layout of its own (`height` would then find them known).
   */
  measureAll(nodes: readonly PMNode[]): void;
  begin(doc: PMNode, mapping?: Mapping): void;
  /** Room, in pixels, the open formula's callout takes after the paragraph `node` it is in. */
  glueAfter(node: PMNode): number;
  /** Whether a display formula's height is known for the faces there are now. */
  measured(node: PMNode): boolean;
  /** Whether a formula's LaTeX was last drawn as its LaTeX: the renderer could not draw it. */
  raw(src: string): boolean;
  /** A formula as it is named when a key selects or deletes it (erase.ts): its LaTeX, cut short. */
  named(node: PMNode): string;
  destroy(): void;
};

const key = new PluginKey('pages-math');

/** The delimiters a formula is written in, longest first. */
const DELIMS: readonly (readonly [string, string])[] = [
  ['$$', '$$'],
  ['$', '$'],
  ['\\(', '\\)'],
  ['\\[', '\\]'],
];

/**
 * A formula's LaTeX as the box holds it: what is inside its delimiters, and the delimiters, which
 * the box does not show and the person cannot delete. A formula with none (`\begin{equation}`) is
 * all inside.
 */
export function delimited(src: string): { open: string; inside: string; close: string } {
  for (const [open, close] of DELIMS) {
    if (src.length < open.length + close.length) continue;
    if (!src.startsWith(open) || !src.endsWith(close)) continue;
    // `\$` at the end is a dollar sign, not the end of the formula.
    if (close === '$' && src.endsWith('\\$') && !src.endsWith('\\\\$')) continue;
    return { open, inside: src.slice(open.length, src.length - close.length), close };
  }
  return { open: '', inside: src, close: '' };
}

/**
 * Why a draft (with its delimiters) must not be written, in words, or null: only definite
 * structural faults. What KaTeX cannot draw is not one (it knows part of LaTeX).
 */
export function invalidWhy(draft: string): string | null {
  const why = (what: string) => `Your version isn't valid LaTeX: ${what}`;
  const { open, inside } = delimited(draft);
  if (!open) {
    if (draft.startsWith('$')) return why('an unclosed $');
    if (draft.startsWith('\\(')) return why('an unclosed \\(');
    if (draft.startsWith('\\[')) return why('an unclosed \\[');
  }
  if (inside.trim() === '') return why('nothing between the delimiters');
  if (open.startsWith('$') && inside.replace(/\\./gs, '').includes('$'))
    return why('a $ inside it would end the formula early');
  if (!formulaText(draft)) return why('a brace that does not close, or a blank line');
  return null;
}

/** Room the open field adds to its text, each side, and the field's least width. */
const PAD = 4;
const FIELD_MIN = 24;

const CSS = `
.pw-m-probe{font:400 var(--pg-size)/var(--pg-line) var(--pages-font-body,var(--pw-font-serif)),serif;font-kerning:normal;text-indent:0}
.pw-m{position:relative;color:#111}
/* At the size of the text around it, as TeX sets maths (G1-F27): KaTeX's own 1.21em is for a web
   page's body face beside Computer Modern; the page's text is TeX's face at TeX's size. In the
   abstract (set small) it is the abstract's size. */
/* And unhinted: KaTeX's faces are hinted, and where the browser hints glyphs they are set at a
   whole pixel size with each advance rounded, not at TeX's size. */
.pw-m .katex{font-size:1em;text-rendering:geometricPrecision}
.pw-m-i{display:inline-block;height:var(--pg-line);line-height:var(--pg-line);vertical-align:top;white-space:nowrap;text-indent:0}
.pg-abs .pw-m-i{height:var(--pg-abstract-line,var(--pg-line));line-height:var(--pg-abstract-line,var(--pg-line))}
/* Reading layout: the text's own lines, of the window's width; a formula sits on their baseline. */
.pg-root[data-reading] .pw-m-i{height:auto;line-height:inherit;vertical-align:baseline}
.pw-m-d{display:flex;align-items:center;justify-content:center;overflow:clip;text-align:center;text-indent:0;white-space:normal}
/* Not the app's scrolling display (text.css): Chromium makes a scroller a Tab stop, and Tab from
   the text stopped on this box, which has no name and takes no keys. The block clips it. */
.pw-m-d .katex-display{margin:0;width:100%;overflow:visible}
.pw-m .katex-mathml{top:50%;left:50%}
.pw-m.pw-raw{font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;color:#555;white-space:pre}
.pw-m.pw-stale .katex .katex-tag{color:#555;font-style:italic}
.pg-galley .pw-m.ProseMirror-selectednode{outline:2px solid rgb(20 110 220 / 60%);outline-offset:1px}
.pg-galley .pw-m.pw-open.ProseMirror-selectednode{outline:none}
.pw-m .pw-mini{box-sizing:border-box;display:block;margin:0;padding:0 ${PAD}px;border:0;border-radius:2px;resize:none;overflow:hidden;white-space:pre;text-indent:0;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;font-style:normal;word-spacing:0}
.pw-m-i .pw-mini{height:var(--pg-line)}
.pw-m-d.pw-open{display:block}
/* A block's own box clips what floats above its first line; off while a formula in it is open. */
.pg-b:has(.pw-open){content-visibility:visible}
.pw-m-d .pw-mini{width:100%;overflow-x:auto;overflow-y:hidden}
.pw-m-pre{color:#111;text-indent:0;line-height:normal;pointer-events:none}
.pw-m-i .pw-m-pre{position:absolute;left:0;bottom:calc(100% + 3px);z-index:6;background:#fff;border:1px solid #8aa3c8;border-radius:3px;box-shadow:0 2px 8px rgb(0 0 0 / 22%);padding:2px 8px;white-space:nowrap}
.pw-m-d .pw-m-pre{display:flex;align-items:center;justify-content:center;overflow:clip}
.pw-m-d .pw-m-pre .katex-display{margin:0}
.pw-m-pre,.pw-m-note{word-spacing:normal;letter-spacing:normal}
.pw-m-note{font:400 .8em/1.3 var(--pw-font-sans,system-ui),sans-serif;color:#8a1c1c;text-indent:0;white-space:normal;overflow-wrap:anywhere}
.pw-m-i .pw-m-note{position:absolute;left:0;top:calc(100% + 3px);z-index:6;box-sizing:border-box;width:max-content;max-width:min(300px,var(--pw-m-room,300px));background:#fff;border:1px solid #c58b8b;border-radius:3px;padding:2px 6px}
.pw-m-d .pw-m-note{display:block;overflow:clip;padding:0 ${PAD}px}
.pw-m.pw-held .pw-mini{background:#fdf0ef;box-shadow:0 0 0 1.5px #b3261e}
.pw-m .pw-mini[hidden],.pw-m-still[hidden]{display:none}
.pw-m-still{border-radius:2px;box-shadow:0 0 0 1.5px #b3261e;cursor:pointer}
.pw-m-still.pw-raw{font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;color:#555;white-space:pre}
.pw-m-d .pw-m-still{display:flex;align-items:center;justify-content:center;overflow:clip}
.pw-m-lead{margin:0}
.pw-m-lead:empty{display:none}
.pw-m-i .pw-m-note.pw-m-wide{width:min(34rem,var(--pw-m-room,34rem));max-width:none;border-color:#b26a00;background:#fffaf0;color:#3d2a00}
.pw-m-d .pw-m-note.pw-m-wide{background:#fffaf0;color:#3d2a00}
.pw-m-callout{display:grid;gap:6px;margin-top:4px;color:#3d2a00;text-indent:0;white-space:normal}
.pw-m-sides{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:6px}
.pw-m-side{min-width:0;box-sizing:border-box;padding:3px 6px;border:1px solid #d9b46a;border-radius:3px;background:#fff}
.pw-m-side b{display:block;font-weight:650}
.pw-m-side .pw-m-draw{display:block;overflow:auto hidden;max-height:6em;padding:2px 0;color:#111;font-size:1rem;line-height:normal}
.pw-m-side code{display:block;font:400 .85em/1.3 var(--pw-font-mono),monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:#14325c}
.pw-m-acts{display:flex;flex-wrap:wrap;gap:4px 6px}
.pw-m-acts button{min-height:24px;padding:0 8px;border:1px solid #8a4b00;border-radius:4px;background:#fff;color:#3d2a00;font:inherit;cursor:pointer}
.pw-m-acts button:hover{background:#fdecc8}
.pw-m-acts button[aria-disabled='true']{opacity:.6;cursor:not-allowed;background:#f4efe6}
.pw-m-why{margin:0;color:#7a1a14}
`;

type OpenState = {
  mini: Mini;
  /** The formula's LaTeX as it was when opened: what the command must find. */
  base: string;
  /** The delimiters the field does not show: the draft is `open + mini.value() + close`. */
  open: string;
  close: string;
  preview: HTMLElement;
  /** The note under the field: `lead` says what is wrong, `callout` offers the choice. */
  note: HTMLElement;
  lead: HTMLElement;
  callout: HTMLElement | null;
  /** What the callout was drawn for: it is drawn again only when this changes. */
  calloutFor: string;
  /** The text's state when the field was opened (who changed it since is told). */
  since: Uint8Array | null;
  /** Why the leaving was refused, if it was: the note shows it. */
  problem: string | null;
  /** Why the draft cannot be drawn, if it cannot. */
  error: string | null;
  /** The text under it changed (a co-author) after it was opened. */
  changed: boolean;
  /** Leaving is being carried out. */
  busy: boolean;
  /** Leaving was refused: Escape again drops what was typed. */
  refused: boolean;
  /** The last refusal was a conflict: a co-author changed the same text first. */
  conflict: boolean;
  /** The formula's draft (with its delimiters) as the preview last drew it. */
  drawn: string;
  /** Where the formula's text was when it was opened, for a held edit (held.ts). */
  from: Y.RelativePosition | null;
  to: Y.RelativePosition | null;
  /** Rows the note under a display takes (it wraps). */
  noteRows: number;
  /** Rows of the page an inline formula's callout takes after its paragraph (`glueAfter`). */
  reserved: number;
  /**
   * Left with an edit that was refused (G1-F25): the field is off the page, the formula is drawn
   * as the paper has it (`still`), and the draft is kept in the callout until the person chooses.
   */
  parked: boolean;
  /** The formula as the paper has it, drawn where the field was while it is parked. */
  still: HTMLElement;
  /** The LaTeX `still` was drawn for. */
  stillFor: string | null;
  /** A button of the callout is being pressed: the field losing the keyboard to it is not left. */
  pressed: boolean;
};

/**
 * The room a measured display is given: whole body lines, never less than the box KaTeX drew
 * (what is under it starts below it).
 */
export const reservedRows = (measured: number, lineH: number) =>
  Math.max(1, Math.ceil(measured / lineH));

/**
 * Sizes measured from KaTeX's own output, by what was measured. They are of the faces there were
 * when they were measured: once the faces change (`version`), every size is measured again, so
 * that a display measured before its fonts arrived is not the room it keeps.
 */
export function sizeCache(version: () => number, limit = 2000) {
  const sizes = new Map<string, number>();
  let sizesFor = -1;
  /** Forget every size once the faces have changed. */
  const fresh = () => {
    const v = version();
    if (v !== sizesFor) {
      sizes.clear();
      sizesFor = v;
    }
  };
  const put = (k: string, n: number) => {
    sizes.set(k, n);
    if (sizes.size > limit) sizes.delete(sizes.keys().next().value!);
  };
  const sized = (kind: 'w' | 'h', src: string, make: () => number) => {
    fresh();
    const k = `${kind}|${src}`;
    let n = sizes.get(k);
    if (n === undefined) {
      n = make();
      put(k, n);
    }
    return n;
  };
  return Object.assign(sized, {
    /** Whether a size is known for the faces there are now. */
    has(kind: 'w' | 'h', src: string) {
      fresh();
      return sizes.has(`${kind}|${src}`);
    },
    /** A size measured elsewhere (several at once), kept as if `sized` had measured it. */
    set(kind: 'w' | 'h', src: string, n: number) {
      fresh();
      put(`${kind}|${src}`, n);
    },
  });
}

/** The whole draft of an open formula, with the delimiters the box does not show. */
const draftOf = (o: { open: string; close: string; mini: Mini }) =>
  o.open + o.mini.value() + o.close;
const delimitersOf = (src: string) => {
  const { open, close } = delimited(src);
  return { open, close };
};

export function createMaths(env: MathEnv): Maths {
  const style = document.createElement('style');
  style.nonce = env.nonce;
  style.textContent = CSS;
  document.head.append(style);

  const probe = document.createElement('div');
  probe.className = 'pg-probe pw-m-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.style.width = `${env.colW}px`;
  env.root.append(probe);

  const live = new Set<MathView>();
  const byDom = new WeakMap<Node, MathView>();
  /** The formula whose field has the keyboard (one at a time: opening another leaves the first). */
  let current: MathView | null = null;
  let handoff: TextSelection | null = null;
  const clearHandoff = () => {
    handoff = null;
  };
  /** Every formula with a field or a parked draft: the one that is open, and those parked. */
  const opened = new Set<MathView>();
  const calloutRoom = new Map<PMNode, number>();
  const openFor = (node: PMNode) => {
    for (const mv of opened) if (mv.node === node && mv.open) return mv.open;
    return null;
  };

  // The chip on the page, and the edit held for a formula Pages has drawn again, open it.
  const detachHeld = env.held?.attach((h) => {
    const at = env.held!.placeOf(h.key)?.a;
    if (at == null) return false;
    for (const mv of live) {
      if (mv.index() !== at) continue;
      mv.adopt(h, true);
      return true;
    }
    return false;
  });

  /** What each formula's LaTeX was last drawn as (the status asks: G1-F7). */
  const drawnAs = new Map<string, 'ok' | 'raw'>();
  /** A formula's LaTeX, ready for the renderer and for measuring: drawn once into `into`. */
  const draw = (
    into: HTMLElement,
    src: string,
    numberOf?: (label: string) => string | undefined,
  ): 'ok' | 'raw' => {
    const how = drawOnce(into, src, numberOf);
    // Formulas being typed are drawn at each key: the record is let go of now and then.
    if (drawnAs.size > 5000) drawnAs.clear();
    drawnAs.set(src, how);
    return how;
  };
  const drawOnce = (
    into: HTMLElement,
    src: string,
    numberOf?: (label: string) => string | undefined,
  ): 'ok' | 'raw' => {
    into.classList.remove('pw-raw');
    try {
      try {
        renderMath(into, src, { macros: env.macros?.(), numberOf });
      } catch (err) {
        // Too long to try is too long either way.
        if (err instanceof TooLong || !numberOf) throw err;
        renderMath(into, src, { macros: env.macros?.() });
      }
      return 'ok';
    } catch {
      // Something the in-browser renderer does not know: its LaTeX, as it is.
      into.textContent = src;
      into.classList.add('pw-raw');
      return 'raw';
    }
  };

  // ---- sizes ---------------------------------------------------------------------------------
  const sized = sizeCache(env.version);
  /**
   * KaTeX's own boxes for LaTeX strings, measured where the galley's type is: all drawn first,
   * then all read, so that the page is laid out once for all of them.
   */
  const measureMany = (srcs: readonly string[], display: boolean) => {
    const drawn = srcs.map((src) => {
      const holder = document.createElement(display ? 'div' : 'span');
      holder.className = display ? 'pw-m pw-m-d' : 'pw-m pw-m-i';
      holder.style.height = 'auto';
      probe.append(holder);
      return { holder, how: draw(holder, src) };
    });
    const boxes = drawn.map(({ holder, how }) => {
      const box = (display ? (holder.firstElementChild ?? holder) : holder).getBoundingClientRect();
      return { w: box.width, h: box.height, how };
    });
    for (const { holder } of drawn) holder.remove();
    return boxes;
  };
  const measure = (src: string, display: boolean) => measureMany([src], display)[0]!;
  /** A display's height from its measured box: a line of its LaTeX a row where it cannot be drawn. */
  const displayH = (src: string, m: ReturnType<typeof measure>) =>
    m.how === 'raw' ? src.split('\n').length * env.lineH : m.h;
  const widest = (text: string) => Math.max(...text.split('\n').map((l) => env.source(l || ' ')));
  /** The width of the open field for a draft. */
  const fieldWidth = (draft: string) =>
    Math.min(env.colW, Math.max(FIELD_MIN, Math.ceil(widest(draft)) + 2 * PAD + 2));
  /** Lines of a display's open field, and the room under them for the rendering or the note. */
  const openRows = (draft: string) => draft.split('\n').length;
  const previewRows = (draft: string) =>
    reservedRows(
      sized('h', draft, () => measure(draft, true).h),
      env.lineH,
    );

  /**
   * An inline formula's width: the open field's, or the formula's as drawn in a text block whose
   * size is `scale` of the body's (the abstract's, smaller: G1-F27). It is measured at the body's
   * size; KaTeX sets it in ems of the text around it, so it is that much narrower there. A formula
   * drawn as its LaTeX is in the source's face, whose size is its own. A parked formula is drawn
   * as the paper has it: as wide as one that is closed.
   */
  const width = (node: PMNode, scale = 1) => {
    const o = openFor(node);
    if (o && !o.parked) return fieldWidth(o.mini.value());
    const src: string = node.attrs.src;
    const w = sized('w', src, () => {
      const m = measure(src, false);
      return m.how === 'raw' ? env.source(src) : m.w;
    });
    return Math.ceil(drawnAs.get(src) === 'raw' ? w : w * scale);
  };
  const height = (node: PMNode) => {
    const src: string = node.attrs.src;
    const o = openFor(node);
    if (o && !o.parked) {
      // Under the source: its rendering, or a line for what is wrong with it.
      const below =
        o.error === null && o.problem === null && !o.callout ? previewRows(draftOf(o)) : o.noteRows;
      return (openRows(o.mini.value()) + below) * env.lineH;
    }
    const rows = reservedRows(
      sized('h', src, () => displayH(src, measure(src, true))),
      env.lineH,
    );
    // Parked: the display as the paper has it, and the callout under it.
    return (rows + (o ? o.noteRows : 0)) * env.lineH;
  };

  const measureAll = (nodes: readonly PMNode[]) => {
    const srcs = [
      ...new Set(
        nodes
          .filter((n) => n.type.name === 'math_block' && !(openFor(n) && !openFor(n)!.parked))
          .map((n) => n.attrs.src as string)
          .filter((src) => !sized.has('h', src)),
      ),
    ];
    if (srcs.length < 2) return;
    measureMany(srcs, true).forEach((m, i) => sized.set('h', srcs[i]!, displayH(srcs[i]!, m)));
  };

  // ---- numbers -------------------------------------------------------------------------------
  const FILE = 'main.tex';
  // Counted with the heading numbers, once for each text (counted.ts).
  const numbered = () => countedOf(env.ytext, FILE, numbers().labels);

  // ---- the formula's node view ---------------------------------------------------------------
  // A formula is drawn once it comes near the screen (as a hard block's picture is, hard.ts):
  // drawing every formula of a long paper in KaTeX when Pages opens was a good part of the task
  // it opens in. Its size is measured apart (above), so the layout does not wait for the drawing.
  const nearby = new IntersectionObserver(
    (seen) => {
      for (const entry of seen) {
        if (!entry.isIntersecting) continue;
        nearby.unobserve(entry.target);
        byDom.get(entry.target)?.seen();
      }
    },
    { rootMargin: NEAR_MARGIN, scrollMargin: NEAR_MARGIN } as IntersectionObserverInit,
  );
  // A display drawn in the reading layout is fitted to its column (`fitColumn`) whenever its box
  // changes size: the column changes, or it is drawn (again), which sets its height.
  const columns =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((boxes) => {
          for (const box of boxes) byDom.get(box.target)?.fitColumn();
        });
  class MathView implements NodeView {
    dom: HTMLElement;
    node: PMNode;
    open: OpenState | null = null;
    private dead = false;
    private readonly display: boolean;
    private offNumbers: (() => void) | null = null;
    /** Near the screen once: drawn from then on. */
    private near = false;

    private readonly view: EditorView;
    readonly getPos: () => number | undefined;

    constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
      this.view = view;
      this.getPos = getPos;
      this.node = node;
      this.display = node.type.name === 'math_block';
      this.dom = document.createElement(this.display ? 'div' : 'span');
      byDom.set(this.dom, this);
      live.add(this);
      this.dom.className = `pw-m ${this.display ? 'pw-m-d' : 'pw-m-i'}`;
      this.dom.setAttribute('role', 'group');
      this.dom.setAttribute('aria-label', this.display ? 'equation' : 'formula');
      nearby.observe(this.dom);
      if (this.display) columns?.observe(this.dom);
      if (this.display) this.offNumbers = onNumbers(() => this.open || this.show());
    }

    /** It came near the screen: drawn, now and whenever it changes. */
    seen() {
      if (this.near || this.dead) return;
      this.near = true;
      if (!this.open) this.show();
      // Pages drawn again with an edit held for this very formula (a trip to Source and back):
      // it is open again with the draft, as it was.
      const mine = this.strandedHere();
      if (mine && !this.open) this.adopt(mine, false);
    }

    isDisplay() {
      return this.display;
    }

    /** Where this formula's LaTeX starts in the shared text, or null. */
    index(): number | null {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return null;
      const c = env.bridge.atomCommand(this.view.state, pos, this.node.attrs.src);
      const from = c && Y.createAbsolutePositionFromRelativePosition(c.from, env.ytext.doc!)?.index;
      return from ?? null;
    }

    /** The held edit that no field shows and that is for this formula, if there is one. */
    private strandedHere(): Held | null {
      const list = env.held?.stranded();
      if (!list?.length) return null;
      const at = this.index();
      if (at === null) return null;
      return list.find((h) => env.held!.placeOf(h.key)?.a === at) ?? null;
    }

    /**
     * Open with a held edit's draft (the edit no field showed): the field, the draft in it, and
     * the callout under it, as they were when the edit was held.
     */
    adopt(h: Held, focus: boolean) {
      if (this.dead || !env.held) return;
      if (this.open) return void (focus && this.fix());
      this.openAt('end', focus, h);
      if (focus && !this.dead && this.open)
        this.dom.scrollIntoView({ block: 'center', inline: 'nearest' });
    }

    /** The formula drawn (once it has been near the screen). */
    private show() {
      if (!this.near) return;
      const src: string = this.node.attrs.src;
      const dom = this.dom;
      // Only the formula's own classes: the editor puts its decorations' classes on this same
      // element (a display's `pg-b s<k>`, which place its box on the page), and sets them again
      // only when they change. Writing `className` here dropped them for good: the display was
      // then drawn at the galley's corner, over what is there, and its room left empty. It is
      // drawn after them more often than not: once near the screen, and again when the build's
      // numbers arrive.
      dom.classList.remove('pw-open');
      dom.classList.add('pw-m', this.display ? 'pw-m-d' : 'pw-m-i');
      dom.replaceChildren();
      dom.removeAttribute('title');
      const how = this.drawSaved(dom);
      // Read through KaTeX's MathML: a group named "formula" (an equation, for a numbered display).
      dom.setAttribute('role', 'group');
      dom.setAttribute('aria-label', this.display ? 'equation' : 'formula');
      if (how === 'raw') dom.title = src;
    }

    /**
     * In the reading layout (a narrow window, or 400% zoom), a display wider than its column is
     * drawn smaller, to the column's width, as a picture of the PDF is there (hardview.ts): never
     * cut off, and nothing beside it to scroll to that the keyboard could not reach (WCAG 1.4.10,
     * 2.1.1). On the page it is drawn at the PDF's size, as before.
     */
    fitColumn() {
      if (!this.display || this.open || this.dead) return;
      const box = this.dom.querySelector<HTMLElement>(':scope > .katex-display');
      const formula = box?.firstElementChild as HTMLElement | null | undefined;
      if (!box || !formula) return;
      formula.style.zoom = '';
      if (!this.dom.closest('[data-reading]') || !box.clientWidth) return;
      // Twice at most: once by the ratio, once more for what rounding to pixels left over.
      for (let i = 0; i < 2 && box.scrollWidth > box.clientWidth; i++) {
        const zoom = (Number(formula.style.zoom) || 1) * (box.clientWidth / box.scrollWidth);
        formula.style.zoom = String(Math.floor(zoom * 1000) / 1000);
      }
    }

    /** The formula as the paper has it, with its number, drawn into `into`. */
    private drawSaved(into: HTMLElement): 'ok' | 'raw' {
      const src: string = this.node.attrs.src;
      let numberOf: ((label: string) => string | undefined) | undefined;
      let text = src;
      if (this.display) {
        const n = numbers();
        const counts = numbered();
        // The number each label will have (counted from the text as it is), else the build's.
        numberOf = (label) => counts.labels[label] ?? n.labels[label]?.number;
        // An `equation` with no label is numbered all the same.
        let own: string | null = null;
        try {
          own = this.numberOfEquation(src, counts);
        } catch {
          // Not numbered here rather than not drawn.
        }
        if (own && /^\s*\\begin\{equation\}/.test(src) && !src.includes('\\label{')) {
          text = src.replace(/\\end\{equation\}\s*$/, '\\label{pw-own}$&');
          const base = numberOf;
          numberOf = (label) => (label === 'pw-own' ? own : base(label));
        }
        this.dom.classList.toggle('pw-stale', n.known && n.stale);
      }
      const how = draw(into, text, numberOf);
      if (text !== src) {
        // The label that carries an unlabelled equation's number is this file's own: where the
        // formula is shown as its LaTeX, it is the paper's LaTeX, which has no such label
        // (G1-F25: a tester read `\label{pw-own}` on the page). And what the status asks about
        // (`raw`) is the paper's LaTeX too.
        if (how === 'raw') into.textContent = src;
        drawnAs.set(src, how);
      }
      return how;
    }

    private numberOfEquation(src: string, counts: Numbered): string | null {
      const pos = this.getPos();
      if (pos === undefined) return null;
      const c = env.bridge.atomCommand(this.view.state, pos, src);
      const from = c && Y.createAbsolutePositionFromRelativePosition(c.from, env.ytext.doc!)?.index;
      if (from == null) return null;
      const item = counts.items.find(
        (i) => i.kind === 'equation' && i.file === FILE && i.at >= from && i.at < from + src.length,
      );
      return item ? numberAt(counts, FILE, item.at) : null;
    }

    /** Draw the numbers again (the text moved on). */
    refresh() {
      if (!this.display) return;
      if (!this.open) return this.show();
      if (!this.open.parked) return;
      this.open.stillFor = null;
      this.fit();
    }

    update(node: PMNode) {
      if (node.type !== this.node.type) return false;
      const was = this.node;
      this.node = node;
      const o = this.open;
      const src: string = node.attrs.src;
      if (o) {
        // A co-author changed this very formula while it is open (not this person's own edit on
        // its way in, while leaving).
        if (src !== was.attrs.src && src !== o.base && !o.busy) {
          if (draftOf(o) === o.base || draftOf(o) === src) {
            // Nothing typed here (or what they wrote is what was typed): the field follows them.
            o.base = src;
            Object.assign(o, delimitersOf(src));
            o.mini.set(delimited(src).inside);
            this.fit();
          } else {
            // Typed here: nothing typed is touched, and leaving will find the text changed and
            // refuse to overwrite it.
            o.changed = true;
            o.conflict = true;
            this.hold(o, draftOf(o), true, true);
            this.note(
              `${o.refused ? 'Not saved. ' : ''}This formula was changed by someone else while it was open, to ${delimited(src).inside}. What you type is not applied over it.`,
            );
          }
        }
        // Parked: what is drawn is the paper's, which may just have changed.
        if (o.parked && src !== was.attrs.src) this.fit();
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
      const o = this.open;
      if (!o || !(event.target instanceof Node)) return false;
      // Parked: only the callout is this view's own; a press on the formula is the editor's,
      // which opens it again (`pressOpens`).
      return (o.parked ? o.note : this.dom).contains(event.target);
    }
    ignoreMutation() {
      return true;
    }
    destroy() {
      // A field going with something typed in it that is not in the paper (Pages closed, the
      // formula redrawn or deleted): the edit is kept in memory, and said not to be saved.
      // (Not while it is being left: that settles it, `leave` below.)
      const o = this.open;
      if (o && !o.busy && draftOf(o) !== o.base)
        this.hold(o, draftOf(o), o.changed || o.conflict, false);
      this.dead = true;
      nearby.unobserve(this.dom);
      columns?.unobserve(this.dom);
      live.delete(this);
      this.offNumbers?.();
      if (current === this) current = null;
      opened.delete(this);
      this.open?.mini.destroy();
    }

    private later(f: () => void) {
      queueMicrotask(() => !this.dead && f());
    }
    /** Tell the view this formula's size changed. */
    private size() {
      const pos = this.getPos();
      if (pos !== undefined && !this.view.isDestroyed) env.resize(pos);
    }

    /** Open into LaTeX, with the caret at one end (and the keyboard in the field, unless not). */
    openAt(at: 'start' | 'end', focus = true, held?: Held) {
      if (this.dead) return;
      // Parked: the field again, with the draft that was kept.
      if (this.open) return void (this.open.parked && focus && this.fix(at));
      const pos = this.getPos();
      if (pos === undefined) return;
      const base: string = this.node.attrs.src;
      const can = env.editable() && !!env.run;
      const parts = delimited(base);
      const mini = miniEditor({
        label: 'LaTeX of formula',
        value: parts.inside,
        multiline: this.display,
        readOnly: !can,
        onInput: () => this.typed(),
        onExit: (how, event) => {
          // A press on one of this formula's own buttons (Use mine, Drop mine, Fix it here) takes
          // the keyboard from the field: not a leaving. The button says what becomes of the draft.
          // Taken for one, the refusal was said again under the pointer, in more words than the note
          // had, the buttons moved down a line between the press and its release, and the click was
          // lost: "Drop mine" pressed with the keyboard in the field did nothing
          // (pages-conflict.spec.ts on CI).
          if (how === 'blur' && this.open?.pressed) return this.open.mini.stay();
          if (
            how === 'blur' &&
            !this.display &&
            'relatedTarget' in event &&
            event.relatedTarget === this.view.dom
          ) {
            const open = this.open;
            // Let Chromium finish placing the caret before replacing the inline field.
            requestAnimationFrame(() => {
              if (!open || this.open !== open || this.view.isDestroyed) return;
              if (open.mini.dom.ownerDocument.activeElement === open.mini.dom)
                return open.mini.stay();
              if (this.view.hasFocus() && !this.view.composing) readScreen(this.view);
              void this.leave(how);
            });
            return;
          }
          void this.leave(how, !this.display && 'key' in event && event.key === 'ArrowRight');
        },
      });
      const preview = document.createElement('div');
      preview.className = 'pw-m-pre';
      preview.setAttribute('aria-hidden', 'true');
      const note = document.createElement('div');
      note.className = 'pw-m-note';
      // What is wrong, said as a status (read out when it changes); the callout is not in it.
      const lead = document.createElement('div');
      lead.className = 'pw-m-lead';
      lead.setAttribute('role', 'status');
      note.append(lead);
      // The keyboard gone from the callout's buttons to somewhere else: left, as from the field.
      note.addEventListener('focusout', (e) => {
        const o = this.open;
        if (!o || o.parked || o.busy || !env.held?.holds(this)) return;
        if (e.relatedTarget instanceof Node && this.dom.contains(e.relatedTarget)) return;
        this.park(o);
      });
      // A press on the callout. The page is one editable text, and a press on a button in it
      // gives the keyboard to the text, not to the button: the field is not left by it
      // (`leave`). Once the press is over and its button has done its work, a formula that is
      // still open without the keyboard in its field is parked: the keyboard is in the text,
      // and no key typed there goes to the formula.
      note.addEventListener('mousedown', () => {
        const o = this.open;
        if (!o || o.pressed) return;
        o.pressed = true;
        const over = () => {
          document.removeEventListener('mouseup', over, true);
          // After the click that follows the release.
          setTimeout(() => {
            o.pressed = false;
            if (this.dead || this.open !== o || o.parked || o.busy) return;
            if (document.activeElement !== o.mini.dom && env.held?.holds(this)) this.park(o);
          });
        };
        document.addEventListener('mouseup', over, true);
      });
      const still = document.createElement(this.display ? 'div' : 'span');
      still.className = 'pw-m-still';
      still.hidden = true;
      const place = env.bridge.atomCommand(this.view.state, pos, base);
      this.open = {
        mini,
        base,
        open: parts.open,
        close: parts.close,
        preview,
        note,
        lead,
        callout: null,
        calloutFor: '',
        since: env.ytext.doc ? Y.encodeStateVector(env.ytext.doc) : null,
        problem: null,
        error: null,
        changed: false,
        busy: false,
        refused: false,
        conflict: false,
        drawn: '',
        from: place?.from ?? null,
        to: place?.to ?? null,
        noteRows: 1,
        reserved: 0,
        parked: false,
        still,
        stillFor: null,
        pressed: false,
      };
      opened.add(this);
      const o = this.open;
      if (held && env.held) {
        // With a held edit's draft (`adopt`). All of it is in place before the page is asked to
        // lay the formula out again: that can draw the formula's line again and this view with
        // it, and a view that went with the draft not yet in its field dropped the draft.
        // The draft was typed over `was`; if the paper reads otherwise now, it is a conflict.
        o.base = held.was ?? base;
        o.mini.set(delimited(held.draft).inside);
        o.changed = o.base !== base;
        o.conflict = held.conflict || o.changed;
        o.refused = true;
        o.problem = o.conflict
          ? CHANGED
          : `Not saved. ${held.invalid ?? 'Your version is kept here until you choose.'}`;
        // Opened by the page, not the person (drawn again with an edit held for it): parked.
        // The keyboard and the selection stay where they are, and no field is there for a key.
        o.parked = !focus;
        env.held.release(held.key);
        this.hold(o, held.draft, o.conflict, true);
      }
      const dom = this.dom;
      dom.classList.add('pw-open');
      dom.replaceChildren(still, mini.dom, preview, note);
      dom.removeAttribute('role');
      dom.removeAttribute('aria-label');
      this.fit();
      if (held) this.fit();
      // Without the keyboard: nothing of the person's is moved, and a selection that is still
      // this formula is taken off it.
      if (!focus) {
        this.unselect();
        return this.resized(o);
      }
      this.take();
      env.say?.(`Editing LaTeX of ${this.display ? 'equation' : 'formula'}.`);
      this.size();
      mini.focus(at);
    }

    /**
     * This formula's field is the one with the keyboard: another's is left, and the editor's
     * selection is the formula itself, so that the editor knows where the caret is. Only for a
     * field the keyboard goes into: a selected formula is replaced by the next key typed in the
     * text.
     */
    private take() {
      if (current && current !== this && !current.open?.parked) void current.leave('blur');
      current = byDom.get(this.dom) ?? null;
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      const { selection, doc, tr } = this.view.state;
      if (!(selection instanceof NodeSelection && selection.from === pos))
        this.view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)));
    }

    /**
     * Park the formula (G1-F25): left with an edit that is not in the paper. The field goes off
     * the page and the formula is drawn as the paper has it; the draft stays in the callout. If
     * the editor's selection is still the formula (the keyboard went to a button, not into the
     * text), the caret goes after it: what is typed next must not replace it.
     */
    private park(o: OpenState) {
      if (o.parked) return;
      o.parked = true;
      if (current === this) current = null;
      this.unselect();
      this.fit();
      this.resized(o);
      this.leftAt();
    }

    /**
     * Tell the view the size changed, and put the note where the formula is once the page is
     * laid out again. The note is placed from where the formula stands (`placeNote`), and a
     * formula that goes from its field to its drawing (or back) is narrower: its line is broken
     * again and it moves. Placed only before that, the callout was left where the field had
     * been, out of the column (pages-coedit.spec.ts on CI, G1-F25).
     */
    private resized(o: OpenState) {
      this.size();
      if (!this.dead && this.open === o && !o.note.hidden) this.placeNote(o);
    }

    /** Tell the view where this formula ends now: the toolbar's tools act there (`left`). */
    private leftAt() {
      const pos = this.getPos();
      if (pos !== undefined && !this.view.isDestroyed) env.left?.(pos + this.node.nodeSize);
    }

    /** The editor's selection off this formula, to the text after it, if it is this formula. */
    private unselect() {
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      const { selection, doc, tr } = this.view.state;
      if (!(selection instanceof NodeSelection) || selection.from !== pos) return;
      const after = Selection.near(doc.resolve(pos + this.node.nodeSize), 1);
      this.view.dispatch(tr.setSelection(after));
    }

    /** The field, its rendering and the room it takes, for the draft as it stands. */
    private fit() {
      const o = this.open!;
      const draft = draftOf(o);
      const field = o.mini.dom;
      if (this.display) field.style.height = `${openRows(o.mini.value()) * env.lineH}px`;
      else field.style.width = `${fieldWidth(o.mini.value())}px`;
      // Parked: the formula as the paper has it stands where the field was.
      field.hidden = o.parked;
      o.still.hidden = !o.parked;
      const src: string = this.node.attrs.src;
      if (o.parked && o.stillFor !== src) {
        o.stillFor = src;
        o.still.replaceChildren();
        this.drawSaved(o.still);
        o.still.setAttribute('role', 'group');
        o.still.setAttribute('aria-label', this.display ? 'equation' : 'formula');
        if (this.display) o.still.style.height = `${height(this.node) - o.noteRows * env.lineH}px`;
      }
      // The rendering of the draft; its problem, in words, when it cannot be drawn.
      if (o.drawn !== draft || o.preview.childElementCount === 0) {
        o.drawn = draft;
        o.preview.replaceChildren();
        const holder = document.createElement('span');
        o.preview.append(holder);
        try {
          renderMath(holder, draft, { macros: env.macros?.() });
          o.error = null;
        } catch (err) {
          // KaTeX knows only part of LaTeX: what it cannot draw may compile in the PDF, so this
          // warns and does not block (`invalidWhy` is only for definite faults).
          o.error =
            err instanceof TooLong
              ? 'Too long to draw here.'
              : `${problemOf(err)} (The preview cannot draw it; it can still be applied.)`;
        }
      }
      const say = o.problem ?? o.error ?? '';
      o.lead.textContent = say;
      const choice = this.callout(o);
      o.note.classList.toggle('pw-m-wide', choice);
      o.note.hidden = !say && !choice;
      // A display has one line under its source: the rendering, or what is wrong.
      o.preview.hidden =
        o.parked || o.error !== null || (this.display && (o.problem !== null || choice));
      this.dom.classList.toggle('pw-held', o.refused || choice);
      if (say || choice) this.placeNote(o);
      else this.reserve(o, 0);
    }

    /** The room the callout takes after the paragraph changed: the page is laid out again. */
    private reserve(o: OpenState, rows: number) {
      if (o.reserved === rows) return;
      o.reserved = rows;
      this.later(() => this.size());
    }

    /** Why the draft must not be written, or null. */
    private invalid(o: OpenState): string | null {
      return invalidWhy(draftOf(o));
    }

    /**
     * The callout under the field while the edit is held: the person's version and the paper's
     * side by side, and what can be done about it. Drawn again only when what it shows changes
     * (a button under the pointer is not replaced between its press and its release).
     */
    private callout(o: OpenState): boolean {
      const held = env.held;
      if (!held?.holds(this)) {
        o.callout?.remove();
        o.callout = null;
        o.calloutFor = '';
        return false;
      }
      const mine = draftOf(o);
      const theirs: string = this.node.attrs.src;
      const conflict = o.conflict || o.changed;
      const why = this.invalid(o);
      const signature = JSON.stringify([mine, conflict ? theirs : null, why, conflict]);
      if (o.callout && o.calloutFor === signature) return true;
      o.callout?.remove();
      const box = document.createElement('div');
      box.className = 'pw-m-callout';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Your edit is not saved');
      const sides = document.createElement('div');
      sides.className = 'pw-m-sides';
      sides.append(this.side('mine', 'Yours', mine, why !== null));
      if (conflict) sides.append(this.side('theirs', 'Theirs', theirs, false));
      box.append(sides);
      let reason: HTMLElement | null = null;
      if (why) {
        reason = document.createElement('p');
        reason.className = 'pw-m-why';
        reason.id = `pw-why-${Math.random().toString(36).slice(2)}`;
        reason.textContent = why;
        box.append(reason);
      }
      const acts = document.createElement('div');
      acts.className = 'pw-m-acts';
      const button = (label: string, act: () => void) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', () => {
          if (b.getAttribute('aria-disabled') !== 'true') act();
        });
        acts.append(b);
        return b;
      };
      const use = button('Use mine', () => void held.mine(this));
      if (reason) {
        // Kept in the tab order, so that the reason is read where the button is.
        use.setAttribute('aria-disabled', 'true');
        use.setAttribute('aria-describedby', reason.id);
      }
      if (why) button('Fix it here', () => this.fix());
      button(conflict ? 'Use theirs' : 'Drop mine', () => held.theirs(this));
      button('Open in Source', () => held.source(this));
      box.append(acts);
      o.note.append(box);
      o.callout = box;
      o.calloutFor = signature;
      return true;
    }

    /** One side of the choice: its name, its rendering where it can be drawn, its LaTeX. */
    private side(which: 'mine' | 'theirs', name: string, latex: string, bad: boolean) {
      const side = document.createElement('div');
      side.className = 'pw-m-side';
      side.dataset.side = which;
      side.setAttribute('role', 'group');
      side.setAttribute('aria-label', name);
      const label = document.createElement('b');
      label.textContent = name;
      side.append(label);
      if (!bad) {
        const drawn = document.createElement('span');
        drawn.className = 'pw-m-draw';
        drawn.setAttribute('aria-hidden', 'true');
        try {
          renderMath(drawn, latex, { macros: env.macros?.() });
          side.append(drawn);
        } catch {
          // Not drawn: its LaTeX is shown all the same.
        }
      }
      const code = document.createElement('code');
      code.textContent = delimited(latex).inside;
      side.append(code);
      return side;
    }

    /** Fix it here: the keyboard in the field, with the draft in it. */
    fix(at: 'start' | 'end' = 'end') {
      const o = this.open;
      if (!o) return;
      if (o.parked) {
        o.parked = false;
        o.stillFor = null;
        this.fit();
        this.resized(o);
      }
      this.take();
      o.mini.stay();
      o.mini.focus(at);
      this.dom.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    /**
     * Place the note again where the page is now laid out: the paragraph is broken again around
     * an open field (its width, a co-author's change), and a callout placed under its last line
     * before that stayed where that line was. It moved up a line only when the field lost the
     * keyboard, on the press of its own Use theirs, and the release landed on the text below:
     * the press did nothing (G1-F27, pages-conflict on CI). A parked draft's note too.
     */
    placeAgain() {
      const o = this.open;
      if (o && !o.note.hidden && !this.display) this.placeNote(o);
    }

    /**
     * The note inside the column: under a display it wraps, and the rows it takes are its room;
     * under an inline formula it is no wider than the column and moved left to end inside it.
     */
    private placeNote(o: OpenState) {
      if (!this.dom.isConnected) return;
      const block = this.dom.closest('.pg-b') ?? env.root;
      const col = block.getBoundingClientRect();
      if (this.display) {
        o.noteRows = Math.max(1, Math.ceil(o.note.getBoundingClientRect().height / env.lineH));
        return;
      }
      const here = this.dom.getBoundingClientRect();
      o.note.style.setProperty('--pw-m-room', `${Math.floor(col.width)}px`);
      if (o.callout) {
        // The callout takes room in the page: it goes after the paragraph's last line, in room
        // the layout leaves there (`glueAfter`), so that no line of text is under it.
        const lines = block.querySelectorAll('.pg-l');
        const end = (lines.length ? lines[lines.length - 1]! : block).getBoundingClientRect();
        o.note.style.left = `${col.left - here.left}px`;
        o.note.style.top = `${end.bottom - here.top + 2}px`;
        this.reserve(o, Math.ceil((o.note.getBoundingClientRect().height + 4) / env.lineH));
        return;
      }
      o.note.style.top = '';
      this.reserve(o, 0);
      o.note.style.left = '0px';
      const box = o.note.getBoundingClientRect();
      const over = box.right - col.right;
      if (over > 0) o.note.style.left = `${-Math.min(over, here.left - col.left)}px`;
    }

    private note(text: string) {
      const o = this.open;
      if (!o) return;
      o.problem = text;
      this.fit();
      this.later(() => this.size());
    }

    private typed() {
      const o = this.open;
      if (!o) return;
      // Typing again after a refusal: the refusal was about the text it was. (The edit stays
      // held until it is left again: it is still not in the paper.)
      if (o.problem !== null && !o.changed) o.problem = null;
      o.refused = false;
      // Held and typed in again: the held draft is the newest, and checked again.
      if (env.held?.holds(this)) {
        this.fit();
        this.hold(o, draftOf(o), o.conflict || o.changed, true);
      }
      this.fit();
      this.size();
    }

    /** Leave: put what was typed in place of the formula (if it changed), then draw it again. */
    async leave(how: MiniExit, arrowRight = false) {
      const o = this.open;
      if (!o || o.busy || this.dead) return;
      const next = draftOf(o);
      // A second Escape after a refusal drops what was typed.
      const dropping = how === 'escape' && o.refused;
      if (next !== o.base && !dropping) {
        o.busy = true;
        const problem = await this.commit(o, next);
        o.busy = false;
        // The view went while the edit was being written (Pages closed, or the formula drawn
        // again as its line was broken again, G1-F17): the edit is in the paper, or it is held,
        // and never both.
        if (this.dead) {
          if (problem) this.hold(o, next, o.conflict || problem === CHANGED, false);
          else {
            env.held?.release(this);
            // The caret still goes beside the formula, in the text (G1-F17).
            this.landBeside(how, how === 'before' ? o.from : o.to);
          }
          return;
        }
        if (problem) {
          o.problem = `Not saved. ${problem}`;
          o.refused = true;
          o.conflict = problem === CHANGED;
          this.hold(o, next, o.conflict, true);
          o.mini.stay();
          // The keyboard has gone elsewhere: no key comes back. The draft is kept beside the
          // formula, which is drawn as the paper has it.
          if (how === 'blur') return this.park(o);
          this.fit();
          this.size();
          o.mini.focus('end');
          return;
        }
      }
      this.close(how, arrowRight);
    }

    /** The new LaTeX as a command; null when it was made, else what is wrong, in words. */
    private async commit(o: OpenState, next: string): Promise<string | null> {
      if (!env.editable() || !env.run) return null;
      const pos = this.getPos();
      if (pos === undefined) return 'This formula is not in the text any more.';
      // The text under it changed since it was opened: the command would name the new text as its
      // own and overwrite it. Not that.
      if (this.node.attrs.src !== o.base) return CHANGED;
      // Never LaTeX the box marks invalid.
      const invalid = invalidWhy(next);
      if (invalid) return `${invalid}. Fix it here, or edit it in the source.`;
      const c = env.bridge.atomCommand(this.view.state, pos, next);
      if (!c) return 'That formula cannot be edited here. Edit it in the source.';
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

    /** Hold a refused (or orphaned) edit until the person chooses (held.ts). */
    private hold(o: OpenState, draft: string, conflict: boolean, shown: boolean) {
      if (!env.held) return;
      const pos = this.getPos();
      const at =
        shown && pos !== undefined ? env.bridge.atomCommand(this.view.state, pos, draft) : null;
      env.held.hold(
        this,
        {
          what: 'formula',
          draft,
          conflict,
          from: at?.from ?? o.from,
          to: at?.to ?? o.to,
          invalid: invalidWhy(draft),
          was: o.base,
          since: o.since ?? undefined,
        },
        shown
          ? { mine: () => this.useMine(), theirs: () => this.close('blur'), fix: () => this.fix() }
          : null,
      );
    }

    /** Use mine: what was typed goes in over what is there now. */
    private useMine(): Promise<void> | void {
      const o = this.open;
      if (!o || o.busy) return;
      // Never LaTeX the box marks invalid: the choice is not there, and is refused here too.
      const invalid = this.invalid(o);
      if (invalid) return env.say?.(invalid);
      o.base = this.node.attrs.src;
      o.changed = false;
      o.problem = null;
      o.refused = false;
      return this.leave('blur');
    }

    /**
     * The caret beside the formula by its place in the shared text, which follows the edit (`to`
     * is tied to the character after the formula), and the keyboard back to the text. For a view
     * that is gone: its own place in the document is not known any more.
     */
    private landBeside(how: MiniExit, at: Y.RelativePosition | null) {
      const view = this.view;
      if (how === 'blur' || !at || view.isDestroyed || !env.ytext.doc) return;
      const off = Y.createAbsolutePositionFromRelativePosition(at, env.ytext.doc)?.index;
      if (off == null) return;
      const { doc } = view.state;
      const pos = Math.min(fromSrc(env.bridge.model, doc, off), doc.content.size);
      const sel = Selection.near(doc.resolve(pos), how === 'before' ? -1 : 1);
      view.focus();
      view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
    }

    private close(how: MiniExit, arrowRight = false) {
      const o = this.open;
      if (!o) return;
      const fromField = arrowRight && o.mini.dom.ownerDocument.activeElement === o.mini.dom;
      env.held?.release(this);
      o.mini.destroy();
      this.open = null;
      opened.delete(this);
      if (current === this) current = null;
      this.show();
      this.size();
      const pos = this.getPos();
      if (pos === undefined || this.view.isDestroyed) return;
      const { doc } = this.view.state;
      if (how === 'blur') return this.leftAt();
      // The caret goes beside the formula, on the side it left by, and the keyboard back to the text.
      const side = how === 'before' ? pos : pos + this.node.nodeSize;
      const dir = how === 'before' ? -1 : 1;
      let sel = Selection.near(doc.resolve(Math.min(side, doc.content.size)), dir);
      // Not on a block the arrows pass over (a display last in a theorem: its `\end` line), but
      // on the next place that way they stop at, as an arrow from the text goes (hardview.ts).
      while (sel instanceof NodeSelection && env.passed?.(sel.node, sel.from)) {
        const next = Selection.findFrom(doc.resolve(dir > 0 ? sel.to : sel.from), dir);
        if (!next) break;
        sel = next;
      }
      this.view.focus();
      this.view.dispatch(this.view.state.tr.setSelection(sel).scrollIntoView());
      if (fromField && sel instanceof TextSelection && sel.empty && sel.head === side)
        handoff = sel;
    }
  }

  const CHANGED =
    'That text changed before the edit arrived. Your version is kept here: choose below or in the status line, or press Escape again to drop it.';

  const problemOf = (err: unknown) =>
    (err instanceof Error ? err.message : 'Not valid LaTeX yet.')
      .replace(/^KaTeX parse error:\s*/, 'Not valid LaTeX yet: ')
      .replace(/\s+at position \d+.*$/s, '');

  /** Where the caret is on the screen, as a position in the document, or null. */
  const caretOf = (view: EditorView) => {
    const sel = view.dom.ownerDocument.getSelection();
    if (!sel?.anchorNode || !sel.isCollapsed || !view.dom.contains(sel.anchorNode)) return null;
    try {
      return view.posAtDOM(sel.anchorNode, sel.anchorOffset);
    } catch {
      return null;
    }
  };

  // ---- the plugin: how a formula is opened ---------------------------------------------------
  /** A press on a closed formula opens it, the caret at its end. */
  const pressOpens = (
    view: EditorView,
    _pos: number,
    node: PMNode,
    nodePos: number,
    event: MouseEvent,
  ) => {
    if (!node.type.name.startsWith('math_') || event.button !== 0) return false;
    const mv = byDom.get(view.nodeDOM(nodePos) as Node);
    if (!mv || (mv.open && !mv.open.parked)) return false;
    mv.openAt('end');
    return true;
  };
  /** An arrow key or Enter was just pressed: a formula selected by it opens. */
  let armed: { dir: 'start' | 'end'; at: number } | null = null;

  /** A formula as it is named when it is selected or deleted: its LaTeX, cut short. */
  const named = (node: PMNode) => {
    const inside = delimited(node.attrs.src as string)
      .inside.replace(/\s+/g, ' ')
      .trim();
    const what = node.type.name === 'math_block' ? 'Equation' : 'Formula';
    return `${what} ${inside.length > 48 ? `${inside.slice(0, 47)}…` : inside}`;
  };
  const plugin = new Plugin({
    key,
    props: {
      handleDOMEvents: {
        blur: clearHandoff,
        pointerdown: clearHandoff,
        compositionstart: clearHandoff,
        cut: clearHandoff,
        paste: clearHandoff,
        drop: clearHandoff,
        keydown(_view, event) {
          if (!handoff || ['Shift', 'Alt', 'Control', 'Meta'].includes(event.key)) return;
          if (event.ctrlKey || event.metaKey || [...event.key].length !== 1) clearHandoff();
        },
        beforeinput(view, event) {
          const sel = handoff;
          if (!sel) return false;
          clearHandoff();
          const { data } = event;
          if (
            event.target !== view.dom ||
            !event.cancelable ||
            event.inputType !== 'insertText' ||
            !data ||
            /[\r\n]/.test(data) ||
            event.isComposing ||
            view.composing ||
            !view.editable ||
            !view.hasFocus() ||
            view.state.selection !== sel ||
            caretOf(view) !== sel.head
          )
            return false;
          // Chromium can insert at the start of the paragraph after the field closes, even
          // with both carets beside the formula. Give the first text to the editor at that caret.
          event.preventDefault();
          const { head } = sel;
          const insert = () => view.state.tr.insertText(data, head, head).scrollIntoView();
          if (!view.someProp('handleTextInput', (input) => input(view, head, head, data, insert)))
            view.dispatch(insert());
          return true;
        },
      },
      handleKeyDown(view, event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || view.composing)
          return false;
        // Backspace and Delete beside a formula select it first (erase.ts, one rule for every
        // atom): a formula selected by them is not one arrowed into, and stays closed.
        if (event.key === 'Backspace' || event.key === 'Delete') {
          armed = null;
          return false;
        }
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const backward = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          // The caret is read from the screen: a key pressed hard on the heels of another finds
          // the editor's own selection a step behind, and the browser would carry the caret over
          // the formula.
          const at = caretOf(view);
          if (at !== null) {
            const $ = view.state.doc.resolve(at);
            const next = forward ? $.nodeAfter : $.nodeBefore;
            if (next?.type.name === 'math_inline' && $.textOffset === 0) {
              const mv = byDom.get(view.nodeDOM(forward ? at : at - next.nodeSize) as Node);
              if (mv) {
                event.preventDefault();
                mv.openAt(forward ? 'start' : 'end');
                return true;
              }
            }
          }
        }
        if (forward || backward) armed = { dir: forward ? 'start' : 'end', at: performance.now() };
        else if (event.key === 'Enter') {
          const sel = view.state.selection;
          if (!(sel instanceof NodeSelection) || !sel.node.type.name.startsWith('math_'))
            return false;
          const mv = byDom.get(view.nodeDOM(sel.from) as Node);
          if (!mv) return false;
          event.preventDefault();
          mv.openAt('end');
          return true;
        }
        return false;
      },
      handleClickOn: pressOpens,
      // A press on a formula within the double-click time of the press before it, at the same
      // place, is a double click to the editor, and the single-click handler is not asked. That
      // is a formula pressed again just after it was closed (left, "Use theirs"): it did nothing,
      // and the person's press went nowhere (G1-F9, pages-coedit:152 on CI). It opens it.
      handleDoubleClickOn: pressOpens,
      // Escape closes the field without resetting the click count. The next press may be a triple click.
      handleTripleClickOn: pressOpens,
    },
    view: () => ({
      update(view, prev) {
        if (view.state.doc !== prev.doc) stale();
        // Laid out again (each layout is a transaction): an open formula's note follows it.
        for (const mv of opened) mv.placeAgain();
        const sel = view.state.selection;
        if (sel === prev.selection || !(sel instanceof NodeSelection)) return;
        if (!sel.node.type.name.startsWith('math_')) return;
        // Arrowed into: PM selected the formula; open it, caret at the end it was entered from.
        if (!armed || performance.now() - armed.at > 150) return;
        const { dir } = armed;
        armed = null;
        const mv = byDom.get(view.nodeDOM(sel.from) as Node);
        if (mv) queueMicrotask(() => mv.openAt(dir));
      },
    }),
  });

  // The numbers move with the text: drawn again a moment after it settles.
  let renumber = 0;
  const offBuilt = onNumbers(() => {
    clearTimeout(renumber);
    renumber = window.setTimeout(() => live.forEach((m) => m.refresh()), 50);
  });
  const stale = () => {
    clearTimeout(renumber);
    renumber = window.setTimeout(() => live.forEach((m) => m.refresh()), 400);
  };

  return {
    nodeViews: {
      math_inline: (node, view, getPos) => new MathView(node, view, getPos),
      math_block: (node, view, getPos) => new MathView(node, view, getPos),
    },
    plugin,
    width,
    height,
    measureAll,
    begin(doc, mapping) {
      calloutRoom.clear();
      for (const mv of opened) {
        const rows = mv.open?.reserved;
        const pos = mv.getPos();
        if (!rows || mv.isDisplay() || pos === undefined) continue;
        // An equal formula can retain its node view after the document gets a new node object.
        // Use its position, rebased through the edit being laid out, to find its block.
        const mapped = mapping?.mapResult(pos, 1);
        const at = mapped?.pos ?? pos;
        if (mapped?.deleted || at > doc.content.size) continue;
        const place = doc.resolve(at);
        if (!place.depth || place.nodeAfter?.type.name !== 'math_inline') continue;
        const block = place.node(1);
        calloutRoom.set(block, (calloutRoom.get(block) ?? 0) + rows * env.lineH);
      }
    },
    glueAfter: (node) => calloutRoom.get(node) ?? 0,
    measured: (node) => sized.has('h', node.attrs.src as string),
    raw: (src) => drawnAs.get(src) === 'raw',
    named,
    destroy() {
      detachHeld?.();
      clearTimeout(renumber);
      offBuilt();
      for (const m of [...live]) m.destroy();
      nearby.disconnect();
      columns?.disconnect();
      style.remove();
      probe.remove();
    },
  };
}
