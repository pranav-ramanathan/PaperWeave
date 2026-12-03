// The browser-measuring metrics provider (DESIGN 4.2, "Metrics", provider b): the same
// `MetricsProvider` as the `.tfm` tables in `packages/layout/src/metrics.ts`, for papers whose
// fonts are OpenType (XeLaTeX, LuaLaTeX). The browser shapes a loaded font as the TeX engine
// does (ligatures, kerns), so measuring the text through a canvas gives the advance TeX would.
//
// Type-only import: `packages/layout` stays pure and this file adds no runtime dependency on it.
import type {
  FontRef,
  MetricsProvider,
  SpaceGlue,
} from '../../../../packages/layout/src/metrics.ts';

/** What the page loaded a TeX font name as: a CSS family (and face) the browser can draw. */
export type CssFont = { family: string; style?: 'normal' | 'italic'; weight?: string | number };

/** The part of `CanvasRenderingContext2D` that is used, so a test can stand in for it. */
export type MeasureContext = {
  font: string;
  fontKerning?: CanvasFontKerning;
  textRendering?: CanvasTextRendering;
  measureText(text: string): { width: number };
};

export type MeasureOptions = {
  /** The CSS face for a TeX font name, or undefined if the page has none. */
  resolve: (name: string) => CssFont | undefined;
  /** Optional: true once the face is loaded (`document.fonts.check`). Measuring an unloaded face
   * would measure the fallback font, so such a font is reported as absent. */
  loaded?: (cssFont: string) => boolean;
};

// Measured at a large size, then scaled: widths are linear in the size, and a large size keeps the
// browser's rounding of advances out of the result.
const REF = 1000;

const cssOf = (f: CssFont, px: number) =>
  `${f.style ?? 'normal'} ${f.weight ?? 400} ${px}px ${f.family}`;

export class BrowserMetrics implements MetricsProvider {
  // Cache of the width of a word at REF, per font: the layout asks for the same words again and
  // again as a paragraph is re-broken while typing.
  private readonly cache = new Map<string, Map<string, number>>();

  private readonly ctx: MeasureContext;
  private readonly opts: MeasureOptions;

  constructor(ctx: MeasureContext, opts: MeasureOptions) {
    this.ctx = ctx;
    this.opts = opts;
  }

  has(font: FontRef): boolean {
    const css = this.opts.resolve(font.name);
    if (!css) return false;
    return this.opts.loaded ? this.opts.loaded(cssOf(css, REF)) : true;
  }

  /** Width of a word at `font.size`, in the same unit as the size. */
  width(text: string, font: FontRef): number {
    if (text === '') return 0;
    let words = this.cache.get(font.name);
    if (!words) this.cache.set(font.name, (words = new Map()));
    let w = words.get(text);
    if (w === undefined) {
      w = this.raw(text, font.name);
      words.set(text, w);
    }
    return (w / REF) * font.size;
  }

  /** XeTeX's glue for a font it loads by name: stretch half, shrink and extra a third of the space. */
  space(font: FontRef): SpaceGlue {
    const width = this.width(' ', font);
    return { width, stretch: width / 2, shrink: width / 3, extra: width / 3 };
  }

  /** Forget what was measured, once the faces change (a font arrives, the page reloads them). */
  clear(): void {
    this.cache.clear();
  }

  private raw(text: string, name: string): number {
    const css = this.opts.resolve(name);
    if (!css) throw new Error(`no browser font for ${name}`);
    this.ctx.font = cssOf(css, REF);
    this.ctx.fontKerning = 'normal';
    this.ctx.textRendering = 'geometricPrecision';
    return this.ctx.measureText(text).width;
  }
}

/** A provider on an offscreen canvas, for the page or a worker. */
export function createBrowserMetrics(opts: MeasureOptions): BrowserMetrics {
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(1, 1)
      : document.createElement('canvas');
  const ctx = canvas.getContext('2d') as MeasureContext | null;
  if (!ctx) throw new Error('no 2d canvas to measure with');
  return new BrowserMetrics(ctx, {
    loaded: typeof document !== 'undefined' ? (f) => document.fonts.check(f) : undefined,
    ...opts,
  });
}
