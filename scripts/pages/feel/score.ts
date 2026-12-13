// The feel check's scorecard: one number per criterion per paper, each a count of things a person
// would see go wrong (0 is the goal). tests/e2e/pages-feel.baseline.json holds the numbers main
// has; the spec fails when a paper's number is larger than its baseline, and a change that makes
// one smaller writes the smaller number there. docs/pages-feel.md says what each one counts.

export const CRITERIA = {
  1: 'lines drawn over each other (worst frame of each moment, summed)',
  2: 'lines hidden or clipped (worst frame of each moment, summed)',
  3: 'lines past their column or in the gutter (worst frame of each moment, summed)',
  4: 'lines with word spaces under 2/3 or over 2 of the face’s (worst frame of each moment, summed)',
  5: 'PDF lines not drawn within 0.5 pt of the PDF, or in letters over 3% off its size (every page, at rest, at the start and after each edit)',
  6: 'columns that start with another line than the PDF’s (at rest, at the start and after each edit)',
  7: 'things on a sheet that a PDF does not print (worst frame of each moment, summed)',
  8: 'PDF lines whose words are not on the sheet (at rest, at the start and after each edit)',
  9: 'lines above the caret that moved, broke anew or vanished while typing (worst frame of each edit)',
  10: 'lines below that moved by other than whole lines, vanished or broke anew while typing (worst frame of each edit)',
  11: 'places where the caret was not at the character just typed or clicked after, or out of the window',
  12: 'new paragraphs whose gap is more than 0.5 pt from the paper’s',
  13: 'edits whose saved file is not exactly the edit',
  14: 'lines outside the typed blocks that moved, vanished or broke anew when the build landed (worst frame of each edit)',
  15: 'lines in another column or on another page once the build landed',
  16: 'body paragraphs the page breaks otherwise than TeX (they rebreak when the build lands)',
  17: 'edits whose build landed over more than one frame (two builds on the page at once)',
} as const;
export type Criterion = keyof typeof CRITERIA;
export const ALL = Object.keys(CRITERIA).map(Number) as Criterion[];

export type Scores = Record<Criterion, number>;
export type Baseline = {
  papers: Record<string, Partial<Record<string, number>>>;
  /** What each paper's numbers are counted over (`MEASURED`): a number that falls only because
   * less was measured is not an improvement. */
  measured?: Record<string, Partial<Record<string, number>>>;
};

/** The counts behind 5, 6 and 16: the PDF's lines compared at rest, the columns compared, and the
 * body paragraphs broken. */
export const MEASURED = {
  5: 'PDF lines compared',
  6: 'columns compared',
  16: 'body paragraphs compared',
} as const;
export type Measured = Record<keyof typeof MEASURED, number>;

export const zero = (): Scores => Object.fromEntries(ALL.map((c) => [c, 0])) as Scores;

/** Every number of `got` that is larger than the baseline's (a paper or number not in it fails). */
export function worse(paper: string, got: Scores, base: Baseline): string[] {
  const row = base.papers[paper];
  if (!row) return [`${paper}: not in the baseline`];
  const out: string[] = [];
  for (const c of ALL) {
    const b = row[String(c)];
    if (b === undefined) out.push(`${paper} ${c}: not in the baseline`);
    else if (got[c] > b) out.push(`${paper} ${c} (${CRITERIA[c]}): ${got[c]}, the baseline ${b}`);
  }
  return out;
}

/** The numbers that went down: what a change may write into the baseline. */
export function better(paper: string, got: Scores, base: Baseline): string[] {
  const row = base.papers[paper] ?? {};
  return ALL.filter((c) => row[String(c)] !== undefined && got[c] < row[String(c)]!).map(
    (c) => `${paper} ${c}: ${got[c]} (baseline ${row[String(c)]})`,
  );
}

/** How many lines of a moment are written into its details for each page. */
export const PER_PAGE = 3;
/** How many of a moment's lines that name no page (a caret, a paragraph) are written down. */
export const NO_PAGE = 12;

/**
 * What a moment's details keep of the lines it counted ("p6 …", "p2->p3 …"): how many there are
 * on each page, and the first `perPage` of each page in their order, so that the lines left on a
 * late page are named and not only counted. Lines that name no page keep their first `noPage`.
 */
export function kept(
  what: string[],
  perPage = PER_PAGE,
  noPage = NO_PAGE,
): { pages: Record<string, number>; what: string[] } {
  const pages: Record<string, number> = {};
  const out: string[] = [];
  let none = 0;
  for (const w of what) {
    const p = /^p(\d+)\b/.exec(w)?.[1];
    if (p === undefined) {
      if (none++ < noPage) out.push(w);
      continue;
    }
    pages[p] = (pages[p] ?? 0) + 1;
    if (pages[p] <= perPage) out.push(w);
  }
  return { pages, what: out };
}

/** One paper's numbers as a table for the log. */
export function table(paper: string, got: Scores, base: Baseline): string {
  const row = base.papers[paper] ?? {};
  return [
    `feel check, ${paper}:`,
    ...ALL.map(
      (c) =>
        `  ${String(c).padStart(2)} ${String(got[c]).padStart(5)}  (baseline ${row[String(c)] ?? '-'})  ${CRITERIA[c]}`,
    ),
  ].join('\n');
}

/** Every count of `got` that is smaller than the baseline's: less was measured than before (a page
 * the PDF reader missed, a paragraph the line map no longer proves). */
export function fewer(paper: string, got: Measured, base: Baseline): string[] {
  const row = base.measured?.[paper];
  if (!row) return [`${paper}: not in the baseline`];
  const out: string[] = [];
  for (const k of Object.keys(MEASURED).map(Number) as (keyof typeof MEASURED)[]) {
    const b = row[String(k)];
    if (b === undefined) out.push(`${paper} ${k}: not in the baseline`);
    else if (got[k] < b) out.push(`${paper} ${k}: ${got[k]} ${MEASURED[k]}, the baseline ${b}`);
  }
  return out;
}
