// Find in Pages reads atoms as the page shows them (shown.ts, G1-F31; overleaf-power NF5).
import { schema } from '@paperweave/bridge';
import { afterEach, expect, test } from 'vitest';
import { findIn, pageShows, piecesOf } from './shown';

const t = (text: string) => ({ text, atom: false });
const a = (text: string) => ({ text, atom: true });

test('text is found as it was: each character is one place', () => {
  expect(findIn([t('the cost of a day')], 'cost', false)).toEqual([{ from: 4, to: 8 }]);
  expect(findIn([t('Cost and cost')], 'cost', true)).toEqual([{ from: 9, to: 13 }]);
  expect(findIn([t('Cost and cost')], 'COST', false)).toEqual([
    { from: 0, to: 4 },
    { from: 9, to: 13 },
  ]);
  expect(findIn([t('anything')], '', false)).toEqual([]);
});

test('an atom is found by what it shows, and a match in it takes in the whole atom', () => {
  // "in cities [2]; few", the citation one place at 10.
  const cited = [t('in cities '), a('[2]'), t('; few')];
  expect(findIn(cited, '[2]', false)).toEqual([{ from: 10, to: 11 }]);
  expect(findIn(cited, '2', false)).toEqual([{ from: 10, to: 11 }]);
  // Across the atom's edge: from the text into it, and out of it again.
  expect(findIn(cited, 'cities [2', false)).toEqual([{ from: 3, to: 11 }]);
  expect(findIn(cited, '2]; f', false)).toEqual([{ from: 10, to: 14 }]);
  // The places after the atom are where they were: one place for it, not three.
  expect(findIn(cited, 'few', false)).toEqual([{ from: 13, to: 16 }]);
  // A tie is the space it is drawn as: `hears~\cite{..}`.
  expect(findIn([t('hears\u00a0'), a('[2]')], 'hears [2]', false)).toEqual([{ from: 0, to: 7 }]);
  // A command's print: `\sys` drawn as "Ward", twice.
  const sys = [a('Ward'), t(' and '), a('Ward'), t(' merge')];
  expect(findIn(sys, 'ward', false)).toEqual([
    { from: 0, to: 1 },
    { from: 6, to: 7 },
  ]);
  // Two matches inside one atom are one place, found once.
  expect(findIn([a('[1, 1]')], '1', false)).toEqual([{ from: 0, to: 1 }]);
});

test('an atom the page shows in no words is one placeholder, as before', () => {
  expect(findIn([t('a '), a(''), t(' b')], 'a ￼ b', false)).toEqual([{ from: 0, to: 5 }]);
});

let stop = () => {};
afterEach(() => stop());

test('a block is read with what the mounted page says each atom shows', () => {
  const para = schema.node('paragraph', null, [
    schema.text('looked at access in cities '),
    schema.node('cite', { src: '\\cite{larson2014}' }),
    schema.text('; and '),
    schema.node('math_inline', { src: '$x$' }),
  ]);
  // No page mounted: every atom is a placeholder.
  expect(piecesOf(para).map((p) => p.text)).toEqual([
    'looked at access in cities ',
    '',
    '; and ',
    '',
  ]);
  stop = pageShows((type, src) => (type === 'cite' && src === '\\cite{larson2014}' ? '[2]' : null));
  expect(piecesOf(para).map((p) => p.text)).toEqual([
    'looked at access in cities ',
    '[2]',
    '; and ',
    '',
  ]);
  expect(findIn(piecesOf(para), '[2]', false)).toEqual([{ from: 27, to: 28 }]);
});
