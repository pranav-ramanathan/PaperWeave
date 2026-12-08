// TeX's logos as the kernel sets them (logo.ts): their kerns, and the width they come to.
import { expect, test } from 'vitest';
import { LOGOS, logoEm, SCRIPT } from './logo';

// Times' advances, in ems (Adobe's AFM for Times-Roman and Times-Bold, which ptmr8r and ptmb8r
// are made from): what the ICML 2026 example is set in.
const ROMAN: Record<string, number> = { L: 0.611, A: 0.722, T: 0.611, E: 0.611, X: 0.722 };
const BOLD: Record<string, number> = { L: 0.667, A: 0.722, T: 0.667, E: 0.667, X: 0.722 };

test("the kernel's kerns, the A at the script size and the E lowered (latex.ltx)", () => {
  expect(LOGOS.TeX!.map((p) => [p.g, p.kern, !!p.lower])).toEqual([
    ['T', 0, false],
    ['E', -0.1667, true],
    ['X', -0.125, false],
  ]);
  expect(LOGOS.LaTeX!.map((p) => [p.g, p.kern, !!p.small])).toEqual([
    ['L', 0, false],
    ['A', -0.36, true],
    ['T', -0.15, false],
    ['E', -0.1667, false],
    ['X', -0.125, false],
  ]);
  expect(SCRIPT).toBe(0.7);
  expect(LOGOS['LaTeX2ε']!.slice(-2).map((p) => [p.g, p.kern, !!p.sub])).toEqual([
    ['2', 0.15, false],
    ['ε', 0, true],
  ]);
});

test("\\LaTeX comes to the PDF's width, plain and bold (the ICML example's build)", () => {
  // pdf.js on that PDF, from the L's left edge to the X's right, over the size: 2.2524 em plain,
  // 2.4253 em bold (microtype's expansion moves each by up to 0.6%).
  const plain = logoEm('LaTeX', (g) => ROMAN[g]!)!;
  const bold = logoEm('LaTeX', (g) => BOLD[g]!)!;
  expect(Math.abs(plain / 2.2524 - 1)).toBeLessThan(0.006);
  expect(Math.abs(bold / 2.4253 - 1)).toBeLessThan(0.006);
  // "LaTeX" in plain letters, as it was drawn before: 2.832 em, 0.58 em (two word spaces) wider.
  expect(0.611 + 0.444 + 0.611 + 0.444 + 0.722 - plain).toBeGreaterThan(0.5);
  expect(logoEm('TeX', (g) => ROMAN[g]!)).toBeCloseTo(0.611 + 0.611 + 0.722 - 0.2917, 4);
  expect(logoEm('BibTeX', () => 1)).toBeUndefined();
});
