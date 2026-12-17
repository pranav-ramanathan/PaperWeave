'use client';
// The review panel's frame and the look of its cards (PLAN.md section 4, "Review card"). The
// three lists (Proposals, Threads, Language) keep their own DOM and words; what this file gives
// them is class names (Tailwind utilities), the people in the cards, and the panel's header:
// how many are open, and a filter that shows one list or all. The panel also listens on the
// workspace bus (`onOpenDrawer`) and hands each list what was asked of it.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  type DrawerRequest,
  type EditorSelectionContext,
  onOpenDrawer,
  type ReviewTab,
} from '../lib/workspace-bus';

export type CardKind = 'comment' | 'proposal' | 'model' | 'finding';
export type Counted = Exclude<ReviewTab, 'all'>;

const Counts = createContext<((kind: Counted, n: number | null) => void) | null>(null);

/** Tell the panel how many are open in a list. Nothing happens outside the panel. */
export function useReviewCount(kind: Counted, n: number | null) {
  const report = useContext(Counts);
  useEffect(() => {
    report?.(kind, n);
  }, [report, kind, n]);
}

/**
 * The class names of an `article` card of this kind: a note in the margin. A 2 px rule in the
 * kind's colour at its left and nothing else round it (review.css draws it, and the stronger rule
 * and faint wash of the current card).
 */
export function cardClass(kind: CardKind) {
  return `review-card review-card-${kind}`;
}

/**
 * The class names of a button in a card: small text buttons, quiet until the card is pointed at
 * or holds the keyboard. `primary` is the one the card is for (ink, underlined); `secondary` is
 * ink; `quiet` stays muted.
 */
export function cardButton(variant: 'primary' | 'secondary' | 'quiet' = 'quiet') {
  return `review-act review-act-${variant}`;
}

/** Where a card's buttons go: a row that wraps. */
export const cardActions = 'review-actions';
/** The quoted words of a comment or a finding: the paper's own words, in the paper's type. */
export function quoteClass(kind: 'comment' | 'finding') {
  return `review-quote review-quote-${kind}`;
}
/** A form in a card: ruled fields, labels in small capitals. */
export const cardForm = 'review-form';
export const cardField = 'review-field';
export const cardLabel = 'review-label';

/**
 * The head of a card: the kind's words ("Comment", "Proposed change", "Model review",
 * "Language"), in small capitals in the kind's colour. They come from the style sheet
 * (review.css), so that they are drawn and not in the text the tests and the screen reader read:
 * the card's name already says what it is.
 */
export function CardKindMark({ kind }: { kind: CardKind }) {
  return <span className="review-kind" data-kind={kind} aria-hidden="true" />;
}

/** The part of an email address before the `@`: what a person is called in the cards. */
export function shortName(email: string) {
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

/** One or two letters for a person, from the parts of the name before the `@`. */
export function initials(email: string) {
  const parts = shortName(email)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/**
 * A person in a card: the short name in small capitals, with the whole address in the tooltip, so
 * that long addresses do not wrap down the narrow drawer.
 */
export function Person({
  email,
  gone = 'Someone who has left',
}: {
  email: string | null;
  gone?: string;
}) {
  if (!email) return <strong className="review-person">{gone}</strong>;
  return (
    <span className="review-person" title={email}>
      <strong>{shortName(email)}</strong>
    </span>
  );
}

const FILTERS: { key: ReviewTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'comments', label: 'Comments' },
  { key: 'changes', label: 'Changes' },
  { key: 'language', label: 'Language' },
];

/** The list each section id holds. */
const TAB_OF_SECTION: Record<string, Counted> = {
  comments: 'comments',
  proposals: 'changes',
  language: 'language',
};

/** A request from the workspace bus for a list to act on (start a comment, a proposal…). */
export type ReviewRequest = {
  seq: number;
  action: NonNullable<DrawerRequest['action']>;
  selection?: EditorSelectionContext;
  prompt?: string;
};

type View = {
  shown: ReviewTab;
  focused: string | null;
  request: ReviewRequest | null;
};

const ViewContext = createContext<View | null>(null);

/** Whether the panel's filter shows this list now. True outside the panel. */
export function useReviewShown(kind: Counted) {
  const view = useContext(ViewContext);
  return !view || view.shown === 'all' || view.shown === kind;
}

/** The `data-review-id` of the card the workspace asked to be pointed out, if any. */
export function useReviewFocus() {
  return useContext(ViewContext)?.focused ?? null;
}

/**
 * Called once for each bus request that asks this panel to do something (`comment`, `propose`,
 * `review`). Requests made before the list was shown are still delivered when it mounts.
 */
export function useReviewRequest(handle: (req: ReviewRequest) => void) {
  const request = useContext(ViewContext)?.request ?? null;
  const done = useRef(0);
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    if (!request || request.seq <= done.current) return;
    done.current = request.seq;
    latest.current(request);
  }, [request]);
}

/**
 * Scroll an element into view as soon as it is drawn, and return a function that stops waiting.
 *
 * A card can be in the page and not drawn: in a drawer that is closed (or closed and opened again
 * by a click while the page comes to life), in a list the filter hides, or in a `<details>` not
 * yet open. Scrolled then, it does not move, and nothing tries again. So when the element has no
 * box yet, this waits for the browser to lay it out (a ResizeObserver reports it once it has a
 * size, and a `toggle` on its `<details>` once that opens) and scrolls it then, once.
 */
export function scrollIntoViewWhenDrawn(el: Element, options: ScrollIntoViewOptions): () => void {
  const drawn = () =>
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility()
      : el.getClientRects().length > 0 && !el.closest('details:not([open])');
  if (drawn()) {
    el.scrollIntoView(options);
    return () => {};
  }
  const details = el.closest('details');
  const watch = new ResizeObserver(() => attempt());
  const stop = () => {
    watch.disconnect();
    details?.removeEventListener('toggle', attempt);
  };
  const attempt = () => {
    if (!drawn()) return;
    stop();
    el.scrollIntoView(options);
  };
  watch.observe(el);
  details?.addEventListener('toggle', attempt);
  return stop;
}

/** The card a `focusId` names: by id, by `data-review-id`, or by a place of a finding. */
function findCard(root: HTMLElement, focusId: string): HTMLElement | null {
  const bare = focusId.replace(/^(thread|proposal|finding)[-:]/, '');
  for (const id of [focusId, bare]) {
    const q = CSS.escape(id);
    const el =
      root.querySelector<HTMLElement>(`[data-review-id="${q}"]`) ??
      root.querySelector<HTMLElement>(`#thread-${q}, #proposal-${q}`) ??
      root.querySelector<HTMLElement>(`[data-review-places~="${q}"]`);
    if (el) return el.closest<HTMLElement>('[data-review-id]') ?? el;
  }
  return null;
}

/**
 * The panel round the three lists, in the workspace's right drawer: a header that counts, a
 * filter that shows one list or all of them, and a listener on the workspace bus, so that a click
 * on a highlight, or Comment and Suggest on a selection, lands on the right card or form.
 */
export function ReviewPanel({ children }: { children: ReactNode }) {
  const [counts, setCounts] = useState<Record<Counted, number | null>>({
    comments: null,
    changes: null,
    language: null,
  });
  const [shown, setShown] = useState<ReviewTab>('all');
  const [focus, setFocus] = useState<{ id: string; seq: number } | null>(null);
  const [request, setRequest] = useState<ReviewRequest | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const report = useCallback(
    (kind: Counted, n: number | null) =>
      setCounts((c) => (c[kind] === n ? c : { ...c, [kind]: n })),
    [],
  );
  const total = useMemo(
    () => Object.values(counts).reduce<number>((a, n) => a + (n ?? 0), 0),
    [counts],
  );
  // Not before the comments and the changes have arrived: until then the header keeps the
  // server's count rather than showing 0.
  const loaded = counts.comments !== null && counts.changes !== null;
  useEffect(() => {
    if (loaded) window.dispatchEvent(new CustomEvent('paperweave:review-count', { detail: total }));
  }, [loaded, total]);

  useEffect(
    () =>
      onOpenDrawer((req) => {
        if (req.mode !== 'review') return;
        seq.current += 1;
        let tab: ReviewTab | undefined = req.tab;
        if (req.focusId && root.current) {
          const card = findCard(root.current, req.focusId);
          const section = card?.closest('section')?.id;
          const holds = section ? TAB_OF_SECTION[section] : undefined;
          if (card?.dataset.reviewId) setFocus({ id: card.dataset.reviewId, seq: seq.current });
          // The card's own list wins over a tab that would hide it.
          if (holds && tab !== 'all') tab = holds;
        }
        if (!tab && req.action === 'comment') tab = 'comments';
        if (!tab && (req.action === 'propose' || req.action === 'review')) tab = 'changes';
        if (tab) setShown(tab);
        if (req.action && req.action !== 'fix')
          setRequest({
            seq: seq.current,
            action: req.action,
            selection: req.selection,
            prompt: req.prompt,
          });
      }),
    [],
  );

  // The card asked for is scrolled to once it is drawn (the drawer it is in may still be closed),
  // and marked for a few seconds.
  useEffect(() => {
    if (!focus) return;
    let stopWaiting = () => {};
    const frame = requestAnimationFrame(() => {
      const card = root.current?.querySelector<HTMLElement>(
        `[data-review-id="${CSS.escape(focus.id)}"]`,
      );
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (card)
        stopWaiting = scrollIntoViewWhenDrawn(card, {
          block: 'center',
          behavior: reduced ? 'auto' : 'smooth',
        });
    });
    const timer = setTimeout(() => setFocus((now) => (now === focus ? null : now)), 4000);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stopWaiting();
    };
  }, [focus]);

  const view = useMemo<View>(
    () => ({ shown, focused: focus?.id ?? null, request }),
    [shown, focus, request],
  );
  return (
    <Counts.Provider value={report}>
      <ViewContext.Provider value={view}>
        <div className="review" data-review data-shown={shown} ref={root}>
          <div className="review-head">
            <p className="review-title">
              <span>Review</span>
              <span className="review-total">{total} open in this file</span>
            </p>
            <div role="group" aria-label="Show" className="review-filter">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={shown === f.key}
                  onClick={() => {
                    setShown(f.key);
                    // The lists start at the top of the drawer again.
                    requestAnimationFrame(() =>
                      root.current
                        ?.querySelector('section:not([hidden])')
                        ?.scrollIntoView({ block: 'nearest' }),
                    );
                  }}
                >
                  {f.label}
                  {f.key !== 'all' && counts[f.key] !== null && (
                    <span className="review-count">{counts[f.key]}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
          {children}
        </div>
      </ViewContext.Provider>
    </Counts.Provider>
  );
}
