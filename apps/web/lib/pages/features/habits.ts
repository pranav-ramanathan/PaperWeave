// Pages feature: LaTeX habits on the page (G1-F10; habits.ts has the rules).
//
// `$…$`. Typing a closing `$` after an opening one and some maths makes an inline formula, the
// node the Equation tool inserts, with exactly the TeX typed in it, and the caret after it. The
// `$` is typed first, as any key is, and the formula is made of the typed text in a step of its
// own (the undo history is cut before it and after it): undoing it gives back the text as it was
// typed, `\$x\$`, as an input rule's undo does. A `$` nothing closes stays text, escaped as it
// always was. In `\texttt` nothing is made: the text there carries a mark, and the bridge only
// replaces plain words (`Bridge.replaceTyped`). The view says "Formula made from $…$".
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
// What is kept as text says so: "Typed as text: \word. Undo to keep it as a command", at the
// character that ended the word (a space, a brace, Escape). Undo gives the command (`keepTyped`).
//
// The list is a combobox (the galley's role while it can be offered), says how many commands it
// offers and which is first, and in text offers text commands before maths ones (habits.ts).
import { toSrc } from '@paperweave/bridge';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { PagesFeature } from '../feature';
import {
  ATOM,
  type Command,
  commandBefore,
  commandList,
  formulaBefore,
  knownCommand,
  type MarkName,
  paperCommands,
} from '../habits';

const key = new PluginKey('habits');
let serial = 0;

/** What the page says of a typed `\\word` that was kept as text. */
const TYPED_AS_TEXT = (word: string) => `Typed as text: ${word}. Undo to keep it as a command`;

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

/** Whether the caret is in code (`\texttt`), where a backslash and a dollar sign are text. */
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
    let shown: { at: number; letters: string; items: Command[]; active: number } | null = null;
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

    const say = (message: string) => source.say?.(message);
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
     * Put LaTeX where the typed text between `from` and `to` stands, as a step of the undo history
     * of its own. False, and the text left, if the source would not read as it did.
     */
    const make = (view: EditorView, from: number, to: number, latex: string, group = false) => {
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

    // ---- `$…$` ---------------------------------------------------------------------------
    const dollar = (view: EditorView, from: number, to: number, text: string) => {
      if (inCode(view.state)) return false;
      const $from = view.state.doc.resolve(from);
      if (!$from.parent.isTextblock) return false;
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ATOM) + '$';
      const f = formulaBefore(before);
      if (!f) return false;
      // The `$` is typed as any is; the formula is made of the typed text after it.
      const state = view.state;
      view.dispatch(state.tr.insertText('$', from, to));
      if (view.state.doc === state.doc) return true; // refused by the bridge, as typing it would be
      const open = $from.start() + f.at;
      if (!make(view, open, from + 1, `$${f.tex}$`)) return true;
      after(view, open);
      say(`Formula made from $${f.tex}$`);
      return true;
    };

    // ---- `~` -----------------------------------------------------------------------------
    /**
     * A tie: the `~` is typed as any key is, and made what TeX makes of it (a non-breaking space,
     * which the source writes as `~`) in a step of its own: undo gives back the tilde typed.
     */
    const tilde = (view: EditorView, from: number) => {
      const state = view.state;
      view.dispatch(state.tr.insertText('~', from, from));
      if (view.state.doc === state.doc) return true; // refused by the bridge
      const { undo } = source;
      undo.stopCapturing();
      view.dispatch(view.state.tr.insertText('\u00a0', from, from + 1));
      undo.stopCapturing();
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
      const read = textBefore(state);
      const c = read && !inCode(state) ? commandBefore(read.text) : null;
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
      if (dismissed === at || armed !== at) return null;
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
        name.textContent = `\\${c.name}`;
        const detail = document.createElement('span');
        detail.className = 'pg-cmd-detail';
        detail.textContent = c.detail;
        row.append(name, detail);
        return row;
      });
      box.replaceChildren(...rows);
      const caret = view.coordsAtPos(view.state.selection.head);
      const width = box.offsetWidth || 260;
      box.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - width - 8))}px`;
      box.style.top = `${caret.bottom + 4}px`;
    };

    /**
     * The galley is a combobox (a text with a list of commands to choose from): it says whether
     * the list is open and which option is active, and what it controls.
     */
    const announceActive = (view: EditorView) => {
      const dom = view.dom;
      if (env.editable()) {
        dom.setAttribute('role', 'combobox');
        dom.setAttribute('aria-haspopup', 'listbox');
        dom.setAttribute('aria-expanded', String(!!shown));
        // A combobox has no `aria-multiline` (axe: aria-allowed-attr); the text is still many lines.
        dom.removeAttribute('aria-multiline');
      }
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
      const text =
        shown && first
          ? `${shown.items.length} LaTeX command${shown.items.length === 1 ? '' : 's'}; \\${first.name}, ${first.detail}`
          : '';
      if (live.textContent !== text) live.textContent = text;
    };

    /** Where in the shared text the typed letters of a command stand, for a window to take them. */
    const place = (view: EditorView, at: number, to: number) => ({
      anchor: toSrc(bridge.model, view.state.doc, at, 1),
      head: toSrc(bridge.model, view.state.doc, to, -1),
    });

    /**
     * Keep the typed `\word` between `at` and `to` as the text it is, saying so. One undo gives
     * the command back (`Bridge.keepTyped`). `then` is typed after, as the same step: the
     * character that ended the word.
     */
    const keep = (view: EditorView, at: number, to: number, then = '') => {
      const word = view.state.doc.textBetween(at, to, undefined, ATOM);
      source.undo.stopCapturing();
      const done = bridge.keepTyped(view.state, at, to);
      // The text is the same as it was, and the caret still stands after it.
      if (done) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to)));
      if (then) type(view, then, to);
      say(
        done
          ? TYPED_AS_TEXT(word)
          : `Typed as text: ${word}. A command here has to be made in the source.`,
      );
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
          source.tool?.(choice.tool, place(view, at, to));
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
      const latex = choice.kind === 'formula' ? `$${choice.tex}$` : choice.tex;
      // `{` after a command with arguments is the first of them: it goes into the step; after one
      // with none it is typed after, as text.
      const brace = trigger === '{' && choice.open;
      const end = to + (spaced || brace ? 1 : 0);
      if (spaced || brace) type(view, trigger!, to);
      if (!make(view, at, end, latex + (spaced ? ' ' : ''))) {
        say(`${'\\' + item.name} cannot go in here. Add it in the source.`);
        return true;
      }
      if (choice.open) openAtom(view, at);
      else after(view, at, spaced ? 1 : 0);
      if (trigger === '{' && !choice.open) type(view, '{', view.state.selection.head);
      say(
        choice.kind === 'formula'
          ? `Formula made from ${latex}`
          : `Command \\${item.name} inserted`,
      );
      return true;
    };

    /** Choose option `i` of the list: the node for it where the typed letters are. */
    const accept = (view: EditorView, i: number) => {
      const list = shown;
      const item = list?.items[i];
      if (!list || !item || !textBefore(view.state)) return false;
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
      if (known) return complete(view, known, at, head, text as ' ' | '{');
      keep(view, at, head, text);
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

    const typed = (view: EditorView, from: number, to: number, text: string) => {
      if (from !== to || view.composing || !env.editable() || text.length !== 1) return false;
      if (closing(view, text)) return true;
      if (text === '$' && dollar(view, from, to, text)) return true;
      if (inCode(view.state)) return false;
      if (text === '~') return tilde(view, from);
      if (/[A-Za-z@]/.test(text)) return false;
      return afterWord(view, from, text);
    };

    const update = (view: EditorView, prev: EditorState) => {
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
