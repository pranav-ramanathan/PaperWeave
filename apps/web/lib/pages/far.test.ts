// Estimated lines of blocks far from the screen (far.ts): lines of the shape the layout reads, and
// about as many as the block is broken into.
import { expect, test } from 'vitest';
import { roughLines } from './far';
import { ATOM, breakText, type Line, type Measure, type Para, type Setting } from './lines';

// Every character 6 px wide, spaces too: the average character of the font is exact.
const measure: Measure = (text) => text.length * 6;
const charW = () => 6;
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });
const set: Setting = { width: 420, indent: 18, justify: true };

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const WORDS = 'a an the signal noise estimate of measured under robust window sample is'.split(' ');
const prose = (rnd: () => number, n: number) =>
  Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ');

/** Every character on exactly one line, in order; every line but the last ends after spaces. */
function wellFormed(p: Para, lines: Line[]) {
  expect(lines[0].from).toBe(0);
  expect(lines.at(-1)!.to).toBe(p.text.length);
  lines.forEach((l, i) => {
    if (i > 0) expect(l.from).toBe(lines[i - 1].to);
    expect(l.hyphen).toBe(false);
    if (i < lines.length - 1) {
      expect(l.trail).toBeGreaterThan(0);
      expect(p.text.slice(l.to - l.trail, l.to)).toBe(' '.repeat(l.trail));
      expect(p.text[l.to]).not.toBe(' ');
    }
  });
}

test('estimated lines are well formed, and as many as first fit breaks the block into, give or take one', () => {
  const rnd = seeded(7);
  for (let i = 0; i < 200; i++) {
    const p = para(prose(rnd, 5 + Math.floor(rnd() * 120)));
    const rough = roughLines(p, set, charW);
    wellFormed(p, rough);
    const broken = breakText(p, set, measure, { policy: 'first-fit' }).lines;
    expect(Math.abs(rough.length - broken.length)).toBeLessThanOrEqual(1);
  }
});

test('an empty block has one empty line, a short one one line', () => {
  expect(roughLines(para(''), set, charW)).toEqual([
    { from: 0, to: 0, trail: 0, hyphen: false, space: 0, natural: 0 },
  ]);
  const one = roughLines(para('a few words'), set, charW);
  expect(one).toHaveLength(1);
  expect(one[0]).toMatchObject({ from: 0, to: 11, trail: 0 });
});

test('the first line is shorter by the indent, and an atom takes its own width', () => {
  // 69 characters fit in the 420 px line, 66 in the first (18 px of indent).
  const words = Array.from({ length: 40 }, () => 'ab').join(' ');
  const lines = roughLines(para(words), set, charW);
  expect(lines[0].to - lines[0].trail).toBeLessThanOrEqual(66);
  expect(lines[1].to - lines[1].from - lines[1].trail).toBeLessThanOrEqual(70);
  // A formula 300 px wide fills most of the first line by itself.
  const text = `x ${ATOM} y ${'ab '.repeat(30).trim()}`;
  const withAtom: Para = {
    text,
    runs: [
      { from: 0, to: 2, font: 'f' },
      { from: 2, to: 3, font: '', atom: 300 },
      { from: 3, to: text.length, font: 'f' },
    ],
  };
  const rough = roughLines(withAtom, set, charW);
  wellFormed(withAtom, rough);
  expect(rough[0].to).toBeLessThan(30);
});
