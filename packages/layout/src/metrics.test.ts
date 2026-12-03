import { describe, expect, test } from 'vitest';
import cmbx12 from './fixtures/metrics/cmbx12.json';
import cmr10 from './fixtures/metrics/cmr10.json';
import ptmr7t from './fixtures/metrics/ptmr7t.json';
import truth from './fixtures/metrics/truth.json';
import { type FontTable, TableMetrics } from './metrics.ts';

const tables = [cmr10, ptmr7t, cmbx12] as unknown as FontTable[];
const metrics = new TableMetrics(tables);
const SP = 65536; // scaled points per TeX point

describe('widths from .tfm tables equal TeX', () => {
  test('the fixture is 500 words in three fonts', () => {
    expect(truth.words).toHaveLength(500);
    expect(truth.fonts.map((f) => f.name)).toEqual(['cmr10', 'ptmr7t', 'cmbx12']);
    for (const f of truth.fonts) expect(f.sp).toHaveLength(500);
  });

  for (const f of truth.fonts) {
    test(`${f.name} at ${f.size} pt: every word within 0.01 pt of TeX's own \\wd`, () => {
      let worst = 0;
      truth.words.forEach((word, i) => {
        const tex = f.sp[i]! / SP;
        const err = Math.abs(metrics.width(word, f) - tex);
        worst = Math.max(worst, err);
        expect(err, `${f.name} ${JSON.stringify(word)}: TeX ${tex}`).toBeLessThan(0.01);
      });
      expect(worst).toBeLessThan(0.01);
    });
  }
});

describe('ligatures, kerns and glue', () => {
  const font = { name: 'cmr10', size: 10 };
  const w = (t: string) => metrics.width(t, font);
  const ch = (c: number) => (cmr10.chars as Record<string, number[]>)[String(c)]![0]! * 10;

  test('fi is one character, and ff + i ligates again to ffi', () => {
    expect(w('fi')).toBeCloseTo(ch(0o14), 9);
    expect(w('ffi')).toBeCloseTo(ch(0o16), 9);
    expect(w('fi')).not.toBeCloseTo(w('f') + w('i'), 3);
  });

  test('quotes and dashes ligate; the Unicode spelling is the same', () => {
    expect(w('``')).toBeCloseTo(ch(0o134), 9);
    expect(w('--')).toBeCloseTo(ch(0o173), 9);
    expect(w('“x”')).toBeCloseTo(w("``x''"), 9);
    expect(w('ﬁ')).toBeCloseTo(w('fi'), 9);
  });

  test('a kerned pair is narrower than its letters apart', () => {
    expect(w('AV')).toBeLessThan(w('A') + w('V') - 0.1);
  });

  test('width scales with the size, and the empty word has none', () => {
    expect(metrics.width('Pages', { name: 'cmr10', size: 20 })).toBeCloseTo(2 * w('Pages'), 9);
    expect(w('')).toBe(0);
  });

  test('a character the font lacks takes the width of x', () => {
    expect(w('中')).toBeCloseTo(ch(0x78), 9);
  });

  test('interword glue is the fontdimens at the size', () => {
    const g = metrics.space({ name: 'cmr10', size: 10.95 });
    expect(g.width).toBeCloseTo(3.65, 2);
    expect(g.stretch).toBeCloseTo(1.825, 2);
    expect(g.shrink).toBeCloseTo(1.21666, 2);
    expect(g.extra).toBeCloseTo(1.21666, 2);
  });

  test('an unknown font is refused, and `has` says so', () => {
    expect(metrics.has({ name: 'cmr10', size: 9 })).toBe(true);
    expect(metrics.has({ name: 'cmr12', size: 9 })).toBe(false);
    expect(() => metrics.width('a', { name: 'cmr12', size: 9 })).toThrow(/cmr12/);
  });
});
