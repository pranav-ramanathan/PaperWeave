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
//    between them, a hard block as the build's picture of it. And every block is on the page the
//    PDF has it on (`pagesInPdf`, G1-F22): a heading or a display too.
// 4. No two blocks' boxes overlap (`overlaps`, from the layout's rows: no DOM is read).
// 5. No placeholder is shown (a hard block standing as its LaTeX).
// 6. Nothing is drawn older than the build: no macro the text has redefined since the page was
//    made, no citation shown by its key, no `--` or ``` `` ``` where the PDF has – and “.
// 7. Every paragraph the build proves is on the page as the build made it (G1-INV, `provenWords`):
//    3 to 6 each name one way a block can differ; this is the claim itself, held against the line
//    map as the fidelity measure holds the screen against the PDF (scripts/pages/fidelity.ts). Each
//    block the map proves is found on the page as text (or is in a picture of the PDF's own), is
//    set on as many rows as TeX made lines of it, none wider than its room as drawn (the browser
//    wraps such a line onto a row more), and every row is on the PDF's page, within `TOLERANCE_PT`
//    of where the build put its baseline. From the layout's numbers: nothing is read from the
//    screen, and nothing is worked out while the text is ahead of the PDF (as while typing).
//
// Where 1 or 2 fail the status says where the build is ("Your text is ahead of the PDF.",
// "Building…", "The last build failed: " and its first error). A build that has finished, the
// page not yet drawn from it, is said to have built (`BUILT`): what is left is the worker's reading
// of the PDF (the look and the line map, which for a paper of many drawn figures can take longer
// than the build) and the page's placing of it. It said "Building…" then, for minutes after the
// build had finished. A build that has waited longer than the build pane allows is said to, in the
// build pane's words (buildstatus.ts: no build worker may be running, and Pages hides that pane).
// Where 3 to 6 fail it says "Approximate", how many parts, and the list says which (D7: Pages is
// shown with an approximate note, never a page that claims more than it is). Pure: the facts come
// in, the words go out.
//
// A line of text the reader cannot see (covered.ts: cut off by its box, or under a picture) is not
// said here: the page's own check names it on the page's root, for tests (G1-F26), and the status
// says what it would say without it. It is never one of the parts "Approximate" counts.
//
// Where it is said: one quiet indicator in the editor's toolbar row, outside the page area (the
// owner's decision of 9 December, which replaces D7's note on the page), with the list and the
// notes in its details (PagesView, features/settle.ts).
import { STUCK } from '../buildstatus';
import type { PdfState } from '../pdfstate';

export const MATCHES = 'Matches the PDF';
export const BUILDING = 'Building…';
/** The latest build is done and read the text as it is; the page is not yet drawn from it. */
export const BUILT = 'Built. Matching the page to the PDF…';
export const AHEAD = 'Your text is ahead of the PDF.';
export const FAILED = 'The last build failed.';
export const NOT_BUILT = 'Not built yet.';
export const READING = 'Reading layout: the text in one column, not laid out as the PDF’s pages.';

/** The first error of a failed build, as the build said it (the log's file and line, if any). */
export type BuildError = { message: string; file?: string; line?: number };

/**
 * What the status says of a failed build (G1-F31): its first error in the build's words, and
 * where, so that the reader of Pages learns what Source's diagnostics say ("main.tex:71 Too many
 * }'s"), not only that it failed. Without an error the build said, as before.
 */
export function failedWords(error: BuildError | null | undefined): string {
  if (!error?.message) return FAILED;
  const said = error.message.trim().replace(/\.$/, '');
  const where = error.file ? ` (${error.file}${error.line ? `, line ${error.line}` : ''})` : '';
  return `The last build failed: ${said}${where}.`;
}

/**
 * "Approximate: 3 parts of this page aren't drawn as in the PDF." Said only once the page is
 * settled on the latest build and has caught up with it (`pageStatus`): nothing more is coming
 * from that build, so it does not say "yet".
 */
export const approximately = (n: number) =>
  n === 1
    ? 'Approximate: 1 part of this page isn’t drawn as in the PDF.'
    : `Approximate: ${n} parts of this page aren’t drawn as in the PDF.`;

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
   * (until then the status says the build is done and the page is being matched to it).
   */
  caughtUp: boolean;
  /**
   * Built, not caught up: what the page still waits for, first of `lines` (settled on no map of
   * the latest build), `look` (not drawn in its look), `layout` (lines on an estimate) and the name
   * of a feature behind (`hard`: the pictures, `cites`: the printed text, ...). For the status's
   * `data-waiting`, so that a page that stays "Built. Matching…" says on what.
   */
  waiting?: string;
  /** The reading layout is on: the text is not laid out as pages at all. */
  reading: boolean;
  /** What is not drawn as in the PDF (3 to 6 above). */
  unlike: readonly Unlike[];
  /** Where the latest build failed: its first error (G1-F31). */
  error?: BuildError | null;
  /** The latest build has waited too long to be built (buildstatus.ts `waitedTooLong`). */
  stuck?: boolean;
};

export type PageState =
  | 'quiet'
  | 'none'
  | 'building'
  | 'built'
  | 'stuck'
  | 'failed'
  | 'ahead'
  | 'reading'
  | 'approximate'
  | 'matches';

/** What the status says, and the state it is in (for the style sheet and for tests). */
export function pageStatus(f: PageFacts): { state: PageState; words: string } {
  switch (f.pdf) {
    case 'unknown':
      return { state: 'quiet', words: '' };
    case 'none':
      return { state: 'none', words: NOT_BUILT };
    case 'building':
      return f.stuck ? { state: 'stuck', words: STUCK } : { state: 'building', words: BUILDING };
    case 'failed':
      return { state: 'failed', words: failedWords(f.error) };
    case 'ahead':
      return { state: 'ahead', words: AHEAD };
  }
  // The PDF is the text as it is: now what the page shows of it.
  if (!f.latest || f.settled !== f.latest || !f.caughtUp) return { state: 'built', words: BUILT };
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
 * What the layout knows of where the build set a block: the page of its first and of its last row
 * (null: the build did not say), whether it is a heading, and whether it is left out of what the
 * blocks around it are told by (it prints nothing, it has changed since the build, or it is a float,
 * which the build sets out of reading order).
 */
export type BuiltOn = {
  first: number | null;
  last: number | null;
  heading: boolean;
  aside: boolean;
};

/**
 * The page the PDF has each block on, or null where that cannot be told (G1-F22: the list says of
 * a heading or a display, too, that the PDF has it on another page). A block the build set says
 * itself: the page of its first row. A heading is on the page of the next block the build set (TeX
 * never parts them). Any other block is on the page of the blocks the build set around it, if the
 * one before ends and the one after starts on the same page.
 */
export function pagesInPdf(blocks: readonly BuiltOn[]): (number | null)[] {
  const n = blocks.length;
  const after: (number | null)[] = new Array(n).fill(null);
  for (let b = n - 1, page: number | null = null; b >= 0; b--) {
    after[b] = page;
    if (!blocks[b]!.aside && blocks[b]!.first !== null) page = blocks[b]!.first;
  }
  const out: (number | null)[] = [];
  let before: number | null = null;
  for (let b = 0; b < n; b++) {
    const { first, last, heading, aside } = blocks[b]!;
    if (first !== null) out.push(first);
    else if (heading) out.push(after[b]!);
    else out.push(before !== null && before === after[b] ? before : null);
    if (!aside && last !== null) before = last;
  }
  return out;
}

/**
 * What differs in where a block is, in words that say it (G1-F22: "is on page 2 in the PDF, page 1
 * here", never "is not where the PDF has it"), or null where nothing does. `pdf` and `here` are
 * the pages; `off` is how far below the PDF's place its first row is drawn, in points, where the
 * build said the place and the block is not set there (null: it is, or the build did not say).
 */
export function placeWords(pdf: number | null, here: number, off: number | null): string | null {
  if (pdf !== null && pdf !== here) return `is on page ${pdf} in the PDF, page ${here} here`;
  if (off === null) return null;
  const pt = Math.max(1, Math.round(Math.abs(off)));
  return `is drawn ${pt} pt ${off > 0 ? 'lower' : 'higher'} on the page than in the PDF`;
}

/** Within this, a row is where the PDF has its line (DESIGN 5; scripts/pages/fidelity.ts). */
export const TOLERANCE_PT = 0.5;

/**
 * A paragraph or list item the build proves (an `exact` block of its line map), as the page sets
 * it: what `provenWords` holds against the build.
 */
export type Proven = {
  /** The lines TeX made of it. */
  lines: number;
  /**
   * The rows the page sets it on, and whether they end where TeX's lines do (a build's pin);
   * null: it is not on the page as a text block the build's lines could be carried to.
   */
  set: { rows: number; pinned: boolean } | null;
  /** A row of it is wider than its room as drawn: the browser wraps it onto a row more. */
  over: boolean;
  /** A formula of it is open in its field, which is drawn in the formula's place. */
  open: boolean;
  /**
   * Its rows against where the build put them: how many are on another page than the PDF's, and
   * of the others, the one furthest from the PDF's baseline (points below it; 0: none is off).
   */
  elsewhere: number;
  off: number;
};

/**
 * What differs between a paragraph the build proves and the page's setting of it, in words (the
 * status names the paragraph before them), or null where nothing does: the page then has it line
 * for line where the PDF has it. One reason, the first of: not on the page; not on TeX's line
 * ends; on more or fewer rows than TeX's lines; a line that wraps onto a row more (said of the
 * open formula, where that is why); a row on another page; a row off its baseline by more than
 * `TOLERANCE_PT`.
 */
export function provenWords(p: Proven): string | null {
  const count = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;
  if (!p.set) return `is in the PDF on ${count(p.lines)} and is not set as text here`;
  if (!p.set.pinned) return 'may break its lines differently: it is not set on the PDF’s line ends';
  if (p.set.rows !== p.lines) return `is set on ${count(p.set.rows)}, the PDF has ${p.lines}`;
  if (p.over)
    return p.open
      ? OPEN_OVER
      : 'has a line too wide for the column as drawn: it runs onto a line the PDF does not have';
  if (p.elsewhere) return `has ${count(p.elsewhere)} on another page than in the PDF`;
  if (Math.abs(p.off) > TOLERANCE_PT)
    return `has a line drawn ${Math.abs(p.off).toFixed(1)} pt ${p.off > 0 ? 'lower' : 'higher'} on the page than in the PDF`;
  return null;
}

/**
 * What the status says of a paragraph with a formula open in its field (G1-INV). The field shows
 * the formula's LaTeX and is wider than the formula; the line it is on is TeX's still, so its
 * word spaces are squeezed (G1-F27 counts such a line; here it is named by its cause), and where
 * that is not room enough the browser wraps it onto a row TeX did not make. Said only while the
 * line is drawn so: a field that fits its line changes no line, and nothing is said of it.
 */
export const OPEN_SQUEEZED =
  'has a formula open for editing: its line is drawn tighter than in the PDF while the box is open';
export const OPEN_OVER =
  'has a formula open for editing: its line is too wide for the column while the box is open, and runs onto a line the PDF does not have';

/** A part of the page as the list says it: "Page 2: a theorem is not drawn in Pages yet." */
export function partWords(u: Unlike): string {
  const said = u.what.replace(/\.$/, '');
  return u.page ? `Page ${u.page}: ${said}.` : `${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}

// ------------------------------------------------------------------ What the page says now

/**
 * What Pages says now. `pages` is what it says of the page laid out as the PDF's pages: the same
 * as `words`, but in the reading layout, where `words` says only that the pages are not drawn,
 * and the PDF overlay still answers whether they match (G1-F31).
 */
export type PageSaid = { state: PageState; words: string; pages?: string };

/** The status Pages shows now, for the PDF overlay to say the same (pages-pdf.tsx). */
let said: PageSaid | null = null;
const listeners = new Set<() => void>();

/** Pages says this now (`null`: no Pages view is shown). */
export function pageSays(next: PageSaid | null) {
  if (next?.words === said?.words && next?.state === said?.state && next?.pages === said?.pages)
    return;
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
