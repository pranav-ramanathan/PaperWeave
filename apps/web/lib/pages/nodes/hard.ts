// A hard block drawn from the PDF (DESIGN 4.6): TikZ, a table, a figure, a listing, anything the
// projection cannot draw. Its place on the paper is a rectangle of the last good build, cut out of
// the PDF by crops.ts, shown at the size the build gave it (so nothing moves when the picture
// arrives). Four looks, from `cropState`:
//
// - `source`   never built: the block's own source, as text;
// - `fresh`    the picture, nothing else;
// - `stale`    the text was edited: the old picture stays, with a thin progress line under it
//              until the build that includes the edit, which then swaps it in whole;
// - `failed`   that build did not compile: the picture stays, and the line says so and links to
//              the log.
//
// A picture that cannot be drawn leaves what is shown as it was (or the source, if nothing was
// shown yet) and says so. Far from the window, the canvases are emptied but keep their size.
import {
  type BuildNow,
  type CropState,
  cropScale,
  cropState,
  type Crops,
  type Rect,
} from '../crops';
import type { PdfDocLike } from '../pdfdoc';

export type HardPiece = { readonly kind: 'hard' };

export type HardProps = {
  /** The build the pieces are from, and its open PDF. */
  build: string | null;
  doc: Promise<PdfDocLike> | null;
  /** The block's rectangles, one per page (from `matchRects`), or null when it was never built. */
  pieces: readonly Rect[] | null;
  /** blockHash() of the block's text now, and the text itself (for `source`). */
  hash: string;
  source: string;
  build_now: BuildNow;
  /** Where the log of the latest build is, for `failed`. */
  logUrl: string | null;
  /** CSS pixels to a PDF point on the sheet. */
  pxPerPt: number;
  /** False while the block is far from the window. */
  near: boolean;
  env: string;
};

export type Hard = {
  el: HTMLElement;
  state(): CropState;
  update(props: HardProps): void;
  destroy(): void;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
};

export function drawHard(crops: Crops, first: HardProps): Hard {
  const root = el('figure', 'pg-hard');
  root.style.margin = '0';
  root.style.position = 'relative';
  const body = el('div', 'pg-hard-body');
  const line = el('div', 'pg-hard-line');
  line.style.minHeight = '0';
  root.append(body, line);

  let props = first;
  let wanted = 0; // a drawing made for an older request is not painted
  let shown = '';
  let canvases: HTMLCanvasElement[] = [];
  let sourceEl: HTMLPreElement | null = null;
  let broken = false;
  let current: CropState = 'source';

  const paintCanvas = (c: HTMLCanvasElement, b: ImageBitmap) => {
    c.width = b.width;
    c.height = b.height;
    c.getContext('2d')?.drawImage(b, 0, 0);
  };

  /** The canvases, one per piece, sized as the build gave them. They are kept while the pieces are the same. */
  function frame(pieces: readonly Rect[]) {
    const id = pieces.map((r) => `${r.page}:${r.w}x${r.h}`).join(',') + `@${props.pxPerPt}`;
    if (canvases.length === pieces.length && id === shown) return;
    canvases.forEach((c) => c.remove());
    canvases = pieces.map((r) => {
      const c = el('canvas', 'pg-hard-crop');
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', `${props.env} block, drawn from the compiled PDF`);
      c.style.display = 'block';
      c.style.width = `${r.w * props.pxPerPt}px`;
      c.style.height = `${r.h * props.pxPerPt}px`;
      c.style.background = '#fff';
      body.append(c);
      return c;
    });
    shown = id;
  }

  function render() {
    const p = props;
    current = cropState({ pieces: p.pieces, hash: p.hash, build: p.build_now });
    root.dataset.state = current;
    if (broken && canvases.every((c) => !c.width)) current = 'source';
    line.replaceChildren();
    line.removeAttribute('role');
    line.removeAttribute('aria-label');
    line.style.cssText = '';
    if (current === 'source' || !p.pieces) {
      canvases.forEach((c) => c.remove());
      canvases = [];
      shown = '';
      if (!sourceEl) {
        sourceEl = el('pre', 'pg-hard-source');
        body.append(sourceEl);
      }
      sourceEl.textContent = p.source;
      if (broken) line.textContent = 'This picture could not be drawn.';
      return;
    }
    sourceEl?.remove();
    sourceEl = null;
    frame(p.pieces);
    if (current === 'stale') {
      line.setAttribute('role', 'progressbar');
      line.setAttribute('aria-label', 'Redrawing after your edit');
      line.style.height = '2px';
      line.style.background =
        'linear-gradient(90deg, transparent, currentColor, transparent) 0 0 / 40% 100% no-repeat';
      line.style.color = '#146ee0';
    } else if (current === 'failed') {
      line.setAttribute('role', 'status');
      if (p.logUrl) {
        const a = el('a', 'pg-hard-log');
        a.href = p.logUrl;
        a.target = '_blank';
        a.rel = 'noreferrer';
        a.textContent = 'This did not compile';
        line.append(a);
      } else line.textContent = 'This did not compile';
    } else if (broken) line.textContent = 'This picture could not be drawn.';
    paint();
  }

  /** Draw each piece (the cache first), and swap it in only when it is ready. */
  function paint() {
    const p = props;
    const mine = ++wanted;
    if (!p.pieces || !p.build || !p.doc) return;
    p.pieces.forEach((r, i) => {
      const c = canvases[i];
      if (!c) return;
      if (!p.near) {
        // Far: free the pixels, keep the size (the style sheet's, not the canvas's own).
        if (c.width) c.width = c.height = 0;
        return;
      }
      const scale = cropScale(p.pxPerPt, window.devicePixelRatio, r);
      const have = crops.peek(p.build!, r, scale);
      if (have) return paintCanvas(c, have);
      crops.draw(p.build!, p.doc!, r, scale).then(
        (b) => {
          if (mine !== wanted) return;
          paintCanvas(c, b);
          if (broken) {
            broken = false;
            render();
          }
        },
        () => {
          if (mine !== wanted) return;
          broken = true;
          render();
        },
      );
    });
  }

  render();
  return {
    el: root,
    state: () => current,
    update(next) {
      const rebuilt = next.build !== props.build || next.pieces !== props.pieces;
      props = next;
      if (rebuilt) broken = false;
      render();
    },
    destroy() {
      wanted++;
      root.remove();
    },
  };
}

/** Tell `onChange` when `el` comes within 1.5 screens of the window (or `root`). Returns the stop. */
export function watchNear(
  target: Element,
  onChange: (near: boolean) => void,
  root: Element | null = null,
): () => void {
  const watch = new IntersectionObserver(
    (seen) => onChange(seen[seen.length - 1]!.isIntersecting),
    {
      root,
      rootMargin: '150% 0px',
    },
  );
  watch.observe(target);
  return () => watch.disconnect();
}
