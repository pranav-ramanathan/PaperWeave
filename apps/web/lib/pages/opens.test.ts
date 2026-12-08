import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sourceFirst } from './opens';

const REPO = join(import.meta.dirname, '..', '..', '..', '..');
const main = (fixture: string) => readFileSync(join(REPO, 'fixtures', fixture, 'main.tex'), 'utf8');
const FILES = 'this paper is split across several files, which Pages doesn’t handle yet';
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

  it('opens two-column, one-file papers in Pages', () => {
    // Two columns edit byte-exactly and build in Pages (tests/e2e/pages-accept.spec.ts: ICML's
    // \twocolumn[…], CVPR's twocolumn option), so they open there.
    expect(sourceFirst(paper('\\documentclass[twocolumn]{article}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass[11pt, twocolumn]{article}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}', '\\twocolumn[\\title{T}]'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass[conference]{IEEEtran}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{IEEEtran}'))).toBeNull();
    expect(sourceFirst(main('real-acm'))).toBeNull();
  });

  it('opens papers whose text is in several files in Source', () => {
    expect(sourceFirst(main('ams-multifile'))).toBe(FILES);
    // Two columns and several files: several files is said.
    expect(sourceFirst(main('ieee-multifile'))).toBe(FILES);
    expect(sourceFirst(main('real-biblatex-subfiles'))).toBe(FILES);
    expect(sourceFirst(paper('\\documentclass{article}', '\\include{intro}'))).toBe(FILES);
    expect(sourceFirst(paper('\\documentclass{article}', '\\input{intro}'))).toBe(FILES);
    // No \begin{document}: the whole root is read.
    expect(sourceFirst('\\documentclass{article}\n\\input{body}\n')).toBe(FILES);
  });

  it('opens a one-file paper that inputs its macros in the preamble in Pages', () => {
    // A file of macros read in the preamble (ICLR's \input{math_commands.tex}) leaves the text,
    // which is what Pages draws, in the one file.
    expect(sourceFirst(paper('\\documentclass{article}\n\\input macros'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}\n\\input{math_commands.tex}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}\n\\input{macros}'))).toBeNull();
  });

  it('reads no comment', () => {
    expect(sourceFirst(paper('\\documentclass{article}', '% \\include{old}'))).toBeNull();
    expect(sourceFirst(paper('\\documentclass{article}', '% \\input{old}\n50\\% done'))).toBeNull();
  });
});
