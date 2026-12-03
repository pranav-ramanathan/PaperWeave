// The layout cache and the protocol between the page and its layout worker (DESIGN 4.2, "Where
// the work runs"). Pure: no DOM, no Worker, no timers, so both sides run in a test and a bench.
// `apps/web/lib/pages/layout-client.ts` and `layout.worker.ts` are the thin browser glue around
// what is here.
//
// The work is split three ways:
//
//  - The caret's paragraph is broken on the main thread, in the keystroke's own task, with the
//    lines above the caret's line frozen (`LayoutModel.update`). About a millisecond.
//  - Every other paragraph is broken, and the whole document paginated, in the worker
//    (`LayoutRunner.run`).
//  - The worker's answer is applied by the page in idle slices, page by page, nearest the
//    viewport first (`pagesToApply`; the slicing itself is in the client).
//
// Lines are cached per block, keyed by what decides them: the words, their fonts, where each
// word sits inside the block, and the first-line indent (`blockKey`). Not by where the block
// sits in the file, so an edit above a block does not make it break again: line ends are kept
// as offsets from the block's start. Everything else that decides lines (column width, TeX's
// parameters, the metrics, the patterns) is the same for every block of a setup, and a new
// setup starts a new cache.
//
// Versions. Each change of the document gets the next version number, on the main thread. A
// request to the worker carries the version it was made from, and so does the answer. An answer
// is taken only if its version is the document's version at the moment it arrives, and each idle
// slice checks again before it applies a page; anything made from an older text is dropped
// whole. Dropping is cheap: the lines the worker broke for it are still in the worker's cache,
// and the next request asks for them again.
//
// What crosses to the worker is small after the first request: a block whose lines the main
// thread already has goes as its key and its line count; only a block whose lines are unknown
// goes with its words.
import {
  type BreakParams,
  type BreakPolicy,
  type BreakResult,
  breakParagraph,
  breaksAtOffsets,
} from './breaker.ts';
import { createHyphenator, type Hyphenator, hyphenateEnglish } from './hyphenate.ts';
import { type ItemOptions, paragraphItems, type WordInput } from './items.ts';
import { type FontTable, type MetricsProvider, TableMetrics } from './metrics.ts';
import {
  type Block,
  type ColumnStart,
  type Pagination,
  type Place,
  type Rules,
  type Shape,
  paginate,
} from './paginate.ts';
import { exceptions as texExceptions, patterns as texPatterns } from './patterns/en-us.ts';
import type { Slice } from './types.ts';

// ---------------------------------------------------------------- Inputs

/** How a block sits in the galley: what the paginator reads besides its lines. Points. */
type Spacing = Pick<Block, 'lineHeight' | 'space' | 'stretch' | 'penalty'>;

/** A paragraph or a heading: words to break into lines. */
export type TextBlockInput = Spacing & {
  /** Who the block is across edits (the view's key for the node). */
  id: string;
  kind: 'text' | 'heading';
  /** Source offset where the block starts. Word offsets are source offsets too. */
  from: number;
  words: WordInput[];
  /** `\parindent` for this paragraph; 0 or absent for `\noindent` (and after a heading). */
  indent?: number;
};

/** A display, a table, a crop: a box of known height, never broken. */
export type BoxBlockInput = Spacing & { id: string; kind: 'box'; height: number };

/** A block of the document as the view hands it over. Treated as immutable: an edit makes a new
 * object, and an unchanged block is the same object from one version to the next. */
export type BlockInput = TextBlockInput | BoxBlockInput;

/** What every block of a paper is broken and paginated with. Serialisable: it goes to the worker. */
export type LayoutSettings = {
  /** Column width, TeX points (PDF points times 72.27 / 72). */
  width: number;
  policy?: BreakPolicy;
  params?: Partial<BreakParams>;
  /** Item options other than the metrics, the patterns and the indent (which is per block). */
  items?: Omit<ItemOptions, 'metrics' | 'hyphenate' | 'indent'>;
  rules: Rules;
  shape: Shape;
};

/** Everything needed to lay out a paper, on either thread. */
export type LayoutSetup = {
  /** The `.tfm` tables of the paper's fonts (pdfLaTeX). */
  fonts: FontTable[];
  /** The paper's own `\hyphenation` words; `false` for no automatic hyphenation at all. */
  hyphenation?: readonly string[] | false;
  settings: LayoutSettings;
};

// ---------------------------------------------------------------- The cache per block

// Separators that cannot occur in words or font names.
const RUN = '\u0001';
const WORD = '\u0002';
const keys = new WeakMap<TextBlockInput, string>();

/**
 * What decides a block's lines, as a string: equal keys, equal lines (under one setup). The
 * words' text and fonts, their offsets from the block's start, ties, and the indent. Remembered
 * per block object, so an unchanged block costs a lookup.
 */
export function blockKey(block: TextBlockInput): string {
  let key = keys.get(block);
  if (key !== undefined) return key;
  const parts: string[] = [String(block.indent ?? 0)];
  for (const w of block.words) {
    let s = '';
    for (const r of w.runs) s += `${r.text}${RUN}${r.font.name}${RUN}${r.font.size}${RUN}`;
    s += `${w.from === undefined ? '' : w.from - block.from},${w.to === undefined ? '' : w.to - block.from}`;
    if (w.tie) s += '~';
    parts.push(s);
  }
  key = parts.join(WORD);
  keys.set(block, key);
  return key;
}

/** The block's words with offsets from its start, so its lines are too. */
function relative(block: TextBlockInput): WordInput[] {
  if (block.from === 0) return block.words;
  return block.words.map((w) => ({
    ...w,
    ...(w.from === undefined ? {} : { from: w.from - block.from }),
    ...(w.to === undefined ? {} : { to: w.to - block.from }),
  }));
}

/** The hyphenator a setup asks for: TeX's English patterns plus the paper's own words. */
export function hyphenatorFor(setup: Pick<LayoutSetup, 'hyphenation'>): Hyphenator | undefined {
  const own = setup.hyphenation;
  if (own === false) return undefined;
  if (!own || own.length === 0) return hyphenateEnglish;
  return createHyphenator({ patterns: texPatterns, exceptions: texExceptions }, own);
}

/**
 * Lines per block key, for one setup. Lines carry `to` as an offset from the block's start; add
 * the block's `from` for a source offset.
 */
export class BreakCache {
  private readonly lines = new Map<string, BreakResult>();
  readonly settings: LayoutSettings;
  private readonly metrics: MetricsProvider;
  private readonly hyphenate: Hyphenator | undefined;

  constructor(settings: LayoutSettings, metrics: MetricsProvider, hyphenate?: Hyphenator) {
    this.settings = settings;
    this.metrics = metrics;
    this.hyphenate = hyphenate;
  }

  static from(setup: LayoutSetup): BreakCache {
    return new BreakCache(setup.settings, new TableMetrics(setup.fonts), hyphenatorFor(setup));
  }

  get size() {
    return this.lines.size;
  }

  get(key: string): BreakResult | undefined {
    return this.lines.get(key);
  }

  set(key: string, result: BreakResult) {
    this.lines.set(key, result);
  }

  /** The block's lines: from the cache, or broken now and kept. `fresh` says which. */
  lookup(block: TextBlockInput): { key: string; result: BreakResult; fresh: boolean } {
    const key = blockKey(block);
    const known = this.lines.get(key);
    if (known) return { key, result: known, fresh: false };
    const result = this.break(block);
    this.lines.set(key, result);
    return { key, result, fresh: true };
  }

  /** Break a block, keeping the lines that end at `frozenEnds` (offsets from the block's start)
   * as they are. Not cached: a frozen break is not the block's own. */
  break(block: TextBlockInput, frozenEnds: readonly number[] = []): BreakResult {
    const s = this.settings;
    const items = paragraphItems(relative(block), {
      ...s.items,
      metrics: this.metrics,
      ...(this.hyphenate ? { hyphenate: this.hyphenate } : {}),
      indent: block.indent ?? 0,
    });
    return breakParagraph(items, s.width, {
      ...(s.policy ? { policy: s.policy } : {}),
      ...(s.params ? { params: s.params } : {}),
      ...(frozenEnds.length ? { frozen: breaksAtOffsets(items, frozenEnds) } : {}),
    });
  }

  /** Forget every key not in `keep`. */
  retain(keep: ReadonlySet<string>) {
    for (const k of this.lines.keys()) if (!keep.has(k)) this.lines.delete(k);
  }
}

// ---------------------------------------------------------------- The protocol

/** A text block as it crosses to the worker: with its line count if the main thread knows its
 * lines, with its words if not. */
export type WireTextBlock = Spacing & {
  id: string;
  kind: 'text' | 'heading';
  key: string;
  lines?: number;
  from?: number;
  words?: WordInput[];
  indent?: number;
};
export type WireBlock = WireTextBlock | BoxBlockInput;

export type LayoutRequest = { type: 'layout'; version: number; blocks: WireBlock[] };
export type SetupMessage = { type: 'setup'; setup: LayoutSetup };
export type ToWorker = SetupMessage | LayoutRequest;

/** The worker's answer for one version: the pagination, and the lines of the blocks it was
 * asked to break, by key. */
export type LayoutReply = {
  type: 'layout';
  version: number;
  slices: Slice[];
  places: Place[];
  tops: number[];
  columns: ColumnStart[];
  broken: [key: string, result: BreakResult][];
  /** Time the worker spent, in milliseconds, and how much of the work was new. */
  stats: { ms: number; broken: number; fresh: number; reused: number };
};

const spacing = (b: Spacing): Spacing => ({
  ...(b.lineHeight === undefined ? {} : { lineHeight: b.lineHeight }),
  ...(b.space === undefined ? {} : { space: b.space }),
  ...(b.stretch === undefined ? {} : { stretch: b.stretch }),
  ...(b.penalty === undefined ? {} : { penalty: b.penalty }),
});

/** The worker's side: breaks what it is asked to, paginates from its previous answer. */
export class LayoutRunner {
  readonly cache: BreakCache;
  private prev: Pagination | undefined;
  private readonly now: () => number;

  constructor(setup: LayoutSetup, now: () => number = () => performance.now()) {
    this.cache = BreakCache.from(setup);
    this.now = now;
  }

  run(req: LayoutRequest): LayoutReply {
    const start = this.now();
    const s = this.cache.settings;
    const blocks: Block[] = [];
    const broken: [string, BreakResult][] = [];
    const keep = new Set<string>();
    for (const w of req.blocks) {
      if (w.kind === 'box') {
        blocks.push({ id: w.id, kind: 'box', height: w.height, ...spacing(w) });
        continue;
      }
      let lines = w.lines;
      if (lines === undefined) {
        if (!w.words) throw new Error(`layout: block ${w.id} has neither lines nor words`);
        keep.add(w.key);
        let result = this.cache.get(w.key);
        if (!result) {
          const block = { id: w.id, kind: w.kind, from: w.from ?? 0, words: w.words };
          result = this.cache.break(w.indent ? { ...block, indent: w.indent } : block);
          this.cache.set(w.key, result);
        }
        broken.push([w.key, result]);
        lines = result.lines.length;
      }
      blocks.push({ id: w.id, kind: w.kind, lines: Math.max(1, lines), ...spacing(w) });
    }
    // Keep only what this request asked for: a key the main thread knows is not asked again,
    // unless the answer is dropped, and then it is in this request.
    this.cache.retain(keep);
    const pag = paginate(blocks, s.rules, s.shape, this.prev);
    this.prev = pag;
    return {
      type: 'layout',
      version: req.version,
      slices: pag.slices,
      places: pag.places,
      tops: pag.tops,
      columns: pag.columns,
      broken,
      stats: {
        ms: this.now() - start,
        broken: broken.length,
        fresh: pag.stats.fresh,
        reused: pag.stats.reused,
      },
    };
  }
}

/** The worker's message handler: `layout.worker.ts` is this and `postMessage`. */
export function workerHandler(post: (reply: LayoutReply) => void) {
  let runner: LayoutRunner | null = null;
  return (msg: ToWorker) => {
    if (msg.type === 'setup') runner = new LayoutRunner(msg.setup);
    else if (runner) post(runner.run(msg));
    else throw new Error('layout: a request came before the setup');
  };
}

// ---------------------------------------------------------------- The main thread's side

/** Where the text changed: in block `id`, at source offset `at` of the new text (the start of
 * the change). The caret is there while typing. */
export type Edit = { id: string; at: number };

/** Lines of a block as the view draws them; `to`s are offsets from `from`. */
export type ShownLines = { from: number; result: BreakResult };

/**
 * The main thread's model: the document's version, the lines it knows, the caret's paragraph.
 * It decides which answers from the worker are taken.
 */
export class LayoutModel {
  private cache: BreakCache;
  private blocks: readonly BlockInput[] = [];
  private byId = new Map<string, BlockInput>();
  /** The caret's paragraph, broken here with frozen lines: not the block's own lines. */
  private typing: { id: string; key: string; result: BreakResult } | null = null;
  private v = 0;

  constructor(setup: LayoutSetup) {
    this.cache = BreakCache.from(setup);
  }

  /** The document's version: bumped by every `update` and `setup`. */
  get version() {
    return this.v;
  }

  get settings() {
    return this.cache.settings;
  }

  /** A new look (new fonts, width or rules): everything known so far is for the old one. */
  setup(setup: LayoutSetup) {
    this.cache = BreakCache.from(setup);
    this.typing = null;
    this.v++;
  }

  /**
   * The document changed. If `edit` is given, its paragraph is broken now, keeping the lines
   * above the edit's line where they were, and its lines are returned for the view to draw in
   * this same task. A paragraph the caret has just left is broken whole, also now.
   */
  update(blocks: readonly BlockInput[], edit?: Edit): BreakResult | undefined {
    this.v++;
    const before = this.byId;
    this.blocks = blocks;
    this.byId = new Map(blocks.map((b) => [b.id, b]));
    // Keep the cache to about the document's size.
    if (this.cache.size > 2 * blocks.length + 16)
      this.cache.retain(new Set(blocks.flatMap((b) => (b.kind === 'box' ? [] : [blockKey(b)]))));

    const left = this.typing && this.typing.id !== edit?.id ? this.typing.id : null;
    if (left) {
      this.typing = null;
      const b = this.byId.get(left);
      if (b && b.kind !== 'box') this.cache.lookup(b);
    }
    if (!edit) return undefined;
    const block = this.byId.get(edit.id);
    if (!block || block.kind === 'box') return undefined;
    const key = blockKey(block);
    // The lines the view showed for this block before the edit.
    const old = before.get(edit.id);
    const was = old && old.kind !== 'box' ? old : undefined;
    const shown =
      this.typing?.id === edit.id
        ? { from: was?.from ?? block.from, result: this.typing.result }
        : was && { from: was.from, result: this.cache.get(blockKey(was)) };
    // Lines that end before the change keep their ends (as offsets from the block's start,
    // which an edit inside the block does not move). Never the last line: text added after
    // it is on it, not below it.
    const at = edit.at - block.from;
    const frozen: number[] = [];
    if (shown?.result && shown.from === block.from)
      for (const l of shown.result.lines.slice(0, -1)) {
        if (l.to === undefined || l.to >= at) break;
        frozen.push(l.to);
      }
    const result = this.cache.break(block, frozen);
    this.typing = { id: edit.id, key, result };
    return result;
  }

  /** The lines to draw for a block, if known yet. */
  linesOf(id: string): ShownLines | undefined {
    const b = this.byId.get(id);
    if (!b || b.kind === 'box') return undefined;
    const key = blockKey(b);
    if (this.typing?.id === id && this.typing.key === key)
      return { from: b.from, result: this.typing.result };
    const result = this.cache.get(key);
    return result ? { from: b.from, result } : undefined;
  }

  /** The request for the current version. */
  request(): LayoutRequest {
    const blocks: WireBlock[] = this.blocks.map((b) => {
      if (b.kind === 'box') return b;
      const key = blockKey(b);
      const base = { id: b.id, kind: b.kind, key, ...spacing(b) };
      const known =
        this.typing?.id === b.id && this.typing.key === key
          ? this.typing.result
          : this.cache.get(key);
      if (known) return { ...base, lines: known.lines.length };
      return {
        ...base,
        from: b.from,
        words: b.words,
        ...(b.indent ? { indent: b.indent } : {}),
      };
    });
    return { type: 'layout', version: this.v, blocks };
  }

  /**
   * Take an answer, or not. Only an answer made from the current version is taken: an older
   * one, arriving late or out of order, is dropped whole. Returns the indices of the blocks
   * whose lines came with it (their pages must be drawn again), or null if dropped.
   */
  accept(reply: LayoutReply): number[] | null {
    if (reply.version !== this.v) return null;
    const fresh = new Set<string>();
    for (const [key, result] of reply.broken) {
      if (!this.cache.get(key)) fresh.add(key);
      this.cache.set(key, result);
    }
    const dirty: number[] = [];
    this.blocks.forEach((b, i) => {
      if (b.kind !== 'box' && fresh.has(blockKey(b))) dirty.push(i);
    });
    return dirty;
  }

  /** Whether `version` is still the document's: checked before each idle slice is applied. */
  current(version: number) {
    return version === this.v;
  }
}

// ---------------------------------------------------------------- Applying, page by page

/** What a page shows, as a string: its slice and the block and line it starts and ends at.
 * Two equal signatures need nothing redrawn but the lines of blocks that changed. */
export function pageSignature(layout: Pick<LayoutReply, 'slices' | 'columns'>, page: number) {
  const s = layout.slices[page];
  if (!s) return '';
  const c = layout.columns[page]!;
  const n = layout.columns[page + 1];
  return `${s.top},${s.bottom},${s.x},${s.y}|${c.block}:${c.line}|${n ? `${n.block}:${n.line}` : 'end'}`;
}

/**
 * The pages of `next` to draw, nearest page `near` first: those whose signature differs from
 * what is shown (`shown[i]`, the signature page `i` was last drawn with) and those holding a
 * block in `dirty`.
 */
export function pagesToApply(
  shown: readonly string[],
  next: Pick<LayoutReply, 'slices' | 'columns' | 'places'>,
  dirty: readonly number[],
  near = 0,
): number[] {
  const pages = new Set<number>();
  for (let i = 0; i < next.slices.length; i++)
    if (shown[i] !== pageSignature(next, i)) pages.add(i);
  for (const b of dirty) {
    const p = next.places[b];
    if (!p) continue;
    for (let k = 0; k <= p.splits.length; k++) pages.add(p.slice + k);
  }
  return [...pages].sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b);
}
