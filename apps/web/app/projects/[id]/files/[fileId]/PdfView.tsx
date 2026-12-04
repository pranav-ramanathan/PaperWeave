'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { intoWindow } from '../../../../../lib/pdfsync';
import { wordIn, wordSpan } from '../../../../../lib/pdfword';

/**
 * A place on a page, in PDF points from the page's top-left corner. `left` and `width` are the
 * line of text's own extent, when known: a band is then only as wide as that, not the page.
 */
export type Mark = {
  page: number;
  x: number;
  y: number;
  height: number;
  left?: number;
  width?: number;
};

/** A point on a page, in PDF points from its top-left corner, y downwards. */
export type Spot = { page: number; x: number; y: number };

/** How long a click waits to be sure it is not the first of a double-click. */
const SINGLE_CLICK_MS = 250;
/** A press and release further apart than this, in pixels, is a drag (a selection), not a click. */
const DRAG_PX = 4;

/** The sizes the pages can be shown at, as a share of the pane's width. */
export const ZOOMS = [1, 1.25, 1.5, 2, 3];
export const ZOOM_KEY = 'paperweave.pdfzoom';
/** Sent on the window by the divider's `←` button: go to the text for the middle of the pages. */
export const SYNC_BACKWARD_EVENT = 'paperweave:sync-backward';
/** A page's picture is never more than this many pixels: a canvas beyond it fails or crawls. */
const MAX_PIXELS = 12_000_000;
/** The pages' holders are made this many milliseconds' worth at a time (see PdfView). */
const SLICE_MS = 8;

/**
 * Wait for the browser's next task: what is waiting goes first (a page to draw, a message from
 * the PDF worker, a key pressed). A message, not a timer: a hidden tab holds timers back to one a
 * second or less, and the pages would take minutes to be made there.
 */
const nextTask = () =>
  new Promise<void>((go) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      go();
    };
    port2.postMessage(null);
  });

/**
 * The size of the pages, kept by the pane that holds the toolbar (BuildPane.tsx) and given to
 * PdfView. What was chosen before is read after mount, so that the first draw matches the
 * server's; it is remembered in this browser.
 */
export function usePdfZoom() {
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(ZOOM_KEY));
      if (ZOOMS.includes(saved)) setZoom(saved);
    } catch {
      // Without storage the size is not remembered; nothing else is lost.
    }
  }, []);
  const choose = useCallback((z: number) => {
    setZoom(z);
    try {
      localStorage.setItem(ZOOM_KEY, String(z));
    } catch {
      // Without storage the size is not remembered; nothing else is lost.
    }
  }, []);
  const step = ZOOMS.indexOf(zoom);
  const canZoomOut = step > 0;
  const canZoomIn = step < ZOOMS.length - 1;
  return {
    zoom,
    // Sizes are of the width that fits (1 is that width): 100% there, beside the Fit button.
    zoomLabel: `${Math.round(zoom * 100)}%`,
    isFitWidth: zoom === 1,
    canZoomOut,
    canZoomIn,
    onZoomOut: () => canZoomOut && choose(ZOOMS[step - 1]!),
    onZoomIn: () => canZoomIn && choose(ZOOMS[step + 1]!),
    onFitWidth: () => zoom !== 1 && choose(1),
  };
}

/** The word under a double-click in a page's text layer, if the click was on a word itself. */
function wordClicked(e: MouseEvent, holder: HTMLElement): string | undefined {
  const doc = document as Document & {
    caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?(x: number, y: number): Range | null;
  };
  let node: Node | null | undefined;
  let offset = 0;
  const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
  if (pos) [node, offset] = [pos.offsetNode, pos.offset];
  else {
    const r = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (r) [node, offset] = [r.startContainer, r.startOffset];
  }
  if (!(node instanceof Text) || !holder.querySelector('.textLayer')?.contains(node)) return;
  const span = wordSpan(node.data, offset);
  if (!span) return;
  // The caret is the nearest place to the click, also from a blank part of the page: only a
  // click on the word's own words counts.
  const range = document.createRange();
  range.setStart(node, span.from);
  range.setEnd(node, span.to);
  const on = [...range.getClientRects()].some(
    (q) =>
      e.clientX >= q.left - 2 &&
      e.clientX <= q.right + 2 &&
      e.clientY >= q.top - 2 &&
      e.clientY <= q.bottom + 2,
  );
  return (on && wordIn(node.data, offset)) || undefined;
}

/**
 * A PDF drawn page by page, so that a place on a page can be pointed at and a double-click on a
 * page says where it was. A page is drawn when it comes near the window, with its words laid
 * over the picture of it: they can be selected, and a screen reader reads them.
 */
export default function PdfView(props: {
  src: string;
  mark: Mark | null;
  /**
   * `nearest`: the place is a guess at the middle of the pane, so the nearest thing will do.
   * `word`: the word that was clicked, which stays in the browser.
   */
  onPick(page: number, x: number, y: number, nearest?: boolean, word?: string): void;
  /** Set to a way of picking the place in the middle of what the pane is showing. */
  middle: { current: () => void };
  /** The size of the pages, as a share of the pane's width: one of `ZOOMS` (see `usePdfZoom`). */
  zoom: number;
  /**
   * Given only where editing in the PDF is on (PdfEdit.tsx): a single plain click on a page, once
   * it is clear it is not a double-click, says where it was. Without it no listener is added.
   */
  onEditAt?(page: number, x: number, y: number): void;
  /** A piece just edited, marked until a new PDF is shown. */
  pending?: Spot | null;
  /** Told once `mark` is on its page: what is said about it waits for this. */
  onMarked?(mark: Mark): void;
}) {
  const { src, mark, zoom, pending } = props;
  const host = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState(false);
  const [drawn, setDrawn] = useState('');
  const pick = useRef(props.onPick);
  pick.current = props.onPick;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // A place is waiting to be pointed at: the pages still to be made are made at once, not a slice
  // at a time with the browser let go in between, for the place's page cannot be shown before.
  const marking = useRef(!!mark);
  marking.current = !!mark;
  const marked = useRef(props.onMarked);
  marked.current = props.onMarked;
  // Set by the effect that draws the pages: puts the words and the pictures right for the
  // width the pages now have.
  const refit = useRef<() => void>(() => {});
  // Set by the same effect: has a page say what size it is, so that a place on it can be found.
  const measure = useRef<(n: number) => Promise<void>>(async () => {});

  useEffect(() => {
    let stop = false;
    let close = () => {};
    setProblem(false);
    void (async () => {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      const task = pdfjs.getDocument({ url: src });
      close = () => void task.destroy();
      const doc = await task.promise;
      if (stop || !host.current) return;
      // The new pages are made beside the old and swapped in whole, so that a rebuilt PDF
      // appears where the old one was scrolled to.
      const pages = document.createElement('div');
      pages.style.width = `${zoomRef.current * 100}%`;
      // Only the pages near the window keep their picture: a page is a large canvas, and a long
      // paper read through would otherwise hold every one of them.
      const near = new Set<HTMLElement>();
      const busy = new Set<HTMLElement>();
      const watch = new IntersectionObserver(
        (seen) => {
          for (const s of seen) {
            const holder = s.target as HTMLElement;
            if (s.isIntersecting) near.add(holder);
            else near.delete(holder);
            void settle(holder);
          }
        },
        { root: host.current, rootMargin: '100% 0px' },
      );
      const destroy = close;
      close = () => {
        watch.disconnect();
        destroy();
      };
      const release = (holder: HTMLElement) => {
        const canvas = holder.querySelector('canvas')!;
        canvas.width = canvas.height = 0;
        delete holder.dataset.drawn;
        delete holder.dataset.at;
      };
      // A picture is right only if it was drawn at the width the page has now.
      const current = (holder: HTMLElement) =>
        holder.dataset.drawn === 'yes' && holder.dataset.at === String(holder.clientWidth);
      // One page at a time is drawn or released: PDF.js refuses a second render() on a canvas
      // that is still being drawn, as happens when a page leaves and comes back.
      const settle = async (holder: HTMLElement) => {
        if (busy.has(holder)) return;
        busy.add(holder);
        try {
          if (near.has(holder) && !current(holder)) await draw(holder);
          else if (!near.has(holder) && holder.dataset.drawn === 'yes') release(holder);
        } finally {
          busy.delete(holder);
        }
        const wrong = near.has(holder) ? !current(holder) : holder.dataset.drawn === 'yes';
        if (!stop && wrong && holder.clientWidth > 0) void settle(holder);
      };
      // A page's own size, once, the first time it is wanted. Until then it has the first page's.
      const measured = async (holder: HTMLElement) => {
        if (holder.dataset.sized === 'yes') return;
        const page = await doc.getPage(Number(holder.dataset.page));
        if (stop || holder.dataset.sized === 'yes') return;
        const { width, height } = page.getViewport({ scale: 1 });
        holder.dataset.width = String(width);
        holder.dataset.height = String(height);
        holder.style.aspectRatio = `${width} / ${height}`;
        holder.dataset.sized = 'yes';
      };
      const draw = async (holder: HTMLElement) => {
        await measured(holder);
        const page = await doc.getPage(Number(holder.dataset.page));
        if (stop) return;
        // The picture's canvas is made when the page is first drawn, not with the thousands that
        // never are.
        let canvas = holder.querySelector('canvas');
        if (!canvas) holder.prepend((canvas = document.createElement('canvas')));
        const width = holder.clientWidth;
        const natural = page.getViewport({ scale: 1 });
        const fitted = width / natural.width;
        const [cssW, cssH] = [width, natural.height * fitted];
        if (!(cssW * cssH > 0)) return;
        holder.dataset.at = String(width);
        // Sharp on dense screens, but not more than twice the size, and not more pixels than
        // a canvas can be trusted with: a page enlarged to 300% is a very large picture.
        const scale =
          fitted * Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (cssW * cssH)));
        const viewport = page.getViewport({ scale });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvas, viewport }).promise.catch(() => {});
        page.cleanup();
        // The page's words, invisible, each where the picture shows it. They stay when the
        // picture is released, so that what was read can still be selected and read aloud.
        const size = holder.clientWidth / natural.width;
        const old = holder.querySelector<HTMLElement>('.textLayer');
        if (old) {
          old.style.setProperty('--total-scale-factor', String(size));
          holder.dataset.drawn = 'yes';
          return;
        }
        const words = document.createElement('div');
        words.className = 'textLayer';
        words.style.setProperty('--total-scale-factor', String(size));
        holder.append(words);
        await new pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: words,
          viewport: page.getViewport({ scale: size }),
        })
          .render()
          .catch(() => {});
        holder.dataset.drawn = 'yes';
      };
      // A paper can have tens of thousands of pages, so only the first is asked for its size:
      // the rest are made like it, and each says what it really is when it is first needed.
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      const like = document.createElement('div');
      like.className = 'pdf-page';
      like.dataset.width = String(first.width);
      like.dataset.height = String(first.height);
      like.style.aspectRatio = `${first.width} / ${first.height}`;
      like.setAttribute('role', 'group');
      pages.addEventListener('dblclick', (e) => {
        const holder = (e.target as Element).closest<HTMLElement>('.pdf-page');
        // A page that has not said what size it is has not been looked at.
        if (!holder || holder.dataset.sized !== 'yes') return;
        const box = holder.getBoundingClientRect();
        pick.current(
          Number(holder.dataset.page),
          ((e.clientX - box.left) / box.width) * Number(holder.dataset.width),
          ((e.clientY - box.top) / box.height) * Number(holder.dataset.height),
          false,
          wordClicked(e, holder),
        );
      });
      if (stop) return;
      measure.current = async (n) => {
        const holder = pages.children[n - 1] as HTMLElement | undefined;
        if (holder) await measured(holder);
      };
      // The words follow the page's width at once, also on a page whose picture was let go;
      // the pictures of the pages that are near are drawn again at the new width.
      const fit = () => {
        for (const holder of pages.children as Iterable<HTMLElement>) {
          const words = holder.querySelector<HTMLElement>('.textLayer');
          if (words && holder.clientWidth > 0)
            words.style.setProperty(
              '--total-scale-factor',
              String(holder.clientWidth / Number(holder.dataset.width)),
            );
          void settle(holder);
        }
      };
      refit.current = fit;
      // The pane changes width with the window; the pages follow.
      let width = host.current.clientWidth;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const resized = new ResizeObserver(() => {
        const now = host.current?.clientWidth ?? width;
        if (now === width) return;
        width = now;
        clearTimeout(timer);
        timer = setTimeout(fit, 150);
      });
      resized.observe(host.current);
      const before = close;
      close = () => {
        resized.disconnect();
        clearTimeout(timer);
        refit.current = () => {};
        measure.current = async () => {};
        before();
      };
      // Making a holder for every page takes time in proportion to the pages (a second for tens
      // of thousands on a fast machine), and the first page must not wait for it. They are made
      // a few milliseconds' worth at a time, with the browser free in between to draw. On a
      // first open the pages are shown at once, and the first is drawn while the rest are made.
      // Once a place is asked for ("Show in PDF"), the rest are made in one go: on a busy machine
      // the slices took twenty seconds to reach page 30,001, and the place waited for all of them.
      // A rebuilt PDF keeps the old pages on show until the new ones are all made, and then
      // swaps them in whole, so that it appears where the old one was scrolled to.
      const swapWhole = host.current.childElementCount > 0;
      if (!swapWhole) host.current.replaceChildren(pages);
      let made = 0;
      for (;;) {
        const until = performance.now() + SLICE_MS;
        do {
          const holder = like.cloneNode() as HTMLElement;
          holder.dataset.page = String(++made);
          holder.setAttribute('aria-label', `Page ${made} of ${doc.numPages}`);
          pages.append(holder);
          if (!swapWhole) watch.observe(holder);
        } while (made < doc.numPages && (marking.current || performance.now() < until));
        if (made >= doc.numPages) break;
        await nextTask();
        if (stop) return;
      }
      if (swapWhole) {
        host.current.replaceChildren(pages);
        for (const holder of pages.children) watch.observe(holder);
      }
      // Now a place on any page can be pointed at.
      setDrawn(src);
    })().catch(() => !stop && setProblem(true));
    return () => {
      stop = true;
      close();
    };
  }, [src]);

  // A single click on a page edits what is there (PdfEdit.tsx). Only a plain click counts: not a
  // drag, not one that leaves text selected, not one with a modifier key, and not the first click
  // of a double-click, which still goes to the source as before. This is a pointer shortcut only:
  // from the keyboard the same pieces are edited in the Source or Visual view.
  const editAt = useRef(props.onEditAt);
  editAt.current = props.onEditAt;
  const editing = !!props.onEditAt;
  useEffect(() => {
    const el = host.current;
    if (!editing || !el || drawn !== src) return;
    let down: { x: number; y: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const selected = () => !!window.getSelection()?.toString().trim();
    const press = (e: PointerEvent) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const click = (e: MouseEvent) => {
      cancel();
      const from = down;
      down = null;
      if (e.button !== 0 || e.detail !== 1 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
        return;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) >= DRAG_PX) return;
      const holder = (e.target as Element).closest<HTMLElement>('.pdf-page');
      if (!holder || holder.dataset.sized !== 'yes' || selected()) return;
      // Where the click was, as the double-click reckons it, taken now: the pane may scroll.
      const box = holder.getBoundingClientRect();
      const page = Number(holder.dataset.page);
      const x = ((e.clientX - box.left) / box.width) * Number(holder.dataset.width);
      const y = ((e.clientY - box.top) / box.height) * Number(holder.dataset.height);
      timer = setTimeout(() => {
        timer = undefined;
        if (!selected()) editAt.current?.(page, x, y);
      }, SINGLE_CLICK_MS);
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('click', click);
    el.addEventListener('dblclick', cancel);
    return () => {
      cancel();
      el.removeEventListener('pointerdown', press);
      el.removeEventListener('click', click);
      el.removeEventListener('dblclick', cancel);
    };
  }, [editing, drawn, src]);

  // A piece just edited: a quiet outline where it was clicked, until the new PDF replaces it.
  useEffect(() => {
    const el = host.current;
    if (!el || !pending || drawn !== src) return;
    const holder = el.querySelector<HTMLElement>(`[data-page="${pending.page}"]`);
    if (!holder) return;
    const spot = document.createElement('div');
    let gone = false;
    void measure
      .current(pending.page)
      .catch(() => {})
      .then(() => {
        if (gone) return;
        spot.className = 'pdf-pending';
        spot.setAttribute('aria-hidden', 'true');
        spot.style.left = `${(100 * pending.x) / Number(holder.dataset.width)}%`;
        spot.style.top = `${(100 * pending.y) / Number(holder.dataset.height)}%`;
        holder.append(spot);
      });
    return () => {
      gone = true;
      spot.remove();
    };
  }, [pending, drawn, src]);

  // A new size: the pages take it, the place that was in the middle of the pane stays there,
  // and the words and pictures are put right for the new width.
  const shown = useRef(1);
  useEffect(() => {
    const el = host.current;
    const pages = el?.firstElementChild as HTMLElement | null;
    if (!el || !pages || drawn !== src || shown.current === zoom) {
      if (pages && drawn === src) shown.current = zoom;
      return;
    }
    shown.current = zoom;
    const down = (el.scrollTop + el.clientHeight / 2) / (el.scrollHeight || 1);
    const across = (el.scrollLeft + el.clientWidth / 2) / (el.scrollWidth || 1);
    pages.style.width = `${zoom * 100}%`;
    el.scrollTop = down * el.scrollHeight - el.clientHeight / 2;
    el.scrollLeft = across * el.scrollWidth - el.clientWidth / 2;
    refit.current();
  }, [zoom, drawn, src]);

  // For going from the PDF to the text without a pointer: the pane is scrolled with the
  // keyboard until the passage is in the middle of it, and this picks what is there.
  const middle = () => {
    const el = host.current;
    const pages = [...(el?.querySelectorAll<HTMLElement>('.pdf-page') ?? [])];
    if (!el || !pages.length) return;
    const at = el.scrollTop + el.clientHeight / 2;
    // The page the middle falls on, or the nearest if it falls between two.
    const far = (p: HTMLElement) =>
      at < p.offsetTop ? p.offsetTop - at : Math.max(0, at - p.offsetTop - p.offsetHeight);
    const holder = pages.reduce((best, p) => (far(p) < far(best) ? p : best));
    const [width, height] = [Number(holder.dataset.width), Number(holder.dataset.height)];
    const down = Math.min(1, Math.max(0, (at - holder.offsetTop) / holder.offsetHeight));
    pick.current(Number(holder.dataset.page), width / 2, down * height, true);
  };
  props.middle.current = middle;
  // The divider's `←` button (files/layout.tsx) asks for the same, by an event on the window.
  const middleRef = useRef(middle);
  middleRef.current = middle;
  useEffect(() => {
    const go = () => middleRef.current();
    window.addEventListener(SYNC_BACKWARD_EVENT, go);
    return () => window.removeEventListener(SYNC_BACKWARD_EVENT, go);
  }, []);

  // Point at the place: bring its page into view and lay a band over the line.
  useEffect(() => {
    const el = host.current;
    if (!el || !mark || drawn !== src) return;
    const holder = el.querySelector<HTMLElement>(`[data-page="${mark.page}"]`);
    if (!holder) return;
    const band = document.createElement('div');
    let gone = false;
    // The page says what size it is first: only the pages that were looked at have.
    void measure
      .current(mark.page)
      .catch(() => {})
      .then(() => {
        if (gone) return;
        const height = Number(holder.dataset.height);
        band.className = 'pdf-mark';
        band.dataset.page = String(mark.page);
        band.style.top = `${(100 * mark.y) / height}%`;
        band.style.height = `${(100 * mark.height) / height}%`;
        // As wide as the line's column, when that is known, not the whole page.
        const wide = Number(holder.dataset.width);
        const narrow = mark.left !== undefined && mark.width !== undefined && mark.width > 0;
        if (narrow) {
          band.style.left = `${(100 * mark.left!) / wide}%`;
          band.style.right = 'auto';
          band.style.width = `${(100 * mark.width!) / wide}%`;
        }
        holder.append(band);
        marked.current?.(mark);
        const top = holder.offsetTop + (holder.offsetHeight * mark.y) / height;
        // Sideways too, when the pages are wider than the pane: the band's middle in the middle.
        const across =
          narrow && el.scrollWidth > el.clientWidth
            ? holder.offsetLeft + (holder.offsetWidth * (mark.left! + mark.width! / 2)) / wide
            : null;
        el.scrollTo({
          top: Math.max(0, top - el.clientHeight / 3),
          ...(across !== null && { left: Math.max(0, across - el.clientWidth / 2) }),
        });
        // In a narrow window the pane is under the editor, off the screen: the band was shown to
        // nobody. Only the window is moved, and only when the band is not on the screen.
        const at = band.getBoundingClientRect();
        const by = intoWindow(at.top, at.bottom, window.innerHeight);
        if (by) window.scrollBy({ top: by });
      });
    return () => {
      gone = true;
      band.remove();
    };
  }, [mark, drawn, src]);

  return (
    <>
      {problem && (
        <p role="alert">
          The PDF could not be shown here. Open it in a new tab from the toolbar above.
        </p>
      )}
      {/* Reachable from the keyboard, so that it can be scrolled and read without a pointer. */}
      <div className="pdf" ref={host} tabIndex={0} role="region" aria-label="Pages of the PDF" />
    </>
  );
}
