// The feel check's recorder (tests/e2e/pages-feel.spec.ts): installed in the page, it writes down
// what the page draws on every frame, from inside the page, without scrolling or taking a picture.
//
// Each frame is read after the frame's own work is done: a ResizeObserver on an element of its own,
// whose width it changes in every animation frame, is called after every requestAnimationFrame
// callback of the page and after layout, just before paint. So what it reads is what is painted
// (a callback of the page's own that ran after the recorder's would otherwise go unseen).
//
// For every sheet in the window (or every sheet, for a snapshot), each drawn row of text: its box,
// its baseline and size, its text, its block, how wide its word spaces are drawn against the face's
// own space, and, where it is in the window, whether something else is on top of it at three points
// of it (a hit test) or an ancestor clips it. Also the caret and the character before it, the
// builds the page says each part is drawn from, and anything on a sheet that a PDF does not print.
// Lengths are PDF points from the sheet's top-left (the sheets are drawn at 96/72 px a point).
//
// A frame that is the same as the one before is not kept again; `frames` counts them all.
// Self-contained: Playwright sends the function's text to the page, so it may use nothing outside it.

/** A row of drawn text (a line), a text field's line, a box of text, or a picture. */
export type Row = {
  /** The galley's child the row is in, by place. */
  block: number;
  kind: 'line' | 'box' | 'field' | 'picture' | 'folio';
  sheet: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Baseline and font size; for a picture, its bottom and 0. */
  base: number;
  size: number;
  text: string;
  /** The block is wider than this (points): a block set across the page. */
  bw: number;
  /** The narrowest and widest word space drawn, as shares of the face's own space. */
  space?: number;
  spaceMax?: number;
  /** In the window: of three points of the row, how many have something else on top. */
  covered?: number;
  /** What is on top of it, where something is: its tag and classes. */
  coveredBy?: string;
  /** An ancestor clips the row. */
  clipped?: boolean;
  /**
   * A row drawn from the PDF's own runs (a reference list, P52): the left and right edges the PDF
   * prints it with. TeX may set such a line a little past its column (a hyphen or a comma hung
   * into the margin by microtype); drawn there, it is where the PDF has it.
   */
  printed?: { left: number; right: number };
};

export type Caret = {
  sheet: number;
  x: number;
  top: number;
  bottom: number;
  /** The caret is inside the window. */
  inWindow: boolean;
  /** The block's text before the caret (its last 40 characters) and the block. */
  before: string;
  block: number;
  /** The right edge and middle height of the character before the caret, on the same sheet. */
  charRight: number | null;
  charMid: number | null;
};

/** The builds the page says it is drawn from. */
export type Marks = {
  settled: string;
  newest: string;
  printed: string;
  notes: string;
  look: string;
  pending: string;
  /** The builds of the pictures (crops) drawn. */
  crops: string[];
};

/** Something on a sheet that a PDF does not print. */
export type Foreign = { sheet: number; what: string; text: string };

export type Frame = {
  t: number;
  label: string;
  rows: Row[];
  caret: Caret | null;
  marks: Marks;
  foreign: Foreign[];
  /** Number of galley children, including blocks outside the window. */
  blockCount?: number;
  /** The sheets read (in the window, or all for a snapshot). */
  sheets: number[];
  /** A snapshot reads every sheet, including any outside the window. */
  allSheets?: boolean;
};

export type RecorderApi = {
  /** Record every frame from now on, labelled. */
  start(label: string): void;
  /** Stop and hand over the frames kept, and how many frames there were in all. */
  stop(): { frames: Frame[]; seen: number };
  /** Every sheet, now (no hit tests out of the window). */
  snapshot(label: string): Frame;
  /** Resolves once `n` frames in a row have drawn the same (true), or after `most` frames (false). */
  still(n: number, most: number): Promise<boolean>;
};

/** Installs `window.__feel`. Run in the page with `page.evaluate(installRecorder)`. */
export function installRecorder() {
  const w = window as unknown as { __feel?: RecorderApi };
  if (w.__feel) return;
  // Which line map the picture feed asks for (the spec answers it in its own place: answers.ts).
  // The picture feed asks for the builds list and for a map from the same place in its code
  // (hardfeed.ts `get`); the settler and the citations ask only for maps, the build pane only for
  // the list. A map asked for from where the list was asked for carries an `x-feel-pictures`
  // header, which the spec takes off before the request goes on.
  const listers = new Set<string>();
  const fetch0 = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, location.href).pathname;
    // The caller's frame: the first is this function's.
    const from = (new Error().stack ?? '').split('\n')[2] ?? '';
    if (/\/builds$/.test(path)) listers.add(from);
    else if (/\/builds\/[^/]+\/lines$/.test(path) && listers.has(from)) {
      const headers = new Headers(init?.headers);
      headers.set('x-feel-pictures', '1');
      return fetch0(input, { ...init, headers });
    }
    return fetch0(input, init);
  };
  const VIEW = '[data-testid="pages-view"]';
  const PT = 72 / 96;
  const canvas = document.createElement('canvas').getContext('2d')!;
  const fontCache = new Map<string, { space: number; ascent: number; descent: number }>();
  const faceOf = (cs: CSSStyleDeclaration) => {
    // (Its variant is left out: the page turns ligatures off, `none`, which a font shorthand does
    // not take.)
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // Measured as the element draws it: where it is drawn unhinted (`text-rendering`), each glyph
    // at its design width; else rounded as the browser rounds it.
    const precise = cs.textRendering.toLowerCase() === 'geometricprecision';
    const key = `${precise ? 'precise ' : ''}${font}`;
    let f = fontCache.get(key);
    if (!f) {
      canvas.font = font;
      canvas.textRendering = precise ? 'geometricPrecision' : 'auto';
      const m = canvas.measureText('x');
      f = {
        space: canvas.measureText(' ').width,
        ascent: m.fontBoundingBoxAscent,
        descent: m.fontBoundingBoxDescent,
      };
      // A face still loading measures as its fallback: not kept, measured again next time.
      let loaded: boolean;
      try {
        loaded = document.fonts.check(font);
      } catch {
        loaded = false;
      }
      if (loaded) fontCache.set(key, f);
    }
    return f;
  };
  const spaceShare = (text: string, cs: CSSStyleDeclaration, space: number, scale = 1) => {
    if (!(space > 0) || !/\S[ \u00a0]+\S/.test(text)) return NaN;
    const spacing = parseFloat(cs.wordSpacing) || 0;
    return +(((space + spacing) * scale) / space).toFixed(3);
  };
  const words = (el: Node): string => {
    if (el.nodeType === 3) return el.nodeValue ?? '';
    if (!(el instanceof Element)) return '';
    if (el.classList.contains('katex-mathml')) return '';
    // Hidden from readers but drawn: the rest of a hyphenated word, the maths as drawn.
    if (
      el.getAttribute('aria-hidden') === 'true' &&
      !el.classList.contains('pg-l') &&
      !el.classList.contains('katex-html')
    )
      return '';
    return [...el.childNodes].map(words).join('');
  };
  const clean = (s: string) => s.replace(/[\u200b\u2060\u00ad]/g, '').replace(/\s+/g, ' ');

  type SheetBox = { n: number; r: DOMRect };
  const read = (label: string, all: boolean): Frame => {
    const view = document.querySelector(VIEW);
    const root = view?.querySelector('.pg-root') as HTMLElement | null;
    const galley = view?.querySelector('.pg-galley:not(.pg-probe)') as HTMLElement | null;
    const marks: Marks = {
      settled: root?.dataset.settled ?? '',
      newest: root?.dataset.newest ?? '',
      printed: root?.dataset.printed ?? '',
      notes: root?.dataset.notes ?? '',
      look: view?.getAttribute('data-look') ?? '',
      pending: view?.getAttribute('data-pending') ?? '',
      crops: [],
    };
    const empty: Frame = {
      t: performance.now(),
      label,
      rows: [],
      caret: null,
      marks,
      foreign: [],
      blockCount: galley?.childElementCount,
      sheets: [],
      allSheets: all,
    };
    if (!view || !galley) return empty;
    const H = innerHeight;
    const W = innerWidth;
    const sheets: SheetBox[] = [...view.querySelectorAll<HTMLElement>('.pg-sheet')]
      .map((s) => ({ n: Number(s.dataset.page), r: s.getBoundingClientRect() }))
      .filter((s) => all || (s.r.bottom > 0 && s.r.top < H));
    if (!sheets.length) return empty;
    const sheetOf = (r: { top: number; bottom: number; left: number; right: number }) => {
      const mid = (r.top + r.bottom) / 2;
      const x = (r.left + r.right) / 2;
      return (
        sheets.find(
          (s) => mid >= s.r.top && mid < s.r.bottom && x >= s.r.left - 40 && x < s.r.right + 40,
        ) ?? null
      );
    };
    const pt = (s: SheetBox, x: number, y: number) => [
      +((x - s.r.left) * PT).toFixed(2),
      +((y - s.r.top) * PT).toFixed(2),
    ];
    const top = sheets[0]!.r.top - 2;
    const bottom = sheets[sheets.length - 1]!.r.bottom + 2;
    const rows: Row[] = [];
    // Hit tests: what is on top at a point, if in the window and in the view. The app's own bars
    // (its toolbar, and what is in it) are not the page's: they are outside the view, and the
    // pages scroll under them as under the window's edge. Anything of the view itself that is on
    // top of a line hides it, a note that stays at the window's top as the pages scroll included.
    let over = '';
    const coveredAt = (block: Element, x: number, y: number) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return null;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !view.contains(hit)) return null;
      if (block.contains(hit)) return 0;
      over = `${hit.tagName.toLowerCase()}${[...hit.classList].map((c) => `.${c}`).join('')}`;
      return 1;
    };
    const clips = new Map<Element, DOMRect | null>();
    const clipOf = (el: Element): DOMRect | null => {
      if (clips.has(el)) return clips.get(el)!;
      const cs = getComputedStyle(el);
      const c =
        cs.overflowX !== 'visible' ||
        cs.overflowY !== 'visible' ||
        /paint|strict|content/.test(cs.contain)
          ? el.getBoundingClientRect()
          : null;
      clips.set(el, c);
      return c;
    };
    const galleyHost = galley.parentElement;
    const rootParent = root?.parentElement;
    const clipped = (
      el: Element | null,
      r: { left: number; top: number; right: number; bottom: number },
    ) => {
      // The note layer sits beside the galley's host, within the paper's own clipping boundary.
      for (let a = el; a && a !== galleyHost && a !== rootParent; a = a.parentElement) {
        const c = clipOf(a);
        if (
          c &&
          (r.left < c.left - 0.5 ||
            r.right > c.right + 0.5 ||
            r.top < c.top - 0.5 ||
            r.bottom > c.bottom + 0.5)
        )
          return true;
      }
      return false;
    };
    const push = (
      row: Omit<Row, 'sheet' | 'left' | 'top' | 'right' | 'bottom' | 'base' | 'printed'> & {
        r: { left: number; top: number; right: number; bottom: number };
        basePx: number;
        /** In the window, as `r`: `Row.printed`. */
        printedPx?: { left: number; right: number };
      },
      el: Element,
      test: boolean,
    ) => {
      const s = sheetOf(row.r);
      if (!s) return;
      const [left, t] = pt(s, row.r.left, row.r.top);
      const [right, b] = pt(s, row.r.right, row.r.bottom);
      const base = +((row.basePx - s.r.top) * PT).toFixed(2);
      const out: Row = {
        block: row.block,
        kind: row.kind,
        sheet: s.n,
        left: left!,
        top: t!,
        right: right!,
        bottom: b!,
        base,
        size: row.size,
        text: row.text,
        bw: row.bw,
      };
      if (row.space !== undefined) out.space = row.space;
      if (row.spaceMax !== undefined) out.spaceMax = row.spaceMax;
      if (row.printedPx)
        out.printed = {
          left: pt(s, row.printedPx.left, row.r.top)[0]!,
          right: pt(s, row.printedPx.right, row.r.top)[0]!,
        };
      if (test && row.kind !== 'picture' && row.kind !== 'folio') {
        const y = row.basePx - 0.3 * (row.size / PT);
        const xs = [row.r.left + 1.5, (row.r.left + row.r.right) / 2, row.r.right - 1.5];
        let n = 0;
        let any = false;
        over = '';
        for (const x of xs) {
          const c = coveredAt(el, x, y);
          if (c === null) continue;
          any = true;
          n += c;
        }
        if (any) out.covered = n;
        if (n) out.coveredBy = over;
        if (row.clipped ?? clipped(el.parentElement, row.r)) out.clipped = true;
      }
      rows.push(out);
    };
    const inView = (el: Element, r: DOMRect) => {
      let left = Math.max(0, r.left);
      let right = Math.min(W, r.right);
      let top = Math.max(0, r.top);
      let bottom = Math.min(H, r.bottom);
      for (let a = el.parentElement; a && left < right && top < bottom; a = a.parentElement) {
        const c = clipOf(a);
        if (!c) continue;
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
        top = Math.max(top, c.top);
        bottom = Math.min(bottom, c.bottom);
      }
      return left < right && top < bottom;
    };
    const picture = (c: HTMLCanvasElement, block: number, bw: number) => {
      const r = c.getBoundingClientRect();
      if (r.height <= 1 || !c.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return;
      // A visible canvas has no picture until it is painted. Offscreen crops keep their geometry
      // even when Pages releases their pixels, so snapshots can still compare those sheets.
      if ((c.width === 0 || c.height === 0) && inView(c, r)) return;
      push(
        {
          block,
          kind: 'picture',
          r,
          basePx: r.bottom,
          size: 0,
          text: c.getAttribute('aria-label') ?? '',
          bw,
        },
        c,
        false,
      );
    };
    const children = [...galley.children];
    children.forEach((el, bi) => {
      const e = el as HTMLElement;
      const br = e.getBoundingClientRect();
      if (br.bottom < top || br.top > bottom) return;
      const bw = +(br.width * PT).toFixed(2);
      // Pictures of the PDF (a figure, the title block) are canvases.
      for (const c of e.querySelectorAll('canvas')) picture(c, bi, bw);
      // Text fields drawn over a picture (the title's words): each drawn line of them. (The galley
      // is a text box too, around every block: only those inside the block are fields.)
      const fields = [...e.querySelectorAll<HTMLElement>('[role="textbox"]')];
      for (const f of fields) {
        if (!f.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const walk = document.createTreeWalker(f, NodeFilter.SHOW_TEXT);
        const lines: {
          left: number;
          top: number;
          right: number;
          bottom: number;
          text: string;
          el: Element;
        }[] = [];
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = n as Text;
          const range = document.createRange();
          for (let i = 0; i < t.data.length; i++) {
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const r = range.getBoundingClientRect();
            if (r.height <= 1) continue;
            const mid = (r.top + r.bottom) / 2;
            const line = lines.find((l) => mid > l.top && mid < l.bottom);
            if (line) {
              line.left = Math.min(line.left, r.left);
              line.right = Math.max(line.right, r.right);
              line.text += t.data[i];
            } else
              lines.push({
                left: r.left,
                top: r.top,
                right: r.right,
                bottom: r.bottom,
                text: t.data[i]!,
                el: t.parentElement!,
              });
          }
        }
        for (const l of lines) {
          const cs = getComputedStyle(l.el);
          const face = faceOf(cs);
          push(
            {
              block: bi,
              kind: 'field',
              r: l,
              basePx: l.bottom - face.descent,
              size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
              text: clean(l.text),
              bw,
            },
            e,
            true,
          );
        }
      }
      // The pieces of its drawn lines: the lines' own, and the runs of a reference list drawn as
      // the PDF prints it (P52, nodes/hard.ts), each a box of its own set on the PDF's baseline.
      const pieces = [...e.querySelectorAll<HTMLElement>('[data-line], .pg-bib-run')].filter(
        (p) => !fields.some((f) => f.contains(p)),
      );
      if (!pieces.length) {
        const text = clean(words(e)).trim();
        if (
          !e.dataset.crop &&
          br.height > 1 &&
          text &&
          e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ) {
          const cs = getComputedStyle(e);
          const face = faceOf(cs);
          // A block of text the layout did not break into lines (a heading): its first line box.
          const range = document.createRange();
          range.selectNodeContents(e);
          const first = [...range.getClientRects()].find((r) => r.height > 1 && r.width > 0) ?? br;
          push(
            {
              block: bi,
              kind: 'box',
              r: {
                left: first.left,
                top: first.top,
                right: Math.max(
                  first.right,
                  ...[...range.getClientRects()]
                    .filter((r) => Math.abs(r.top - first.top) < 2)
                    .map((r) => r.right),
                ),
                bottom: first.bottom,
              },
              basePx: first.bottom - face.descent,
              size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
              text,
              bw,
            },
            e,
            true,
          );
        }
        return;
      }
      // The pieces of each drawn line, and the text drawn beside them that is not in one (a
      // heading's number, an item's label): grouped into rows, read left to right.
      type Bit = {
        left: number;
        top: number;
        right: number;
        bottom: number;
        text: string;
        basePx: number;
        size: number;
        share: number;
        el: Element;
        /** A run of the PDF's: where the PDF prints it, its left and right edges. */
        printed?: { left: number; right: number };
      };
      const bits: Bit[] = [];
      for (const piece of pieces) {
        const cs = getComputedStyle(piece);
        if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
        const face = faceOf(cs);
        const text = words(piece);
        // A list's run is narrowed or widened to the PDF's width (its spaces with it), and its box
        // is its line's: its text's own boxes are where its glyphs are, as an inline piece's are.
        const run = piece.classList.contains('pg-bib-run');
        const sx = run && cs.transform !== 'none' ? new DOMMatrixReadOnly(cs.transform).a : 1;
        const share = spaceShare(text, cs, face.space, sx);
        const range = document.createRange();
        if (run) range.selectNodeContents(piece);
        const rects = [...(run ? range : piece).getClientRects()].filter(
          (r) => r.height > 1 && r.width > 0,
        );
        // A run starts where the PDF's does (scaled from its left edge), and the PDF's width is
        // in its data, in its own pixels: on the screen, as the page may be zoomed.
        let printed: Bit['printed'];
        if (run && piece.dataset.w) {
          const box = piece.getBoundingClientRect();
          const zoom = box.height / (piece.offsetHeight || 1);
          printed = { left: box.left, right: box.left + Number(piece.dataset.w) * zoom };
        }
        rects.forEach((r, ri) =>
          bits.push({
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            text: ri === 0 ? text : '',
            basePx: r.top + face.ascent,
            size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
            share,
            el: piece,
            ...(printed ? { printed } : {}),
          }),
        );
      }
      const beside = document.createTreeWalker(e, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
          const p = n.parentElement;
          if (!p || !(n.nodeValue ?? '').trim()) return NodeFilter.FILTER_REJECT;
          if (
            p.closest(
              '[data-line], .pg-bib-run, .katex-mathml, [aria-hidden="true"]:not(.katex-html)',
            ) ||
            fields.some((f) => f.contains(p))
          )
            return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      for (let n = beside.nextNode(); n; n = beside.nextNode()) {
        const p = n.parentElement!;
        if (!p.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const cs = getComputedStyle(p);
        const face = faceOf(cs);
        const range = document.createRange();
        range.selectNodeContents(n);
        const rects = [...range.getClientRects()].filter((r) => r.height > 1 && r.width > 0);
        rects.forEach((r, ri) =>
          bits.push({
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            text: ri === 0 ? (n.nodeValue ?? '') : '',
            basePx: r.top + face.ascent,
            size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
            share: NaN,
            el: p,
          }),
        );
      }
      type R = {
        left: number;
        top: number;
        right: number;
        bottom: number;
        bits: Bit[];
        basePx: number;
        size: number;
        space: number;
        spaceMax: number;
        el: Element;
        printed?: { left: number; right: number };
      };
      const own: R[] = [];
      for (const b of bits) {
        const mid = (b.top + b.bottom) / 2;
        const row = own.find(
          (o) => mid > o.top && mid < o.bottom && b.left >= o.left - 60 && b.left < o.right + 60,
        );
        if (row) {
          row.left = Math.min(row.left, b.left);
          row.right = Math.max(row.right, b.right);
          row.bits.push(b);
          if (!Number.isNaN(b.share)) {
            row.space = Number.isNaN(row.space) ? b.share : Math.min(row.space, b.share);
            row.spaceMax = Number.isNaN(row.spaceMax) ? b.share : Math.max(row.spaceMax, b.share);
          }
          if (b.printed)
            row.printed = {
              left: Math.min(row.printed?.left ?? Infinity, b.printed.left),
              right: Math.max(row.printed?.right ?? -Infinity, b.printed.right),
            };
          // The row's baseline and size are its text's, not a number's beside it.
          if (b.el.matches('[data-line]') && !row.el.matches('[data-line]'))
            Object.assign(row, { basePx: b.basePx, size: b.size, el: b.el });
        } else
          own.push({
            left: b.left,
            top: b.top,
            right: b.right,
            bottom: b.bottom,
            bits: [b],
            basePx: b.basePx,
            size: b.size,
            space: b.share,
            spaceMax: b.share,
            el: b.el,
            ...(b.printed ? { printed: { ...b.printed } } : {}),
          });
      }
      for (const o of own) {
        const text = o.bits
          .sort((a, b) => a.left - b.left)
          .map((b) => b.text)
          .join(' ');
        const row: Parameters<typeof push>[0] = {
          block: bi,
          kind: 'line',
          r: o,
          basePx: o.basePx,
          size: o.size,
          text: clean(text).trim(),
          bw,
        };
        if (!Number.isNaN(o.space)) {
          row.space = o.space;
          row.spaceMax = o.spaceMax;
        }
        if (o.printed) row.printedPx = o.printed;
        // Hit tests against the block: a heading's number beside its words is its own.
        push(row, e, true);
      }
    });
    // The note text, marks and pictures are in layers beside the galley.
    const noteLayer = root?.querySelector(':scope > .pg-fnl');
    const printedFeet = new Set<Element>(
      noteLayer?.querySelectorAll(':scope > .pg-fnrule, :scope > .pg-fn > :is(.pg-fnm, .pg-fnr)'),
    );
    for (const note of noteLayer?.querySelectorAll(':scope > .pg-fn') ?? []) {
      const mark = note.querySelector<HTMLElement>(':scope > .pg-fnm sup');
      const range = document.createRange();
      for (const line of note.querySelectorAll<HTMLElement>(':scope > .pg-fnr')) {
        if (!line.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const body = line.querySelector(':scope > .pg-fit') ?? line;
        range.selectNodeContents(body);
        const r = range.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 1) continue;
        const cs = getComputedStyle(body);
        const face = faceOf(cs);
        let box: Parameters<typeof push>[0]['r'] = r;
        let text = words(body);
        let textClipped = clipped(body, r);
        const share = spaceShare(text, cs, face.space);
        if (
          line.dataset.line === '0' &&
          mark?.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        ) {
          range.selectNodeContents(mark);
          const m = range.getBoundingClientRect();
          // The mark can overhang the line because it is drawn in a separate box.
          textClipped = clipped(mark, m) || textClipped;
          box = {
            left: Math.min(m.left, r.left),
            top: Math.min(m.top, r.top),
            right: Math.max(m.right, r.right),
            bottom: Math.max(m.bottom, r.bottom),
          };
          text = `${mark.textContent ?? ''} ${text}`;
        }
        push(
          {
            block: -2,
            kind: 'line',
            r: box,
            basePx: r.top + face.ascent,
            size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
            text: clean(text).trim(),
            bw: 0,
            clipped: textClipped,
            ...(!Number.isNaN(share) ? { space: share, spaceMax: share } : {}),
          },
          note,
          true,
        );
      }
    }
    for (const c of root?.querySelectorAll<HTMLCanvasElement>(
      ':scope > .pg-feet > .pg-foot > .pg-hard-body > canvas.pg-hard-crop',
    ) ?? []) {
      printedFeet.add(c);
      // An empty canvas only reserves the crop's room.
      if (c.width > 0 && c.height > 0) picture(c, -1, 0);
    }
    // The page numbers the sheets draw.
    for (const f of view.querySelectorAll<HTMLElement>('.pg-folio')) {
      // Its text's own box (the element's is its line's, leading and all).
      const range = document.createRange();
      range.selectNodeContents(f);
      const r = [...range.getClientRects()].find((x) => x.height > 1 && x.width > 0);
      if (!r) continue;
      const cs = getComputedStyle(f);
      push(
        {
          block: -1,
          kind: 'folio',
          r,
          basePx: r.top + faceOf(cs).ascent,
          size: +(parseFloat(cs.fontSize) * PT).toFixed(2),
          text: clean(f.textContent ?? ''),
          bw: 0,
        },
        f,
        false,
      );
    }
    // The builds each part is drawn from.
    // What the builds printed (citations) and the notes at the foot count where there are any drawn.
    if (!galley.querySelector('.pw-c')) marks.printed = '';
    if (!(view.querySelector('.pg-feet')?.textContent ?? '').trim()) marks.notes = '';
    marks.crops = [
      ...new Set(
        [...galley.querySelectorAll<HTMLElement>('[data-build]')].map((e) => e.dataset.build ?? ''),
      ),
    ]
      .filter(Boolean)
      .sort();
    // What a PDF does not print: drawn LaTeX, a citation drawn as its key, and anything over a sheet
    // that is not the galley, a sheet or a page number (a note, a chip, a strip, a mark), wherever
    // it is held: a status that stays at the top of the window as the pages scroll under it is
    // drawn over the page all the same.
    const foreign: Foreign[] = [];
    for (const row of rows)
      if ((row.kind === 'line' || row.kind === 'box') && /\\[A-Za-z@]/.test(row.text))
        foreign.push({
          sheet: row.sheet,
          what: 'LaTeX drawn as text',
          text: row.text.slice(0, 60),
        });
    for (const el of galley.querySelectorAll<HTMLElement>(
      '.pw-c-source, .pw-c-key, .pw-c-unknown, .pw-unknown',
    )) {
      const r = el.getBoundingClientRect();
      const s = sheetOf(r);
      if (
        !s ||
        r.width <= 0 ||
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      foreign.push({
        sheet: s.n,
        what: el.classList.contains('pw-c-source')
          ? 'command drawn as its LaTeX'
          : 'citation or reference drawn as its key',
        text: clean(el.textContent ?? '').slice(0, 60),
      });
    }
    const overSheet = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      return (
        sheets.find(
          (s) =>
            Math.min(r.right, s.r.right) - Math.max(r.left, s.r.left) > 2 &&
            Math.min(r.bottom, s.r.bottom) - Math.max(r.top, s.r.top) > 2,
        ) ?? null
      );
    };
    // Whether an element puts anything on the screen itself (its text, a fill, a border, a shadow,
    // an image), not only holds others that may.
    const paints = (el: HTMLElement) => {
      if (/^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|svg)$/.test(el.tagName)) return true;
      const cs = getComputedStyle(el);
      const seen = (c: string) => !/rgba\([^)]*,\s*0\)|transparent/.test(c);
      if (cs.backgroundImage !== 'none' || seen(cs.backgroundColor)) return true;
      if (
        cs.boxShadow !== 'none' ||
        (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none')
      )
        return true;
      for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const)
        if (
          parseFloat(cs[`border${side}Width`]) > 0 &&
          cs[`border${side}Style`] !== 'none' &&
          seen(cs[`border${side}Color`])
        )
          return true;
      return [...el.childNodes].some((n) => n.nodeType === 3 && (n.nodeValue ?? '').trim() !== '');
    };
    const visit = (el: HTMLElement) => {
      if (el === galley || el.classList.contains('pg-probe') || printedFeet.has(el)) return;
      if (el.classList.contains('pg-sheet') || el.classList.contains('pg-folio')) return;
      const holds = el.contains(galley) || el.querySelector('.pg-sheet');
      if (!holds) {
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
        const s = paints(el) ? overSheet(el) : null;
        if (s) {
          foreign.push({
            sheet: s.n,
            what: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`,
            text: clean(el.innerText ?? '').slice(0, 60),
          });
          return;
        }
      }
      for (const c of el.children) visit(c as HTMLElement);
    };
    visit(view as HTMLElement);
    // And in the galley, beside the paper's text: a mark drawn in the margin for what prints nothing
    // (a label, a comment) while it is idle. A hovered, focused or selected mark is interaction
    // feedback. Also count a box drawn around a part being typed in (a title's field).
    for (const el of galley.querySelectorAll<HTMLElement>('.pg-mark')) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (el.matches(':hover, :focus-visible, div.pg-nil.ProseMirror-selectednode .pg-mark')) {
        continue;
      }
      const s = overSheet(el);
      if (s)
        foreign.push({
          sheet: s.n,
          what: 'a mark in the margin',
          text: el.getAttribute('aria-label') ?? '',
        });
    }
    const typedIn = document.activeElement;
    if (typedIn instanceof HTMLElement && typedIn !== galley && galley.contains(typedIn)) {
      const cs = getComputedStyle(typedIn);
      const ring =
        cs.boxShadow !== 'none' || (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none');
      const s = typedIn.isContentEditable && ring ? overSheet(typedIn) : null;
      if (s)
        foreign.push({
          sheet: s.n,
          what: 'a box round the part typed in',
          text: clean(typedIn.innerText ?? '').slice(0, 60),
        });
    }
    // The caret, and the character just before it.
    let caret: Caret | null = null;
    const sel = getSelection();
    if (sel && sel.rangeCount && sel.isCollapsed) {
      const range = sel.getRangeAt(0);
      const host =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement;
      const block = host?.closest('.pg-galley > *');
      const box = range.getClientRects()[0] ?? range.getBoundingClientRect();
      const s = box && box.height > 0 ? sheetOf(box) : null;
      if (block && s && galley.contains(block)) {
        const pre = document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(range.startContainer, range.startOffset);
        let charRight: number | null = null;
        let charMid: number | null = null;
        const node = range.startContainer;
        if (node.nodeType === 3 && range.startOffset > 0) {
          const c = document.createRange();
          c.setStart(node, range.startOffset - 1);
          c.setEnd(node, range.startOffset);
          const cr = [...c.getClientRects()].at(-1);
          if (cr && sheetOf(cr) === s) {
            charRight = pt(s, cr.right, 0)[0]!;
            charMid = pt(s, 0, (cr.top + cr.bottom) / 2)[1]!;
          }
        }
        caret = {
          sheet: s.n,
          x: pt(s, box.left, 0)[0]!,
          top: pt(s, 0, box.top)[1]!,
          bottom: pt(s, 0, box.bottom)[1]!,
          inWindow: box.top >= 0 && box.bottom <= H && box.left >= 0 && box.right <= W,
          before: clean(pre.toString()).slice(-40),
          block: children.indexOf(block),
          charRight,
          charMid,
        };
      }
    }
    return {
      t: performance.now(),
      label,
      rows,
      caret,
      marks,
      foreign,
      blockCount: children.length,
      sheets: sheets.map((s) => s.n),
      allSheets: all,
    };
  };

  // Every frame, after the page's own frame callbacks and layout: a ResizeObserver on a probe of
  // the recorder's own, whose width changes in each animation frame.
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    'position:fixed;left:0;top:0;height:1px;width:1px;opacity:0;pointer-events:none;';
  document.documentElement.append(probe);
  let frames: Frame[] = [];
  let seen = 0;
  let last = '';
  let label = '';
  let on = false;
  // Waiting for the page to be still: how many frames in a row have drawn the same.
  const waiters: { n: number; most: number; done: (still: boolean) => void }[] = [];
  let same = 0;
  let sameKey = '';
  const ro = new ResizeObserver(() => {
    if (!on && !waiters.length) return;
    if (on) seen++;
    const f = read(label, false);
    const key = JSON.stringify({ ...f, t: 0, label: '' });
    same = key === sameKey ? same + 1 : 0;
    sameKey = key;
    for (const w of [...waiters]) {
      w.most--;
      if (same + 1 >= w.n || w.most <= 0) {
        waiters.splice(waiters.indexOf(w), 1);
        w.done(same + 1 >= w.n);
      }
    }
    if (!on) return;
    const kept = JSON.stringify({ ...f, t: 0 });
    if (kept === last) return;
    last = kept;
    frames.push(f);
  });
  ro.observe(probe);
  let flip = false;
  let ticking = false;
  const tick = () => {
    if (!on && !waiters.length) {
      ticking = false;
      return;
    }
    flip = !flip;
    probe.style.width = flip ? '2px' : '1px';
    requestAnimationFrame(tick);
  };
  const run = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(tick);
  };
  w.__feel = {
    start(l) {
      label = l;
      if (on) return;
      on = true;
      last = '';
      run();
    },
    stop() {
      on = false;
      const out = { frames, seen };
      frames = [];
      seen = 0;
      return out;
    },
    still(n, most) {
      return new Promise((done) => {
        same = 0;
        sameKey = '';
        waiters.push({ n, most, done });
        run();
      });
    },
    snapshot: (l) => read(l, true),
  };
}
