// Pages, the sheets (sheets.ts): the text block on a sheet, and what of a sheet is the page's
// furniture, drawn as the PDF prints it (the running head and its rule, a margin's line numbers,
// the foot), while the text block is the page's own.
import { describe, expect, it, test } from 'vitest';
import { classLook } from './classlooks';
import { CROP_EDGE } from './crops';
import { ARTICLE, bodyOf, frameFromLook, furnitureHole, PX } from './sheets';
import { reportOf } from './styles';

describe('the text block', () => {
  it("is from TeX's top of the text (\\topskip above the first baseline) to a column's foot", () => {
    const b = bodyOf(ARTICLE);
    // The template's build: its first baseline 140.74pt down, \topskip its 10.95pt size.
    expect(b.top / PX).toBeCloseTo(140.74 - 10.95, 6);
    expect(b.bottom).toBeCloseTo(ARTICLE.y + ARTICLE.colH, 6);
    expect(b.left / PX).toBeCloseTo(125.75, 6);
    expect(b.right / PX).toBeCloseTo(125.75 + 358.7, 6);
  });

  it('spans both columns and the gap of a paper in two', async () => {
    const look = (await classLook('ieeetran'))!;
    const f = frameFromLook({ look, report: reportOf(look) });
    expect(f.cols).toBe(2);
    const b = bodyOf(f);
    const last = look.columns[look.columns.length - 1]!;
    expect(b.right / PX).toBeCloseTo(last.right, 0);
  });
});

describe('the furniture', () => {
  it.each(['article', 'ieeetran', 'amsart'] as const)(
    'leaves every row of every column of a %s page to the page, and its head and margins to the PDF',
    async (file) => {
      const look = (await classLook(file))!;
      const f = frameFromLook({ look, report: reportOf(look) });
      const hole = furnitureHole(f);
      // Every row's box, the first line's ascenders included, is inside the hole.
      expect(hole.y).toBeLessThanOrEqual(f.y);
      expect(hole.y + hole.h).toBeGreaterThanOrEqual(f.y + f.colH);
      expect(hole.x).toBeLessThan(f.x);
      expect(hole.x + hole.w).toBeGreaterThan(f.x + f.cols * f.colW + (f.cols - 1) * f.colGap);
      // And nothing of the head or the side margins: the furniture is drawn there.
      expect(hole.y).toBeGreaterThan(0);
      expect(hole.x).toBeGreaterThan(0);
      expect(hole.x + hole.w).toBeLessThan(f.pageW);
      expect(hole.y + hole.h).toBeLessThan(f.pageH);
      // The page number is outside the text block, where the PDF prints it.
      if (f.folio !== null) expect(f.folio < hole.y || f.folio > hole.y + hole.h).toBe(true);
    },
  );
});

test('the furniture starts where a crop stops drawing, CROP_EDGE past the text block', async () => {
  // Nothing may be left between them: an overfull line's ink past the column is in one or the other.
  const look = (await classLook('article'))!;
  const f = frameFromLook({ look, report: reportOf(look) });
  const b = bodyOf(f);
  const hole = furnitureHole(f);
  expect(hole.x + hole.w - b.right).toBeCloseTo(CROP_EDGE * PX, 6);
});
