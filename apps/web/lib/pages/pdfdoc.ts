// The latest build's PDF, opened once with pdf.js in the background (DESIGN 4.6). Pages has no PDF
// pane to borrow a document from, so the crops (crops.ts) read their pictures from this one. The
// bytes are the ones the PDF overlay and Source's pane fetch (`/projects/:id/builds/:build/pdf`),
// so the browser's cache serves all three.
//
// One document at a time: a new build's is opened beside the old, and the old is let go of only
// when the new one is ready, so that a request made meanwhile still has a document to draw from.
// The pdf.js loader is a parameter, so that tests (and the browser spec) bring their own.

/** What a crop needs of a pdf.js page. */
export type PdfPageLike = {
  getViewport(opts: { scale: number; offsetX?: number; offsetY?: number }): {
    width: number;
    height: number;
  };
  render(opts: { canvas: HTMLCanvasElement | OffscreenCanvas; viewport: unknown }): {
    promise: Promise<unknown>;
    cancel?(): void;
  };
  cleanup?(): void;
  /** The page's box in PDF points ([x0, y0, x1, y1]) and its text, for a crop's name (G1-F8). */
  view?: number[];
  getTextContent?(): Promise<{
    items: (
      | { str: string; transform: number[]; width?: number; fontName?: string }
      | { type: string }
    )[];
  }>;
};
export type PdfDocLike = {
  numPages: number;
  getPage(n: number): Promise<PdfPageLike>;
};
/** What opening a PDF gives: the document when it is read, and a way to let go of it. */
export type PdfTask = { promise: Promise<PdfDocLike>; destroy(): Promise<void> | void };
export type PdfLoader = (src: string) => PdfTask;

/** pdf.js, as the PDF pane loads it (PdfView.tsx): the library and its worker, from the bundle. */
export const pdfjsLoader: PdfLoader = (src) => {
  let task: PdfTask | undefined;
  let gone = false;
  const promise = (async () => {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    task = pdfjs.getDocument({ url: src }) as unknown as PdfTask;
    if (gone) void task.destroy();
    return task.promise;
  })();
  return {
    promise,
    destroy() {
      gone = true;
      return task?.destroy();
    },
  };
};

type Open = { build: string; src: string; task: PdfTask; ready: Promise<PdfDocLike> };

/** The PDF of the build Pages is showing. */
export class PdfDocs {
  private current: Open | undefined;
  private closed = false;
  private readonly load: PdfLoader;
  constructor(load: PdfLoader = pdfjsLoader) {
    this.load = load;
  }

  /** The build whose PDF is (being) opened now. */
  get build(): string | undefined {
    return this.current?.build;
  }

  /**
   * Show a build's PDF. The same build twice is one document. A different build is opened, and
   * the one before is destroyed once this one is read; if it cannot be read the old one stays.
   * Rejects when the PDF cannot be opened.
   */
  open(build: string, src: string): Promise<PdfDocLike> {
    if (this.closed) return Promise.reject(new Error('closed'));
    if (this.current?.build === build) return this.current.ready;
    const old = this.current;
    const task = this.load(src);
    const next: Open = { build, src, task, ready: task.promise };
    this.current = next;
    next.ready.then(
      () => {
        if (old) void old.task.destroy();
      },
      () => {
        // Not readable: keep the old document, and forget this attempt.
        if (this.current === next) this.current = old;
      },
    );
    return next.ready;
  }

  /** The document of `build`, if that is the one now open. */
  doc(build: string): Promise<PdfDocLike> | undefined {
    return this.current?.build === build ? this.current.ready : undefined;
  }

  close() {
    this.closed = true;
    void this.current?.task.destroy();
    this.current = undefined;
  }
}
