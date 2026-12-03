import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { parse } from '../../packages/latex/src/index.ts';
import {
  MARKER_PREAMBLE,
  MarkedBuildError,
  markProject,
  markSource,
  preambleFiles,
  readMarks,
  spToBp,
  type MarkedPiece,
} from './markers.ts';
import { comparePage, lookup, type Mark, type TextItem } from './markmap.ts';

const doc = (body: string, preamble = '\\usepackage{amsmath}\n') =>
  `\\documentclass[11pt]{article}\n${preamble}\\begin{document}\n${body}\n\\end{document}\n`;

/** The source text of each piece of one kind. */
const texts = (src: string, pieces: MarkedPiece[], kind: MarkedPiece['kind']) =>
  pieces.filter((p) => p.kind === kind).map((p) => src.slice(p.from, p.to));

/** Remove the markers and the preamble again: must give back the source exactly. */
const unmark = (marked: string) =>
  marked.replace(MARKER_PREAMBLE, '').replace(/\\pwmark\{\d+\}\{[se]\}/g, '');

/** Every marker's offset in the marked text, by id. */
function markerSpans(marked: string) {
  const out = new Map<number, { s: number; e: number }>();
  for (const m of marked.matchAll(/\\pwmark\{(\d+)\}\{([se])\}/g)) {
    const id = Number(m[1]);
    const v = out.get(id) ?? { s: -1, e: -1 };
    if (m[2] === 's') v.s = m.index;
    else v.e = m.index;
    out.set(id, v);
  }
  return out;
}

describe('markSource', () => {
  const src = doc(
    [
      '\\section{Intro $x$}\\label{sec:a}',
      'Hello $a+b$ world. See \\cite{k} and Fig.~\\ref{f}. Next sentence, e.g. this one.',
      '',
      '\\[ E = mc^2 \\]',
    ].join('\n'),
  );
  const { marked, pieces } = markSource(src);

  it('finds every kind of piece, in order', () => {
    // Headings are not marked (see markers.ts); the math in the title is not either.
    expect(texts(src, pieces, 'heading')).toEqual([]);
    expect(texts(src, pieces, 'math')).toEqual(['$a+b$']);
    expect(texts(src, pieces, 'cite')).toEqual(['\\cite{k}']);
    expect(texts(src, pieces, 'ref')).toEqual(['\\ref{f}']);
    expect(texts(src, pieces, 'display')).toEqual(['\\[ E = mc^2 \\]']);
    expect(texts(src, pieces, 'sentence')).toEqual([
      'Hello $a+b$ world.',
      'See \\cite{k} and Fig.~\\ref{f}.',
      'Next sentence, e.g. this one.',
    ]);
    pieces.forEach((p, i) => expect(p.id).toBe(i));
    for (let i = 1; i < pieces.length; i++) {
      const [a, b] = [pieces[i - 1], pieces[i]];
      expect(a.from < b.from || (a.from === b.from && a.to >= b.to)).toBe(true);
    }
  });

  it('only adds markers and the preamble', () => {
    expect(unmark(marked)).toBe(src);
    // The preamble goes right after the \documentclass line.
    expect(marked.startsWith('\\documentclass[11pt]{article}\n' + MARKER_PREAMBLE)).toBe(true);
    const spans = markerSpans(marked);
    for (const p of pieces) {
      const m = spans.get(p.id)!;
      expect(m.s).toBeGreaterThanOrEqual(0);
      expect(m.e).toBeGreaterThan(m.s);
    }
  });

  it('nests markers: outer start first, inner end first', () => {
    expect(marked).toContain(
      '\\pwmark{0}{s}Hello \\pwmark{1}{s}$a+b$\\pwmark{1}{e} world.\\pwmark{0}{e}',
    );
    expect(marked).toContain('Fig.~\\pwmark{4}{s}\\ref{f}\\pwmark{4}{e}.\\pwmark{2}{e}');
    // A \cite's start goes before the space in front of it.
    expect(marked).toContain('\\pwmark{2}{s}See\\pwmark{3}{s} \\cite{k}\\pwmark{3}{e} and');
    // Display math: just inside the delimiters.
    expect(marked).toContain('\\[ \\pwmark{6}{s}E = mc^2\\pwmark{6}{e} \\]');
  });

  it('marked output still parses: no errors, same headings, displays and prose', () => {
    const body = marked.replace(MARKER_PREAMBLE, '');
    const after = parse(body).blocks;
    expect(after.map((b) => b.body.kind)).not.toContain('error');
    const kinds = (bs: typeof after, k: string) => bs.filter((b) => b.body.kind === k).length;
    const before = parse(src).blocks;
    for (const k of ['heading', 'math']) expect(kinds(after, k)).toBe(kinds(before, k));
    // The heading is still one heading with its title intact.
    const h = after.find((x) => x.body.kind === 'heading')!;
    expect(h.body.text).toBe('\\section{Intro $x$}');
    // Every marker is read as one raw atom of a paragraph, never cutting a piece in two.
    const atoms = after.flatMap((b) =>
      b.body.kind === 'para'
        ? b.body.pieces.filter((p) => p.k === 'atom').map((p) => b.body.text.slice(p.s, p.e))
        : [],
    );
    const markers = body.match(/\\pwmark\{\d+\}\{[se]\}/g)!;
    const inPara = atoms.filter((a) => a.startsWith('\\pwmark'));
    // All but the two inside the display are paragraph atoms.
    expect(inPara.length).toBe(markers.length - 2);
    expect(inPara.every((a) => /^\\pwmark\{\d+\}\{[se]\}$/.test(a))).toBe(true);
    // The marked paragraph reads the same once markers are dropped.
    const words = (bs: typeof after) =>
      bs.flatMap((b) =>
        b.body.kind === 'para'
          ? b.body.pieces
              .filter((p) => p.k === 'text' || (p.k === 'atom' && p.type !== 'raw'))
              .map((p) => b.body.text.slice(p.s, p.e))
          : [],
      );
    expect(words(after)).toEqual(words(before));
  });

  it('has a marker preamble that defines \\pwmark and records positions', () => {
    expect(MARKER_PREAMBLE).toContain('\\protected\\def\\pw@mark#1#2');
    // A no-op until the document starts (no .aux before that), then the real marker.
    expect(MARKER_PREAMBLE).toContain('\\let\\pwmark\\@gobbletwo');
    expect(MARKER_PREAMBLE).toContain('\\AtBeginDocument{\\let\\pwmark\\pw@mark}');
    // Its own comments never say \begin{document}: callers search the marked root for it.
    expect(MARKER_PREAMBLE).not.toContain('\\begin{document}');
    expect(MARKER_PREAMBLE).toContain('\\pdfsavepos');
    expect(MARKER_PREAMBLE).toContain('\\pdflastxpos');
    expect(MARKER_PREAMBLE).toContain('\\protected@write\\@auxout');
    expect(MARKER_PREAMBLE).not.toContain('\\leavevmode');
  });
});

describe('skip rules', () => {
  it('puts nothing in the preamble', () => {
    const src = doc(
      'Body text.',
      '\\title{A title. With $x$ and \\cite{k}.}\n\\newcommand\\foo{Bar.}\n',
    );
    const { marked, pieces } = markSource(src);
    const begin = src.indexOf('\\begin{document}');
    expect(pieces.every((p) => p.from > begin)).toBe(true);
    const pre = marked.slice(0, marked.indexOf('\\begin{document}')).replace(MARKER_PREAMBLE, '');
    expect(pre).not.toContain('\\pwmark');
    expect(texts(src, pieces, 'sentence')).toEqual(['Body text.']);
  });

  it('puts nothing inside verbatim, lstlisting, minted or \\verb', () => {
    const src = doc(
      [
        'Before. Uses \\verb|$x$. Y| here.',
        '\\begin{verbatim}',
        'Not $prose$. \\cite{k}',
        '\\end{verbatim}',
        '\\begin{lstlisting}',
        'Code. $y$',
        '\\end{lstlisting}',
        '\\begin{minted}{python}',
        'x = 1. # Z',
        '\\end{minted}',
        'After.',
      ].join('\n'),
    );
    const { marked, pieces } = markSource(src);
    for (const env of ['verbatim', 'lstlisting', 'minted']) {
      const inner = marked.slice(
        marked.indexOf(`\\begin{${env}}`),
        marked.indexOf(`\\end{${env}}`),
      );
      expect(inner).not.toContain('\\pwmark');
    }
    expect(marked).toContain('\\verb|$x$. Y|');
    expect(texts(src, pieces, 'math')).toEqual([]);
    expect(texts(src, pieces, 'cite')).toEqual([]);
    expect(texts(src, pieces, 'sentence')).toEqual([
      'Before.',
      'Uses \\verb|$x$. Y| here.',
      'After.',
    ]);
  });

  it('puts no sentence markers inside math', () => {
    const src = doc(
      'We have $\\text{a. B}$ now. Then \\(y\\) too.\n\\begin{equation}\\label{e}\n  x = 1. \\text{So. It}\n\\end{equation}',
    );
    const { marked, pieces } = markSource(src);
    // Inline math is one piece, with its markers outside the dollars.
    expect(marked).toContain('\\pwmark{1}{s}$\\text{a. B}$\\pwmark{1}{e}');
    expect(texts(src, pieces, 'sentence')).toEqual([
      'We have $\\text{a. B}$ now.',
      'Then \\(y\\) too.',
    ]);
    expect(texts(src, pieces, 'math')).toEqual(['$\\text{a. B}$', '\\(y\\)']);
    // Display math: only its own two markers, just inside the environment.
    const d = pieces.find((p) => p.kind === 'display')!;
    expect(src.slice(d.from, d.to)).toMatch(/^\\begin\{equation\}[\s\S]*\\end\{equation\}$/);
    const inner = marked.slice(
      marked.indexOf('\\begin{equation}'),
      marked.indexOf('\\end{equation}'),
    );
    expect(inner.match(/\\pwmark/g)).toHaveLength(2);
    expect(inner).toContain(`\\begin{equation}\\pwmark{${d.id}}{s}\\label{e}\n  x = 1.`);
    expect(inner).toContain(`\\text{So. It}\\pwmark{${d.id}}{e}\n`);
  });

  it('keeps display end markers off a trailing row break and out of comments', () => {
    const src = doc(
      '\\begin{align}\n  a &= b \\\\\n  c &= d \\\\[2pt] % last\n\\end{align}\n$$ z % c\n$$',
    );
    const { marked } = markSource(src);
    expect(marked).toContain('c &= d\\pwmark{0}{e} \\\\[2pt] % last');
    expect(marked).toContain('$$ \\pwmark{1}{s}z\\pwmark{1}{e} % c\n$$');
  });

  it('puts nothing in or around a heading', () => {
    // Spike 1 layout cause 1: a marker in front of \section at the top of an \input file landed at
    // the end of the paragraph before it, after its last space, and \section's \par could not
    // remove that space any more (ams-multifile: one extra empty line).
    const src = doc(
      'Last line of the previous file.\n\\section[Short]{Long $x$ title. With \\cite{k}}\n\\subsection*{B}\nText.',
    );
    const { marked, pieces } = markSource(src);
    expect(texts(src, pieces, 'heading')).toEqual([]);
    expect(marked).toContain(
      'file.\\pwmark{0}{e}\n\\section[Short]{Long $x$ title. With \\cite{k}}\n\\subsection*{B}\n\\pwmark{1}{s}Text.',
    );
    expect(pieces.map((p) => p.kind)).toEqual(['sentence', 'sentence']);
  });

  it('puts caption markers inside the braces of \\caption', () => {
    const src = doc(
      [
        '\\begin{figure}[t]',
        '\\centering',
        '\\includegraphics{a}',
        '\\caption[Short]{A cap $y$ here. See \\cite{k}.}\\label{f}',
        '\\end{figure}',
      ].join('\n'),
    );
    const { marked, pieces } = markSource(src);
    expect(texts(src, pieces, 'caption')).toEqual(['A cap $y$ here. See \\cite{k}.']);
    expect(texts(src, pieces, 'math')).toEqual(['$y$']);
    expect(texts(src, pieces, 'cite')).toEqual(['\\cite{k}']);
    expect(texts(src, pieces, 'sentence')).toEqual([]);
    expect(marked).toContain(
      '\\caption[Short]{\\pwmark{0}{s}A cap \\pwmark{1}{s}$y$\\pwmark{1}{e} here. See\\pwmark{2}{s} \\cite{k}\\pwmark{2}{e}.\\pwmark{0}{e}}\\label{f}',
    );
    expect(marked).toContain('\\begin{figure}[t]\n\\centering\n\\includegraphics{a}\n');
  });

  it('puts caption markers after a leading line break and before trailing white space', () => {
    // Spike 2 layout cause: `\caption{\pwmark{s}\n\textbf{...}` made the line break, which \caption
    // skips, a real space (iclr-main: 40 of 107 pages moved, a float went elsewhere).
    const src = doc(
      [
        '\\begin{figure}',
        '\\caption{',
        '\\textbf{Audit.} Rates $r$ by seed.',
        '}',
        '\\end{figure}',
        '\\begin{table}',
        '\\caption{%',
        '  Second caption with \\LaTeX }',
        '\\end{table}',
        '\\begin{table}',
        '\\caption{  Third, an escaped space at the end\\ }',
        '\\end{table}',
      ].join('\n'),
    );
    const { marked, pieces } = markSource(src);
    const caps = pieces.filter((p) => p.kind === 'caption');
    expect(caps).toHaveLength(3);
    expect(marked).toContain(
      `\\caption{\n\\pwmark{${caps[0].id}}{s}\\textbf{Audit.} Rates \\pwmark{${caps[0].id + 1}}{s}$r$\\pwmark{${caps[0].id + 1}}{e} by seed.\\pwmark{${caps[0].id}}{e}\n}`,
    );
    // After a comment line; the end stays after the space TeX skips after a control word.
    expect(marked).toContain(
      `\\caption{%\n  \\pwmark{${caps[1].id}}{s}Second caption with \\LaTeX \\pwmark{${caps[1].id}}{e}}`,
    );
    // An escaped space is printed: the end stays after it.
    expect(marked).toContain(
      `\\caption{  \\pwmark{${caps[2].id}}{s}Third, an escaped space at the end\\ \\pwmark{${caps[2].id}}{e}}`,
    );
    // A \cite at the start of a caption does not take the start back before the line break.
    const cited = markSource(
      doc('\\begin{figure}\n\\caption{\n  \\cite{k} show it.}\n\\end{figure}'),
    );
    expect(cited.marked).toContain('\\caption{\n  \\pwmark{0}{s}\\pwmark{1}{s}\\cite{k}');
    // The piece is still the whole argument.
    expect(texts(src, caps, 'caption')[0]).toBe('\n\\textbf{Audit.} Rates $r$ by seed.\n');
    expect(unmark(marked)).toBe(src);
  });

  it('keeps a \\cite start after the space that follows \\] or \\end{...}', () => {
    // Spike 2: amortized-evidence `\]\n\citet` started 4.66 pt to the right, as the marker before
    // the line end made the space LaTeX ignores after a display a real one.
    const src = doc(
      'Text\n\\[ a = b \\]\n\\citet{k} show it. And\n\\begin{equation} c \\end{equation}\n\\cite{k} too.',
    );
    const { marked, pieces } = markSource(src);
    const [a, b] = pieces.filter((p) => p.kind === 'cite');
    // The sentence starts there too; both starts stay after the line end.
    expect(marked).toContain(`\\]\n\\pwmark{${a.id - 1}}{s}\\pwmark{${a.id}}{s}\\citet{k}`);
    expect(marked).toContain(
      `\\end{equation}\n\\pwmark{${b.id - 1}}{s}\\pwmark{${b.id}}{s}\\cite{k}`,
    );
    expect(marked).not.toMatch(/\\\]\\pwmark|\\end\{equation\}\\pwmark/);
  });

  it('never puts a marker right after \\def, \\newcommand or \\let', () => {
    const src = doc(
      '\\def\\1{\\mathbf{1}} Text with $x$.\n\\newcommand\\R{$\\mathbb{R}$} More text.',
    );
    const { marked } = markSource(src);
    expect(marked.replace(MARKER_PREAMBLE, '')).not.toMatch(/\\(?:def|newcommand|let)\s*\\pwmark/);
    expect(unmark(marked)).toBe(src);
  });

  it('puts nothing in tabular cells, but marks a table caption', () => {
    const src = doc(
      [
        'Intro.',
        '\\begin{table}',
        '\\caption{T cap.}',
        '\\begin{tabular}{ll}',
        'A cell. & $b$ \\cite{k} \\\\',
        '\\end{tabular}',
        '\\end{table}',
        '\\begin{tabular}{l}',
        'Bare. $c$ \\\\',
        '\\end{tabular}',
      ].join('\n'),
    );
    const { marked, pieces } = markSource(src);
    expect(texts(src, pieces, 'caption')).toEqual(['T cap.']);
    expect(pieces.map((p) => p.kind)).toEqual(['sentence', 'caption']);
    for (const at of [
      marked.indexOf('\\begin{tabular}{ll}'),
      marked.indexOf('\\begin{tabular}{l}'),
    ]) {
      const inner = marked.slice(at, marked.indexOf('\\end{tabular}', at));
      expect(inner).not.toContain('\\pwmark');
    }
  });
});

describe('sentences', () => {
  it('splits on . ! ? but not after abbreviations, initials or before lowercase', () => {
    const src = doc(
      'Mr. J. Smith went (cf. Fig. 2). Really? Yes! It works, i.e. well.\n\\emph{End here.} Next \\textbf{bold} one',
    );
    const { pieces } = markSource(src);
    expect(texts(src, pieces, 'sentence')).toEqual([
      'Mr. J. Smith went (cf. Fig. 2).',
      'Really?',
      'Yes!',
      'It works, i.e. well.',
      '\\emph{End here.}',
      'Next \\textbf{bold} one',
    ]);
  });

  it('starts after \\noindent and ends before a comment, and marks list items', () => {
    const src = doc(
      '\\noindent First. Second.% note\n\n\\begin{itemize}\n\\item One $q$.\n\\item Two.\n\\end{itemize}',
    );
    const { marked, pieces } = markSource(src);
    expect(texts(src, pieces, 'sentence')).toEqual(['First.', 'Second.', 'One $q$.', 'Two.']);
    expect(marked).toContain('Second.\\pwmark{1}{e}% note');
    expect(marked).toContain('\\noindent \\pwmark{0}{s}First.');
  });
});

describe('layout causes from spike 1', () => {
  it('puts a \\cite start before the tie or space in front of it', () => {
    // Spike 1 layout cause 2: `hour~\pwmark{..}{s}\cite{k}` hid the tie from cite.sty, which reads
    // \lastskip and \lastpenalty in front of a citation (ieee-multifile respaced by 2.9 pt).
    const src = doc(
      'An hour~\\cite{knuth1984}. Plain \\cite{a} and none\\cite{b}, a list~\\cite{a,b}.',
      '\\usepackage{cite}\n',
    );
    const { marked, pieces } = markSource(src);
    expect(texts(src, pieces, 'cite')).toEqual([
      '\\cite{knuth1984}',
      '\\cite{a}',
      '\\cite{b}',
      '\\cite{a,b}',
    ]);
    expect(marked).toContain('An hour\\pwmark{1}{s}~\\cite{knuth1984}\\pwmark{1}{e}.');
    expect(marked).toContain('Plain\\pwmark{3}{s} \\cite{a}\\pwmark{3}{e}');
    expect(marked).toContain('none\\pwmark{4}{s}\\cite{b}\\pwmark{4}{e}');
    expect(marked).toContain('list\\pwmark{5}{s}~\\cite{a,b}\\pwmark{5}{e}');
    // No marker between a tie or a space and the \cite after it.
    expect(marked).not.toMatch(/[~ ]\\pwmark\{\d+\}\{s\}\\cite/);
    expect(unmark(marked)).toBe(src);
  });

  it('moves every start at the \\cite with it, across comment lines, never across a paragraph', () => {
    const src = doc(
      [
        'One. \\cite{a} opens a sentence.',
        'Two.',
        '% a comment line',
        '\\cite{b} after a comment.',
        '',
        '\\cite{c} opens a paragraph.',
        'Some text \\etal \\cite{d} and \\  \\cite{e}.',
      ].join('\n'),
      '\\newcommand\\etal{et al.}\n',
    );
    const { marked, pieces } = markSource(src);
    const id = (t: string) => pieces.find((p) => src.slice(p.from, p.to) === t)!.id;
    const s = (t: string) => `\\pwmark{${id(t)}}{s}`;
    // The sentence that opens with the \cite starts where the \cite's marker goes.
    expect(marked).toContain(
      `One.\\pwmark{0}{e}${s('\\cite{a} opens a sentence.')}${s('\\cite{a}')} \\cite{a}`,
    );
    // Across a comment line: after `Two.`, where the space TeX keeps is.
    expect(marked).toContain(
      `Two.\\pwmark{${id('Two.')}}{e}${s('\\cite{b} after a comment.')}${s('\\cite{b}')}\n% a comment line\n\\cite{b}`,
    );
    // Not across the blank line, not before the (skipped) space after \etal, not into `\ `.
    expect(marked).toContain(`\n\n${s('\\cite{c} opens a paragraph.')}${s('\\cite{c}')}\\cite{c}`);
    expect(marked).toContain(`\\etal ${s('\\cite{d}')}\\cite{d}`);
    expect(marked).toContain(`\\  ${s('\\cite{e}')}\\cite{e}`);
    expect(unmark(marked)).toBe(src);
  });

  it('marks list items, and the preamble lets microtype read a marker after \\item', () => {
    // Spike 1 layout cause 3: a marker right after \item stopped microtype's look-ahead for the
    // first character, so it did not protrude past the label (real-acm: 0.31 pt sideways).
    const src = doc(
      '\\begin{itemize}\n\\item A third item with $x$ math.\n\\item $a$ opens this one~\\cite{k}.\n\\end{itemize}',
      '\\usepackage{microtype}\n',
    );
    const { marked } = markSource(src);
    expect(marked).toContain(
      '\\item \\pwmark{0}{s}A third item with \\pwmark{1}{s}$x$\\pwmark{1}{e} math.',
    );
    expect(marked).toContain(
      '\\item \\pwmark{2}{s}\\pwmark{3}{s}$a$\\pwmark{3}{e} opens this one\\pwmark{4}{s}~\\cite{k}',
    );
    expect(MARKER_PREAMBLE).toContain('\\g@addto@macro\\MT@prot@check@cmds{{T\\pwmark}}');
    // Starts met in vertical mode are placed after everything \everypar adds (label, indent).
    expect(MARKER_PREAMBLE).toContain('\\AddToHook{para/begin}{\\pw@hook}');
    expect(MARKER_PREAMBLE).toContain('\\everypar\\expandafter{\\the\\everypar\\pw@late}');
  });
});

describe('preamble files', () => {
  const macros =
    '\\def\\1{\\mathbf{1}}\n\\newcommand{\\R}{$\\mathbb{R}$}\nMacros for the paper. With $x$.\n\\input{more}\n';
  const files = {
    'main.tex': `\\documentclass{article}\n\\usepackage{mine}\n\\input{macros}\n% \\input{commented}\n\\begin{document}\n\\input{sections/intro}\nBody with $\\1$.\n\\end{document}\n`,
    'macros.tex': macros,
    'more.tex': 'Read by macros.tex, so in the preamble too. $y$.\n',
    'mine.sty': '\\input{fromsty}\n',
    'fromsty.tex': 'From a local package. $z$.\n',
    'commented.tex': 'Only named in a comment. $w$.\n',
    'sections/intro.tex': 'The intro, with $a$.\n',
  };

  it('finds the files read before \\begin{document}, also through other files', () => {
    expect(preambleFiles(files, 'main.tex')).toEqual([
      'fromsty.tex',
      'macros.tex',
      'mine.sty',
      'more.tex',
    ]);
  });

  it('leaves a preamble \\input macro file with \\def\\1{...} unmarked', () => {
    const r = markProject(files, 'main.tex');
    expect(r.unmarked).toContain('macros.tex');
    expect(r.files['macros.tex']).toBe(macros);
    expect(r.files['more.tex']).toBe(files['more.tex']);
    expect(r.files['fromsty.tex']).toBe(files['fromsty.tex']);
    expect(r.pieces.some((p) => p.file === 'macros.tex' || p.file === 'more.tex')).toBe(false);
    // Body files are marked, with one id space and the marker preamble in the root only.
    expect(r.files['sections/intro.tex']).toContain('\\pwmark');
    expect(r.files['sections/intro.tex']).not.toContain(MARKER_PREAMBLE);
    expect(r.files['commented.tex']).toContain('\\pwmark');
    expect(r.files['main.tex']).toContain(MARKER_PREAMBLE);
    const ids = r.pieces.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of r.pieces) expect(r.files[p.file]).toContain(`\\pwmark{${p.id}}{s}`);
  });

  it('finds \\input without braces, \\include and \\import, and nothing without a document', () => {
    const f = {
      'a/main.tex':
        '\\documentclass{article}\n\\input defs\n\\import{lib/}{x}\n\\begin{document}\n\\end{document}\n',
      'a/defs.tex': '\\def\\2{2}\n',
      'a/lib/x.tex': '\\def\\3{3}\n',
    };
    expect(preambleFiles(f, 'a/main.tex')).toEqual(['a/defs.tex', 'a/lib/x.tex']);
    expect(preambleFiles({ 'x.tex': '\\input{y}', 'y.tex': '' }, 'x.tex')).toEqual([]);
  });
});

describe('readMarks', () => {
  it('throws MarkedBuildError when pieces were marked and the build recorded no position', () => {
    const one = [{ id: 0, kind: 'math' as const }];
    expect(() => readMarks('', one)).toThrow(MarkedBuildError);
    expect(() => readMarks(undefined, one)).toThrow(/no \.aux/);
    expect(() => readMarks('\\relax\n', one)).toThrow(/recorded no positions/);
    expect(readMarks('', [])).toEqual([]);
  });

  const pieces: MarkedPiece[] = [
    { id: 0, kind: 'sentence', from: 0, to: 10 },
    { id: 1, kind: 'math', from: 2, to: 5 },
    { id: 2, kind: 'caption', from: 20, to: 30 },
    { id: 3, kind: 'cite', from: 40, to: 45 },
  ];
  const sp = (bp: number) => Math.round((bp * 72.27 * 65536) / 72);
  const aux = [
    '\\relax',
    '\\pwmark {2}{s}', // a caption copy written by \nameref: ignored, not a position
    `\\pwpos{0}{s}{1}{1}{${sp(100)}}{${sp(700)}}`,
    `\\pwpos{1}{s}{1}{1}{${sp(150)}}{${sp(700)}}`,
    `\\pwpos{1}{e}{1}{1}{${sp(180)}}{${sp(700)}}`,
    `\\pwpos{0}{e}{2}{2}{${sp(90)}}{${sp(760)}}`,
    `\\pwpos{2}{S}{3}{iii}{${sp(80)}}{${sp(300)}}`,
    `\\pwpos{2}{E}{3}{iii}{${sp(400)}}{${sp(288)}}`,
    `\\pwpos{2}{s}{3}{iii}{${sp(1)}}{${sp(1)}}`,
    `\\pwpos{3}{s}{1}{1}{${sp(10)}}{${sp(10)}}`,
    '\\@writefile{lof}{\\contentsline {figure}{\\numberline {1}{\\ignorespaces \\pwmark {2}{s}A cap}}{3}{}}',
  ].join('\n');
  const boxes = readMarks(aux, pieces);
  const by = (id: number) => boxes.find((b) => b.id === id)!;

  it('converts sp to PDF points', () => {
    expect(spToBp(65536 * 72.27)).toBeCloseTo(72, 9);
    expect(by(1).box.x0).toBeCloseTo(150, 3);
    expect(by(1).box.x1).toBeCloseTo(180, 3);
  });

  it('pairs a one-line piece into a box on its baseline', () => {
    expect(by(1)).toMatchObject({ kind: 'math', page: 1, multiline: false, dupes: 0 });
    expect(by(1).box.y0).toBeCloseTo(700, 3);
    expect(by(1).box.y1).toBeCloseTo(700, 3);
  });

  it('flags pieces across lines or pages and keeps both points', () => {
    const p0 = by(0);
    expect(p0.multiline).toBe(true);
    expect(p0.start.page).toBe(1);
    expect(p0.end.page).toBe(2);
    expect(p0.start.x).toBeCloseTo(100, 3);
    expect(p0.end.y).toBeCloseTo(760, 3);
    const p2 = by(2);
    expect(p2.multiline).toBe(true);
    expect(p2.box.x0).toBeCloseTo(80, 3);
    expect(p2.box.y0).toBeCloseTo(288, 3);
    expect(p2.box.x1).toBeCloseTo(400, 3);
    expect(p2.box.y1).toBeCloseTo(300, 3);
    expect(p2.thepage).toBe('iii');
  });

  it('keeps the first of duplicate marks and counts the rest, accepts upper case', () => {
    expect(by(2).start.x).toBeCloseTo(80, 3);
    expect(by(2).dupes).toBe(1);
  });

  it('leaves out pieces with no end mark', () => {
    expect(boxes.map((b) => b.id)).toEqual([0, 1, 2]);
  });
});

/**
 * Click the middle of every one-line cite/math marker pair and just inside the start of every
 * display, on the plain page items, and count what lookup() answers.
 */
function selfCheck(
  marked: { aux: string; pieces: (MarkedPiece & { file: string })[] },
  pages: TextItem[][],
) {
  const byId = new Map(marked.pieces.map((p) => [p.id, p]));
  const marks: Mark[] = readMarks(marked.aux, marked.pieces).map((m) => {
    const p = byId.get(m.id)!;
    return { ...m, file: p.file, from: p.from, to: p.to };
  });
  const out: Record<string, Record<string, number>> = {};
  for (const p of marked.pieces) {
    if (p.kind !== 'cite' && p.kind !== 'math' && p.kind !== 'display') continue;
    const t = (out[p.kind] ??= { pieces: 0, noMarks: 0, notOneLine: 0, clicked: 0 });
    t.pieces++;
    const m = marks.find((x) => x.id === p.id);
    if (!m) {
      t.noMarks++;
      continue;
    }
    let x: number;
    let y: number;
    if (!m.multiline) [x, y] = [(m.box.x0 + m.box.x1) / 2, m.start.y + 2];
    else if (m.kind === 'display' && m.start.page === m.end.page)
      [x, y] = [m.start.x + 2, m.start.y + 2];
    else {
      t.notOneLine++;
      continue;
    }
    t.clicked++;
    const a = lookup(marks, m.start.page, x, y, pages[m.start.page - 1] ?? []);
    const key =
      'refused' in a
        ? `refused: ${a.why}`
        : a.file === m.file && a.from === m.from && a.to === m.to && a.kind === m.kind
          ? 'correct'
          : 'wrong';
    t[key] = (t[key] ?? 0) + 1;
  }
  return out;
}

// Builds in the paperweave-tex image, as apps/workers/src/compile.ts sandbox() does, and compares
// every pdf.js text item of the plain and the marked PDF. SANDBOX=1 to run (needs Docker).
describe.skipIf(process.env.SANDBOX !== '1')(
  'marked and plain builds lay out the same',
  { timeout: 300_000 },
  () => {
    const lipsum =
      'Replicas exchange splices over an unreliable network and apply them in any order, so the merged text must not depend on the order of delivery.';
    const bib =
      '@article{k, author={A. Author}, title={A title}, journal={J}, year={2020}}\n@article{l, author={B. Bauthor}, title={B title}, journal={J}, year={2021}}\n';

    /** One word of `pdftotext -bbox`: its text and left, top and right edge, in points. */
    type Word = { t: string; x0: number; y0: number; x1: number };

    type Built = {
      pages: TextItem[][];
      /** Word boxes per page, from `pdftotext -bbox` (poppler) on the host. */
      words: Word[][];
      aux: string;
      pieces: (MarkedPiece & { file: string })[];
      /** Files markProject left unmarked (read before \begin{document}). */
      unmarked: string[];
      ms: number;
      argv: string[];
      /** latexmk's exit status and the end of its output when it failed. */
      status: number | null;
      error?: string;
    };

    /** Word boxes of every page of a PDF, by `pdftotext -bbox`. */
    function wordBoxes(pdf: string): Word[][] {
      const r = spawnSync('pdftotext', ['-bbox', pdf, '-'], {
        encoding: 'utf8',
        maxBuffer: 512 << 20,
      });
      expect(r.status, r.stderr).toBe(0);
      const unescape = (t: string) =>
        t
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&amp;/g, '&');
      return r.stdout
        .split(/<page /)
        .slice(1)
        .map((page) =>
          [
            ...page.matchAll(
              /<word xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="[-\d.]+">(.*?)<\/word>/g,
            ),
          ].map((m) => ({ t: unescape(m[4]), x0: +m[1], y0: +m[2], x1: +m[3] })),
        );
    }

    /** Same words in the same order, each with left, top and right edge within 0.05 pt. */
    function compareWords(a: Word[], b: Word[]) {
      let maxShift = 0;
      let first: { index: number; plain?: Word; marked?: Word; why: string } | undefined;
      const n = Math.max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        const p = a[i];
        const q = b[i];
        if (!p || !q || p.t !== q.t) {
          first ??= { index: i, plain: p, marked: q, why: 'text differs' };
          continue;
        }
        const d = Math.max(Math.abs(p.x0 - q.x0), Math.abs(p.y0 - q.y0), Math.abs(p.x1 - q.x1));
        if (d > maxShift) maxShift = d;
        if (!(d <= 0.05))
          first ??= { index: i, plain: p, marked: q, why: `moved ${d.toFixed(3)} pt` };
      }
      if (a.length !== b.length && first)
        first.why += ` (${a.length} words plain, ${b.length} marked)`;
      return { matches: first === undefined, words: a.length, maxShift, first };
    }

    /**
     * Build a paper (its files by name) in a fresh temporary folder, marked or not. Marked: through
     * markProject (every .tex file but those read before \begin{document}, one id space over all
     * files, the preamble only in the root file). With `soft`, a failed build is returned with its
     * status instead of failing the test.
     */
    async function build(
      files: Record<string, string | Buffer>,
      marked: boolean,
      engine: 'pdflatex' | 'xelatex' = 'pdflatex',
      { root = 'main.tex', soft = false }: { root?: string; soft?: boolean } = {},
    ): Promise<Built> {
      const dir = mkdtempSync(join(tmpdir(), 'pwmark-'));
      let pieces: Built['pieces'] = [];
      const sources: Record<string, string> = {};
      for (const [name, body] of Object.entries(files))
        if (/\.(tex|sty|cls)$/.test(name)) sources[name] = String(body);
      const project = marked ? markProject(sources, root) : null;
      if (project) pieces = project.pieces;
      for (const [name, body] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), project?.files[name] ?? body);
      }
      // The flags of apps/workers/src/compile.ts sandbox() and its latexmk call (without its
      // LATEXMK_RULES; with its fixed SOURCE_DATE_EPOCH, so \today is the same in both builds).
      const argv = [
        ...['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,size=64m'],
        ...['--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '256'],
        ...['--memory', '1g', '--cpus', '1', '--user', `${process.getuid!()}:${process.getgid!()}`],
        ...['-v', `${dir}:/work`, '-w', '/work', '-e', 'HOME=/tmp'],
        ...['-e', 'TEXMFVAR=/tmp/texmf-var', '-e', 'max_print_line=10000'],
        ...['-e', 'SOURCE_DATE_EPOCH=1764547200', '-e', 'FORCE_SOURCE_DATE=1'],
        ...['paperweave-tex', 'timeout', '-s', 'KILL', '300', 'latexmk', '-norc', '-cd'],
        ...[engine === 'xelatex' ? '-xelatex' : '-pdf', '-no-shell-escape', '-bibtex-cond'],
        ...['-interaction=nonstopmode', '-file-line-error', '-synctex=1', `./${root}`],
      ];
      const t = performance.now();
      const run = spawnSync('docker', argv, { encoding: 'utf8', maxBuffer: 64 << 20 });
      const ms = Math.round(performance.now() - t);
      const shown = ['docker', ...argv.map((a) => a.replace(dir, '<copy>'))];
      const out = (run.stdout ?? '') + (run.stderr ?? '');
      const pdfPath = join(dir, root.replace(/\.tex$/, '.pdf'));
      if (!soft) expect(run.status, out).toBe(0);
      if (run.status !== 0 || !existsSync(pdfPath)) {
        rmSync(dir, { recursive: true, force: true });
        const base = { pages: [], words: [], aux: '', pieces, ms, argv: shown };
        return {
          ...base,
          unmarked: project?.unmarked ?? [],
          status: run.status,
          error: out.slice(-4000),
        };
      }
      const pdfjs = await import('../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
      const pdf = await pdfjs.getDocument({
        data: new Uint8Array(readFileSync(pdfPath)),
        useSystemFonts: true,
        disableFontFace: true,
      }).promise;
      const pages: TextItem[][] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const content = await (await pdf.getPage(n)).getTextContent();
        pages.push(content.items.flatMap((i) => ('str' in i ? [i] : [])));
      }
      await pdf.cleanup();
      const words = wordBoxes(pdfPath);
      // Every .aux (an \include writes its own).
      const auxes: string[] = [];
      const walkAux = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true }))
          if (e.isDirectory()) walkAux(join(d, e.name));
          else if (e.name.endsWith('.aux')) auxes.push(readFileSync(join(d, e.name), 'utf8'));
      };
      walkAux(dir);
      rmSync(dir, { recursive: true, force: true });
      return {
        pages,
        words,
        aux: auxes.join('\n'),
        pieces,
        unmarked: project?.unmarked ?? [],
        ms,
        argv: shown,
        status: run.status,
      };
    }

    /** Plain and marked build of one paper, compared page by page. */
    async function compare(files: Record<string, string | Buffer>, engine?: 'xelatex') {
      const plain = await build(files, false, engine);
      const marked = await build(files, true, engine);
      const pages = plain.pages.map((items, i) => ({
        page: i + 1,
        ...(marked.pages[i]
          ? comparePage(items, marked.pages[i])
          : { matches: false, items: items.length, maxShift: Infinity, why: 'no such page' }),
      }));
      return { plain, marked, pages };
    }

    async function same(files: Record<string, string>) {
      const { plain, marked, pages } = await compare(files);
      expect(marked.pages.length).toBe(plain.pages.length);
      for (const p of pages) expect(p).toMatchObject({ matches: true });
    }

    /** All files of a fixture folder (or of any folder, from the repo root), by path relative to it. */
    function fixture(name: string, under = 'fixtures'): Record<string, Buffer> {
      const root = join(import.meta.dirname, '../..', under, name);
      const files: Record<string, Buffer> = {};
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          if (e.isDirectory()) walk(join(d, e.name));
          else if (e.isFile())
            files[relative(root, join(d, e.name))] = readFileSync(join(d, e.name));
        }
      };
      walk(root);
      return files;
    }

    // The five tuning papers of spike 1 named for this check (no held-out paper). With
    // PW_LAYOUT_OUT=<file>, the per-paper result is written there as JSON.
    it('the tuning fixtures: every page within 0.05 pt', async () => {
      const papers = [
        ['article-basic', 'pdflatex'],
        ['ams-multifile', 'pdflatex'],
        ['ieee-multifile', 'pdflatex'],
        ['real-tikz', 'pdflatex'],
        ['real-xelatex', 'xelatex'],
      ] as const;
      const results = [];
      for (const [name, engine] of papers) {
        const { plain, marked, pages } = await compare(
          fixture(name),
          engine === 'xelatex' ? engine : undefined,
        );
        results.push({
          paper: name,
          engine,
          pagesMatched: pages.filter((p) => p.matches).length,
          pagesTotal: Math.max(plain.pages.length, marked.pages.length),
          itemsCompared: pages.reduce((n, p) => n + p.items, 0),
          largestShiftPt: Math.max(0, ...pages.map((p) => p.maxShift)),
          pages,
          lookupSelfCheck: selfCheck(marked, plain.pages),
          buildMs: { plain: plain.ms, marked: marked.ms },
          command: marked.argv,
        });
      }
      if (process.env.PW_LAYOUT_OUT)
        writeFileSync(
          process.env.PW_LAYOUT_OUT,
          JSON.stringify(
            {
              about:
                'Plain vs marked build of each paper in paperweave-tex; every pdf.js text item compared (same text, same order, x and y within 0.05 pt). lookupSelfCheck: lookup() at the middle of every one-line cite/math marker pair (a display: 2 pt right of and above its start), on the plain page items; it checks the lookup against the marks it was given, it is not a hand-label measurement.',
              rerun:
                'SANDBOX=1 PW_LAYOUT_OUT=research/pdf-edit/results2/layout-fixtures.json ./node_modules/.bin/vitest run --root scripts/pdf-edit markers.test.ts',
              tolerancePt: 0.05,
              papers: results,
            },
            null,
            2,
          ) + '\n',
        );
      for (const r of results) expect(r, r.paper).toMatchObject({ pagesMatched: r.pagesTotal });
    });

    // Spike 3: the four corpus2 tuning papers (no held-out one) and the five spike-1 fixtures,
    // plain vs marked, every page compared twice: by pdftotext -bbox word boxes (text, left, top
    // and right edge within 0.05 pt) and by pdf.js text items (comparePage: text, x, y and width).
    // With PW_LAYOUT3_OUT=<file>, the result is written there as JSON.
    it(
      'corpus2 tuning papers and spike-1 fixtures: every page, by word boxes and by pdf.js',
      { timeout: 3_600_000 },
      async () => {
        const papers = [
          ['iclr-main', 'research/pdf-edit/corpus2', 'main.tex', 'pdflatex'],
          ['amortized-evidence', 'research/pdf-edit/corpus2', 'manuscript.tex', 'pdflatex'],
          ['copied-perturbed', 'research/pdf-edit/corpus2', 'main.tex', 'pdflatex'],
          ['lind-jepa', 'research/pdf-edit/corpus2', 'arxiv.tex', 'pdflatex'],
          ['article-basic', 'fixtures', 'main.tex', 'pdflatex'],
          ['ams-multifile', 'fixtures', 'main.tex', 'pdflatex'],
          ['ieee-multifile', 'fixtures', 'main.tex', 'pdflatex'],
          ['real-tikz', 'fixtures', 'main.tex', 'pdflatex'],
          ['real-xelatex', 'fixtures', 'main.tex', 'xelatex'],
        ] as const;
        const results = [];
        for (const [name, under, root, engine] of papers) {
          const files = fixture(name, under);
          const plain = await build(files, false, engine, { root, soft: true });
          const marked = await build(files, true, engine, { root, soft: true });
          const total = Math.max(plain.pages.length, marked.pages.length);
          const byWords = Array.from({ length: total }, (_, i) => ({
            page: i + 1,
            ...compareWords(plain.words[i] ?? [], marked.words[i] ?? []),
          }));
          const byPdfjs = Array.from({ length: total }, (_, i) => ({
            page: i + 1,
            ...(plain.pages[i] && marked.pages[i]
              ? comparePage(plain.pages[i], marked.pages[i])
              : { matches: false, items: 0, maxShift: Infinity, why: 'no such page' }),
          }));
          let marks: number | string;
          try {
            marks = readMarks(marked.aux, marked.pieces).length;
          } catch (e) {
            marks = e instanceof MarkedBuildError ? `MarkedBuildError: ${e.message}` : String(e);
          }
          const unmatched = byWords
            .map((w, i) => ({ w, j: byPdfjs[i] }))
            .filter(({ w, j }) => !w.matches || !j.matches)
            .map(({ w, j }) => ({
              page: w.page,
              wordBoxes: w.matches
                ? 'match'
                : { maxShiftPt: +w.maxShift.toFixed(3), firstDivergingWord: w.first },
              pdfjs: j.matches ? 'match' : { maxShiftPt: j.maxShift, why: j.why },
            }));
          const big = (xs: { matches: boolean; maxShift: number }[]) =>
            +Math.max(0, ...xs.filter((x) => !x.matches).map((x) => x.maxShift)).toFixed(3);
          results.push({
            paper: name,
            source: `${under}/${name}`,
            root,
            engine,
            builds: {
              plain: {
                status: plain.status,
                ms: plain.ms,
                pages: plain.pages.length,
                error: plain.error,
              },
              marked: {
                status: marked.status,
                ms: marked.ms,
                pages: marked.pages.length,
                error: marked.error,
                pieces: marked.pieces.length,
                marksRead: marks,
                unmarkedFiles: marked.unmarked,
              },
            },
            wordBoxes: {
              pagesMatched: byWords.filter((p) => p.matches).length,
              pagesTotal: total,
              wordsCompared: byWords.reduce((n, p) => n + p.words, 0),
              largestShiftPtAllPages: +Math.max(0, ...byWords.map((p) => p.maxShift)).toFixed(3),
              largestShiftPtUnmatched: big(byWords),
            },
            pdfjs: {
              pagesMatched: byPdfjs.filter((p) => p.matches).length,
              pagesTotal: total,
              itemsCompared: byPdfjs.reduce((n, p) => n + p.items, 0),
              largestShiftPtAllPages: +Math.max(0, ...byPdfjs.map((p) => p.maxShift)).toFixed(3),
              largestWidthDiffPtAllPages: +Math.max(
                0,
                ...byPdfjs.map((p) => ('maxWidthDiff' in p ? p.maxWidthDiff : 0)),
              ).toFixed(3),
              largestShiftPtUnmatched: big(byPdfjs),
            },
            unmatched,
            command: marked.argv,
          });
        }
        if (process.env.PW_LAYOUT3_OUT)
          writeFileSync(
            process.env.PW_LAYOUT3_OUT,
            JSON.stringify(
              {
                about:
                  'Spike 3 (fixes 2 and 3 of docs/pdf-edit-spike2.md in markers.ts): plain vs marked build of each paper in paperweave-tex (flags of compile.ts sandbox(), without its LATEXMK_RULES), marked through markProject(). Every page compared by pdftotext -bbox word boxes (same words in the same order; left, top and right edge within 0.05 pt) and by pdf.js text items (markmap.ts comparePage: same text and order; x, y and width within 0.05 pt). No held-out paper was built or read.',
                rerun:
                  'SANDBOX=1 PW_LAYOUT3_OUT=research/pdf-edit/results3/layout.json ./node_modules/.bin/vitest run --root scripts/pdf-edit markers.test.ts -t "corpus2 tuning papers"',
                pdftotext: spawnSync('pdftotext', ['-v'], { encoding: 'utf8' }).stderr.split(
                  '\n',
                )[0],
                tolerancePt: 0.05,
                changes: [
                  'Fix 2: a caption start marker goes after leading white space (a line break after \\caption{ included) and its end marker before trailing white space; a \\cite at the start of a caption does not take it back. Spike 2: iclr-main 67/107, lind-jepa 15/18 (pdf.js) / 14/18 (word boxes).',
                  'amortized-evidence page 33 (spike 2: a line starting with \\citet after \\] began 4.66 pt to the right): the cause was a marker. The \\cite start marker was moved back before the line end that follows \\], and LaTeX ignores that space only when nothing comes between \\] and it. Start markers are no longer moved back across a space that follows \\], $$ or \\end{...}. Source check: manuscript.tex line 1000-1001 now marks as `\\]\\n\\pwmark{..}{s}\\citet`. The cause comes from the before/after builds, not from a separate build that changes only this rule.',
                  'Fix 3: markProject() leaves files read before \\begin{document} unmarked (preambleFiles(); listed per paper in builds.marked.unmarkedFiles); \\pwmark is a no-op until the document starts; no marker goes right after \\def, \\newcommand, \\let and the like; readMarks() throws MarkedBuildError when pieces were marked and the .aux holds no position.',
                ],
                papers: results,
              },
              null,
              2,
            ) + '\n',
          );
        for (const r of results) {
          expect(r.builds.marked.status, r.paper).toBe(0);
          expect(r.wordBoxes.pagesMatched, r.paper).toBe(r.wordBoxes.pagesTotal);
          expect(r.pdfjs.pagesMatched, r.paper).toBe(r.pdfjs.pagesTotal);
        }
      },
    );

    it('an \\item followed by a marker, with microtype (acmart)', async () => {
      await same({
        'refs.bib': bib,
        'main.tex': [
          '\\documentclass[sigconf]{acmart}',
          '\\begin{document}',
          '\\title{A}\\author{B}\\maketitle',
          '\\section{S}',
          '\\begin{itemize}',
          '\\item \\textbf{Splices.} We define splices~\\citep{k}.',
          '\\item A third item with a footnote\\footnote{A footnote.} and $\\alpha + \\beta$ math in the middle of it.',
          `\\item $a$ opens this item. ${lipsum}`,
          '\\end{itemize}',
          '\\begin{theorem}',
          '$f(x)$ is continuous. The proof is easy.',
          '\\end{theorem}',
          '\\bibliographystyle{ACM-Reference-Format}',
          '\\bibliography{refs}',
          '\\end{document}',
        ].join('\n'),
      });
    });

    it('a marker before ~\\cite, \\cite and a comment line (cite package)', async () => {
      await same({
        'refs.bib': bib,
        'main.tex': [
          '\\documentclass[conference]{IEEEtran}',
          '\\usepackage{cite}',
          '\\begin{document}',
          `Authors move between views many times an hour~\\cite{k}. When the view owns it, ${lipsum}`,
          `Plain space \\cite{k} and none\\cite{l} and a tie with a list~\\cite{k,l}. ${lipsum}`,
          'And x\\cite{k}.',
          '% comment',
          '\\cite{k} after a comment line.',
          '\\bibliographystyle{IEEEtran}',
          '\\bibliography{refs}',
          '\\end{document}',
        ].join('\n'),
      });
    });

    it('a macro file \\input in the preamble, and a caption that starts with a line break', async () => {
      await same({
        'main.tex': [
          '\\documentclass{article}',
          '\\usepackage{amssymb}',
          '\\input{macros}',
          '\\begin{document}',
          `Body with $\\1 + \\R$ and text. ${lipsum}`,
          '\\begin{figure}[h]',
          '\\centering',
          '\\rule{2cm}{1cm}',
          '\\caption{',
          `\\textbf{Leakage audit.} ${lipsum} ${lipsum}`,
          '}',
          '\\end{figure}',
          `Display then a citation\\[ a = b \\]\n\\cite{k} ${lipsum}`,
          '\\begin{thebibliography}{1}\\bibitem{k} A. Author. A title.\\end{thebibliography}',
          '\\end{document}',
        ].join('\n'),
        'macros.tex':
          '\\def\\1{\\mathbf{1}}\n\\newcommand{\\R}{\\mathbb{R}}\n\\newcommand{\\vx}{$x$. A sentence.}\n',
      });
    });

    it('a heading at the top of an \\input file, after an open paragraph', async () => {
      await same({
        'main.tex':
          '\\documentclass{amsart}\n\\begin{document}\n\\input{a}\n\\input{b}\n\\end{document}\n',
        'a.tex': `\\section{First}\nText. ${lipsum}\nTwo splices \\emph{commute} when applying them in either order gives the same result.\n`,
        'b.tex': `\\section{Main result}\\label{sec:main}\n\nBody with $x$. ${lipsum}\n`,
      });
    });
  },
);
