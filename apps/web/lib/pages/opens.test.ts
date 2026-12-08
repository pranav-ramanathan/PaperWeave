import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sourceFirst } from './opens';

const REPO = join(import.meta.dirname, '..', '..', '..', '..');
const main = (fixture: string) => readFileSync(join(REPO, 'fixtures', fixture, 'main.tex'), 'utf8');
const TWO = 'this paper has two columns, which Pages doesn’t lay out yet';
const paper = (head: string, body = 'Text.') =>
  `${head}\n\\begin{document}\n${body}\n\\end{document}\n`;

describe('sourceFirst: which papers open in Source, and why', () => {
  it('opens one-column, one-file papers in Pages', () => {
    expect(sourceFirst(main('article-basic'))).toBeNull();
    expect(sourceFirst(main('theorems'))).toBeNull();
    expect(sourceFirst(main('real-llncs'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass[onecolumn]{IEEEtran}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass[acmsmall]{acmart}'))).toBeNull();
    // \includegraphics is a picture, not another file of text.
    expect(sourceFirst(paper('\\documentclass{article}', '\\includegraphics{a.png}'))).toBeNull();
  });

  it('opens two-column papers in Source', () => {
    expect(sourceFirst(paper('\\documentclass[twocolumn]{article}'))).toBe(TWO);
    expect(sourceFirst(paper('\\documentclass[11pt, twocolumn]{article}'))).toBe(TWO);
    expect(sourceFirst(paper('\\documentclass{article}', '\\twocolumn[\\title{T}]'))).toBe(TWO);
    expect(sourceFirst(paper('\\documentclass[conference]{IEEEtran}'))).toBe(TWO);
    expect(sourceFirst(paper('\\documentclass{IEEEtran}'))).toBe(TWO);
    expect(sourceFirst(main('real-acm'))).toBe(TWO);
    // Two columns and several files: two columns is said.
    expect(sourceFirst(main('ieee-multifile'))).toBe(TWO);
  });

  it('opens papers whose text is in several files in Pages, which shows them as one document', () => {
    expect(sourceFirst(main('ams-multifile'))).toBeNull();
    expect(sourceFirst(main('real-biblatex-subfiles'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}', '\\include{intro}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}', '\\input{intro}'))).toBeNull();
    expect(sourceFirst('\\documentclass{article}\n\\input{body}\n')).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}\n\\input{macros}'))).toBeNull();
  });

  it('reads no comment', () => {
    expect(
      sourceFirst(paper('% \\documentclass[twocolumn]{article}\n\\documentclass{article}')),
    ).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}', '% \\input{old}\n50\\% done'))).toBeNull();
  });
});
