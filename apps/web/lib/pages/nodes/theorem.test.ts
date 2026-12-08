// Theorems drawn as printed (P32; theorem.ts): what a head is made of, and in which faces.
import { schema } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, test } from 'vitest';
import { theoremsOf } from '../regions';
import { faceOf, type TheoremType } from '../styles';
import { defaultKind, facesOf, headName, headOf, theoremsIn, theoremTitles } from './theorem';

const raw = (src: string) => schema.nodes.raw_block!.create({ src });
const para = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));
const doc = (...blocks: PMNode[]) => schema.nodes.doc!.create(null, blocks);

const BODY = faceOf('CMR10');
/** amsthm's plain style, as the look learns it from an article's build. */
const PLAIN: TheoremType = {
  word: 'Lemma',
  numbered: true,
  punct: '.',
  head: faceOf('CMBX10'),
  note: faceOf('CMR10'),
  body: faceOf('CMTI10'),
  indent: 0,
  gap: 6,
};

test('the theorems of a document, with the optional name at offsets of the \\begin line', () => {
  const d = doc(
    raw('\\begin{lemma}[Zorn]\\label{l}'),
    para('Body.'),
    raw('\\end{lemma}'),
    raw('\\begin{proof}'),
    para('Done.'),
    raw('\\end{proof}'),
  );
  expect(theoremsIn(d, theoremsOf())).toEqual([
    { kind: 'theorem', env: 'lemma', first: 0, last: 2, note: { s: 14, e: 18, text: 'Zorn' } },
    { kind: 'theorem', env: 'proof', first: 3, last: 5, note: null },
  ]);
});

test('a head: the look’s words, the counted number, the name in parentheses, the punctuation', () => {
  const zorn = { s: 14, e: 18, text: 'Zorn' };
  const h = headOf({ env: 'lemma', note: zorn }, '2', PLAIN, 'Lemma');
  expect(h).toEqual({ label: 'Lemma 2', note: '(Zorn)', punct: '.' });
  expect(headName(h)).toBe('Lemma 2 (Zorn)');
  // Before a build printed one: the `\newtheorem` title, amsthm's period.
  expect(headOf({ env: 'thm', note: null }, '1.1', undefined, 'Theorem')).toEqual({
    label: 'Theorem 1.1',
    note: null,
    punct: '.',
  });
  // LaTeX's own \newtheorem prints no period: the look says so.
  expect(headOf({ env: 'lemma', note: null }, '3', { ...PLAIN, punct: '' }, 'Lemma').punct).toBe(
    '',
  );
  // A proof: no number; a name stands in place of "Proof".
  expect(headOf({ env: 'proof', note: null }, null, undefined, undefined).label).toBe('Proof');
  const of = { s: 13, e: 29, text: 'Proof of Lemma 2' };
  expect(headOf({ env: 'proof', note: of }, null, undefined, undefined)).toEqual({
    label: 'Proof of Lemma 2',
    note: null,
    punct: '.',
  });
});

test('faces: the look’s where it printed one, else amsthm’s for the kind', () => {
  expect(facesOf('lemma', PLAIN, BODY).body.style).toBe('italic');
  expect(['plain', 'definition', 'remark', 'proof'].map((k) => k)).toContain(defaultKind('lemma'));
  expect(defaultKind('definition')).toBe('definition');
  expect(defaultKind('remark')).toBe('remark');
  expect(defaultKind('proof')).toBe('proof');
  const def = facesOf('definition', undefined, BODY);
  expect([def.head.weight, def.body.style]).toEqual([700, 'normal']);
  const proof = facesOf('proof', undefined, BODY);
  expect([proof.head.weight, proof.head.style, proof.body.style]).toEqual([
    400,
    'italic',
    'normal',
  ]);
  const thm = facesOf('theorem', undefined, BODY);
  expect([thm.head.weight, thm.note.weight, thm.body.style]).toEqual([700, 400, 'italic']);
});

test('the titles the preamble gives its theorems', () => {
  const src =
    '\\newtheorem{theorem}{Theorem}[section]\n\\newtheorem{lemma}[theorem]{Lemma}\n\\newtheorem*{claim}{Claim}\n\\begin{document}\n\\newtheorem{late}{Late}\n';
  expect([...theoremTitles(src)]).toEqual([
    ['theorem', 'Theorem'],
    ['lemma', 'Lemma'],
    ['claim', 'Claim'],
  ]);
});
