// The fidelity measures (fidelity.ts) neither flatter the page nor the PDF: a line end moved by
// one word, a hyphen not drawn, a line wrapped in two, a baseline 0.6 pt off each count against
// the page; text the page draws differently (a citation as its key) is aligned around.
import { describe, expect, it } from 'vitest';
import {
  compareBlock,
  type DrawnBlock,
  type DrawnLine,
  measure,
  type Pdf,
  type PdfBlock,
  report,
} from './fidelity';

const pdfBlock = (lines: string[], page = 1, y0 = 100): PdfBlock => ({
  lines: lines.map((text, i) => ({ text, page, x: 72, y: y0 + 12 * i })),
});
const drawnBlock = (
  lines: (string | Partial<DrawnLine>)[],
  pinned = true,
  page = 1,
  y0 = 100,
): DrawnBlock => ({
  pinned,
  lines: lines.map((l, i) => ({
    text: '',
    hyphen: false,
    page,
    x: 72,
    y: y0 + 12 * i,
    ...(typeof l === 'string' ? { text: l } : l),
  })),
});

const TEX = [
  'The quick brown fox jumps over the lazy dog and',
  'runs into the forest where it meets a com-',
  'panion of many years.',
];

describe('compareBlock', () => {
  it('reproduces the same lines', () => {
    const d = drawnBlock([TEX[0], TEX[1].replace(/-$/, ''), TEX[2]]);
    d.lines[1].hyphen = true;
    expect(compareBlock(pdfBlock(TEX), d).reproduced).toEqual([0, 1, 2]);
  });

  it('counts a line end moved by one word against both lines it touches', () => {
    const d = drawnBlock([
      'The quick brown fox jumps over the lazy dog',
      'and runs into the forest where it meets a com',
      'panion of many years.',
    ]);
    d.lines[1].hyphen = true;
    expect(compareBlock(pdfBlock(TEX), d).reproduced).toEqual([-1, -1, 2]);
  });

  it('counts a hyphen not drawn, and a line wrapped in two', () => {
    const noHyphen = drawnBlock([
      TEX[0],
      'runs into the forest where it meets a',
      'companion of many years.',
    ]);
    expect(compareBlock(pdfBlock(TEX), noHyphen).reproduced).toEqual([0, -1, -1]);
    const wrapped = drawnBlock([
      'The quick brown fox jumps',
      'over the lazy dog and',
      TEX[1].replace(/-$/, ''),
      TEX[2],
    ]);
    wrapped.lines[2].hyphen = true;
    expect(compareBlock(pdfBlock(TEX), wrapped).reproduced).toEqual([-1, 2, 3]);
  });

  it('aligns around a few characters drawn differently, not around many', () => {
    const pdf = pdfBlock(['merging without losing work [2].', 'Earlier systems used servers.']);
    const near = drawnBlock(['merging without losing work [12].', 'Earlier systems used servers.']);
    expect(compareBlock(pdf, near).reproduced).toEqual([0, 1]);
    // The key of a citation where the PDF has its number: the line still ends after it.
    const key = drawnBlock([
      'merging without losing work \\cite{shapiro2011}.',
      'Earlier systems used servers.',
    ]);
    expect(compareBlock(pdf, key).reproduced).toEqual([0, 1]);
    // Seven characters drawn otherwise at the end: where the page breaks among them is not known,
    // and it is not counted as agreeing.
    const farEnd = pdfBlock([
      'merging without losing work [12345]',
      'and earlier systems used servers.',
    ]);
    const keyEnd = drawnBlock([
      'merging without losing work \\cite{abc}',
      'and earlier systems used servers.',
    ]);
    expect(compareBlock(farEnd, keyEnd).reproduced).toEqual([-1, -1]);
  });
});

describe('measure', () => {
  const pdf: Pdf = {
    pages: 2,
    mapBlocks: 3,
    blocks: [pdfBlock(TEX, 1, 100), pdfBlock(['A second paragraph, short.'], 2, 90)],
  };
  const tex = () => {
    const d = drawnBlock([TEX[0], TEX[1].replace(/-$/, ''), TEX[2]], true, 1, 100);
    d.lines[1].hyphen = true;
    return d;
  };

  it('finds the blocks in order and counts paragraphs, lines and pages', () => {
    const m = measure(pdf, {
      pages: 2,
      blocks: [tex(), drawnBlock(['A second paragraph, short.'], true, 2, 90)],
    });
    expect(m).toMatchObject({
      exact: 2,
      found: 2,
      pinned: 2,
      paragraphsEqual: 2,
      lines: 4,
      linesEqual: 4,
      linesOnPage: 4,
      pinnedPages: 2,
      pinnedPagesWithin: 2,
      dyMax: 0,
    });
  });

  it('holds a pinned page to 0.5 pt at every line', () => {
    const late = drawnBlock(['A second paragraph, short.'], true, 2, 90.6);
    const m = measure(pdf, { pages: 2, blocks: [tex(), late] });
    expect(m.pinnedPages).toBe(2);
    expect(m.pinnedPagesWithin).toBe(1);
    expect(m.pinnedPageDetail[1]).toMatchObject({ page: 2, complete: true });
    expect(m.pinnedPageDetail[1].worst).toBeCloseTo(0.6);
  });

  it('does not call a page pinned while one of its blocks is live, nor within when a line moved page', () => {
    const live = drawnBlock(['A second paragraph, short.'], false, 2, 90);
    expect(measure(pdf, { pages: 2, blocks: [tex(), live] }).pinnedPages).toBe(1);
    const moved = drawnBlock(['A second paragraph, short.'], true, 3, 90);
    const m = measure(pdf, { pages: 3, blocks: [tex(), moved] });
    expect(m.linesOnPage).toBe(3);
    expect(m.pinnedPageDetail[1]).toMatchObject({ page: 2, complete: false, worst: null });
    expect(m.pinnedPagesWithin).toBe(1);
  });

  it('writes a report with every row', () => {
    const m = measure(pdf, { pages: 2, blocks: [tex()] });
    const md = report({
      when: '2026-12-04',
      rows: [{ fixture: 'x', policy: 'tex', phase: 'live', m }],
      sessions: [{ fixture: 'x', policy: 'tex', steps: [{ edit: 'e', drawn: 2, pdf: 2 }] }],
      fonts: { x: { body: 'LMRoman10-Regular (9)', emphasis: '–' } },
      notYet: [{ fixture: 'y', why: 'later' }],
      notes: ['short'],
    });
    expect(md).toContain('| x | tex | live | 2 of 3 (found 1) | 1 | 50% (1/2) | 75% (3/4) |');
    expect(md).toContain('100% (1/1)');
    expect(md).toContain('- **y**: later');
  });
});
