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
// Escape, or a space typed after the letters, keeps them as text. The page tells once what it
// does with typed backslashes, as Overleaf's visual editor does not need to: there they are
// commands; here a backslash that nothing made a command of is a character.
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
  paperCommands,
} from '../habits';

const key = new PluginKey('habits');
let serial = 0;

/** What the page says once, of a backslash that was not made a command. */
const KEPT =
  'Kept as text. Pages writes a typed backslash as a character; to write LaTeX by hand, use Source.';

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
    /** What the last update found asked for: where the backslash was and the letters after it. */
    let last: { at: number; letters: string } | null = null;
    /** A backslash whose list the person put away with Escape: no list for it again. */
    let dismissed: number | null = null;
    /** The paper's own commands, read when a list is first opened for a typed backslash. */
    let paper: Command[] | null = null;
    let told = false;
    let box: HTMLElement | null = null;

    const say = (message: string) => source.say?.(message);
    const tellOnce = () => {
      if (told) return;
      told = true;
      // Said once the typed text has gone into the shared text, which clears what the view said
      // (PagesView: cleared when the text changes): that is just after the editor's update.
      queueMicrotask(() => say(KEPT));
    };

    /** The caret goes just after what stands at `at` (a formula or a command made there). */
    const after = (view: EditorView, at: number) => {
      const node = view.state.doc.nodeAt(at);
      const to = Math.min(at + (node?.nodeSize ?? 0), view.state.doc.content.size);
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
    const make = (view: EditorView, from: number, to: number, latex: string) => {
      const { undo } = source;
      undo.stopCapturing();
      const done = bridge.replaceTyped(view.state, from, to, latex);
      undo.stopCapturing();
      return done;
    };

    // ---- `$…$` ---------------------------------------------------------------------------
    const dollar = (view: EditorView, from: number, to: number, text: string) => {
      if (text !== '$' || from !== to || view.composing || !env.editable()) return false;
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

    /** The galley says which option is active, and which list it has. */
    const announceActive = (view: EditorView) => {
      if (shown) {
        view.dom.setAttribute('aria-controls', id);
        view.dom.setAttribute('aria-autocomplete', 'list');
        view.dom.setAttribute('aria-activedescendant', `${id}-${shown.active}`);
      } else {
        view.dom.removeAttribute('aria-controls');
        view.dom.removeAttribute('aria-autocomplete');
        view.dom.removeAttribute('aria-activedescendant');
      }
    };

    const update = (view: EditorView, prev: EditorState) => {
      const asked = env.editable() && !view.composing ? want(view.state, prev) : null;
      const was = shown;
      const typed = last;
      last = asked;
      if (!asked) {
        // Typed past the letters (a space, a brace): they stay as text, and the page says what it
        // does, once. A command nothing was offered for is the same: `\textsc{` is text here.
        if (typed?.letters && view.state.doc !== prev.doc) {
          const read = textBefore(view.state);
          const word = `\\${typed.letters}`;
          const at = read && typed.at - read.start;
          if (
            read &&
            at !== null &&
            /^[ {]/.test(read.text.slice(at + word.length, at + word.length + 1)) &&
            read.text.startsWith(word, at)
          )
            tellOnce();
        }
        close();
        announceActive(view);
        return;
      }
      paper ??= paperCommands(source.ytext.toString());
      const items = commandList(asked.letters, paper);
      if (!items.length) {
        close();
        announceActive(view);
        return;
      }
      const same = was && was.at === asked.at && was.letters === asked.letters;
      shown = {
        at: asked.at,
        letters: asked.letters,
        items,
        active: same ? Math.min(was.active, items.length - 1) : 0,
      };
      render(view);
      announceActive(view);
    };

    /** Choose option `i` of the list: the node for it where the typed letters are. */
    const accept = (view: EditorView, i: number) => {
      const list = shown;
      const read = textBefore(view.state);
      const item = list?.items[i];
      if (!list || !item || !read) return false;
      const from = list.at;
      const to = view.state.selection.head;
      armed = null;
      close();
      announceActive(view);
      const { choice } = item;
      if (choice.kind === 'tool') {
        view.dispatch(view.state.tr.delete(from, to));
        source.tool?.(choice.tool);
        return true;
      }
      const latex = choice.kind === 'formula' ? `$${choice.tex}$` : choice.tex;
      if (!make(view, from, to, latex)) {
        say(`${'\\' + item.name} cannot go in here. Add it in the source.`);
        return true;
      }
      if (choice.open) openAtom(view, from);
      else after(view, from);
      say(
        choice.kind === 'formula'
          ? `Formula made from ${latex}`
          : `Command \\${item.name} inserted`,
      );
      return true;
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
          dismissed = shown.at;
          armed = null;
          close();
          announceActive(view);
          tellOnce();
          return true;
        }
        default:
          return false;
      }
    };

    const plugin = new Plugin({
      key,
      props: {
        handleTextInput: dollar,
        handleKeyDown: down,
      },
      view: (view) => {
        const place = () => shown && render(view);
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        return {
          update: (v, prev) => update(v, prev),
          destroy() {
            window.removeEventListener('scroll', place, true);
            window.removeEventListener('resize', place);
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
