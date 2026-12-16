// Pages: what a feature of the view is, and how the view asks its features for their parts.
//
// The view (view.ts) is the galley, its layout, the bridge and the editor. Everything else that
// takes part in it (formulas drawn in place, the paper's type, settling on the builds...) is a
// feature: a module exporting a `PagesFeature`, listed once in features.ts. The view mounts the
// features in that list's order and asks them for:
//
// - their editor plugins, which go between the view's own (layout, guard) and its keymaps;
// - their node views;
// - the keys they answer (`keys`), after the view's own and before the editor's keymaps;
// - sizes for the layout: the height of a block atom, the width of an inline one, by node type,
//   and a word before each layout (`begin`);
// - room for what a text block starts with that is not its text (`lead`): a heading's number;
// - roles for the layout: a block that is not set as its type says (printed nothing, a box of
//   its own height, text in a style of its own), by node, whatever its type (`role`);
// - a word once the editor has the file's text (`start`), and after every transaction (`applied`);
// - whether the galley is shown as it is laid out (`asLaidOut`): the layout's own answers about
//   places (a press beside the text, the keys that move by lines) are then off;
// - where what they draw of a block is not as the latest build drew it (`unlike`), and whether
//   what they take from the builds has caught up with one (`caughtUp`): the status (honest.ts);
// - their teardown, run after the editor's, in the list's order.
//
// A feature never edits view.ts: it says what it needs through this file's `FeatureEnv`, and
// declares its own options on `PagesOptions` from its own module (see features/styles.ts).
import type { Bridge } from '@paperweave/bridge';
import type { Note, NotePart, NoteRules } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Plugin, Transaction } from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import type { EditorView, NodeViewConstructor } from '@tiptap/pm/view';
import type { Rect } from './crops';
import type { AtomSaid } from './erase';
import type { DrawingPins } from './history-pins';
import type { KeyLayout } from './keys';
import type { Line } from './lines';
import type { CitationBlock } from './printed';
import type { Pin, Proved } from './settle';
import type { Frame } from './sheets';
import type { PagesOptions, PagesSource } from './view';

/** What the view gives a feature as it mounts. */
export type FeatureEnv = {
  /** The view's root: the galley, its sheets and any hidden copies that measure go in it. */
  root: HTMLElement;
  source: PagesSource;
  opts: PagesOptions;
  frame: Frame;
  bridge: Bridge;
  /** A person who may change the paper. */
  editable(): boolean;
  /** The editor: there from `start` on (plugins and node views are given it by the editor). */
  view(): EditorView;
  /**
   * The width of one line of LaTeX as an atom shows it (the galley's monospaced face). Not to
   * be asked while mounting: the faces are read once every feature has mounted.
   */
  sourceWidth(text: string): number;
  /** Rows of a block atom's LaTeX as the style sheet sets it. */
  sourceRows(node: PMNode): number;
  /**
   * The face a text block of a tag (`p`, `li`, `h2` to `h6`) is set in, as the layout measures
   * it: the width of a string in it, and its size, in CSS pixels. Not to be asked while mounting.
   */
  face(tag: string): { width(text: string): number; size: number };
  /** Changes when the faces do: every size measured before is stale. */
  version(): number;
  /** When a key was last pressed in the text. */
  lastKey(): number;
  /** Text blocks pinned to TeX's lines by a build (settle.ts): the layout sets them so. */
  pins: WeakMap<PMNode, Pin>;
  /**
   * Blocks as a settled build saw them (CORE, settle.ts): text blocks the build's map has,
   * headings confirmed for that build, and displays and pictures from when it settled. Pinned
   * blocks are drawn where the build drew them up to the first block that is not one of these,
   * and again from a page that starts where the build's did (DESIGN 4.2, "Vertical glue";
   * packages/layout/src/settled.ts).
   */
  built: WeakSet<PMNode>;
  /** Use previously proved positions to draw a restored document while its build catches up. */
  drawHistory(pins?: DrawingPins): void;
  historyCrop(node: PMNode, rect: Rect): Pick<Rect, 'page' | 'x' | 'y'> | undefined;
  /** Record the lines proved by this build. True when carried counts in the layout expired. */
  setBuiltLines(build: string, proved: readonly Proved<PMNode>[]): boolean;
  /** The layout as it is now, by blocks and rows (keys.ts says what each answers). */
  layout: Omit<KeyLayout, 'frame'> & {
    /** How block `b` is placed, for the status (honest.ts). */
    placed(b: number): Placed;
    /** Some block is laid out on an estimate still (far.ts): the layout is not final. */
    rough(): boolean;
    /**
     * The notes at the foot of slice `k` (P15c: the paginator's `feet`), and where its text is on
     * the sheets: the top of the slice and the bottom of its last row, from the first sheet's top
     * (the same when it has no row). Null past the last slice.
     */
    foot(k: number): { feet: readonly NotePart[]; top: number; bottom: number } | null;
  };
  /** The features' word on a block (`MountedFeature.unlike`): the first that has one, or null. */
  unlike(node: PMNode): string | null;
  /**
   * How the atom at `pos` is named, and whether a key may select or delete it
   * (`MountedFeature.atom`): the first feature's word, else its LaTeX (erase.ts).
   */
  atomSaid(node: PMNode, pos: number): AtomSaid;
  /** Whether every feature has caught up with a build (`MountedFeature.caughtUp`). */
  caughtUp(build: string): boolean;
  /** The first feature that has not caught up with a build, by name; null when none (status). */
  behind(build: string): string | null;
  /** Forget a text block's lines: the next layout breaks it again. */
  forget(node: PMNode): void;
  /**
   * Lay out again: `rebreak` after a size changed (text blocks forgotten are broken again),
   * `settle` after the pins changed.
   */
  relayout(why: 'rebreak' | 'settle', before?: () => void): void;
  /**
   * A field of the text's own (a formula's LaTeX) was left for somewhere outside the text, and
   * is closed now: the toolbar's tools act just after the construct that ends at `pos`, unless
   * the text has the keyboard again (G1-F25, tools.ts).
   */
  toolsAfter(pos: number): void;
};

/** How a block of the layout is placed: what the status reads of it (honest.ts). */
export type Placed = {
  node: PMNode;
  /** A paragraph or a list: what a build's line map has. */
  text: boolean;
  /** Its text blocks are all on TeX's line ends: a build's pin, or a split citation's proof. */
  pinned: boolean;
  /** A text block of it has a pin whose lines are too wide for the face drawn (G1-F18). */
  wide?: boolean;
  /** A line of it is drawn with word spaces below the least (lines.ts `MIN_SPACE`, G1-F27). */
  squeezed?: boolean;
  /** The build indented its first line and the page draws it flush (G1-F27). */
  unindented?: boolean;
  /**
   * Its text blocks (a paragraph is one, a list one per item): the rows each is set on, whether
   * they are a build's pinned lines, and whether one of those is wider than its room as drawn
   * and wraps onto a row more (G1-INV: the status holds each against what the build proves).
   */
  parts: readonly { node: PMNode; rows: number; pinned: boolean; over: boolean }[];
  /** Whether a formula of it is open in its field now (asked of the screen: only where it matters). */
  open(): boolean;
  /** Its rows are where the build set them (the paginator's `Place.fixed`). */
  fixed: boolean;
  /** The build said where it goes (`Block.at`): a box's place too (a picture, G1-F8). */
  anchored: boolean;
  /** Where the build set each of its rows (null: none; a row it did not prove), for the status
   * to say on which page the PDF has it and how far from there it is drawn (G1-F22). */
  built: readonly ({ slice: number; top: number } | null)[] | null;
  /** The build set it out of reading order, and it is drawn there (a float; `Place.apart`). */
  apart: boolean;
  /** It is not as the settled build saw it: edited, or new. */
  changed: boolean;
  /** How a feature has it set, where not as its type says (`BlockRole`). */
  role?: BlockRole['kind'];
  /** Its rows, and a row's height (a box's whole height; 0: it takes no room). */
  rows: number;
  lh: number;
};

/**
 * How a text block is set where it is not the body's: the font it is measured in (a tag the view
 * reads from a copy of the galley: see `FONT_PROBES` in view.ts), its line height, how far it is
 * set in from each side and the indent of its paragraphs. In CSS pixels.
 */
export type TextStyle = {
  tag: string;
  lineH: number;
  left: number;
  right: number;
  indent: number;
};

/**
 * What the layout does with a block that is not as its type says (CORE: this is the one way a
 * feature changes how a block is laid out, beyond the size of an atom):
 *
 * - `unprinted`: TeX prints nothing for it (the preamble, a `\label`, a comment). It takes no row
 *   and no glue, and does not stand between the blocks around it. It stays in the document.
 * - `box`: a box of this height, drawn by the feature (the abstract's heading), set where the build
 *   put it if it says (`at`).
 * - `text`: a paragraph set in a style of its own (the abstract's text).
 */
export type BlockRole =
  | { kind: 'unprinted' }
  | {
      kind: 'box';
      height: number;
      /** The feature paints at this height even where the layout would squeeze a box. */
      preserveHeight?: boolean;
      /** It draws nothing: its height is room in the live flow only (layout `Block.blank`). */
      blank?: boolean;
      /** Columns of a page occupied by a single picture. */
      span?: number;
      /** A LaTeX float (a figure or a table): a build may set it out of reading order. */
      float?: boolean;
      /**
       * Where the build put its top left corner (a picture of the PDF, G1-F8): its page and PDF
       * points from that page's top left. While the block is as the build saw it, the layout sets
       * it there, as a pinned line is set at its baseline, so it takes the room the PDF gave it.
       */
      at?: { page: number; x: number; y: number };
      /** Open for editing, taller than the build's picture (layout `Block.open`). */
      open?: boolean;
    }
  | { kind: 'text'; style: TextStyle };

/** The sizes a feature gives the layout, by node type: in CSS pixels. */
export type FeatureLayout = {
  /** Before layout. Map positions from the live view into the document being laid out. */
  begin?(doc: PMNode, mapping?: Mapping): void;
  /**
   * Room taken at the start of a heading's first line by something drawn there that is not its
   * text (CORE: a heading's number, which a widget draws): the line is broken as if the first
   * line were this much narrower. CSS pixels; the sum over the features is taken. Asked after
   * `begin`, for every heading laid out, and again whenever the layout is.
   */
  lead?(node: PMNode): number;
  /** The widget's actual leading text, for measuring its ink in the block's unmarked face. */
  leadText?(node: PMNode): string | null;
  /**
   * How a block of the document being laid out is set, when it is not as its type says. The
   * first feature (in the list's order) that answers is taken. Asked after `begin`.
   */
  role?(node: PMNode): BlockRole | undefined;
  /**
   * Room at the foot of slices that something drawn there takes (a footnote's text, G1-F8), by
   * slice, in pixels: the text is not laid out in it. The most any feature asks is taken.
   */
  footRoom?(): ReadonlyMap<number, number>;
  /**
   * A footnote's note set at the foot of the page by the paginator (P15c), for an inline atom that
   * is the mark of one: how many lines its text has, and where the build set each, where it proved
   * them. Null for an atom that is no such mark (its note is then drawn otherwise).
   * Asked of every inline atom of every text block at every layout: answered from a cache.
   */
  note?(atom: PMNode): Omit<Note, 'row'> | null;
  /** How the notes are set at the foot (`Rules.notes`): the first feature that says. */
  noteRules?(): NoteRules | undefined;
  /**
   * Room, in pixels, that something drawn just after a block takes before the next block (a
   * callout under the paragraph its formula is in, G1-F19): the blocks below move down by it.
   */
  glueAfter?(node: PMNode): number;
  /** A block atom's height (a column's at most is taken). */
  blockHeight?: Record<string, (node: PMNode) => number>;
  /**
   * Whether a paragraph after a display is a paragraph of its own, which TeX indents (a blank line
   * or `\par` between them in the source, G1-F27), and not the display's sentence going on, which
   * it sets flush. Asked after `begin`, of a paragraph whose block before is a display; true from
   * any feature makes it indented.
   */
  newParagraph?(node: PMNode): boolean;
  /**
   * An inline atom's width. `size`: the size of the text block it is in over the body's (the
   * abstract's is smaller): an atom drawn in its block's size is that much narrower or wider than
   * at the body's (G1-F18); one drawn at a size of its own (its LaTeX, an open field) is not.
   * `available` is the width of the text block when laying it out.
   */
  inlineWidth?: Record<string, (node: PMNode, size?: number, available?: number) => number>;
  /**
   * An inline atom's width, for some of the nodes of a type another feature sizes the rest of
   * (CORE, as `sharedNodeViews` is for drawing): undefined for a node it does not size. The
   * features are asked in the list's order, then the one that owns the type, which must exist.
   */
  sharedInlineWidth?: Record<
    string,
    (node: PMNode, size?: number, available?: number) => number | undefined
  >;
  citationBlock?(node: PMNode): CitationBlock | undefined;
};

/** A node view for some of the nodes of a type: undefined for the others. */
export type SharedNodeView = (
  ...args: Parameters<NodeViewConstructor>
) => ReturnType<NodeViewConstructor> | undefined;

/** A feature as mounted in one view: its parts, each optional. */
export type MountedFeature = {
  plugins?: Plugin[];
  nodeViews?: Record<string, NodeViewConstructor>;
  /**
   * Node views for some of the nodes of a type another feature draws the rest of (CORE): the
   * constructor returns undefined for a node it does not draw, and the next feature in the list,
   * then the one that owns the type, is asked.
   */
  sharedNodeViews?: Record<string, SharedNodeView>;
  layout?: FeatureLayout;
  /**
   * Keys the feature answers, from the layout: `down` takes a key (true: taken); `moves` says
   * whether it may move the caret, before which the editor's selection is made the screen's.
   */
  keys?: {
    moves?(event: KeyboardEvent): boolean;
    /** `laidOut`: the galley is shown as it is laid out (`asLaidOut`), not on sheets. */
    down(view: EditorView, event: KeyboardEvent, laidOut: boolean): boolean;
  };
  /** The editor is made and has the file's text. */
  start?(view: EditorView): void;
  /** A transaction the editor has taken (the bridge has heard of it first). */
  applied?(tr: Transaction): void;
  /**
   * The galley is shown as it is laid out, not moved onto sheets: the browser's own answers about
   * places hold, and the layout's are off.
   */
  asLaidOut?(): boolean;
  /**
   * Where what the feature draws of a block is not as the latest build drew it (CORE, G1-F7: the
   * status never says "Matches the PDF" over it): a short phrase ("a theorem is not drawn in Pages
   * yet"), or null. Asked of every block of the layout once the page is settled on a build that
   * read the text as it is now. `width`: only where something is drawn wider or narrower than the
   * PDF set it, as the layout asks before it lets a line run past the column (view.ts).
   */
  unlike?(node: PMNode, width?: boolean): string | null;
  /**
   * An atom the feature draws, as Backspace and Delete say it before they delete it (erase.ts):
   * its name, and whether the page shows nothing of it, or it is more than the one block.
   * Undefined for an atom that is not the feature's.
   */
  atom?(node: PMNode, pos: number): AtomSaid | undefined;
  /**
   * Whether what the feature takes from the builds (pictures, printed text) has caught up with
   * `build`: until every feature has, the status says the build is still on its way.
   */
  caughtUp?(build: string): boolean;
  destroy?(): void;
};

export type PagesFeature = {
  /** For errors, and for the reader. */
  readonly name: string;
  /**
   * Mount the feature in one view: called in features.ts order, once the bridge exists and
   * before the galley's faces are read (so a feature that changes the look does so here), and
   * before the editor is made.
   */
  mount(env: FeatureEnv): MountedFeature;
};

/** The features' parts, put together as the view uses them. */
export type Parts = {
  plugins: Plugin[];
  nodeViews: Record<string, NodeViewConstructor>;
  begin: ((doc: PMNode, mapping?: Mapping) => void)[];
  role: ((node: PMNode) => BlockRole | undefined)[];
  lead: ((node: PMNode) => number)[];
  leadText: ((node: PMNode) => string | null)[];
  footRoom: (() => ReadonlyMap<number, number>)[];
  note: ((atom: PMNode) => Omit<Note, 'row'> | null)[];
  noteRules: (() => NoteRules | undefined)[];
  glueAfter: ((node: PMNode) => number)[];
  newParagraph: ((node: PMNode) => boolean)[];
  blockHeight: Map<string, (node: PMNode) => number>;
  inlineWidth: Map<string, NonNullable<FeatureLayout['inlineWidth']>[string]>;
  citationBlock: NonNullable<FeatureLayout['citationBlock']>[];
  moves: ((event: KeyboardEvent) => boolean)[];
  keyDown: ((view: EditorView, event: KeyboardEvent, laidOut: boolean) => boolean)[];
  start: ((view: EditorView) => void)[];
  applied: ((tr: Transaction) => void)[];
  asLaidOut: (() => boolean)[];
  unlike: ((node: PMNode, width?: boolean) => string | null)[];
  atom: ((node: PMNode, pos: number) => AtomSaid | undefined)[];
  caughtUp: { name: string; up: (build: string) => boolean }[];
  destroy: (() => void)[];
};

/**
 * Mount `features` in order and put their parts together. Two features that answer for the same
 * node type (a node view or a size) are a mistake in the list, and said so at once.
 */
export function mountFeatures(features: readonly PagesFeature[], env: FeatureEnv): Parts {
  const parts: Parts = {
    plugins: [],
    nodeViews: {},
    begin: [],
    role: [],
    lead: [],
    leadText: [],
    footRoom: [],
    note: [],
    noteRules: [],
    glueAfter: [],
    newParagraph: [],
    blockHeight: new Map(),
    inlineWidth: new Map(),
    citationBlock: [],
    moves: [],
    keyDown: [],
    start: [],
    applied: [],
    asLaidOut: [],
    unlike: [],
    atom: [],
    caughtUp: [],
    destroy: [],
  };
  const owner = new Map<string, string>();
  const shared = new Map<string, SharedNodeView[]>();
  const sharedWidth = new Map<string, NonNullable<FeatureLayout['sharedInlineWidth']>[string][]>();
  const claim = (what: string, type: string, name: string) => {
    const had = owner.get(`${what}|${type}`);
    if (had) throw new Error(`Pages features ${had} and ${name} both give the ${what} of ${type}`);
    owner.set(`${what}|${type}`, name);
  };
  for (const feature of features) {
    const m = feature.mount(env);
    const { name } = feature;
    if (m.plugins) parts.plugins.push(...m.plugins);
    for (const [type, make] of Object.entries(m.nodeViews ?? {})) {
      claim('node view', type, name);
      parts.nodeViews[type] = make;
    }
    for (const [type, make] of Object.entries(m.sharedNodeViews ?? {}))
      shared.set(type, [...(shared.get(type) ?? []), make]);
    if (m.layout?.begin) parts.begin.push(m.layout.begin);
    if (m.layout?.role) parts.role.push(m.layout.role);
    if (m.layout?.lead) parts.lead.push(m.layout.lead);
    if (m.layout?.leadText) parts.leadText.push(m.layout.leadText);
    if (m.layout?.footRoom) parts.footRoom.push(m.layout.footRoom);
    if (m.layout?.note) parts.note.push(m.layout.note);
    if (m.layout?.noteRules) parts.noteRules.push(m.layout.noteRules);
    if (m.layout?.glueAfter) parts.glueAfter.push(m.layout.glueAfter);
    if (m.layout?.newParagraph) parts.newParagraph.push(m.layout.newParagraph);
    for (const [type, size] of Object.entries(m.layout?.blockHeight ?? {})) {
      claim('height', type, name);
      parts.blockHeight.set(type, size);
    }
    for (const [type, size] of Object.entries(m.layout?.inlineWidth ?? {})) {
      claim('width', type, name);
      parts.inlineWidth.set(type, size);
    }
    for (const [type, size] of Object.entries(m.layout?.sharedInlineWidth ?? {}))
      sharedWidth.set(type, [...(sharedWidth.get(type) ?? []), size]);
    if (m.layout?.citationBlock) parts.citationBlock.push(m.layout.citationBlock);
    if (m.keys?.moves) parts.moves.push(m.keys.moves);
    if (m.keys) parts.keyDown.push(m.keys.down);
    if (m.start) parts.start.push(m.start);
    if (m.applied) parts.applied.push(m.applied);
    if (m.asLaidOut) parts.asLaidOut.push(m.asLaidOut);
    if (m.unlike) parts.unlike.push(m.unlike);
    if (m.atom) parts.atom.push(m.atom);
    if (m.caughtUp) parts.caughtUp.push({ name, up: m.caughtUp });
    if (m.destroy) parts.destroy.push(m.destroy);
  }
  // A type some features draw only some of: they are asked in the list's order, then the owner.
  for (const [type, makes] of shared) {
    const owned = parts.nodeViews[type];
    parts.nodeViews[type] = (node, view, getPos, deco, inner) => {
      for (const make of makes) {
        const nv = make(node, view, getPos, deco, inner);
        if (nv) return nv;
      }
      // The editor's own drawing stands where nobody draws it (a node view that is undefined).
      return owned?.(node, view, getPos, deco, inner) as ReturnType<NodeViewConstructor>;
    };
  }
  // A width some features give only for some nodes of a type: they are asked in the list's order,
  // then the owner of the type (a type nobody owns has no width to fall back to: a mistake).
  for (const [type, sizes] of sharedWidth) {
    const owned = parts.inlineWidth.get(type);
    if (!owned) throw new Error(`Pages feature gives some widths of ${type}, which nobody owns`);
    parts.inlineWidth.set(type, (node, scale, available) => {
      for (const size of sizes) {
        const n = size(node, scale, available);
        if (n !== undefined) return n;
      }
      return owned(node, scale, available);
    });
  }
  return parts;
}

/** Room at the foot of each slice that the features' drawings take: the most any asks. */
export function footRoomOf(parts: Pick<Parts, 'footRoom'>): Map<number, number> {
  const out = new Map<number, number>();
  for (const room of parts.footRoom)
    for (const [slice, px] of room()) out.set(slice, Math.max(out.get(slice) ?? 0, px));
  return out;
}

/** How the notes are set at the foot of the page (P15c): the first feature's word, if any. */
export function noteRulesOf(parts: Pick<Parts, 'noteRules'>): NoteRules | undefined {
  for (const rules of parts.noteRules) {
    const r = rules();
    if (r) return r;
  }
  return undefined;
}

/**
 * The notes of a text block's parts (a paragraph is one part, a list one per item), in the order
 * of their marks: each on the row its mark's line is (P15c). Undefined where it has none.
 */
export function notesOf(
  parts: Pick<Parts, 'note'>,
  of: readonly { node: PMNode; lines: readonly Line[]; row: number }[],
): Note[] | undefined {
  if (!parts.note.length) return undefined;
  let out: Note[] | undefined;
  for (const part of of) {
    // Not a block without an inline atom, nor one without a footnote in it: no walk of its text.
    if (part.node.childCount < 2 && !part.node.firstChild?.isAtom) continue;
    part.node.forEach((child, offset) => {
      if (!child.isInline || !child.isAtom) return;
      let said: Omit<Note, 'row'> | null = null;
      for (const note of parts.note) if ((said = note(child))) break;
      if (!said) return;
      let li = part.lines.findIndex((l) => offset < l.to);
      if (li < 0) li = part.lines.length - 1;
      (out ??= []).push({ ...said, row: part.row + Math.max(0, li) });
    });
  }
  return out;
}

/** Whether two blocks' notes are the same: the paginator knows a block by its object. */
export const sameNotes = (a: readonly Note[] | undefined, b: readonly Note[] | undefined) =>
  a === b ||
  (!!a &&
    !!b &&
    a.length === b.length &&
    a.every(
      (n, i) =>
        n.row === b[i].row &&
        n.lines === b[i].lines &&
        (n.slices ?? []).join() === (b[i].slices ?? []).join() &&
        (n.baselines ?? []).join() === (b[i].baselines ?? []).join(),
    ));

/** Room a heading's first line gives to what is drawn before its text: the features' sum. */
export function leadOf(parts: Pick<Parts, 'lead'>, node: PMNode): number {
  let room = 0;
  for (const lead of parts.lead) room += lead(node);
  return room;
}

/** The text drawn before a heading's title. */
export function leadTextOf(parts: Pick<Parts, 'leadText'>, node: PMNode): string | null {
  for (const leadText of parts.leadText) {
    const text = leadText(node);
    if (text) return text;
  }
  return null;
}

/** The room features take just after a block, before the next one (`glueAfter`). */
export function glueAfterOf(parts: Pick<Parts, 'glueAfter'>, node: PMNode): number {
  let room = 0;
  for (const after of parts.glueAfter) room += after(node);
  return room;
}

/** The role of a block: the first feature's answer, or undefined for a block as its type says. */
export function roleOf(parts: Pick<Parts, 'role'>, node: PMNode): BlockRole | undefined {
  for (const role of parts.role) {
    const r = role(node);
    if (r) return r;
  }
  return undefined;
}
