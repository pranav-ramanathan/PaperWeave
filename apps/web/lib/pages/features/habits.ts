// Pages feature: LaTeX habits on the page (G1-F10; habits.ts has the rules).
//
// `$…$`. Typing a closing `$` after an opening one and some maths makes an inline formula, the
// node the Equation tool inserts, with exactly the TeX typed in it, and the caret after it. The
// `$` is typed first, as any key is, and the formula is made of the typed text in a step of its
// own (the undo history is cut before it and after it): undoing it gives back the text as it was
// typed, `\$x\$`, as an input rule's undo does. A `$` nothing closes stays text, escaped as it
// always was. In `\texttt` dollars stay literal. The view says "Formula made from $…$".
//
// `\` and letters. A backslash typed in the text opens a list of the commands that start with the
// letters after it (a listbox: arrows move through it, Enter or Tab choose, Escape keeps the text
// as the letters it is). The galley says which is active with `aria-activedescendant`. Choosing
// one makes the node the page has for it (habits.ts `Choice`): a formula, a command as the page
// shows unknown commands, or the editor's own tool (the citation window for `\cite`), with the
// typed letters taken out. If the source would not read as it did around the node, nothing is
// done and the page says so: the letters stay.
//
// G1-F20: typed LaTeX is never escaped silently. Typed straight on, without choosing from the
// list: a space or `{` after a whole known command completes it, as choosing it does, and the
// character that completed it goes into the same step (undo gives back what was typed).
//
// - `\emph{`, `\textbf{`, `\textit{`, `\texttt{` start the mark, as the toolbar's Emphasise does,
//   and the person goes on typing inside it; `}` ends it. The group is made in the source at once
//   (`\emph{}`), and what is typed goes between its braces.
// - `\cite{`, `\ref{`, `\eqref{`, `\footnote{`... open the editor's window for it. The letters stay
//   in the text, and the window takes them in place (the insert's `over`), so that the caret has a
//   place in a paragraph just opened with Enter, where there is nothing to name once they are gone.
// - A maths command (`\alpha`, `\le`) is an inline formula with the command in it; a paper's own
//   text macro is the command as the page draws it, never wrapped in `$…$`.
// - `~` typed in text is a tie (a non-breaking space), and `\textasciitilde` a tilde.
//
// What is kept as text says so at the character that ended the word (a space, a brace, Escape).
//
// G1-F24: typed LaTeX saves the bytes typed. What is typed is paired on the keys typed, never on
// what the page made of them meanwhile:
//
// - From a typed `$` to its closing `$` nothing is made of what is typed between (no command
//   completes, no list opens): it is the one formula's source, and the closing `$` makes the
//   formula of exactly that. Before, `\le` and a space inside `$x \le y$` made a formula of its
//   own, the closing `$` found an atom between and stayed text: saved `\$x $\le$ y\$`.
// - From the `{` typed after a command to the `}` that ends its last argument the same holds:
//   `\cite{key}`, `\ref{label}`, `\mathcal{F}`, `\frac{a}{b}`, the paper's `\EnKF{}` are made of
//   exactly what was typed, at that `}`. No window opens in the middle of a sentence (the
//   citation window took the key, the `}` and the words after it into its search box, and Escape
//   threw them away). While a key is typed the paper's keys are listed, as commands are; Enter
//   takes one, Escape puts the list away and keeps what was typed. A citation whose key the
//   bibliography has not is still the citation typed, drawn "[?]", and said so.
// - What is kept as text says so in a notice that stays until the caret leaves the paragraph.
//   Its Undo button removes the literal command and leaves surrounding text intact.
//   `\begin{name}` is named whole. A `$` or an argument left open when the paragraph is left is
//   said too.
// - A window opened from the list and cancelled gives back the command (`\cite{}`), never
//   `\textbackslash{}cite`.
//
// The galley stays a textbox; the list says how many commands it
// offers and which is first, and in text offers text commands before maths ones (habits.ts).
import { toSrc } from '@paperweave/bridge';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { PagesFeature } from '../feature';
import { bibliography } from '../../bibliography';
import { numbers } from '../../numbers';
import {
  argsOf,
  asTyped,
  ATOM,
  type Command,
  commandBefore,
  commandList,
  dollarOpen,
  formulaBefore,
  groupsTyped,
  keyBefore,
  keyList,
  knownCommand,
  type MarkName,
  paperCommands,
} from '../habits';
import { MINI_CLASS } from '../mini-editor';

const key = new PluginKey('habits');
let serial = 0;

/** What the page says of a typed `\\word` that was kept as text. */
const TYPED_AS_TEXT = (word: string) => `Typed as text: ${word}. Undo to remove it`;

const INLINE_GROUPS = new Map([
  ['url', 1],
  ['href', 2],
  ['lstinline', 1],
]);

const isDelimiter = (char: string) => !/[\sA-Za-z@*{]/.test(char);

/**
 * LaTeX being typed that nothing is made of until it is closed (G1-F24): a formula from its `$`,
 * or a command's arguments from its first `{`. Kept as the text of its block before it, not as a
 * position: what others type elsewhere moves positions, not this.
 */
type Pending = {
  /** The text of the block before the `$`, or before the command's backslash. */
  prefix: string;
  /** What opened it: `$`, or `\\name{`. */
  opener: string;
  /** The command whose arguments are typed; null for a formula's `$`. */
  item: Command | null;
  /** Inferred inline commands keep their exact source. A verbatim delimiter closes itself. */
  inline?: 'groups' | 'star' | { delimiter: string };
  /** What has been typed of it so far, for the notice if it is left open. */
  seen: string;
  /** A command was typed in it, and the page said that it stays as typed. */
  told: boolean;
  /**
   * The braces the page put after the caret for a command's arguments (`\\mathcal` and a space:
   * `{}`), which are still there: one typed where it stands goes over it.
   */
  auto: string;
};

/** The text of the block before the caret, atoms as `ATOM`; null where there is no caret to read. */
function textBefore(state: EditorState): { text: string; start: number } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const $head = selection.$head;
  if (!$head.parent.isTextblock) return null;
  return {
    text: $head.parent.textBetween(0, $head.parentOffset, undefined, ATOM),
    start: $head.start(),
  };
}

/** Whether the caret is in code (`\texttt`), where formula shortcuts and suggestions are off. */
const inCode = (state: EditorState) =>
  [...state.selection.$head.marks(), ...(state.storedMarks ?? [])].some(
    (m) => m.type.name === 'texttt',
  );

export const habits: PagesFeature = {
  name: 'habits',
  mount(env) {
    const { bridge, source } = env;
    const id = `pg-cmds-${++serial}`;
    /** The list as shown: where the backslash is, the letters after it, what is offered. */
    let shown: {
      at: number;
      letters: string;
      items: Command[];
      active: number;
      /** The list is of the paper's keys, for an argument being typed: what it is called. */
      keys?: string;
    } | null = null;
    /** The backslash the person typed and the list is for. */
    let armed: number | null = null;
    /** A backslash whose list the person put away with Escape: no list for it again. */
    let dismissed: number | null = null;
    /** The paper's own commands, read when a list is first opened for a typed backslash. */
    let paper: Command[] | null = null;
    /** Marks a typed `\emph{` started and a `}` has not ended yet: the innermost last. */
    let open: { mark: MarkName; at: number }[] = [];
    let box: HTMLElement | null = null;
    /** What the list's own live region says: the count and the first command (see `announce`). */
    let live: HTMLElement | null = null;
    /** A formula or a command's arguments being typed: nothing is made of it until it closes. */
    let pending: Pending | null = null;
    /** The page is making something of what was typed: the caret's moves meanwhile are its own. */
    let making = false;
    /** The list of keys was put away with Escape, for the argument being typed. */
    let keysAway = false;
    /** The notice that stays (`note`): what was kept as text and where, as the document moves. */
    let kept: { from: number; to: number; word: string; message: string } | null = null;

    const say = (message: string) => {
      kept = null;
      source.say?.(message);
    };
    const commands = () => (paper ??= paperCommands(source.ytext.toString()));

    /** The caret goes just after what stands at `at` (a formula or a command made there). */
    const after = (view: EditorView, at: number, more = 0) => {
      const node = view.state.doc.nodeAt(at);
      const to = Math.min(at + (node?.nodeSize ?? 0) + more, view.state.doc.content.size);
      view.dispatch(
        view.state.tr.setSelection(Selection.near(view.state.doc.resolve(to), 1)).scrollIntoView(),
      );
    };

    /** An atom that has just been made opens into its LaTeX, for the arguments to be filled in. */
    const openAtom = (view: EditorView, at: number) => {
      const node = view.state.doc.nodeAt(at);
      if (!node?.isAtom) return;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)));
      // The atoms open on Enter when selected (math.ts, command.ts): the same key, as it is sent.
      view.dom.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    };

    /**
     * The field a command with arguments chosen from the list just opened into: the caret goes
     * between its first braces, and a brace typed where the same brace stands goes over it
     * (G1-F24: the caret was after `{}`, and "F}" typed next made `\mathcal{}F}`, not valid).
     */
    const fill = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLTextAreaElement) || !field.classList.contains(MINI_CLASS)) return;
      const first = field.value.indexOf('{}');
      if (first < 0) return;
      field.setSelectionRange(first + 1, first + 1);
      const over = (e: KeyboardEvent) => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        const { selectionStart: a, selectionEnd: b, value } = field;
        if (a !== b || (e.key !== '{' && e.key !== '}') || value[a] !== e.key) return;
        e.preventDefault();
        field.setSelectionRange(a + 1, a + 1);
      };
      field.addEventListener('keydown', over);
      field.addEventListener('blur', () => field.removeEventListener('keydown', over), {
        once: true,
      });
    };

    /**
     * Put LaTeX where the typed text between `from` and `to` stands, as a step of the undo history
     * of its own. False, and the text left, if the source would not read as it did.
     */
    const make = (view: EditorView, from: number, to: number, latex?: string, group = false) => {
      const { undo } = source;
      undo.stopCapturing();
      const done = bridge.replaceTyped(view.state, from, to, latex, group);
      undo.stopCapturing();
      return done;
    };

    /** Type `text` at `from` (to `to`, which it replaces) as the keyboard does. */
    const type = (view: EditorView, text: string, from: number, to = from) => {
      view.dispatch(view.state.tr.insertText(text, from, to));
      const end = Math.min(from + text.length, view.state.doc.content.size);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    };

    // ---- the notice that stays ----------------------------------------------------------
    /**
     * Say that the typed words between `from` and `to` were kept as text, in a notice that stays
     * while the caret is in their paragraph, with an Undo that removes those words.
     */
    const note = (view: EditorView, from: number, to: number, message: string) => {
      const word = view.state.doc.textBetween(from, to, undefined, ATOM);
      kept = { from, to, word, message };
      source.say?.(message, {
        label: `Undo: remove ${word}`,
        undo: () => unkeep(view),
      });
    };

    /** Where the kept words stand now: where they were followed to, or the nearest in the block. */
    const keptAt = (state: EditorState) => {
      if (!kept) return null;
      const size = state.doc.content.size;
      const from = Math.min(kept.from, size);
      const to = Math.min(kept.to, size);
      if (from < to && state.doc.textBetween(from, to, undefined, ATOM) === kept.word)
        return { from, to };
      const $from = state.doc.resolve(from);
      if (!$from.parent.isTextblock) return null;
      const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, ATOM);
      let best = -1;
      for (let i = text.indexOf(kept.word); i >= 0; i = text.indexOf(kept.word, i + 1))
        if (best < 0 || Math.abs(i - $from.parentOffset) < Math.abs(best - $from.parentOffset))
          best = i;
      if (best < 0) return null;
      return { from: $from.start() + best, to: $from.start() + best + kept.word.length };
    };

    /** The notice's Undo removes the literal command in its own undo step. */
    const unkeep = (view: EditorView) => {
      const was = kept;
      const at = keptAt(view.state);
      if (!was || !at) return;
      const state = view.state;
      source.undo.stopCapturing();
      making = true;
      view.dispatch(state.tr.delete(at.from, at.to));
      making = false;
      source.undo.stopCapturing();
      view.focus();
      if (view.state.doc !== state.doc) say(`Removed typed text: ${was.word}`);
    };

    // ---- LaTeX being typed: a `$` or a `{` open -------------------------------------------
    /** The pending LaTeX, if the caret stands in it and it still reads as one being typed. */
    const active = (state: EditorState) => {
      const read = pending && (pending.inline || !inCode(state)) ? textBefore(state) : null;
      if (!pending || !read || !read.text.startsWith(pending.prefix + pending.opener)) return null;
      const rest = read.text.slice(pending.prefix.length);
      if (rest.includes(ATOM)) return null;
      if (!pending.item)
        return dollarOpen(rest) ? { read, rest, at: read.start + pending.prefix.length } : null;
      if (!pending.inline || pending.inline === 'groups') {
        const g = groupsTyped(rest.slice(pending.opener.length - 1), pending.inline === 'groups');
        if (g.over || (!g.open && g.closed >= argsOf(pending.item))) return null;
      }
      return { read, rest, at: read.start + pending.prefix.length };
    };

    /** LaTeX starts being typed at the end of `prefix` (the block's text before it). */
    const begin = (prefix: string, opener: string, item: Command | null, auto = '') => {
      pending = { prefix, opener, item, seen: opener, told: false, auto };
      keysAway = false;
    };

    /** How much of the braces the page put after the caret still stands there. */
    const ahead = (state: EditorState, auto: string) => {
      const { $head } = state.selection;
      const at = $head.parentOffset;
      const end = Math.min(at + auto.length, $head.parent.content.size);
      return auto && $head.parent.textBetween(at, end, undefined, ATOM) === auto ? auto.length : 0;
    };

    /** The caret goes over the brace the page put after it: the one just typed. */
    const over = (view: EditorView, was: Pending) => {
      was.auto = was.auto.slice(1);
      making = true;
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, view.state.selection.head + 1),
        ),
      );
      making = false;
    };

    /** The pending LaTeX was left open: say so if a command in it was kept as typed. */
    const left = () => {
      const was = pending;
      pending = null;
      if (!was || (!was.item && !was.told)) return;
      if (was.inline === 'star') {
        say(
          `Typed as text: ${was.seen}. It has no delimiter: type it again with one to make the command`,
        );
        return;
      }
      const close = typeof was.inline === 'object' ? was.inline.delimiter : was.item ? '}' : '$';
      say(
        `Typed as text: ${asTyped(was.seen)}. It has no closing ${close}: ` +
          `type it again with one to make ${was.item ? 'the command' : 'a formula'}`,
      );
    };

    /**
     * The command whose arguments were typed is made of exactly what was typed, from its
     * backslash at `at` to the caret. Kept as text, and said so, if it cannot stand there.
     */
    const finish = (view: EditorView, at: number) => {
      const was = pending;
      const item = was?.item;
      pending = null;
      if (!was || !item) return;
      // With the braces the page put after the caret for arguments not typed.
      const to = view.state.selection.head + ahead(view.state, was.auto);
      const words = asTyped(view.state.doc.textBetween(at, to, undefined, ATOM));
      const formula = item.choice.kind === 'formula';
      making = true;
      const done = make(view, at, to, was.inline ? undefined : formula ? `$${words}$` : words);
      if (done) after(view, at);
      making = false;
      if (!done) {
        say(`Typed as text: ${words}. It cannot be made here: add it in the source`);
        return;
      }
      if (item.choice.kind !== 'tool') {
        say(formula ? `Formula made from $${words}$` : `Command \\${item.name} inserted`);
        return;
      }
      if (item.choice.tool !== 'citation') {
        say(`${item.choice.tool === 'footnote' ? 'Footnote' : 'Reference'} ${words} inserted`);
        return;
      }
      // A key the bibliography has not is still the citation typed (drawn "[?]"), and said.
      const bib = bibliography();
      const missing = bib.known
        ? words
            .slice(words.indexOf('{') + 1, -1)
            .split(',')
            .map((k) => k.trim())
            .filter((k) => k && !(k in bib.entries))
        : [];
      say(
        `Citation ${words} inserted` +
          (missing.length ? `. ${missing.join(', ')}: not in the bibliography yet` : ''),
      );
    };

    // ---- `$…$` ---------------------------------------------------------------------------
    const dollar = (view: EditorView, from: number, to: number) => {
      if (inCode(view.state)) return false;
      const $from = view.state.doc.resolve(from);
      if (!$from.parent.isTextblock) return false;
      const typedBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, ATOM);
      const f = formulaBefore(typedBefore + '$');
      if (!f) {
        // A `$` that closes nothing may open a formula: nothing is made of what follows it
        // until its closing `$` (G1-F24).
        // Not `\$`, typed as the dollar sign it is in LaTeX.
        if (!/(?:^|[^\\])(?:\\\\)*\\$/.test(typedBefore)) begin(typedBefore, '$', null);
        return false;
      }
      // The `$` is typed as any is; the formula is made of the typed text after it.
      const state = view.state;
      pending = null;
      making = true;
      view.dispatch(state.tr.insertText('$', from, to));
      making = false;
      if (view.state.doc === state.doc) return true; // refused by the bridge, as typing it would be
      const open = $from.start() + f.at;
      const tex = asTyped(f.tex);
      making = true;
      const done = make(view, open, from + 1, `$${tex}$`);
      if (done) after(view, open);
      making = false;
      if (done) say(`Formula made from $${tex}$`);
      else say(`Typed as text: $${tex}$. It cannot be a formula here: add it in the source`);
      return true;
    };

    const finishWith = (view: EditorView, at: number, from: number, to: number, text: string) => {
      const state = view.state;
      making = true;
      view.dispatch(state.tr.insertText(text, from, to));
      making = false;
      if (view.state.doc !== state.doc) finish(view, at);
      return true;
    };

    const openDelimiter = (view: EditorView, from: number, to: number, delimiter: string) => {
      const was = pending!;
      const state = view.state;
      making = true;
      view.dispatch(state.tr.insertText(delimiter, from, to));
      making = false;
      const read = textBefore(view.state);
      if (view.state.doc === state.doc || !read) pending = null;
      else {
        // TeX shows an apostrophe as a curly quote. The caret follows the display but the
        // verbatim argument closes on the original delimiter key.
        was.opener = was.seen = read.text.slice(was.prefix.length);
        was.inline = { delimiter };
      }
      return true;
    };

    /**
     * A key typed in pending LaTeX. Nothing is made of it, but of the whole: the `}` that ends
     * the command's last argument makes the command; a key that is not `{` after an argument,
     * where more could follow, ends the command there.
     */
    const inPending = (
      view: EditorView,
      p: NonNullable<ReturnType<typeof active>>,
      from: number,
      to: number,
      text: string,
    ): boolean => {
      const was = pending!;
      if (!was.item) {
        if (text === '$') return dollar(view, from, to);
        if (text === '~') return tilde(view, from);
        // A command's name ends here: it stays as typed, and the page says so once.
        const c = /[A-Za-z@]/.test(text) ? null : commandBefore(p.read.text);
        if (c?.letters && !was.told) {
          was.told = true;
          say(`\\${c.letters} is kept as typed until the closing $ makes the formula`);
        }
        return false;
      }
      if (was.inline === 'star') {
        if (isDelimiter(text)) return openDelimiter(view, from, to, text);
        pending = null;
        keep(view, p.at, from, text);
        return true;
      }
      if (typeof was.inline === 'object') {
        return text === was.inline.delimiter ? finishWith(view, p.at, from, to, text) : false;
      }
      const need = argsOf(was.item);
      const rest = p.rest.slice(was.opener.length - 1);
      const literal = was.inline === 'groups';
      const g = groupsTyped(rest, literal);
      if (g.open) {
        if (text === '~' && !literal) return tilde(view, from);
        if (text !== '}') return false;
        const then = groupsTyped(rest + '}', literal);
        const last = !then.open && then.closed >= need;
        // Over the `}` the page put there, or typed as any key is.
        if (!then.open && was.auto[0] === '}' && ahead(view.state, was.auto)) over(view, was);
        else if (!last) return false;
        else return finishWith(view, p.at, from, to, text);
        if (last) finish(view, p.at);
        return true;
      }
      // Between two arguments: `{` opens the next one, anything else ends the command here.
      if (text === '{') {
        if (was.auto[0] !== '{' || !ahead(view.state, was.auto)) return false;
        over(view, was);
        return true;
      }
      if (was.inline) {
        pending = null;
        const words = view.state.doc.textBetween(p.at, from, undefined, ATOM);
        note(view, p.at, from, `Typed as text: ${words}. It still needs an argument`);
        return typed(view, from, to, text);
      }
      finish(view, p.at);
      const head = view.state.selection.head;
      if (!typed(view, head, head, text)) type(view, text, head);
      return true;
    };

    // ---- `~` -----------------------------------------------------------------------------
    /**
     * A tie: the `~` is typed as any key is, and made what TeX makes of it (a non-breaking space,
     * which the source writes as `~`) in a step of its own: undo gives back the tilde typed.
     */
    const tilde = (view: EditorView, from: number) => {
      const state = view.state;
      making = true;
      view.dispatch(state.tr.insertText('~', from, from));
      if (view.state.doc !== state.doc) {
        const { undo } = source;
        undo.stopCapturing();
        view.dispatch(view.state.tr.insertText('\u00a0', from, from + 1));
        undo.stopCapturing();
      }
      making = false;
      return true;
    };

    // ---- `\` and letters -----------------------------------------------------------------
    const close = () => {
      shown = null;
      box?.remove();
      box = null;
    };

    /** The list for the text before the caret, or null: none, or none that was asked for. */
    const want = (state: EditorState, prev: EditorState | null) => {
      if (active(state)) return null;
      const read = textBefore(state);
      const c = read && commandBefore(read.text);
      if (!c || !read) {
        armed = dismissed = null;
        return null;
      }
      const at = read.start + c.at;
      // A list is for a backslash that was typed: the character that was just typed is one.
      if (armed !== at && dismissed !== at) {
        const was = prev && state.doc !== prev.doc ? textBefore(prev) : null;
        if (
          c.letters === '' &&
          was &&
          was.text === read.text.slice(0, -1) &&
          was.start === read.start
        )
          armed = at;
        else return null;
      }
      if (dismissed === at || armed !== at || inCode(state)) return null;
      return { at, letters: c.letters };
    };

    const render = (view: EditorView) => {
      if (!shown) return;
      const host = view.dom.closest<HTMLElement>('[data-ui]') ?? document.body;
      if (!box) {
        box = document.createElement('div');
        box.className = 'pg-cmds';
        box.id = id;
        box.setAttribute('role', 'listbox');
        box.setAttribute('aria-label', 'LaTeX commands');
        // Pressing an option must not take the caret out of the text.
        box.addEventListener('mousedown', (e) => e.preventDefault());
        box.addEventListener('click', (e) => {
          const el = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
          if (el && shown) accept(view, Number(el.dataset.index));
        });
        host.append(box);
      }
      const rows = shown.items.map((c, i) => {
        const row = document.createElement('div');
        row.id = `${id}-${i}`;
        row.className = 'pg-cmd';
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === shown!.active));
        row.dataset.index = String(i);
        row.dataset.command = c.name;
        const name = document.createElement('span');
        name.className = 'pg-cmd-name';
        name.textContent = c.choice.kind === 'key' ? c.name : `\\${c.name}`;
        const detail = document.createElement('span');
        detail.className = 'pg-cmd-detail';
        detail.textContent = c.detail;
        row.append(name, detail);
        return row;
      });
      box.setAttribute('aria-label', shown.keys ?? 'LaTeX commands');
      box.replaceChildren(...rows);
      const caret = view.coordsAtPos(view.state.selection.head);
      const width = box.offsetWidth || 260;
      box.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - width - 8))}px`;
      box.style.top = `${caret.bottom + 4}px`;
    };

    /**
     * The galley stays a multi-line textbox; while the list is open it says which list it
     * controls and which option is active (both valid on a textbox), and not otherwise.
     */
    const announceActive = (view: EditorView) => {
      const dom = view.dom;
      if (shown) {
        dom.setAttribute('aria-controls', id);
        dom.setAttribute('aria-autocomplete', 'list');
        dom.setAttribute('aria-activedescendant', `${id}-${shown.active}`);
      } else {
        dom.removeAttribute('aria-controls');
        dom.removeAttribute('aria-autocomplete');
        dom.removeAttribute('aria-activedescendant');
      }
    };

    /** What the person hears when the list opens, and again when its count or first command changes. */
    const announce = () => {
      if (!live) return;
      const first = shown?.items[0];
      const n = shown?.items.length ?? 0;
      const text =
        !shown || !first
          ? ''
          : shown.keys
            ? `${n} ${n === 1 ? 'key' : 'keys'}; ${first.name}, ${first.detail}`
            : `${n} LaTeX command${n === 1 ? '' : 's'}; \\${first.name}, ${first.detail}`;
      if (live.textContent !== text) live.textContent = text;
    };

    /** Where in the shared text the typed letters of a command stand, for a window to take them. */
    const place = (view: EditorView, at: number, to: number) => ({
      anchor: toSrc(bridge.model, view.state.doc, at, 1),
      head: toSrc(bridge.model, view.state.doc, to, -1),
    });

    /** Keep the command literal. The delimiter starts a new undo step on the escaped text. */
    const keep = (view: EditorView, at: number, to: number, then = '') => {
      source.undo.stopCapturing();
      if (then) type(view, then, to);
      const word = view.state.doc.textBetween(at, to, undefined, ATOM);
      note(view, at, to, TYPED_AS_TEXT(word));
    };

    /** Start a mark where the typed letters (and the key that ended them) were. */
    const start = (view: EditorView, name: string, mark: MarkName, at: number, to: number) => {
      if (!make(view, at, to, `\\${mark}{}`, true)) {
        say(`\\${name} cannot go in here. Add it in the source.`);
        return;
      }
      const type_ = view.state.schema.marks[mark];
      if (!type_) return;
      const tr = view.state.tr.setSelection(
        Selection.near(view.state.doc.resolve(Math.min(at, view.state.doc.content.size)), 1),
      );
      view.dispatch(tr.addStoredMark(type_.create()));
      open.push({ mark, at: view.state.selection.head });
      say(`\\${name} started. Type its text, then } to end it`);
    };

    /**
     * A command is chosen, from the list (`trigger` null) or by the key that ended its name: the
     * node for it where the typed letters between `at` and `to` are. A space or a brace is typed
     * as any key is first, and goes into the same step: undo gives back what was typed.
     */
    const complete = (
      view: EditorView,
      item: Command,
      at: number,
      to: number,
      trigger: ' ' | '{' | null,
    ) => {
      armed = null;
      close();
      announceActive(view);
      announce();
      const { choice } = item;
      if (choice.kind === 'tool') {
        if (
          choice.tool === 'citation' ||
          choice.tool === 'reference' ||
          choice.tool === 'footnote'
        ) {
          // The letters stay where they are, and the window takes them in place (the place is
          // theirs: in a paragraph just opened with Enter nothing else holds it). Cancelled, they
          // are the text they were.
          const word = view.state.doc.textBetween(at, to, undefined, ATOM);
          source.tool?.(choice.tool, place(view, at, to), () =>
            cancelled(view, item, at, to, word),
          );
        } else {
          // A footnote, a heading or a figure splits or ends the paragraph: the letters go first.
          view.dispatch(view.state.tr.delete(at, to));
          source.tool?.(choice.tool);
        }
        return true;
      }
      const spaced = trigger === ' ';
      if (choice.kind === 'mark') {
        if (trigger) type(view, trigger, to);
        start(view, item.name, choice.mark, at, to + (trigger ? 1 : 0));
        return true;
      }
      if (choice.kind === 'tilde') {
        source.undo.stopCapturing();
        type(view, `~${trigger ?? ''}`, at, to);
        source.undo.stopCapturing();
        return true;
      }
      if (choice.kind === 'key') return false;
      const latex = choice.kind === 'formula' ? `$${choice.tex}$` : choice.tex;
      // A space after a command with no argument stays, after what is made. One with arguments
      // is here when chosen from the list, and its field opens on the first of them (typed
      // straight on, its arguments are typed on in the text: `afterWord`).
      const end = to + (spaced ? 1 : 0);
      if (spaced) type(view, ' ', to);
      making = true;
      const done = make(view, at, end, latex + (spaced && !choice.open ? ' ' : ''));
      if (done && !choice.open) after(view, at, spaced ? 1 : 0);
      making = false;
      if (!done) {
        say(`${'\\' + item.name} cannot go in here. Add it in the source.`);
        return true;
      }
      if (choice.open) {
        openAtom(view, at);
        fill();
      }
      say(
        choice.kind === 'formula'
          ? `Formula made from ${latex}`
          : `Command \\${item.name} inserted`,
      );
      return true;
    };

    /**
     * The window a command opened from the list was closed with nothing inserted. The letters
     * typed are given back as LaTeX: the command, with no key yet, if its whole name was typed;
     * else they are kept as text, and said so (G1-F24: never `\textbackslash{}cite` unsaid).
     */
    const cancelled = (view: EditorView, item: Command, at: number, to: number, word: string) => {
      if (view.isDestroyed) return;
      const { doc } = view.state;
      if (to > doc.content.size || doc.textBetween(at, to, undefined, ATOM) !== word) return;
      if (word !== `\\${item.name}`) {
        note(view, at, to, TYPED_AS_TEXT(word));
        return;
      }
      const { selection } = view.state;
      // The dialog can give focus back before this callback. Preserve the mapped caret if the
      // writer has already typed past the command.
      const stillAtCommand = selection.empty && selection.head >= at && selection.head <= to;
      making = true;
      const done = make(view, at, to, `${word}{}`);
      if (done && stillAtCommand) after(view, at);
      making = false;
      if (done) say(`${word}{} kept as typed, with no key yet. Enter on it to give it one`);
      else note(view, at, to, TYPED_AS_TEXT(word));
    };

    /** Choose option `i` of the list: the node for it where the typed letters are. */
    const accept = (view: EditorView, i: number) => {
      const list = shown;
      const item = list?.items[i];
      if (!list || !item || !textBefore(view.state)) return false;
      if (item.choice.kind === 'key') {
        // The key in place of the letters typed of it, and the brace that ends the command.
        const p = active(view.state);
        if (!p) return false;
        const head = view.state.selection.head;
        making = true;
        view.dispatch(view.state.tr.insertText(`${item.name}}`, list.at, head));
        making = false;
        finish(view, p.at);
        return true;
      }
      return complete(view, item, list.at, view.state.selection.head, null);
    };

    /**
     * A key typed after a command's letters. A space or a brace after a whole known command
     * completes it; any other key (or a word that is no command) ends the word, which is kept as
     * text, and said so.
     */
    const afterWord = (view: EditorView, head: number, text: string) => {
      const read = textBefore(view.state);
      const c = read && commandBefore(read.text);
      if (!read || !c || !c.letters) return false;
      const at = read.start + c.at;
      if (armed !== at) return false;
      armed = null;
      close();
      announceActive(view);
      announce();
      const known = text === ' ' || text === '{' ? knownCommand(c.letters, commands()) : null;
      if (known && text === '{' && typedOn(known)) {
        // Its arguments are typed on, in the text: the command is made of them at their last
        // `}`, of exactly what was typed (G1-F24). The `{` is typed as any key is.
        begin(read.text.slice(0, c.at), `\\${c.letters}{`, known);
        return false;
      }
      if (known && text === ' ' && opens(known)) {
        // A space after a command that takes arguments asks for them: their braces are put in
        // the text, the caret in the first, and they are typed on as after a `{` (before, the
        // command's field opened with the caret after `{}`, and "F}" made `\\mathcal{}F}`).
        const braces = '{}'.repeat(argsOf(known));
        const state = view.state;
        making = true;
        view.dispatch(state.tr.insertText(braces, head));
        if (view.state.doc !== state.doc)
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, head + 1)));
        making = false;
        if (view.state.doc !== state.doc)
          begin(read.text.slice(0, c.at), `\\${c.letters}{`, known, braces.slice(1));
        return true;
      }
      if (known) return complete(view, known, at, head, text as ' ' | '{');
      keep(view, at, head, text);
      return true;
    };

    /** A command that takes arguments: its field opens, or its braces are typed on. */
    const opens = ({ choice }: Command) =>
      (choice.kind === 'formula' || choice.kind === 'command') && choice.open;

    /**
     * `\\begin{name}` typed in the text is kept as text (an environment is made with the
     * toolbar, or in the source): at its `}` the notice names all of it.
     */
    const environment = (view: EditorView, from: number, text: string) => {
      if (text !== '}' || !kept) return false;
      const read = textBefore(view.state);
      const m = read && /\\(?:begin|end)\{[A-Za-z*]+$/.exec(read.text);
      if (!read || !m) return false;
      const at = read.start + m.index;
      const where = keptAt(view.state);
      if (!where || where.from !== at) return false;
      const state = view.state;
      making = true;
      view.dispatch(state.tr.insertText('}', from, from));
      making = false;
      if (view.state.doc !== state.doc) note(view, at, from + 1, TYPED_AS_TEXT(`${m[0]}}`));
      return true;
    };

    /** A `}` typed where a mark that was started by typing is open: it ends the mark. */
    const closing = (view: EditorView, text: string) => {
      const top = open[open.length - 1];
      if (text !== '}' || !top) return false;
      const type_ = view.state.schema.marks[top.mark];
      const { selection } = view.state;
      const marks = view.state.storedMarks ?? selection.$head.marks();
      if (
        !type_ ||
        !selection.empty ||
        selection.head < top.at ||
        !marks.some((m) => m.type === type_)
      )
        return false;
      open.pop();
      view.dispatch(view.state.tr.removeStoredMark(type_));
      return true;
    };

    /** A command whose arguments are typed on in the text, and made a node at their last `}`. */
    const typedOn = ({ choice }: Command) =>
      choice.kind === 'formula' ||
      choice.kind === 'command' ||
      (choice.kind === 'tool' &&
        (choice.tool === 'citation' || choice.tool === 'reference' || choice.tool === 'footnote'));

    /** Begin a raw inline command on its actual opening delimiter, without inserting arguments. */
    const inlineAt = (view: EditorView, from: number, to: number, text: string) => {
      const read = textBefore(view.state);
      const c = read && commandBefore(read.text);
      if (!read || !c || read.start + c.at !== armed) return null;
      const name = c.letters;
      const groupCount = text === '{' ? INLINE_GROUPS.get(name) : undefined;
      const starred = name === 'verb' && text === '*';
      const delimited =
        (name === 'verb' || (name === 'lstinline' && text !== '[')) && isDelimiter(text);
      if (!groupCount && !starred && !delimited) return null;
      if (commands().some((command) => command.name === name)) return null;
      const opener = `\\${name}${delimited ? '' : text}`;
      begin(read.text.slice(0, c.at), opener, {
        name,
        detail: '',
        text: true,
        choice: { kind: 'command', tex: `\\${name}${'{}'.repeat(groupCount ?? 0)}`, open: false },
      });
      armed = null;
      if (delimited) return openDelimiter(view, from, to, text);
      pending!.inline = groupCount ? 'groups' : 'star';
      return false;
    };

    const typed = (view: EditorView, from: number, to: number, text: string): boolean => {
      if (from !== to || view.composing || !env.editable() || text.length !== 1) return false;
      const p = active(view.state);
      if (p) return inPending(view, p, from, to, text);
      if (closing(view, text)) return true;
      const letter = /[A-Za-z@]/.test(text);
      const inline = !letter && armed !== null ? inlineAt(view, from, to, text) : null;
      if (inline !== null) return inline;
      if (environment(view, from, text)) return true;
      if (text === '$' && dollar(view, from, to)) return true;
      if (inCode(view.state)) return false;
      if (text === '~') return tilde(view, from);
      return !letter && afterWord(view, from, text);
    };

    /** The list of the paper's keys for the argument being typed, or null. */
    const keys = (state: EditorState) => {
      const p = active(state);
      const tool = pending?.item?.choice.kind === 'tool' ? pending.item.choice.tool : null;
      if (!p || (tool !== 'citation' && tool !== 'reference') || keysAway) return null;
      const open = p.rest.lastIndexOf('{') + 1;
      const k = keyBefore(p.rest.slice(open));
      if (!k) return null;
      const cite = tool === 'citation';
      const all = cite
        ? bibliography().entries
        : Object.fromEntries(
            Object.entries(numbers().labels).map(([key, l]) => [key, `number ${l.number}`]),
          );
      const items = keyList(k.letters, all);
      if (!items.length) return null;
      return {
        at: p.at + open + k.at,
        letters: k.letters,
        items,
        keys: cite ? 'Keys of the bibliography' : 'Labels of the paper',
      };
    };

    const update = (view: EditorView, prev: EditorState) => {
      // The notice that stays goes when the caret leaves the paragraph of what it is about.
      if (kept && !making) {
        const at = keptAt(view.state);
        const $head = view.state.selection.$head;
        if (!at || view.state.doc.resolve(at.from).start() !== $head.start()) {
          const { message } = kept;
          kept = null;
          source.unsay?.(message);
        } else Object.assign(kept, at);
      }
      // LaTeX being typed is followed while the caret is in it, and said if it is left open.
      if (pending && !making) {
        const p = active(view.state);
        const read = textBefore(view.state);
        const whole = pending.prefix + pending.opener;
        if (p) pending.seen = p.rest;
        else if (!read || !whole.startsWith(read.text)) left();
        // Its opening `$` or brace was deleted: there is nothing pending.
        else if (read.text.length < whole.length && view.state.doc !== prev.doc) pending = null;
      }
      const listed = env.editable() && !view.composing && !making ? keys(view.state) : null;
      if (listed) {
        const same = shown?.keys && shown.at === listed.at && shown.letters === listed.letters;
        shown = { ...listed, active: same ? Math.min(shown!.active, listed.items.length - 1) : 0 };
        render(view);
        announceActive(view);
        announce();
        return;
      }
      const asked = env.editable() && !view.composing ? want(view.state, prev) : null;
      // A mark the person started lasts while the caret stays in what they type into it.
      if (open.length && view.state.selection.head < open[open.length - 1]!.at) open = [];
      if (!asked) {
        close();
        announceActive(view);
        announce();
        return;
      }
      const items = commandList(asked.letters, commands());
      if (!items.length) {
        close();
        announceActive(view);
        announce();
        return;
      }
      const was = shown;
      const same = was && was.at === asked.at && was.letters === asked.letters;
      shown = {
        at: asked.at,
        letters: asked.letters,
        items,
        active: same ? Math.min(was.active, items.length - 1) : 0,
      };
      render(view);
      announceActive(view);
      announce();
    };

    const down = (view: EditorView, event: KeyboardEvent) => {
      if (!shown || view.composing) return false;
      if (event.ctrlKey || event.metaKey || event.altKey) return false;
      const n = shown.items.length;
      switch (event.key) {
        case 'ArrowDown':
        case 'ArrowUp': {
          event.preventDefault();
          shown = {
            ...shown,
            active: (shown.active + (event.key === 'ArrowDown' ? 1 : n - 1)) % n,
          };
          render(view);
          announceActive(view);
          return true;
        }
        case 'Enter':
        case 'Tab':
          if (event.shiftKey) return false;
          event.preventDefault();
          return accept(view, shown.active);
        case 'Escape': {
          event.preventDefault();
          if (shown.keys) {
            // The list of keys is put away; what was typed stays, and `}` still ends it.
            keysAway = true;
            close();
            announceActive(view);
            announce();
            return true;
          }
          const { at } = shown;
          dismissed = at;
          armed = null;
          close();
          announceActive(view);
          announce();
          keep(view, at, view.state.selection.head);
          return true;
        }
        default:
          return false;
      }
    };

    const plugin = new Plugin({
      key,
      // What the notice is about is followed as the document changes.
      state: {
        init: () => null,
        apply(tr) {
          if (kept && tr.docChanged) {
            kept.from = tr.mapping.map(kept.from, 1);
            kept.to = tr.mapping.map(kept.to, -1);
          }
          return null;
        },
      },
      props: {
        handleTextInput: typed,
        handleKeyDown: down,
      },
      view: (view) => {
        live = document.createElement('div');
        live.className = 'pg-cmds-live';
        live.setAttribute('role', 'status');
        live.setAttribute('aria-live', 'polite');
        live.setAttribute('aria-atomic', 'true');
        env.root.append(live);
        announceActive(view);
        const reflow = () => shown && render(view);
        window.addEventListener('scroll', reflow, true);
        window.addEventListener('resize', reflow);
        return {
          update: (v, prev) => update(v, prev),
          destroy() {
            window.removeEventListener('scroll', reflow, true);
            window.removeEventListener('resize', reflow);
            live?.remove();
            live = null;
            close();
          },
        };
      },
    });

    return {
      plugins: [plugin],
      // The list's keys come before the view's own: an arrow key moves through it, not the caret.
      keys: { down },
      destroy: close,
    };
  },
};
