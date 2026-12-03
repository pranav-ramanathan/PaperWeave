import { describe, expect, test, vi } from 'vitest';
import { BrowserMetrics, type MeasureContext } from './measure.ts';

// A stand-in canvas: 0.5 em per character, 0.6 em for the face named "Wide".
function fakeContext() {
  const calls: string[] = [];
  const ctx: MeasureContext = {
    font: '',
    measureText(text) {
      calls.push(`${ctx.font}|${text}`);
      const px = parseFloat(/(\d+)px/.exec(ctx.font)![1]!);
      return { width: text.length * px * (ctx.font.includes('Wide') ? 0.6 : 0.5) };
    },
  };
  return { ctx, calls };
}
const resolve = (name: string) =>
  name === 'cmr10'
    ? { family: 'Latin Modern' }
    : name === 'wide'
      ? { family: 'Wide', weight: 700 }
      : undefined;

describe('BrowserMetrics', () => {
  test('width scales to the size and is cached per word', () => {
    const { ctx, calls } = fakeContext();
    const m = new BrowserMetrics(ctx, { resolve });
    expect(m.width('abcd', { name: 'cmr10', size: 10 })).toBeCloseTo(20, 9);
    expect(m.width('abcd', { name: 'cmr10', size: 20 })).toBeCloseTo(40, 9);
    expect(calls).toHaveLength(1);
    expect(m.width('abcd', { name: 'wide', size: 10 })).toBeCloseTo(24, 9);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('normal 700 1000px Wide');
    m.clear();
    m.width('abcd', { name: 'cmr10', size: 10 });
    expect(calls).toHaveLength(3);
  });

  test('glue is XeTeX’s: half to stretch, a third to shrink', () => {
    const { ctx } = fakeContext();
    const g = new BrowserMetrics(ctx, { resolve }).space({ name: 'cmr10', size: 12 });
    expect(g).toEqual({ width: 6, stretch: 3, shrink: 2, extra: 2 });
  });

  test('has() needs a face, and a loaded one when asked', () => {
    const { ctx } = fakeContext();
    const loaded = vi.fn(() => false);
    expect(new BrowserMetrics(ctx, { resolve }).has({ name: 'cmr10', size: 9 })).toBe(true);
    expect(new BrowserMetrics(ctx, { resolve }).has({ name: 'nope', size: 9 })).toBe(false);
    expect(new BrowserMetrics(ctx, { resolve, loaded }).has({ name: 'cmr10', size: 9 })).toBe(
      false,
    );
    expect(() =>
      new BrowserMetrics(ctx, { resolve }).width('a', { name: 'nope', size: 9 }),
    ).toThrow(/nope/);
  });
});
