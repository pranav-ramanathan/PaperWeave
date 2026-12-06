import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { countedOf, counting } from './counted';
import { provisional } from './numbers';

const PAPER = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{One}\\label{sec:one}',
  'Words of the first paragraph.',
  '',
  '\\begin{equation}',
  '  a = b \\label{eq:a}',
  '\\end{equation}',
  '\\section{Two}\\label{sec:two}',
  'Words of the second paragraph.',
  '\\end{document}',
  '',
].join('\n');

describe('the numbers of a text, counted once and carried over plain typing (G1-F23)', () => {
  const open = () => {
    const ytext = new Y.Doc().getText('t');
    ytext.insert(0, PAPER);
    return ytext;
  };
  const whole = (ytext: Y.Text, built = {}) =>
    provisional({ 'main.tex': ytext.toString() }, 'main.tex', built);

  it('typing words counts nothing again, and gives what a count of the whole text gives', () => {
    const ytext = open();
    const built = {};
    expect(countedOf(ytext, 'main.tex', built)).toEqual(whole(ytext));
    const before = { ...counting };
    let at = PAPER.indexOf('first') + 2;
    for (const key of 'quickly typed') {
      ytext.insert(at++, key);
      expect(countedOf(ytext, 'main.tex', built)).toEqual(whole(ytext));
    }
    // Asked twice of one text: one answer, the same object.
    expect(countedOf(ytext, 'main.tex', built)).toBe(countedOf(ytext, 'main.tex', built));
    expect(counting.whole).toBe(before.whole);
    expect(counting.carried).toBe(before.carried + 'quickly typed'.length);
  });

  it('a heading typed, a build that arrives, and several changes at once are counted again or carried rightly', () => {
    const ytext = open();
    const built = {};
    countedOf(ytext, 'main.tex', built);
    let before = counting.whole;
    ytext.insert(PAPER.indexOf('Words of the second'), '\\section{New}\n');
    expect(countedOf(ytext, 'main.tex', built)).toEqual(whole(ytext));
    expect(counting.whole).toBe(before + 1);
    // The build's numbers are others: counted with them.
    const later = { 'sec:one': { number: 'I' } };
    before = counting.whole;
    expect(countedOf(ytext, 'main.tex', later)).toEqual(whole(ytext, later));
    expect(counting.whole).toBe(before + 1);
    // Two changes between two askings, far apart: carried as one stretch, or counted; right either way.
    ytext.insert(ytext.toString().indexOf('first'), 'very ');
    ytext.insert(ytext.toString().indexOf('second'), 'very ');
    expect(countedOf(ytext, 'main.tex', later)).toEqual(whole(ytext, later));
    // Changed in one transaction, in two places.
    ytext.doc!.transact(() => {
      ytext.insert(ytext.toString().indexOf('very'), 'x');
      ytext.delete(ytext.toString().lastIndexOf('very'), 2);
    });
    expect(countedOf(ytext, 'main.tex', later)).toEqual(whole(ytext, later));
  });
});
