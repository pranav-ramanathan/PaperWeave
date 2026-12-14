// Pages: a paper of several files as one document (P36). Opened at its root, or at a file the root
// reads, Pages shows the whole paper: the root with each file it reads with `\input`/`\include` in
// place of the command (packages/bridge/src/paper.ts, `paperOf`).
//
// - **One text.** The page edits a text of its own, `paperText`: the paper's text, in a document
//   that is never sent anywhere. Each change made to it is cut into the splices of the files it
//   lands in (`route`) and made in each file's own shared text, which is saved as the open file's
//   is: by its own connection to the sync server. A change that arrives in a file from elsewhere
//   (a co-author, the source view) is made in the paper's text. After every change the paper's
//   text is the files' paper again; where an edit changed which files are read (an `\input` typed
//   in full), it is made so.
// - **One connection a file.** Each file of the paper is opened as the editor opens a file, on a
//   connection of its own. The sync server lets a person hold 64 connections and 8 to one file
//   (apps/sync/src/server.ts, `connectionCap`): a paper of up to `MAX_FILES` files fits, with 16
//   left for their other tabs. A file the paper does not read is known to be one only once the
//   paper's files have been read (any of them could name it): that opens up to `MAX_FILES`
//   connections besides the editor's own, but each is let go of as soon as its file's text is here,
//   so only those still on their way are held at once. A file of the paper read that way, before
//   the open file was named, is connected again once the paper is known. A paper of more files is
//   shown one file at a time, as before. Real papers often put each table in a file of its own as
//   well as each section (corpus2's copied-perturbed reads 34), so `MAX_FILES` is not half the cap:
//   a second tab of such a paper finds the person's connections used and shows its open file alone
//   once `WAIT_MS` is over. Either way a note above the pages says so, and why (`ALONE_TOO_MANY`,
//   `ALONE_LATE`): before, the other files' sections were just missing.
// - **The editor's places.** The editor around the page (FileEditor) knows places in the open
//   file's text: where the caret goes after Source, what a comment is about, where a tool inserts.
//   `relay` turns them into places of the paper and back. A place in another file is none to the
//   editor: a tool asked for there says to put the caret in the text, and changes nothing.
import { HocuspocusProvider } from '@hocuspocus/provider';
import {
  type Command,
  type CommandResult,
  type Edit,
  type Paper,
  paperOf,
  type Side,
  route,
  toPaper,
  watchSaved,
  wholeSpans,
} from '@paperweave/bridge';
import type { RestoreNote } from '@paperweave/server';
import * as Y from 'yjs';
import { atRisk } from '../leaving';
import { RestoreWatch } from '../restored';
import {
  NO_ACCESS,
  OVER_BUDGET,
  PAUSE_MS,
  PRESENCE_TOO_LARGE,
  READ_ONLY,
  SIGNED_OUT,
  TOO_MANY,
  TRY_AGAIN,
} from '../syncwords';
import type { HardBuild, HardFeed } from './hardfeed';
import { heldEdits } from './held';
import { papers } from './nodes/filemark';
import { readsSubfiles } from './opens';
import type { PagesHandle, PagesPlace } from './PagesView';
import type { PagesSource } from './view';

/** The paper's text was made the files' paper: nothing to route back to them. */
const FROM_FILES = { name: 'paper: from the files' };
/** A file was changed by the paper's text: nothing to bring back into it. */
const TO_FILES = { name: 'paper: to the files' };
/** The same, by a change the page's undo can take back (`PaperUndo`). */
const UNDOABLE = { name: 'paper: to the files, undoably' };
/** A change the page asked for (a formula's new LaTeX): the page's undo takes it back. */
const ASKED = { name: 'paper: asked for by the page' };

/** The most files a paper is opened with: each is a connection (see the top of this file). */
export const MAX_FILES = 48;
/** How long the files of the paper have to arrive before the page shows the open file alone. */
export const WAIT_MS = 30_000;
/**
 * Why the page shows the open file alone, said above the pages (`PagesSource.alone`). Said once,
 * when the paper is opened: it is not redone when a file is later taken out, so it says what the
 * paper read then.
 */
export const ALONE_TOO_MANY = `Pages shows this file alone: the paper read more than ${MAX_FILES} files when it was opened, more than Pages opens at once. Source shows the whole paper.`;
export const ALONE_LATE =
  'Pages shows this file alone: the paper’s other files didn’t open in time (it may be open in too many tabs). Source shows the whole paper.';

/** The splices a change of a text made, each in the text as it was before the change. */
export function editsOf(delta: Y.YTextEvent['delta']): Edit[] {
  const out: Edit[] = [];
  let at = 0;
  for (const d of delta) {
    const last = out.at(-1);
    if (d.retain) at += d.retain;
    else if (d.delete) {
      if (last && last.to === at) last.to += d.delete;
      else out.push({ from: at, to: at + d.delete, insert: '' });
      at += d.delete;
    } else if (typeof d.insert === 'string') {
      if (last && last.to === at) last.insert += d.insert;
      else out.push({ from: at, to: at, insert: d.insert });
    }
  }
  return out;
}

const high = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xd800 && c <= 0xdbff;
};

/** The one stretch where `a` and `b` differ, as a splice of `a`, never through half a character. */
export function difference(a: string, b: string): Edit {
  const n = Math.min(a.length, b.length);
  let s = 0;
  while (s < n && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  if (s > 0 && high(a, s - 1)) s--;
  let e = 0;
  while (e < n - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
  if (e > 0 && e < a.length && high(a, a.length - 1 - e)) e--;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/**
 * Where a key typed where one file ends and the next begins goes (`route`'s side): to the text it
 * follows, as it goes on a line of that file (the end of an included file's last paragraph, with
 * no newline after it, is that file's); at the start of a line, to the text after it (the first
 * paragraph of an included file is that file's).
 */
export const sideAt = (text: string, at: number): Side =>
  at > 0 && text[at - 1] !== '\n' ? 'before' : 'after';

/** A splice made in a shared text. */
const splice = (t: Y.Text, e: Edit) => {
  if (e.to > e.from) t.delete(e.from, e.to - e.from);
  if (e.insert) t.insert(e.from, e.insert);
};

/** The items of each file's history that one step of the page made: what its undo takes back. */
type StackItem = Y.UndoManager['undoStack'][number];
type Group = Map<Y.Text, StackItem>;

/**
 * Takes back (`undo`) or does again exactly `item`, which is the top of its stack: nothing more,
 * and nothing where it changes nothing. Returns the item that now does it the other way round.
 */
function only(history: Y.UndoManager, undo: boolean, item: StackItem) {
  const [from, to] = undo
    ? [history.undoStack, history.redoStack]
    : [history.redoStack, history.undoStack];
  if (from.at(-1) !== item) return undefined;
  // What is beneath `item` is not this step's: Yjs may not reach it.
  const beneath = from.splice(0, from.length - 1);
  const had = to.length;
  try {
    if (undo) history.undo();
    else history.redo();
  } finally {
    from.unshift(...beneath);
  }
  return to.length > had ? to.at(-1) : undefined;
}

/**
 * The page's undo for a paper of several files. Undone in the paper's text, a stretch deleted
 * across two files would come back as one insert, which goes to one file (`route`): the bytes
 * would move from one file to the other. So each file keeps its own history of what the page did
 * to it, and the page's undo takes the last step back in each file it touched, exactly; the
 * paper's text follows the files. Steps less than `captureTimeout` apart are one, as the editor's
 * own undo has them, unless `stopCapturing` says the next is new.
 *
 * Each file's history has one item for each such step, as the editor's own has (`wholeSpans`: what
 * a co-author wrote into it goes with it, never a piece of a word). The step holds the items it
 * made, and takes back exactly those: Yjs passes over an item that changes nothing (a co-author
 * took out all it made) and takes the one beneath it, which is an earlier step's.
 */
export class PaperUndo extends Y.UndoManager {
  private files = new Map<Y.Text, { history: Y.UndoManager; unwatch(): void }>();
  private listeners = new Set<(text: Y.Text, delta: Y.YTextEvent['delta']) => void>();
  private done: Group[] = [];
  private undone: Group[] = [];
  private last = 0;
  private readonly paper: () => Paper;
  private readonly texts: ReadonlyMap<string, Y.Text>;

  constructor(text: Y.Text, paper: () => Paper, texts: ReadonlyMap<string, Y.Text>) {
    super(text, { trackedOrigins: new Set([ASKED]) });
    this.paper = paper;
    this.texts = texts;
  }

  /** The changes each file's history actually made, before the joined text is compared again. */
  observeHistory(hear: (text: Y.Text, delta: Y.YTextEvent['delta']) => void): () => void {
    this.listeners.add(hear);
    return () => void this.listeners.delete(hear);
  }

  /** Where a file's changed range is shown, after all the files in the step have changed. */
  historyPlaces(text: Y.Text, from: number, to: number): { from: number; to: number }[] {
    const path = [...this.texts].find(([, file]) => file === text)?.[0];
    if (path === undefined) return [];
    const paper = this.paper();
    if (from === to) {
      const at = toPaper(paper, path, from);
      return at === undefined ? [] : [{ from: at, to: at }];
    }
    const places: { from: number; to: number }[] = [];
    for (const run of paper.runs) {
      if (run.file !== path) continue;
      const start = Math.max(from, run.from);
      const end = Math.min(to, run.to);
      if (start < end)
        places.push({ from: run.at + start - run.from, to: run.at + end - run.from });
    }
    return places;
  }

  /** Whether a change of the paper's text with this origin is the page's to undo. */
  tracks(origin: unknown): boolean {
    return (
      this.trackedOrigins.has(origin) ||
      (!!origin && this.trackedOrigins.has((origin as object).constructor))
    );
  }

  /** The page changes these files' texts, each in a transaction of its own, `UNDOABLE`, in `make`. */
  step(texts: Y.Text[], make: () => void) {
    const now = Date.now();
    const more = !!this.done.length && !!this.last && now - this.last < this.captureTimeout;
    for (const t of texts) {
      if (this.files.has(t)) continue;
      const history = wholeSpans(
        new Y.UndoManager(t, { trackedOrigins: new Set([UNDOABLE]), captureTimeout: Infinity }),
      );
      const changed = (event: Y.YTextEvent, tr: Y.Transaction) => {
        if (tr.origin === history) for (const hear of this.listeners) hear(t, event.delta);
      };
      t.observe(changed);
      this.files.set(t, { history, unwatch: () => t.unobserve(changed) });
    }
    // A step less than `captureTimeout` after the last is made into its item; else a new item.
    if (!more) for (const { history } of this.files.values()) history.stopCapturing();
    const group: Group = more ? this.done.at(-1)! : new Map();
    const was = new Map(texts.map((t) => [t, this.files.get(t)!.history.undoStack.at(-1)]));
    // Each file's undo is there before its change is made, to hear of it.
    make();
    for (const t of texts) {
      const item = this.files.get(t)!.history.undoStack.at(-1);
      if (item && (item !== was.get(t) || group.has(t))) group.set(t, item);
    }
    if (!more) this.done.push(group);
    this.last = now;
    this.undone = [];
  }

  // While a step is taken it says so (`undoing`, `redoing`), as Yjs's own does: the page shows
  // the step's change once it is over (selection.ts, `showChange`). A step that changes nothing
  // any more is passed over, as Yjs's own is.
  override undo() {
    return this.take(this.done, this.undone, true);
  }

  override redo() {
    return this.take(this.undone, this.done, false);
  }

  private take(from: Group[], to: Group[], undo: boolean) {
    for (let group = from.pop(); group; group = from.pop()) {
      if (undo) this.undoing = true;
      else this.redoing = true;
      try {
        for (const [t, item] of group) {
          const next = only(this.files.get(t)!.history, undo, item);
          if (next) group.set(t, next);
          else group.delete(t);
        }
      } finally {
        this.undoing = this.redoing = false;
      }
      if (!group.size) continue;
      to.push(group);
      this.last = 0;
      return null;
    }
    return null;
  }

  override stopCapturing() {
    super.stopCapturing();
    this.last = 0;
  }

  override destroy() {
    for (const { history, unwatch } of this.files.values()) {
      unwatch();
      history.destroy();
    }
    this.listeners.clear();
    super.destroy();
  }
}

export type PaperText = {
  /** The paper as one text: what the page edits. Its document is never sent anywhere. */
  ytext: Y.Text;
  /** How the paper's text is made of the files' now. */
  paper(): Paper;
  /** The page's undo: of what it did to each file. */
  undo: PaperUndo;
  /** A file's text has arrived: read from now on wherever the paper names it. */
  add(path: string, text: Y.Text): void;
  destroy(): void;
};

/**
 * The paper `root` reads, from the files' shared texts (by path), as one text kept in step with
 * them both ways. A file named by the paper and not given is not read: its command is text.
 */
export function paperText(root: string, texts: Map<string, Y.Text>): PaperText {
  const read = () =>
    paperOf(Object.fromEntries([...texts].map(([path, t]) => [path, t.toString()])), root);
  const doc = new Y.Doc();
  const ytext = doc.getText('paper');
  let paper = read();
  doc.transact(() => ytext.insert(0, paper.text), FROM_FILES);
  const undo = new PaperUndo(ytext, () => paper, texts);

  /** Inside a change of the paper's text: what the files say is taken when it is over. */
  let busy = false;
  /** The paper's text is not the files' paper: made so once no change of it is under way. */
  let stale = false;
  const reflect = () => {
    if (busy) return void (stale = true);
    stale = false;
    const now = ytext.toString();
    paper = read();
    if (paper.text === now) return;
    const e = difference(now, paper.text);
    doc.transact(() => splice(ytext, e), FROM_FILES);
  };

  // The page's change, into the files. Each splice is of the paper as it was (`editsOf`), routed
  // by the paper as it was; each file's are made last first, so that none moves another.
  const toFiles = (event: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin === FROM_FILES) return;
    busy = true;
    try {
      const each = new Map<Y.Text, Edit[]>();
      for (const e of editsOf(event.delta))
        for (const [file, list] of Object.entries(route(paper, e, sideAt(paper.text, e.from)))) {
          const t = texts.get(file)!;
          const real = list.filter((x) => x.from !== x.to || x.insert);
          if (real.length) each.set(t, [...(each.get(t) ?? []), ...real]);
        }
      const origin = undo.tracks(tr.origin) ? UNDOABLE : TO_FILES;
      const make = () => {
        for (const [t, list] of each)
          t.doc!.transact(() => {
            for (const e of [...list].reverse()) splice(t, e);
          }, origin);
      };
      if (origin === UNDOABLE && each.size) undo.step([...each.keys()], make);
      else make();
      const next = read();
      // The edit changed which files are read: the paper's text is made the files' once the
      // change is over (made now, the page would be told of it before it heard of its own).
      if (next.text === ytext.toString()) paper = next;
      else stale = true;
    } finally {
      busy = false;
    }
  };
  ytext.observe(toFiles);
  const settled = () => {
    if (stale) reflect();
  };
  doc.on('afterAllTransactions', settled);

  const fromFile = (_: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin !== TO_FILES && tr.origin !== UNDOABLE) reflect();
  };
  const watched = new Set<Y.Text>();
  const watch = (t: Y.Text) => {
    if (watched.has(t)) return;
    watched.add(t);
    t.observe(fromFile);
  };
  texts.forEach(watch);
  papers.set(ytext, () => paper);

  return {
    ytext,
    paper: () => paper,
    undo,
    add(path, t) {
      texts.set(path, t);
      watch(t);
      reflect();
    },
    destroy() {
      for (const t of watched) t.unobserve(fromFile);
      ytext.unobserve(toFiles);
      doc.off('afterAllTransactions', settled);
      undo.destroy();
      doc.destroy();
    },
  };
}

/** Places of the paper as places of the open file, and back. */
export type Places = {
  /** A stretch of the paper as one of the open file; null where it is not all of that file's text, in one piece. */
  toOpen(p: PagesPlace): PagesPlace | null;
  /** A place of the open file on the page; null inside an include command. */
  fromOpen(p: PagesPlace): PagesPlace | null;
};

export function placesOf(text: Pick<PaperText, 'paper'>, open: string): Places {
  return {
    toOpen({ anchor, head }) {
      const [x, y] = [Math.min(anchor, head), Math.max(anchor, head)];
      // One stretch of the open file's text holds both: nothing of another file, and no include
      // command, is between them.
      const r = text
        .paper()
        .runs.find((r) => r.file === open && r.at <= x && y <= r.at + r.to - r.from);
      return r ? { anchor: r.from + anchor - r.at, head: r.from + head - r.at } : null;
    },
    fromOpen({ anchor, head }) {
      const runs = text.paper().runs.filter((r) => r.file === open);
      const at = (offset: number) => {
        const r = runs.find((r) => r.from <= offset && offset <= r.to);
        return r && r.at + offset - r.from;
      };
      const [a, h] = [at(anchor), at(head)];
      return a === undefined || h === undefined ? null : { anchor: a, head: h };
    },
  };
}

/**
 * The pictures of the build for the page's blocks that Pages cannot draw (features/hard.ts). The
 * page names each block by `path`, the open file, at its place in what it shows; the build names
 * each rectangle by the file it was set from, at its place in that file. On a page that is a
 * paper of several files, each rectangle is named here as the page names its block: by `path`, at
 * its place in the paper. A rectangle of a file the paper does not read matches nothing, as
 * before. A page that is one file keeps `feed` as it is.
 */
export function paperFeed(feed: HardFeed | null, ytext: Y.Text, path: string): HardFeed | null {
  const paper = papers.get(ytext);
  if (!feed || !paper) return feed;
  // One answer for each build: the blocks are matched again only when the pictures change.
  let made: { from: HardBuild; to: HardBuild } | null = null;
  const current = () => {
    const b = feed.current();
    if (!b) return null;
    if (made?.from !== b) {
      const p = paper();
      const rects = b.rects.map((r) => {
        const at = toPaper(p, r.file, r.from);
        return at === undefined ? r : { ...r, file: path, from: at, to: at + r.to - r.from };
      });
      made = { from: b, to: { ...b, rects } };
    }
    return made.to;
  };
  return { ...feed, current };
}

type Relay = { handle: { current: PagesHandle }; use(places: Places | null): void };
const relays = new WeakMap<PagesHandle, Relay>();

/**
 * The editor's handle on the page (`outer`, which the editor reads and writes in places of the
 * open file) and the one the page is given (`handle`, in places of what it shows). The same until
 * `use` gives the places of a paper of several files. One for each editor's handle, however often
 * asked for (React may make a component's first state twice).
 */
export function relay(outer: PagesHandle): Relay {
  const made = relays.get(outer);
  if (made) return made;
  const inner: PagesHandle = {
    start: null,
    read: () => null,
    held: () => null,
    land: () => {},
    stretch: () => null,
    select: (from, to) => void (inner.start = { anchor: from, head: to }),
  };
  const handle = { current: inner };
  let places: Places | null = null;
  const out = (p: PagesPlace | null) => (p && places ? places.toOpen(p) : p);
  const into = (p: PagesPlace | null) => (p && places ? places.fromOpen(p) : p);
  Object.defineProperty(outer, 'start', {
    get: () => out(handle.current.start),
    set: (p: PagesPlace | null) => void (handle.current.start = into(p)),
    configurable: true,
    enumerable: true,
  });
  outer.read = (destination) => out(handle.current.read(destination));
  outer.held = () => {
    const h = handle.current.held();
    return h && typeof h === 'object' ? out(h) : h;
  };
  outer.land = (p, how) => {
    const at = into(p);
    handle.current.land(at, at ? how : undefined);
  };
  outer.stretch = () => {
    const s = handle.current.stretch();
    if (!s || 'refused' in s || !places) return s;
    const there = places.toOpen({ anchor: s.from, head: s.to });
    return there
      ? { from: there.anchor, to: there.head }
      : { refused: 'That is in another file of the paper. Open that file to do this there.' };
  };
  outer.select = (from, to) => {
    const at = into({ anchor: from, head: to });
    if (at) handle.current.select(at.anchor, at.head);
  };
  const r: Relay = {
    handle,
    use(p) {
      // A place asked for before the paper was known is of the open file: put it in the paper.
      const asked = handle.current.start;
      places = p;
      if (asked && p) handle.current.start = p.fromOpen(asked);
    },
  };
  relays.set(outer, r);
  return r;
}

/**
 * A command the page asks for (a formula's new LaTeX, P25), made in the paper's text: from there
 * it reaches the file it is in like any other edit. Refused, as the server refuses it, where the
 * text it names is not there as it was.
 */
export function runHere(ytext: Y.Text, c: Command): CommandResult {
  const doc = ytext.doc!;
  const from = Y.createAbsolutePositionFromRelativePosition(c.from, doc);
  const to = Y.createAbsolutePositionFromRelativePosition(c.to, doc);
  if (!from || !to || from.type !== ytext || to.type !== ytext) return 'conflict';
  if (ytext.toString().slice(from.index, to.index) !== c.expected) return 'conflict';
  doc.transact(
    () => splice(ytext, { from: from.index, to: to.index, insert: c.replacement }),
    ASKED,
  );
  return 'applied';
}

/** What the page edits for a paper of several files, from what it edits for the open file alone. */
function paperSource(own: PagesSource, text: PaperText, places: Places): PagesSource {
  const say = own.say;
  const run = async (c: Command) => runHere(text.ytext, c);
  return {
    ...own,
    ytext: text.ytext,
    undo: text.undo,
    // Settled on the blocks of every file of the build (settle.ts reads the path to keep to one).
    path: undefined,
    // The held edits are kept by places in the paper's text, which follow the text through every
    // file's changes; "Use mine" is made there, and reaches the file the text is in (held.ts).
    held: heldEdits({
      ytext: text.ytext,
      run,
      showSource(from) {
        const file = text.paper().runs.find((r) => r.at <= from && from <= r.at + r.to - r.from);
        say?.(`That is in ${file?.file ?? 'the paper'}. Open that file in Source to see it.`);
      },
      say: (message) => say?.(message),
      // Not kept through a reload: the paper's text is made again, and its places with it.
      changed: () => {},
    }),
    run,
    tool:
      own.tool &&
      ((what, over, cancelled) => {
        if (!over) return own.tool!(what);
        const there = places.toOpen(over);
        if (there) return own.tool!(what, there, cancelled);
        cancelled?.();
        say?.('That is in another file of the paper. Open that file to use this tool there.');
      }),
  };
}

/** What the editor of the open file does for the other files of the paper (FileEditor). */
export type PaperGuard = {
  /** A file holds edits made before a restore: the page is shut until the person decides (`keep`). */
  held(note: RestoreNote | null): void;
  /** A file is no longer served to this person (deleted, taken out, access gone): the page is shut. */
  refused(path: string): void;
  /** The person's role, as a file's connection is told it. */
  role(r: { role: string; canWrite: boolean }): void;
  /** Files of the paper were added, removed or renamed. */
  files(): void;
};

/** What `openPaper` needs of the editor of the open file. */
export type PaperOpen = {
  projectId: string;
  /** The open file, and its path. */
  fileId: string;
  path: string;
  /** The paper's root file, by its path; null where it has none. */
  root: string | null;
  /** The open file's shared text, and a way to wait until it has arrived. */
  ytext: Y.Text;
  arrived(go: () => void): void;
  syncUrl: string;
  /** Who is signed in: a ticket for anyone else is not used. */
  user: string;
  guard: PaperGuard;
};

/** The other files of the paper, as the editor's guards ask of them. */
export type OpenedPaper = {
  /** Every file opened for the paper is closed. */
  stop(): void;
  /** Whether a file of the paper has edits the server has not confirmed. */
  unsaved(): boolean;
  /** The file of the paper whose edits leaving now would lose (lib/leaving.ts, `atRisk`), if any. */
  risky(): string | null;
  /** The person applies the held edits to the restored paper: each held file connects again. */
  keep(): void;
};

type Listed = { id: string; path: string; readonly: string | null };

/** A file of the paper, on a connection of its own. */
type Opened = {
  path: string;
  provider: HocuspocusProvider;
  saving: ReturnType<typeof watchSaved>;
  restores: RestoreWatch;
  connected: boolean;
  lastChange: number;
};

/**
 * What Pages edits for the open file: `use` is told once it is known. The open file's own source
 * (`own`) where the paper is that file alone, the root does not read it, the paper is made of
 * subfiles (lib/pages/opens.ts), or the paper could not be opened; else the whole paper's, with
 * the places to give the editor. Each other file of the paper is connected as the editor connects
 * its own: its unsent edits held after a restore made while away, the page shut when it is no
 * longer served, and its edits that leaving would lose said to the editor's guards.
 */
export function openPaper(
  o: PaperOpen,
  own: PagesSource,
  use: (source: PagesSource, places: Places | null) => void,
): OpenedPaper {
  let stopped = false;
  /** Whether the files should be connected: false only while the browser says it is offline. */
  let wantOpen = true;
  const opened: Opened[] = [];
  const texts = new Map<string, Y.Text>([[o.path, o.ytext]]);
  let text: PaperText | null = null;
  let told = false;
  const tell = (source: PagesSource, places: Places | null) => {
    if (stopped || told) return;
    told = true;
    use(source, places);
  };
  /** A file's connection, let go of. */
  const shut = ({ provider, saving }: Opened) => {
    saving.destroy();
    provider.destroy();
  };
  const close = () => opened.splice(0).forEach(shut);
  /**
   * Files read only to learn whether the paper reads the open file: their texts are kept, as they
   * were when they arrived, and their connections let go of (`keep` false in `load`).
   */
  const peeked = new Set<string>();

  /**
   * A file of the paper, opened as the editor opens one; resolves once its text has arrived. Not
   * to `keep`: its connection is let go of as soon as its text is here (`peeked`).
   */
  const load = (path: string, id: string, keep: boolean) =>
    new Promise<void>((arrived) => {
      const doc = new Y.Doc();
      const restores = new RestoreWatch();
      /** The last attempt to connect ended because no ticket could be fetched. */
      let stumbled = false;
      let gone = false;
      const provider = new HocuspocusProvider({
        url: o.syncUrl,
        name: id,
        document: doc,
        // As the editor's own connection: tried again within five seconds.
        ...({ maxDelay: 5000 } as object),
        // As the editor's own ticket (FileEditor): see there for why each answer is taken so.
        token: async () => {
          // No longer served, or an edit in it was refused for the role: not asked again.
          if (gone) throw new Error('refused');
          const res = await fetch(`/api/sync-ticket?file=${id}`, {
            signal: AbortSignal.timeout(10_000),
          }).catch(() => null);
          if (res?.status === 404) return '';
          const answer = res?.ok ? await res.json().catch(() => null) : null;
          if (!answer) {
            stumbled = true;
            throw new Error('no ticket this time');
          }
          // Someone else has signed in on this browser: an empty ticket is refused.
          if (answer.user !== o.user) return '';
          const note: RestoreNote | null = answer.restore ?? null;
          if (restores.ticket(answer.restored, note, saving.unsaved)) {
            o.guard.held(note);
            throw new Error('held until the person decides');
          }
          return (answer.ticket as string | undefined) ?? '';
        },
        onSynced: () => {
          // The restore's news is the open editor's to say: its own connection hears of it.
          restores.synced();
          saving.reconnected();
          // Its text is taken once: a sync after a reconnection is no news. A peeked file's text,
          // from the connection let go of, is put in its place.
          if (stopped || texts.get(path) === doc.getText('source')) return arrived();
          const t = doc.getText('source');
          texts.set(path, t);
          text?.add(path, t);
          if (keep) peeked.delete(path);
          else {
            peeked.add(path);
            // Out of the provider's own call first.
            queueMicrotask(() => {
              const i = opened.indexOf(file);
              if (i >= 0) shut(opened.splice(i, 1)[0]!);
            });
          }
          arrived();
        },
        onAuthenticationFailed: ({ reason }) => {
          if (restores.held !== null || gone) return;
          if (!stumbled && reason !== TRY_AGAIN && reason !== TOO_MANY) return refuse();
          stumbled = false;
          // Not now, rather than no: closing the connection is what makes the next attempt.
          setTimeout(() => {
            if (!stopped) provider.configuration.websocketProvider.disconnect();
          }, 1000);
        },
        onStateless: ({ payload }) => {
          const reply = JSON.parse(payload);
          if (!reply || typeof reply !== 'object') return;
          if ('saved' in reply) return saving.answered(reply);
          if ('role' in reply) return o.guard.role(reply);
          if ('files' in reply) return o.guard.files();
          // A restore made while connected arrives as ordinary edits: seen, as the editor sees it.
          if ('restored' in reply) restores.heard(reply.restored);
        },
        onClose: ({ event }) => {
          if (event.reason === NO_ACCESS) return refuse();
          // An edit the person's role cannot make. The server closed the socket, which the
          // library would open again, to send it again: it is not, and the page is shut.
          if (event.reason === READ_ONLY) {
            provider.configuration.websocketProvider.disconnect();
            return refuse();
          }
          // Not final (signed out, too many edits or windows lately): tried again after a pause.
          if ([SIGNED_OUT, OVER_BUDGET, PRESENCE_TOO_LARGE, TOO_MANY].includes(event.reason))
            setTimeout(() => {
              if (!stopped) provider.configuration.websocketProvider.disconnect();
            }, PAUSE_MS);
        },
      });
      const refuse = () => {
        gone = true;
        if (!stopped) o.guard.refused(path);
      };
      const file: Opened = {
        path,
        provider,
        restores,
        connected: false,
        lastChange: 0,
        saving: watchSaved(doc, {
          send: (question) => provider.sendStateless(question),
          ready: () => provider.synced,
          say: (now) => void (now && (file.lastChange = Date.now())),
        }),
      };
      const saving = file.saving;
      provider.on('authenticated', () => void (file.connected = true));
      provider.on('status', ({ status }: { status: string }) => {
        if (status !== 'connected') file.connected = false;
        // As the editor's: a connection closed while this one should be open is asked for again.
        const socket = provider.configuration.websocketProvider;
        if (status === 'disconnected' && wantOpen && !stopped && !gone && !socket.shouldConnect)
          void socket.connect();
      });
      opened.push(file);
    });

  // As the editor's: offline is said at once (an open socket can sit silent for long after the
  // network goes), and each file connects again the moment it is back.
  const offline = () => {
    wantOpen = false;
    for (const f of opened) {
      f.connected = false;
      f.provider.configuration.websocketProvider.disconnect();
    }
  };
  const online = () => {
    wantOpen = true;
    for (const f of opened) void f.provider.configuration.websocketProvider.connect();
  };
  addEventListener('offline', offline);
  addEventListener('online', online);

  /** The open file alone; `why`, where the paper's other files are missing from the page. */
  const alone = (why?: string) => {
    close();
    tell(why ? { ...own, alone: why } : own, null);
  };
  let waiting: ReturnType<typeof setTimeout> | undefined;
  void (async () => {
    if (!o.root) return alone();
    await new Promise<void>((go) => o.arrived(go));
    if (stopped) return;
    // A root that names no file: the paper is that file, and no list of files is asked for.
    if (o.path === o.root && !/\\(?:input|include)(?![a-zA-Z])/.test(o.ytext.toString()))
      return alone();
    const res = await fetch(`/projects/${o.projectId}/files`, {
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    const listed: Listed[] | undefined = res?.ok
      ? (await res.json().catch(() => null))?.files
      : undefined;
    if (stopped) return;
    // The text files: one that is not (a picture, say) is never read as the paper's text.
    const ids = new Map((listed ?? []).filter((f) => !f.readonly).map((f) => [f.path, f.id]));
    if (!ids.has(o.root) || !ids.has(o.path)) return alone();
    // A file that does not arrive (its connection refused, the server away) leaves the page on the
    // open file alone, rather than on nothing. The note says why only once the paper is known to
    // read the open file: one it does not read is shown alone either way.
    let read = false;
    waiting = setTimeout(() => alone(read ? ALONE_LATE : undefined), WAIT_MS);
    // The files the paper reads, opened until none more is named: each file's own commands are
    // read once its text is here. Whether the paper reads the open file is known only then: a file
    // can be named by any of them (root → section → table), and is named only once that file's
    // text is here. So a file the root does not read is shown alone only once every file the paper
    // reads has been read. Until the open file is named, each file's connection is let go of as
    // soon as its text is here (`peeked`): a file the paper does not read holds only those still on
    // their way, not the paper's every file at once.
    let named = new Set<string>();
    for (;;) {
      if (stopped || told) return;
      const all = Object.fromEntries(
        [...ids.keys()].map((p) => [p, texts.get(p)?.toString() ?? '']),
      );
      named = new Set(paperOf(all, o.root).runs.map((r) => r.file));
      read ||= named.has(o.path);
      if (named.size > MAX_FILES) return alone(named.has(o.path) ? ALONE_TOO_MANY : undefined);
      // A subfile is a document of its own, which the paper does not take apart (opens.ts).
      if ([...named].some((p) => readsSubfiles(all[p]!))) return alone();
      const want = [...named].filter((p) => !texts.has(p));
      if (!want.length) {
        // The open file alone (a paper of one file), or a file the root does not read.
        if (named.size < 2 || !named.has(o.path)) return alone();
        break;
      }
      await Promise.all(want.map((p) => load(p, ids.get(p)!, read)));
    }
    if (stopped || told) return;
    // The files read before the open file was named are opened again, to stay: the page edits
    // them. One the paper no longer reads is no text of it.
    await Promise.all(
      [...peeked].filter((p) => named.has(p)).map((p) => load(p, ids.get(p)!, true)),
    );
    for (const p of peeked) texts.delete(p);
    if (stopped || told) return;
    clearTimeout(waiting);
    text = paperText(o.root, texts);
    const places = placesOf(text, o.path);
    tell(paperSource(own, text, places), places);
  })();

  return {
    stop() {
      stopped = true;
      clearTimeout(waiting);
      removeEventListener('offline', offline);
      removeEventListener('online', online);
      text?.destroy();
      close();
    },
    unsaved: () => opened.some((f) => f.saving.unsaved),
    risky: () =>
      opened.find((f) =>
        atRisk({
          unsaved: f.saving.unsaved,
          connected: f.connected,
          sinceChange: Date.now() - f.lastChange,
        }),
      )?.path ?? null,
    keep() {
      for (const f of opened) {
        if (f.restores.held === null) continue;
        f.restores.keep();
        // A fresh connection, made once this one has closed (see 'status' above).
        f.provider.configuration.websocketProvider.disconnect();
      }
    },
  };
}
