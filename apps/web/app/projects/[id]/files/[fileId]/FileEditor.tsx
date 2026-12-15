'use client';

import { defaultKeymap } from '@codemirror/commands';
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import { Compartment, EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { HocuspocusProvider } from '@hocuspocus/provider';
import {
  type Command,
  type CommandResult,
  LATEX_TYPE,
  pasteable,
  watchSaved,
  wholeSpans,
} from '@paperweave/bridge';
import { extractOutline, outlineTitle } from '@paperweave/latex';
import { TextSelection } from '@tiptap/pm/state';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import * as Y from 'yjs';
import { setBibliography } from '../../../../../lib/bibliography';
import { createLatexCompileKeymap, createLatexExtensions } from '../../../../../lib/cm-latex';
import {
  getWordCount,
  onWordCount,
  publishOutline,
  publishView,
  publishWordCount,
  registerActiveEditor,
} from '../../../../../lib/workspace-bus';
import { SelectionMenu, type SelectionMenuRect } from '../../../../../components/selection-menu';
import { pageNonce } from '../../../../../lib/nonce';
import {
  atRisk,
  LEAVE,
  leavesPage,
  place,
  samePage,
  stepsBack,
  wentTo,
} from '../../../../../lib/leaving';
import { foldGutter } from '@codemirror/language';
import { latexHighlight } from '../../../../../lib/cm-latex-highlight';
import { carry, onShow, showInPdf, taken } from '../../../../../lib/pdfsync';
import { wordAt } from '../../../../../lib/pdfword';
import { onFiles, refreshFiles } from '../../../../../lib/paperfiles';
import {
  goneWords,
  type Left,
  RestoreWatch,
  eventName,
  restoreChanges,
  restoreHistory,
  restoredWords,
  heldWords,
  applyWords,
  whyGone,
} from '../../../../../lib/restored';
import { loadsAmsmath } from '../../../../../lib/aligned';
import {
  type PagesHandle,
  type PagesPlace,
  PagesView,
  type PagesSource,
} from '../../../../../lib/pages';
import { type Held, type HeldEdits, heldEdits, notSavedWords } from '../../../../../lib/pages/held';
import { type OpenedPaper, openPaper, relay } from '../../../../../lib/pages/paper';
import type { Mounted } from '../../../../../lib/pages/view';
import {
  NO_ACCESS,
  OVER_BUDGET,
  PAUSE_MS,
  PRESENCE_TOO_LARGE,
  READ_ONLY,
  SIGNED_OUT,
  TOO_LARGE,
  TOO_MANY,
  TRY_AGAIN,
} from '../../../../../lib/syncwords';
import { findIn, piecesOf } from '../../../../../lib/pages/shown';
import type { Refused } from '../../../../../lib/pages/stretch';
import { PagesPdfButton } from '../../../../../components/pages-pdf';
import { setTyping } from '../../../../../lib/typing';
import { type Unsaved, unsavedFlag } from '../../../../../lib/unsaved';
import { textChanged } from '../../../../../lib/pdfstate';
import { createVisual, type Visual, VISUAL_SHORTCUTS } from '../../../../../lib/visual';
import type { LanguageFinding, Proposal, RestoreNote, Thread } from '@paperweave/server';
import { ReviewPanel } from '../../../../../components/review-card';
import Language from './Language';
import { type NoteStore, noteStore } from '../../../../../lib/note';
import Proposals from './Proposals';
import {
  Bold,
  FileSearch,
  Heading,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  MessageSquareText,
  Quote,
  Redo2,
  Search,
  Sigma,
  Table2,
  Undo2,
} from 'lucide-react';
import Toolbar, {
  ReadingLayoutButton,
  shortcutLabel,
  Tool,
  ToolbarMore,
  useApple,
} from './Toolbar';
import Threads, { type Member, type Stretch } from './Threads';
import {
  CitationPicker,
  EditorMenu,
  FloatBox,
  FootnoteBox,
  type FootnoteRequest,
  HeadingBox,
  type HeadingRequest,
  type FloatRequest,
  FormulaBox,
  type FormulaRequest,
  type Level,
  ReferencePicker,
} from './Tools';

// The stretches of text with a thread of comments or a proposed change, marked in the source view.
type Range = { from: number; to: number; kind: 'thread' | 'proposal' | 'finding'; id?: string };
const setMarks = StateEffect.define<Range[]>();
const MARK = {
  thread: Decoration.mark({ class: 'thread-mark' }),
  proposal: Decoration.mark({ class: 'proposal-mark' }),
  finding: Decoration.mark({ class: 'finding-mark' }),
};
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setMarks))
        set = Decoration.set(
          e.value
            .filter((r) => r.to <= tr.newDoc.length)
            .map((r) => MARK[r.kind].range(r.from, r.to)),
          true,
        );
    return set;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// Must match TEXT in packages/server/src/sync.ts.
const TEXT = 'source';
/** The longest name shown, and sent: the sync server keeps no more of one. */
const NAME_MAX = 80;
// Presence colours, chosen to stay readable on white. People are told apart by name as well.
const COLOURS = ['#1f5fbf', '#8a4b00', '#1a7f55', '#9b2d86', '#b3261e', '#5b5bd6'];
const colourFor = (name: string) =>
  COLOURS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % COLOURS.length];

type Sync = {
  connected: boolean;
  loaded: boolean;
  refused: boolean;
  /** The paper was restored while this person was offline with edits of their own. */
  held: boolean;
  /** The server would not take an edit for its size. Their unsaved edits cannot be kept. */
  tooLarge: boolean;
  /** The server is not taking edits from them for a moment, for how many they have sent. Kept. */
  paused: boolean;
  /** The server turned this window away: the person has the file open in too many. Kept until a connection holds. */
  crowded: boolean;
  /** Their sign-in has ended. The page waits for them to sign in again. */
  signedOut: boolean;
  /** Their role on the paper, if it is no longer the one this page was made for, and whether
   * with it they have lost the editing this page offers. */
  role: { now: string; lost: boolean } | null;
};
type Mode = 'visual' | 'source';
/** The sync server's answer to a structural edit. */
type Reply = { result?: CommandResult; update?: string; error?: string };
/** Its answer to "do you have all my changes?". */
type Saved = { n: number; saved: boolean };
/** What it says, unasked, of the person's role: on connecting, and when it changes. */
type Role = { role: string; canWrite: boolean };

const toBase64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

// Which view this person last chose, kept in this browser: for any file, and for each file (read
// only for a paper that opens in Source, `sourceFirst`). Storage can be shut (private windows, a
// setting): then nothing is remembered and nothing breaks.
const VIEW = 'paperweave.view';
const chosenView = (file?: string): Mode | null => {
  try {
    const v = localStorage.getItem(file ? `${VIEW}.${file}` : VIEW);
    return v === 'visual' || v === 'source' ? v : null;
  } catch {
    return null;
  }
};
const rememberView = (m: Mode, file: string) => {
  try {
    localStorage.setItem(VIEW, m);
    localStorage.setItem(`${VIEW}.${file}`, m);
  } catch {
    // Shut: nothing is remembered.
  }
};

/**
 * The source view: the mono face, the colours of the look, and three token colours
 * (a comment, a control sequence, a dollar sign). Only face and colour: no size, line height or
 * padding is set, so a line is as tall as the editor's own and the caret lands in the same
 * places. The token colours are variables (next/source.css), so the dark theme changes them there.
 */
const nextTokens = {
  comment: Decoration.mark({ class: 'pw-src-comment' }),
  command: Decoration.mark({ class: 'pw-src-command' }),
  math: Decoration.mark({ class: 'pw-src-math' }),
};
const nextDecorator = new MatchDecorator({
  // A comment to the end of the line, a control sequence (`\%` is one, so not a comment), `$`.
  regexp: /%.*|\\(?:[a-zA-Z@]+\*?|[^a-zA-Z@])|\$\$?/g,
  decoration: (m) =>
    m[0][0] === '%' ? nextTokens.comment : m[0][0] === '\\' ? nextTokens.command : nextTokens.math,
});
const nextBase = EditorView.theme({
  '&': { color: 'var(--foreground)', backgroundColor: 'var(--card)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)' },
  '.cm-gutters': {
    color: 'var(--muted-foreground)',
    backgroundColor: 'var(--background)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--src-active-line)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { backgroundColor: 'var(--accent)' },
});
const nextTheme = [
  nextBase,
  ViewPlugin.fromClass(
    class {
      tokens: DecorationSet;
      constructor(view: EditorView) {
        this.tokens = nextDecorator.createDeco(view);
      }
      update(u: ViewUpdate) {
        this.tokens = nextDecorator.updateDeco(u, this.tokens);
      }
    },
    { decorations: (v) => v.tokens },
  ),
];

/**
 * The source view's name, and an explicit tab stop, editable or not: a bare contenteditable reads
 * as tabIndex -1 to tools that check whether a scrolling region can be reached by keyboard.
 */
const sourceNamed = (path: string) =>
  EditorView.contentAttributes.of({ 'aria-label': `LaTeX source of ${path}`, tabindex: '0' });

/** A shortcut as lib/visual.ts writes it (`Mod-Shift-e`), as the toolbar writes it (`Mod+Shift+E`). */
const plus = (key: string) =>
  key
    .split('-')
    .map((k) => (k.length === 1 ? k.toUpperCase() : k))
    .join('+');

/**
 * The editor's shortcuts, written once: the visual view's keymap (`VISUAL_SHORTCUTS`, in
 * lib/visual.ts) binds them, the source view's below binds the same, and the toolbar's tooltips
 * say them. Mod is Command on a Mac and Ctrl elsewhere; none is an Option+letter, which a Mac
 * types as a character.
 */
const KEYS = {
  emph: plus(VISUAL_SHORTCUTS.italic),
  bold: plus(VISUAL_SHORTCUTS.bold),
  undo: plus(VISUAL_SHORTCUTS.undo),
  redo: plus(VISUAL_SHORTCUTS.redo),
  reference: plus(VISUAL_SHORTCUTS.reference),
  citation: plus(VISUAL_SHORTCUTS.citation),
  equation: plus(VISUAL_SHORTCUTS.equation),
  footnote: plus(VISUAL_SHORTCUTS.footnote),
  figure: plus(VISUAL_SHORTCUTS.figure),
  table: plus(VISUAL_SHORTCUTS.table),
  heading: plus(VISUAL_SHORTCUTS.heading),
  bulleted: plus(VISUAL_SHORTCUTS.bulleted),
  numbered: plus(VISUAL_SHORTCUTS.numbered),
  find: 'Mod+F',
  showInPdf: 'Mod+Shift+Enter',
} as const;
/** The same, as CodeMirror writes a key. */
const cmKey = (shortcut: string) =>
  shortcut.replaceAll('+', '-').replace(/-([A-Z])$/, (_, k: string) => `-${k.toLowerCase()}`);

/** Told to the workspace's Review pill: how many threads and proposals are open in this file. */
const REVIEW_COUNT_EVENT = 'paperweave:review-count';

/** Words a reader would count: comments, the preamble and command names are not words. */
function countWords(src: string): number {
  let body = src.replace(/(^|[^\\])%.*$/gm, '$1');
  const begin = body.indexOf('\\begin{document}');
  if (begin >= 0) body = body.slice(begin + '\\begin{document}'.length);
  const end = body.indexOf('\\end{document}');
  if (end >= 0) body = body.slice(0, end);
  body = body.replace(
    /\\(?:begin|end|label|ref|eqref|cite|includegraphics)\s*(?:\[[^\]]*\])?\{[^}]*\}/g,
    ' ',
  );
  body = body.replace(/\\[a-zA-Z@]+\*?/g, ' ');
  return body.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

/**
 * The count of words, read from the workspace's bus: a new count draws this alone, not the whole
 * editor (which, held as the editor's own state, took 58 to 88 ms at CI's speed after every pause
 * in typing).
 */
function Words() {
  const n = useSyncExternalStore(onWordCount, getWordCount, () => null);
  return n === null ? null : (
    <span className="editor-words">
      {n.toLocaleString()} {n === 1 ? 'word' : 'words'}
    </span>
  );
}

/** Pictures LaTeX can draw, which a drop into the text uploads and puts in. */
const PICTURE = /\.(png|jpe?g|pdf|eps)$/i;
/** Larger files go through the list of files, which uploads them straight to storage. */
const DROP_MAX = 4_000_000;

/**
 * Upload a picture dropped into the text, beside the file it was dropped into, and find the name
 * `\includegraphics` knows it by.
 */
async function uploadPicture(
  projectId: string,
  beside: string,
  file: File,
): Promise<{ path: string; target: string } | { problem: string }> {
  if (file.size > DROP_MAX)
    return { problem: `${file.name} is too large to drop here. Upload it from the list of files.` };
  const name = file.name.replace(/\s+/g, '-').replace(/[%#"{}\\]/g, '');
  const folder = beside.includes('/') ? beside.slice(0, beside.lastIndexOf('/') + 1) : '';
  const path = `${folder}${name}`;
  const form = new FormData();
  form.set('path', path);
  form.set('file', file);
  const res = await fetch(`/projects/${projectId}/files`, {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: form,
  }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as {
    file?: { path: string };
    error?: string;
  } | null;
  if (!res?.ok || !body?.file)
    return {
      problem:
        res?.status === 409
          ? `${path} is already in the paper. Rename the picture, or insert it as a figure.`
          : (body?.error ??
            `${file.name} could not be uploaded. Check the connection and try again.`),
    };
  const added = body.file.path;
  const pictures = (await fetch(`/projects/${projectId}/pictures`)
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => [])) as { path: string; target: string }[];
  const target = pictures.find((p) => p.path === added)?.target ?? added;
  return { path: added, target };
}

/** A match in the visual view, as positions in its document. */
type Match = { from: number; to: number };
/** What the visual view's find bar asks of the editor. */
type VisualFind = {
  search(query: string, matchCase: boolean): Match[];
  /** Select a match without taking the keyboard from the find bar, and scroll to it. */
  select(m: Match): void;
  /** Where a match is on the screen, a box per line. */
  rects(m: Match): DOMRect[];
  /** Replace matches that are plain words, through the server; says how many were. */
  replace(ms: Match[], replacement: string): Promise<{ done: number; skipped: number }>;
  caret(): number;
  selected(): string;
  /** Give the keyboard back to the text, with the match selected if one is given. */
  focus(on?: Match): void;
  onChange(fn: () => void): () => void;
};

/** The drawer the workspace keeps for the review lists, when the page has one (files/layout.tsx). */
const REVIEW_HOST = 'pw-review-drawer-host';
const reviewHost = () => document.getElementById(REVIEW_HOST);
const noHost = () => null;
const noWatch = () => () => {};

/** A moment as the reader's clock shows it. */
const clock = (at: string) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * One file, open for live editing. A .tex file has two views of the same text, visual and source;
 * anything else has the source view only.
 */
export default function FileEditor(props: {
  projectId: string;
  fileId: string;
  path: string;
  canWrite: boolean;
  /** Their role on the paper when the page was made. */
  role: string;
  user: string;
  syncUrl: string;
  /** The paper's root file, by its path: Pages shows the whole paper it reads (lib/pages/paper.ts). */
  root: string | null;
  /** Whether this file has a visual view at all. */
  visual: boolean;
  /** `PAGES` is on: Pages shows in the place of the visual view, at the full width. */
  pages: boolean;
  /** A file of definitions: its visual view shows it, but it is edited in source. */
  sourceOnly: boolean;
  /** Why this paper opens in Source though Pages is on (lib/pages/opens.ts), or null. */
  sourceFirst: string | null;
  /** The paper's own macros, so that formulas written with them are drawn as formulas. */
  macros: Record<string, string>;
  /** Known preamble definitions opaque to the simple macro reader. */
  opaqueMacros: string[];
  /** Environments the paper declares with \\newtheorem: prose in the visual view. */
  prose: string[];
  /** The paper's macros that only print words (\\newcommand{\\sys}{PaperWeave}), and what each prints. */
  words: Record<string, string>;
  /** Whether this person may comment, and the others on the paper, whom they can mention. */
  canComment: boolean;
  members: Member[];
  /** The paper's owner allows passages to be sent to a model for a review. */
  canReview: boolean;
}) {
  const { projectId, fileId, canWrite, user, syncUrl, sourceOnly } = props;
  const host = useRef<HTMLDivElement>(null);
  const visualHost = useRef<HTMLDivElement>(null);
  /** Where the page's bar goes in the toolbar's row: what Pages says, off the page (PagesView). */
  const pagesSlot = useRef<HTMLSpanElement>(null);
  const live = useRef<{ view: EditorView; visual: Visual | null; undo: Y.UndoManager }>(null);
  // A paper Pages can't lay out well yet opens in Source, saying why, unless Pages was chosen for
  // this file by hand (below, once the browser's storage can be read).
  const fellBack = props.pages && props.visual && !sourceOnly && !!props.sourceFirst;
  const [mode, setMode] = useState<Mode>(
    props.visual && !sourceOnly && !fellBack ? 'visual' : 'source',
  );
  /** Why the paper opened in Source, said until the person chooses a view by hand. */
  const [why, setWhy] = useState(fellBack ? props.sourceFirst : null);
  // The toolbar's line of news: a store drawn by `Note` alone (lib/note.ts says why).
  const [notes] = useState(noteStore);
  const setNote = notes.set;
  /**
   * The source view's edits, set once the editors exist. `fix` holds on to the selection (or a
   * place) as it is now, and returns how to put LaTeX there later, wherever the text has moved it
   * meanwhile; `caret` is where in that LaTeX the caret goes. False if it cannot be put.
   */
  const source = useRef<{
    fix(from?: number, to?: number): (latex: string, caret?: number) => boolean;
    selected(): string;
    focus(): void;
  } | null>(null);
  /** Searching the visual view's text, set once the editors exist. */
  const visualFind = useRef<VisualFind | null>(null);
  const [findOpen, setFindOpen] = useState<{ seed: string } | null>(null);
  /** Where the selection is on the screen, for the menu of things to do with it. */
  const [selRect, setSelRect] = useState<SelectionMenuRect | null>(null);
  /**
   * Which selection there is, counted: one more each time it is seen to be another (none, too).
   * Kept here, not where it is looked at below, so that the count only ever goes up.
   */
  const selectionSeen = useRef<{ which: string | null; made: number }>({ which: null, made: 0 });
  /** Look at the selection now (`lookAtSelection` below), and say its count. */
  const selectionMade = useRef<() => number>(() => 0);
  /** Files dropped into either view: uploaded, and put in. Set on every draw. */
  const dropped = useRef<(files: File[], where: 'visual' | number) => void>(() => {});
  /** Put LaTeX where the caret is, in whichever view is showing. */
  const insertAt = useRef<(latex: string) => void>(() => {});
  // The editors are made once; they read which view is showing from here.
  const modeNow = useRef(mode);
  modeNow.current = mode;
  // With PAGES on, the visual mode is Pages: the whole width, and no PDF pane (the workspace
  // hides it when told). The visual editor below stays made, hidden, as the bridge to the text.
  const pagesOn = props.pages && props.visual && !sourceOnly;
  const apple = useApple();
  // Mod+Shift+L swaps full-width Pages and Source at the same place, from wherever the focus is.
  useEffect(() => {
    if (!pagesOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'l')
        return;
      e.preventDefault();
      const next: Mode = modeNow.current === 'source' ? 'visual' : 'source';
      rememberView(next, fileId);
      setWhy(null);
      setSelRect(null);
      if (next === 'source') setFindOpen(null);
      switchTo.current(next);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [pagesOn, fileId]);
  /** What Pages edits (the shared text and the person's history), once the editors exist. */
  const [pagesSource, setPagesSource] = useState<PagesSource | null>(null);
  const pagesMounted = useRef<Mounted | null>(null);
  /**
   * Edits made on the page and refused (a co-author changed the same text first), held until the
   * person chooses (lib/pages/held.ts). While there is one the status never says "saved".
   */
  const [heldList, setHeldList] = useState<readonly Held[]>([]);
  // The held edits with a choice to make: not one still being typed in an open box (G1-F29).
  const heldShown = heldList.filter((h) => !h.editing);
  const heldNow = useRef<{ board: HeldEdits | null; list: readonly Held[] }>({
    board: null,
    list: [],
  });
  /** Where the caret is in Pages, and where to put it when Pages is drawn again (the toggle). */
  const pagesHandle = useRef<PagesHandle>({
    start: null,
    read: () => null,
    held: () => null,
    land: () => {},
    stretch: () => null,
    // Asked for before Pages is drawn ("Show in the text" as the file arrives): the view selects
    // it once it is there, as it takes the toggle's place.
    select: (from, to) => {
      pagesHandle.current.start = { anchor: from, head: to };
    },
  });
  /** Pages' handle, of the paper where Pages shows a paper of several files (lib/pages/paper.ts). */
  const [paperView] = useState(() => relay(pagesHandle.current));
  /** The file is shut, as the editors are while it has not arrived. */
  const [locked, setLockedState] = useState(true);
  useEffect(() => {
    publishView(mode === 'source' ? 'source' : pagesOn ? 'pages' : 'visual');
  }, [mode, pagesOn]);
  /**
   * Put the caret on a place of this file: the clicked `word` on the line, or else how far along
   * the line (`share`), or else the line's start. Returns the line it went to. Set once the
   * editors exist.
   */
  const jump = useRef<(line: number, share?: number, word?: string) => number>((line) => line);
  /** The line the caret is on, and how far along it. */
  const placeNow = useRef<() => { line: number; share: number }>(() => ({ line: 1, share: 0 }));
  /**
   * The selected stretch as two places that move with the text, and how to select one again. In
   * Pages, a selection that has no exact stretch of the text is refused, with why (G1-F30).
   */
  const stretch = useRef<(orCaret?: boolean) => Stretch | Refused | null>(() => null);
  /** The stretch, for those that only take one: a refused selection is none. */
  const stretchOnly = (orCaret?: boolean) => {
    const s = stretch.current(orCaret);
    return s && 'refused' in s ? null : s;
  };
  const showStretch = useRef<(from: string, to: string) => boolean>(() => false);
  /** Whether this connection has the file's text yet, and who is waiting for that (see `show`). */
  const synced = useRef({ yes: false, waiting: [] as (() => void)[] });
  /** Shows a stretch once the text is here: before then, where it stands cannot be told. */
  const show = (from: string, to: string) =>
    new Promise<boolean>((done) => {
      const go = () => done(showStretch.current(from, to));
      if (synced.current.yes) go();
      else synced.current.waiting.push(go);
    });
  /** Where a stretch stands in this copy of the text now, as fresh places and its words. */
  const standing = useRef<(from: string, to: string) => Stretch | null>(() => null);
  /** The file's threads as last read, and how to mark their stretches where they now stand. */
  const threadsNow = useRef<Thread[]>([]);
  const proposalsNow = useRef<Proposal[]>([]);
  const findingsNow = useRef<LanguageFinding[]>([]);
  /** Replace a stretch with other words through the server, if it still says what it said. */
  const changeText = useRef<
    (from: string, to: string, expected: string, replacement: string) => Promise<boolean>
  >(async () => false);
  const markThreads = useRef(() => {});
  const router = useRouter();
  /** Whether leaving this page now is fine, or the person agreed to lose what is unsaved. */
  const mayLeave = useRef<() => boolean>(() => true);
  // A double-click in the PDF asks for a line: of this file, or of another one of the paper.
  useEffect(
    () =>
      onShow('source', (place) => {
        if (place.fileId === fileId) return jump.current(place.line, place.share, place.word);
        // The place goes on with the person, in the browser; the address says only the line.
        if (mayLeave.current()) {
          carry(place);
          router.push(`/projects/${projectId}/files/${place.fileId}?line=${place.line}`);
        }
      }),
    [fileId, projectId, router],
  );
  // The paper's macros as they were when the page was made. Not a reason to rebuild the editors.
  const macros = useRef(props.macros);
  const opaqueMacros = useRef(props.opaqueMacros);
  // The same for the paper's own theorem environments: a \\newtheorem added since shows raw until reload.
  const prose = useRef(props.prose);
  // And the macros that print words: one defined since shows as a command until reload.
  const words = useRef(props.words);
  /** A formula being edited or inserted, a reference being chosen, and the menu, when open. */
  const [formula, setFormula] = useState<FormulaRequest | null>(null);
  const [picker, setPicker] = useState<{ apply: FormulaRequest['apply'] } | null>(null);
  const [citing, setCiting] = useState<{ apply: FormulaRequest['apply'] } | null>(null);
  const [float, setFloat] = useState<FloatRequest | null>(null);
  const [heading, setHeading] = useState<HeadingRequest | null>(null);
  const [footnote, setFootnote] = useState<FootnoteRequest | null>(null);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    top: number;
    edit?: { name: string; run(): void };
  } | null>(null);
  /**
   * In Pages, the typed letters of a command whose tool is being asked for, as places in the text
   * (set for the length of the ask, which is made at once): the insert takes them in place.
   */
  const replacing = useRef<{ anchor: number; head: number } | null>(null);
  /**
   * In Pages, what to do if the window such a command opened closes with nothing inserted
   * (G1-F24: the letters typed are given back as LaTeX, never left as `\textbackslash{}cite`).
   */
  const typedAsk = useRef<(() => void) | null>(null);
  /** Start inserting something where the caret is. The place is fixed now, not when it is done. */
  const inSource = () => modeNow.current === 'source' || !live.current?.visual;
  const inPages = () => pagesOn && modeNow.current === 'visual';
  /**
   * In Pages the tools act through the visual editor, made and hidden as the bridge to the text
   * (G1-F6). Its own caret is not the person's: it stood where the file's text arrived (the
   * start of the abstract), and every insert went there. So it is first put where Pages' caret
   * is, or was when the keyboard left the text for the toolbar. False, and why said, where there
   * is no such place: none chosen yet, the text it stood by deleted since, or an empty paragraph
   * just opened with Enter, which the file does not have yet (none is guessed at).
   */
  const aim = (): boolean => {
    if (!inPages()) return true;
    const visual = live.current?.visual;
    // A command typed in the text (`\cite{`) asks with its letters, which the insert takes: the
    // place is theirs, and holds even in a paragraph just opened with Enter (G1-F20).
    if (replacing.current && visual) {
      visual.aim(replacing.current.anchor, replacing.current.head);
      return true;
    }
    const held = pagesHandle.current.held();
    if (held === 'gone') {
      setNote(
        'The text where the caret was has changed since. Nothing was changed: put the caret where it should go, then try again.',
      );
      return false;
    }
    if (held === 'new') {
      setNote(
        'The new paragraph is not in the paper until something is typed in it. Type in it first, then try again.',
      );
      // This refusal opens no window to return focus from. Keep the empty paragraph's caret.
      pagesHandle.current.land(null);
      return false;
    }
    if (!held || !visual) {
      setNote('Put the caret in the text where it should go, then try again.');
      return false;
    }
    visual.aim(held.anchor, held.head);
    return true;
  };
  // The editors are made once; what they call must be what this render means.
  const aimNow = useRef(aim);
  aimNow.current = aim;
  /** In Pages, where the caret goes once what a window inserts is in: just after it. */
  const landing = useRef<PagesPlace | null>(null);
  /**
   * In Pages, an insert's `apply`, which once it is in also says so and leaves the caret for
   * Pages just after it (the visual editor's caret is put there by the insert). One the server
   * turned away, because the text there changed meanwhile, is said too: nothing was inserted.
   */
  const landed = <A extends unknown[], R>(name: string, apply: (...a: A) => Promise<R>) =>
    !inPages()
      ? apply
      : async (...a: A) => {
          // (An insert made before this one is not this one's.)
          live.current?.visual?.inserted();
          const result = await apply(...a);
          const visual = live.current?.visual;
          // It went in: the command typed for it (G1-F24) is not given back.
          if (result === 'applied' || result === 'duplicate') typedAsk.current = null;
          if (result === 'conflict')
            setNote(
              `The text there changed before the ${name.toLowerCase()} went in. Nothing was inserted: try again.`,
            );
          else if ((result === 'applied' || result === 'duplicate') && visual) {
            const { from, to } = visual.editor.state.selection;
            // Where the insert itself says the caret goes, in the file: the visual editor's own
            // caret can only stand in text, and after a display that a picture follows that is
            // past the picture (G1-F25).
            const at = from === to ? visual.inserted() : null;
            landing.current =
              at !== null
                ? { anchor: at, head: at }
                : { anchor: visual.toSource(from, -1), head: visual.toSource(to, -1) };
            setNote(`${name} inserted.`);
          }
          return result;
        };
  /** The keyboard back to the text, after a window or a tool: in Pages, just after what went in. */
  const backToText = () => {
    if (!inPages()) return live.current?.visual?.focus();
    const at = landing.current;
    landing.current = null;
    pagesHandle.current.land(at);
  };
  /**
   * The keyboard back to the text, at its caret, in the view that is shown: after the PDF
   * overlay, Escape in the toolbar, and "Skip to the text" (G1-F17). Says whether the text has
   * it now (there is no text to go to while the page is still being drawn).
   */
  const toText = () => {
    if (inPages()) pagesHandle.current.land(null);
    else if (modeNow.current === 'visual') live.current?.visual?.focus();
    else live.current?.view.focus();
    const text = document.getElementById('text');
    return !!text && text !== document.activeElement && text.contains(document.activeElement);
  };
  /** In the source view, the LaTeX goes in as it is, where the selection was when asked. */
  const sourceApply = (): FormulaRequest['apply'] | null => {
    const put = source.current?.fix();
    return put ? async (latex) => (put(latex) ? 'applied' : 'conflict') : null;
  };
  const insertHere = (
    name: string,
    then: (apply: FormulaRequest['apply']) => void,
    block = false,
    formula = false,
  ) => {
    if (!aim()) return;
    const apply = inSource()
      ? sourceApply()
      : live.current?.visual?.insertion({ block, formula, over: inPages() });
    if (apply) then(landed(name, apply));
    else setNote('Put the caret in the text where it should go, then try again.');
  };
  /** Bold or emphasis: in the source view, the command round what is selected. */
  const wrap = (command: string) => {
    if (!inSource()) {
      if (!aim()) return;
      if (command === 'textbf') live.current?.visual?.bold();
      else live.current?.visual?.emph();
      // In Pages, the keyboard goes back to the text, on what was selected.
      if (inPages()) backToText();
      return;
    }
    const words = source.current?.selected() ?? '';
    const put = source.current?.fix();
    const latex = `\\${command}{${words}}`;
    // With nothing selected the caret goes between the braces, ready for the words.
    if (put?.(latex, words ? latex.length : latex.length - 1)) source.current?.focus();
  };
  const askEquation = () =>
    insertHere(
      'Equation',
      (apply) => {
        const file = live.current?.view.state.doc.toString();
        const amsmath = file === undefined ? null : loadsAmsmath(file);
        setFormula({ src: '', place: 'inline', apply, amsmath });
      },
      false,
      true,
    );
  const askReference = () => insertHere('Reference', (apply) => setPicker({ apply }));
  const askCitation = () => insertHere('Citation', (apply) => setCiting({ apply }));
  const askFootnote = () => {
    if (inSource()) {
      const put = source.current?.fix();
      if (put)
        setFootnote({
          apply: async (text) => (put(`\\footnote{${text}}`) ? 'applied' : 'conflict'),
        });
      return;
    }
    if (!aim()) return;
    const apply = live.current?.visual?.footnote();
    if (apply === 'heading')
      setNote('A footnote in a heading stops the build. Put the caret in the text below it.');
    else if (apply) setFootnote({ apply: landed('Footnote', apply) });
    else setNote('Put the caret in the text where it should go, then try again.');
  };
  const askFigure = () =>
    insertHere('Figure', (apply) => setFloat({ kind: 'figure', apply }), true);
  const askTable = () => insertHere('Table', (apply) => setFloat({ kind: 'table', apply }), true);
  const askHeading = () => {
    if (inSource()) {
      const put = source.current?.fix();
      if (put)
        setHeading({
          apply: async (level: Level, title: string) =>
            put(`\n\\${level}{${title}}\n`) ? 'applied' : 'conflict',
        });
      return;
    }
    if (!aim()) return;
    const apply = live.current?.visual?.heading();
    if (apply) setHeading({ apply: landed('Heading', apply) });
    else setNote('Put the caret in a paragraph to add a heading.');
  };
  const askList = (ordered: boolean) => {
    if (inSource()) {
      const kind = ordered ? 'enumerate' : 'itemize';
      const latex = `\\begin{${kind}}\n  \\item \n\\end{${kind}}`;
      if (source.current?.fix()(latex, latex.indexOf('\\item ') + '\\item '.length))
        source.current.focus();
      return;
    }
    if (!aim()) return;
    const apply = live.current?.visual?.list(ordered);
    if (!apply) return setNote('Put the caret in a paragraph to add a list.');
    // Applied at once, with no window: the keyboard goes back to the text, in the new item.
    landed(ordered ? 'Numbered list' : 'Bulleted list', apply)().then(
      (result) => {
        if (result === 'conflict') setNote('That text changed before the edit arrived. Try again.');
        backToText();
      },
      () => setNote('That edit could not be made. Check the connection and try again.'),
    );
  };
  // The editors are made once; what they call must be what this render means.
  const all = {
    emph: () => wrap('emph'),
    bold: () => wrap('textbf'),
    equation: askEquation,
    reference: askReference,
    citation: askCitation,
    footnote: askFootnote,
    figure: askFigure,
    table: askTable,
    heading: askHeading,
    bulleted: () => askList(false),
    numbered: () => askList(true),
  };
  const asks = useRef(all);
  asks.current = all;
  // When a window closes, the keyboard goes back to the text. This runs after the window's own
  // effect has closed it, which is when the browser has handed focus back. Both are layout
  // effects, in the task of the render that closes the window (see useDialog): a key typed
  // between the two would go where the browser handed the focus back, before the caret is put
  // after what was inserted.
  const windowOpen = !!formula || !!picker || !!citing || !!float || !!heading || !!footnote;
  const hadWindow = useRef(false);
  useLayoutEffect(() => {
    if (hadWindow.current && !windowOpen) {
      if (mode === 'visual') backToText();
      else live.current?.view.focus();
      // Closed with nothing inserted: the command typed for it is given back (G1-F24).
      const cancelled = typedAsk.current;
      typedAsk.current = null;
      cancelled?.();
    }
    hadWindow.current = windowOpen;
  }, [windowOpen, mode]);
  // What the bibliography holds, so that citations can say what they cite and the reference list
  // can open an entry's record. Read when the page opens, and again after a citation window
  // closes (an entry may have been added meanwhile).
  useEffect(() => {
    if (!props.visual || citing) return;
    let stop = false;
    void fetch(`/projects/${projectId}/citations`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          found: {
            entries: { key: string; description: string; fileId: string; line: number }[];
          } | null,
        ) => {
          if (stop || !found) return;
          const entries = Object.fromEntries(found.entries.map((e) => [e.key, e.description]));
          // Where each record is, for the reference list's entries to open it; of a key in two
          // .bib files, the first (`citationReport` reports the other as a duplicate).
          const places: Record<string, { fileId: string; line: number }> = {};
          for (const e of found.entries)
            if (!Object.hasOwn(places, e.key)) places[e.key] = { fileId: e.fileId, line: e.line };
          setBibliography({ entries, known: true, places });
        },
      )
      .catch(() => {});
    return () => void (stop = true);
  }, [projectId, props.visual, citing]);
  useEffect(() => () => setBibliography({ entries: {}, known: false }), []);
  // Until the editors exist there is no selection to carry: a click just changes the view.
  const switchTo = useRef<(next: Mode) => void>(setMode);
  // Open in the view this person last chose: for this file if it opened in Source (`fellBack`),
  // else for any. After the first draw, which the server made without knowing it.
  useLayoutEffect(() => {
    const chosen = props.visual && !sourceOnly ? chosenView(fellBack ? fileId : undefined) : null;
    if (fellBack && chosen) setWhy(null);
    if (!chosen || chosen === modeNow.current) return;
    // Read by the editors as they are made, before the view is drawn again.
    modeNow.current = chosen;
    setMode(chosen);
  }, []); // once: later changes are the person's own
  const [sync, setSync] = useState<Sync>({
    connected: false,
    loaded: false,
    refused: false,
    held: false,
    tooLarge: false,
    paused: false,
    crowded: false,
    signedOut: false,
    role: null,
  });
  // Whether this person has edits the server has not confirmed: not in `sync`, so that saying it
  // at a key draws the status line alone, in that key's task (lib/unsaved.ts).
  const [unsaved] = useState(unsavedFlag);
  const keepEdits = useRef(() => {});
  const discardEdits = useRef(() => {});
  const [others, setOthers] = useState<string[]>([]);
  // The paper was restored while this person had the file open: who did it, and to what. Kept
  // until they dismiss it; the status line goes on saying whether their own edits are saved.
  const [restore, setRestore] = useState<RestoreNote | null>(null);
  // The file is no longer served, and the paper's list of files says why: said in the same place.
  const [left, setLeft] = useState<Left | null>(null);
  // The file's name: the one the page was made with, until the list of files, asked for again
  // because someone renamed a file, has another for it. A page made later brings its own.
  const [renamed, setRenamed] = useState<{ made: string; path: string } | null>(null);
  const path = renamed?.made === props.path ? renamed.path : props.path;
  // The editors are made once; what they say on leaving reads the name from here.
  const pathNow = useRef(path);
  pathNow.current = path;
  const named = useRef(new Compartment());
  /** Take away, or put back, what the source editor only draws: hidden, it draws nothing. */
  const parkSource = useRef<(hide: boolean) => void>(() => {});
  /** The source editor, hidden behind Pages, stops being measurable (see where it is made). */
  const endPeek = useRef<() => void>(() => {});
  // Before anything after a switch scrolls or measures the source editor (`show`).
  useLayoutEffect(() => parkSource.current(mode !== 'source'), [mode]);
  useEffect(
    () =>
      onFiles(projectId, (files) => {
        const now = files.find((f) => f.id === fileId)?.path;
        if (now) setRenamed({ made: props.path, path: now });
      }),
    [projectId, fileId, props.path],
  );
  useEffect(() => {
    // Both views are named after the file, for someone who cannot see the name above them.
    live.current?.view.dispatch({ effects: named.current.reconfigure(sourceNamed(path)) });
    live.current?.visual?.name(`${path}, visual editor`);
    // The tab's title begins with the name the page was made with.
    const title = `${props.path} · `;
    if (path !== props.path && document.title.startsWith(title))
      document.title = `${path} · ${document.title.slice(title.length)}`;
  }, [path, props.path]);

  useEffect(() => {
    const doc = new Y.Doc();
    const text = doc.getText(TEXT);
    // A new file's text: nothing of it is unsaved yet.
    unsaved.set(false);
    // The same state when nothing changes: a new object each time draws this whole editor again.
    const update = (change: Partial<Sync>) =>
      setSync((s) =>
        (Object.keys(change) as (keyof Sync)[]).every((k) => Object.is(s[k], change[k]))
          ? s
          : { ...s, ...change },
      );
    const provider = new HocuspocusProvider({
      url: syncUrl,
      name: fileId,
      document: doc,
      // After a failed attempt to connect the library waits longer before each next one, up
      // to half a minute. Five seconds at most here: when a service that was away comes back,
      // what was typed meanwhile should not wait half a minute more to be saved. (The library
      // hands everything here on to the connection it makes; its types for this do not say so.)
      ...({ maxDelay: 5000 } as object),
      // Asked for on every connection attempt: a ticket only lives for a minute.
      token: async () => {
        // Their unsaved edits hold one the server will not take (too large, or not theirs to make):
        // connecting would send it again. Nothing is asked of the server until they are discarded.
        if (oversized || writeRefused) throw new Error('held until the person discards them');
        // A ticket that cannot be fetched is the network or the server having a bad moment, not
        // a refusal: the attempt ends here and another is made shortly.
        // Ten seconds at most: a request that never answers would otherwise hold the attempt for good.
        const res = await fetch(`/api/sync-ticket?file=${fileId}`, {
          signal: AbortSignal.timeout(10_000),
        }).catch(() => null);
        // Not theirs to open (they are off the paper, or it is gone): an empty ticket is refused,
        // and the editor stops (see refuse).
        if (res?.status === 404) return '';
        const answer = res?.ok ? await res.json().catch(() => null) : null;
        // Signed out is not a refusal either: their sign-in ran out, or they signed out in
        // another tab. What they have typed stays here, and the page goes on asking, so that it
        // carries on once they have signed in again.
        const signedOut = res?.status === 401;
        update({ signedOut });
        if (!answer) {
          stumbled = true;
          throw new Error(signedOut ? 'signed out' : 'no ticket this time');
        }
        // Someone else has signed in on this browser. This page, and whatever is unsaved in
        // it, is not theirs: an empty ticket is refused, and the editor stops.
        if (answer.user !== user) return '';
        const { ticket, restored } = answer;
        const note: RestoreNote | null = answer.restore ?? null;
        // Coming back online to a paper that was restored meanwhile: this person's unsent edits
        // were made to text that is no longer there. They are held until the person decides.
        // `null` is not a restore: the file is gone or this person has lost access. The ticket is
        // returned, and the sync server refuses it, which locks the editor (see refuse).
        if (restores.ticket(restored, note, saving.unsaved)) {
          hold(note);
          // Thrown, not sent: the connection attempt ends here, without bothering the server.
          throw new Error('held until the person decides');
        }
        return ticket ?? '';
      },
      onSynced: () => {
        // Back from being away to a paper that was restored meanwhile, with nothing of their own
        // unsent: the text in front of them has changed all the same, and they are told.
        const news = restores.synced();
        if (news) setRestore(news);
        // Synced with nothing unsent: a pause that was for the reconnect's own payload (what an
        // idle tab sends when it connects) is over. With edits unsent, the saved-check ends it.
        setSync((s) => ({ ...s, loaded: true, paused: saving.unsaved ? s.paused : false }));
        synced.current.yes = true;
        // A moment later, once the editors have taken the text in: shown at once, the selection
        // is made over a view that has not caught up.
        for (const go of synced.current.waiting.splice(0)) setTimeout(go, 0);
        // Let in. The server may still close a connection that came too late, a moment after
        // it has synced, so "too many windows" is taken down only once this one has held.
        if (admitting) clearTimeout(admitting);
        const held = setTimeout(() => {
          admitting = null;
          pending.delete(held);
          setSync((s) => (s.crowded ? { ...s, crowded: false } : s));
        }, 2000);
        admitting = held;
        pending.add(held);
        // Arrived from a place in the PDF: go to the line it named, once, now that there is text.
        const line = Number(new URLSearchParams(location.search).get('line'));
        if (line && !arrived) {
          const came = taken(fileId);
          const same = came && came.line === line ? came : null;
          setTimeout(() => jump.current(line, same?.share, same?.word), 0);
        }
        // The file is here: it can be typed in. (Not again on a later reconnect: by then
        // something else may be holding the editor shut.)
        if (!arrived) setLocked(false);
        // The source editor has the text and has drawn what a screen holds: hidden outright now.
        if (!arrived) setTimeout(() => endPeek.current(), 0);
        // Back from being away: files may have been added, removed or renamed meanwhile.
        else void refreshFiles(projectId, user);
        arrived = true;
        // Back in touch: find out whether what was typed meanwhile has arrived.
        saving.reconnected();
      },
      onAuthenticationFailed: ({ reason }) => {
        if (restores.held !== null || oversized || writeRefused) return;
        // Too many windows: not a refusal of the person, which is final. Tried again later.
        if (reason === TOO_MANY) return crowd();
        // "Try again" is the server saying it could not find out yet whether this person may
        // open the file, not that they may not: its database did not answer.
        if (!stumbled && reason !== TRY_AGAIN) return refuse();
        stumbled = false;
        // Closing the connection is what makes the next attempt: see onStatus.
        setTimeout(() => {
          if (wantOpen) provider.configuration.websocketProvider.disconnect();
        }, 1000);
      },
      onStateless: ({ payload }) => {
        const reply:
          | (Reply & { key: string })
          | Saved
          | Role
          | { files: true }
          | { restored: number; restore?: RestoreNote } = JSON.parse(payload);
        if ('role' in reply) return roleIs(reply);
        // A file was added, removed or renamed: the list beside the text, and this file's name.
        if ('files' in reply) return void refreshFiles(projectId, user);
        // A restore made while this tab is connected arrives as ordinary edits; this says it was one.
        if ('restored' in reply) {
          // Said to the person too, unless this is a restore the editor already knew of (the
          // button pressed twice; the server's listener catching up).
          if (restores.heard(reply.restored) && reply.restore) setRestore(reply.restore);
          // A restore brings files back, takes files out and gives files the names they had.
          void refreshFiles(projectId, user);
          return;
        }
        if ('saved' in reply) return saving.answered(reply);
        waiting.get(reply.key)?.(reply);
      },
      // The server closes a file it will no longer serve: access was taken away, or it was deleted.
      // Or it will not take an edit for its size, which a message larger than it reads at all
      // (code 1009) is too. Sent again it would be refused again, so the editor stops.
      onClose: ({ event }) => {
        if (event.reason === NO_ACCESS) return refuse();
        // An edit this person's role cannot make: it was lowered while the edit was on its way.
        // Sent again it would be refused again, so the editor stops and says why. The server
        // closed the socket, which the library would open again: it is not.
        if (event.reason === READ_ONLY) {
          writeRefused = true;
          wantOpen = false;
          provider.configuration.websocketProvider.disconnect();
          update({ role: { now: roleNow, lost: true } });
          setLocked(true);
          return;
        }
        // The sign-in this was opened under has ended, and the server has stopped serving it.
        // Closing the connection is what makes the next attempt (see onStatus), which asks for
        // a ticket and finds out whether this person is still signed in.
        if (event.reason === SIGNED_OUT) {
          if (wantOpen) provider.configuration.websocketProvider.disconnect();
          return;
        }
        // Too many edits lately: not final. What was typed is kept and sent again, but not at
        // once, which would be refused again. The library leaves the socket open after a close
        // message and does not connect again by itself: this closes it and connects later.
        // The same wait after presence that was too large: nothing here sends that, so it is
        // not retried at once, and edits are not said to be paused.
        if (event.reason === OVER_BUDGET || event.reason === PRESENCE_TOO_LARGE) {
          if (event.reason === OVER_BUDGET) update({ paused: true });
          connectLater();
          return;
        }
        // Closed after it was let in, because other windows of this person came first.
        if (event.reason === TOO_MANY) return crowd();
        if (event.reason !== TOO_LARGE && event.code !== 1009) return;
        oversized = true;
        update({ tooLarge: true });
        setLocked(true);
      },
    });
    // Listened for once the provider exists, not handed to it as it is made. The library says
    // "connecting" while it is still being made; this handler then reached for a provider that
    // was not there yet and failed, and the library took that for a failed attempt to connect.
    // A second later it dropped the connection, which was working, and made another. Whatever
    // the server answered in that moment went nowhere.
    let connectedNow = false;
    provider.on('authenticated', () => {
      connectedNow = true;
      update({ connected: true });
    });
    provider.on('status', ({ status }: { status: string }) => {
      // "Connected" is said when the socket opens, before the ticket has been fetched and the
      // server has accepted it: that is `authenticated`, below.
      if (status !== 'connected') {
        connectedNow = false;
        update({ connected: false });
      }
      // The library ignores a request to connect made while a disconnect is still closing,
      // and then stays down. So whenever the connection has closed and this tab should be
      // connected, and the library is not going to try by itself, ask again.
      const socket = provider.configuration.websocketProvider;
      if (status === 'disconnected' && wantOpen && !pausing && !socket.shouldConnect)
        void socket.connect();
    });
    let arrived = false;
    // Whether this person's changes are saved is asked of the server, not inferred: "do you hold
    // every insert and delete I have made?". The sync library's own count of confirmations
    // reaches zero too early after a reconnect.
    let lastChange = 0;
    const saving = watchSaved(doc, {
      send: (question) => provider.sendStateless(question),
      ready: () => provider.synced,
      say: (now) => {
        if (now) lastChange = Date.now();
        // Said at every key and at every answer to it. Only the status line reads it, and is
        // drawn again, in this task: never a moment after (lib/unsaved.ts).
        unsaved.set(now);
        // Everything is held by the server again: the pause, if there was one, is over. (No
        // change, and nothing drawn, when there was none.)
        if (!now) update({ paused: false });
        // The build pane builds soon after this editor's edits are saved and it has gone quiet.
        setTyping(now);
      },
    });
    /** The paper's restores, as this tab's connection knows of them (lib/restored.ts). */
    const restores = new RestoreWatch();
    /** Another file of the paper on the page holds edits made before a restore (lib/pages/paper.ts). */
    let paperHeld = false;
    /** Another file of the paper on the page is no longer served: the page stays shut. */
    let paperGone = false;
    /** The other files of the paper on the page, once Pages shows one (lib/pages/paper.ts). */
    let paper: OpenedPaper = { stop() {}, unsaved: () => false, risky: () => null, keep() {} };
    const holding = () => restores.held !== null || paperHeld;
    /** Unsent edits are held back from a restored paper: shut until the person decides. */
    const hold = (note: RestoreNote | null) => {
      if (note) setRestore(note);
      update({ held: true });
      setLocked(true);
    };
    /** Whether this tab should be connected: false only while the browser says it is offline. */
    let wantOpen = true;
    /** The last attempt to connect ended because no ticket could be fetched. */
    let stumbled = false;
    /** The server refused an edit for its size. */
    let oversized = false;
    /** The server refused an edit for this person's role: connecting would send it again. */
    let writeRefused = false;
    /** The wait, if any, before connecting again after "too many edits". */
    let pausing: ReturnType<typeof setTimeout> | null = null;
    /** Close the socket, which the library leaves open, and connect again after PAUSE_MS. */
    const connectLater = () => {
      provider.configuration.websocketProvider.disconnect();
      if (pausing) clearTimeout(pausing);
      const wait = setTimeout(() => {
        pausing = null;
        pending.delete(wait);
        if (wantOpen) void provider.configuration.websocketProvider.connect();
      }, PAUSE_MS);
      pausing = wait;
      pending.add(wait);
    };
    /** The wait before it is known whether this window can connect. Said once, not on each try. */
    let admitting: ReturnType<typeof setTimeout> | null = null;
    const crowd = () => {
      // A connection that was let in and synced before it was closed must not clear this.
      if (admitting) clearTimeout(admitting);
      update({ crowded: true });
      connectLater();
    };
    const awareness = provider.awareness!;
    awareness.setLocalStateField('user', {
      name: user.slice(0, NAME_MAX),
      color: colourFor(user),
      colorLight: colourFor(user) + '33',
    });
    const seen = () =>
      setOthers(
        [...awareness.getStates()]
          .filter(([id]) => id !== doc.clientID)
          .map(([, s]) => s.user?.name)
          .filter((n): n is string => typeof n === 'string')
          // From other people's browsers: cut, as in the visual view's carets.
          .map((n) => n.slice(0, NAME_MAX)),
      );
    // A co-author's "Use mine" replaced a change of this window's: said once, in the note.
    // What is there when this window connects is old news.
    const toldOf = new Set<string>();
    let told = false;
    const heard = () => {
      for (const [id, s] of awareness.getStates()) {
        const r = id === doc.clientID ? null : (s as { replaced?: unknown }).replaced;
        if (!r || typeof r !== 'object') continue;
        const { id: rid, at, clients, where, what } = r as Record<string, unknown>;
        // The name is the server's own for that connection (presence.ts), not the notice's.
        const by = (s as { user?: { name?: unknown } }).user?.name;
        if (typeof rid !== 'string' || toldOf.has(rid)) continue;
        toldOf.add(rid);
        if (!told || typeof at !== 'number' || Date.now() - at > 5 * 60_000) continue;
        // Told to those who changed the place; when it is not known who did, to everyone else.
        const who = Array.isArray(clients) ? (clients as unknown[]) : [];
        if (who.length && !who.includes(doc.clientID)) continue;
        setNote(
          `${typeof by === 'string' && by ? by.slice(0, NAME_MAX) : 'Someone'} replaced your change to a ${typeof what === 'string' ? what.slice(0, 20) : 'formula'} in ${typeof where === 'string' ? where.slice(0, 20) : 'the paper'}.`,
        );
      }
      told = true;
    };
    heard();
    awareness.on('change', () => {
      seen();
      heard();
      live.current?.visual?.redrawCarets();
    });

    /** Tell the menu of things to do with a selection where the selection is now, once a frame. */
    let selFrame = 0;
    const box = (
      a: { top: number; bottom: number; left: number },
      b: { top: number; bottom: number; left: number },
    ): Omit<SelectionMenuRect, 'made'> => {
      const oneLine = Math.abs(a.top - b.top) < 2;
      return {
        top: Math.min(a.top, b.top),
        bottom: Math.max(a.bottom, b.bottom),
        left: oneLine ? Math.min(a.left, b.left) : a.left,
        width: oneLine ? Math.abs(b.left - a.left) : 0,
      };
    };
    /**
     * The selection in the view shown, as it is now: null when nothing is selected, and undefined
     * when the text has not the keyboard (there is no menu then, and nothing is known to have
     * changed). The visual editor hears of a selection the browser made (a double-click, Shift
     * and an arrow) a moment after it is made, at the browser's selectionchange, which can come
     * frames later on a busy page. Until then the browser's is the one the person sees and acts
     * on, so a text selection is read from the browser.
     */
    const selectionNow = ():
      { which: string; at: () => Omit<SelectionMenuRect, 'made'> | null } | null | undefined => {
      const now = live.current;
      if (!now) return undefined;
      if (now.visual && modeNow.current === 'visual') {
        const v = now.visual.editor.view;
        if (!v.hasFocus()) return undefined;
        let { from, to } = v.state.selection;
        const dom = document.getSelection();
        if (
          v.state.selection instanceof TextSelection &&
          dom?.anchorNode &&
          dom.focusNode &&
          v.dom.contains(dom.anchorNode) &&
          v.dom.contains(dom.focusNode)
        ) {
          try {
            const a = v.posAtDOM(dom.anchorNode, dom.anchorOffset);
            const b = v.posAtDOM(dom.focusNode, dom.focusOffset);
            [from, to] = [Math.min(a, b), Math.max(a, b)];
          } catch {
            // Not a place in the text (inside a widget): the editor's own, then.
          }
        }
        if (from === to) return null;
        return {
          which: `visual:${from}:${to}`,
          at: () => box(v.coordsAtPos(from), v.coordsAtPos(to)),
        };
      }
      const v = now.view;
      if (!v.hasFocus) return undefined;
      const { from, to, empty } = v.state.selection.main;
      if (empty) return null;
      return {
        which: `source:${from}:${to}`,
        at: () => {
          const [a, b] = [v.coordsAtPos(from), v.coordsAtPos(to)];
          return a && b ? box(a, b) : null;
        },
      };
    };
    /**
     * Looks at the selection, and counts it when it is another than the one seen last. Escape
     * puts the menu away for the selection there is until there is another (SelectionMenu), and
     * the count is how the menu tells: the same words selected again are in the same place, but
     * the selection was something else in between, if only a caret. So it is looked at whenever
     * it may have become something else, not only once a frame. A double-click on the words
     * already selected puts a caret down when its first click is let go and selects the words
     * again at its second press, both within a frame (a test's always are, a person's can be on a
     * busy page): the caret is there to be seen only as the second press starts, and neither the
     * frame nor the visual editor ever sees it (`onPointerDown` on the text, below).
     *
     * Without the keyboard nothing is counted: the text given it back with the same words
     * selected has the selection it had.
     */
    const lookAtSelection = () => {
      const sel = selectionNow();
      if (sel === undefined) return null;
      const which = sel ? sel.which : null;
      const seen = selectionSeen.current;
      if (which !== seen.which) selectionSeen.current = { which, made: seen.made + 1 };
      return sel;
    };
    const reportSelection = () => {
      if (selFrame) return;
      selFrame = requestAnimationFrame(() => {
        selFrame = 0;
        const at = lookAtSelection()?.at();
        const r = at ? { ...at, made: selectionSeen.current.made } : null;
        setSelRect((was) =>
          was === r ||
          (was &&
            r &&
            was.top === r.top &&
            was.left === r.left &&
            was.bottom === r.bottom &&
            was.width === r.width &&
            was.made === r.made)
            ? was
            : r,
        );
      });
    };
    selectionMade.current = () => {
      lookAtSelection();
      // The menu is told where the selection is once a frame: what was seen here, at the next.
      reportSelection();
      return selectionSeen.current.made;
    };
    window.addEventListener('scroll', reportSelection, true);

    // One undo history per person, for both views: undo never takes back someone else's edit,
    // except what a co-author wrote inside an insertion being taken back, which goes with it
    // rather than stay as a piece of a word (wholeSpans, packages/bridge/src/undo.ts).
    const undo = wholeSpans(new Y.UndoManager(text));
    const writable = new Compartment();
    // Hidden behind the visual view or Pages, the source editor cannot measure what is in view:
    // it keeps every line of the file drawn, and its gutters and colours were redrawn over all of
    // them at every key typed in the other view (a third of each keystroke on a 30-page paper).
    // They are put back, over the lines in view, when it is shown.
    const latex = props.visual || /\.(tex|sty|cls|ltx)$/i.test(pathNow.current);
    const shown = new Compartment();
    const drawn = [
      lineNumbers(),
      ...(latex ? [foldGutter()] : []),
      ...(props.pages ? [latexHighlight] : []),
    ];
    let parked = modeNow.current !== 'source';
    // Behind Pages, the editor is given a box it can measure until the file's text is in (out of
    // sight and out of reach all the same). Hidden outright from the start, it cannot tell what
    // is in view: when the text arrives it takes the whole file as in view, draws every line of
    // it, and from then on walked every one of them at every key typed in the page (some 280,000
    // calls a key on a 6,500-line paper). Able to measure as the text arrives, it draws a
    // screenful, and keeps to that once it is hidden.
    const sourceBox = host.current!;
    const PEEK: [string, string][] = [
      ['display', 'block'],
      ['visibility', 'hidden'],
      ['position', 'fixed'],
      ['left', '0'],
      ['top', '0'],
      ['width', '640px'],
      ['height', '480px'],
      ['overflow', 'hidden'],
      ['pointer-events', 'none'],
      ['contain', 'strict'],
      ['z-index', '-1'],
    ];
    let peeking = !!props.pages && parked;
    if (peeking)
      for (const [name, value] of PEEK) sourceBox.style.setProperty(name, value, 'important');
    endPeek.current = () => {
      if (!peeking) return;
      peeking = false;
      for (const [name] of PEEK) sourceBox.style.removeProperty(name);
    };
    parkSource.current = (hide) => {
      if (!hide) endPeek.current();
      if (hide === parked) return;
      parked = hide;
      view.dispatch({ effects: shown.reconfigure(hide ? [] : drawn) });
      // The review's marks are not placed in it while it is hidden (`markThreads`).
      if (!hide) markThreads.current();
    };
    // The text is always a tab stop (see its contentAttributes below), so locked it still
    // takes the keyboard: someone who cannot edit can scroll it, move through it and select
    // from it with keys alone.
    const lock = (on: boolean) => [EditorState.readOnly.of(on), EditorView.editable.of(!on)];
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        extensions: [
          EditorView.cspNonce.of(pageNonce()),
          EditorView.domEventHandlers({
            // Source mode with Pages on: a double-click shows that place in the PDF. The word is
            // selected as a double-click always does; Mod+Shift+Enter stays.
            dblclick: (e, v) => {
              if (!props.pages || modeNow.current !== 'source') return false;
              const at = v.posAtCoords({ x: e.clientX, y: e.clientY });
              if (at === null) return false;
              const line = v.state.doc.lineAt(at);
              showInPdf({
                fileId,
                line: line.number,
                share: line.length ? (at - line.from) / line.length : 0,
              });
              return false;
            },
            // LaTeX copied from the visual view goes in as it is: `<` as \textless{}, a formula
            // as its source. Anything else is pasted as the browser would.
            paste: (e, v) => {
              const latex = e.clipboardData?.getData(LATEX_TYPE) ?? '';
              if (!latex || v.state.readOnly || !pasteable(latex)) return false;
              e.preventDefault();
              v.dispatch(v.state.replaceSelection(latex), {
                scrollIntoView: true,
                userEvent: 'input.paste',
              });
              return true;
            },
            // A picture dropped into the text is uploaded and put in where it was dropped.
            drop: (e, v) => {
              if (!e.dataTransfer?.files.length) return false; // dragged text goes in as before
              e.preventDefault();
              const at =
                v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head;
              dropped.current([...e.dataTransfer.files], at);
              return true;
            },
          }),
          // What is only drawn: the line numbers, the fold gutter's markers and, with Pages on, the
          // syntax colours. Only while the source is shown (`parkSource`).
          shown.of(modeNow.current === 'source' ? drawn : []),
          // With Pages on, the syntax colours of lib/cm-latex-highlight.ts (above); otherwise the
          // three token colours.
          ...(props.pages ? [nextBase] : nextTheme),
          // Spaces and zero-width characters that pdfLaTeX stops at are shown as a red dot, with
          // their code on hover. U+00A0, U+200C, U+200D and U+3000 build and are left alone.
          highlightSpecialChars({
            addSpecialChars: /[\u2000-\u200a\u202f\u205f\u202a-\u202c\u2060\u2068]/g,
            render: (code, _desc, placeholder) => {
              const span = document.createElement('span');
              const name = `Invisible character U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
              span.className = 'cm-specialChar';
              span.textContent = placeholder;
              span.title = name;
              span.setAttribute('aria-label', name);
              return span;
            },
          }),
          EditorView.lineWrapping,
          named.current.of(sourceNamed(pathNow.current)),
          // Shut until the file has arrived. Typed into an editor still empty, words would
          // land at the top of the file, wherever the caret was meant to be.
          writable.of(lock(true)),
          // Find and replace, drawn at the foot of the editor. Only these four keys, not the whole
          // searchKeymap, which also takes Ctrl+D, Ctrl+Alt+G and Ctrl+Shift+L.
          search({ literal: true }),
          // The panel builds its query without `literal`, so in plain mode CodeMirror reads `\n`,
          // `\r` and `\t` as escapes: `\ref{` finds nothing and a replacement holding `\ref` writes
          // a line break. Each plain query the panel sets is followed by the same one, literal.
          EditorState.transactionExtender.of((tr) => {
            for (const e of tr.effects) {
              if (!e.is(setSearchQuery) || e.value.literal || e.value.regexp) continue;
              const q = e.value;
              return {
                effects: setSearchQuery.of(
                  new SearchQuery({
                    search: q.search,
                    replace: q.replace,
                    caseSensitive: q.caseSensitive,
                    wholeWord: q.wholeWord,
                    literal: true,
                  }),
                ),
              };
            }
            return null;
          }),
          EditorState.phrases.of({
            Find: 'Find',
            Replace: 'Replace',
            next: 'Next',
            previous: 'Previous',
            all: 'All',
            'match case': 'Match case',
            regexp: 'Regular expression',
            'by word': 'Whole word',
            replace: 'Replace',
            'replace all': 'Replace all',
            close: 'Close',
          }),
          keymap.of([
            {
              key: 'Mod-f',
              run: openSearchPanel,
              scope: 'editor search-panel',
              preventDefault: true,
            },
            {
              key: 'F3',
              run: findNext,
              shift: findPrevious,
              scope: 'editor search-panel',
              preventDefault: true,
            },
            {
              key: 'Mod-g',
              run: findNext,
              shift: findPrevious,
              scope: 'editor search-panel',
              preventDefault: true,
            },
            { key: 'Escape', run: closeSearchPanel, scope: 'editor search-panel' },
          ]),
          // The same shortcuts as the visual view, for the same tools (see KEYS). Before the
          // default keymap, which has Mod-i for something else.
          Prec.high(
            keymap.of([
              ...(
                [
                  'emph',
                  'bold',
                  'reference',
                  'citation',
                  'equation',
                  'footnote',
                  'figure',
                  'table',
                  'heading',
                  'bulleted',
                  'numbered',
                ] as const
              ).map((k) => ({
                key: cmKey(KEYS[k]),
                preventDefault: true,
                run: (v: EditorView) => {
                  if (v.state.readOnly) return false;
                  asks.current[k]();
                  return true;
                },
              })),
            ]),
          ),
          keymap.of([...yUndoManagerKeymap, ...defaultKeymap]),
          yCollab(text, awareness, { undoManager: undo }),
          marks,
          // A LaTeX file gets the IDE: completion of commands, citations, labels and pictures,
          // matched brackets, folding, the build's errors in the gutter, and Mod-s to build.
          ...(latex
            ? createLatexExtensions({ projectId, filePath: pathNow.current, foldGutter: false })
            : [Prec.high(keymap.of([...createLatexCompileKeymap()]))]),
          // Where the selection is, for the menu of things to do with it.
          EditorView.updateListener.of((u) => {
            if (u.selectionSet || u.focusChanged || u.geometryChanged) reportSelection();
          }),
        ],
      }),
    });
    // The editor places a click, and Home or End, by the heights it last measured its lines at.
    // It measures again on a resize only if its own last redraw was more than 75 ms before (and
    // then 50 ms later). Shown from Pages it is drawn at the full width, and the PDF pane comes
    // back a frame later: that narrowing was dropped, and until something else made it measure,
    // a click or Home went by the heights of the full width, to a line further down (the heading
    // of pages-headings:133 went in 11 lines below the line clicked). A new width is measured now:
    // the next press reads the heights its lines have at that width.
    let width = -1;
    const resized = new ResizeObserver(([seen]) => {
      if (!seen || seen.contentRect.width === width) return;
      width = seen.contentRect.width;
      view.requestMeasure();
    });
    resized.observe(view.scrollDOM);

    // A structural edit is checked and made by the server, against the text everyone shares.
    // It is asked for over the live connection, and the answer carries the edit.
    const waiting = new Map<string, (reply: Reply) => void>();
    // Every interval and timer still pending, so that none outlives the provider.
    const pending = new Set<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>();
    const send = (message: string) => {
      try {
        provider.sendStateless(message);
      } catch {
        // Not connected just now: asked again in a few seconds.
      }
    };
    const run = (c: Command) =>
      new Promise<CommandResult>((resolve, reject) => {
        const place = (p: Y.RelativePosition) => toBase64(Y.encodeRelativePosition(p));
        const asked = JSON.stringify({ ...c, from: place(c.from), to: place(c.to) });
        // An answer can be lost with a connection. Asked again, under the same key, the server
        // makes the edit if it has not, and says so if it has: never twice. So this keeps
        // asking, and never says the edit failed while it may still be made.
        const again = setInterval(() => send(asked), 3000);
        let late = false;
        const slow = setTimeout(() => {
          late = true;
          setNote(
            'No answer yet to that change. Still trying: it will be made once, so do not make it again.',
          );
        }, 8000);
        pending.add(again);
        pending.add(slow);
        waiting.set(c.key, (reply) => {
          clearInterval(again);
          clearTimeout(slow);
          pending.delete(again);
          pending.delete(slow);
          waiting.delete(c.key);
          // A late answer says so; one that is not "made" leaves the saying to whoever asked.
          if (late)
            setNote(
              reply.result === 'applied' || reply.result === 'duplicate'
                ? 'That change has now been made.'
                : '',
            );
          if (!reply.result) return reject(new Error(reply.error));
          if (reply.update) {
            // Applied here as this person's own edit, and as an undo step of its own. The same
            // edit then arrives like anyone else's, and changes nothing more.
            undo.stopCapturing();
            Y.applyUpdate(doc, fromBase64(reply.update), visual!.bridge);
            undo.stopCapturing();
          }
          resolve(reply.result);
        });
        send(asked);
      });
    const visual: Visual | null = props.visual
      ? createVisual({
          element: visualHost.current!,
          ytext: text,
          undo,
          label: `${pathNow.current}, visual editor`,
          sourceOnly,
          rests: !!props.pages && !sourceOnly,
          editable: canWrite,
          say: setNote,
          showInSource: (from, to) => show('source', from, to),
          run,
          macros: macros.current,
          prose: prose.current,
          words: words.current,
          picture: (target) =>
            `/projects/${projectId}/picture?target=${encodeURIComponent(target)}`,
          editMath: (src, apply) => setFormula({ src, place: null, apply }),
          editAtom: (what, src, apply) => setFormula({ src, place: null, what, apply }),
          ask: (what) => asks.current[what](),
          menu: setMenu,
          // A picture dropped or pasted into the text: uploaded, then put in a figure there.
          onDropFiles: (files) => dropped.current(files, 'visual'),
          // The source editor publishes the caret only while it has focus; this is the same
          // field, from the visual view.
          moved: (a, h) => {
            const cursor = awareness.getLocalState()?.cursor;
            const anchor = Y.createRelativePositionFromTypeIndex(text, a);
            const head = Y.createRelativePositionFromTypeIndex(text, h);
            if (
              cursor?.anchor &&
              cursor.head &&
              Y.compareRelativePositions(Y.createRelativePositionFromJSON(cursor.anchor), anchor) &&
              Y.compareRelativePositions(Y.createRelativePositionFromJSON(cursor.head), head)
            )
              return;
            awareness.setLocalStateField('cursor', {
              anchor: Y.relativePositionToJSON(anchor),
              head: Y.relativePositionToJSON(head),
            });
          },
          carets: () =>
            [...awareness.getStates()].flatMap(([id, s]) => {
              if (id === doc.clientID || !s.cursor?.anchor || !s.cursor.head) return [];
              try {
                const at = (r: unknown) => {
                  const p = Y.createAbsolutePositionFromRelativePosition(
                    Y.createRelativePositionFromJSON(r),
                    doc,
                  );
                  return p && p.type === text ? p.index : null;
                };
                const [a, h] = [at(s.cursor.anchor), at(s.cursor.head)];
                if (a == null || h == null) return [];
                // Names and colours come from the other person's browser: unverified.
                const name = typeof s.user?.name === 'string' ? s.user.name.slice(0, NAME_MAX) : '';
                const color =
                  typeof s.user?.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.user.color)
                    ? s.user.color
                    : COLOURS[0];
                return [{ from: Math.min(a, h), to: Math.max(a, h), head: h, name, color }];
              } catch {
                return [];
              }
            }),
        })
      : null;
    const held = heldEdits({
      ytext: text,
      run,
      // Open in Source: the source view, with the held edit's place selected in it.
      showSource(from, to) {
        switchTo.current('source');
        view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
        view.focus();
      },
      say: setNote,
      changed(list) {
        heldNow.current.list = list;
        setHeldList(list);
      },
      // Held through a reload, in this tab's session storage, keyed by the file (its blocks by
      // their places in it): the person is asked, not silently left without the draft.
      store: {
        load: () => {
          try {
            return sessionStorage.getItem(`pw-held:${fileId}`);
          } catch {
            return null;
          }
        },
        save: (text) => {
          try {
            if (text === null) sessionStorage.removeItem(`pw-held:${fileId}`);
            else sessionStorage.setItem(`pw-held:${fileId}`, text);
          } catch {
            // Storage shut or full: held in memory all the same.
          }
        },
      },
      // "Use mine" replaced a co-author's change: they are told, through the awareness channel
      // the editor already shares (their cursor and name), once.
      replaced(r) {
        awareness.setLocalStateField('replaced', {
          id: crypto.randomUUID(),
          at: Date.now(),
          clients: r.clients,
          where: r.where,
          what: r.what,
        });
      },
    });
    heldNow.current.board = held;
    // Like the source view, shut until the file has arrived.
    visual?.editor.setEditable(false);
    live.current = { view, visual, undo };
    // In Pages, the root, or a file it reads, is shown as the whole paper (lib/pages/paper.ts).
    const toPages = (own: PagesSource) => {
      if (!pagesOn) return setPagesSource(own);
      const open = {
        projectId,
        fileId,
        path: props.path,
        root: props.root,
        ytext: text,
        arrived: (go: () => void) =>
          synced.current.yes ? go() : void synced.current.waiting.push(go),
        syncUrl,
        user,
        // The other files of the paper, guarded as this file is.
        guard: {
          held: (note: RestoreNote | null) => {
            paperHeld = true;
            hold(note);
          },
          refused: (other: string) => {
            paperGone = true;
            setLocked(true);
            setNote(
              `${other} is no longer yours to edit in this paper, so the page is read-only. Reload it to see the paper as it is now.`,
            );
          },
          role: (r: Role) => roleIs(r),
          files: () => void refreshFiles(projectId, user),
        },
      };
      paper = openPaper(open, own, (source, places) => {
        paperView.use(places);
        setPagesSource(source);
      });
    };
    const opaque = new Set(opaqueMacros.current);
    if (visual)
      toPages({
        ytext: text,
        undo,
        prose: prose.current,
        say: setNote,
        run,
        held,
        macros: () => macros.current,
        opaqueMacros: () => opaque,
        path: props.path,
        // The toolbar's shortcuts, pressed on the page.
        tool: (what, over, cancelled) => {
          replacing.current = over ?? null;
          typedAsk.current = cancelled ?? null;
          try {
            asks.current[what]();
          } finally {
            replacing.current = null;
          }
        },
        onMount: (m) => {
          pagesMounted.current = m;
        },
      });
    visual?.editor.on('selectionUpdate', reportSelection);
    visual?.editor.on('focus', reportSelection);
    visual?.editor.on('blur', reportSelection);

    // The source view's edits (see `source`). A place is held as a position in the shared text,
    // so that it moves as others type.
    const at = (r: Y.RelativePosition) =>
      Y.createAbsolutePositionFromRelativePosition(r, doc)?.index;
    source.current = {
      fix(from, to) {
        const sel = view.state.selection.main;
        const [f, t] = [from ?? sel.from, to ?? from ?? sel.to];
        const a = Y.createRelativePositionFromTypeIndex(text, f, 0);
        const b = f === t ? a : Y.createRelativePositionFromTypeIndex(text, t, -1);
        return (latex, caret = latex.length) => {
          const [x, y] = [at(a), at(b)];
          if (view.state.readOnly || x == null || y == null || y < x) return false;
          view.dispatch({
            changes: { from: x, to: y, insert: latex },
            selection: { anchor: x + caret },
            scrollIntoView: true,
            userEvent: 'input',
          });
          return true;
        };
      },
      selected: () => {
        const { from, to } = view.state.selection.main;
        return view.state.sliceDoc(from, to);
      },
      focus: () => view.focus(),
    };

    // Finding in the visual view: its text, a block at a time, so that a match can run across
    // bold or a citation but not from one paragraph into the next. An atom is read as what Pages
    // shows for it (a citation's "[2]", a macro's print: G1-F31), else as one character.
    visualFind.current = visual && {
      search(query, matchCase) {
        if (!query) return [];
        const found: { from: number; to: number }[] = [];
        visual.editor.state.doc.descendants((node, pos) => {
          if (!node.isTextblock) return true;
          for (const m of findIn(piecesOf(node), query, matchCase))
            found.push({ from: pos + 1 + m.from, to: pos + 1 + m.to });
          return false;
        });
        return found;
      },
      select(m) {
        const { state, view: pm } = visual.editor;
        pm.dispatch(state.tr.setSelection(TextSelection.create(state.doc, m.from, m.to)));
        // Not focused, the editor does not scroll to its selection itself.
        const { node } = pm.domAtPos(m.from);
        (node instanceof Element ? node : node.parentElement)?.scrollIntoView({
          block: 'nearest',
        });
      },
      rects(m) {
        try {
          const pm = visual.editor.view;
          const [a, b] = [pm.domAtPos(m.from), pm.domAtPos(m.to)];
          const range = document.createRange();
          range.setStart(a.node, a.offset);
          range.setEnd(b.node, b.offset);
          return [...range.getClientRects()];
        } catch {
          return [];
        }
      },
      async replace(ms, replacement) {
        const all = text.toString();
        const vdoc = visual.editor.state.doc;
        // Each match as a place in the shared text, taken before any of them is changed.
        const plan = ms.flatMap((m) => {
          const [f, t] = [visual.toSource(m.from, 1), visual.toSource(m.to, -1)];
          const said = all.slice(f, t);
          // Only plain words are replaced from here: a match over LaTeX (an atom, an escaped
          // character) is left for the source view.
          if (t <= f || said !== vdoc.textBetween(m.from, m.to)) return [];
          const place = (index: number, side: number) =>
            toBase64(
              Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, side)),
            );
          return [{ from: place(f, 0), to: place(t, -1), said }];
        });
        let done = 0;
        for (const p of plan)
          if (await changeText.current(p.from, p.to, p.said, replacement)) done++;
        return { done, skipped: ms.length - done };
      },
      caret: () => visual.editor.state.selection.from,
      selected: () => {
        const { from, to } = visual.editor.state.selection;
        return visual.editor.state.doc.textBetween(from, to, ' ');
      },
      focus(on) {
        // In Pages the text is the page's own, not the hidden visual editor: the keyboard goes
        // there, with the match selected as a place in the file (G1-F12; before, the focus went
        // to the hidden editor, which cannot hold it, and dropped to the page's body).
        if (!pagesOn) return visual.editor.view.focus();
        pagesHandle.current.land(
          on ? { anchor: visual.toSource(on.from, 1), head: visual.toSource(on.to, -1) } : null,
        );
      },
      onChange(fn) {
        visual.editor.on('update', fn);
        return () => void visual.editor.off('update', fn);
      },
    };
    insertAt.current = (latex) => {
      if (visual && modeNow.current === 'visual') {
        if (!aimNow.current()) return;
        const apply = visual.insertion();
        if (apply)
          void apply(latex).catch(() =>
            setNote('That edit could not be made. Check the connection and try again.'),
          );
        else setNote('Put the caret in the text where it should go, then try again.');
      } else if (!source.current?.fix()(latex)) setNote('This file cannot be edited just now.');
    };

    // The outline of headings and the count of words, for the panels round the editor: a moment
    // after the typing stops.
    let counting: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      counting = null;
      const src = text.toString();
      publishOutline(
        props.visual
          ? extractOutline(src).map((h) => ({ ...h, title: outlineTitle(h.title), fileId }))
          : [],
      );
      const n = props.visual ? countWords(src) : null;
      publishWordCount(n);
    };
    // The file's own arrival is not typing, and is not waited after: the outline and the count are
    // drawn in the task the text arrives in. Where the files' panel stands above the text (a
    // narrow window), an outline filled in 400 ms later moved the paper down by its height
    // (71 px for a new article) under the pointer, and a press aimed at a paragraph just then
    // landed on the block above it.
    const schedule = () => {
      if (counting) clearTimeout(counting);
      if (arrived) counting = setTimeout(publish, 400);
      else flushSync(publish);
    };
    text.observe(schedule);
    // A change of the text, anyone's, once the file has arrived (its arrival is not a change):
    // the PDF is behind it until the server can say so (lib/pdfstate.ts, which Source's status
    // and Pages' read alike). Not an edit refused: that changes nothing here.
    const edited = () => {
      if (arrived) textChanged();
    };
    text.observe(edited);

    /** Switch views, carrying the selection across. */
    const show = (next: Mode, from?: number, to?: number) => {
      if (!visual) return;
      if (next === 'source') {
        const sel = visual.editor.state.selection;
        const [a, b] = [from ?? sel.from, to ?? sel.to];
        let anchor = visual.toSource(a, a === b ? -1 : 1);
        let head = visual.toSource(b, -1);
        // In Pages the caret is the page's own, already as places in the text.
        const there = from === undefined ? pagesHandle.current.read('source') : null;
        if (there) ({ anchor, head } = there);
        const end = view.state.doc.length;
        [anchor, head] = [Math.min(anchor, end), Math.min(head, end)];
        // The source view must be on screen before it can scroll to the selection.
        flushSync(() => setMode('source'));
        view.requestMeasure();
        view.dispatch({ selection: { anchor, head }, scrollIntoView: true });
        view.focus();
      } else {
        const sel = view.state.selection.main;
        // Pages is drawn a moment after it is shown: it takes the place when it is there.
        if (pagesOn) pagesHandle.current.start = { anchor: sel.anchor, head: sel.head };
        flushSync(() => setMode('visual'));
        if (!pagesOn) visual.select(sel.from, sel.to);
      }
    };
    switchTo.current = show;
    jump.current = (line, share, word) => {
      const lines = view.state.doc;
      const asked = Math.max(1, Math.min(Math.floor(line), lines.lines));
      // The word as typed on a line, if it is there whole (a place, not a word, is no hit).
      const found = (n: number, along?: number) => {
        const at = lines.line(n);
        const hit = word ? wordAt(at.text, word, along) : null;
        return hit && hit.to > hit.from ? { from: at.from + hit.from, to: at.from + hit.to } : null;
      };
      let used = asked;
      let range = found(asked, share);
      // A word at the start or end of a line of the PDF may have been typed on a neighbouring
      // line of a hard-wrapped paragraph: the one below first, then the one above.
      if (!range && word)
        for (const [n, along] of [
          [asked + 1, undefined],
          [asked - 1, 1],
        ] as const)
          if (n >= 1 && n <= lines.lines && (range = found(n, along))) {
            used = n;
            break;
          }
      const at = lines.line(used);
      if (!range && share !== undefined) {
        // Not a word: the start of the word nearest to how far along the line it was.
        const near = wordAt(at.text, undefined, share);
        if (near) range = { from: at.from + near.from, to: at.from + near.to };
      }
      // Otherwise the first thing written on the line, past its indentation.
      const start = at.from + (at.text.length - at.text.trimStart().length);
      const { from, to } = range ?? { from: start, to: start };
      // A jump puts its place a third of the way down the view, in Pages and in Source alike
      // (G1-F28: in Pages the outline moved only the hidden visual editor; in Source the place
      // was left on the last line).
      if (pagesOn && modeNow.current === 'visual') {
        // On a heading's line (the outline), the start of its title: the page has no `\section{`.
        const title = range ? null : /^\s*\\[a-zA-Z]+\*?(\[[^\]]*\])?\{/.exec(at.text);
        const there = title ? at.from + title[0].length : from;
        pagesHandle.current.land(
          range ? { anchor: from, head: to } : { anchor: there, head: there },
          'third',
        );
      } else if (visual && modeNow.current === 'visual') visual.select(from, to);
      else {
        const third = view.scrollDOM.clientHeight / 3;
        view.dispatch({
          selection: { anchor: from, head: to },
          effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: third }),
        });
        view.focus();
      }
      return used;
    };
    stretch.current = (orCaret = false) => {
      // In Pages, the page's own selection, where the toolbar's tools act too (G1-F30). The
      // visual editor behind the page is only the bridge to the text: its caret stood where the
      // file's text arrived, the start of the abstract, and a proposal made on words selected on
      // the page was anchored there.
      const inPagesNow = pagesOn && modeNow.current === 'visual';
      const got = inPagesNow ? pagesHandle.current.stretch() : null;
      if (inPagesNow && (!got || 'refused' in got)) return got;
      const onPage = got && !('refused' in got) ? got : null;
      const inVisual = !onPage && visual && modeNow.current === 'visual';
      if (inVisual) visual.catchUp();
      const sel = inVisual ? visual.editor.state.selection : view.state.selection.main;
      const [from, to] = onPage
        ? [onPage.from, onPage.to]
        : inVisual
          ? [visual.toSource(sel.from, 1), visual.toSource(sel.to, -1)]
          : [sel.from, sel.to];
      // With nothing selected there is only a place: enough for proposing to add text there.
      if (to < from || (to === from && !orCaret)) return null;
      // The start holds on to the character after it and the end to the one before it, so text
      // typed against either end stays outside.
      const place = (index: number, side: number) =>
        toBase64(
          Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, side)),
        );
      return { from: place(from, 0), to: place(to, -1), words: text.toString().slice(from, to) };
    };
    // The stretches' places, decoded once: the checker's findings on a long paper are hundreds,
    // and decoding them all again was most of marking them. Only those of the stretches marked
    // last are kept (`markThreads`).
    let decoded = new Map<string, Y.RelativePosition>();
    const whereIs = (encoded: string, keep?: Map<string, Y.RelativePosition>) => {
      let at = decoded.get(encoded);
      if (!at) at = Y.decodeRelativePosition(fromBase64(encoded));
      keep?.set(encoded, at);
      return Y.createAbsolutePositionFromRelativePosition(at, doc)?.index ?? -1;
    };
    let reviewCount = -1;
    // Whether the text has changed since the stretches were last marked (`remark`).
    let unmarked = false;
    markThreads.current = () => {
      unmarked = false;
      // Each with the id the review drawer knows it by: a click on its mark opens it there.
      const open = [
        ...threadsNow.current.map((t) => ({ ...t, kind: 'thread' as const, mark: String(t.id) })),
        ...proposalsNow.current.map((p) => ({
          ...p,
          kind: 'proposal' as const,
          mark: String(p.id),
        })),
        ...findingsNow.current.map((f) => ({
          ...f,
          kind: 'finding' as const,
          status: 'open',
          mark: String(f.from),
        })),
      ];
      const keep = new Map<string, Y.RelativePosition>();
      const ranges = open.flatMap((x) => {
        const [from, to] = [whereIs(x.from, keep), whereIs(x.to, keep)];
        return x.status === 'open' && from >= 0 && to > from
          ? [{ from, to, kind: x.kind, id: x.mark }]
          : [];
      });
      decoded = keep;
      const count = [...threadsNow.current, ...proposalsNow.current].filter(
        (x) => x.status === 'open',
      ).length;
      if (count !== reviewCount) {
        reviewCount = count;
        window.dispatchEvent(new CustomEvent(REVIEW_COUNT_EVENT, { detail: count }));
      }
      // Not in the source editor while it is hidden: hidden, it draws every line of the file, and
      // marking them all (the checker's findings on a long paper) took longer than a frame, at
      // every check and after every change to the text. Marked when it is shown (`parkSource`).
      if (!parked) view.dispatch({ effects: setMarks.of(ranges) });
      visual?.setMarks(ranges);
    };
    changeText.current = async (a, b, expected, replacement) => {
      const place = (encoded: string) => Y.decodeRelativePosition(fromBase64(encoded));
      const done = await run({
        key: crypto.randomUUID(),
        from: place(a),
        to: place(b),
        expected,
        replacement,
      }).catch(() => 'conflict' as const);
      return done !== 'conflict';
    };
    // The stretches move as the text does. Marked again once every view has caught up with it;
    // but only in an editor that is shown. In Pages both are hidden (the source parked, the visual
    // editor behind the page), so the marks were placed nowhere, and placing them took 5 ms of a
    // key on a long paper with the checker's findings. They are marked when either is shown again:
    // the source by `parkSource`, the visual editor here.
    const marksShown = () => !parked || (!!visual && !visualHost.current?.hidden);
    const remark = () => {
      if (!marksShown()) unmarked = true;
      else queueMicrotask(() => markThreads.current());
    };
    text.observe(remark);
    const visualShown = new MutationObserver(() => {
      if (unmarked && marksShown()) markThreads.current();
    });
    if (visualHost.current)
      visualShown.observe(visualHost.current, { attributes: true, attributeFilter: ['hidden'] });
    showStretch.current = (a, b) => {
      const [from, to] = [whereIs(a), whereIs(b)];
      if (from < 0 || to < from) return false;
      // In Pages, on the page: the visual editor behind it is not seen (G1-F30).
      if (pagesOn && modeNow.current === 'visual') pagesHandle.current.select(from, to);
      else if (visual && modeNow.current === 'visual') visual.select(from, to);
      else {
        view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
        view.focus();
      }
      return true;
    };
    // Yjs undo writes deleted characters again as new ones, and follows the old ones to them in
    // memory: this copy is the only one that knows where the words stand.
    standing.current = (a, b) => {
      const [from, to] = [whereIs(a), whereIs(b)];
      if (from < 0 || to <= from) return null;
      const place = (index: number, side: number) =>
        toBase64(
          Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(text, index, side)),
        );
      return { from: place(from, 0), to: place(to, -1), words: text.toString().slice(from, to) };
    };
    placeNow.current = () => {
      // In Pages the caret is the page's own, already a place in the text (as `show` has it).
      const inPagesNow = pagesOn && modeNow.current === 'visual';
      const pages = inPagesNow ? pagesHandle.current.read() : null;
      if (visual && modeNow.current === 'visual' && !pages) visual.catchUp();
      const head = pages
        ? Math.min(pages.head, view.state.doc.length)
        : visual && modeNow.current === 'visual'
          ? visual.toSource(visual.editor.state.selection.head, -1)
          : view.state.selection.main.head;
      const at = view.state.doc.lineAt(head);
      return { line: at.number, share: at.length ? (head - at.from) / at.length : 0 };
    };

    const setLocked = (on: boolean) => {
      view.dispatch({ effects: writable.reconfigure(lock(on || !canWrite)) });
      // Someone who cannot edit still gets a caret to select with (to comment or propose); the
      // visual view itself refuses their changes. A writer who is locked stays shut.
      visual?.editor.setEditable(!on);
      setLockedState(on);
    };
    // Typing into a file that is no longer served would go nowhere, so it stops.
    let gone = false;
    const refuse = () => {
      gone = true;
      update({ refused: true });
      setLocked(true);
      // Why, if the paper's list of files says: the file is not in it any more (deleted, or
      // taken out by a restore), or the list is no longer this person's to see.
      void refreshFiles(projectId, user, fileId).then((listing) => {
        if (listing !== undefined) setLeft(whyGone(listing, fileId));
      });
    };
    // The server says what this person's role is when the editor connects and whenever it
    // changes. This page shows what they could do when it loaded. If they can no longer edit,
    // typing would go nowhere, so it stops. Anything else that has changed needs the page
    // loaded again, and the status says so.
    let lowered = false;
    /** Their role as the server last said it. */
    let roleNow = props.role;
    const roleIs = ({ role, canWrite: may }: Role) => {
      roleNow = role;
      const lost = canWrite && !may;
      update({ role: role === props.role ? null : { now: role, lost } });
      if (lost) setLocked(true);
      // Given back what they had: open again, unless something else is holding it shut.
      else if (lowered && arrived && !gone && !paperGone && !oversized && !holding())
        setLocked(false);
      lowered = lost;
    };
    // "Apply my edits": connect again, and the held edits merge into the restored text.
    // "Discard my edits": a fresh page starts from the server's text, without the held edits.
    discardEdits.current = () => {
      discarding = true;
      location.reload();
    };
    keepEdits.current = () => {
      restores.keep();
      paperHeld = false;
      paper.keep();
      update({ held: false });
      setLocked(paperGone);
      // A fresh connection, made once this one has closed.
      socket.disconnect();
    };

    // Closing the tab with edits the server has not confirmed would lose them.
    let discarding = false;
    // A link or a jump to another file does not reach beforeunload: the page is swapped in the
    // browser and this editor, with the only copy of what the server lacks, is thrown away.
    let agreed = 0;
    /** The file whose edits leaving now would lose: this one, or another of the paper on the page. */
    const risky = () =>
      discarding
        ? null
        : atRisk({
              unsaved: saving.unsaved,
              connected: connectedNow,
              sinceChange: Date.now() - lastChange,
            })
          ? pathNow.current
          : paper.risky();
    mayLeave.current = () => {
      const lost = risky();
      if (!lost) return true;
      if (!window.confirm(LEAVE(lost))) return false;
      agreed = Date.now();
      return true;
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented) return;
      const link = { href: a.href, target: a.target, download: a.hasAttribute('download') };
      if (leavesPage(e, link, location.href) && !mayLeave.current()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('click', onClick, true);
    // Back and Forward to another page of the app swap the page in the browser too. By the time
    // the browser says so it has moved and cannot be refused, but the router has not yet acted,
    // and this is asked before it (see WENT in app/layout.tsx). The person is asked as for a
    // link. Leaving lets the router have the event. Staying keeps it from the router, which
    // never knows, and steps the history back to this page.
    let here = place();
    let returning = false;
    const went = (e: PopStateEvent) => {
      const back = returning && samePage(location.href, here.href);
      returning = false;
      if (back) {
        // The step back that staying made.
        e.stopImmediatePropagation();
      } else if (samePage(location.href, here.href)) {
        here = place();
      } else if (risky()) {
        if (window.confirm(LEAVE(risky()!))) {
          agreed = Date.now();
          return;
        }
        e.stopImmediatePropagation();
        const steps = stepsBack(here.index, place().index);
        if (steps) {
          returning = true;
          history.go(steps);
        } else {
          // A browser that does not say where in its history it is: this page is put after the
          // one arrived at, which after Back is where it was.
          history.pushState(here.state, '', here.href);
        }
      }
    };
    wentTo(went);
    const warn = (e: BeforeUnloadEvent) => {
      // Not again straight after the person has said to leave.
      const unsaved = saving.unsaved || paper.unsaved() || heldNow.current.list.length > 0;
      if (unsaved && !discarding && Date.now() - agreed > 10_000) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    // An open socket can sit silent for a long time after the network goes. When the browser
    // says it is offline, say so at once, and reconnect the moment it is back.
    const socket = provider.configuration.websocketProvider;
    const offline = () => {
      wantOpen = false;
      connectedNow = false;
      // Said at once. With the network gone the socket can take many seconds to report that it
      // has closed, and until then the status would go on saying everything is saved.
      update({ connected: false });
      socket.disconnect();
    };
    const online = () => {
      wantOpen = true;
      void socket.connect();
    };
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => {
      text.unobserve(schedule);
      text.unobserve(edited);
      if (counting) clearTimeout(counting);
      publishOutline([]);
      publishWordCount(null);
      window.removeEventListener('scroll', reportSelection, true);
      if (selFrame) cancelAnimationFrame(selFrame);
      selectionMade.current = () => selectionSeen.current.made;
      source.current = null;
      visualFind.current = null;
      insertAt.current = () => {};
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('click', onClick, true);
      wentTo(went, false);
      mayLeave.current = () => true;
      // A stretch still waiting to be marked has no view to be marked in.
      markThreads.current = () => {};
      visualShown.disconnect();
      for (const t of pending) {
        clearTimeout(t);
        clearInterval(t);
      }
      pending.clear();
      waiting.clear();
      // The awareness listener reaches the editor through this; provider.destroy() below fires it.
      live.current = null;
      paper.stop();
      setPagesSource(null);
      heldNow.current = { board: null, list: [] };
      setHeldList([]);
      setLockedState(true);
      saving.destroy();
      visual?.destroy();
      parkSource.current = () => {};
      endPeek.current();
      endPeek.current = () => {};
      resized.disconnect();
      view.destroy();
      undo.destroy();
      provider.destroy();
      doc.destroy();
    };
    // The editor is rebuilt only when a different file is opened.
  }, [projectId, fileId, canWrite, user, syncUrl, props.visual, sourceOnly, unsaved]);

  /** Go to the place of the caret in the PDF. */
  const showHereInPdf = () =>
    setNote(
      showInPdf({ fileId, ...placeNow.current() }) ? '' : 'There is no PDF to show it in yet.',
    );
  /** Open the visual view's find bar, with what is selected to look for. */
  const openFind = () => {
    if (modeNow.current === 'source' || !visualFind.current) {
      if (live.current) openSearchPanel(live.current.view);
      return;
    }
    setFindOpen({ seed: visualFind.current.selected().slice(0, 200) });
  };
  dropped.current = (files, where) => {
    if (!canWrite || sync.refused) return setNote('This file cannot be edited just now.');
    const pictures = files.filter((f) => PICTURE.test(f.name));
    if (!pictures.length)
      return setNote(
        'Only pictures (PNG, JPEG, PDF or EPS) can be dropped into the text. Add other files from the list of files.',
      );
    // Where it goes is fixed now: the text may move while the picture uploads.
    const put = where === 'visual' ? null : (source.current?.fix(where) ?? null);
    const apply = where === 'visual' ? live.current?.visual?.insertion({ block: true }) : null;
    if (!put && !apply)
      return setNote('Put the caret in the text where it should go, then try again.');
    setNote(
      `Uploading ${pictures.length === 1 ? pictures[0].name : `${pictures.length} pictures`}…`,
    );
    void (async () => {
      const added: { path: string; target: string }[] = [];
      const problems: string[] = [];
      for (const f of pictures) {
        const r = await uploadPicture(projectId, path, f);
        if ('problem' in r) problems.push(r.problem);
        else added.push(r);
      }
      if (added.length) void refreshFiles(projectId, user);
      if (put && added.length)
        put(added.map((a) => `\\includegraphics[width=\\linewidth]{${a.target}}`).join('\n'));
      // In the visual view it goes in as a figure, its picture chosen: a caption is asked for.
      else if (apply && added.length) setFloat({ kind: 'figure', apply, target: added[0].target });
      const also =
        apply && added.length > 1
          ? ` Also added: ${added
              .slice(1)
              .map((a) => a.path)
              .join(', ')}.`
          : '';
      setNote(`${problems.join(' ')}${also}`.trim());
    })();
  };
  // The panels round the editor reach it through the workspace bus: the drawer's review and
  // assistant, the outline and the build pane.
  useEffect(
    () =>
      registerActiveEditor({
        fileId,
        path,
        selection: (require = false) => {
          const s = stretchOnly(!require);
          return s ? { fileId, path, ...s } : null;
        },
        show: (from, to) => {
          const go = () => showStretch.current(from, to);
          if (synced.current.yes) go();
          else synced.current.waiting.push(go);
        },
        standing: (from, to) => !!standing.current(from, to),
        changeText: (from, to, expected, replacement) =>
          changeText.current(from, to, expected, replacement),
        jumpToLine: (line) => void jump.current(line),
        insertAtCursor: (latex) => insertAt.current(latex),
        refreshMarks: () => markThreads.current(),
      }),
    [fileId, path],
  );
  // The arrow on the divider between the text and the PDF: the same as Show in PDF.
  const forward = useRef(showHereInPdf);
  forward.current = showHereInPdf;
  useEffect(() => {
    const go = () => forward.current();
    window.addEventListener('paperweave:sync-forward', go);
    return () => window.removeEventListener('paperweave:sync-forward', go);
  }, []);
  // The review lists go in the workspace's drawer when the page has one, and beside the text
  // when it does not. Read after hydration: the server draws them beside the text.
  const reviewDrawer = useSyncExternalStore(noWatch, reviewHost, noHost);
  // The restore a note is about: the one that took this file out, or the one made under it.
  const about = left ? (left.why === 'restore' ? left.restore : null) : restore;
  const changes = about && restoreChanges(projectId, about);
  /** "Edit in Source", for a selection on the page that a review cannot anchor at (G1-F30). */
  const toSource = () => {
    rememberView('source', fileId);
    setWhy(null);
    setSelRect(null);
    setFindOpen(null);
    if (modeNow.current !== 'source') switchTo.current('source');
  };
  // The review lists: in the workspace's drawer, or beside the text on a page without one.
  const review = (
    <ReviewPanel>
      <Proposals
        projectId={projectId}
        fileId={fileId}
        canPropose={props.canComment}
        canDecide={canWrite}
        canReview={props.canReview}
        isOwner={props.role === 'owner'}
        selection={() => stretch.current(true)}
        toSource={toSource}
        show={show}
        standing={(from, to) => standing.current(from, to)}
        onProposals={(list) => {
          proposalsNow.current = list;
          markThreads.current();
        }}
      />
      <Threads
        projectId={projectId}
        fileId={fileId}
        canComment={props.canComment}
        members={props.members}
        selection={() => stretch.current()}
        toSource={toSource}
        standing={(from, to) => standing.current(from, to)}
        onThreads={(list) => {
          threadsNow.current = list;
          markThreads.current();
        }}
        show={show}
      />
      {/* Last, and on purpose: the findings of a real file run to several screens, and what people
          say to each other must not lie under them. */}
      {props.visual && (
        <Language
          projectId={projectId}
          fileId={fileId}
          canWrite={canWrite && !sync.refused}
          canPropose={props.canComment}
          loaded={sync.loaded}
          unsaved={unsaved}
          change={(from, to, expected, replacement) =>
            changeText.current(from, to, expected, replacement)
          }
          show={show}
          onFindings={(list) => {
            findingsNow.current = list;
            markThreads.current();
          }}
        />
      )}
    </ReviewPanel>
  );
  return (
    <section
      aria-label={`Editor for ${path}`}
      onKeyDownCapture={(e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (!mod || e.altKey) return;
        // Show in PDF, from either view.
        if (e.shiftKey && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          showHereInPdf();
          // Find in the visual view (the source view's own panel takes it there).
        } else if (
          !e.shiftKey &&
          e.key.toLowerCase() === 'f' &&
          mode === 'visual' &&
          (visualHost.current?.contains(e.target as Node) ||
            (pagesOn && e.target instanceof Element && !!e.target.closest('.pages-view')))
        ) {
          e.preventDefault();
          e.stopPropagation();
          openFind();
        }
      }}
    >
      <div className="editor-bar">
        <SaveStatus
          sync={sync}
          unsaved={unsaved}
          canWrite={canWrite}
          restore={restore}
          held={heldList}
        />
        {heldShown.length > 0 && !sync.refused && (
          <span role="group" aria-label="Your edit that is not saved">
            <button
              type="button"
              aria-disabled={heldShown[0]!.invalid ? true : undefined}
              title={heldShown[0]!.invalid ?? undefined}
              onClick={() => {
                if (!heldShown[0]!.invalid) void heldNow.current.board?.mine(heldShown[0]!.key);
              }}
            >
              Use mine
            </button>
            {heldShown[0]!.invalid && (
              <button type="button" onClick={() => heldNow.current.board?.fix(heldShown[0]!.key)}>
                Fix it here
              </button>
            )}
            <button type="button" onClick={() => heldNow.current.board?.theirs(heldShown[0]!.key)}>
              {heldShown[0]!.conflict ? 'Use theirs' : 'Drop mine'}
            </button>
            {mode !== 'source' && (
              <button
                type="button"
                onClick={() => heldNow.current.board?.source(heldShown[0]!.key)}
              >
                Open in Source
              </button>
            )}
          </span>
        )}
        {sync.role && !sync.refused && !sync.tooLarge && !sync.held && (
          <button type="button" onClick={() => location.reload()}>
            Reload the page
          </button>
        )}
        {sync.signedOut && !sync.refused && (
          <a href="/sign-in" target="_blank" rel="noreferrer">
            Sign in (opens a new tab)
          </a>
        )}
        {(sync.held || sync.tooLarge) && (
          <span role="group" aria-label="Your unsaved edits">
            {sync.held && !sync.tooLarge && (
              <button type="button" onClick={() => keepEdits.current()}>
                {applyWords(restore)}
              </button>
            )}
            <button type="button" onClick={() => discardEdits.current()}>
              Discard my edits
            </button>
          </span>
        )}
        <Words />
        {/* Others with the file open, by name: said only when there are some. */}
        {others.length > 0 && (
          <span className="editor-people">{`Also here: ${[...new Set(others)].join(', ')}`}</span>
        )}
      </div>
      {props.visual && (
        <Toolbar label="Editor tools" onEscape={inPages() ? toText : undefined}>
          {/* With Pages on, a file Pages doesn't draw (definitions, `sourceOnly`) has Source
              alone: the old visual view is not offered. */}
          {(pagesOn || !props.pages) && (
            <span role="group" aria-label="View">
              {(['visual', 'source'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  aria-keyshortcuts={pagesOn ? 'Control+Shift+L Meta+Shift+L' : undefined}
                  title={
                    pagesOn
                      ? `Swap Pages and Source (${shortcutLabel('Mod+Shift+L', apple)})`
                      : undefined
                  }
                  onClick={() => {
                    rememberView(m, fileId);
                    setWhy(null);
                    setSelRect(null);
                    if (m === 'source') setFindOpen(null);
                    if (mode !== m) switchTo.current(m);
                  }}
                >
                  {m === 'visual' ? (pagesOn ? 'Pages' : 'Visual') : 'Source'}
                </button>
              ))}
            </span>
          )}
          {pagesOn && mode === 'visual' && (
            <span role="group" aria-label="Compiled PDF">
              <PagesPdfButton place={() => ({ fileId, ...placeNow.current() })} onClosed={toText} />
            </span>
          )}
          {pagesOn && mode === 'visual' && (
            <span role="group" aria-label="Layout">
              <ReadingLayoutButton />
            </span>
          )}
          {/* The same tools in both views: in the source view they put in the LaTeX itself. */}
          {canWrite && !sync.refused && (
            <span role="group" aria-label="Edit">
              <Tool
                name="Emphasise"
                icon={Italic}
                onClick={() => wrap('emph')}
                shortcut={KEYS.emph}
              />
              <Tool name="Bold" icon={Bold} onClick={() => wrap('textbf')} shortcut={KEYS.bold} />
              <Tool
                name="Undo"
                icon={Undo2}
                onClick={() => {
                  if (pagesOn && mode === 'visual') {
                    if (pagesMounted.current) pagesMounted.current.undo();
                    else pagesSource?.undo.undo();
                  } else live.current?.undo.undo();
                }}
                shortcut={KEYS.undo}
              />
              <Tool
                name="Redo"
                icon={Redo2}
                onClick={() => {
                  if (pagesOn && mode === 'visual') {
                    if (pagesMounted.current) pagesMounted.current.redo();
                    else pagesSource?.undo.redo();
                  } else live.current?.undo.redo();
                }}
                shortcut={KEYS.redo}
              />
              <Tool
                name="Reference"
                icon={Link2}
                onClick={askReference}
                shortcut={KEYS.reference}
              />
              <Tool name="Citation" icon={Quote} onClick={askCitation} shortcut={KEYS.citation} />
              <Tool name="Equation" icon={Sigma} onClick={askEquation} shortcut={KEYS.equation} />
              <Tool
                name="Footnote"
                icon={MessageSquareText}
                onClick={askFootnote}
                shortcut={KEYS.footnote}
              />
              <Tool name="Figure" icon={ImageIcon} onClick={askFigure} shortcut={KEYS.figure} />
              <Tool name="Table" icon={Table2} onClick={askTable} shortcut={KEYS.table} />
              <Tool name="Heading" icon={Heading} onClick={askHeading} shortcut={KEYS.heading} />
              <Tool
                name="Bulleted list"
                icon={List}
                onClick={() => askList(false)}
                shortcut={KEYS.bulleted}
              />
              <Tool
                name="Numbered list"
                icon={ListOrdered}
                onClick={() => askList(true)}
                shortcut={KEYS.numbered}
              />
              {/* The tools with no room on the row, here: End still reaches Show in PDF. */}
              <ToolbarMore />
            </span>
          )}
          <span role="group" aria-label="Go to">
            <Tool
              name="Find and replace"
              icon={Search}
              onClick={openFind}
              shortcut={KEYS.find}
              keep
            />
            <Tool
              keep
              name="Show in PDF"
              icon={FileSearch}
              onClick={showHereInPdf}
              shortcut={KEYS.showInPdf}
            />
          </span>
          {/* What Pages says: one quiet indicator and the status beside it, with the details on a
              click (PagesView puts its bar here). The page area shows only the page. */}
          {pagesOn && mode === 'visual' && <span className="pages-slot" ref={pagesSlot} />}
          <Note store={notes} />
        </Toolbar>
      )}
      {findOpen && mode === 'visual' && visualFind.current && (
        <FindBar
          find={visualFind.current}
          seed={findOpen.seed}
          canReplace={canWrite && !sync.refused}
          frame={() => document.getElementById('text')}
          onClose={() => setFindOpen(null)}
        />
      )}
      {/* Directly above the text, where the person is looking: the bar above may be scrolled away.
          Always there, so that a screen reader hears the words when they arrive. Not a second
          "status": the one in the bar stays the only one, and says whether edits are saved. */}
      <div className={restore || left ? 'editor-notice' : undefined}>
        <span aria-live="polite">
          {left
            ? goneWords(left, user, left.why === 'restore' ? clock(left.restore.at) : '')
            : restore && restoredWords(restore, user, clock(restore.at), sync.held)}
        </span>
        {(restore || left) && (
          <span
            role="group"
            aria-label={left ? 'About this file' : `About the ${eventName(restore!)}`}
          >
            {changes && (
              <a href={changes} target="_blank" rel="noreferrer">
                Show what the {about ? eventName(about) : 'restore'} changed (opens a new tab)
              </a>
            )}
            {about && (
              <a href={restoreHistory(projectId, about)} target="_blank" rel="noreferrer">
                History of this paper (opens a new tab)
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setRestore(null);
                setLeft(null);
                // The button is gone: the keyboard goes back to the text.
                if (mode === 'visual') live.current?.visual?.focus();
                else live.current?.view.focus();
              }}
            >
              Dismiss
            </button>
          </span>
        )}
      </div>
      {/* Why the paper opened in Source (lib/pages/opens.ts), where Pages says its status. */}
      {why && mode === 'source' && (
        <div className="pages-bar">
          <div className="pg-status" role="status">
            {`Opened in Source: ${why}. Switch to Pages with ${shortcutLabel('Mod+Shift+L', apple)}.`}
          </div>
        </div>
      )}
      {/* "Skip to the text" lands here; in Pages the keyboard goes on into the text, at its caret
          (the page's own group and its bar came first, two Tabs short of the text). */}
      <div
        id="text"
        tabIndex={-1}
        onFocus={(e) => e.target === e.currentTarget && inPages() && toText()}
        // A selection made with the pointer is looked at as it is made (`lookAtSelection`): as a
        // press starts, with what the click before left, as a drag goes, and when it is let go.
        onPointerDown={() => selectionMade.current()}
        onPointerUp={() => selectionMade.current()}
        onPointerMove={(e) => {
          if (e.buttons & 1) selectionMade.current();
        }}
      >
        <div className="visual" ref={visualHost} hidden={mode !== 'visual' || pagesOn} />
        {pagesOn && mode === 'visual' && (
          <PagesView
            source={pagesSource}
            editable={canWrite && !locked}
            label={`${path}, pages`}
            handle={paperView.handle}
            projectId={projectId}
            path={path}
            slot={pagesSlot}
          />
        )}
        <FormulaBox request={formula} macros={macros.current} onDone={() => setFormula(null)} />
        <ReferencePicker request={picker} projectId={projectId} onDone={() => setPicker(null)} />
        <CitationPicker request={citing} projectId={projectId} onDone={() => setCiting(null)} />
        <FloatBox
          request={float}
          projectId={projectId}
          onDone={(was) => setFloat((now) => (now === was ? null : now))}
        />
        <HeadingBox
          request={heading}
          onDone={(was) => setHeading((now) => (now === was ? null : now))}
        />
        <FootnoteBox
          request={footnote}
          onDone={(was) => setFootnote((now) => (now === was ? null : now))}
        />
        <EditorMenu
          at={menu}
          onClose={() => {
            setMenu(null);
            live.current?.visual?.focus();
          }}
          onReference={askReference}
          onCitation={askCitation}
          onFootnote={askFootnote}
          onEquation={askEquation}
          onFigure={askFigure}
          onTable={askTable}
          onHeading={askHeading}
          onBulleted={() => askList(false)}
          onNumbered={() => askList(true)}
        />
        <div className="source" ref={host} hidden={mode !== 'source'} />
      </div>
      {/* What can be done with the selection: comment on it, propose a change, ask the assistant.
          Through the workspace bus: the review drawer and the assistant take it from there. */}
      {!windowOpen && (
        <SelectionMenu
          rect={selRect}
          getSelection={() => {
            const s = stretchOnly();
            return s ? { fileId, path, ...s } : null;
          }}
          canComment={props.canComment}
          canPropose={props.canComment}
          canAskAi={props.canReview}
          selectionMade={() => selectionMade.current()}
        />
      )}
      {reviewDrawer ? createPortal(review, reviewDrawer) : review}
    </section>
  );
}

/**
 * The editor's status line. It alone reads whether this person's edits are saved, and reads it
 * as it is now: drawn in the task that changed it, so that it never says "All edits saved." over
 * an edit the server does not have, nor "not saved" of one it has (lib/unsaved.ts).
 */
/** The toolbar's line of news (lib/note.ts), drawn again alone when it changes. */
function Note({ store }: { store: NoteStore }) {
  const note = useSyncExternalStore(store.subscribe, store.get, noNote);
  return (
    <span className="note" aria-live="polite">
      {note}
    </span>
  );
}
const noNote = () => '';

function SaveStatus({
  sync,
  unsaved,
  canWrite,
  restore,
  held,
}: {
  sync: Sync;
  unsaved: Unsaved;
  canWrite: boolean;
  restore: RestoreNote | null;
  /** Edits refused on the page and held for their author: never "saved" while there are any. */
  held: readonly Held[];
}) {
  const mine = useSyncExternalStore(unsaved.subscribe, unsaved.get, noEdits);
  const status = sync.refused
    ? `You no longer have access to this file, or it has been deleted.${mine ? ' What you typed here was not saved. Copy what you need from it.' : ''}`
    : sync.tooLarge
      ? 'An edit of yours is too large to save, so your unsaved edits cannot be kept. Copy what you need from them, then discard them. To add a large file to the paper, upload it.'
      : sync.held
        ? heldWords(restore)
        : sync.signedOut
          ? `You are signed out. Sign in again in another tab and this page will carry on. ${mine ? 'Your edits are kept here until then.' : ''}`.trim()
          : sync.role
            ? `You are now ${/^[aeiou]/.test(sync.role.now) ? 'an' : 'a'} ${sync.role.now} on this paper${sync.role.lost ? ` and can no longer edit. ${mine ? 'What you typed last was not saved. ' : ''}` : '. '}Reload the page to carry on.`
            : sync.crowded
              ? 'This file is open in too many of your windows. Close one and this one will connect by itself.'
              : sync.paused
                ? 'Saving is paused for a moment: too many edits at once. Your edits are kept and will be saved.'
                : !sync.loaded
                  ? 'Opening…'
                  : held.length
                    ? notSavedWords(held)
                    : !sync.connected
                      ? `Offline. ${mine ? 'Your edits are waiting to be saved.' : 'Nothing is waiting to be saved.'}`
                      : !canWrite
                        ? 'Read only. You can read along but not edit.'
                        : mine
                          ? 'Saving your edits…'
                          : 'All edits saved.';
  return (
    <span
      role="status"
      aria-live="polite"
      data-state={sync.connected ? 'online' : 'offline'}
      data-held={
        held.some((e) => !e.editing)
          ? held.some((e) => e.conflict)
            ? 'conflict'
            : 'edit'
          : undefined
      }
    >
      {status}
    </span>
  );
}
const noEdits = () => false;

/**
 * Find and replace in the visual view: a bar above the text. The keyboard stays in it; the match
 * found is selected in the text (and drawn over, since a selection is not drawn without focus).
 * Escape puts the bar away and gives the keyboard back to the text, on the match.
 */
function FindBar(props: {
  find: VisualFind;
  seed: string;
  canReplace: boolean;
  /** Where the text is drawn: the match is drawn over only inside it. */
  frame: () => HTMLElement | null;
  onClose(): void;
}) {
  const { find, seed, onClose } = props;
  const apple = useApple();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(seed);
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [version, setVersion] = useState(0);
  const [at, setAt] = useState(-1);
  const [said, setSaid] = useState('');
  const [boxes, setBoxes] = useState<DOMRect[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => find.onChange(() => setVersion((n) => n + 1)), [find]);
  // `version` changes with the text: the matches are found again.
  const matches = useMemo(() => find.search(query, matchCase), [find, query, matchCase, version]);
  const current = at >= 0 && at < matches.length ? matches[at] : null;
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  // Draw the current match where it is, and again when the page scrolls or its size changes.
  useEffect(() => {
    if (!current) return setBoxes([]);
    let frame = 0;
    const draw = () => {
      frame = 0;
      const bounds = props.frame()?.getBoundingClientRect();
      setBoxes(
        find
          .rects(current)
          .filter(
            (r) =>
              !bounds ||
              (r.bottom > bounds.top &&
                r.top < bounds.bottom &&
                r.right > bounds.left &&
                r.left < bounds.right),
          ),
      );
    };
    const later = () => void (frame ||= requestAnimationFrame(draw));
    draw();
    window.addEventListener('scroll', later, true);
    window.addEventListener('resize', later);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', later, true);
      window.removeEventListener('resize', later);
    };
  }, [current, find, props]);
  /** Go to the next match (or the one before), from the one shown or else from the caret. */
  const go = (step: 1 | -1, list = matches) => {
    if (!list.length) return setAt(-1);
    let next: number;
    if (current && list === matches) next = (at + step + list.length) % list.length;
    else {
      const caret = find.caret();
      const after = list.findIndex((m) => m.from >= caret);
      next =
        step === 1
          ? Math.max(0, after)
          : (after < 0 ? list.length : after) - 1 < 0
            ? list.length - 1
            : (after < 0 ? list.length : after) - 1;
    }
    setAt(next);
    find.select(list[next]);
  };
  const onQuery = (q: string) => {
    setQuery(q);
    setSaid('');
    const list = find.search(q, matchCase);
    setAt(-1);
    if (list.length) {
      const caret = find.caret();
      const first = Math.max(
        0,
        list.findIndex((m) => m.from >= caret),
      );
      setAt(first);
      find.select(list[first]);
    }
  };
  const replace = async (every: boolean) => {
    if (busy || !matches.length) return;
    if (/[\\{}$%&#_^~]/.test(replacement))
      return setSaid(
        'Replace with plain words here. To put in LaTeX, use the source view (Source, then Find).',
      );
    const chosen = every ? matches : current ? [current] : [];
    if (!chosen.length) return go(1);
    setBusy(true);
    try {
      const { done, skipped } = await find.replace(chosen, replacement);
      setSaid(
        `Replaced ${done}.${skipped ? ` ${skipped} could not be: they hold LaTeX or changed meanwhile. Use the source view for those.` : ''}`,
      );
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    onClose();
    find.focus(current ?? undefined);
  };
  return (
    <div
      role="search"
      aria-label="Find and replace in the text"
      className="editor-find"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          field.current?.focus();
          field.current?.select();
        }
      }}
    >
      <label>
        Find{' '}
        <input
          ref={field}
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          }}
        />
      </label>
      <span aria-live="polite">
        {query
          ? matches.length
            ? `${at >= 0 ? at + 1 : 0} of ${matches.length}`
            : 'No matches'
          : ''}
      </span>
      <button type="button" onClick={() => go(-1)} disabled={!matches.length}>
        Previous
      </button>
      <button type="button" onClick={() => go(1)} disabled={!matches.length}>
        Next
      </button>
      <label>
        <input
          type="checkbox"
          checked={matchCase}
          onChange={(e) => {
            setMatchCase(e.target.checked);
            setAt(-1);
          }}
        />{' '}
        Match case
      </label>
      {props.canReplace && (
        <>
          <label>
            Replace{' '}
            <input
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                void replace(false);
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void replace(false)}
            disabled={busy || !matches.length}
          >
            Replace
          </button>
          <button
            type="button"
            onClick={() => void replace(true)}
            disabled={busy || !matches.length}
          >
            Replace all
          </button>
        </>
      )}
      <button type="button" onClick={close} aria-keyshortcuts="Escape">
        Close
      </button>
      <span className="note" aria-live="polite">
        {said}
      </span>
      <span className="sr-only">{`${shortcutLabel(KEYS.find, apple)} finds again.`}</span>
      {boxes.map((r, i) => (
        <div
          key={i}
          aria-hidden="true"
          className="editor-find-match"
          style={{
            position: 'fixed',
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
            zIndex: 5,
          }}
        />
      ))}
    </div>
  );
}
