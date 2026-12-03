// The page's side of the layout worker (DESIGN 4.2, "Where the work runs"):
//
//  - `update` is called with the document's blocks after every change. The caret's paragraph is
//    broken here, now, in the keystroke's task, and its lines are returned for the view to draw
//    in the same frame. Then the worker is asked for the rest.
//  - One request is in flight at a time. Changes that come while the worker runs are folded
//    into one request, sent when it answers, so the worker never falls behind a fast typist.
//  - An answer made from an older text than the document's is dropped (the model's versions,
//    `packages/layout/src/cache.ts`).
//  - A taken answer is applied in idle slices, a few pages at a time, nearest the viewport
//    first; each slice checks again that the answer is still for the current text, and stops if
//    not. `flush(page)` applies a page at once, for a page scrolled to before its turn.
//
// What "apply" means is the view's (`apply` below: move the page's slice, redraw the line ends
// of the blocks on it). This file only decides what and when.
//
// The worker is loaded the way Next bundles one, `new Worker(new URL(...), { type: 'module' })`:
// a script of the app's own origin, which the page's policy allows (`worker-src 'self' blob:`
// in `proxy.ts`).
import type { BreakResult } from '../../../../packages/layout/src/breaker.ts';
import {
  type BlockInput,
  type Edit,
  type LayoutReply,
  type LayoutSetup,
  LayoutModel,
  pageSignature,
  pagesToApply,
  type ShownLines,
  type ToWorker,
} from '../../../../packages/layout/src/cache.ts';

/** The part of `Worker` that is used, so a test can stand in for it. */
export type WorkerLike = {
  postMessage(message: ToWorker): void;
  terminate(): void;
  onmessage: ((event: { data: LayoutReply }) => void) | null;
  onerror: ((event: unknown) => void) | null;
};

export type Deadline = { timeRemaining(): number; readonly didTimeout: boolean };
/** Runs `work` when the page is idle; returns a function that cancels it. */
export type Idle = (work: (deadline: Deadline) => void) => () => void;

/** Idle callbacks where the browser has them (not Safari), else a task with an 8 ms budget.
 * A timeout makes sure the pages are drawn within a few frames even on a busy page. */
export const browserIdle: Idle = (work) => {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(work, { timeout: 100 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(() => {
    const end = performance.now() + 8;
    work({ didTimeout: false, timeRemaining: () => Math.max(0, end - performance.now()) });
  }, 0);
  return () => clearTimeout(id);
};

export function startLayoutWorker(): WorkerLike {
  return new Worker(new URL('./layout.worker.ts', import.meta.url), {
    type: 'module',
    name: 'layout',
  }) as unknown as WorkerLike;
}

/** Pages of an answer to draw now. `pages` are indices into `layout.slices`; the document has
 * `pageCount` pages (sheets beyond it are gone). */
export type ApplyChunk = {
  version: number;
  pages: number[];
  pageCount: number;
  layout: LayoutReply;
};

export type LayoutClientOptions = {
  setup: LayoutSetup;
  /** Draw these pages. Called only with an answer for the document as it is. */
  apply: (chunk: ApplyChunk) => void;
  /** The page in view, drawn first. */
  near?: () => number;
  worker?: () => WorkerLike;
  idle?: Idle;
};

/** Pages drawn per step of an idle slice, between looks at the time left. */
const PAGES_PER_STEP = 2;
/** A worker that fails this many times is not started again. */
const RESTARTS = 3;

export class LayoutClient {
  private readonly model: LayoutModel;
  private readonly opts: LayoutClientOptions;
  private readonly idle: Idle;
  private setupNow: LayoutSetup;
  private worker: WorkerLike | null = null;
  private restarts = 0;
  /** A request is in flight; `pending`: the document changed since it was made. */
  private busy = false;
  private pending = false;
  /** Signature of each page as it was last drawn. */
  private shown: string[] = [];
  /** The answer being applied and its pages still to draw, nearest the viewport first. */
  private queue: { reply: LayoutReply; pages: number[] } | null = null;
  private cancelIdle: (() => void) | null = null;

  constructor(opts: LayoutClientOptions) {
    this.opts = opts;
    this.idle = opts.idle ?? browserIdle;
    this.setupNow = opts.setup;
    this.model = new LayoutModel(opts.setup);
    this.start();
  }

  /** The document's version: answers for any other are not applied. */
  get version() {
    return this.model.version;
  }

  /**
   * The document changed. With `edit`, the caret's paragraph is broken now and its lines are
   * returned, to draw in this frame; the rest goes to the worker.
   */
  update(blocks: readonly BlockInput[], edit?: Edit): BreakResult | undefined {
    const lines = this.model.update(blocks, edit);
    this.send();
    return lines;
  }

  /** A new look: everything is laid out again under it. */
  setup(setup: LayoutSetup) {
    this.setupNow = setup;
    this.model.setup(setup);
    this.shown = [];
    this.worker?.postMessage({ type: 'setup', setup });
    this.send();
  }

  /** The lines to draw for a block, if known yet (offsets from `from`). */
  linesOf(id: string): ShownLines | undefined {
    return this.model.linesOf(id);
  }

  /** Draw `page` now if it is waiting (a page scrolled to before its turn); all waiting pages
   * if no page is given. */
  flush(page?: number) {
    const q = this.queue;
    if (!q || !this.model.current(q.reply.version)) return;
    let take: number[];
    if (page === undefined) take = q.pages.splice(0);
    else {
      const i = q.pages.indexOf(page);
      if (i < 0) return;
      take = q.pages.splice(i, 1);
    }
    this.draw(q.reply, take);
    if (q.pages.length === 0) {
      this.cancelIdle?.();
      this.cancelIdle = null;
      this.finish();
    }
  }

  dispose() {
    this.cancelIdle?.();
    this.cancelIdle = null;
    this.queue = null;
    this.worker?.terminate();
    this.worker = null;
  }

  // ---------------------------------------------------------------- the worker

  private start() {
    const w = (this.opts.worker ?? startLayoutWorker)();
    w.onmessage = (event) => this.receive(event.data);
    w.onerror = () => this.failed();
    w.postMessage({ type: 'setup', setup: this.setupNow });
    this.worker = w;
    this.busy = false;
  }

  private failed() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    if (this.restarts++ >= RESTARTS) return; // the pages stay as last drawn
    this.start();
    this.send();
  }

  private send() {
    if (!this.worker) return;
    if (this.busy) {
      this.pending = true;
      return;
    }
    this.busy = true;
    this.pending = false;
    this.worker.postMessage(this.model.request());
  }

  private receive(reply: LayoutReply) {
    this.busy = false;
    const dirty = this.model.accept(reply);
    if (dirty) {
      const pages = pagesToApply(this.shown, reply, dirty, this.opts.near?.() ?? 0);
      this.queue = { reply, pages };
      if (pages.length === 0) this.finish();
      else this.cancelIdle ??= this.idle((deadline) => this.slice(deadline));
    }
    if (this.pending) this.send();
  }

  // ---------------------------------------------------------------- applying

  private slice(deadline: Deadline) {
    this.cancelIdle = null;
    const q = this.queue;
    while (q && q.pages.length > 0) {
      // Checked before every step: `apply` itself may have led to an edit.
      if (!this.model.current(q.reply.version)) {
        this.queue = null;
        return;
      }
      this.draw(q.reply, q.pages.splice(0, PAGES_PER_STEP));
      if (deadline.didTimeout || deadline.timeRemaining() < 1) break;
    }
    if (!q || this.queue !== q) return;
    if (q.pages.length > 0) this.cancelIdle = this.idle((d) => this.slice(d));
    else this.finish();
  }

  private draw(reply: LayoutReply, pages: number[]) {
    const pageCount = reply.slices.length;
    this.opts.apply({ version: reply.version, pages, pageCount, layout: reply });
    if (this.shown.length > pageCount) this.shown.length = pageCount;
    for (const p of pages) this.shown[p] = pageSignature(reply, p);
  }

  private finish() {
    const q = this.queue;
    this.queue = null;
    // Pages gone from the end, with nothing else changed, still need telling.
    if (q && this.shown.length > q.reply.slices.length) this.draw(q.reply, []);
  }
}
