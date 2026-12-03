// The web app's pdfword is a re-export of the resolver's word helpers in @paperweave/latex.
import { wordAt as latexWordAt } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { wordAt, wordIn, wordSpan } from './pdfword';

test('re-exports the word helpers as functions', () => {
  expect(typeof wordAt).toBe('function');
  expect(typeof wordIn).toBe('function');
  expect(typeof wordSpan).toBe('function');
});

test('wordAt matches the @paperweave/latex implementation', () => {
  const line = 'the quick brown fox';
  expect(wordAt(line, 'quick')).toEqual(latexWordAt(line, 'quick'));
  expect(wordAt(line, 'quick')).not.toBeNull();
});
