// The visual editor: a Tiptap view of one file's LaTeX text, kept in step by the bridge. Used by
// the app's file page and by the /spike harness.
import {
  Bridge,
  type Command,
  type CommandResult,
  extensions,
  formulaText,
  fromSrc,
  LATEX_TYPE,
  pasteable,
  toSrc,
} from '@paperweave/bridge';
import {
  altEdit,
  captionText,
  DEFAULT_TRANSPARENT,
  cellText,
  escape,
  fieldText,
  floatParts,
  atomProblem,
  logoOf,
  quietOf,
  stray,
  strayAdvice,
  textMacroOf,
  type Span,
  tableEdit,
  type TableOp,
} from '@paperweave/latex';
import { Editor, Extension, type Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import katex from 'katex';
import * as Y from 'yjs';
import { bibliography, onBibliography } from './bibliography';
import { commentText } from './comment';
import { footnoteText } from './footnote';
import { pageNonce } from './nonce';
import { labelKey, markerOf } from './marker';
import { mathPlan, TOO_LONG_TITLE, tooLongText, TooLong } from './mathlimit';
import { numbers, onNumbers } from './numbers';
import { openDrawer, requestCompile, type ReviewTab } from './workspace-bus';

const CAPTION_PROBLEM =
  'A caption cannot hold an unescaped & or %, its braces must match, and it cannot end in a backslash. Write \\% for a percent sign. Edit it in the source for anything else.';
const ENV = /^\\begin\{(\w+)\*?\}([\s\S]*)\\end\{\1\*?\}$/;
const MULTILINE = new Set(['align', 'gather', 'multline', 'eqnarray', 'flalign', 'alignat']);

/** Environments the in-browser renderer can number row by row. */
const NUMBERED = new Set(['equation', 'align', 'gather', 'alignat']);
/** A number as LaTeX printed it, safe to put inside a `\\tag{}`. */
const tagged = (number: string | undefined) => (number ?? '??').replace(/[#$%&_{}~^\\]/g, '');

/**
 * LaTeX maths source as KaTeX wants it: no delimiters, no labels. With `numberOf`, each labelled
 * row carries the number LaTeX gave that label, the way the PDF shows it.
 */
function tex(src: string, numberOf?: (key: string) => string | undefined) {
  const env = ENV.exec(src);
  if (env) {
    if (numberOf && NUMBERED.has(env[1]) && env[2].includes('\\label{')) {
      const rows = env[2].replace(
        /\\label\{([^}]*)\}/g,
        (_, key: string) => `\\tag{${tagged(numberOf(key.trim()))}}`,
      );
      return `\\begin{${env[1]}*}${rows}\\end{${env[1]}*}`;
    }
    const inner = env[2].replace(/\\label\{[^}]*\}/g, '');
    return MULTILINE.has(env[1]) ? `\\begin{aligned}${inner}\\end{aligned}` : inner;
  }
  for (const [open, close] of [
    ['$$', '$$'],
    ['\\[', '\\]'],
    ['\\(', '\\)'],
    ['$', '$'],
  ])
    if (src.startsWith(open) && src.endsWith(close)) return src.slice(open.length, -close.length);
  return src;
}

/** Whether a formula's source is of the kind set on lines of its own. */
export const isDisplay = (src: string) => /^(\\begin\{|\\\[|\$\$)/.test(src.trim());

/**
 * Draw a formula into an element. `macros` are the paper's own; `numberOf` gives the number a
 * label has in the PDF. Throws what the renderer throws if the source cannot be drawn, and
 * `TooLong` (without calling the renderer) if it is too long to try.
 */
export function renderMath(
  dom: HTMLElement,
  src: string,
  opts: { macros?: Record<string, string>; numberOf?: (key: string) => string | undefined } = {},
) {
  const source = tex(src.trim(), opts.numberOf);
  const plan = mathPlan(source, opts.macros);
  if (!plan) throw new TooLong();
  katex.render(source, dom, {
    displayMode: isDisplay(src),
    throwOnError: true,
    // A copy: the renderer writes into what it is given.
    macros: { ...opts.macros },
    ...plan,
  });
}

/** The caret to the first (or last) place text can be typed, or with `extend` the selection out to it. */
function edge(view: EditorView, end: boolean, extend: boolean) {
  const { doc, selection } = view.state;
  const to = Selection.findFrom(doc.resolve(end ? doc.content.size : 0), end ? -1 : 1, true);
  if (!to) return false;
  const next = extend ? TextSelection.create(doc, selection.anchor, to.head) : to;
  view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
  return true;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

/**
 * `latex` with each of the paper's own word macros (`\\sys`, `\\sys{}`) as the word it prints,
 * except in a formula. A space the word ends in is not said twice when a space follows.
 */
function spoken(latex: string, words: Record<string, string>): string {
  const names = Object.keys(words);
  if (!names.length || !latex.includes('\\')) return latex;
  const found = new RegExp(
    `(${names.map((n) => n.replace(/\\/g, '\\\\')).join('|')})(?![a-zA-Z@])(?:\\{\\})?`,
    'g',
  );
  // \$ is a dollar sign; the rest of the pieces alternate between text and a formula.
  return latex
    .split(/(\\\$|\$[^$]*\$)/)
    .map((piece, i) =>
      i % 2
        ? piece
        : piece.replace(found, (all, name: string, at: number) => {
            const said = words[name]!;
            return /\s/.test(piece[at + all.length] ?? ' ') ? said.trimEnd() : said;
          }),
    )
    .join('');
}

/** What the person can ask, from the keyboard or the `/` menu, to insert. */
export type AskWhat =
  | 'reference'
  | 'citation'
  | 'footnote'
  | 'equation'
  | 'figure'
  | 'table'
  | 'heading'
  | 'bulleted'
  | 'numbered';

/**
 * The visual editor's keyboard shortcuts, in Tiptap's notation (`Mod` is ⌘ on macOS and Ctrl
 * elsewhere; `Alt` is ⌥). None is Option with a bare letter: on a Mac that types a character
 * (`@` on a German keyboard) or starts an accent. The toolbar shows these.
 */
export const VISUAL_SHORTCUTS = {
  bold: 'Mod-b',
  italic: 'Mod-i',
  undo: 'Mod-z',
  redo: 'Mod-Shift-z',
  compile: 'Mod-s',
  compileAlso: 'Mod-Enter',
  equation: 'Mod-Shift-e',
  reference: 'Mod-Alt-r',
  citation: 'Mod-Alt-k',
  footnote: 'Mod-Alt-f',
  figure: 'Mod-Alt-g',
  table: 'Mod-Alt-t',
  heading: 'Mod-Alt-1',
  bulleted: 'Mod-Shift-8',
  numbered: 'Mod-Shift-7',
} as const;

/**
 * The older Alt+letter shortcuts, still taken where Alt leaves the letter as it is (Windows,
 * Linux). On a Mac, Option turns the letter into another character, and that character is typed.
 */
export const ALT_KEYS: Record<string, AskWhat> = {
  '=': 'equation',
  r: 'reference',
  c: 'citation',
  o: 'footnote',
  g: 'figure',
  t: 'table',
  h: 'heading',
  l: 'bulleted',
  n: 'numbered',
};

/** What a paragraph that says only this becomes when a space is typed after it, as in Markdown. */
const MARKDOWN: Record<
  string,
  { level: 'section' | 'subsection' | 'subsubsection' } | { ordered: boolean }
> = {
  '#': { level: 'section' },
  '##': { level: 'subsection' },
  '###': { level: 'subsubsection' },
  '-': { ordered: false },
  '*': { ordered: false },
  '1.': { ordered: true },
};

/** The `/` menu: what can be inserted, and the words it is found by. */
const SLASH_ITEMS: { what: AskWhat; label: string; words: string }[] = [
  { what: 'heading', label: 'Heading', words: 'heading section title h1' },
  { what: 'bulleted', label: 'Bulleted list', words: 'bulleted list itemize ul' },
  { what: 'numbered', label: 'Numbered list', words: 'numbered list enumerate ol' },
  { what: 'equation', label: 'Equation', words: 'equation math formula' },
  { what: 'figure', label: 'Figure', words: 'figure picture image graphics' },
  { what: 'table', label: 'Table', words: 'table tabular grid' },
  { what: 'citation', label: 'Citation', words: 'citation cite bibliography' },
  { what: 'reference', label: 'Reference', words: 'reference ref label cross' },
  { what: 'footnote', label: 'Footnote', words: 'footnote note' },
];

/** The `/` menu's items that `query` (what was typed after the slash) finds. */
export function slashMatches(query: string) {
  const q = query.toLowerCase();
  return SLASH_ITEMS.filter(
    (item) =>
      !q ||
      item.words.split(' ').some((w) => w.startsWith(q)) ||
      item.label.toLowerCase().startsWith(q),
  );
}

/** Which tab of the review drawer shows a kind of mark. */
const REVIEW_TAB: Record<string, ReviewTab> = {
  thread: 'comments',
  proposal: 'changes',
  finding: 'language',
};

export function createVisual(opts: {
  element: HTMLElement;
  ytext: Y.Text;
  /** The person's one undo history, shared with their source editor. */
  undo: Y.UndoManager;
  label: string;
  /** A file of definitions: shown, but edited in the source editor only. */
  sourceOnly: boolean;
  /**
   * Pages shows in this view's place (`PAGES`), so the view is never on the screen: it is kept
   * for the tools that act through it. It then follows the text a moment after each change, not
   * in the task of the key that made it, and catches up before anything is asked of it.
   */
  rests?: boolean;
  editable: boolean;
  say(message: string): void;
  /** Show a stretch of the visual document in the source editor. */
  showInSource(from: number, to: number): void;
  /** Carry out a structural edit. The app sends it to the server; the spike applies it locally. */
  run(command: Command): CommandResult | Promise<CommandResult>;
  /** The paper's own macros, for drawing formulas that use them. */
  macros?: Record<string, string>;
  /** Environments the paper declares as theorems (`\\newtheorem`): prose, like `lemma`. */
  prose?: string[];
  /** The paper's macros that only print words, and what each prints: shown as those words. */
  words?: Record<string, string>;
  /** The address of a picture, given the name an \\includegraphics uses for it. */
  picture?(target: string): string;
  /**
   * The person asked to edit a formula. `apply` replaces it with new LaTeX, by way of the
   * server, but only if it still says `src`: what someone else changed meanwhile is not
   * overwritten.
   */
  editMath?(src: string, apply: (replacement: string) => Promise<CommandResult | 'spills'>): void;
  /**
   * The person asked to edit an inline atom: a citation, a reference, a footnote, other raw
   * LaTeX. `apply` replaces its source, but answers 'spills' (and changes nothing) if that
   * would change how the text around it is read.
   */
  editAtom?(
    what: 'citation' | 'reference' | 'footnote' | 'comment' | 'LaTeX',
    src: string,
    apply: (replacement: string) => Promise<CommandResult | 'spills' | { problem: string }>,
  ): void;
  /** The person asked, from the keyboard, to insert a reference, a citation or an equation. */
  ask?(what: AskWhat): void;
  /**
   * The person asked for the menu of things to do here: a right click, or the menu key. `x`
   * and `y` are where on the page; `edit` is set when it was asked for on a formula or an
   * inline atom: `name` says which, and `run` opens it.
   */
  menu?(at: { x: number; y: number; top: number; edit?: { name: string; run(): void } }): void;
  /** The person's caret moved, or the text changed under it, while the editor had focus (source offsets). */
  moved?(anchor: number, head: number): void;
  /** Other people's carets, as source offsets, computed fresh on each call. */
  carets?(): { from: number; to: number; head: number; name: string; color: string }[];
  /**
   * Files (pictures, say) were dropped or pasted into the text. `pos` is where in the visual
   * document they landed (the caret is put there first); the owner uploads them and inserts
   * them. Without this, a file dropped or pasted is turned away with a note.
   */
  onDropFiles?: (files: File[], pos: number) => void;
}) {
  const { undo, say } = opts;
  // eslint-disable-next-line prefer-const -- the editor's plugins need the bridge, which needs the editor's schema
  let bridge: Bridge;
  /**
   * Put the caret, or a selection, at a place in the document. Between two blocks no text can
   * go: just after an equation on a line of its own, say. Asked for such a place, this takes
   * the nearest one after it that can take text, or failing that the nearest before it. (A
   * caret left between blocks is not drawn, and what is typed next lands before the equation.)
   */
  const READ_ONLY = 'You can read this paper but not edit it. Nothing was changed.';
  /** Someone who cannot edit has a caret to select with; any change they try is turned away here. */
  let refused = false;
  const refuse = () => {
    refused = true;
    say(READ_ONLY);
    return true;
  };
  const selectAt = (from: number, to = from) => {
    const { doc, tr } = editor.state;
    const at = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    editor.view.dispatch(
      tr.setSelection(TextSelection.between(at(from), at(to), 1)).setMeta('own', true),
    );
  };
  /**
   * Bring the editor's idea of the selection up to date with the browser's. The editor hears of
   * a moved caret a moment after it moves; a shortcut pressed in that moment would otherwise
   * act where the caret was.
   */
  const catchUp = () => {
    const { view } = editor;
    const sel = view.dom.ownerDocument.getSelection();
    // Not only while the editor has the keyboard: pressing a toolbar button takes the keyboard
    // away, and the selection it should act on is still the one in the text.
    if (!sel?.anchorNode || !sel.focusNode) return;
    if (!view.dom.contains(sel.anchorNode) || !view.dom.contains(sel.focusNode)) return;
    try {
      const a = view.posAtDOM(sel.anchorNode, sel.anchorOffset);
      const b = view.posAtDOM(sel.focusNode, sel.focusOffset);
      const { from, to } = editor.state.selection;
      if (Math.min(a, b) !== from || Math.max(a, b) !== to) {
        const { doc, tr } = editor.state;
        const at = (pos: number) => doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
        view.dispatch(
          tr.setSelection(TextSelection.between(at(Math.min(a, b)), at(Math.max(a, b)), 1)),
        );
      }
    } catch {
      // A selection the editor cannot place (inside a drawn formula, say): leave its own.
    }
  };
  /**
   * Where the caret should be when the keyboard comes back from a window opened here. The
   * browser, handing focus back, may put it at the start of the text.
   */
  let resume: { from: number; to: number; acted: number } | null = null;
  /**
   * Where the last insert put the caret, as a place in the source text (`inserted`). This
   * editor's own caret is then the nearest place it can stand, which after a block is in the
   * next text, past any block that is not text; Pages can stand right after the block (G1-F25).
   */
  let insertedAt: number | null = null;
  /** Goes up when the person presses the mouse or a key in the text. */
  let acted = 0;
  /** Goes up each time the person moves the caret or changes the text themselves. */
  let moves = 0;
  /** Open the formula at `pos` for editing. What it says now is what a later edit must find. */
  const openMath = (pos: number, src: string) => {
    const c = bridge.atomCommand(editor.state, pos, src);
    if (!c) return say('That formula cannot be edited here. Edit it in the source.');
    resume = { from: editor.state.selection.from, to: editor.state.selection.to, acted };
    opts.editMath!(src, async (replacement) => {
      // A brace that does not close, or a blank line, passes for a change in the formula alone.
      if (!formulaText(replacement)) return 'spills';
      const next = bridge.rewriteCommand(c, replacement);
      return typeof next === 'string' ? next : run(next);
    });
  };
  /** What an inline atom is called, in the window that edits it. */
  const atomName = (node: PMNode) =>
    node.type.name === 'cite'
      ? 'citation'
      : node.type.name === 'ref'
        ? 'reference'
        : node.type.name === 'raw_inline' && node.attrs.src.startsWith('\\footnote')
          ? 'footnote'
          : node.type.name === 'raw_inline' && node.attrs.src.startsWith('%')
            ? 'comment'
            : 'LaTeX';
  /** Open the inline atom at `pos` for editing as LaTeX; what it says now is what an edit must find. */
  const openAtom = (pos: number, node: PMNode) => {
    const src: string = node.attrs.src;
    const c = bridge.atomCommand(editor.state, pos, src);
    // Putting back what is there screens out what must not be touched: macro definitions.
    if (!c || typeof bridge.rewriteCommand(c, src) === 'string')
      return say('That cannot be edited here. Edit it in the source.');
    resume = { from: editor.state.selection.from, to: editor.state.selection.to, acted };
    opts.editAtom!(atomName(node), src, async (replacement) => {
      // Text that would stop the build is refused here, not in the bridge: formulas share it.
      const problem = atomProblem(replacement, src);
      if (problem) return { problem };
      const next = bridge.rewriteCommand(c, replacement);
      return typeof next === 'string' ? next : run(next);
    });
  };
  /**
   * Commands go to the server one at a time. One built while another is in flight would be
   * built on text the server is about to change, and refused as stale.
   */
  let turn: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(task: () => T | Promise<T>): Promise<T> => {
    const result = turn.then(task);
    turn = result.catch(() => undefined);
    return result;
  };
  const run = (c: Command) => inOrder(() => opts.run(c));
  /** Open the window that inserts `what`, if there is one and the paper can be changed. */
  const asked = (what: AskWhat) => {
    if (!opts.ask || !opts.editable) return false;
    opts.ask(what);
    return true;
  };
  /** Marks asked for and not yet made: a person typing shortcuts faster than the server answers. */
  let marking = 0;
  const mark = (kind: 'emph' | 'textbf') => {
    if (!opts.editable) return refuse();
    if (marking >= 4) {
      say('Still making the last changes. Try again in a moment.');
      return true;
    }
    marking++;
    // Built when its turn comes, from the text and selection as the earlier edits left them.
    inOrder(() => {
      catchUp();
      const c = bridge.markCommand(editor.state, kind);
      if (!c) {
        say(`${kind === 'emph' ? 'Emphasis' : 'Bold'} needs a selection inside one block.`);
        return undefined;
      }
      return opts.run(c);
    })
      .then(
        (result) =>
          result === 'conflict' && say('That text changed before the edit arrived. Try again.'),
        () => say('That edit could not be made. Check the connection and try again.'),
      )
      .finally(() => marking--);
    return true;
  };
  const emph = () => mark('emph');
  const bold = () => mark('textbf');

  /** The environments whose body is prose: the parser and the one-line markers agree on them. */
  const transparent: ReadonlySet<string> = opts.prose?.length
    ? new Set([...DEFAULT_TRANSPARENT, ...opts.prose])
    : DEFAULT_TRANSPARENT;

  /** Mark an element whose number comes from a PDF that is behind the text. */
  const age = (dom: HTMLElement, src: string) => {
    const n = numbers();
    dom.classList.toggle('pw-stale', n.known && n.stale);
    dom.title = !n.known
      ? src
      : `${src}\nNumbered as in the PDF${n.stale ? ', which is behind the text' : ''}.`;
  };
  // Formulas are drawn while the editor can be seen. Hidden (behind Pages, or behind the source),
  // one is drawn once the editor is shown: drawing every formula of a long paper in KaTeX was a
  // good part of the task the file's text arrives in, for an editor nobody looks at.
  const unseen = new Set<() => void>();
  const hidden = () => opts.element.hidden;
  const onShown = new MutationObserver(() => {
    if (hidden()) return;
    // The review's marks, not placed while hidden (drawMarks).
    if (marked.length)
      queueMicrotask(() => editor.view.dispatch(editor.state.tr.setMeta('marks', true)));
    if (!unseen.size) return;
    const draws = [...unseen];
    unseen.clear();
    for (const draw of draws) draw();
  });
  onShown.observe(opts.element, { attributes: true, attributeFilter: ['hidden'] });
  /** Draw now, or once the editor is shown; the cleanup forgets a draw not made yet. */
  const whenSeen = (draw: () => void) => {
    if (hidden()) unseen.add(draw);
    else draw();
    return () => void unseen.delete(draw);
  };
  const math = (display: boolean) => (node: PMNode, getPos: () => number | undefined) => {
    const src: string = node.attrs.src;
    const dom = el(display ? 'div' : 'span', `pw-atom pw-math${display ? ' pw-block' : ''}`);
    const labelled = display && src.includes('\\label{');
    const draw = () => {
      const n = numbers();
      const attempt = (numbered: boolean) =>
        renderMath(dom, src, {
          macros: opts.macros,
          numberOf: numbered ? (key) => n.labels[key]?.number : undefined,
        });
      dom.classList.remove('pw-raw');
      let long = false;
      try {
        // With the numbers from the PDF if there are any; without, if that does not render.
        try {
          attempt(labelled && n.known);
        } catch (err) {
          // Too long to try is too long either way: no second attempt.
          if (err instanceof TooLong) throw err;
          attempt(false);
        }
      } catch (err) {
        if (err instanceof TooLong) {
          long = true;
          dom.textContent = tooLongText(src);
        } else {
          // Something the in-browser renderer does not know: show the source as it is.
          dom.textContent = src;
        }
        dom.classList.add('pw-raw');
      }
      if (long) dom.title = TOO_LONG_TITLE;
      else if (labelled) age(dom, src);
      else dom.title = src;
    };
    const unsee = whenSeen(draw);
    // A double click opens the formula's LaTeX for editing. So does Enter, when it is selected.
    if (opts.editMath && opts.editable) dom.ondblclick = () => openMath(getPos() ?? 0, src);
    const off = labelled ? onNumbers(() => whenSeen(draw)) : null;
    return {
      dom,
      destroy: () => {
        unsee();
        off?.();
      },
    };
  };
  /** A double click opens an inline atom for editing. So does Enter, when it is selected. */
  const opensAtom = (dom: HTMLElement, node: PMNode, getPos: () => number | undefined) => {
    if (opts.editAtom && opts.editable) dom.ondblclick = () => openAtom(getPos() ?? 0, node);
  };
  /** A citation shows its keys, says on hover what they cite, and is marked if one has no entry. */
  const cite = (node: PMNode, getPos: () => number | undefined) => {
    const src: string = node.attrs.src;
    const dom = el('span', 'pw-atom pw-cite');
    const keys = src
      .slice(src.lastIndexOf('{') + 1, -1)
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    dom.textContent = `[${keys.join(', ')}]`;
    const draw = () => {
      const b = bibliography();
      const missing = b.known ? keys.filter((k) => !(k in b.entries)) : [];
      dom.classList.toggle('pw-unknown', missing.length > 0);
      const said = keys.map((k) => b.entries[k] ?? (b.known ? `${k}: not in the bibliography` : k));
      dom.title = `${src}\n${said.join('\n')}`;
      dom.setAttribute('aria-label', `citation: ${said.join('; ')}`);
    };
    draw();
    opensAtom(dom, node, getPos);
    return { dom, destroy: onBibliography(draw) };
  };
  /** A reference shows the number its label has in the PDF, as the PDF prints it. */
  const ref = (node: PMNode, getPos: () => number | undefined) => {
    const src: string = node.attrs.src;
    const dom = el('span', 'pw-atom pw-ref');
    const m = /^\\(\w+)\*?(?:\[[^\]]*\])*\{([^}]*)\}(?:\{([^}]*)\})?/.exec(src);
    // \crefrange{first}{last} names two labels; the others name one or a list.
    const range = !!m && m[1].endsWith('range') && m[3] !== undefined;
    const keys = [m?.[2] ?? '', ...(range ? [m?.[3] ?? ''] : [])]
      .flatMap((g) => g.split(','))
      .map((k) => k.trim());
    const draw = () => {
      const n = numbers();
      // \nameref prints the title of what the label is on, which is not known here.
      if (!n.known || !m || m[1] === 'nameref') dom.textContent = `→${keys.join(', ')}`;
      else {
        // LaTeX prints ?? for a label it does not know. So do we.
        const page = m[1].toLowerCase().includes('pageref');
        const each = keys.map((k) => (page ? n.labels[k]?.page : n.labels[k]?.number) || '??');
        dom.textContent =
          m[1] === 'eqref' ? `(${each.join(', ')})` : each.join(range ? ' to ' : ', ');
        dom.classList.toggle('pw-unknown', each.includes('??'));
      }
      dom.setAttribute('aria-label', `reference to ${keys.join(', ')}: ${dom.textContent}`);
      age(dom, src);
    };
    draw();
    opensAtom(dom, node, getPos);
    return { dom, destroy: onNumbers(draw) };
  };
  const chip =
    (label: (src: string) => string) => (node: PMNode, getPos: () => number | undefined) => {
      const dom = el('span', `pw-atom pw-${node.type.name}`, label(node.attrs.src));
      dom.title = node.attrs.src;
      const said = commentText(node.attrs.src);
      if (said !== null) {
        // A comment prints nothing: it is a quiet note, its source in the title.
        dom.classList.add('pw-comment');
        dom.textContent =
          said === '' ? '%' : `% ${said.length > 40 ? said.slice(0, 39).trimEnd() + '…' : said}`;
        dom.setAttribute('aria-label', said === '' ? 'empty comment' : `comment: ${said}`);
        opensAtom(dom, node, getPos);
        return { dom };
      }
      const quiet = quietOf(node.attrs.src);
      if (quiet) {
        // A command that prints nothing: a small quiet mark, its source in the title.
        dom.classList.add('pw-quiet');
        dom.textContent = quiet.mark;
        dom.setAttribute('aria-label', quiet.says);
        opensAtom(dom, node, getPos);
        return { dom };
      }
      const note = footnoteText(node.attrs.src);
      if (note !== null) {
        dom.textContent = `Footnote: ${note.length > 40 ? note.slice(0, 39).trimEnd() + '…' : note}`;
        dom.setAttribute('aria-label', `footnote: ${note}`);
      }
      const key = labelKey(node.attrs.src);
      if (key !== null) {
        dom.textContent = key;
        dom.classList.add('pw-tag');
        dom.setAttribute('aria-label', `label ${key}`);
      }
      const logo = logoOf(node.attrs.src);
      if (logo) {
        dom.textContent = logo;
        dom.classList.add('pw-word');
      } else if (note === null && key === null) {
        // One of the paper's own words (`\\sys`): it reads as the word it prints. Its title is
        // the source, and a double click edits that.
        const word = textMacroOf(node.attrs.src, opts.words ?? {});
        if (word !== null) {
          dom.textContent = word.trim();
          dom.classList.add('pw-word');
        }
      }
      opensAtom(dom, node, getPos);
      return { dom };
    };
  /** Text as it reads, for showing: `100\\%` as 100%. What is edited is always the LaTeX itself. */
  const shown = (latex: string) => spoken(latex, opts.words ?? {}).replace(/\\([%&_#$])/g, '$1');
  /**
   * One part of a figure or table that is edited where it stands: a cell, a caption. Pressing
   * it turns it into a field holding its LaTeX; Enter puts the new text in its place, by way of
   * the server, and only if the part still says what it said. Escape leaves it alone.
   */
  const part = (
    getPos: () => number | undefined,
    span: Span,
    name: string,
    allowed: (text: string, initial: string) => string | null = () => null,
    /** Told which field is open, or null when none is, so that its owner can speak for it. */
    opened: (field: HTMLInputElement | null) => void = () => {},
    /**
     * For a part that may not be there yet (a picture's description): what to show in its
     * place, and how typed text becomes a change to the source, or a reason it cannot.
     */
    absent?: {
      prompt: string;
      edit(text: string): { at: number; end: number; insert: string } | string;
    },
  ) => {
    const empty = absent?.prompt ?? '\u00a0';
    // The field holds one line: a part that cannot be one without losing something (a comment
    // with words in it, a blank line) is only shown, and is edited in the source.
    const initial = fieldText(span.text);
    if (!opts.editable || initial === null)
      return el('span', 'pw-part', shown(span.text) || (absent ? 'None.' : ''));
    const button = el('button', 'pw-part', shown(initial) || empty);
    button.type = 'button';
    button.classList.toggle('pw-missing', !!absent && !initial);
    // The name holds the words that are shown, so that voice control can say them.
    button.setAttribute('aria-label', `${name}: ${shown(initial) || empty}. Edit`);
    button.onclick = () => {
      const pos = getPos() ?? 0;
      const input = el('input', 'pw-part');
      input.value = input.defaultValue = initial;
      input.spellcheck = false;
      input.setAttribute('aria-label', name);
      input.size = Math.max(4, initial.length + 2);
      let over = false;
      const leave = () => {
        over = true;
        opened(null);
        if (input.isConnected) input.replaceWith(button);
      };
      const apply = async () => {
        const text = input.value.trim();
        if (text === initial) {
          leave();
          button.focus();
          return;
        }
        const problem = allowed(text, initial);
        if (problem) return say(problem);
        const change = absent ? absent.edit(text) : { ...span, insert: text };
        if (typeof change === 'string') return say(change);
        const c = bridge.atomCommand(editor.state, pos, change.insert, change);
        if (!c) return say('That has moved. Edit it in the source.');
        over = true;
        // From here the field is no longer something being typed in: when the figure or table
        // is drawn again because this very edit went through, there is nothing to warn about.
        opened(null);
        const before = moves;
        try {
          const result = await run(c);
          if (result === 'conflict')
            say('Someone changed that while you were editing it. Look again, then try again.');
        } catch {
          say('That edit could not be made. Check the connection and try again.');
        }
        // Applied, the figure or table is drawn again from the new source; if not, as it was.
        leave();
        // Only if the person has not gone elsewhere meanwhile, and at where it is now: other text
        // may have been typed before it since the field was opened.
        const now = getPos();
        if (moves === before && now != null) {
          editor.commands.setNodeSelection(Math.min(now, editor.state.doc.content.size - 1));
          editor.view.focus();
        }
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          // Not also pressed on the button that the keyboard may be handed to.
          e.preventDefault();
          void apply();
        } else if (e.key === 'Escape') {
          leave();
          button.focus();
        }
      };
      input.onblur = () => !over && leave();
      button.replaceWith(input);
      opened(input);
      input.focus();
      input.select();
    };
    return button;
  };

  /**
   * Take the block at `pos` out of the paper (a figure, a table, an empty heading, a list of one
   * empty item). The bridge turns the deletion into one splice of the source, or refuses it and
   * says so. The caret goes to the nearest text, looking the way `dir` points first.
   */
  const removeBlock = (pos: number | undefined, dir: -1 | 1 = -1) => {
    const node = pos == null ? null : editor.state.doc.nodeAt(pos);
    // Viewers and reviewers cannot change the paper, whichever way this was reached.
    if (!opts.editable || pos == null || !node) return false;
    const tr = editor.state.tr.delete(pos, pos + node.nodeSize);
    const $at = tr.doc.resolve(Math.min(pos, tr.doc.content.size));
    const near =
      Selection.findFrom($at, dir, true) ?? Selection.findFrom($at, -dir as 1 | -1, true);
    if (near) tr.setSelection(near);
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
    return true;
  };
  /** Backspace or Delete in a heading with no title, or Backspace in a list's only, empty item. */
  const dropEmpty = (key: 'Backspace' | 'Delete'): boolean => {
    const { selection } = editor.state;
    if (!opts.editable || !selection.empty || editor.view.composing) return false;
    const $f = selection.$from;
    if (!$f.parent.isTextblock || $f.parent.content.size) return false;
    const heading = $f.depth === 1 && $f.parent.type.name === 'heading';
    const sole =
      key === 'Backspace' &&
      $f.depth === 2 &&
      $f.node(1).type.name === 'list' &&
      $f.node(1).childCount === 1;
    if (!heading && !sole) return false;
    return removeBlock($f.before(1), key === 'Backspace' ? -1 : 1);
  };

  const block = (node: PMNode, getPos: () => number | undefined) => {
    const frozen = node.type.name === 'frozen';
    const float = frozen ? null : floatParts(node.attrs.src);
    // A simple table is drawn as a grid, and its cells and caption are edited in place. So is
    // a figure's caption. Anything else of theirs is edited in the source.
    const grid = float?.table?.simple ? float.table : null;
    if (float && (grid || float.caption || float.graphics.length)) {
      /** The field open in this figure or table, if one is. */
      let field: HTMLInputElement | null = null;
      const opened = (f: HTMLInputElement | null) => void (field = f);
      const dom = el('div', `pw-atom pw-block pw-float pw-${float.kind}`);
      dom.setAttribute('role', 'group');
      dom.setAttribute('aria-label', float.kind === 'table' ? 'Table' : 'Figure');
      const caption = float.caption
        ? [
            el('span', 'pw-label', float.kind === 'table' ? 'Table: ' : 'Figure: '),
            part(
              getPos,
              float.caption,
              'Caption',
              (text, was) => {
                if (!captionText(text)) return CAPTION_PROBLEM;
                // A caption that already held such a mark is not locked by it.
                const k = stray(text);
                return k && !stray(was) ? strayAdvice(k) : null;
              },
              opened,
            ),
          ]
        : [];
      /**
       * A button that adds or removes a row or a column, or nothing if that cannot be done to
       * this table. The change is made by the server, to the table as it is now.
       */
      const reshape = (op: TableOp, sign: string, name: string) => {
        const e = opts.editable && grid ? tableEdit(node.attrs.src, grid, op) : null;
        if (!e) return [];
        const button = el('button', 'pw-op', sign);
        button.type = 'button';
        button.setAttribute('aria-label', name);
        button.title = name;
        button.onclick = async () => {
          const pos = getPos() ?? 0;
          const c = bridge.atomCommand(editor.state, pos, e.insert, {
            at: e.at,
            end: e.at + e.length,
          });
          if (!c) return say('That has moved. Edit it in the source.');
          const before = moves;
          try {
            if ((await run(c)) === 'conflict')
              say(
                'Someone changed this table while you were changing it. Look again, then try again.',
              );
          } catch {
            say('That edit could not be made. Check the connection and try again.');
          }
          const now = getPos();
          if (moves === before && now != null) {
            editor.commands.setNodeSelection(Math.min(now, editor.state.doc.content.size - 1));
            editor.view.focus();
          }
        };
        return [button];
      };
      if (grid) {
        const table = el('table', '');
        if (caption.length) {
          const c = el('caption', '');
          c.append(...caption);
          table.append(c);
        }
        const body = el('tbody', '');
        grid.rows.forEach((row, i) => {
          const tr = el('tr', '');
          row.forEach((cell, j) => {
            const td = el(i === 0 ? 'th' : 'td', '');
            if (i === 0) td.setAttribute('scope', 'col');
            td.append(
              part(
                getPos,
                cell,
                `Row ${i + 1}, column ${j + 1}`,
                (text, was) => {
                  if (!cellText(text))
                    return 'A cell cannot hold an unescaped &, a row break, a % or a final backslash. Edit the table in the source for that.';
                  const k = stray(text);
                  return k && !stray(was) ? strayAdvice(k) : null;
                },
                opened,
              ),
            );
            tr.append(td);
          });
          const ops = el('td', 'pw-ops');
          ops.append(
            ...reshape({ kind: 'row-after', row: i }, '+', `Add a row below row ${i + 1}`),
            ...reshape({ kind: 'row-delete', row: i }, '−', `Delete row ${i + 1}`),
          );
          if (ops.childElementCount) tr.append(ops);
          body.append(tr);
        });
        table.append(body);
        // Under each column, the buttons that add a column after it or take it away.
        const foot = el('tr', '');
        grid.rows[0].forEach((_, j) => {
          const ops = el('td', 'pw-ops');
          ops.append(
            ...reshape(
              { kind: 'column-after', column: j },
              '+',
              `Add a column after column ${j + 1}`,
            ),
            ...reshape({ kind: 'column-delete', column: j }, '−', `Delete column ${j + 1}`),
          );
          foot.append(ops);
        });
        if (foot.querySelector('button')) {
          const tfoot = el('tfoot', '');
          tfoot.append(foot);
          table.append(tfoot);
        }
        dom.append(table);
      } else {
        for (const g of float.graphics) {
          const file = g.target.text;
          const unseen = () =>
            el('p', 'pw-label', `${file} cannot be shown here. It is in the PDF.`);
          if (opts.picture) {
            const img = el('img', '');
            // Fetched when it is scrolled near, not when the file opens: a results section of
            // sixty figures was sixty requests and 12 MB before a word could be read.
            img.loading = 'lazy';
            img.src = opts.picture(file);
            img.alt = g.alt?.text ?? '';
            // A PDF or EPS figure, or a file that is not there.
            img.onerror = () => img.replaceWith(unseen());
            dom.append(img);
          } else dom.append(unseen());
          // What a screen reader says in place of the picture. Missing, it is shown as missing.
          const said = el('p', 'pw-describe');
          said.append(
            el('span', 'pw-label', 'Description, for people who cannot see it: '),
            part(
              getPos,
              g.alt ?? { text: '', at: 0, end: 0 },
              `Description of ${file}`,
              undefined,
              opened,
              {
                prompt: 'None yet. Add one.',
                edit(text) {
                  const e = altEdit(g, text);
                  if (!text.trim()) return 'Type a description, or press Escape.';
                  return e
                    ? { at: e.at, end: e.at + e.length, insert: e.insert }
                    : 'A description cannot hold { } % # ] or a backslash. Say it in plain words.';
                },
              },
            ),
          );
          dom.append(said);
        }
        if (!float.graphics.length) dom.append(el('p', 'pw-label', `LaTeX: ${node.attrs.label}`));
        const c = el('p', 'pw-caption');
        c.append(...caption);
        dom.append(c);
      }
      const go = el('button', '', 'Edit in source');
      go.type = 'button';
      go.onclick = () => opts.showInSource(getPos() ?? 0, getPos() ?? 0);
      dom.append(go);
      if (opts.editable) {
        const rm = el('button', '', 'Remove');
        rm.type = 'button';
        rm.setAttribute('aria-label', `Remove ${float.kind}`);
        rm.onclick = () => void removeBlock(getPos());
        dom.append(rm);
      }
      return {
        dom,
        // What happens inside (typing in a field, pressing a part) is ours, not the editor's.
        stopEvent: (e: Event) => e.target instanceof HTMLElement && dom.contains(e.target),
        ignoreMutation: () => true,
        // Drawn again because its source changed under an open field: what was being typed
        // would vanish without a word, so it is said, with the text.
        destroy() {
          if (field && field.value.trim() !== field.defaultValue)
            say(
              `Someone changed this ${float.kind} while you were editing it. Your text was not put in: ${field.value}`,
            );
        },
      };
    }
    const mk = frozen ? null : markerOf(node.attrs.src, node.attrs.label, transparent);
    if (mk) {
      // One quiet line: the source is in the title and behind the button, as before.
      const dom = el('div', `pw-atom pw-block pw-raw pw-slim pw-slim-${mk.kind}`);
      dom.setAttribute('role', 'group');
      dom.title = node.attrs.src;
      const said = el('span', 'pw-label');
      const text = mk.kind === 'label' ? `label ${mk.text}` : mk.text;
      said.textContent = text;
      const go = el('button', '', 'source');
      go.type = 'button';
      go.onclick = () => opts.showInSource(getPos() ?? 0, getPos() ?? 0);
      const draw = () => {
        const n = numbers();
        const num = mk.kind === 'label' && n.known ? n.labels[mk.text]?.number : undefined;
        said.textContent = num ? `${text} \u00b7 ${num}` : text;
        go.setAttribute('aria-label', `Edit in source: ${said.textContent}`);
        if (mk.kind === 'label') age(dom, node.attrs.src);
      };
      draw();
      dom.append(said, go);
      return { dom, destroy: mk.kind === 'label' ? onNumbers(draw) : undefined };
    }
    const dom = el('div', `pw-atom pw-block ${frozen ? 'pw-frozen' : 'pw-raw'}`);
    dom.setAttribute('role', 'group');
    const pos = getPos() ?? 0;
    if (frozen) {
      let order = 0;
      editor.state.doc.nodesBetween(0, pos, (n) => void (n.type.name === 'frozen' && order++));
      dom.append(el('strong', '', `Not valid LaTeX yet: ${node.attrs.message}.`));
      dom.append(el('p', 'pw-last', bridge.lastGood.get(order) || ''));
    } else dom.append(el('span', 'pw-label', `LaTeX: ${node.attrs.label}`));
    dom.append(el('pre', '', node.attrs.src));
    const go = el('button', '', frozen ? 'Fix in source' : 'Edit in source');
    go.type = 'button';
    go.onclick = () => opts.showInSource(getPos() ?? 0, getPos() ?? 0);
    dom.append(go);
    return { dom };
  };

  const views: Record<
    string,
    (
      node: PMNode,
      getPos: () => number | undefined,
    ) => {
      dom: HTMLElement;
      destroy?: () => void;
      stopEvent?: (e: Event) => boolean;
      ignoreMutation?: () => boolean;
    }
  > = {
    math_inline: math(false),
    math_block: math(true),
    raw_inline: chip((s) => (s.length > 28 ? s.slice(0, 27) + '…' : s)),
    cite,
    ref,
    raw_block: block,
    frozen: block,
  };
  /**
   * Stretches of the source to mark in the text: those with a thread of comments, a proposed
   * change or a language finding. With `id`, a click on the mark opens that item in the review
   * drawer.
   */
  let marked: {
    from: number;
    to: number;
    kind: 'thread' | 'proposal' | 'finding';
    id?: string;
  }[] = [];
  /**
   * The marked stretches as they stand in the document now. None while the editor is hidden:
   * placing them is a walk of the document for each, after every change to the text (in Pages,
   * at every key), for an editor nobody sees. They are placed when it is shown.
   */
  const drawMarks = (doc: PMNode) => {
    if (!bridge || !marked.length || hidden()) return DecorationSet.empty;
    const size = doc.content.size;
    const at = (off: number) => Math.min(size, fromSrc(bridge.model, doc, off));
    return DecorationSet.create(
      doc,
      marked.flatMap((m) => {
        const [from, to] = [at(m.from), at(m.to)];
        const attrs: Record<string, string> = {
          class: `${m.kind}-mark`,
          'data-review-kind': m.kind,
        };
        if (m.id) attrs['data-review-id'] = m.id;
        return to > from ? [Decoration.inline(from, to, attrs)] : [];
      }),
    );
  };
  /**
   * The marks are kept, and move with the text as it is typed: a key then draws only its own
   * letter. They are placed afresh when they are set again (setMarks, after every change to the
   * text) and when the document is drawn from the source; when that moves none, nothing is
   * drawn. Placing them at every key instead drew the paragraph twice and wrote the selection
   * to the screen again, which in a long file takes longer than the key.
   */
  const marks: Plugin<DecorationSet> = new Plugin<DecorationSet>({
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, set) =>
        tr.getMeta('marks') || tr.getMeta('projection')
          ? drawMarks(tr.doc)
          : tr.docChanged
            ? set.map(tr.mapping, tr.doc)
            : set,
    },
    props: { decorations: (state) => marks.getState(state) },
  });
  /**
   * The blocks of the document (a paragraph, a list, a formula) that the selection has been in
   * lately, the last few, are marked `caret-block`, which the stylesheet leaves out of
   * content-visibility. A block that is new, or has just been scrolled to, is skipped (no layout)
   * until the next frame; the browser places the caret in text it typed there by that layout, and
   * a key typed in that frame left the caret before the letter ("fterA"). A block that the
   * selection leaves keeps the mark for a while: a block that is given the rule again is skipped
   * for a frame too, and the ones below it jump.
   */
  const RECENT_BLOCKS = 8;
  const caretBlocks: Plugin<{ at: number[]; set: DecorationSet }> = new Plugin({
    state: {
      init: () => ({ at: [] as number[], set: DecorationSet.empty }),
      apply: (tr, prev, _before, state) => {
        if (!tr.docChanged && !tr.selectionSet) return prev;
        const { selection, doc } = state;
        const top = selection.$head.depth ? selection.$head : selection.$from;
        const now = top.depth
          ? top.before(1)
          : selection instanceof NodeSelection
            ? selection.from
            : -1;
        // Where the earlier ones are now; one that is no longer a block of its own is dropped.
        const kept = prev.at
          .map((p) => tr.mapping.map(p, 1))
          .filter((p) => p !== now && p <= doc.content.size && doc.resolve(p).nodeAfter)
          .filter((p, i, all) => all.indexOf(p) === i && !doc.resolve(p).depth);
        const at = now < 0 ? kept : [now, ...kept].slice(0, RECENT_BLOCKS);
        if (!tr.docChanged && at.length === prev.at.length && at.every((p, i) => p === prev.at[i]))
          return prev;
        return {
          at,
          set: DecorationSet.create(
            doc,
            at.map((p) =>
              Decoration.node(p, p + doc.resolve(p).nodeAfter!.nodeSize, { class: 'caret-block' }),
            ),
          ),
        };
      },
    },
    props: { decorations: (state) => caretBlocks.getState(state)?.set },
  });
  /**
   * Get ready to insert LaTeX where the caret is now. Returns the function that inserts it, by
   * way of the server, or null if the caret is not in running text.
   */
  const insertion = ({
    skipSpace = false,
    caretIn,
    block = false,
    formula = false,
    footnote = false,
    over = false,
  }: {
    skipSpace?: boolean;
    /** What is given is the text of a footnote: the bridge puts it in \\footnote{...}, or refuses. */
    footnote?: boolean;
    /** The text is a formula typed by a person: refused ('spills') if it would not stand alone. */
    formula?: boolean;
    /** Where in the inserted text the caret goes, if not at its end. */
    caretIn?: (latex: string) => number;
    /**
     * A block (a figure, a table): in a paragraph it goes after the paragraph, in blank lines,
     * not at the caret, and the caret stands after it.
     */
    block?: boolean;
    /**
     * What is selected is replaced (Pages: an insert over a selection, G1-F21), where it is a
     * stretch of the text of its own; any other selection is as it was, the insert at its end. A
     * block then stands in the selection's place, in blank lines, not after the paragraph.
     */
    over?: boolean;
  } = {}): ((latex: string) => Promise<CommandResult | 'spills'>) | null => {
    catchUp();
    const replacing = over && !editor.state.selection.empty;
    const floated = block && !replacing && bridge.floatsAfter(editor.state);
    const c = floated
      ? bridge.floatCommand(editor.state, '')
      : bridge.insertCommand(editor.state, '', undefined, replacing);
    if (!c) return null;
    // A block that replaces a selection is padded as a float is, and the caret goes after it.
    const padded = floated || (block && replacing && c.expected !== '');
    if (padded) skipSpace = true;
    resume = { from: editor.state.selection.from, to: editor.state.selection.to, acted };
    return async (given) => {
      const latex = footnote
        ? `\\footnote{${given}}`
        : padded
          ? given.replace(/^\n+|\n+$/g, '')
          : given;
      const before = moves;
      // Guarded as typed text is, against the text as the earlier commands left it.
      let sent = latex;
      // A display asked for in a heading goes after the heading (bridge `formulaCommand`): the
      // command that says where, when it is not the caret's.
      let below: Command | null = null;
      const result = await inOrder(async () => {
        const key = crypto.randomUUID();
        if (formula) {
          const f = bridge.formulaCommand({ ...c, key }, latex);
          if (typeof f === 'string') return f;
          sent = f.replacement;
          if (f.to !== c.to) below = f;
          return opts.run(f);
        }
        if (footnote) {
          const f = bridge.footnoteCommand({ ...c, key }, given);
          if (typeof f === 'string') return f === 'conflict' ? f : 'spills';
          sent = f.replacement;
          return opts.run(f);
        }
        // Padded against the text as it is now, not as it was when the caret was fixed.
        const filled = bridge.fillCommand(
          { ...c, key },
          padded ? bridge.paddedFloat(c, latex) : latex,
        );
        sent = filled.replacement;
        return opts.run(filled);
      });
      const lead = sent.indexOf(latex);
      const trail = sent.length - lead - latex.length;
      // The caret goes just after what was inserted, so that typing carries on from there
      // rather than over a selection that now reaches across it. The place was named by the
      // character after it, which is now the character after the insertion.
      const apart = padded || below !== null;
      const at = Y.createAbsolutePositionFromRelativePosition(
        (below ?? c).to,
        opts.ytext.doc!,
      )?.index;
      // Text that begins with a space (what is left of a paragraph that a heading split) starts
      // after it, not before: the space is between two blocks, and a caret there is read as the
      // end of the block before.
      let after = at;
      if ((skipSpace || below) && after != null) {
        const text = opts.ytext.toString();
        while (after < text.length && /\s/.test(text[after])) after++;
      }
      // `after` is past what was inserted, guard after it included; the caret goes before that.
      // A float goes after the whole paragraph: the caret is where the next one starts.
      if (after != null && !apart) after -= caretIn ? sent.length - lead - caretIn(latex) : trail;
      if (moves !== before)
        resume = null; // the person has gone elsewhere meanwhile
      else if (result !== 'conflict' && result !== 'spills' && after != null) {
        const caret = fromSrc(bridge.model, editor.state.doc, after);
        selectAt(caret);
        insertedAt = after;
        const { from, to } = editor.state.selection;
        resume = { from, to, acted };
      }
      return result;
    };
  };
  /**
   * Get ready to insert a section heading where the caret is, which splits its paragraph. Returns
   * the function that inserts it, by way of the server, or null if the caret is not in a paragraph.
   */
  const heading = ():
    | ((
        level: 'section' | 'subsection' | 'subsubsection',
        title: string,
      ) => Promise<CommandResult | 'spills'>)
    | null => {
    catchUp();
    // The line breaks it needs around it depend on the text where the caret is, which is settled
    // now, with the place; the level and the title are only known when the person is done.
    const probe = bridge.headingCommand(editor.state, 'section', 'x');
    const around = probe?.replacement.match(/^(\n*)\\section\{x\}(\n*)$/);
    // Split off a paragraph's middle, the caret goes to the start of what was split off. At its
    // end there is nothing to go on with: the caret stays just after the heading, in the blank
    // line before the next block (Pages opens a paragraph there), not at that block's start,
    // where the words typed went into the next heading (walk W9).
    const put = around && insertion({ skipSpace: around[2] !== '' });
    if (!around || !put) return null;
    return (level, title) => put(`${around[1]}\\${level}{${title}}${around[2]}`);
  };
  /**
   * Get ready to insert a footnote where the caret is. Returns the function that inserts it, given
   * its text, by way of the server; 'heading' if the caret is in a heading, where a footnote stops
   * the build; or null if the caret is not in running text.
   */
  const footnote = (): ((text: string) => Promise<CommandResult | 'spills'>) | 'heading' | null => {
    catchUp();
    const c = bridge.insertCommand(editor.state, '');
    const probe = c && bridge.footnoteCommand(c, 'x');
    if (probe === 'heading') return 'heading';
    return probe && typeof probe !== 'string' ? insertion({ footnote: true }) : null;
  };
  /**
   * Get ready to insert an empty list of one item where the caret is, which splits its paragraph.
   * Returns the function that inserts it, or null if the caret is not in a paragraph. The caret
   * ends up in the item, just after `\item `.
   */
  const list = (ordered: boolean): (() => Promise<CommandResult | 'spills'>) | null => {
    catchUp();
    const probe = bridge.listCommand(editor.state, ordered);
    const put =
      probe && insertion({ caretIn: (latex) => latex.indexOf('\\item ') + '\\item '.length });
    if (!probe || !put) return null;
    return () => put(probe.replacement);
  };
  /**
   * Home and End (with Shift, extending the selection) in a heading that fits on one line: to the
   * start or the end of its title. Left to the browser, they sometimes left the caret where it
   * was in a heading (a block that may be skipped by `content-visibility` for a frame has no line
   * to go to the edge of). A heading over several lines, and every other block, is the browser's.
   */
  const lineEdge = (view: EditorView, e: KeyboardEvent): boolean => {
    if ((e.key !== 'Home' && e.key !== 'End') || e.ctrlKey || e.metaKey || e.altKey) return false;
    catchUp();
    const { selection, doc } = view.state;
    if (!(selection instanceof TextSelection)) return false;
    const $head = selection.$head;
    if ($head.depth !== 1 || $head.parent.type.name !== 'heading') return false;
    const start = $head.start();
    const end = $head.end();
    try {
      const a = view.coordsAtPos(start, 1);
      const b = view.coordsAtPos(end, -1);
      // More than one line: the browser knows where this line starts.
      if (Math.abs(a.top - b.top) > (a.bottom - a.top) / 2) return false;
    } catch {
      // Not drawn: one line is as good a guess as any.
    }
    const to = e.key === 'Home' ? start : end;
    const anchor = e.shiftKey ? selection.anchor : to;
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(doc, anchor, to)).scrollIntoView(),
    );
    return true;
  };
  /**
   * A Markdown marker's command on its way, and what has been typed meanwhile (held back while
   * the caret has not moved).
   */
  let ahead: { moves: number; text: string } | null = null;
  /**
   * A space typed after `#`, `##`, `###`, `-`, `*` or `1.` in a paragraph that holds nothing else
   * turns it into a heading or a list, as in Markdown. The paragraph's source (the marker, as
   * typed, `\\#` included) is replaced by the server in one command, and only if it still says
   * that; the caret goes into the new heading's title or the list's first item. False (and the
   * space is typed as usual) anywhere else.
   *
   * What is typed while the command is on its way (a person typing `# Results` at full speed) is
   * held back, not typed after the marker, where it would change the text the command was built
   * against and have it refused: once the block is there it is typed into it, as ordinary typing.
   */
  const markdown = (view: EditorView): boolean => {
    const { selection, doc } = view.state;
    if (!opts.editable || !bridge || view.composing || !selection.empty || ahead) return false;
    const $h = selection.$head;
    const para = $h.parent;
    if ($h.depth !== 1 || para.type.name !== 'paragraph') return false;
    const marker = para.textContent;
    const rule = Object.hasOwn(MARKDOWN, marker) ? MARKDOWN[marker] : undefined;
    if (!rule || para.content.size !== marker.length || $h.parentOffset !== marker.length)
      return false;
    if (bridge.blockPlace(view.state) !== 'para') return false;
    const src = opts.ytext.toString();
    const start = toSrc(bridge.model, doc, $h.start(), 1);
    const end = toSrc(bridge.model, doc, $h.pos, -1);
    const expected = src.slice(start, end);
    if (start <= 0 || end <= start || expected.replace(/\\/g, '') !== marker) return false;
    // Blank lines on both sides, counting the ones already there (as headingCommand does).
    let before = 0;
    while (before < 2 && src[start - 1 - before] === '\n') before++;
    let after = 0;
    while (after < 2 && src[end + after] === '\n') after++;
    const core =
      'level' in rule
        ? `\\${rule.level}{}`
        : `\\begin{${rule.ordered ? 'enumerate' : 'itemize'}}\n\\item \n\\end{${rule.ordered ? 'enumerate' : 'itemize'}}`;
    const lead = '\n'.repeat(2 - before);
    const replacement = lead + core + '\n'.repeat(2 - after);
    const caretIn = lead.length + ('level' in rule ? core.length - 1 : core.indexOf('\\item ') + 6);
    const c: Command = {
      key: crypto.randomUUID(),
      from: Y.createRelativePositionFromTypeIndex(opts.ytext, start, -1),
      to: Y.createRelativePositionFromTypeIndex(opts.ytext, end),
      expected,
      replacement,
    };
    const was = moves;
    const held = { moves: was, text: '' };
    ahead = held;
    /** Type what was held back where the caret is now, as the person would have. */
    const typeHeld = (text: string) => {
      if (!text || editor.isDestroyed) return;
      const { state } = editor.view;
      if (!state.selection.$head.parent.inlineContent) return;
      editor.view.dispatch(state.tr.insertText(text).scrollIntoView());
    };
    void run(c)
      .then(
        (result) => {
          if (ahead === held) ahead = null;
          if (result === 'conflict') {
            say('That text changed before the edit arrived. Try again.');
            // Nothing typed is lost: the space, and what followed it, go in as plain text.
            if (moves === was && held.text) typeHeld(' ' + held.text);
            return;
          }
          // The person has gone elsewhere meanwhile: the caret is theirs.
          if (moves !== was) return;
          // `to` stands on the character after the marker, which is now after the replacement.
          const at = Y.createAbsolutePositionFromRelativePosition(c.to, opts.ytext.doc!)?.index;
          if (at == null) return;
          selectAt(fromSrc(bridge.model, editor.state.doc, at - replacement.length + caretIn));
          typeHeld(held.text);
        },
        () => {
          if (ahead === held) ahead = null;
          say('That edit could not be made. Check the connection and try again.');
          if (moves === was && held.text) typeHeld(' ' + held.text);
        },
      )
      .catch(() => {});
    return true;
  };

  /**
   * The `/` menu. A slash typed at the start of a block or after a space opens it, without
   * taking the keyboard: what is typed after the slash narrows it, the arrow keys move in it,
   * Enter or Tab chooses, Escape closes it (the text stays). Choosing takes the slash and what
   * followed it out of the text, as Backspace would, and opens the window that inserts the
   * thing chosen, as its toolbar button does: every change to the paper goes the usual way.
   */
  let slash: { at: number; index: number; items: typeof SLASH_ITEMS } | null = null;
  let slashList: HTMLUListElement | null = null;
  const SLASH_ID = `pw-slash-${Math.random().toString(36).slice(2, 8)}`;
  const closeSlash = () => {
    slash = null;
    slashList?.remove();
    slashList = null;
    editor.view.dom.removeAttribute('aria-activedescendant');
    editor.view.dom.removeAttribute('aria-controls');
  };
  const drawSlash = () => {
    if (!slash) return closeSlash();
    const { items, index } = slash;
    if (!slashList) {
      slashList = el('ul', 'menu pw-slash-menu');
      slashList.id = SLASH_ID;
      slashList.setAttribute('role', 'listbox');
      slashList.setAttribute('aria-label', 'Insert');
      // Pressing an item must not take the keyboard from the text.
      slashList.addEventListener('mousedown', (e) => e.preventDefault());
      // Inside the page's styled root, so its theme tokens and the menu's styles reach it.
      (editor.view.dom.closest('[data-ui]') ?? editor.view.dom.ownerDocument.body).append(
        slashList,
      );
    }
    slashList.replaceChildren(
      ...items.map((item, i) => {
        const li = el('li', '');
        li.setAttribute('role', 'presentation');
        const b = el('button', '', item.label);
        b.type = 'button';
        b.tabIndex = -1;
        b.id = `${SLASH_ID}-${i}`;
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(i === index));
        b.onclick = () => chooseSlash(i);
        li.append(b);
        return li;
      }),
    );
    editor.view.dom.setAttribute('aria-controls', SLASH_ID);
    editor.view.dom.setAttribute('aria-activedescendant', `${SLASH_ID}-${index}`);
    // Under the slash, or above it where there is no room below.
    const at = editor.view.coordsAtPos(Math.min(slash.at, editor.state.doc.content.size));
    const height = slashList.offsetHeight;
    const win = editor.view.dom.ownerDocument.defaultView;
    const room = win ? win.innerHeight : Infinity;
    const top =
      at.bottom + 4 + height > room && at.top - 4 - height > 0
        ? at.top - 4 - height
        : at.bottom + 4;
    slashList.style.left = `${Math.max(8, at.left)}px`;
    slashList.style.top = `${top}px`;
  };
  /** After each change: the menu follows what is typed after the slash, or closes. */
  const followSlash = (tr: {
    docChanged: boolean;
    mapping: { map(pos: number, assoc?: number): number };
  }) => {
    if (!slash) return;
    const { doc, selection } = editor.state;
    const at = tr.docChanged ? tr.mapping.map(slash.at, 1) : slash.at;
    const { $head } = selection;
    if (
      !selection.empty ||
      at >= $head.pos ||
      at < $head.start() ||
      $head.pos - at > 24 ||
      doc.textBetween(at, at + 1) !== '/'
    )
      return closeSlash();
    const query = doc.textBetween(at + 1, $head.pos, '\n', '￼');
    if (/\s|￼/.test(query)) return closeSlash();
    const items = slashMatches(query);
    if (!items.length) return closeSlash();
    const same =
      items.length === slash.items.length && items.every((it, i) => it === slash!.items[i]);
    slash = { at, index: same ? slash.index : 0, items };
    drawSlash();
  };
  /** A slash typed where the menu opens: at the start of a block, or after a space. */
  const slashTyped = (view: EditorView, from: number, to: number) => {
    if (!opts.ask || !opts.editable || from !== to) return;
    const $f = view.state.doc.resolve(from);
    if (!$f.parent.inlineContent || $f.parent.type.name === 'heading') return;
    const prev = $f.parentOffset ? view.state.doc.textBetween(from - 1, from, '\n', '￼') : '';
    if (prev && !/\s/.test(prev)) return;
    // The slash is typed by the editor after this returns; the menu opens once it is in.
    queueMicrotask(() => {
      if (editor.isDestroyed) return;
      const { selection, doc } = editor.state;
      if (!selection.empty || doc.textBetween(from, Math.min(from + 1, doc.content.size)) !== '/')
        return;
      if (selection.head !== from + 1) return;
      slash = { at: from, index: 0, items: SLASH_ITEMS };
      drawSlash();
    });
  };
  const chooseSlash = (index: number) => {
    if (!slash || !opts.ask) return closeSlash();
    const item = slash.items[index];
    const { at } = slash;
    closeSlash();
    if (!item) return;
    const { state } = editor.view;
    const head = state.selection.head;
    const $at = state.doc.resolve(at);
    // The slash was all the block held: taking it out takes the block, and the caret would go to
    // the start of the next one. What is inserted belongs after the block before.
    const whole = $at.depth === 1 && $at.parent.content.size === head - at;
    const blockStart = $at.before(1);
    const $prev = blockStart > 0 ? state.doc.resolve(blockStart - 1) : null;
    const afterPara = !!$prev && $prev.depth === 1 && $prev.parent.type.name === 'paragraph';
    // After a paragraph, the block goes with its blank lines, as Backspace at its start would
    // take it: what is inserted then stands in the usual one blank line, not in the empty
    // paragraph's as well. The caret is at the end of the paragraph before.
    if (whole && afterPara) {
      editor.view.dispatch(state.tr.delete(blockStart - 1, head).scrollIntoView());
      if (editor.state.doc === state.doc) {
        // Refused: take the slash alone out, as anywhere else.
        editor.view.dispatch(state.tr.delete(at, head).scrollIntoView());
        selectAt(blockStart - 1);
      }
    } else editor.view.dispatch(state.tr.delete(at, head).scrollIntoView());
    opts.ask(item.what);
  };
  /** The menu's keys, while it is open. True if the key was the menu's. */
  const slashKey = (e: KeyboardEvent): boolean => {
    if (!slash || e.ctrlKey || e.metaKey || e.altKey) return false;
    const n = slash.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      slash.index = (slash.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      drawSlash();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (e.shiftKey) return false;
      chooseSlash(slash.index);
      return true;
    }
    if (e.key === 'Escape') {
      closeSlash();
      return true;
    }
    return false;
  };
  /**
   * Put text that was pasted or dropped where the caret is, as its words, as if typed: a
   * clipboard's formatting is not LaTeX. False if there was nothing to take.
   */
  const take = (text: string, files: number, verb = 'pasted'): boolean => {
    if (!opts.editable) return refuse();
    const { view } = editor;
    const act = verb === 'pasted' ? 'paste' : 'drop';
    if (!text.trim()) {
      if (!files) return false;
      say(
        `A picture or file cannot be ${verb} into the text. Add it to the paper on its page, then insert it as a figure.`,
      );
      return true;
    }
    const normal = text.replace(/\r\n?/g, '\n');
    const paragraphs = normal
      .split(/\n\s*\n/)
      .map((p) => p.replace(/[\t\n]+/g, ' ').trim())
      .filter(Boolean);
    if (paragraphs.length === 1) {
      // Kept as it was, spaces around it included, as the browser's own paste would.
      view.dispatch(view.state.tr.insertText(normal.replace(/[\t\n]+/g, ' ')).scrollIntoView());
      return true;
    }
    if (!view.state.selection.empty) {
      say(`Put the caret where the paragraphs should go, with nothing selected, then ${act}.`);
      return true;
    }
    catchUp();
    const put = bridge.blockPlace(view.state) ? insertion() : null;
    if (!put) {
      say(
        `Several paragraphs cannot be ${verb} here. ${act[0]!.toUpperCase() + act.slice(1)} them one at a time, or in the source.`,
      );
      return true;
    }
    // A paragraph of nothing but invisible characters is nothing once escaped.
    const clean = paragraphs.map((p) => escape(p).trim()).filter(Boolean);
    if (!clean.length) return true;
    void put(clean.join('\n\n')).then(
      (result) =>
        result === 'conflict' && say('That text changed before the edit arrived. Try again.'),
      () => say('That edit could not be made. Check the connection and try again.'),
    );
    return true;
  };
  /**
   * Put LaTeX copied from a paper where the caret is, as LaTeX, replacing the selection. False if
   * it cannot be done here (the caller then takes the plain text as typed words).
   */
  const takeSource = (latex: string): boolean => {
    const { view } = editor;
    // The selection as the screen has it: a key pressed a moment ago may not have reached the editor.
    catchUp();
    if (!view.state.selection.empty) {
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
      // Refused (it spans structure the visual view cannot express): nothing was changed.
      if (!view.state.selection.empty) return false;
    }
    if (!bridge.accepts(view.state, latex)) return false;
    const put = insertion();
    if (!put) return false;
    void put(latex).then(
      (result) =>
        result === 'conflict' && say('That text changed before the edit arrived. Try again.'),
      () => say('That edit could not be made. Check the connection and try again.'),
    );
    return true;
  };
  /**
   * Copy and cut: when the selection is a stretch of source that stands alone, it goes on the
   * clipboard as LaTeX too, beside the words and HTML the editor puts there. The editor's own
   * handler clears the clipboard, so it is redone here.
   */
  const copySource = (view: EditorView, event: Event): boolean => {
    const data = (event as ClipboardEvent).clipboardData;
    const cut = event.type === 'cut';
    if (!data || (cut && !opts.editable)) return false;
    catchUp();
    const latex = bridge.sourceOf(view.state);
    if (latex === null) {
      // A cut that would take a formula, a figure or a heading with only its words on the clipboard is not made.
      if (!cut || bridge.mayCut(view.state)) return false;
      event.preventDefault();
      refused = true;
      say('That selection cannot be cut as LaTeX. Cut it in the source editor.');
      return true;
    }
    const { dom, text } = view.serializeForClipboard(view.state.selection.content());
    event.preventDefault();
    data.clearData();
    data.setData('text/html', dom.innerHTML);
    data.setData('text/plain', text);
    data.setData(LATEX_TYPE, latex);
    if (cut)
      view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'));
    return true;
  };
  /** What the view says of itself to a screen reader: its name, and that it is a text box. */
  const attributes = (label: string) => ({
    'aria-label': label,
    role: 'textbox',
    'aria-multiline': 'true',
    ...(opts.editable ? {} : { 'aria-readonly': 'true', inputmode: 'none', spellcheck: 'false' }),
  });
  const editor: Editor = new Editor({
    element: opts.element,
    injectNonce: pageNonce(),
    editable: opts.editable,
    // Always a tab stop, as in the source view. Tiptap adds one only while editable, so
    // a read-only paper that scrolls could not be reached or scrolled by keyboard.
    coreExtensionOptions: { tabindex: { value: '0' } },
    enableInputRules: false,
    enablePasteRules: false,
    extensions: [
      ...extensions.map((ext) => {
        const view = views[ext.name];
        if (!view || ext.type !== 'node') return ext;
        return (ext as Node).extend({
          addNodeView: () => (p) => view(p.node, p.getPos as () => number | undefined),
        });
      }),
      // Ahead of the editor's own Backspace and Delete, which join in ways that vary with what is
      // around the empty block.
      Extension.create({
        name: 'removeBlock',
        priority: 1000,
        addKeyboardShortcuts: () => ({
          Backspace: () => dropEmpty('Backspace'),
          Delete: () => dropEmpty('Delete'),
          // Build the PDF, as in the source editor. Not the browser's own Save.
          [VISUAL_SHORTCUTS.compile]: () => (requestCompile(), true),
          [VISUAL_SHORTCUTS.compileAlso]: () => (requestCompile(), true),
        }),
      }),
      Extension.create({
        name: 'bridge',
        addProseMirrorPlugins: () => [
          new Plugin({
            filterTransaction: (tr, state) => {
              // The guarantee for anyone who cannot edit: no change to the document, whatever the
              // browser or a shortcut tried. Remote updates come in as 'projection' and pass.
              if (!opts.editable && tr.docChanged && !tr.getMeta('projection')) {
                refuse();
                return false;
              }
              if (!bridge) return true;
              // A key that only moves the selection must not leave the caret where nothing can
              // be typed (the root, between blocks). A selected block is still allowed.
              if (
                !tr.docChanged &&
                tr.selectionSet &&
                !tr.getMeta('projection') &&
                !tr.getMeta('own') &&
                ((tr.selection instanceof TextSelection &&
                  !tr.selection.$head.parent.inlineContent) ||
                  // Delete at the end of a paragraph selects the list that follows: a whole
                  // container, not a thing (a formula, a picture) the person chose.
                  (tr.selection instanceof NodeSelection && !tr.selection.node.isAtom))
              )
                return false;
              return bridge.filter(tr, state);
            },
          }),
          marks,
          caretBlocks,
          // Where the other people are: a caret with their name, and their selection.
          new Plugin({
            props: {
              decorations: (state) => {
                const others = bridge && opts.carets?.();
                if (!bridge || !others?.length) return null;
                const size = state.doc.content.size;
                const at = (off: number) => Math.min(size, fromSrc(bridge.model, state.doc, off));
                return DecorationSet.create(
                  state.doc,
                  others.flatMap((c) => {
                    const pos = at(c.head);
                    // Not in running text (the preamble, say): nowhere to draw it.
                    if (!state.doc.resolve(pos).parent.inlineContent) return [];
                    const out = [
                      Decoration.widget(
                        pos,
                        () => {
                          // No text node: the name is drawn by the stylesheet, so that it is not
                          // in the text that is read, selected or copied.
                          const e = document.createElement('span');
                          e.className = 'remote-caret';
                          e.setAttribute('aria-hidden', 'true');
                          e.contentEditable = 'false';
                          e.setAttribute('data-name', c.name);
                          e.style.borderColor = c.color;
                          e.style.setProperty('--c', c.color);
                          return e;
                        },
                        { key: c.name + c.color, side: -1, ignoreSelection: true },
                      ),
                    ];
                    const [from, to] = [at(c.from), at(c.to)];
                    if (to > from)
                      out.push(
                        Decoration.inline(from, to, {
                          class: 'remote-selection',
                          style: `background-color:${c.color}33`,
                        }),
                      );
                    return out;
                  }),
                );
              },
            },
          }),
        ],
        onTransaction: ({ transaction }) => {
          // Not the bridge's own (remote updates and server answers come in as 'projection'), nor
          // the editor's own placing of the caret ('own').
          if (
            !transaction.getMeta('projection') &&
            !transaction.getMeta('own') &&
            (transaction.selectionSet || transaction.docChanged)
          )
            moves++;
          // Moving the caret after a refused change clears the note about it.
          if (
            refused &&
            transaction.selectionSet &&
            !transaction.docChanged &&
            !transaction.getMeta('projection') &&
            !transaction.getMeta('own')
          ) {
            refused = false;
            say('');
          }
          // An edit going through is the answer to any note about the last refused one.
          if (transaction.docChanged && !transaction.getMeta('projection')) say('');
          bridge?.applied(transaction);
          followSlash(transaction);
          if (
            bridge &&
            (transaction.selectionSet || transaction.docChanged) &&
            // Someone who cannot edit does not show their caret to the others. The read-only
            // view can now take focus (it is a tab stop), so this has to be said.
            opts.editable &&
            editor.view.hasFocus()
          ) {
            // The state now, not the transaction's: applying it can have changed the document
            // under it (leaving a list), and the bridge's model is that of the document now.
            const { doc, selection } = editor.state;
            opts.moved?.(
              toSrc(bridge.model, doc, selection.anchor, -1),
              toSrc(bridge.model, doc, selection.head, -1),
            );
          }
        },
        addKeyboardShortcuts: () => ({
          'Mod-z': ({ editor: e }) => {
            // A paragraph just opened with Enter is not in the paper yet: taking it back is the undo.
            const sel = e.state.selection;
            if (bridge.model.phantom && sel.empty && !sel.$head.parent.content.size) {
              const near = Selection.findFrom(e.state.doc.resolve(sel.$head.before(1)), -1, true);
              if (near) {
                e.view.dispatch(e.state.tr.setSelection(near).setMeta('own', true));
                return true;
              }
            }
            return !!undo.undo() || true;
          },
          'Mod-y': () => !!undo.redo() || true,
          'Mod-Shift-z': () => !!undo.redo() || true,
          'Mod-i': emph,
          'Mod-b': bold,
          // The paper starts and ends with drawn blocks (the preamble, \end{document}), where the
          // browser's own move to the start or end of the document finds no caret.
          'Mod-Home': ({ editor: e }) => edge(e.view, false, false),
          'Mod-End': ({ editor: e }) => edge(e.view, true, false),
          'Shift-Mod-Home': ({ editor: e }) => edge(e.view, false, true),
          'Shift-Mod-End': ({ editor: e }) => edge(e.view, true, true),
          'Shift-Enter': () => {
            say('A line break inside a paragraph is made in the source, with \\\\.');
            return true;
          },
          // Alt+= (Windows, Linux) and Alt+letter are taken in handleKeyDown; these work on a Mac too.
          [VISUAL_SHORTCUTS.equation]: () => asked('equation'),
          [VISUAL_SHORTCUTS.reference]: () => asked('reference'),
          [VISUAL_SHORTCUTS.citation]: () => asked('citation'),
          [VISUAL_SHORTCUTS.footnote]: () => asked('footnote'),
          [VISUAL_SHORTCUTS.figure]: () => asked('figure'),
          [VISUAL_SHORTCUTS.table]: () => asked('table'),
          [VISUAL_SHORTCUTS.heading]: () => asked('heading'),
          'Mod-Alt-2': () => asked('heading'),
          'Mod-Alt-3': () => asked('heading'),
          [VISUAL_SHORTCUTS.bulleted]: () => asked('bulleted'),
          [VISUAL_SHORTCUTS.numbered]: () => asked('numbered'),
          // Enter on a selected formula, or inline atom, opens it for editing.
          Enter: ({ editor: e }) => {
            const { selection } = e.state;
            const node = e.state.doc.nodeAt(selection.from);
            if (!opts.editable || selection.empty || !node) return false;
            if (selection.to !== selection.from + node.nodeSize) return false;
            if (node.type.name.startsWith('math_')) {
              if (!opts.editMath) return false;
              openMath(selection.from, node.attrs.src);
              return true;
            }
            if (!opts.editAtom || !node.isInline || !node.isAtom) return false;
            openAtom(selection.from, node);
            return true;
          },
        }),
      }),
    ],
    editorProps: {
      attributes: attributes(opts.label),
      // These keys act where the caret is on the screen, even straight after a caret key.
      handleKeyDown: (view, e) => {
        if (!view.composing && slashKey(e)) return true;
        if (!view.composing && lineEdge(view, e)) return true;
        // Shift+F10 opens the menu at the caret, as the menu key does. Not every browser makes it
        // a contextmenu event (Chrome on a Mac does not), so it is not left to the browser.
        if (
          e.key === 'F10' &&
          e.shiftKey &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          opts.menu &&
          opts.editable
        ) {
          catchUp();
          openMenu(null);
          return true;
        }
        // Backspace takes back what was held back while a Markdown marker's command is on its way.
        if (
          ahead?.text &&
          ahead.moves === moves &&
          e.key === 'Backspace' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey
        ) {
          ahead.text = [...ahead.text].slice(0, -1).join('');
          return true;
        }
        // The older Alt+letter shortcuts, only where Alt left the key as it is (not on a Mac,
        // where Option types another character, or starts an accent).
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !view.composing) {
          const what = Object.hasOwn(ALT_KEYS, e.key) ? ALT_KEYS[e.key] : undefined;
          if (what && opts.ask && opts.editable) {
            opts.ask(what);
            return true;
          }
        }
        if (!opts.editable && !view.composing) {
          const mod = e.ctrlKey || e.metaKey;
          if (
            (e.key.length === 1 && !mod && !e.altKey) ||
            ['Enter', 'Backspace', 'Delete'].includes(e.key) ||
            (mod && ['z', 'y', 'b', 'i'].includes(e.key.toLowerCase()))
          )
            return refuse();
        }
        // A printable key too: typed over a selection that was just made with the mouse, it must
        // replace the selection the person sees. If the editor still held an older, collapsed one,
        // the browser would make the change itself, across blocks, and the bridge would refuse it.
        if (
          !view.composing &&
          (['Enter', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight'].includes(e.key) ||
            (e.key.length === 1 && !e.ctrlKey && !e.metaKey))
        )
          catchUp();
        return false;
      },
      // A space after `#`, `-` or `1.` alone in a paragraph makes a heading or a list; a slash
      // at the start of a block or after a space opens the `/` menu.
      handleTextInput: (view, from, to, text) => {
        // Typed while a Markdown marker's command is on its way: held back for the new block.
        if (ahead && ahead.moves === moves && !view.composing) {
          ahead.text += text;
          return true;
        }
        if (text === ' ' && from === to && from === view.state.selection.head)
          return markdown(view);
        if (text === '/') slashTyped(view, from, to);
        return false;
      },
      // A click on a marked stretch (a comment thread, a proposed change, a language finding)
      // shows it in the review drawer. The caret still goes where the click was.
      handleClick: (view, _pos, event) => {
        if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey)
          return false;
        const target =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-review-kind]')
            : null;
        if (!target || !view.dom.contains(target)) return false;
        const tab = REVIEW_TAB[target.dataset.reviewKind ?? ''];
        if (!tab) return false;
        const focusId = target.dataset.reviewId;
        openDrawer({ mode: 'review', tab, ...(focusId ? { focusId } : {}) });
        return false;
      },
      // A press of the mouse or a key in the text: the caret is the person's from then on.
      handleDOMEvents: {
        blur: () => {
          closeSlash();
          // The editor stops following the browser's selection when the keyboard leaves, and
          // writes its own record back when the keyboard returns. That record can be a key
          // behind (it hears of a moved caret at selectionchange, which can come late on a busy
          // page): Shift and an arrow, then away and back, and the last key's move was undone.
          catchUp();
          return false;
        },
        mousedown: () => {
          acted++;
          return false;
        },
        keydown: () => {
          acted++;
          return false;
        },
        copy: copySource,
        cut: copySource,
      },
      // What is pasted goes in as its words, as if typed: the clipboard's formatting is not LaTeX.
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        // LaTeX copied from a paper (this view or the source) goes in as LaTeX, if it stands alone.
        const latex = data?.getData(LATEX_TYPE) ?? '';
        if (opts.editable && latex && pasteable(latex) && takeSource(latex)) return true;
        const text = data?.getData('text/plain') ?? '';
        const files = [...(data?.files ?? [])];
        // A picture pasted (a screenshot, a copied file, whose name may come as its text) goes to
        // whoever uploads it, if anyone does.
        if (
          opts.editable &&
          opts.onDropFiles &&
          files.length &&
          (!text.trim() || files.some((f) => f.name === text.trim()))
        ) {
          catchUp();
          opts.onDropFiles(files, editor.state.selection.from);
          return true;
        }
        return take(text, files.length);
      },
      // What is dropped goes in as its words, where it is dropped, as pasted text does.
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false; // a drag within the text: as before
        const data = event.dataTransfer;
        const text = data?.getData('text/plain') ?? '';
        if (!text.trim() && !data?.files.length) return false;
        event.preventDefault();
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (hit) selectAt(hit.pos); // empty selection, so several paragraphs go in
        // Files (a picture from the desktop) go to whoever uploads them and inserts them.
        if (opts.editable && opts.onDropFiles && data?.files.length) {
          opts.onDropFiles([...data.files], editor.state.selection.from);
          return true;
        }
        return take(text, data?.files.length ?? 0, 'dropped');
      },
    },
  });
  bridge = new Bridge(opts.ytext, editor.schema, {
    sourceOnly: opts.sourceOnly,
    transparent,
  });
  undo.addTrackedOrigin(bridge);
  bridge.onReject = () => say('That edit spans LaTeX structure. Make it in the source editor.');
  bridge.attach({ getState: () => editor.state, dispatch: (tr) => editor.view.dispatch(tr) });
  bridge.sync();

  // Our own menu in place of the browser's, unless Shift is held with a right-click: that one has
  // copy, paste and spelling, and stays one key away. Shift+F10 also arrives with Shift held but
  // from the keyboard (not button 2), and it is the keyboard's way to this menu, so it opens ours.
  const onMenu = (event: MouseEvent) => {
    if (!opts.menu || !opts.editable || (event.shiftKey && event.button === 2)) return;
    event.preventDefault();
    // From the keyboard there is no pointer: the menu opens at the caret.
    openMenu(event.button === 2 ? event : null);
  };
  /** The menu "At this place": at a right click, or (`null`) at the caret, for the keyboard. */
  const openMenu = (event: MouseEvent | null) => {
    if (!opts.menu) return;
    const caret = editor.view.coordsAtPos(editor.state.selection.from);
    const at = event
      ? { x: event.clientX, y: event.clientY, top: event.clientY }
      : { x: caret.left, y: caret.bottom, top: caret.top };
    const hit = event ? editor.view.posAtCoords({ left: at.x, top: at.y }) : null;
    // A click on a formula lands inside it (`inside`) or just beside it.
    const pos = hit ? (hit.inside >= 0 ? hit.inside : hit.pos) : editor.state.selection.from;
    const node = editor.state.doc.nodeAt(pos);
    const edit =
      node?.type.name.startsWith('math_') && opts.editMath
        ? { name: 'formula', run: () => openMath(pos, node.attrs.src) }
        : node?.isInline && node.isAtom && opts.editAtom
          ? { name: atomName(node), run: () => openAtom(pos, node) }
          : undefined;
    // The caret goes where the click was, so that what is inserted goes there too.
    if (hit && !edit) selectAt(hit.pos);
    opts.menu({ ...at, edit });
  };
  editor.view.dom.addEventListener('contextmenu', onMenu);

  // Tabbed into, the editor has the keyboard, but the browser may have nowhere to put a caret:
  // a file begins with its preamble, which is not text. The editor then assumes there is
  // nothing to do, and the arrow keys do nothing either. So the caret is put where the
  // editor's own selection is. Only when the keyboard brought the focus: a click puts the
  // caret where the click was, and must be left alone.
  let byPointer = false;
  const onPointer = () => {
    byPointer = true;
    setTimeout(() => (byPointer = false), 500);
  };
  editor.view.dom.addEventListener('pointerdown', onPointer, true);
  const onFocus = () => {
    if (byPointer) return;
    requestAnimationFrame(() => {
      if (byPointer || editor.isDestroyed || !editor.view.hasFocus()) return;
      const sel = editor.view.dom.ownerDocument.getSelection();
      if (sel?.anchorNode && editor.view.dom.contains(sel.anchorNode)) return;
      editor.view.focus();
    });
  };
  editor.view.dom.addEventListener('focus', onFocus);

  const handle = {
    editor,
    bridge,
    emph,
    bold,
    insertion,
    footnote,
    heading,
    list,
    /** The file has another name: the view is called after it. */
    name(label: string) {
      editor.setOptions({
        editorProps: { ...editor.options.editorProps, attributes: attributes(label) },
      });
    },
    /** Put the keyboard back in the visual view, with the caret where it should be. */
    focus() {
      const kept = resume;
      resume = null;
      // The person has already clicked or typed in the text since the window was asked for: the
      // caret is theirs. (A window closed with Escape is gone before this is called.)
      if (kept && kept.acted !== acted) return;
      const { from, to } = kept ?? editor.state.selection;
      editor.view.focus();
      selectAt(from, to);
    },
    /**
     * Take the selection as it is on the screen. The editor's own record of it can be a few
     * keys behind, and stops following once the keyboard has gone elsewhere.
     */
    catchUp,
    /** Mark these stretches of the source in the text. */
    setMarks(ranges: typeof marked) {
      marked = ranges;
      // Nothing changes but what is drawn. But any update writes the editor's record of the
      // selection to the screen, so take the screen's first: it can be a few keys ahead.
      catchUp();
      editor.view.dispatch(editor.state.tr.setMeta('marks', true));
    },
    /** Draw other people's carets again, as they are now. */
    redrawCarets() {
      // Nothing changes but what is drawn (see setMarks for why the selection is caught up first).
      catchUp();
      editor.view.dispatch(editor.state.tr.setMeta('carets', true));
    },
    /** Where a place in the visual document is in the source text. */
    toSource: (pos: number, side: -1 | 1) => toSrc(bridge.model, editor.state.doc, pos, side),
    /**
     * Where the last insert put the caret, as a place in the source text, or null if none did
     * since this was last asked.
     */
    inserted() {
      const at = insertedAt;
      insertedAt = null;
      return at;
    },
    /** Select, in the visual document, the stretch between two places in the source text. */
    select(from: number, to: number) {
      const at = (off: number) => fromSrc(bridge.model, editor.state.doc, off);
      editor.view.focus();
      selectAt(at(from), at(to));
      editor.view.dispatch(editor.state.tr.scrollIntoView());
    },
    /**
     * Put the selection between two places in the source text without taking the keyboard: where
     * the next tool acts. Pages acts through this view, hidden, at its own caret (G1-F6).
     */
    aim(from: number, to: number) {
      const at = (off: number) => fromSrc(bridge.model, editor.state.doc, off);
      selectAt(at(from), at(to));
    },
    destroy() {
      onShown.disconnect();
      unseen.clear();
      closeSlash();
      editor.view.dom.removeEventListener('contextmenu', onMenu);
      editor.view.dom.removeEventListener('focus', onFocus);
      editor.view.dom.removeEventListener('pointerdown', onPointer, true);
      bridge.destroy();
      editor.destroy();
    },
  };
  if (!opts.rests) return handle;
  // Hidden for good behind Pages: a key typed in the page is drawn here once the browser has
  // nothing else to do (it was a tenth of every key on a long paper, in the key's own task).
  // Whatever reaches the editor through this handle finds it caught up: a tool acting at the
  // page's caret, a selection carried to the source.
  bridge.rest((run) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 500 });
    else setTimeout(run, 50);
  });
  return new Proxy(handle, {
    get(target, key, receiver) {
      bridge.flush();
      return Reflect.get(target, key, receiver);
    },
  });
}
export type Visual = ReturnType<typeof createVisual>;
