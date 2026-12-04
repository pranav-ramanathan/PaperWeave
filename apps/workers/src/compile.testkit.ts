// What the compile sandbox tests share: scratch folders, a page count, and the papers several of
// them build. Not a test file.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIXTURES } from '../../../packages/latex/src/testutil.ts';
import { compile } from './compile.ts';

export const tmp = () => mkdtempSync(join(tmpdir(), 'paperweave-test-'));

export const pages = (pdf: string) =>
  Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))?.[1]);

export const havePdfinfo = (() => {
  try {
    execFileSync('pdfinfo', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

// Fonts and languages papers commonly load without extra packages.
export const buildSource = async (tex: string) => {
  const project = tmp();
  writeFileSync(join(project, 'main.tex'), tex);
  const out = tmp();
  const r = await compile(project, 'main.tex', out);
  return { r, out };
};

// latexmk runs with -norc, so makeglossaries and makeindex run only through our own -e rules.
// A project in a folder, built with the given engine; the PDF's text comes back.
export const glossaryBuild = async (
  tex: string,
  compiler?: 'pdflatex' | 'xelatex' | 'lualatex',
) => {
  const project = tmp();
  mkdirSync(join(project, 'paper'));
  writeFileSync(join(project, 'paper/main.tex'), tex);
  const out = tmp();
  const r = await compile(project, 'paper/main.tex', out, 120, compiler);
  const text = r.pdf
    ? execFileSync('pdftotext', [join(out, r.pdf), '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ')
    : '';
  return { r, text };
};

export const GLOSSARIES = (opts: string, body: string) =>
  `\\documentclass{article}\n\\usepackage[${opts}]{glossaries}\n\\makeglossaries\n${body}\n`;

export const GLOSSARY_ENTRIES = `\\newglossaryentry{qubit}{name={qubit},description={a two-level quantum system}}
\\newacronym{nmr}{NMR}{nuclear magnetic resonance}
\\begin{document}
A \\gls{qubit} and \\gls{nmr}, then \\gls{nmr} again.
\\printglossaries
\\end{document}`;

// Small made-up papers, one BibTeX fault each; what BibTeX says is read from latexmk's output.
export const BIB_PAPER = (cites: string, tail: string, refs: string) => ({
  'main.tex': `\\documentclass{article}\n\\begin{document}\nSee \\cite{${cites}}.\n${tail}\\end{document}\n`,
  'refs.bib': refs,
});

export const REFS_COMMA_END = [
  '@article{a, author = {Ann Lee}, title = {One}, journal = {J}, year = 2001}',
  '@article{b,',
  '  title = {Two},',
  '  author = {Bo Chen and Di Wu, and Ed Poe},',
  '  journal = {J}, year = 2002}',
  '@article{c, author = {Cy Roe}, title = {Three}, journal = {J}, year = 2003}',
  '',
].join('\n');

export const GENERIC_BIB = 'The bibliography could not be made. The build log has the details.';

export function inFolder() {
  const project = tmp();
  cpSync(join(FIXTURES, 'ieee-multifile'), join(project, 'paper'), { recursive: true });
  mkdirSync(join(project, 'shared'));
  renameSync(join(project, 'paper/macros.tex'), join(project, 'shared/macros.tex'));
  const main = join(project, 'paper/main.tex');
  writeFileSync(
    main,
    readFileSync(main, 'utf8').replace('\\input{macros}', '\\input{../shared/macros}'),
  );
  return project;
}

// A tiny valid EPS: a filled box.
export const EPS =
  '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 100 50\n0 0 100 50 rectfill\nshowpage\n';

export const epsPaper = () => {
  const project = tmp();
  mkdirSync(join(project, 'paper/figs'), { recursive: true });
  writeFileSync(join(project, 'paper/figs/a.eps'), EPS);
  writeFileSync(join(project, 'paper/figs/my fig.eps'), EPS);
  writeFileSync(
    join(project, 'paper/main.tex'),
    '\\documentclass{article}\n\\usepackage{graphicx}\n\\graphicspath{{figs/}}\n' +
      '\\begin{document}\n\\includegraphics{a.eps}\n\\includegraphics{my fig.eps}\n\\end{document}\n',
  );
  return project;
};

// Real papers in other scripts: the font has no glyph, TeX goes on and leaves the character out.
export const glyphPaper = () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\usepackage{fontspec}\n\\title{T}\n' +
      '\\author{Nguyễn Văn Thành \\and 王小明}\n\\begin{document}\n\\maketitle\n\\input{sec}\n\\end{document}\n',
  );
  writeFileSync(join(project, 'sec.tex'), '5 μm … x ≤ 3 and a ≠ b. Done ✓.\n');
  return project;
};

// `journal = cvpr` with no @string for it: BibTeX and Biber go on, exit 0, and print the
// reference without its journal.
// Biber reads the .bib files in the order given, so the one with the @string comes first.
export const abbrPaper = (engine: 'bibtex' | 'biber', strings?: 'second') => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    engine === 'bibtex'
      ? `\\documentclass{article}\n\\begin{document}\nCite \\cite{he16}.\n\\bibliographystyle{plain}\n\\bibliography{${strings === 'second' ? 'strings,refs' : 'refs'}}\n\\end{document}\n`
      : `\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\n${strings === 'second' ? '\\addbibresource{strings.bib}\n' : ''}\\addbibresource{refs.bib}\n\\begin{document}\nCite \\cite{he16}.\n\\printbibliography\n\\end{document}\n`,
  );
  const entry =
    '@article{he16,\n  author = {He, K.},\n  title = {Deep},\n  journal = cvpr,\n  year = {2016}\n}\n';
  writeFileSync(join(project, 'refs.bib'), entry);
  if (strings === 'second') writeFileSync(join(project, 'strings.bib'), '@string{cvpr = "CVPR"}\n');
  return project;
};

// \documentclass in a file the root \inputs: every engine builds it, and an error in that file
// is reported against it.
export const splitProject = (setup: string) => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\input{setup}\n\\begin{document}\nSplit layout.\n\\end{document}\n',
  );
  writeFileSync(join(project, 'setup.tex'), setup);
  return project;
};
