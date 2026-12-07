// Pages fidelity (DESIGN 5, "Fidelity is budgeted too"): how close the page Pages draws is to the
// PDF TeX made of the same text. Pure: the browser spec (tests/e2e/pages-fidelity.spec.ts) reads
// what is drawn and what the PDF says, and these functions compare them and write the report
// (docs/pages-fidelity.md). Nothing here flatters either side:
//
// - A line of the PDF counts as reproduced only if the page has a line with the same characters
//   from its first to its last, and breaks before and after it where the PDF breaks. Text that
//   differs (a citation drawn as its key, a formula) is aligned around, never assumed equal: a
//   line end with more than a few unaligned characters beside it counts as not agreeing.
// - Only the blocks the build's line map proves (`exact`) are measured, as those are the only
//   blocks whose line ends are known for certain; how many there are is in the report.
// - A page of the PDF is "pinned" when every line the map proves on it is drawn by a block the
//   page pinned. It is "within 0.5 pt" only if every one of those lines is reproduced, drawn on
//   the same page, and its baseline and left edge are each within 0.5 pt of the PDF's.
import { canon, type LineMapPage, type MapLine } from '../../packages/latex/src/linemap.ts';

/** A line as the page draws it: its text, and where it is on its sheet (PDF points). */
export type DrawnLine = {
  text: string;
  /** The line ends in a hyphen the page drew (not in the text). */
  hyphen: boolean;
  /** The sheet it is drawn on (1 is the first), or null if it is between sheets. */
  page: number | null;
  /** Left edge of its first character and its baseline, from the sheet's top-left. */
  x: number;
  y: number;
};
/** A text block as the page draws it: a paragraph or a list item. */
export type DrawnBlock = { pinned: boolean; lines: DrawnLine[] };
/** What the page draws: its text blocks in order, and how many sheets. */
export type Drawn = { pages: number; blocks: DrawnBlock[] };

/** A line of the PDF, from a block the line map proves. */
export type PdfLine = { text: string; page: number; x: number; y: number };
export type PdfBlock = { lines: PdfLine[] };
/** What the PDF has: its `exact` blocks, how many blocks the map has in all, how many pages. */
export type Pdf = { pages: number; blocks: PdfBlock[]; mapBlocks: number };

/** Read a proven PDF line's text and first glyph position. */
export function readPdfLine(page: LineMapPage, line: MapLine): PdfLine {
  const height = page.view[3];
  const items = page.items
    .filter((it) => it.str.trim())
    .filter((it) => {
      const y = height - it.transform[5];
      const x = it.transform[4];
      return Math.abs(y - line.y) < 4.5 && x >= line.x - 3 && x <= line.x + line.width + 3;
    })
    .sort((a, b) => a.transform[4] - b.transform[4]);
  let text = '';
  let right = -Infinity;
  for (const it of items) {
    if (it.transform[4] - right > 1) text += ' ';
    text += it.str;
    right = it.transform[4] + it.width;
  }
  // The map includes glyphs outside the narrow text band, such as a leading sum operator.
  const x = line.lead === undefined ? (items[0]?.transform[4] ?? line.x) : line.x + line.lead;
  return { text: text.trim(), page: line.page, x, y: line.y };
}

/** Within this, a pinned line is where the PDF has it (DESIGN 5). */
export const TOLERANCE_PT = 0.5;
/** A line end with more unaligned characters than this beside it cannot be said to agree. */
const UNALIGNED = 3;

export type Measures = {
  /** Blocks of the map, `exact` ones, and those found on the page. */
  mapBlocks: number;
  exact: number;
  found: number;
  /** Found blocks the page pinned. */
  pinned: number;
  /** Paragraphs (found exact blocks) whose every line is the PDF's. */
  paragraphs: number;
  paragraphsEqual: number;
  /** Lines of found exact blocks, and those the page reproduces. */
  lines: number;
  linesEqual: number;
  /** Lines drawn on the page the PDF has them on. */
  linesOnPage: number;
  /** Found pinned blocks drawn on more rows than TeX made lines (a line too wide wraps). */
  wrapped: number;
  /** Lines drawn (of found blocks) that show LaTeX source: a backslash the PDF does not print. */
  latexLines: number;
  /** Sheets drawn, pages of the PDF. */
  pages: number;
  pdfPages: number;
  /** Baseline and left-edge error of reproduced lines of pinned blocks, in points. */
  pinnedLines: number;
  dyMedian: number | null;
  dyMax: number | null;
  dxMax: number | null;
  /** Pages of the PDF whose lines are all pinned, and those of them within 0.5 pt everywhere. */
  pinnedPages: number;
  pinnedPagesWithin: number;
  /** Per pinned page: its number, its largest error (points), and whether its lines all match. */
  pinnedPageDetail: { page: number; worst: number | null; complete: boolean }[];
};

const chars = (s: string) => [...canon(s)];

/** The characters of a block's lines, each with its line. */
function flatten(lines: { text: string; hyphen?: boolean }[]) {
  const text: string[] = [];
  const line: number[] = [];
  const starts: number[] = [];
  lines.forEach((l, i) => {
    starts.push(text.length);
    for (const c of chars(l.text + (l.hyphen ? '-' : ''))) {
      text.push(c);
      line.push(i);
    }
  });
  starts.push(text.length);
  return { text, line, starts };
}

/**
 * A longest common subsequence of two character lists: for each character of `a`, the index of
 * the character of `b` it is aligned to, or -1.
 */
export function align(a: readonly string[], b: readonly string[]): Int32Array {
  const n = a.length;
  const m = b.length;
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i * w + j] =
        a[i] === b[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  const out = new Int32Array(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out[i++] = j++;
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

/** How alike two texts are: shared character 4-grams over all (cheap, to find a block's match). */
function likeness(a: string, b: string) {
  const grams = (s: string) => {
    const g = new Set<string>();
    for (let i = 0; i + 4 <= s.length; i++) g.add(s.slice(i, i + 4));
    return g;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return a === b ? 1 : 0;
  let both = 0;
  for (const g of ga) if (gb.has(g)) both++;
  return both / Math.max(ga.size, gb.size);
}

/**
 * For each PDF block, the drawn block that is it (in order), or -1 where none is alike enough.
 *
 * Alike enough is, first, more than half of their 4-grams shared. That is cheap, and right for a
 * paragraph of some length; but one character that differs spoils four 4-grams, so a short block
 * with a formula in it shares half of them or fewer with itself as drawn (the PDF's text of
 * "with a = ∫ g₁ ok" has no ∫: 4 of 8 shared), and was said not to be on the page while it was
 * drawn on the PDF's own line (G1-INV, INV-7). So a block still without a match is given the
 * drawn block that stands where it should (after the match of the PDF block before it, before
 * that of the one after) and is the same text but for a few characters: aligned character by
 * character (`align`), no more than `UNALIGNED` are left over on either side, and more than half
 * are aligned. Its lines are then compared as any block's are (`compareBlock`).
 */
export function matchBlocks(pdf: PdfBlock[], drawn: DrawnBlock[]): number[] {
  const texts = drawn.map((b) => canon(b.lines.map((l) => l.text).join('')));
  const wanted = pdf.map((b) => canon(b.lines.map((l) => l.text).join('')));
  const used = new Set<number>();
  const match = wanted.map((t) => {
    let best = -1;
    let score = 0.5;
    texts.forEach((d, i) => {
      if (used.has(i)) return;
      const s = likeness(t, d);
      if (s > score) [best, score] = [i, s];
    });
    if (best >= 0) used.add(best);
    return best;
  });
  match.forEach((m, b) => {
    if (m >= 0) return;
    let lo = -1;
    for (let k = b - 1; k >= 0 && lo < 0; k--) lo = match[k];
    let hi = texts.length;
    for (let k = b + 1; k < match.length && hi === texts.length; k++)
      if (match[k] >= 0) hi = match[k];
    const t = [...wanted[b]];
    for (let i = lo + 1; i < hi; i++) {
      if (used.has(i)) continue;
      const d = [...texts[i]];
      if (Math.abs(d.length - t.length) > UNALIGNED) continue;
      const same = align(t, d).reduce((n, to) => n + (to >= 0 ? 1 : 0), 0);
      const over = Math.max(t.length, d.length) - same;
      if (over > UNALIGNED || same <= over) continue;
      match[b] = i;
      used.add(i);
      break;
    }
  });
  return match;
}

/** How one PDF block's lines are drawn: per PDF line, the drawn line that reproduces it, or -1. */
export function compareBlock(pdf: PdfBlock, drawn: DrawnBlock) {
  const p = flatten(pdf.lines);
  const d = flatten(drawn.lines);
  const to = align(p.text, d.text);
  /** The drawn line of the nearest aligned character from `k` going by `step`, within reach. */
  const near = (k: number, step: 1 | -1) => {
    for (let u = 0; u <= UNALIGNED; u++) {
      const at = k + step * u;
      if (at < 0 || at >= p.text.length) return null;
      if (to[at] >= 0) return d.line[to[at]];
    }
    return null;
  };
  /** The PDF breaks before character `k`: does the page break there too, and only there? */
  const agrees = (k: number) => {
    const before = near(k - 1, -1);
    const after = near(k, 1);
    return before !== null && after !== null && after === before + 1;
  };
  const reproduced = pdf.lines.map((_, i) => {
    const [s, e] = [p.starts[i], p.starts[i + 1]];
    const on = new Set<number>();
    for (let k = s; k < e; k++) if (to[k] >= 0) on.add(d.line[to[k]]);
    if (on.size !== 1) return -1;
    const j = [...on][0];
    if (i === 0 ? j !== 0 : !agrees(s)) return -1;
    if (i === pdf.lines.length - 1 ? j !== drawn.lines.length - 1 : !agrees(e)) return -1;
    return j;
  });
  // Where each PDF line is drawn, for the page it is on: its first aligned character's line.
  const drawnLineOf = pdf.lines.map((_, i) => {
    for (let k = p.starts[i]; k < p.starts[i + 1]; k++) if (to[k] >= 0) return d.line[to[k]];
    return -1;
  });
  return { reproduced, drawnLineOf };
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Compare what the page draws with the PDF. */
export function measure(pdf: Pdf, page: Drawn): Measures {
  const match = matchBlocks(pdf.blocks, page.blocks);
  let found = 0;
  let pinned = 0;
  let paragraphsEqual = 0;
  let lines = 0;
  let linesEqual = 0;
  let linesOnPage = 0;
  let wrapped = 0;
  let latexLines = 0;
  const dy: number[] = [];
  const dx: number[] = [];
  /** Per PDF page: its proven lines, each with its error if it is a reproduced pinned line. */
  const perPage = new Map<number, { pinned: boolean; err: number | null }[]>();
  pdf.blocks.forEach((block, b) => {
    const drawnIx = match[b];
    const drawn = drawnIx >= 0 ? page.blocks[drawnIx] : null;
    if (drawn) {
      found++;
      if (drawn.pinned) pinned++;
      if (drawn.pinned && drawn.lines.length > block.lines.length) wrapped++;
      latexLines += drawn.lines.filter((l) => l.text.includes('\\')).length;
    }
    const cmp = drawn ? compareBlock(block, drawn) : null;
    lines += block.lines.length;
    if (cmp && drawn) {
      const equal = cmp.reproduced.filter((j) => j >= 0).length;
      linesEqual += equal;
      if (equal === block.lines.length && drawn.lines.length === block.lines.length)
        paragraphsEqual++;
    }
    block.lines.forEach((line, i) => {
      const at = cmp ? cmp.drawnLineOf[i] : -1;
      const dl = drawn && at >= 0 ? drawn.lines[at] : null;
      if (dl?.page === line.page) linesOnPage++;
      let err: number | null = null;
      const j = cmp ? cmp.reproduced[i] : -1;
      if (drawn?.pinned && j >= 0) {
        const r = drawn.lines[j];
        if (r.page === line.page) {
          dy.push(Math.abs(r.y - line.y));
          dx.push(Math.abs(r.x - line.x));
          err = Math.max(Math.abs(r.y - line.y), Math.abs(r.x - line.x));
        }
      }
      const list = perPage.get(line.page) ?? [];
      list.push({ pinned: !!drawn?.pinned, err });
      perPage.set(line.page, list);
    });
  });
  const pinnedPageDetail = [...perPage.entries()]
    .filter(([, ls]) => ls.every((l) => l.pinned))
    .sort(([a], [b]) => a - b)
    .map(([p, ls]) => {
      const complete = ls.every((l) => l.err !== null);
      const errs = ls.flatMap((l) => (l.err === null ? [] : [l.err]));
      return { page: p, worst: errs.length ? Math.max(...errs) : null, complete };
    });
  return {
    mapBlocks: pdf.mapBlocks,
    exact: pdf.blocks.length,
    found,
    pinned,
    paragraphs: pdf.blocks.length,
    paragraphsEqual,
    lines,
    linesEqual,
    linesOnPage,
    wrapped,
    latexLines,
    pages: page.pages,
    pdfPages: pdf.pages,
    pinnedLines: dy.length,
    dyMedian: median(dy),
    dyMax: dy.length ? Math.max(...dy) : null,
    dxMax: dx.length ? Math.max(...dx) : null,
    pinnedPages: pinnedPageDetail.length,
    pinnedPagesWithin: pinnedPageDetail.filter(
      (p) => p.complete && p.worst !== null && p.worst <= TOLERANCE_PT,
    ).length,
    pinnedPageDetail,
  };
}

// ------------------------------------------------------------------ The report

export type Phase = 'live' | 'settled';
export type Row = { fixture: string; policy: string; phase: Phase; m: Measures };
/** One edit of a replayed session: pages drawn just before its build arrived, and the PDF's. */
export type SessionStep = { edit: string; drawn: number; pdf: number };
export type Session = { fixture: string; policy: string; steps: SessionStep[] };
/** A fixture not measured, and why. */
export type NotYet = { fixture: string; why: string };

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(0)}% (${n}/${d})` : '–');
const pt = (v: number | null) => (v === null ? '–' : v.toFixed(2));

/** The report, as Markdown. */
export function report(r: {
  when: string;
  rows: Row[];
  sessions: Session[];
  /** Per fixture, the fonts Chromium drew a paragraph and its emphasis in. */
  fonts: Record<string, { body: string; emphasis: string }>;
  notYet: NotYet[];
  notes: string[];
}): string {
  const out: string[] = [
    '# Pages fidelity',
    '',
    '<!-- Written by tests/e2e/pages-fidelity.spec.ts (scripts/pages/fidelity.ts). Do not edit by hand. -->',
    '',
    `Measured ${r.when}. What the page Pages draws, against the PDF the build made of the same text,`,
    'per fixture and per line-breaking policy (`tex`: total fit with hyphenation; `first-fit`: as a',
    'browser breaks), before the build\'s line map is applied ("live": the page as its own breaker set',
    'it, as it is while typing) and after ("settled": blocks the build saw unchanged pinned to TeX\'s',
    "lines). DESIGN 5 budgets: paragraphs whose live lines equal TeX's ≥ 85% without `microtype`;",
    '100% of pinned pages within 0.5 pt of the PDF at every line; page count right before the build',
    'right for ≥ 90% of edits in a replayed session.',
    '',
    'How it is counted: only blocks the line map proves (`exact`) are measured, since only their line',
    'ends are known. A PDF line is *equal* when the page draws a line with the same characters and',
    'breaks before and after it where the PDF does (aligned character by character; up to three',
    'differing characters, such as a citation drawn as its key, are aligned around, more counts as',
    'not equal). *On page*: the line is drawn on the sheet the PDF has it on. *dy*: baseline error',
    'of equal lines of pinned blocks. A *pinned page* is a PDF page whose proven lines are all drawn',
    'by pinned blocks; it is *within 0.5 pt* when every one is equal, on its page, and its baseline',
    "and left edge are each within 0.5 pt. *Pinned blocks wrapped*: pinned on TeX's line ends, yet",
    'drawn on more rows than TeX made lines (a line drawn wider than the column wraps). *Lines',
    "showing LaTeX*: drawn lines with a backslash, where the page shows a command's source (a",
    'citation, a reference, a macro) that the PDF prints as its result.',
    '',
    '## Lines and pages',
    '',
    '| Fixture | Policy | Phase | Exact blocks (of map) | Pinned | Paragraphs equal | Lines equal | Lines on their page | Sheets / PDF pages | dy median / max (pt) | dx max (pt) | Pinned pages within 0.5 pt | Pinned blocks wrapped | Lines showing LaTeX |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const { fixture, policy, phase, m } of r.rows)
    out.push(
      `| ${fixture} | ${policy} | ${phase} | ${m.exact} of ${m.mapBlocks} (found ${m.found}) | ${m.pinned} | ${pct(m.paragraphsEqual, m.paragraphs)} | ${pct(m.linesEqual, m.lines)} | ${pct(m.linesOnPage, m.lines)} | ${m.pages} / ${m.pdfPages} | ${pt(m.dyMedian)} / ${pt(m.dyMax)} | ${pt(m.dxMax)} | ${m.pinnedPages ? pct(m.pinnedPagesWithin, m.pinnedPages) : 'none pinned'} | ${m.wrapped} | ${m.latexLines} |`,
    );
  const detail = r.rows.filter((x) => x.phase === 'settled' && x.m.pinnedPageDetail.length);
  if (detail.length) {
    out.push('', '### Pinned pages, settled', '');
    out.push('| Fixture | Policy | Page | Every line equal and on its page | Worst error (pt) |');
    out.push('| --- | --- | --- | --- | --- |');
    for (const { fixture, policy, m } of detail)
      for (const p of m.pinnedPageDetail)
        out.push(
          `| ${fixture} | ${policy} | ${p.page} | ${p.complete ? 'yes' : 'no'} | ${pt(p.worst)} |`,
        );
  }
  if (Object.keys(r.fonts).length) {
    out.push('', '## Fonts the page was drawn in', '');
    out.push('| Fixture | A paragraph | Its emphasis |', '| --- | --- | --- |');
    for (const [f, x] of Object.entries(r.fonts)) out.push(`| ${f} | ${x.body} | ${x.emphasis} |`);
  }
  if (r.sessions.length) {
    out.push('', '## Page count right before the build (replayed session)', '');
    out.push(
      '| Fixture | Policy | Edits with the page count right | Each edit: sheets / PDF pages |',
    );
    out.push('| --- | --- | --- | --- |');
    for (const s of r.sessions) {
      const right = s.steps.filter((x) => x.drawn === x.pdf).length;
      out.push(
        `| ${s.fixture} | ${s.policy} | ${pct(right, s.steps.length)} | ${s.steps.map((x) => `${x.edit}: ${x.drawn}/${x.pdf}`).join('; ')} |`,
      );
    }
  }
  if (r.notYet.length) {
    out.push('', '## Not yet measured', '');
    for (const n of r.notYet) out.push(`- **${n.fixture}**: ${n.why}`);
  }
  if (r.notes.length) {
    out.push('', '## Where it falls short', '');
    for (const n of r.notes) out.push(`- ${n}`);
  }
  out.push('');
  return out.join('\n');
}
