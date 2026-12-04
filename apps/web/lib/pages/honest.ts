// Pages: what the status says (G1-F7). "Matches the PDF" is a claim about what the page shows,
// so it is computed from what the page shows, against the latest build. It holds only when all
// of these do:
//
// 1. The latest build read the text as it is now (lib/pdfstate.ts: the same answer the build
//    pane gives in Source, so that the two never disagree).
// 2. The page is settled on that build (settle.ts), and everything the page takes from a build
//    has caught up with it: the look the page is drawn in (the paper's own, from this build), the
//    pictures of hard blocks, the text the build printed for citations and commands, and a layout
//    with no estimated lines left.
// 3. Every block is placed from that build: a paragraph or list on its pinned lines where the
//    line map put them, any other block (a heading, a display) unchanged since the build and set
//    between them, a hard block as the build's picture of it.
// 4. No two blocks' boxes overlap (`overlaps`, from the layout's rows: no DOM is read).
// 5. No placeholder is shown (a hard block standing as its LaTeX).
// 6. Nothing is drawn older than the build: no macro the text has redefined since the page was
//    made, no citation shown by its key, no `--` or ``` `` ``` where the PDF has – and “.
//
// Where 1 or 2 fail the status says where the build is ("Your text is ahead of the PDF.",
// "Building…", "The last build failed."). Where 3 to 6 fail it says "Approximate", how many
// parts, and the list says which (D7: Pages is shown with an approximate note, never a page that
// claims more than it is). Pure: the facts come in, the words go out.
import type { PdfState } from '../pdfstate';

export const MATCHES = 'Matches the PDF';
export const BUILDING = 'Building…';
export const AHEAD = 'Your text is ahead of the PDF.';
export const FAILED = 'The last build failed.';
export const NOT_BUILT = 'Not built yet.';
export const READING = 'Reading layout: the text in one column, not laid out as the PDF’s pages.';

/** "Approximate: 3 parts of this page aren't drawn as in the PDF yet." */
export const approximately = (n: number) =>
  n === 1
    ? 'Approximate: 1 part of this page isn’t drawn as in the PDF yet.'
    : `Approximate: ${n} parts of this page aren’t drawn as in the PDF yet.`;

/**
 * A part of the page that is not drawn as in the PDF: where it starts in the document (null: the
 * page as a whole, its look), the page it is on, and what is wrong with it, in words.
 */
export type Unlike = { pos: number | null; page: number | null; what: string };

export type PageFacts = {
  pdf: PdfState;
  /** The latest build, and the build the page is settled on. */
  latest: string | null;
  settled: string | null;
  /**
   * The look, the pictures, the printed text and the layout have all caught up with `latest`
   * (until then the status says the build is still on its way).
   */
  caughtUp: boolean;
  /** The reading layout is on: the text is not laid out as pages at all. */
  reading: boolean;
  /** What is not drawn as in the PDF (3 to 6 above). */
  unlike: readonly Unlike[];
};

export type PageState =
  'quiet' | 'none' | 'building' | 'failed' | 'ahead' | 'reading' | 'approximate' | 'matches';

/** What the status says, and the state it is in (for the style sheet and for tests). */
export function pageStatus(f: PageFacts): { state: PageState; words: string } {
  switch (f.pdf) {
    case 'unknown':
      return { state: 'quiet', words: '' };
    case 'none':
      return { state: 'none', words: NOT_BUILT };
    case 'building':
      return { state: 'building', words: BUILDING };
    case 'failed':
      return { state: 'failed', words: FAILED };
    case 'ahead':
      return { state: 'ahead', words: AHEAD };
  }
  // The PDF is the text as it is: now what the page shows of it.
  if (!f.latest || f.settled !== f.latest || !f.caughtUp)
    return { state: 'building', words: BUILDING };
  if (f.reading) return { state: 'reading', words: READING };
  if (f.unlike.length) return { state: 'approximate', words: approximately(f.unlike.length) };
  return { state: 'matches', words: MATCHES };
}

/** One row of the layout as it is shown: its block, its slice, its top and height (pixels). */
export type Row = { block: number; slice: number; top: number; height: number };

/** How much two rows may overlap and still not touch each other's ink: a quarter of the smaller. */
export const OVERLAP_SHARE = 0.25;

/**
 * The blocks whose boxes overlap, as pairs (the earlier block first), from the layout's rows in
 * reading order. Rows of one slice are read top to bottom as the galley has them; a row that
 * starts above the bottom of a row of another block before it, by more than a quarter of the
 * smaller of the two, is drawn over it. A line box is taller than its ink, so closer than that
 * is the room between two lines and is not counted (a heading's estimated glue, TeX's
 * baselines a fraction closer than the look's).
 *
 * O(rows), and only numbers: it is run whenever the layout changes while the page could match.
 */
export function overlaps(rows: Iterable<Row>): [number, number][] {
  const lowest = new Map<number, { bottom: number; height: number; block: number }>();
  const found = new Map<string, [number, number]>();
  for (const r of rows) {
    if (r.height <= 0) continue;
    const before = lowest.get(r.slice);
    if (before && before.block !== r.block) {
      const by = before.bottom - r.top;
      if (by > OVERLAP_SHARE * Math.min(before.height, r.height)) {
        const pair: [number, number] = [before.block, r.block];
        found.set(pair.join(','), pair);
      }
    }
    const bottom = r.top + r.height;
    if (!before || bottom >= before.bottom)
      lowest.set(r.slice, { bottom, height: r.height, block: r.block });
  }
  return [...found.values()];
}

/**
 * TeX's ligatures of plain text that the page draws as typed: `--` and `---` (– and —), ``` `` ```
 * and `''` (“ and ”). The PDF shows the one character; the page shows the two or three.
 */
const LIGATURES = /--|``|''/;

/** Whether a text block's text holds a ligature TeX prints as another character. */
export const hasLigature = (text: string) => LIGATURES.test(text);

/** A part of the page as the list says it: "Page 2: a theorem is not drawn in Pages yet." */
export function partWords(u: Unlike): string {
  const said = u.what.replace(/\.$/, '');
  return u.page ? `Page ${u.page}: ${said}.` : `${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}

// ------------------------------------------------------------------ What the page says now

/** The status Pages shows now, for the PDF overlay to say the same (pages-pdf.tsx). */
let said: { state: PageState; words: string } | null = null;
const listeners = new Set<() => void>();

/** Pages says this now (`null`: no Pages view is shown). */
export function pageSays(next: { state: PageState; words: string } | null) {
  if (next?.words === said?.words && next?.state === said?.state) return;
  said = next;
  for (const f of [...listeners]) f();
}

/** What Pages says now, or null. */
export const pageSaid = () => said;

/** Be told when what Pages says changes. Returns how to stop. */
export function onPageSays(f: () => void): () => void {
  listeners.add(f);
  return () => void listeners.delete(f);
}

// ------------------------------------------------------------------ The look the page is in

/**
 * The look the view is drawn in, as checked against a build's: `build` is the build whose look it
 * was checked against (null: none yet), `own` whether the view is drawn in that look (not the
 * class's checked-in one, which stands in where a paper has no look of its own), and, when the
 * look is poor, the note that says so (D7).
 */
export type LookShown = { build: string | null; own: boolean; note: string | null };

let look: LookShown = { build: null, own: false, note: null };
const lookListeners = new Set<() => void>();

/** PagesView: the view is drawn in this look now. */
export function lookShown(next: LookShown) {
  if (next.build === look.build && next.own === look.own && next.note === look.note) return;
  look = next;
  for (const f of [...lookListeners]) f();
}

/** The look the view is drawn in now. */
export const lookNow = () => look;

/** Be told when the look the view is drawn in changes. Returns how to stop. */
export function onLook(f: () => void): () => void {
  lookListeners.add(f);
  return () => void lookListeners.delete(f);
}
