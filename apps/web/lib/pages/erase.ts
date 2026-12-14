// Pages: Backspace and Delete next to an atom (G1-F25, G1-INV). One rule for every atom the page
// draws as one thing: a formula, a footnote's mark, a citation, a reference, a command, a picture
// (a table, a figure, a display, any block of LaTeX).
//
// A key never deletes a whole atom that was not selected, and never without saying so:
//
// - With the caret beside an atom, the first press selects it and says "… selected; Backspace
//   again to delete it." Nothing is deleted. Beside means just after it (Backspace) or just before
//   it (Delete) in the line, or at the first (last) place of a block whose block before (after) is
//   an atom. The editor's own keys deleted it there at once, and whole: to it an atom is one
//   character, and a block that cannot be joined to the paragraph is removed (prosemirror-commands
//   `joinBackward`, `joinForward`: "If the node before is an atom, delete it"). A table went with
//   one Backspace at the start of the paragraph after it, with nothing said.
// - With an atom selected (by that press, a click, an arrow), the press deletes it and says
//   "… deleted. Undo brings it back." So does a letter typed over it in the line: it takes the
//   atom's place (a footnote's mark selected by an arrow went, note and all, with nothing said).
// - An atom the page does not show (a `\label` under a heading, the preamble; what a theorem's
//   picture covers) is not selected, since a selection nobody can see is no warning: the key is
//   refused, and the page says what it would have deleted.
// - A part that goes only with its whole (a theorem's head, its end: P32) is not selected either:
//   the key is refused, and the page says so.
// - A picture of more than one block (a theorem: its `\begin`, its body, its `\end`) is not
//   deleted by a key: the selection is its first block only, and deleting that alone leaves an
//   environment that does not close.
//
// The same with Shift, Ctrl or Alt held (delete a word, delete to the line's start): beside an
// atom those are the editor's same keys, and nothing of a word is there to delete.
//
// In an empty paragraph too (the one opened after a table just put in, which is not in the file
// until something is typed in it): the editor's own key removed the paragraph and selected the
// table, with nothing said, and the next press deleted it.
//
// An environment that holds blocks (the abstract, a theorem, a quote) is not an atom, and the keys
// that empty it leave it: its `\begin` and `\end` lines stay, with an empty paragraph between
// them to type in (the bridge's model). The owner emptied the abstract, and the next words went in
// before it. It goes only on purpose: in the empty paragraph, the first press says "… is empty;
// Backspace again to delete it." and the second deletes the whole of it and says so. A key held
// down (the one that deleted its last words) does neither.
//
// The features say how their atoms are named (`MountedFeature.atom`); what none names is named by
// its LaTeX.
//
// Backspace at the start of a paragraph after a heading (Delete at the end of the heading) joins
// the paragraph's words to the end of the title, as a word processor does (the bridge writes it:
// translate.ts `headingJoin`). Where a title cannot hold what the paragraph has (a footnote, a
// comment at its end), nothing is joined: the caret goes to the end of the title, and the page
// says why. Before, the key did nothing and said nothing.
import { joinBackward, joinForward } from '@tiptap/pm/commands';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, type Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** What a feature says of an atom it draws, for the keys that would delete it. */
export type AtomSaid = {
  /** Its name as the page says it: "Table 1", "Formula x^2", "Footnote \footnote{…}". */
  name: string;
  /** The page shows nothing of it: it is never selected, and a key beside it is refused. */
  hidden?: boolean;
  /** It is more than the one block selected (a theorem): a key does not delete it. */
  more?: boolean;
  /**
   * It goes only with the whole it is part of, named here (a theorem's head or its end, P32): it is
   * never selected, and a key beside it is refused.
   */
  whole?: string;
};

export type EraseEnv = {
  /** A person who may change the paper. */
  editable(): boolean;
  say?(message: string): void;
  /** How the atom at `pos` is named, and whether a key may select or delete it. */
  atom(node: PMNode, pos: number): AtomSaid;
  /** What is done next is a step of the undo history of its own, whenever it is done. */
  ownStep?(): void;
};

/** At most `n` characters of an atom's LaTeX, on one line. */
export const cut = (src: string, n = 48) => {
  const t = src.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** An atom named by its LaTeX: what is said of one no feature names. */
export function namedBySource(node: PMNode): string {
  const src = String(node.attrs.src ?? '');
  const kind: Record<string, string> = { cite: 'Citation', ref: 'Reference' };
  const what =
    kind[node.type.name] ??
    (/^\\footnote(?![a-zA-Z])/.test(src) ? 'Footnote' : node.isBlock ? 'Block' : 'Command');
  return `${what} ${cut(src)}`;
}

/**
 * Where the atom starts that Backspace (`back`) or Delete would take whole with the caret at
 * `at`: the atom just before (after) the caret in its line, or, from the first (last) place of a
 * text block (an empty one too), the block before (after) it when that is an atom. Null where
 * the key deletes a character, joins two text blocks, or has nothing to do.
 */
export function atomBeside(doc: PMNode, at: number, back: boolean): number | null {
  const $at = doc.resolve(at);
  if (!$at.parent.isTextblock) return null;
  if ($at.textOffset === 0) {
    const beside = back ? $at.nodeBefore : $at.nodeAfter;
    if (beside && !beside.isText && beside.isAtom) return back ? at - beside.nodeSize : at;
  }
  if ($at.parentOffset !== (back ? 0 : $at.parent.content.size)) return null;
  // The block before (after) the caret's, as the editor's own join finds it: up through the
  // blocks the caret's is the first (last) of.
  for (let d = $at.depth - 1; d >= 0; d--) {
    const parent = $at.node(d);
    const i = $at.index(d) + (back ? -1 : 1);
    if (i >= 0 && i < parent.childCount) {
      const next = parent.child(i);
      if (!next.isAtom || next.isInline) return null;
      return back ? $at.before(d + 1) - next.nodeSize : $at.after(d + 1);
    }
    if (parent.type.spec.isolating) return null;
  }
  return null;
}

/** An environment with nothing in it, around the empty paragraph it has for its words. */
export type EmptyBox = { env: string; from: number; to: number };

/**
 * The empty environment whose empty paragraph `at` is in: from its `\begin` line to the end of
 * its `\end` line. Null anywhere else.
 */
export function emptyBox(doc: PMNode, at: number): EmptyBox | null {
  const $at = doc.resolve(at);
  const para = $at.parent;
  if ($at.depth !== 1 || para.type.name !== 'paragraph' || para.content.size) return null;
  const i = $at.index(0);
  if (!i || i + 1 >= doc.childCount) return null;
  const [open, close] = [doc.child(i - 1), doc.child(i + 1)];
  if (open.type.name !== 'raw_block' || close.type.name !== 'raw_block') return null;
  const env = /^\\begin\{([^{}]+)\}/.exec(String(open.attrs.src))?.[1];
  if (!env || close.attrs.src !== `\\end{${env}}`) return null;
  return { env, from: $at.before() - open.nodeSize, to: $at.after() + close.nodeSize };
}

/** An empty environment's name as the page says it: its theorem's ("Lemma 2"), else its own. */
export const boxName = (doc: PMNode, box: EmptyBox, env: Pick<EraseEnv, 'atom'>) =>
  env.atom(doc.nodeAt(box.from)!, box.from).whole ?? box.env[0]!.toUpperCase() + box.env.slice(1);

/**
 * The caret a key in an empty environment said the next one deletes it at. A change to the text
 * or a caret put anywhere, there again too, makes another selection, and the warning is said again.
 */
const warned = new WeakMap<EditorView, Selection>();

/** The caret as the screen has it: a key hard on the heels of another finds the editor behind. */
function caretOf(view: EditorView): number | null {
  const sel = view.dom.ownerDocument.getSelection();
  if (!sel?.anchorNode || !sel.isCollapsed || !view.dom.contains(sel.anchorNode)) return null;
  try {
    return view.posAtDOM(sel.anchorNode, sel.anchorOffset);
  } catch {
    return null;
  }
}

const hiddenWarning = (key: string, name: string) =>
  `${key} here would delete ${name}, which the page does not show: nothing was deleted. Edit it in Source.`;

/**
 * Backspace or Delete, pressed with no modifier: taken where it would delete an atom whole (see
 * the head of this file), and said. False where the key is the editor's.
 */
export function eraseKey(view: EditorView, event: KeyboardEvent, env: EraseEnv): boolean {
  if (!env.editable()) return false;
  const { selection, doc } = view.state;
  const { key } = event;
  if (selection instanceof NodeSelection) {
    if (!selection.node.isAtom) return false;
    const said = env.atom(selection.node, selection.from);
    event.preventDefault();
    // A horizontal arrow can select a hidden inline atom before an erase key reaches it.
    if (said.hidden && selection.node.isInline) {
      const at = key === 'Backspace' ? selection.to : selection.from;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, at)).scrollIntoView());
      env.say?.(hiddenWarning(key, said.name));
      return true;
    }
    if (said.more) {
      env.say?.(
        `${said.name} is not deleted with ${key}: nothing was deleted. Press Enter to edit its LaTeX, or delete it in Source.`,
      );
      return true;
    }
    // Selected (by the press before, a click, an arrow): deleted now, and said.
    view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
    // Said only if it went (the bridge may refuse a change).
    if (view.state.doc !== doc) env.say?.(`${said.name} deleted. Undo brings it back.`);
    return true;
  }
  if (!selection.empty) return false;
  const box = emptyBox(doc, selection.head);
  if (box) {
    event.preventDefault();
    if (event.repeat) return true;
    const name = boxName(doc, box, env);
    if (warned.get(view) !== selection) {
      warned.set(view, selection);
      env.say?.(`${name} is empty; ${key} again to delete it.`);
      return true;
    }
    // A step of its own: one undo brings back the environment, and only it.
    env.ownStep?.();
    view.dispatch(view.state.tr.delete(box.from, box.to).scrollIntoView());
    env.ownStep?.();
    if (view.state.doc !== doc) env.say?.(`${name} deleted. Undo brings it back.`);
    return true;
  }
  const pos = atomBeside(doc, caretOf(view) ?? selection.head, key === 'Backspace');
  if (pos === null) return false;
  const node = doc.nodeAt(pos)!;
  const said = env.atom(node, pos);
  event.preventDefault();
  if (said.whole) {
    env.say?.(
      `${key} here would delete ${said.name}, which goes only with the whole of ${said.whole}: nothing was deleted. Edit it in Source.`,
    );
    return true;
  }
  if (said.hidden || !NodeSelection.isSelectable(node)) {
    env.say?.(hiddenWarning(key, said.name));
    return true;
  }
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, pos)).scrollIntoView());
  env.say?.(`${said.name} selected; ${key} again to delete it.`);
  return true;
}

/** What the page says where a paragraph is not joined to the heading before it. */
export const HEADING_JOIN_REFUSED =
  'The paragraph was not joined to the heading: a heading cannot hold what the paragraph has (a footnote, a comment, a command shown as LaTeX). Nothing was changed. Edit it in Source.';

/**
 * Backspace at the start of a paragraph after a heading, or Delete at the end of a heading before
 * a paragraph: the editor's own join, which puts the paragraph's words on the end of the title.
 * Where the bridge refuses it, the caret goes to the end of the title and the page says why.
 * False where the caret is not at such a place.
 */
export function headingJoinKey(view: EditorView, event: KeyboardEvent, env: EraseEnv): boolean {
  if (!env.editable()) return false;
  const { selection, doc } = view.state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const back = event.key === 'Backspace';
  const $at = selection.$head;
  if ($at.depth !== 1 || $at.parentOffset !== (back ? 0 : $at.parent.content.size)) return false;
  const i = $at.index(0) + (back ? -1 : 1);
  if (i < 0 || i >= doc.childCount) return false;
  const [head, para] = back ? [doc.child(i), $at.parent] : [$at.parent, doc.child(i)];
  if (head.type.name !== 'heading' || para.type.name !== 'paragraph' || !para.content.size)
    return false;
  event.preventDefault();
  (back ? joinBackward : joinForward)(view.state, view.dispatch);
  if (view.state.doc !== doc) return true;
  const end = back ? $at.before() - 1 : $at.pos;
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, end)).scrollIntoView(),
  );
  env.say?.(HEADING_JOIN_REFUSED);
  return true;
}

/**
 * Text typed over a selected atom in the line: it replaces the atom, and that is said, as for
 * Backspace. Over one the page does not show, it goes beside it instead. False where the typing is
 * the editor's.
 */
export function typeOver(view: EditorView, from: number, to: number, text: string, env: EraseEnv) {
  const { selection, doc } = view.state;
  if (!env.editable() || !(selection instanceof NodeSelection)) return false;
  const { node } = selection;
  if (!node.isInline || !node.isAtom || from !== selection.from || to !== selection.to)
    return false;
  const said = env.atom(node, from);
  if (said.hidden) {
    view.dispatch(view.state.tr.insertText(text, to).scrollIntoView());
    return true;
  }
  view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
  if (view.state.doc !== doc) env.say?.(`${said.name} deleted. Undo brings it back.`);
  return true;
}

/** The plugin: the rule above, before the editor's own keys. */
export function erasePlugin(env: EraseEnv): Plugin {
  return new Plugin({
    key: new PluginKey('pagesErase'),
    props: {
      handleKeyDown(view, event) {
        if (view.composing) return false;
        if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
        // With Shift, Ctrl or Alt too (a word back, a line back): the editor's keys for those end
        // in the same join, and took the atom whole as the bare key did.
        return eraseKey(view, event, env) || headingJoinKey(view, event, env);
      },
      handleTextInput: (view, from, to, text) => typeOver(view, from, to, text, env),
    },
  });
}
