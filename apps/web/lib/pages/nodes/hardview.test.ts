// Which raw blocks are hard blocks (hardview.ts, P31): the environments and printing commands the
// build draws a rectangle for, not the paper's setup. And what a picture of one is called, and
// when new LaTeX for it stands alone (G1-F16).
import { Bridge, schema } from '@paperweave/bridge';
import { blockHash } from '@paperweave/latex';
import { expect, test, vi } from 'vitest';
import { Doc } from 'yjs';
import type { Rect } from '../crops';
import type { HardBuild } from '../hardfeed';
import { regionsOf, theoremsOf, withoutTrailingComments } from '../regions';
import { ARTICLE } from '../sheets';
import { clip, labelOf, printedName, refName, spokenName } from './hard';
import { createHard, envOf, isHard } from './hardview';

const raw = (src: string) => schema.nodes.raw_block!.create({ src });

test('the environment or command a block starts with', () => {
  expect(envOf('\\begin{tikzpicture}[scale=2]\n\\end{tikzpicture}')).toBe('tikzpicture');
  expect(envOf('  \\begin{algorithm*}\n\\end{algorithm*}')).toBe('algorithm*');
  expect(envOf('\\maketitle')).toBe('maketitle');
  expect(envOf('plain words')).toBe('');
});

test('environments and printing commands are hard; the preamble and the end are not', () => {
  expect(isHard(raw('\\begin{tikzpicture}\n\\end{tikzpicture}'))).toBe(true);
  expect(isHard(raw('\\begin{callout}\nx\n\\end{callout}'))).toBe(true);
  expect(isHard(raw('\\maketitle'))).toBe(true);
  expect(isHard(raw('\\bibliography{refs}'))).toBe(true);
  expect(isHard(raw('\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}'))).toBe(
    false,
  );
  expect(isHard(raw('\\end{document}\n'))).toBe(false);
  expect(isHard(raw('\\begin{document}'))).toBe(false);
  expect(
    isHard(schema.nodes.math_block!.create({ src: '\\begin{equation}x\\end{equation}' })),
  ).toBe(false);
});

test('a held verbatim crop is placed below the restored rows without changing its live rectangle', () => {
  const element = () => ({ append() {}, remove() {}, dataset: {} });
  vi.stubGlobal('document', { createElement: element, head: element() });
  const shared = new Doc();
  const text = shared.getText('source');
  const source = '\\begin{verbatim}\nA literal line\n\\end{verbatim}';
  text.insert(
    0,
    ['\\begin{document}', 'A restored paragraph.', source, '\\end{document}'].join('\n\n'),
  );
  const bridge = new Bridge(text, schema);
  const doc = bridge.doc();
  const node = Array.from({ length: doc.childCount }, (_, i) => doc.child(i)).find(isHard)!;
  const rect: Rect = {
    file: 'main.tex',
    from: 40,
    to: 88,
    hash: blockHash(node.attrs.src),
    env: 'verbatim',
    n: 0,
    page: 1,
    x: 100,
    y: 635,
    w: 220,
    h: 18,
    fit: 'column',
  };
  const build: HardBuild = {
    build: 'intermediate',
    pdf: '',
    log: '',
    bbl: '',
    files: '',
    rects: [rect],
    now: 'building',
  };
  const proven = { page: 1, x: 100, y: 660 };
  let restoring = false;
  const env = {
    root: element() as unknown as HTMLElement,
    nonce: '',
    bridge,
    editable: () => true,
    feed: {
      current: () => build,
      subscribe: () => () => {},
      poke() {},
      stop() {},
    },
    historyCrop: () => (restoring ? proven : undefined),
    path: 'main.tex',
    doc: () => doc,
    lineH: ARTICLE.lineH,
    colW: ARTICLE.colW,
    x0: ARTICLE.x,
    rows: () => 3,
    resize() {},
    theorems: theoremsOf(),
    frame: ARTICLE,
  };
  const hard = createHard(env);
  try {
    hard.begin(doc);
    expect(hard.role(node)).toMatchObject({ kind: 'box', at: { y: 635 } });

    restoring = true;
    hard.begin(doc);
    expect(hard.role(node)).toMatchObject({ kind: 'box', at: proven });
    expect(build.rects[0]?.y).toBe(635);
  } finally {
    hard.destroy();
    bridge.destroy();
    shared.destroy();
    vi.unstubAllGlobals();
  }
});

// ---- what a picture is called, and when new LaTeX for it stands alone (G1-F16) -----------------

test('a picture is called what the PDF prints for it', () => {
  expect(printedName('lemma', 'Lemma 2.1. For every t ≥ 0 the ensemble spread')).toBe('Lemma 2.1');
  expect(printedName('theorem', 'Theorem 2.2 (Uniform bound). Suppose (A, H)')).toBe('Theorem 2.2');
  // A paper's own environment name: the head the PDF prints, with its number.
  expect(printedName('thm', 'Main Theorem 3. Every bounded')).toBe('Main Theorem 3');
  expect(printedName('proof', 'Proof. Expand the square and use')).toBe('Proof');
  // A float by its caption, wherever it is in the text the PDF prints in it.
  expect(
    printedName('table', 'Constant Value Unit 40 members Table 1: Constants of the filter.'),
  ).toBe('Table 1');
  expect(printedName('figure*', 'Figure 12: The pipeline')).toBe('Figure 12');
  expect(printedName('maketitle', 'Stability of the Ensemble Kalman Filter')).toBe('Title');
  expect(printedName('bibliography', 'References [1] C. Holohan')).toBe('References');
  // Nothing read yet, or nothing that names it: its environment.
  expect(printedName('table', '')).toBe('Table');
  expect(printedName('tikzpicture', 'x y 0.5')).toBe('Tikzpicture');
  expect(printedName('remark', 'The constant depends')).toBe('Remark');
  expect(refName('Title')).toBe('the title');
  expect(refName('Lemma 2.1')).toBe('Lemma 2.1');
});

test('a picture is said by its name and the start of what the PDF prints there', () => {
  expect(
    spokenName('table', 'Constant Value Unit Table 1: Merge latency of the two paths.', ''),
  ).toBe('Table 1: Merge latency of the two paths.');
  expect(spokenName('maketitle', 'Stability of the Ensemble Kalman Filter', '')).toBe(
    'Title: Stability of the Ensemble Kalman Filter',
  );
  const long = spokenName(
    'lemma',
    'Lemma 2.1. For every t ≥ 0 the ensemble spread satisfies E‖X̂ − X‖² ≤ ‖A‖² E‖X̂ − X‖² + tr(Q).',
    '',
  );
  expect(long.startsWith('Lemma 2.1. For every')).toBe(true);
  expect(long.endsWith('…')).toBe(true);
  expect(long.length).toBeLessThanOrEqual(81);
  // Before the PDF's text is read: its caption from the LaTeX.
  expect(spokenName('table', '', 'table: Constants of the filter.')).toBe(
    'Table: Constants of the filter.',
  );
  expect(spokenName('lemma', '', 'lemma (5 lines of LaTeX), drawn from the compiled PDF')).toBe(
    'Lemma',
  );
  expect(clip('a b c', 80)).toBe('a b c');
  expect(labelOf('\\begin{table}[h]\n\\caption{X}\\label{tab:constants}\n\\end{table}')).toBe(
    'tab:constants',
  );
});

test('the comments new LaTeX ends in are not read: a block ends where its text does', () => {
  expect(withoutTrailingComments('\\begin{proof}\nx.\n\\end{proof} % edited in pages')).toBe(
    '\\begin{proof}\nx.\n\\end{proof}',
  );
  expect(withoutTrailingComments('\\end{proof}\n% one\n  % two\n')).toBe('\\end{proof}');
  // An escaped percent is text, not a comment.
  expect(withoutTrailingComments('rises 5\\% % note')).toBe('rises 5\\%');
  expect(withoutTrailingComments('no comment ')).toBe('no comment');
});

test('a theorem closed by an `\\end` with a comment after it is still one picture', () => {
  const doc = schema.nodes.doc!.create(null, [
    raw('\\begin{proof}'),
    schema.nodes.paragraph!.create(null, schema.text('Expand the square.')),
    raw('\\end{proof} % edited in pages'),
  ]);
  expect(regionsOf(doc, theoremsOf())).toEqual([{ env: 'proof', first: 0, last: 2 }]);
});
