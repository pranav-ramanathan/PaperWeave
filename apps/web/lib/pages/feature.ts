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
// - a word once the editor has the file's text (`start`), and after every transaction (`applied`);
// - whether the galley is shown as it is laid out (`asLaidOut`): the layout's own answers about
//   places (a press beside the text, the keys that move by lines) are then off;
// - their teardown, run after the editor's, in the list's order.
//
// A feature never edits view.ts: it says what it needs through this file's `FeatureEnv`, and
// declares its own options on `PagesOptions` from its own module (see features/styles.ts).
import type { Bridge } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Plugin, Transaction } from '@tiptap/pm/state';
import type { EditorView, NodeViewConstructor } from '@tiptap/pm/view';
import type { KeyLayout } from './keys';
import type { Pin } from './settle';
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
  /** Changes when the faces do: every size measured before is stale. */
  version(): number;
  /** When a key was last pressed in the text. */
  lastKey(): number;
  /** Text blocks pinned to TeX's lines by a build (settle.ts): the layout sets them so. */
  pins: WeakMap<PMNode, Pin>;
  /** The layout as it is now, by blocks and rows (keys.ts says what each answers). */
  layout: Omit<KeyLayout, 'frame'>;
  /** Forget a text block's lines: the next layout breaks it again. */
  forget(node: PMNode): void;
  /**
   * Lay out again: `rebreak` after a size changed (text blocks forgotten are broken again),
   * `settle` after the pins changed.
   */
  relayout(why: 'rebreak' | 'settle'): void;
};

/** The sizes a feature gives the layout, by node type: in CSS pixels. */
export type FeatureLayout = {
  /** Before each layout of the document. */
  begin?(doc: PMNode): void;
  /** A block atom's height (a column's at most is taken). */
  blockHeight?: Record<string, (node: PMNode) => number>;
  /** An inline atom's width. */
  inlineWidth?: Record<string, (node: PMNode) => number>;
};

/** A feature as mounted in one view: its parts, each optional. */
export type MountedFeature = {
  plugins?: Plugin[];
  nodeViews?: Record<string, NodeViewConstructor>;
  layout?: FeatureLayout;
  /**
   * Keys the feature answers, from the layout: `down` takes a key (true: taken); `moves` says
   * whether it may move the caret, before which the editor's selection is made the screen's.
   */
  keys?: {
    moves?(event: KeyboardEvent): boolean;
    down(view: EditorView, event: KeyboardEvent): boolean;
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
  begin: ((doc: PMNode) => void)[];
  blockHeight: Map<string, (node: PMNode) => number>;
  inlineWidth: Map<string, (node: PMNode) => number>;
  moves: ((event: KeyboardEvent) => boolean)[];
  keyDown: ((view: EditorView, event: KeyboardEvent) => boolean)[];
  start: ((view: EditorView) => void)[];
  applied: ((tr: Transaction) => void)[];
  asLaidOut: (() => boolean)[];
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
    blockHeight: new Map(),
    inlineWidth: new Map(),
    moves: [],
    keyDown: [],
    start: [],
    applied: [],
    asLaidOut: [],
    destroy: [],
  };
  const owner = new Map<string, string>();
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
    if (m.layout?.begin) parts.begin.push(m.layout.begin);
    for (const [type, size] of Object.entries(m.layout?.blockHeight ?? {})) {
      claim('height', type, name);
      parts.blockHeight.set(type, size);
    }
    for (const [type, size] of Object.entries(m.layout?.inlineWidth ?? {})) {
      claim('width', type, name);
      parts.inlineWidth.set(type, size);
    }
    if (m.keys?.moves) parts.moves.push(m.keys.moves);
    if (m.keys) parts.keyDown.push(m.keys.down);
    if (m.start) parts.start.push(m.start);
    if (m.applied) parts.applied.push(m.applied);
    if (m.asLaidOut) parts.asLaidOut.push(m.asLaidOut);
    if (m.destroy) parts.destroy.push(m.destroy);
  }
  return parts;
}
