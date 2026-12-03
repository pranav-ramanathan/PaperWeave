import { describe, expect, test } from 'vitest';
import fixture from './fixtures/hyphenation.showhyphens.json' with { type: 'json' };
import {
  createHyphenator,
  hyphenateEnglish,
  hyphenatorForPaper,
  parseHyphenationCommands,
} from './hyphenate.ts';

// The fixture holds what TeX itself printed for each word (\showhyphens in the TeX image, once).
// A hyphenated word comes back as `hy-phen-ation`; `show` puts a dash at each offset to compare.
const show = (word: string, points: number[]): string => {
  let out = '';
  for (let i = 0; i < word.length; i++) out += (points.includes(i) ? '-' : '') + word[i];
  return out;
};

describe('against TeX (\\showhyphens)', () => {
  test("the fixture is the size the plan asks for and uses TeX's default minima", () => {
    expect(Object.keys(fixture.plain).length).toBeGreaterThanOrEqual(300);
    expect(fixture.lefthyphenmin).toBe(2);
    expect(fixture.righthyphenmin).toBe(3);
    const hyphenated = Object.values(fixture.plain).filter((s) => s.includes('-')).length;
    expect(hyphenated).toBeGreaterThan(100);
  });

  test("the points of every one of the words equal TeX's", () => {
    const wrong: string[] = [];
    for (const [word, shown] of Object.entries(fixture.plain)) {
      const mine = show(
        word,
        hyphenateEnglish(word, fixture.lefthyphenmin, fixture.righthyphenmin),
      );
      if (mine !== shown) wrong.push(`${word}: TeX ${shown}, here ${mine}`);
    }
    expect(wrong).toEqual([]);
  });

  test("the paper's \\hyphenation words give TeX's points", () => {
    const { hyphenationCommand, points } = fixture.paperExceptions;
    const h = hyphenatorForPaper(
      `\\documentclass{article}\n${hyphenationCommand}\n\\begin{document}`,
    );
    const wrong: string[] = [];
    for (const [word, shown] of Object.entries(points)) {
      const mine = show(word, h(word));
      if (mine !== shown) wrong.push(`${word}: TeX ${shown}, here ${mine}`);
    }
    expect(wrong).toEqual([]);
    // The exceptions really changed something compared with the patterns alone.
    expect(show('computer', hyphenateEnglish('computer'))).not.toBe(points.computer);
    expect(show('hyphenation', hyphenateEnglish('hyphenation'))).toBe(points.hyphenation);
  });
});

describe('minima and limits', () => {
  test('breaks leave 2 letters before and 3 after by default', () => {
    for (const word of Object.keys(fixture.plain)) {
      for (const k of hyphenateEnglish(word)) {
        expect(k).toBeGreaterThanOrEqual(2);
        expect(word.length - k).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test('the minima are parameters', () => {
    // hy-phen-a-tion: the patterns alone allow a break after 2, 5 and 6 letters.
    const all = hyphenateEnglish('hyphenation', 1, 1);
    expect(all.length).toBeGreaterThan(0);
    const narrow = hyphenateEnglish('hyphenation', 5, 5);
    expect(narrow.every((k) => k >= 5 && 11 - k >= 5)).toBe(true);
    expect(hyphenateEnglish('hyphenation', 6, 6)).toEqual([]);
  });

  test('the minima also cut an exception word', () => {
    // ta-ble is TeX's own exception: allowed with 2 and 3, cut once 4 letters must follow.
    expect(hyphenateEnglish('table')).toEqual([2]);
    expect(hyphenateEnglish('table', 2, 4)).toEqual([]);
    expect(hyphenateEnglish('table', 3, 3)).toEqual([]);
  });

  test('a word that is too short, too long, or not only letters gets no points', () => {
    expect(hyphenateEnglish('the')).toEqual([]);
    expect(hyphenateEnglish('hyphen-ation')).toEqual([]);
    expect(hyphenateEnglish('hyphen4tion')).toEqual([]);
    expect(hyphenateEnglish('')).toEqual([]);
    expect(hyphenateEnglish('hyphenation'.repeat(6))).toEqual([]);
    expect(hyphenateEnglish('hyphenation'.repeat(5)).length).toBeGreaterThan(0);
  });

  test('case is folded', () => {
    expect(hyphenateEnglish('Hyphenation')).toEqual(hyphenateEnglish('hyphenation'));
    expect(hyphenateEnglish('HYPHENATION')).toEqual(hyphenateEnglish('hyphenation'));
  });
});

describe('Liang on a tiny table', () => {
  // The example from Liang's thesis: patterns that interact. `.ab1c` allows a break after `ab`,
  // `b2c` forbids one between b and c (an even weight beats the odd one below it).
  const tiny = (patterns: string, exceptions = '') => createHyphenator({ patterns, exceptions });

  test('the highest weight wins and odd means break', () => {
    expect(tiny('ab1c')('abcdefgh', 1, 1)).toEqual([2]);
    expect(tiny('ab1c b2c')('abcdefgh', 1, 1)).toEqual([]);
    expect(tiny('ab1c b2c b3c')('abcdefgh', 1, 1)).toEqual([2]);
  });

  test('a dot anchors a pattern to the start or the end of the word', () => {
    expect(tiny('.ab1c')('abcdabc', 1, 1)).toEqual([2]);
    expect(tiny('ab1c.')('abcdabc', 1, 1)).toEqual([6]);
    expect(tiny('.ab1c.')('abcdabc', 1, 1)).toEqual([]);
  });

  test('a digit before the first letter applies before it, one after the last applies after it', () => {
    expect(tiny('1cd')('abcdef', 1, 1)).toEqual([2]);
    expect(tiny('cd1')('abcdef', 1, 1)).toEqual([4]);
  });

  test('an exception beats the patterns, and the later of two exceptions beats the earlier', () => {
    expect(tiny('ab1c', 'ab-cd-ef')('abcdef', 1, 1)).toEqual([2, 4]);
    const h = createHyphenator({ patterns: '', exceptions: 'ab-cdef' }, ['abc-def', 'abcd-ef']);
    expect(h('abcdef', 1, 1)).toEqual([4]);
  });
});

describe('\\hyphenation in a paper', () => {
  test('words are collected from every command, comments dropped', () => {
    const tex = [
      '\\hyphenation{ma-nu-script Fran-ces}',
      '% \\hyphenation{not-used}',
      '\\hyphenation{',
      '  pa-per-weave % trailing comment',
      '  nonsense\\-word ac-cént',
      '}',
      '50\\% of \\hyphenation{real-ly}',
    ].join('\n');
    // `nonsense\-word` (a macro) and `ac-cént` (not plain letters) cannot apply to a word of letters.
    expect(parseHyphenationCommands(tex)).toEqual([
      'ma-nu-script',
      'Fran-ces',
      'pa-per-weave',
      'real-ly',
    ]);
  });

  test("a paper's word overrides the built-in one, and other words are unaffected", () => {
    const h = hyphenatorForPaper('\\hyphenation{re-cip-ro-ci-ty}');
    expect(h('reciprocity')).toEqual([2, 5, 7]);
    expect(hyphenateEnglish('reciprocity')).toEqual([4]);
    expect(h('hyphenation')).toEqual(hyphenateEnglish('hyphenation'));
  });

  test('a paper without the command gets the shared English hyphenator', () => {
    expect(hyphenatorForPaper('\\begin{document}text\\end{document}')).toBe(hyphenateEnglish);
  });
});
