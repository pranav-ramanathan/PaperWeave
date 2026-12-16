// Pages feature: settling on the builds as they come (P21; settle.ts, carry.ts). A build's line
// map pins the text blocks it can carry to TeX's own line ends; the layout sets a pinned block on
// them (view.ts reads `pins`), and where the build set them (G1-F1; `built` says which blocks the
// build saw as they are, so that the layout knows from where its places no longer hold). The eye
// is kept still while that moves lines.
//
// And the status (G1-F7, honest.ts): what the page is against the PDF, worked out from what the
// page shows. It reads the PDF against the text from lib/pdfstate.ts (the answer Source's status
// gives too), and once the page is settled on a build that read the text as it is, it looks at
// every block of the layout: placed from the build, overlapping none, drawn as the build drew it
// (each feature says where what it draws is not: `unlike`). It is looked at again, once a frame at
// most, whenever the layout changes, the builds are heard, the look changes or the text does.
//
// And that no line of text is hidden (G1-F26, covered.ts): what is drawn in the window is read
// from the screen after every change to it (anyone's transaction, a build heard, a scroll), in
// every state of the build, once the keys have stopped and no page is behind (`whenToRead`: not
// after each step that lays out the pages out of sight). A block with a hidden row is laid out
// afresh once; a row still hidden a second and a half later is named on the root, for tests, until
// it is seen again: how many were found when it last looked (`data-cover`; absent while it has
// not, or is not sure yet) and the first of them by its page and words (`data-hidden`). It is not
// said to the person (the owner's decision of 9 December: notes leave the sheet), and nobody is
// told to reload.
import { type Bridge, fromSrc } from '@paperweave/bridge';
import { blockHash } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { YTextEvent } from 'yjs';
import { waitedTooLong } from '../../buildstatus';
import { onFiles } from '../../paperfiles';
import { builds, onPdf, pdfNow } from '../../pdfstate';
import { inFrame } from '../../shown';
import type { Here, HereHeading } from '../carry';
import {
  type BlockSeen,
  type Hidden,
  hiddenRows,
  hiddenWords,
  measure,
  whenToRead,
} from '../covered';
import type { FeatureEnv, PagesFeature } from '../feature';
import { cropPositions, type DrawingPins, historyPins, keepUnchangedPins } from '../history-pins';
import {
  lookNow,
  onLook,
  OPEN_OVER,
  OPEN_SQUEEZED,
  overlaps,
  type PageFacts,
  pagesInPdf,
  pageSays,
  pageStatus,
  partWords,
  placeWords,
  provenWords,
  type Row,
  type Unlike,
} from '../honest';
import { printedName, refName } from '../nodes/hard';
import { envOf, isHard } from '../nodes/hardview';
import { paperFeed } from '../paper';
import { type Proved, settler } from '../settle';
import { PX } from '../sheets';
import { target } from '../slices';

declare module '../view' {
  interface PagesOptions {
    projectId?: string;
    /**
     * Where the status is shown: a bar that stays on screen as the pages scroll, kept from one view
     * to the next (PagesView), so that a view drawn again does not say its status again. Without
     * one, a status line is put above the view.
     */
    bar?: HTMLElement;
  }
}

/** Remember the headings a current build saw, or the unchanged source a previous map identifies. */
export function headingProof(built: WeakSet<PMNode>) {
  let proof: { build: string; nodes: Set<PMNode> } | null = null;
  let mapped: { build: string; held: boolean; headings?: Set<PMNode> } | null = null;
  let shown = new Set<PMNode>();
  const show = (nodes: Set<PMNode>, held = false) => {
    if (shown === nodes) return false;
    const kept = held ? new Set<PMNode>() : nodes;
    let changed = false;
    for (const node of shown) {
      if (nodes.has(node)) {
        if (held) kept.add(node);
      } else if (built.delete(node)) changed = true;
    }
    if (!held)
      for (const node of nodes) {
        if (built.has(node)) continue;
        built.add(node);
        changed = true;
      }
    shown = kept;
    return changed;
  };
  const confirmed = () => mapped && (proof?.build === mapped.build ? proof.nodes : mapped.headings);
  const promote = () => {
    const nodes = confirmed();
    return !!nodes && show(nodes, mapped!.held);
  };
  return {
    heard(doc: PMNode) {
      const latest = builds()?.latest;
      if (latest?.status !== 'succeeded' || !latest.hasPdf || pdfNow() !== 'current') return;
      if (proof?.build === latest.id) return;
      const nodes = new Set<PMNode>();
      doc.forEach((node) => {
        if (node.type.name === 'heading') nodes.add(node);
      });
      proof = { build: latest.id, nodes };
    },
    map(build: string, held = false, headings?: Set<PMNode>) {
      if (mapped?.build === build && mapped.held === held && mapped.headings === headings)
        return promote();
      mapped = { build, held, headings };
      // A held body pin can keep a heading both builds proved. A new heading waits for the pin.
      return confirmed() ? promote() : show(new Set());
    },
    promote,
  };
}

export const settle: PagesFeature = {
  name: 'settle',
  mount(env) {
    const { root, source } = env;
    const feed = paperFeed(env.opts.feed ?? null, source.ytext, env.opts.path ?? 'main.tex');
    const history = historyPins();
    const inHistory = () => source.undo.undoing || source.undo.redoing;
    type Provisional = { doc: PMNode; drawing: DrawingPins };
    let provisional: Provisional | null = null;
    let release = false;
    const draw = (next: Provisional | null = null) => {
      release = false;
      provisional = next;
      env.drawHistory(next?.drawing);
    };
    const redraw = () => {
      if (!provisional || release) return;
      release = true;
      env.relayout('settle');
    };
    let status: Status | null = null;
    let settling: ReturnType<typeof settler<PMNode>> | null = null;
    const offs: (() => void)[] = [];
    let frame: (() => void) | null = null;
    /** Look at the page again, in the next frame (once, whatever asked). */
    let later = () => {};
    /** What is drawn may have changed: look for hidden lines again (`seeAll`). */
    let touched = () => {};
    return {
      layout: {
        begin(doc, mapping) {
          if (release) draw();
          if (!mapping || provisional?.doc === doc) return;
          const restored = inHistory() ? history.restore(source.ytext.toString(), doc) : undefined;
          if (restored) draw({ doc, drawing: restored });
          else if (provisional) {
            if (keepUnchangedPins(provisional.drawing, provisional.doc, doc, mapping))
              provisional.doc = doc;
            else draw();
          }
        },
      },
      caughtUp: () => !provisional,
      // Once the editor has the file's text: the text it read first is not a change.
      start(view) {
        status = statusLine(env, view);
        const headings = headingProof(env.built);
        headings.heard(view.state.doc);
        // A source edit can leave the projected document unchanged, for example in a comment.
        let version = 0;
        let applied: { build: string; doc: PMNode; version: number; proved: boolean } | null = null;
        let remembered: string | null = null;
        let invalidated: string | undefined;
        const invalidate = () => {
          history.clear();
          applied = null;
          invalidated = builds()?.latest?.id;
          redraw();
        };
        const changed = ({ transaction }: YTextEvent) => {
          version++;
          if (!(transaction.local && (transaction.origin === env.bridge || inHistory())))
            invalidate();
        };
        source.ytext.observe(changed);
        offs.push(() => source.ytext.unobserve(changed));
        if (env.opts.projectId) offs.push(onFiles(env.opts.projectId, invalidate));
        settling = settler<PMNode>({
          here: () => textBlocks(env.bridge, view.state.doc),
          headings: () => headingBlocks(env.bridge, view.state.doc),
          path: () => env.source.path ?? null,
          caret: () => {
            const { $head } = view.state.selection;
            return view.hasFocus() && $head.parent.inlineContent ? $head.parent : null;
          },
          busy: () => view.composing,
          lastKey: env.lastKey,
          pins: env.pins,
          built(blocks, build, held, proved, fromMap) {
            let grew = false;
            const add = (node: PMNode) => {
              if (env.built.has(node)) return;
              env.built.add(node);
              grew = true;
            };
            for (const node of blocks) add(node);
            view.state.doc.forEach((node) => {
              const kind = node.type.name;
              if (kind !== 'paragraph' && kind !== 'list' && kind !== 'heading') add(node);
            });
            const headingsChanged = headings.map(build, held, fromMap);
            const expired = env.setBuiltLines(build, proved);
            return grew || headingsChanged || expired;
          },
          pictures: env.opts.feed?.landing,
          apply(changes, build, rects) {
            for (const [node, pin] of changes) {
              if (pin) env.pins.set(node, pin);
              else env.pins.delete(node);
            }
            // The eye is kept still by the view, as through every change of the layout (view.ts,
            // `keepEye`): what it is on stays at the same height in the window.
            if (rects) env.relayout('rebreak', () => env.opts.feed?.landing?.land(build, rects));
            else env.relayout('settle');
          },
          settledOn: (build, map) => {
            applied =
              map === 'held'
                ? null
                : { build, doc: view.state.doc, version, proved: map === 'applied' };
            root.dataset.settled = build;
            later();
          },
        });
        const settledOf = () => settling?.settled() ?? null;
        /**
         * Look at the page now. The newest PDF the page has heard of is put on the root
         * (`data-newest`), beside the build it is settled on (`data-settled`): until they are the
         * same, a settle is still to come and will move lines (tests read the page at rest so).
         */
        /** What the page was found to be when no picture's box was open (G1-F29). */
        let shut: PageFacts | null = null;
        const look = () => {
          // The map can settle before the build pane confirms its text.
          if (headings.promote()) env.relayout('settle');
          if (
            applied &&
            applied.build !== invalidated &&
            applied.doc === view.state.doc &&
            applied.version === version &&
            applied.build === builds()?.latest?.id &&
            applied.build === lookNow().build &&
            pdfNow() === 'current'
          ) {
            const pictures = feed?.current();
            if (
              applied.proved &&
              remembered !== applied.build &&
              (!feed || pictures?.build === applied.build)
            ) {
              history.remember(source.ytext.toString(), applied.doc, {
                pins: env.pins,
                built: env.built,
                crops: pictures ? cropPositions(pictures.rects) : undefined,
              });
              remembered = applied.build;
            }
            redraw();
          }
          const last = builds()?.lastGood;
          const newest = last?.status === 'succeeded' && last.hasPdf ? last.id : '';
          if (root.dataset.newest !== newest) root.dataset.newest = newest;
          seeAll();
          let f = facts(env, settledOf(), settling?.proved() ?? []);
          // An open box is not a difference (G1-F29): its field takes room, and the blocks after
          // it move down while it is open, but nothing is in the text until it is left. While one
          // is open, the page is what it was found to be with it shut, on the same build and the
          // same text; anything else (a co-author's edit, a new build) is looked at as it is.
          if (!root.querySelector('.pg-hard-open')) shut = f;
          else if (
            shut &&
            shut.pdf === f.pdf &&
            shut.latest === f.latest &&
            shut.settled === f.settled &&
            shut.caughtUp === f.caughtUp &&
            shut.reading === f.reading &&
            shut.stuck === f.stuck
          )
            f = shut;
          status?.show(f);
        };
        // ---- No line hidden (covered.ts) ----
        /** What says whether a page is behind (far.ts, `data-pending`). */
        const marked = env.opts.marked ?? root;
        /** What is drawn has changed since it was looked at. */
        let unlooked = true;
        let quiet = 0;
        /** Blocks laid out afresh already for a hidden row: once each. */
        const tried = new WeakSet<PMNode>();
        /** When rows were first found hidden and not yet named (0: none are). */
        let suspect = 0;
        const seeAll = () => {
          if (!unlooked) return;
          // Once the person has stopped and the pages are laid out (covered.ts `whenToRead`).
          // While a page is behind, it is looked at again when none is (`data-pending`, below).
          const when = whenToRead(
            performance.now() - env.lastKey(),
            view.composing,
            marked.dataset.pending === 'true',
          );
          if (when === 'behind') return;
          if (when !== 'now') {
            clearTimeout(quiet);
            quiet = window.setTimeout(later, when);
            return;
          }
          const found = root.hasAttribute('data-reading') ? [] : hiddenNow(env, view);
          const fresh = found.filter((h) => !tried.has(h.node));
          if (fresh.length) {
            // Laid out afresh, once: its lines are broken again, and it is looked at again.
            for (const { node } of fresh) {
              tried.add(node);
              env.forget(node);
              node.forEach((child) => env.forget(child));
            }
            env.relayout('rebreak');
            return;
          }
          // Named only of a row that stays hidden: while the page is still being made (a face
          // not loaded yet, a macro's printed width on its way) a line can wrap for a moment, and
          // what puts that right is not always a transaction. Looked at again until it is told.
          if (!found.length) suspect = 0;
          else {
            suspect ||= performance.now();
            const left = HELD - (performance.now() - suspect);
            if (left > 0) {
              clearTimeout(quiet);
              quiet = window.setTimeout(later, left);
              return;
            }
          }
          unlooked = false;
          const hidden: Hidden[] = found.map(({ page, text, pos }) => ({ page, text, pos }));
          root.dataset.cover = String(hidden.length);
          if (hidden.length) root.dataset.hidden = hiddenWords(hidden);
          else if (root.dataset.hidden !== undefined) delete root.dataset.hidden;
          // And while one is named hidden, looked at again: it is unnamed once it is seen.
          if (hidden.length) {
            clearTimeout(quiet);
            quiet = window.setTimeout(() => (touched(), later()), HELD);
          }
        };
        touched = () => {
          unlooked = true;
          if (root.dataset.cover !== undefined) delete root.dataset.cover;
          if (root.dataset.hidden !== undefined) delete root.dataset.hidden;
        };
        // A scroll brings other blocks into the window: looked at once it has stopped. (Heard
        // on the document, in capture: whichever box scrolls the pages.)
        const scrolled = () => {
          touched();
          clearTimeout(quiet);
          quiet = window.setTimeout(later, 150);
        };
        document.addEventListener('scroll', scrolled, { passive: true, capture: true });
        offs.push(
          () => document.removeEventListener('scroll', scrolled, { capture: true }),
          () => clearTimeout(quiet),
        );
        later = () => {
          if (frame) return;
          frame = inFrame(() => {
            frame = null;
            if (!view.isDestroyed) look();
          });
        };
        const reading = new MutationObserver(() => later());
        // And when no page is behind any more: the last step that lays out the pages out of sight
        // is a transaction, but the view can also stop being behind without one (far.ts `mark`).
        // And when what the builds printed has caught up with one (cites.ts `data-printed`): a build
        // that printed nothing new draws nothing again, and the status, last looked at before, was
        // otherwise looked at again only at the build pane's next poll, up to 5 s later. So too when
        // the lines the build printed the notes at the foot in are read (hardview.ts `data-notes`).
        // (One element is observed once: observed again, it would forget the first attribute.)
        const on = ['data-reading', 'data-printed', 'data-notes'];
        const pending = marked === root ? [...on, 'data-pending'] : on;
        reading.observe(root, { attributes: true, attributeFilter: pending });
        if (marked !== root)
          reading.observe(marked, { attributes: true, attributeFilter: ['data-pending'] });
        // A picture is named by what the PDF prints in it, once that is read (hard.ts): the list
        // names it so (G1-F22), and is looked at again when a name arrives. A title block has not
        // caught up with a build until its print is read (P20, `data-front`).
        reading.observe(view.dom, {
          attributes: true,
          attributeFilter: ['data-named', 'data-front'],
          subtree: true,
        });
        offs.push(
          onPdf(() => {
            headings.heard(view.state.doc);
            touched();
            later();
          }),
          onLook(() => (touched(), later())),
          () => reading.disconnect(),
        );
        look();
      },
      // Every transaction: the layout may have changed, and what is drawn.
      applied() {
        touched();
        later();
      },
      destroy() {
        frame?.();
        for (const off of offs) off();
        settling?.stop();
        status?.destroy();
      },
    };
  },
};

// ------------------------------------------------------------------ No line hidden

/** How long a row has to stay hidden before the root names it, in milliseconds. */
const HELD = 1500;

/**
 * The rows of text in the window that the reader cannot see (covered.ts), each with its block's
 * node, the page it is on and where its block starts. The layout says which blocks are near the
 * window (numbers only); those are read from the screen.
 */
function hiddenNow(env: FeatureEnv, view: EditorView): (Hidden & { node: PMNode })[] {
  const L = env.layout;
  const f = env.frame;
  const box = env.root.getBoundingClientRect();
  // The root may be drawn smaller than it is laid out (a narrow window): its own measure.
  const scale = env.root.offsetHeight > 0 ? box.height / env.root.offsetHeight : 1;
  const galley = view.dom as HTMLElement;
  const seen: BlockSeen<number>[] = [];
  const n = L.count();
  for (let b = 0; b < n; b++) {
    const rows = L.rows(b);
    const first = L.shown(b, 0);
    const last = rows > 1 ? L.shown(b, rows - 1) : first;
    const top = box.top + Math.min(first.y, last.y) * scale;
    const bottom = box.top + (Math.max(first.y, last.y) + last.h) * scale;
    // A window's height to spare each way: a block may be drawn off where the layout has it.
    if (bottom < -innerHeight || top > 2 * innerHeight) continue;
    const el = view.nodeDOM(L.block(b).start);
    if (!(el instanceof HTMLElement) || !galley.contains(el)) continue;
    const block = measure(b, el, galley);
    if (block) seen.push(block);
  }
  return hiddenRows(seen).map((h) => {
    const { start, node } = L.block(h.id);
    return {
      node,
      pos: start,
      page: Math.floor(L.shown(h.id, 0).slice / f.cols) + 1,
      text: h.text,
    };
  });
}

// ------------------------------------------------------------------ The facts

/**
 * What a block prints, as the page draws it: its text with what stands for each command in it (a
 * reference's number, a macro's text, a formula as it is drawn), a heading's number before its
 * title. Read from the block's own DOM, up to `limit` characters (the status wants a few words).
 */
export function printedWords(el: Node | null, limit = 160): string {
  let out = '';
  const read = (node: Node) => {
    if (out.length > limit) return;
    if (node.nodeType === 3) return void (out += node.nodeValue ?? '');
    if (!(node instanceof Element)) return;
    // KaTeX draws a formula twice: once to be seen, once (MathML) to be read out.
    if (node.classList.contains('katex-mathml') || node.hasAttribute('hidden')) return;
    node.childNodes.forEach(read);
    // A heading's number is set apart from its title.
    if (node.classList.contains('pg-hnum')) out += ' ';
  };
  if (el) read(el);
  return out
    .replace(/[\u200b\u2060]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** “Table 1 reports the…”: the first words of a text, in quotes; '' for none. */
function quoted(text: string, n = 4): string {
  const words = text.split(' ').filter(Boolean);
  return words.length ? `“${words.slice(0, n).join(' ')}${words.length > n ? '…' : ''}”` : '';
}

/**
 * How the status names a block of the layout, by what it prints (G1-F22: "the paragraph “Table 1
 * reports the…”", never "Table reports…"): the paragraph or list by its first words as drawn, a
 * heading by its number and title, a picture by what the PDF calls it ("Table 1", "Lemma 2.1",
 * "the references"), an equation by its number.
 */
function nounOf(node: PMNode, el: Node | null): string {
  const words = printedWords(el);
  switch (node.type.name) {
    case 'paragraph':
      return words ? `the paragraph ${quoted(words)}` : 'a paragraph';
    case 'heading':
      return words ? `the heading ${quoted(words, 8)}` : 'a heading';
    case 'list':
      return words ? `the list ${quoted(words)}` : 'a list';
    case 'math_block': {
      const tag = el instanceof Element ? el.querySelector('.katex-html .tag') : null;
      const number = printedWords(tag);
      return number ? `equation ${number}` : 'an equation';
    }
    case 'raw_block': {
      const src = String(node.attrs.src ?? '').trim();
      if (isHard(node) && el instanceof Element) {
        // A picture from the PDF: what the PDF prints there says what it is called.
        const drawn = el.querySelector('canvas[data-named="pdf"]')?.getAttribute('aria-label');
        return refName(printedName(envOf(src), drawn ?? ''));
      }
      const first = src.split('\n')[0]!;
      return first
        ? `the LaTeX “${first.length > 40 ? `${first.slice(0, 40)}…` : first}”`
        : 'a block';
    }
    default:
      return 'a block';
  }
}

/**
 * The facts the status is worked out from (honest.ts `PageFacts`). The page itself is looked at
 * only when the claim could hold: the PDF is the text as it is, and the page is settled on it.
 */
export function facts(
  env: FeatureEnv,
  settled: string | null,
  /** What the settled build proves (settle.ts `proved`). */
  proved: readonly Proved<PMNode>[] = [],
): PageFacts {
  const pdf = pdfNow();
  const latest = builds()?.latest?.id ?? null;
  const reading = env.root.hasAttribute('data-reading');
  const base: PageFacts = { pdf, latest, settled, caughtUp: false, reading, unlike: [] };
  // No build worker may be running: said as the build pane says it, which Pages hides.
  if (pdf === 'building') base.stuck = waitedTooLong(builds()?.latest, Date.now());
  // A failed build's first error, as Source's diagnostics list it first (G1-F31).
  if (pdf === 'failed')
    base.error = builds()?.latest?.diagnostics.find((d) => d.severity === 'error');
  if (pdf !== 'current' || !latest) return base;
  if (settled !== latest) return { ...base, waiting: 'lines' };
  // The look, the pictures and the printed text are this build's, and nothing is laid out on an
  // estimate (far.ts brings the pages far from the screen up to date between keys).
  const look = lookNow();
  const waiting =
    look.build !== latest ? 'look' : env.layout.rough() ? 'layout' : env.behind(latest);
  if (waiting) return { ...base, waiting };
  return { ...base, caughtUp: true, unlike: unlikeOf(env, look, proved) };
}

/**
 * Every part of the page not drawn as the build drew it (honest.ts, 3 to 6), each named by what it
 * prints and with what differs (G1-F22): the page the PDF has it on against the page it is on
 * here, how far from the PDF's place it is drawn, what is drawn over what. Headings, displays and
 * pictures are looked at as paragraphs are.
 */
function unlikeOf(
  env: FeatureEnv,
  look: ReturnType<typeof lookNow>,
  proved: readonly Proved<PMNode>[],
): Unlike[] {
  const L = env.layout;
  const f = env.frame;
  const view = env.view();
  const said = new Map<number, string[]>();
  const pageOfSlice = (slice: number) => Math.floor(slice / f.cols) + 1;
  const pageOf = (b: number) => pageOfSlice(L.shown(b, 0).slice);
  const tell = (b: number, what: string) => said.set(b, [...(said.get(b) ?? []), what]);
  const nouns = new Map<number, string>();
  const noun = (b: number) => {
    let name = nouns.get(b);
    if (name === undefined) {
      const { start, node } = L.block(b);
      nouns.set(b, (name = nounOf(node, view?.nodeDOM(start) ?? null)));
    }
    return name;
  };
  const n = L.count();
  const placed = Array.from({ length: n }, (_, b) => L.placed(b));
  // The page the PDF has each block on (honest.ts `pagesInPdf`).
  const pageAt = (a: { slice: number } | null | undefined) => (a ? pageOfSlice(a.slice) : null);
  const inPdf = pagesInPdf(
    placed.map((p) => ({
      first: p.changed ? null : pageAt(p.built?.[0]),
      last: p.changed ? null : pageAt(p.built?.findLast(Boolean)),
      heading: p.node.type.name === 'heading',
      aside: p.lh <= 0 || p.apart || p.changed,
    })),
  );
  const rows: Row[] = [];
  for (let b = 0; b < n; b++) {
    const p = placed[b]!;
    // Printed nothing (the preamble, a label): no room, nothing to compare.
    if (p.lh <= 0) continue;
    for (let row = 0; row < p.rows; row++) {
      const r = L.shown(b, row);
      rows.push({ block: b, slice: r.slice, top: r.y, height: r.h });
    }
    if (p.changed) tell(b, `${noun(b)} has changed since the build`);
    else {
      // Where the build said its place and it is not set there: how far below, in points.
      const at = p.fixed ? null : p.built?.[0];
      const off = at ? (L.shown(b, 0).y - (target(at.slice, f).y + at.top)) / PX : null;
      const where = placeWords(inPdf[b]!, pageOf(b), off);
      if (where) tell(b, `${noun(b)} ${where}`);
    }
    // Not on TeX's lines: they are too wide for the face drawn (G1-F18), or were not read.
    if (p.text && !p.pinned && !p.changed)
      tell(
        b,
        p.wide
          ? `${noun(b)} is on the page’s own lines: the PDF’s are wider in the face drawn here`
          : `${noun(b)} may break its lines differently: its line ends could not be read from the PDF`,
      );
    // An open formula may overfill its line at the normal fit limits (G1-INV).
    if (p.text && !p.changed && p.parts.some((part) => part.over) && p.open())
      tell(b, `${noun(b)} ${OPEN_OVER}`);
    else if (p.text && p.squeezed && !p.changed)
      tell(
        b,
        p.open()
          ? `${noun(b)} ${OPEN_SQUEEZED}`
          : `${noun(b)} has a line whose word spaces are squeezed below half a space`,
      );
    // A paragraph the PDF indents (its first line's first character, from the line map) that the
    // page sets flush: the PDF starts a paragraph there and the page goes on with the one before.
    if (p.unindented && !p.changed)
      tell(b, `${noun(b)} is indented in the PDF and drawn flush here`);
    // A box a feature sets for itself (the abstract's heading) is that feature's drawing; a
    // picture the build placed says for itself where it is not as the build drew it (G1-F16).
    const own = p.role === 'box' && !p.anchored ? null : env.unlike(p.node);
    if (own) tell(b, own);
    // LaTeX that the page shows as it is written (the end of an environment, a command it does
    // not know): the PDF prints something else there, or nothing.
    else if (p.node.type.name === 'raw_block' && !p.role && !isHard(p.node))
      tell(b, `${noun(b)} is shown as it is written, not as the PDF prints it`);
  }
  // Top to bottom on each slice, as they are drawn: a float is not where its place in the text is.
  rows.sort((a, b) => a.slice - b.slice || a.top - b.top);
  for (const [a, b] of overlaps(rows)) tell(b, `${noun(b)} is drawn over ${noun(a)}`);
  // And the claim itself (honest.ts, 7): every paragraph the build proves, as the page sets it.
  // Said of a block nothing above was said of: those words say more of what they found.
  const lost: Unlike[] = [];
  if (proved.length) {
    /** Where each text block of the layout is: its block, and its first row there. */
    const where = new Map<PMNode, { b: number; k: number; row: number }>();
    const at = new Map<PMNode, number>();
    for (let b = 0; b < n; b++) {
      at.set(placed[b]!.node, b);
      let row = 0;
      placed[b]!.parts.forEach((part, k) => {
        where.set(part.node, { b, k, row });
        row += part.rows;
      });
    }
    for (const pr of proved) {
      const w = pr.node ? where.get(pr.node) : undefined;
      if (!w) {
        // Not carried to a text block of the page (carry.ts says when): the block at its place
        // in the file, if nothing is said of it yet (one that is not on TeX's lines is, above).
        // Not a difference where it is in a picture of the PDF's own: the text of a theorem or
        // a float is a paragraph to the line map, and on the page it takes no room of its own
        // (`unprinted`, under the picture that covers it) or is the picture itself.
        const b = blockAt(env, pr.from, at);
        const words = provenWords({ ...NOT_SET, lines: pr.lines });
        if (b === null) lost.push({ pos: null, page: pr.page, what: `a paragraph ${words}` });
        else if (!said.has(b) && placed[b]!.lh > 0 && !isHard(placed[b]!.node))
          tell(b, `${noun(b)} ${words}`);
        continue;
      }
      if (said.has(w.b)) continue;
      const p = placed[w.b]!;
      if (p.lh <= 0) continue;
      const part = p.parts[w.k]!;
      let elsewhere = 0;
      let off = 0;
      for (let r = 0; r < part.rows; r++) {
        const built = p.built?.[w.row + r];
        if (!built) continue;
        const shown = L.shown(w.b, w.row + r);
        if (shown.slice !== built.slice) elsewhere++;
        else {
          const d = (shown.y - (target(built.slice, f).y + built.top)) / PX;
          if (Math.abs(d) > Math.abs(off)) off = d;
        }
      }
      const words = provenWords({
        lines: pr.lines,
        set: { rows: part.rows, pinned: part.pinned },
        over: part.over,
        open: part.over && p.open(),
        elsewhere,
        off,
      });
      if (words) tell(w.b, `${noun(w.b)} ${words}`);
    }
  }
  const out: Unlike[] = [...lost];
  if (!look.own)
    out.push({
      pos: null,
      page: null,
      what: 'the page is not drawn in the look of the latest build (its class’s usual look, or an older one)',
    });
  if (look.note) out.push({ pos: null, page: null, what: `the paper’s look: ${look.note}` });
  for (const [b, whats] of [...said].sort((x, y) => x[0] - y[0]))
    out.push({ pos: L.block(b).start, page: pageOf(b), what: whats.join('; ') });
  return out;
}

/** A paragraph the build proves that is not on the page as text (`provenWords`). */
const NOT_SET = { lines: 0, set: null, over: false, open: false, elsewhere: 0, off: 0 };

/**
 * The block of the layout that holds the place `from` of the file's text (where a block the build
 * proves starts), or null if none does. The bridge's blocks are the document's, in order, but for
 * a paragraph the editor shows and the text does not have yet (`textBlocks`).
 */
function blockAt(env: FeatureEnv, from: number, at: Map<PMNode, number>): number | null {
  const m = env.bridge.model;
  const doc = env.view()?.state.doc;
  if (!doc) return null;
  let i = -1;
  for (let k = 0; k < m.blocks.length && m.blocks[k]!.start <= from; k++) i = k;
  if (i < 0) return null;
  const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
  if (child >= doc.childCount) return null;
  return at.get(doc.child(child)) ?? null;
}

// ------------------------------------------------------------------ The status line

type Status = { show(f: PageFacts): void; destroy(): void };

/**
 * The status as it is shown: words that are a status (read out when they change, and only then),
 * beside the indicator in the editor's toolbar row (PagesView); and in the indicator's details,
 * while the page is approximate, the list of what is not drawn as in the PDF, each a way to the
 * part it names, and a failed build's error. Where the view has no bar of the frame's (a view on its
 * own, as in the spike), a bar of its own above the pages holds them all.
 */
function statusLine(env: FeatureEnv, view: EditorView): Status {
  const own = !env.opts.bar;
  const bar = env.opts.bar ?? document.createElement('div');
  if (own) {
    bar.className = 'pages-bar';
    env.root.before(bar);
  }
  /** The indicator's details (PagesView `makeBar`): the bar itself where there are none. */
  const details = bar.querySelector<HTMLElement>('.pg-details') ?? bar;
  const find = <T extends HTMLElement>(cls: string, make: () => T, into: HTMLElement = bar) =>
    (bar.querySelector<T>(`.${cls}`) ?? into.appendChild(make())) as T;
  const line = find('pg-status', () => {
    // Not a <p>: the paper's paragraphs are the only paragraphs of the view.
    const p = document.createElement('div');
    p.className = 'pg-status';
    // A status: read out politely when it changes (DESIGN 3.4), the whole of it.
    p.setAttribute('role', 'status');
    p.setAttribute('aria-live', 'polite');
    p.setAttribute('aria-atomic', 'true');
    return p;
  });
  // The words go just after the indicator, whatever order they were found in.
  bar.querySelector('.pg-indicator')?.after(line);
  const list = find(
    'pg-unlike',
    () => {
      const ul = document.createElement('ul');
      ul.className = 'pg-unlike';
      ul.setAttribute('aria-label', 'Not drawn as in the PDF');
      ul.hidden = true;
      return ul;
    },
    details,
  );
  const diagnostic =
    details === bar
      ? null
      : find(
          'pg-diagnostic',
          () => {
            const p = document.createElement('p');
            p.className = 'pg-diagnostic';
            p.hidden = true;
            return p;
          },
          details,
        );
  // A way to the failed build's line when it is in this file (G1-F31).
  const error = find(
    'pg-error',
    () => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pg-error';
      b.hidden = true;
      return b;
    },
    details,
  );
  let errorLine = 0;
  const toError = () => {
    if (!errorLine || view.isDestroyed) return;
    const pos = lineStart(env, view, errorLine);
    const node = view.state.doc.nodeAt(pos);
    // A box (the LaTeX the build stopped in, a picture) is selected whole; text gets the caret.
    if (node?.isAtom && node.isBlock) return goTo(view, pos);
    view.focus();
    view.dispatch(
      view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos))).scrollIntoView(),
    );
  };
  error.addEventListener('click', toError);
  /** What the list names now; null until this view has made it (a list of the last view's). */
  let listed: string | null = null;
  /** The list, made again only when what it names changes. */
  const draw = (parts: readonly Unlike[]) => {
    list.hidden = parts.length === 0;
    const key = parts.map(partWords).join('\n');
    if (key === listed) return;
    listed = key;
    list.replaceChildren(
      ...parts.map((u) => {
        const li = document.createElement('li');
        const go = document.createElement('button');
        go.type = 'button';
        go.textContent = partWords(u);
        if (u.pos === null) go.disabled = true;
        else go.addEventListener('click', () => goTo(view, u.pos!));
        li.append(go);
        return li;
      }),
    );
  };
  return {
    show(f) {
      const { state, words } = pageStatus(f);
      // Written only when it changes: a status says a thing once. Its title holds the whole of
      // it for when the toolbar's row has room for only its start.
      if (line.textContent !== words) {
        line.textContent = words;
        line.title = words;
      }
      line.dataset.state = state;
      line.dataset.pdf = f.pdf;
      if (f.waiting) line.dataset.waiting = f.waiting;
      else delete line.dataset.waiting;
      if (diagnostic) {
        const message = state === 'failed' ? words : '';
        if (diagnostic.textContent !== message) diagnostic.textContent = message;
        diagnostic.hidden = !message;
      }
      const failedLine = f.error?.line ?? 0;
      const file = f.error?.file;
      const here = state === 'failed' && !!file && file === env.source.path;
      errorLine = here && Number.isSafeInteger(failedLine) && failedLine > 0 ? failedLine : 0;
      error.hidden = !errorLine;
      if (errorLine) error.textContent = `Show line ${errorLine}`;
      draw(state === 'approximate' ? f.unlike : []);
      // In the reading layout the overlay still answers for the pages (G1-F31): what the status
      // would say with them drawn. The layout is the same; only its sheets are not shown.
      pageSays({
        state,
        words,
        pages: state === 'reading' ? pageStatus({ ...f, reading: false }).words : words,
      });
    },
    destroy() {
      error.removeEventListener('click', toError);
      pageSays(null);
      // A bar of the view's own goes with it; one kept from view to view keeps what it says.
      if (own) bar.remove();
    },
  };
}

/** Where line `n` (1-based) of the file's text starts on the page, as a document position. */
function lineStart(env: FeatureEnv, view: EditorView, n: number): number {
  const text = env.source.ytext.toString();
  let at = 0;
  for (let i = 1; i < n; i++) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) break;
    at = nl + 1;
  }
  // Past its indentation: the first thing written on it.
  while (text[at] === ' ' || text[at] === '\t') at++;
  return fromSrc(env.bridge.model, view.state.doc, at);
}

/** Put the caret on a part of the page the list names, and bring it into view. */
function goTo(view: EditorView, pos: number) {
  if (view.isDestroyed) return;
  const { doc } = view.state;
  const at = Math.min(pos, doc.content.size);
  const node = doc.nodeAt(at);
  const sel =
    node && node.isAtom && node.isBlock
      ? NodeSelection.create(doc, at)
      : Selection.near(doc.resolve(Math.min(at + 1, doc.content.size)));
  view.focus();
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
}

/**
 * The text blocks of the document with their source, as the bridge's model has them: what
 * settling carries a build's prose pins to (settle.ts, carry.ts).
 */
export function textBlocks(bridge: Bridge, doc: PMNode): Here<PMNode>[] {
  const m = bridge.model;
  const out: Here<PMNode>[] = [];
  m.blocks.forEach((b, i) => {
    const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
    if (child >= doc.childCount) return;
    const node = doc.child(child);
    const { body, start } = b;
    if (body.kind === 'para' && node.type.name === 'paragraph')
      out.push({ node, text: body.text, pieces: body.pieces, start });
    else if (body.kind === 'list' && node.type.name === 'list')
      body.items.forEach((item, k) => {
        if (k < node.childCount)
          out.push({ node: node.child(k), text: body.text, pieces: item.pieces, start });
      });
  });
  return out;
}

/** The exact source of the headings whose nodes the current file shows. */
function headingBlocks(bridge: Bridge, doc: PMNode): HereHeading<PMNode>[] {
  const { blocks, phantom } = bridge.model;
  const out: HereHeading<PMNode>[] = [];
  blocks.forEach(({ body, start }, i) => {
    if (body.kind !== 'heading') return;
    const child = phantom && i >= phantom.index ? i + 1 : i;
    if (child >= doc.childCount) return;
    const node = doc.child(child);
    if (node.type.name === 'heading') out.push({ node, from: start, hash: blockHash(body.text) });
  });
  return out;
}
