// Pages: a footnote's note, typed in where its mark is (P27; DESIGN 2.3, "Footnotes").
//
// The parser reads the words of a footnote that is running text as pieces of its own (its `note`),
// so they are edited as the paragraph's words are: each key is a splice of the note's bytes, and
// nothing else (`Bridge.note`, `noteFilter`). The mark stays one atom of its paragraph, drawn as
// before (footmark.ts): deleting it deletes the whole `\footnote{…}`, said and one undo (erase.ts).
//
// Where the note is drawn: Enter on the selected mark, a double click on it, or a press on the note
// at the foot of the page, opens it there, over the note as it is drawn (P15c, features/feet.ts), in
// its type and its column: the lines drawn make way while it is open, and the page is laid out again
// as it grows. Where it is drawn nowhere (the page has no foot for it yet), the box is under the
// mark's line, as wide as the column, in the footnote's smaller type. The box is an editor of its own (the bridge's
// schema, one paragraph): the page's lines are not moved by it (the mark is as wide as before),
// // A footnote whose note is not running text (a list in it, a display) opens into its LaTeX, as
// every footnote did (command.ts).
//
// Leaving, as from any open construct (DESIGN 3.1): Escape, Enter, Tab or an arrow past either end
// puts the caret beside the mark; a click elsewhere leaves it where it was clicked. Nothing waits
// for the leaving: every key was written when it was typed. Undo is the person's one history.
import type { Bridge, Note } from '@paperweave/bridge';
import { diff } from '@paperweave/bridge';
import { baseKeymap } from '@tiptap/pm/commands';
import { keymap } from '@tiptap/pm/keymap';
import {
  type Command,
  EditorState,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { type EditorProps, EditorView } from '@tiptap/pm/view';
import { VISUAL_SHORTCUTS } from '../../visual';
import { requestCompile } from '../../workspace-bus';
import { erasePlugin, namedBySource } from '../erase';
import { feetOf } from '../feet';
import type { MiniExit } from '../mini-editor';

/** The class of an open note's box. */
export const NOTE_CLASS = 'pw-fn-note';

/**
 * The class of every part typed in an editor of its own (`partEditor`): a note, a caption, a table's
 * cell, a title block's field. One with the keyboard is an open field (PagesView.ts `fieldOpen`).
 */
export const PART_CLASS = 'pw-part-editor';

export const NOTE_CSS = `
.pw-c.pw-fn-open{position:relative}
/* A block's own box clips what is drawn below its last line; off while a note in it is open. */
.pg-b:has(.pw-fn-open){content-visibility:visible}
/* A block set on the build's lines wraps nowhere (pages-view.css); the note is not one of them. */
.pg-root .pg-galley .pw-c .${NOTE_CLASS},.pg-root .pg-galley .pw-c .${NOTE_CLASS} *{text-wrap-mode:wrap!important}
.${NOTE_CLASS}{position:absolute;top:100%;z-index:6;box-sizing:border-box;width:var(--pw-fn-room,320px);padding:3px 6px;background:#fff;border-radius:2px;box-shadow:0 0 0 1.5px #2f6fd0,0 2px 6px rgb(0 0 0 / 18%);white-space:normal;word-spacing:normal!important;letter-spacing:normal;text-indent:0;text-align:left;color:#111;font:400 calc(var(--pg-size) * .8)/1.25 var(--pages-font-body,var(--pw-font-serif)),serif}
.${NOTE_CLASS} .pw-fn-text{outline:none;white-space:pre-wrap;min-height:1.25em}
.${NOTE_CLASS} .pw-fn-text p{margin:0;padding:0;text-indent:0;white-space:pre-wrap}
.${NOTE_CLASS} .pw-fn-text .pw-atom{font-family:var(--pw-font-mono),monospace;font-size:.9em;color:#14325c}
/* At the foot of the page, over the note as it is drawn: its type, its column, its mark's room. */
.${NOTE_CLASS}.pw-fn-foot{padding:0;border-radius:0;box-shadow:0 0 0 1.5px #2f6fd0;text-align:justify;font-size:var(--pw-fn-size);line-height:var(--pw-fn-line);font-kerning:normal;font-variant-ligatures:normal}
.${NOTE_CLASS}.pw-fn-foot .pw-fn-text{min-height:0;text-indent:var(--pw-fn-indent)}
.${NOTE_CLASS}.pw-fn-foot .pw-fn-text p{text-indent:var(--pw-fn-indent)}
`;

export type NoteOptions = {
  bridge: Bridge;
  /** The page's editor, and where the mark is in it now. */
  view: EditorView;
  getPos: () => number | undefined;
  /** What the mark shows ("1"), for the box's name. */
  mark: string;
  editable(): boolean;
  say?(message: string): void;
  /** The person's one undo history. */
  undo?: { undo(): void; redo(): void };
  /** The person left the note. */
  onExit(how: MiniExit): void;
};

export type NoteBox = {
  dom: HTMLElement;
  focus(at: 'start' | 'end'): void;
  /** Draw the note as the text has it now (a co-author's change, an undo); false: it is no note now. */
  sync(): boolean;
  /** Put the box over the note at the foot of the page, or under the mark, as wide as the column. */
  place(): void;
  destroy(): void;
};

/**
 * A part of the text typed in an editor of its own, as a note is (P27), or a figure's caption
 * (P29): its words as the bridge reads them (`now`, asked again for every edit), each key a splice
 * of their bytes and nothing else (`noteFilter`, `noteApplied`). The keys that leave it call
 * `exit` (Escape; Enter, Tab and Down or Right past the end, after; Shift+Tab and Up or Left past
 * the start, before); undo is the person's one history.
 */
export type PartOptions = {
  bridge: Bridge;
  /** The part as the text has it now; null where it is no such part now. */
  now(): Note | null;
  editable(): boolean;
  say?(message: string): void;
  undo?: { undo(): void; redo(): void; stop?(): void };
  /** Its accessible name and class. */
  label: string;
  className: string;
  /** Whether it is still in use: a transaction after it was left is dropped. */
  live(): boolean;
  exit(how: MiniExit): boolean;
  /** An edit of its words was written. */
  applied?(): void;
  /** How its atoms are drawn, where not as their LaTeX (a title's line break, P20). */
  nodeViews?: EditorProps['nodeViews'];
  /** How its words are drawn beyond their marks (a caption's lines, float.ts). */
  decorations?: EditorProps['decorations'];
  /** Keys of its own, before the editor's (Home and End on a caption's lines). */
  keys?: Record<string, Command>;
};

export type PartEditor = {
  view: EditorView;
  /** Draw it as the text has it now (a co-author's change, an undo); false: it is no part now. */
  sync(): boolean;
  focus(at: 'start' | 'end'): void;
};

export function partEditor(o: PartOptions, first: Note): PartEditor {
  const atStart = (state: EditorState) => state.selection.empty && state.selection.from <= 1;
  const atEnd = (state: EditorState) =>
    state.selection.empty && state.selection.to >= state.doc.content.size - 1;
  const undo = () => (o.undo?.undo(), true);
  const redo = () => (o.undo?.redo(), true);
  const compile = () => (requestCompile(), true);
  const exit = o.exit;
  /**
   * Ctrl+Home and Ctrl+End go to the start and the end of the part, not of the page: left to the
   * browser, they took the caret out of the part to the end of the page's text (P20).
   */
  const edge =
    (end: boolean, extend: boolean) =>
    (state: EditorState, dispatch?: (tr: Transaction) => void) => {
      const to = end ? Selection.atEnd(state.doc) : Selection.atStart(state.doc);
      const sel = extend ? TextSelection.create(state.doc, state.selection.anchor, to.head) : to;
      dispatch?.(state.tr.setSelection(sel).scrollIntoView());
      return true;
    };

  const view: EditorView = new EditorView(
    { mount: document.createElement('div') },
    {
      state: EditorState.create({
        doc: first.doc,
        plugins: [
          ...(o.keys ? [keymap(o.keys)] : []),
          keymap({
            Escape: () => exit('escape'),
            Enter: () => exit('after'),
            'Shift-Enter': () => exit('after'),
            Tab: () => exit('after'),
            'Shift-Tab': () => exit('before'),
            ArrowLeft: (state) => atStart(state) && exit('before'),
            ArrowRight: (state) => atEnd(state) && exit('after'),
            ArrowUp: (state, _d, v) => !!v?.endOfTextblock('up') && exit('before'),
            ArrowDown: (state, _d, v) => !!v?.endOfTextblock('down') && exit('after'),
            'Mod-Home': edge(false, false),
            'Mod-End': edge(true, false),
            'Shift-Mod-Home': edge(false, true),
            'Shift-Mod-End': edge(true, true),
            [VISUAL_SHORTCUTS.undo]: undo,
            'Mod-y': redo,
            [VISUAL_SHORTCUTS.redo]: redo,
            [VISUAL_SHORTCUTS.compile]: compile,
            [VISUAL_SHORTCUTS.compileAlso]: compile,
            // Styles are not set from the keyboard in a note (yet): the browser's own would put
            // markup in the box that is not in the text.
            [VISUAL_SHORTCUTS.bold]: () => true,
            [VISUAL_SHORTCUTS.italic]: () => true,
            'Mod-u': () => true,
          }),
          // A formula or a citation in the note is one thing, deleted as in the text (erase.ts).
          erasePlugin({
            editable: () => o.editable(),
            say: o.say,
            atom: (node) => ({ name: namedBySource(node) }),
          }),
          keymap(baseKeymap),
        ],
      }),
      editable: () => o.editable(),
      ...(o.nodeViews ? { nodeViews: o.nodeViews } : {}),
      ...(o.decorations ? { decorations: o.decorations } : {}),
      attributes: {
        class: `${PART_CLASS} ${o.className}`,
        role: 'textbox',
        'aria-label': o.label,
        'aria-multiline': 'false',
        // Reached from the text by the arrows, and left by Tab: not a stop of the page's own Tab
        // order, which from the text came here and was sent back (a title's field, 2.1.2).
        tabindex: '-1',
        spellcheck: 'true',
      },
      dispatchTransaction(tr: Transaction) {
        if (!o.live()) return;
        if (!tr.docChanged) {
          view.updateState(view.state.apply(tr));
          return;
        }
        const note = o.now();
        if (!note || !o.editable()) return;
        if (!o.bridge.noteFilter(note, tr, view.state)) return;
        view.updateState(view.state.apply(tr));
        o.bridge.noteApplied(tr);
        o.applied?.();
      },
    },
  );
  // Leaving by a click closes its undo step too, as the keys that leave do: the text typed next is
  // another step, not the same one.
  view.dom.addEventListener('blur', () => o.undo?.stop?.());
  return {
    view,
    sync() {
      const note = o.now();
      if (!note) return false;
      const d = diff(view.state.doc, note.doc);
      if (d) {
        const tr = view.state.tr.step(new ReplaceStep(d.a, d.endA, note.doc.slice(d.a, d.endB)));
        view.updateState(view.state.apply(tr));
      }
      return true;
    },
    focus(at) {
      view.focus();
      const { doc } = view.state;
      const pos = at === 'start' ? 1 : doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, pos)));
    },
  };
}

/**
 * Open the note of the footnote whose mark is at `getPos()`, or null where it has none (its words
 * are not running text). The box is the caller's to put in the page, under the mark.
 */
export function openNote(o: NoteOptions): NoteBox | null {
  const noteNow = () => {
    const pos = o.getPos();
    return pos === undefined || o.view.isDestroyed ? null : o.bridge.note(o.view.state, pos);
  };
  const first = noteNow();
  if (!first) return null;

  const dom = document.createElement('div');
  dom.className = NOTE_CLASS;
  // A press in the box is the box's: not a press beside the text (view.ts), which would move the
  // page's caret and take the keyboard back.
  dom.addEventListener('mousedown', (e) => e.stopPropagation());
  let done = false;
  /** Leave the note. After the key that leaves is the editor's no more: its view goes then. */
  const exit = (how: MiniExit) => {
    if (done) return true;
    done = true;
    queueMicrotask(() => o.onExit(how));
    return true;
  };

  const part = partEditor(
    {
      bridge: o.bridge,
      now: noteNow,
      editable: o.editable,
      say: o.say,
      undo: o.undo,
      label: `Footnote ${o.mark}`,
      className: 'pw-fn-text',
      live: () => !done,
      exit,
      // The paragraph is laid out again with the mark's new text: the box follows the mark.
      applied: () => requestAnimationFrame(() => !done && box.place()),
    },
    first,
  );
  const { view } = part;
  dom.append(view.dom);
  view.dom.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    // The keyboard went elsewhere (a click on the page, another field): the note is left there.
    if (!next || !dom.contains(next))
      queueMicrotask(() => void (!dom.contains(document.activeElement) && exit('blur')));
  });

  /** The note at the foot it is open over (its mark's place then), which makes way for it. */
  let openAt: number | null = null;
  const box: NoteBox = {
    dom,
    focus: part.focus,
    sync() {
      if (!part.sync()) return false;
      requestAnimationFrame(() => !done && box.place());
      return true;
    },
    place() {
      const mark = dom.parentElement;
      if (!mark || !mark.isConnected) return;
      const pos = o.getPos();
      const foot = pos === undefined ? null : feetOf(o.bridge);
      const spot = foot?.spot(pos!) ?? null;
      dom.classList.toggle('pw-fn-foot', !!spot);
      if (spot) {
        const at = mark.getBoundingClientRect();
        dom.style.setProperty('--pw-fn-room', `${spot.box.width}px`);
        dom.style.setProperty('--pw-fn-size', `${spot.size}px`);
        dom.style.setProperty('--pw-fn-line', `${spot.leading}px`);
        dom.style.setProperty('--pw-fn-indent', `${spot.indent}px`);
        dom.style.left = `${spot.box.left - at.left}px`;
        dom.style.top = `${spot.box.top - at.top}px`;
        if (openAt !== pos) {
          if (openAt !== null) foot!.opened(openAt, null);
          openAt = pos!;
          foot!.opened(pos!, view);
        }
        return;
      }
      if (openAt !== null) {
        feetOf(o.bridge)?.opened(openAt, null);
        openAt = null;
      }
      const col = (mark.closest('.pg-b') ?? o.view.dom).getBoundingClientRect();
      const at = mark.getBoundingClientRect();
      // Below the line the mark is raised in (its own box is the raised mark's).
      const line = mark.parentElement?.closest('.pg-l')?.getBoundingClientRect();
      const bottom = Math.max(at.bottom, line?.bottom ?? at.bottom);
      dom.style.setProperty('--pw-fn-room', `${Math.floor(col.width)}px`);
      dom.style.left = `${col.left - at.left}px`;
      dom.style.top = `${bottom - at.top + 3}px`;
    },
    destroy() {
      done = true;
      if (openAt !== null) feetOf(o.bridge)?.opened(openAt, null);
      openAt = null;
      view.destroy();
      dom.remove();
    },
  };
  return box;
}
