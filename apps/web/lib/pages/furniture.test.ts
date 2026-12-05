// Pages, the page's furniture (G1-F15): where the folio is drawn, and when a paper's page is its
// class's own (so that "this class is new to PaperWeave" is not said of a plain article).
import { describe, expect, it } from 'vitest';
import { type ClassFile, classLook, sameAsClass } from './classlooks';
import { ARTICLE, frameFromLook, PX } from './sheets';
import { reportOf, type ServedLook } from './styles';

const ARTICLES: ClassFile[] = ['article', 'article-11pt', 'article-12pt'];
const frameOf = (look: ServedLook) => frameFromLook({ look, report: reportOf(look) });

describe('the folio', () => {
  it.each(ARTICLES)('is at the foot of a %s page, where its look found it', async (file) => {
    const look = (await classLook(file))!;
    const frame = frameOf(look);
    // The look says where, up from the foot of the page; the sheet is drawn from its top.
    expect(look.folio).not.toBeNull();
    expect(frame.folio).toBeCloseTo((look.page.height - look.folio!.y) * PX, 6);
    // Below the text block, in the last sixth of the sheet: never at the top.
    expect(frame.folio!).toBeGreaterThan(frame.y + frame.colH);
    expect(frame.folio!).toBeGreaterThan(0.83 * frame.pageH);
    expect(frame.folio!).toBeLessThan(frame.pageH);
  });

  it('is in the middle of the text block, not of the sheet', async () => {
    const look = (await classLook('article'))!;
    const frame = frameOf(look);
    const col = look.columns[0];
    expect(frame.folioX).toBeCloseTo(look.folio!.x * PX, 6);
    expect(Math.abs(frame.folioX - (col.left + col.width / 2) * PX)).toBeLessThan(2);
    expect(Math.abs(frame.folioX - frame.pageW / 2)).toBeGreaterThan(5);
  });

  it('is where the PDF has it, also when that is not the foot (amsart prints it in its head)', async () => {
    const look = (await classLook('amsart'))!;
    const frame = frameOf(look);
    expect(frame.folio).toBeCloseTo((look.page.height - look.folio!.y) * PX, 6);
    expect(frame.folio!).toBeLessThan(frame.y);
  });

  it("is article's own: 30pt below the last line, centred, where the look has none outside the block", async () => {
    const look = (await classLook('article'))!;
    // A numeral inside the text block is not the page number.
    const said: ServedLook = { ...look, folio: { x: 300, y: look.page.height - 300, n: 3 } };
    const frame = frameOf(said);
    const lines = look.textBlock.linesPerColumn!;
    const last = look.margins.topToFirstBaseline! + (lines - 1) * look.leading.value!;
    expect(frame.folio! / PX).toBeCloseTo(last + 30, 0);
    const col = look.columns[0];
    expect(frame.folioX).toBeCloseTo((col.left + col.width / 2) * PX, 6);
  });

  it('is none where the class prints none (the look found no number)', async () => {
    const look = (await classLook('ieeetran'))!;
    expect(look.folio).toBeNull();
    expect(frameOf(look).folio).toBeNull();
  });

  it('is at the foot of the default page, before the paper has a look', () => {
    expect(ARTICLE.folio!).toBeGreaterThan(ARTICLE.y + ARTICLE.colH);
    expect(ARTICLE.folio!).toBeGreaterThan(0.8 * ARTICLE.pageH);
    expect(ARTICLE.folio!).toBeLessThan(ARTICLE.pageH);
  });
});

describe('a paper whose page is its class', () => {
  it('is the same as the class look of the same options, and no other', async () => {
    const a11 = (await classLook('article-11pt'))!;
    const a12 = (await classLook('article-12pt'))!;
    const a10 = (await classLook('article'))!;
    expect(sameAsClass(a11, a11)).toBe(true);
    // The Blank Article, as a build of it measured it: its page is Letter (graphicx), its columns the class's.
    expect(sameAsClass({ ...a11, page: { ...a11.page, width: 612, height: 792 } }, a11)).toBe(true);
    expect(sameAsClass({ ...a11, columns: [{ ...a11.columns[0], lines: 0 }] }, a11)).toBe(true);
    expect(sameAsClass(a11, a12)).toBe(false);
    expect(sameAsClass(a11, a10)).toBe(false);
    expect(sameAsClass({ ...a11, columns: [{ ...a11.columns[0], left: 100 }] }, a11)).toBe(false);
    expect(sameAsClass(a11, (await classLook('amsart'))!)).toBe(false);
  });
});
