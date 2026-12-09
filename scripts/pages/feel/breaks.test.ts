// Criterion 16 without a browser: the page's line breaker against TeX's lines, on the first build of
// each CI paper of the feel check (its source, line map and look, as the spec read them on main).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reportOf, type ServedLook } from '../../../apps/web/lib/pages/styles.ts';
import type { BlockLines } from '../../../packages/latex/src/linemap.ts';
import { agreement, tfmOf } from './breaks.ts';

type Built = { source: string; blocks: BlockLines[]; look: ServedLook };
const built = (paper: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures', `${paper}.build.json`), 'utf8'),
  ) as Built;
const agree = (b: Built, look = b.look) =>
  agreement(b.source, 'main.tex', b.blocks, { look, report: reportOf(look) });

describe('the page breaks body paragraphs where TeX does (16)', () => {
  it('names the font table of a body face', () => {
    expect(tfmOf('NimbusRomNo9L-Regu')).toBe('ptmr7t');
    expect(tfmOf('ABCDEF+CMR10')).toBe('cmr10');
    expect(tfmOf('Helvetica')).toBeNull();
  });

  it('the article paper: every paragraph, in Computer Modern without microtype, as TeX broke it', () => {
    const a = agree(built('article'));
    expect(a.paragraphs).toBe(11);
    expect(a.same).toBe(11);
    expect(a.differ).toEqual([]);
  });

  it('counts a paragraph broken otherwise: the same paper set 20 pt narrower', () => {
    const b = built('article');
    const narrow = {
      ...b.look,
      textBlock: { ...b.look.textBlock, width: b.look.textBlock.width - 20 },
      columns: b.look.columns.map((c) => ({ ...c, width: c.width - 20, right: c.right - 20 })),
    };
    const a = agree(b, narrow);
    expect(a.paragraphs).toBe(11);
    expect(a.same).toBeLessThan(11);
    expect(a.differ[0]).toMatch(/^".*": TeX's lines start .*; the page's /);
  });

  it('the two-column paper: its plain paragraphs measured, the rest named', () => {
    const a = agree(built('twocol'));
    expect(a.paragraphs).toBe(17);
    expect(a.skipped).toEqual({
      'set in from the column (a quotation, the abstract)': 1,
      'not proven by the map': 1,
      'a list item': 3,
    });
    expect(a.same + a.differ.length).toBe(17);
  });
});
