// Pages: the reference list as the build printed it (P52; DESIGN 3.2, "Bibliography"). The list is
// not a picture: it is the PDF's own text in the list's rectangles, each run where the PDF has it,
// cut into the list's entries, and each entry is a link to its record. It is read-only: the
// entries are what BibTeX made of the records, so a record is edited where it is, in its .bib file.
//
// Where an entry starts, as LaTeX sets a list of references (`thebibliography`, or biblatex's):
//
// - numbered ("[1] D. Knuth. …"): each entry starts with its label, set in the margin; the lines
//   after the first are indented to where the text starts. A label is right-aligned in its box
//   ("[9]" starts right of "[10]"), so an entry starts at a line whose first run is a label and
//   starts left of the text's indent.
// - author–year ("Knuth, D. (1984). …"): no label; each entry starts at the margin, and the lines
//   after the first hang in.
//
// The heading ("References") is the lines at the top in a larger size. Anything that does not read
// as such a list is not one: `printedList` says null, and the list is shown as its picture.

/** A run of a page's text as pdf.js gives it, with its width and face where it has them. */
export type PdfRun = { str: string; transform: number[]; width?: number; fontName?: string };

/** A run of the PDF's text: its characters, where its baseline starts (points from the page's
 * top), its size and width in points, and its face. */
export type PrintedRun = { s: string; x: number; y: number; size: number; w: number; font: string };

/** A printed line: its baseline, the size of its main text, and its runs left to right. */
export type PrintedLine = { y: number; size: number; runs: PrintedRun[] };

/** A line of the list on one of its pieces (one per page). */
export type PrintedRow = { piece: number; line: PrintedLine };

export type PrintedEntry = {
  /** "[1]", or '' where the style prints none. */
  label: string;
  /** Its words as printed, the lines joined (a line ending in a hyphen runs on into the next). */
  text: string;
  rows: PrintedRow[];
};

export type PrintedList = {
  /** The heading's lines ("References"), if it is in the list's rectangle. */
  head: PrintedRow[];
  entries: PrintedEntry[];
  /** The size and face most of the text is in: a run in another face at that size is emphasis. */
  body: { size: number; font: string };
};

/**
 * The runs of a page whose baseline starts in a rectangle (`textInRect`'s rule: a point of slack
 * each way), in points from the page's top. `view` is the page's box (pdf.js `page.view`).
 */
export function runsIn(
  page: { view: readonly number[]; items: readonly PdfRun[] },
  rect: { x: number; y: number; w: number; h: number },
): PrintedRun[] {
  const top = page.view[3] ?? 0;
  const out: PrintedRun[] = [];
  for (const it of page.items) {
    if (!it.str.trim()) continue;
    const t = it.transform;
    const x = t[4] ?? 0;
    const y = top - (t[5] ?? 0);
    if (x < rect.x - 1 || x > rect.x + rect.w || y < rect.y - 1 || y > rect.y + rect.h + 1)
      continue;
    out.push({
      s: it.str,
      x,
      y,
      size: Math.hypot(t[2] ?? 0, t[3] ?? 0) || 10,
      w: it.width ?? 0,
      font: it.fontName ?? '',
    });
  }
  return out;
}

/**
 * Runs into lines, top to bottom: a run whose baseline is within 0.4 of its size of a line's is on
 * it (the raised "A" of "LaTeX" is). A line's baseline and size are its largest run's.
 */
export function linesOf(runs: readonly PrintedRun[]): PrintedLine[] {
  const lines: PrintedLine[] = [];
  for (const r of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const near = lines.find((l) => Math.abs(l.y - r.y) < 0.4 * Math.max(l.size, r.size));
    if (!near) {
      lines.push({ y: r.y, size: r.size, runs: [r] });
      continue;
    }
    near.runs.push(r);
    if (r.size > near.size) [near.y, near.size] = [r.y, r.size];
  }
  for (const l of lines) l.runs.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => a.y - b.y);
}

/** The words of a line: a space where the PDF leaves a gap between two runs. */
export function lineText(line: PrintedLine): string {
  let out = '';
  let end = -Infinity;
  for (const r of line.runs) {
    if (out && r.x - end > 0.15 * line.size && !/\s$/.test(out) && !/^\s/.test(r.s)) out += ' ';
    out += r.s;
    end = r.x + r.w;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Lines' words joined: a line ending in a hyphen runs on into the next, as it is read. */
export function joined(lines: readonly PrintedLine[]): string {
  let out = '';
  for (const l of lines) {
    const t = lineText(l);
    if (!t) continue;
    out += out && !out.endsWith('-') ? ` ${t}` : t;
  }
  return out;
}

/** A label as LaTeX prints one in a list of references: "[1]", "[Knu84]", "[12a]". */
const LABEL = /^\[[^\]\s][^\]]{0,15}\]/;

/** The most common of `values` by weight, rounded to a tenth. */
function commonest(values: Iterable<[key: string | number, weight: number]>) {
  const tally = new Map<string | number, number>();
  for (const [k, w] of values) tally.set(k, (tally.get(k) ?? 0) + w);
  let best: string | number | undefined;
  for (const [k, w] of tally) if (best === undefined || w > tally.get(best)!) best = k;
  return best;
}

/**
 * The reference list printed in a block's pieces (one per page, in order: `runsIn` each), cut into
 * its entries in the printed order; or null where it does not read as a list of references.
 */
export function printedList(pieces: readonly (readonly PrintedRun[])[]): PrintedList | null {
  const rows: PrintedRow[] = pieces.flatMap((runs, piece) =>
    linesOf(runs).map((line) => ({ piece, line })),
  );
  if (!rows.length) return null;
  const all = rows.flatMap((r) => r.line.runs);
  const size = Number(
    commonest(all.map((r) => [Math.round(r.size * 10) / 10, r.s.length] as [number, number])),
  );
  const font = String(
    commonest(
      all.filter((r) => Math.abs(r.size - size) < 0.5).map((r) => [r.font, r.s.length]),
    ) ?? '',
  );
  // The heading: the lines at the top in a larger size.
  let first = 0;
  while (first < rows.length && rows[first]!.piece === 0 && rows[first]!.line.size > size * 1.1)
    first++;
  const head = rows.slice(0, first);
  const rest = rows.slice(first);
  if (!rest.length) return null;
  const lead = (r: PrintedRow) => r.line.runs[0]!;
  const labelled = (r: PrintedRow) => LABEL.test(lead(r).s.trimStart());
  let starts: (r: PrintedRow) => boolean;
  if (rest.some(labelled)) {
    // Numbered: where the text of an entry starts is where its lines after the first start.
    const indent = commonest(
      rest.filter((r) => !labelled(r)).map((r) => [Math.round(lead(r).x * 2) / 2, 1]),
    );
    const at = indent === undefined ? Infinity : Number(indent);
    starts = (r) => labelled(r) && lead(r).x < at - 1;
  } else {
    // Author–year: an entry starts at the margin, and its lines after the first hang in.
    const margin = Math.min(...rest.map((r) => lead(r).x));
    starts = (r) => lead(r).x <= margin + 1;
  }
  if (!starts(rest[0]!)) return null;
  const entries: PrintedEntry[] = [];
  for (const r of rest) {
    if (starts(r)) entries.push({ label: '', text: '', rows: [] });
    entries[entries.length - 1]!.rows.push(r);
  }
  for (const e of entries) {
    e.text = joined(e.rows.map((r) => r.line));
    e.label = LABEL.exec(e.text)?.[0] ?? '';
  }
  return { head, entries, body: { size, font } };
}

/** What the list says, as one text: its heading and its entries. */
export const listText = (list: PrintedList) =>
  [joined(list.head.map((r) => r.line)), ...list.entries.map((e) => e.text)]
    .filter(Boolean)
    .join(' ');
