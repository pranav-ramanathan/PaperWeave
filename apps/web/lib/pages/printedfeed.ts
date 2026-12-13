// Pages: asking each build what it printed (P26). When the build pane hears a build with a PDF,
// this asks for its line map (the same answer the settler asks for: `/builds/<id>/lines`, 202
// while the worker is still making it), reads from the PDF the pages that hold a citation or a
// reference of a block the map proves, and hands over what the build printed for each command
// (printed.ts). Nothing is written, and nothing is asked of a build twice.
//
// A reference or other noncitation command keeps the print an earlier build gave it until a
// build has seen it. Citations use the latest accepted build's print, labels and citation forms.
// `runs` also says which commands the PDF set in a fixed-pitch face.
//
// CITE-AUX: the map carries the label the build's .aux gave each citation key (`cites`, made by
// the worker, apps/workers linemap.ts), so that a citation in a paragraph the map cannot prove
// is drawn as the build printed it too (printed.ts `printedReading`).
//
// PRINTED-INLINE: and `cite` says what any citation prints by the latest build's labels and the
// forms its PDF proved (printed.ts `citeTyper`): also one written since that build, which was its
// key, muted, until the next build had seen it.
import { CITES, type LineMap } from '@paperweave/latex';
import { pdfjsLoader } from './pdfdoc';
import type { Here } from './carry';
import { citationOf } from './nodes/macro';
import {
  type CitationBlock,
  type CiteTyper,
  type LabelledMap,
  type PageText,
  pagesNeeded,
  printedReading,
  type Run,
} from './printed';
import { againIn, type Heard, onBuilds, RETRY_MS } from './settle';

/** How the feed meets the world: the network, the PDF and the clock, given so tests can drive them. */
export type FeedDeps = {
  fetch(url: string): Promise<{ status: number; json(): Promise<unknown> }>;
  /** The text of these pages (1-based) of the PDF at `url`; the others are left out. */
  pages(url: string, wanted: ReadonlySet<number>): Promise<(PageText | undefined)[]>;
  later(fn: () => void, ms: number): () => void;
  now(): number;
};

/** pdf.js's text of some pages of a PDF, read in the browser. */
async function pdfPages(url: string, wanted: ReadonlySet<number>) {
  type Page = {
    view: number[];
    getTextContent(): Promise<{
      items: unknown[];
      styles?: Record<string, { fontFamily?: string } | undefined>;
    }>;
    cleanup?(): void;
  };
  const task = pdfjsLoader(url);
  try {
    const doc = (await task.promise) as unknown as { getPage(n: number): Promise<Page> };
    const out: (PageText | undefined)[] = [];
    for (const n of [...wanted].sort((a, b) => a - b)) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      out[n - 1] = {
        view: page.view,
        items: content.items.flatMap((i) => {
          const t = i as {
            str?: string;
            transform: number[];
            width: number;
            height: number;
            fontName?: string;
          };
          // pdf.js names a fixed-pitch font's family "monospace" (its fallback for the face).
          const mono = !!t.fontName && content.styles?.[t.fontName]?.fontFamily === 'monospace';
          return typeof t.str === 'string'
            ? [{ str: t.str, transform: t.transform, width: t.width, height: t.height, mono }]
            : [];
        }),
      };
      page.cleanup?.();
    }
    return out;
  } finally {
    await task.destroy();
  }
}

export const browserFeedDeps = (): FeedDeps => ({
  fetch: (url) => fetch(url),
  pages: pdfPages,
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
  now: () => performance.now(),
});

const valid = (m: unknown): m is LabelledMap => {
  const x = m as Partial<LineMap> | null;
  return !!x && x.v === 1 && Array.isArray(x.blocks);
};

export type PrintedFeed = {
  /** What the builds printed so far, by the LaTeX of the command. */
  get(): ReadonlyMap<string, string>;
  /** The same, with whether the PDF set each in a fixed-pitch face. */
  runs(): ReadonlyMap<string, Run>;
  /**
   * What a citation prints by the latest build's labels and forms where they say (printed.ts
   * `citeTyper`), whether or not a build has seen it; else undefined.
   */
  cite(src: string): string | undefined;
  block(node: unknown): CitationBlock | undefined;
  stop(): void;
};

/**
 * Listen to the builds the build pane hears. `here` gives the text blocks as they are now, `file`
 * the file the view shows, and `told` is called, with the build, each time what is printed was
 * brought up to date by one: also by a build that printed nothing the page can use, or nothing
 * new (`changed` is then false, and nothing need be drawn again).
 */
export function printedFeed(
  o: {
    here(): Here<unknown>[];
    file(): string | null;
    /** The file's LaTeX: its preamble says which citations may be drawn from the .aux. */
    paper?(): string;
    /** The paper's definitions, by name: a macro may stand for a citation command. */
    macros?(): Readonly<Record<string, string>> | undefined;
    /** Names the same macro reader recognized but left out of expansion. */
    opaqueMacros?(): ReadonlySet<string> | undefined;
    told(build: string, changed: boolean): void;
    /** Where the builds are heard from; the build pane's, unless a test says otherwise. */
    builds?: (tell: (h: Heard | null) => void) => () => void;
  },
  deps: FeedDeps = browserFeedDeps(),
): PrintedFeed {
  let printed = new Map<string, Run>();
  let citations = new Set<string>();
  let typer: CiteTyper | null = null;
  let texts = new Map<string, string>();
  let blocks = new Map<unknown, CitationBlock>();
  let h: Heard | null = null;
  let done: string | null = null;
  let asking: string | null = null;
  let askedAt = 0;
  let cancel: (() => void) | null = null;
  let stopped = false;

  /** Whether a citation in the text that no build printed is said otherwise by `a` than `b`. */
  const typedOtherwise = (a: CiteTyper | null, b: CiteTyper | null, said: Map<string, Run>) =>
    o.here().some((h) =>
      h.pieces.some((p) => {
        if (p.k !== 'atom' || (p.type !== 'cite' && p.type !== 'raw')) return false;
        const src = h.text.slice(p.s, p.e);
        return !said.has(src) && a?.(src) !== b?.(src);
      }),
    );

  const finish = (
    build: string,
    reading?: ReturnType<typeof printedReading>,
    macros?: Readonly<Record<string, string>>,
  ) => {
    if (stopped) return;
    asking = null;
    done = build;
    const next = new Map(printed);
    const nextTyper = reading ? reading.cite : typer;
    const nextBlocks = reading ? (reading.blocks ?? new Map()) : blocks;
    if (reading) {
      // The same source spelling may print differently after a label or style change.
      for (const src of citations) if (!reading.runs.has(src)) next.delete(src);
      citations = new Set();
      for (const [src, run] of reading.runs) {
        next.set(src, run);
        const name = /^\\([a-zA-Z]+)/.exec(src)?.[1];
        if ((name && CITES.has(name)) || citationOf(src, macros)) citations.add(src);
      }
    }
    const same = (a: Run | undefined, b: Run) =>
      !!a && a.text === b.text && a.mono === b.mono && a.em === b.em;
    let moved = nextBlocks.size !== blocks.size;
    for (const [node, next] of nextBlocks) {
      const was = blocks.get(node);
      if (
        was &&
        was.width === next.width &&
        was.ends.length === next.ends.length &&
        was.ends.every(
          (l, i) =>
            l.to === next.ends[i].to &&
            l.hyphen === next.ends[i].hyphen &&
            l.citation === next.ends[i].citation,
        ) &&
        was.splits.size === next.splits.size &&
        [...was.splits].every(([at, split]) => {
          const now = next.splits.get(at);
          return now?.head === split.head && now.tail === split.tail;
        })
      )
        nextBlocks.set(node, was);
      else moved = true;
    }
    const changed =
      next.size !== printed.size ||
      moved ||
      [...next].some(([k, v]) => !same(printed.get(k), v)) ||
      (nextTyper !== typer && typedOtherwise(typer, nextTyper, next));
    printed = next;
    blocks = nextBlocks;
    typer = nextTyper;
    if (changed) texts = new Map([...next].map(([k, v]) => [k, v.text]));
    o.told(build, changed);
  };

  const ask = (build: string) => {
    if (stopped || !h || asking !== build) return;
    const base = `${h.url}/${build}`;
    const retry = () => {
      if (stopped || asking !== build) return;
      cancel = deps.later(() => ask(build), RETRY_MS * 4);
    };
    const answered = async (res: { status: number; json(): Promise<unknown> }) => {
      if (stopped || asking !== build) return;
      // Not made yet: asked for again, as the settler asks for it (settle.ts `againIn`).
      if (res.status === 202) {
        cancel = deps.later(() => ask(build), againIn(deps.now() - askedAt));
        return;
      }
      // This build has no map to establish its citation labels or forms.
      if (res.status === 404) return finish(build, { runs: new Map(), cite: null });
      if (res.status >= 500) return retry();
      let map: unknown = null;
      if (res.status === 200) {
        try {
          map = await res.json();
        } catch (error) {
          if (error instanceof TypeError || error instanceof SyntaxError) return retry();
        }
      }
      if (stopped || asking !== build) return;
      if (!valid(map)) return finish(build);
      const wanted = pagesNeeded(map, o.here(), o.file());
      const pages = wanted.size ? await deps.pages(`${base}/pdf`, wanted).catch(() => []) : [];
      if (stopped || asking !== build) return;
      const [paper, macros, opaque] = [o.paper?.(), o.macros?.() ?? {}, o.opaqueMacros?.()];
      // Read the current blocks again after loading pages. A valid map also replaces citation
      // evidence when the PDF has no readable citation.
      finish(build, printedReading(map, pages, o.here(), o.file(), paper, macros, opaque), macros);
    };
    deps.fetch(`${base}/lines`).then(
      (res) =>
        // If reading the map fails unexpectedly, the page keeps what it has.
        answered(res).catch(() => {
          if (!stopped && asking === build) finish(build);
        }),
      retry,
    );
  };

  const hear = (next: Heard | null) => {
    h = next;
    const last = next?.lastGood;
    const good = last?.status === 'succeeded' && last.hasPdf ? last.id : null;
    if (good && good !== done && good !== asking) {
      cancel?.();
      asking = good;
      askedAt = deps.now();
      ask(good);
    }
  };
  const off = (o.builds ?? onBuilds)(hear);
  return {
    get: () => texts,
    runs: () => printed,
    cite: (src) => typer?.(src),
    block: (node) => blocks.get(node),
    stop() {
      stopped = true;
      off();
      cancel?.();
    },
  };
}
