// Page one of an `article` (pageone.ts): which blocks print nothing, how the abstract is set, and
// that what takes no room takes none in the paginator either.
import { model, projector, schema } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import { type Block as Unit, paginate } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  hiddenInline,
  isInlineComment,
  mayBecome,
  nameOf,
  rolesOf,
  setupSummary,
  textAtEdge,
  unprintedOf,
} from './pageone';

const FIXTURE = join(import.meta.dirname, '../../../../fixtures/article-basic/main.tex');
const docOf = (src: string) => projector(schema)(model(parse(src)));
const kids = (doc: PMNode) => {
  const out: PMNode[] = [];
  doc.forEach((n) => out.push(n));
  return out;
};
const LOOK = { size: 13, lineH: 15, margin: 20 };

test('the preamble, labels, comments and the ends print nothing; the rest of article-basic does', () => {
  const doc = docOf(readFileSync(FIXTURE, 'utf8'));
  const kinds = kids(doc).map((n) => unprintedOf(n));
  expect(kinds.filter(Boolean)).toEqual([
    'preamble',
    'end-abstract',
    'label',
    'label',
    'label',
    'bibliographystyle',
    'end-document',
  ]);
  // The \maketitle, the table and the bibliography are printed, and are not here.
  const printed = kids(doc).filter((n) => !unprintedOf(n) && n.type.name === 'raw_block');
  expect(printed.map((n) => n.attrs.label)).toEqual([
    'maketitle',
    'abstract',
    'table',
    'bibliography',
  ]);
});

test('every one of them keeps its bytes in the document', () => {
  const src = readFileSync(FIXTURE, 'utf8');
  const doc = docOf(src);
  const text = kids(doc)
    .filter((n) => unprintedOf(n))
    .map((n) => n.attrs.src as string);
  for (const t of text) expect(src.includes(t)).toBe(true);
  expect(text).toContain('\\label{sec:method}');
  expect(text[0]).toMatch(/^% Synthetic fixture/);
  expect(text[0]).toMatch(/\\begin\{document\}$/);
});

test('layout-only commands have no source row between editable paragraphs', () => {
  const doc = docOf(
    [
      '\\begin{document}',
      '',
      '\\begin{center}',
      'Centered text.',
      '\\end{center}',
      '',
      '\\medskip % vertical space',
      '',
      'After the space.',
      '',
      '\\custom{Printed text}',
      '\\end{document}',
    ].join('\n'),
  );
  const blocks = kids(doc);
  const directives = blocks.filter((node) => unprintedOf(node) === 'formatting');
  expect(directives.map((node) => node.attrs.src)).toEqual([
    '\\begin{center}',
    '\\end{center}',
    '\\medskip % vertical space',
  ]);
  // Room in the live flow, drawn as nothing (`blank`): once a build has settled the lines around
  // one, it takes only the room the build left between them (packages/layout settled.ts).
  const roles = rolesOf(doc, LOOK, 20);
  expect(directives.map((node) => roles.get(node))).toEqual([
    { kind: 'box', height: 40, blank: true },
    { kind: 'box', height: 20, blank: true },
    { kind: 'box', height: 20, blank: true },
  ]);
  expect(blocks.filter((node) => node.isTextblock).map((node) => node.textContent)).toEqual([
    'Centered text.',
    'After the space.',
  ]);
  const custom = blocks.find((node) => node.attrs.label === 'custom')!;
  expect(unprintedOf(custom)).toBeNull();
});

test('a comment on a line of its own is a block; one in a paragraph is an atom with no width', () => {
  const doc = docOf('\\begin{document}\n\n% alone\n\nWords % beside\nmore.\n\\end{document}\n');
  const blocks = kids(doc);
  expect(blocks.map((n) => unprintedOf(n))).toContain('comment');
  const inline: PMNode[] = [];
  doc.descendants((n) => {
    if (isInlineComment(n)) inline.push(n);
  });
  expect(inline).toHaveLength(1);
  expect(inline[0]!.attrs.src).toBe('% beside');
});

test('a label after the words, \\@ and \\/ in a paragraph print nothing: no width (ICML-TEXT)', () => {
  const doc = docOf(
    '\\begin{document}\n\nIn PDF\\@. Use \\emph{it}\\/ and \\LaTeX\\\\ now.\n  \\label{ass:x}\n\\end{document}\n',
  );
  const atoms: [string, boolean][] = [];
  doc.descendants((n) => {
    if (n.type.name === 'raw_inline') atoms.push([n.attrs.src, hiddenInline(n)]);
  });
  expect(atoms).toEqual([
    ['\\@', true],
    ['\\/', true],
    ['\\LaTeX', false],
    ['\\\\', false],
    ['\\label{ass:x}', true],
  ]);
});

test.each([1, 2])('%i grouped notices take no body space and keep their source', (count) => {
  const notice = '{\\let\\thefootnote\\relax\\footnotetext{A \\emph{short}\nnotice.}}';
  const notices = Array.from({ length: count }, () => notice).join('\n');
  const doc = docOf(
    [
      '\\begin{document}',
      '',
      notices,
      '',
      '\\begin{abstract}',
      'Text before ' + notice + ' and after.',
      '\\end{abstract}',
      '\\end{document}',
    ].join('\n'),
  );
  const paragraphs = kids(doc).filter((node) => node.type.name === 'paragraph');
  const [alone, inline] = paragraphs;
  expect(alone.firstChild?.attrs.src).toBe(notice);
  expect(inline.child(1).attrs.src).toBe(notice);
  expect([hiddenInline(alone.firstChild!), hiddenInline(inline.child(1))]).toEqual([true, true]);
  expect(unprintedOf(alone)).toBe('footnotetext');
  const roles = rolesOf(doc, LOOK, 18);
  expect(roles.get(alone)).toEqual({ kind: 'unprinted' });
  expect(roles.get(inline)).toMatchObject({ kind: 'text', style: { tag: 'abstract' } });
  expect(inline.textContent).toBe('Text before  and after.');
  expect(textAtEdge(doc)?.$head.parent).toBe(inline);
});

test.each([1, 2])('%i notices without other text leave a place to start writing', (count) => {
  const notice = '{\\let\\thefootnote\\relax\\footnotetext{A notice.}}';
  const notices = Array.from({ length: count }, () => notice).join('\n');
  const doc = docOf(`\\begin{document}\n\n${notices}\n\n\\end{document}`);
  const para = kids(doc).find((node) => node.isTextblock)!;
  expect(unprintedOf(para)).toBe('footnotetext');
  expect(rolesOf(doc, LOOK, 18).get(para)).toBeUndefined();
  expect(hiddenInline(para.firstChild!)).toBe(true);
  expect(textAtEdge(doc)?.$head.parent).toBe(para);
  expect(textAtEdge(doc, true)?.$head.parent).toBe(para);
});

test.each([
  '{Visible \\let\\thefootnote\\relax\\footnotetext{A note.}}',
  '{\\let\\thefootnote\\relax\\footnotetext{A note.}Visible}',
  '{\\let\\thefootnote\\relax\\footnotetext{A note.}{Visible}}',
  '{\\let\\thefootnote\\relaxation\\footnotetext{A note.}}',
  '{\\let\\thefootnote\\relax\\footnotetextcustom{Visible}}',
])('a group with other material keeps its visible inline atom: %s', (source) => {
  const doc = docOf(`Before ${source} after.`);
  const para = doc.firstChild!;
  expect(para.child(1).attrs.src).toBe(source);
  expect(hiddenInline(para.child(1))).toBe(false);
  expect(rolesOf(doc, LOOK, 18).has(para)).toBe(false);
});

test('the abstract: a heading box, then its paragraphs in the abstract style, then nothing', () => {
  const doc = docOf(readFileSync(FIXTURE, 'utf8'));
  const roles = rolesOf(doc, LOOK, 18);
  const at = (label: string) => kids(doc).find((n) => n.attrs.label === label)!;
  expect(roles.get(at('abstract'))).toEqual({ kind: 'box', height: 18 });
  const text = kids(doc).find((n) => n.type.name === 'paragraph')!;
  const role = roles.get(text);
  expect(role).toEqual({
    kind: 'text',
    style: { tag: 'abstract', lineH: 15, left: 20, right: 20, indent: 20 },
  });
  // The paragraphs after the abstract are the body's.
  const after = kids(doc).filter((n) => n.type.name === 'paragraph');
  expect(roles.get(after[1]!)).toBeUndefined();
  expect(roles.get(at('end'))).toEqual({ kind: 'unprinted' });
  expect(roles.get(at('maketitle'))).toBeUndefined();
});

test('an abstract that is never closed is not restyled', () => {
  const doc = docOf('\\begin{document}\n\n\\begin{abstract}\n\nWords.\n');
  const roles = rolesOf(doc, LOOK, 18);
  expect([...roles.values()].some((r) => r.kind === 'text')).toBe(false);
});

test('unprinted blocks take no room: the paginator puts the page where it would have without them', () => {
  const doc = docOf(readFileSync(FIXTURE, 'utf8'));
  const roles = rolesOf(doc, LOOK, 18);
  const flow = (drop: boolean) => {
    const units: Unit[] = [];
    let n = 0;
    doc.forEach((node) => {
      const r = roles.get(node);
      if (r?.kind === 'unprinted') {
        if (!drop) units.push({ id: `u${n++}`, kind: 'box', height: 0, space: 0 });
        return;
      }
      units.push({ id: `b${n++}`, kind: 'text', lines: 3, lineHeight: 15, space: 7 });
    });
    return paginate(
      units,
      { leading: 15, club: 150, widow: 150 },
      { first: [], rest: { x: 0, y: 0, height: 15 * 12 } },
    );
  };
  const kept = flow(false);
  const dropped = flow(true);
  expect(kept.slices.length).toBe(dropped.slices.length);
  // The pages end on the same words.
  expect(kept.columns.map((c) => c.line)).toEqual(dropped.columns.map((c) => c.line));
});

test('what each is called, for the person who reaches it', () => {
  const doc = docOf(readFileSync(FIXTURE, 'utf8'));
  const names = kids(doc)
    .filter((n) => unprintedOf(n))
    .map(nameOf);
  expect(names).toContain('Label sec:intro');
  expect(names).toContain('Paper setup');
  expect(names).toContain('Bibliography style plain');
});

test('the strip above page one says the class, its options and the packages', () => {
  const src = readFileSync(FIXTURE, 'utf8');
  expect(setupSummary(src.slice(0, src.indexOf('\\begin{document}')))).toBe(
    'article, 11pt · inputenc, amsmath',
  );
  expect(setupSummary('% \\usepackage{hidden}\n\\documentclass{article}')).toBe('article');
});

test('new LaTeX may stand in a block only if it is still that block', () => {
  expect(mayBecome('label', '\\label{sec:other}')).toBeNull();
  expect(mayBecome('label', 'Some prose now')).not.toBeNull();
  expect(mayBecome('label', '\\label{a}\n\nMore text')).not.toBeNull();
  expect(mayBecome('comment', '% one\n% two')).toBeNull();
  expect(mayBecome('comment', '% one\ntwo')).not.toBeNull();
  expect(mayBecome('inline-comment', '% TODO')).toBeNull();
  expect(mayBecome('preamble', '\\documentclass{article}\n\\begin{document}')).toBeNull();
  expect(mayBecome('preamble', '\\documentclass{article}')).not.toBeNull();
  expect(mayBecome('bibliographystyle', '\\bibliographystyle{plain}')).toBeNull();
});
