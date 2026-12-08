import { expect, test } from 'vitest';
import {
  auxCites,
  auxLabels,
  auxNatbib,
  auxToc,
  bibText,
  citeIndex,
  labelIndex,
} from './labels.ts';
import { fixtureFiles } from './testutil.ts';

const text = (path: string) => Buffer.from(fixtureFiles()[path]).toString();

test('labels and references are found where they are, and nowhere else', () => {
  const src = [
    '\\section{One}\\label{sec:one}',
    'See \\ref{sec:one}, \\eqref{eq:a} and \\cref{fig:x, tab:y}. % not \\ref{commented}',
    'A percent sign: 50\\% of \\ref{sec:two}.',
    '\\begin{verbatim}',
    '\\label{in:verbatim} \\ref{in:verbatim}',
    '\\end{verbatim}',
    '\\verb|\\ref{in:verb}| and \\Cref[x]{thm:z} and \\crefrange{eq:a}{eq:b}',
    '\\newcommand{\\fig}[1]{\\label{fig:#1}}',
    '\\label{sec:two}\\labelwidth \\refstepcounter{x}',
  ].join('\n');
  const { labels, refs } = labelIndex(src);
  expect(labels.map((l) => l.key)).toEqual(['sec:one', 'sec:two']);
  expect(refs.map((r) => `${r.command}:${r.key}`)).toEqual([
    ...['ref:sec:one', 'eqref:eq:a', 'cref:fig:x', 'cref:tab:y', 'ref:sec:two'],
    ...['Cref:thm:z', 'crefrange:eq:a', 'crefrange:eq:b'],
  ]);
  // Offsets point at the key itself and at the whole command.
  for (const x of [...labels, ...refs]) {
    expect(src.slice(x.keyAt, x.keyAt + x.key.length)).toBe(x.key);
    expect(src.slice(x.at, x.end)).toMatch(/^\\[a-zA-Z]+(\[x\])?(\{[^}]*\})+$/);
  }
});

test('the fixtures have the labels and references we expect', () => {
  const method = labelIndex(text('ieee-multifile/sections/method.tex'));
  expect(method.labels.map((l) => l.key)).toEqual(['sec:method', 'eq:commute', 'eq:minimal']);
  expect(method.refs.map((r) => r.key)).toEqual(['eq:commute', 'eq:minimal']);
  const ams = labelIndex(text('ams-multifile/sections/main-result.tex'));
  expect(ams.labels.map((l) => l.key)).toEqual(['sec:main', 'lem:commute', 'thm:main']);
  expect(ams.refs.map((r) => r.key)).toEqual(['lem:commute', 'def:splice']);
});

test('numbers are read from an .aux file as LaTeX wrote them', () => {
  const aux = [
    '\\relax',
    '\\newlabel{sec:intro}{{1}{1}}',
    '\\newlabel{sec:method}{{II}{2}{Design}{section.2}{}}',
    '\\newlabel{sub:a}{{\\mbox  {II-A}}{2}}',
    '\\newlabel{eq:commute}{{2.1}{3}}',
    '\\newlabel{eq:commute@cref}{{[equation][1][2]2.1}{[1][3][]3}}',
    '\\newlabel{tab:x}{{\\caption@xref {tab:x}{ on input line 4}}{4}}',
    '\\@writefile{toc}{\\contentsline {section}{\\numberline {1}Intro}{1}{}}',
    '\\newlabel{broken}{{1',
  ].join('\n');
  expect(auxLabels(aux)).toEqual({
    'sec:intro': { number: '1', page: '1' },
    'sec:method': { number: 'II', page: '2' },
    'sub:a': { number: 'II-A', page: '2' },
    'eq:commute': { number: '2.1', page: '3' },
    'tab:x': { number: 'tab:x on input line 4', page: '4' },
  });
});

test('the label each citation key was given, from \\bibcite in the .aux (CITE-AUX)', () => {
  const aux = [
    '\\relax',
    '\\citation{knuth1984}',
    '\\bibstyle{plain}',
    '\\bibdata{refs}',
    '\\bibcite{knuth1984}{1}',
    '\\bibcite{larson2014}{2}',
    // alpha: the label is letters and digits.
    '\\bibcite{lam78}{Lam78}',
    // Only a label that is plain text: what a macro in it prints is not known here, and natbib
    // keeps four groups (number, year, authors, ...), which are not what its commands print.
    '\\bibcite{wrapped}{\\relax 3}',
    '\\bibcite{nat}{{4}{2014}{{Larson et~al.}}{{}}}',
    '\\bibcite{}{5}',
    '\\bibcite{broken}{6',
    // \\include writes one .aux per file; the build reads them all, and LaTeX keeps the last.
    '\\bibcite{knuth1984}{1}',
    '\\newlabel{sec:intro}{{1}{1}}',
  ].join('\n');
  expect(auxCites(aux)).toEqual({
    knuth1984: '1',
    larson2014: '2',
    lam78: 'Lam78',
  });
  expect(auxCites('')).toEqual({});
});

test('\\hyperref, \\fref, \\Fref and \\zcref name labels', () => {
  const src =
    '\\hyperref[sec:a]{the part} \\fref{f:a} \\Fref{f:b} \\zcref{z:a, z:b} \\hyperref{url}{}{}{x}';
  const { refs } = labelIndex(src);
  expect(refs.map((r) => `${r.command}:${r.key}`)).toEqual([
    ...['hyperref:sec:a', 'fref:f:a', 'Fref:f:b', 'zcref:z:a', 'zcref:z:b'],
  ]);
  for (const r of refs) expect(src.slice(r.keyAt, r.keyAt + r.key.length)).toBe(r.key);
});

test('a % in an address or in inline code is not a comment hiding what follows', () => {
  const src = [
    'See \\url{https://ex.org/a%20b} and \\ref{sec:a}.',
    'And \\href{https://ex.org/a%20b}{here} \\ref{sec:b}, \\lstinline|x % y| \\ref{sec:c}',
    'Also \\mintinline{c}{a % b} \\ref{sec:d} \\lstinline[language=C]!%! \\ref{sec:e} % \\ref{no}',
  ].join('\n');
  expect(labelIndex(src).refs.map((r) => r.key)).toEqual([
    ...['sec:a', 'sec:b', 'sec:c', 'sec:d', 'sec:e'],
  ]);
});

test('a multicite names the keys of every one of its groups', () => {
  const src =
    'See \\autocites(g)(h)[see][12]{a, b}[c][d]{e}{f} and \\cite<x>{k} and \\cite [p] {m}.';
  expect(citeIndex(src).map((u) => u.key)).toEqual(['a', 'b', 'e', 'f', 'k', 'm']);
  const text = '\\textcites{a} [not part of it]';
  expect(citeIndex(text).map((u) => u.key)).toEqual(['a']);
});

test('a comment in a key list is not a key', () => {
  const check = (src: string, keys: string[]) => {
    const uses = [...labelIndex(src).refs, ...citeIndex(src)];
    expect(uses.map((u) => u.key)).toEqual(keys);
    for (const u of uses) {
      expect(src.slice(u.keyAt, u.keyAt + u.key.length)).toBe(u.key);
      expect(u.end).toBe(src.lastIndexOf('}') + 1);
    }
  };
  check('\\cref{fig:a,% the first\n  fig:b}\n', ['fig:a', 'fig:b']);
  check('\\cite{a,%\n b}\n', ['a', 'b']);
  // A } inside the comment does not end the list.
  check('\\cite{a,% see Smith}\n b}\n', ['a', 'b']);
  // A key split by a comment cannot be one splice, so it is left out.
  check('\\cite{fig:%\na}\n', []);
});

test('an escaped percent sign in a key list is not a comment, and nothing hangs', () => {
  const src = '\\cite{a\\%b}\n';
  expect(citeIndex(src)).toEqual([]);
  expect(citeIndex('\\cite{a\\%b, c}\n').map((u) => u.key)).toEqual(['c']);
});

test('a line break before the braces does not hide a reference', () => {
  expect(labelIndex('\\ref\n{a}').refs.map((r) => r.key)).toEqual(['a']);
  expect(citeIndex('\\cite\n  {e}').map((r) => r.key)).toEqual(['e']);
  expect(citeIndex('\\citep[see][]\n{f}').map((r) => r.key)).toEqual(['f']);
  expect(labelIndex('\\crefrange{a}\n{b}').refs.map((r) => r.key)).toEqual(['a', 'b']);
  expect(labelIndex('\\hyperref\n[a]{x}').refs.map((r) => r.key)).toEqual(['a']);
  // A blank line ends the paragraph: TeX does not look past it.
  expect(labelIndex('\\ref\n\n{a}').refs).toEqual([]);
  expect(citeIndex('\\cite\n\n{a}')).toEqual([]);
});

test('cleveref, varioref, natbib and apacite forms name keys', () => {
  const refs = [
    ...['labelcpageref', 'nameCref', 'namecrefs', 'nameCrefs', 'lcnamecref', 'lcnamecrefs'],
    ...['autopageref', 'fullref', 'prettyref', 'thref'],
  ];
  for (const name of refs)
    expect(
      labelIndex(`\\${name}{a,b}`).refs.map((r) => r.key),
      name,
    ).toEqual(['a', 'b']);
  for (const name of ['cpagerefrange', 'Cpagerefrange', 'vrefrange', 'vpagerefrange'])
    expect(
      labelIndex(`\\${name}{a}{b}`).refs.map((r) => r.key),
      name,
    ).toEqual(['a', 'b']);
  const cites = [
    ...['Citealt', 'Citealp', 'citefullauthor', 'Citefullauthor', 'citetalias', 'citepalias'],
    ...['footcitetext', 'Smartcite', 'citeurl', 'citedate', 'shortcite', 'citeA', 'citeNP'],
    ...['citeN', 'shortciteA', 'shortciteNP', 'shortciteN', 'fullciteA', 'fullciteNP'],
    ...['citeyearNP', 'citeasnoun', 'possessivecite', 'citeposs'],
  ];
  for (const name of cites)
    expect(
      citeIndex(`\\${name}{a,b}`).map((r) => r.key),
      name,
    ).toEqual(['a', 'b']);
});

test('a label given as an option of a listing is a label', () => {
  const keysOf = (src: string) => labelIndex(src).labels;
  const exact = (src: string, key: string) => {
    const found = keysOf(src).filter((l) => l.key === key);
    expect(found, key).toHaveLength(1);
    expect(src.slice(found[0].keyAt, found[0].keyAt + key.length)).toBe(key);
  };
  exact('\\begin{lstlisting}[caption={Hello}, label={lst:a}]\nx\n\\end{lstlisting}', 'lst:a');
  exact('\\begin{lstlisting}[label=lst:b]\nx\n\\end{lstlisting}', 'lst:b');
  exact('\\begin{lstlisting}[ label = lst:c , language=C]\nx\n\\end{lstlisting}', 'lst:c');
  // Options over two lines, with a comment that mentions a label.
  const two =
    '\\begin{lstlisting}[caption=A,\n  % label=commented\n  label={lst:real}]\nx\n\\end{lstlisting}';
  expect(keysOf(two).map((l) => l.key)).toEqual(['lst:real']);
  exact(two, 'lst:real');
  // A label inside a braced value is not an option of the listing.
  expect(
    keysOf('\\begin{lstlisting}[caption={Hello [x], label=no}]\nx\n\\end{lstlisting}'),
  ).toEqual([]);
  // A \label in the body is verbatim text.
  expect(keysOf('\\begin{lstlisting}\n\\label{inside}\n\\end{lstlisting}')).toEqual([]);
  exact('\\lstinputlisting[caption=F, label=lst:f]{code/a.py}\n\\label{sec:x}', 'lst:f');
  expect(
    keysOf('\\lstinputlisting[caption=F, label=lst:f]{code/a.py}\n\\label{sec:x}'),
  ).toHaveLength(2);
  // Not listings, or not keys.
  expect(keysOf('\\begin{enumerate}[label=(\\alph*)]\\item a\\end{enumerate}')).toEqual([]);
  expect(keysOf('\\begin{minted}[label=x]{py}\nx\n\\end{minted}')).toEqual([]);
  expect(keysOf('\\begin{lstlisting}[label=lst:#1]\nx\n\\end{lstlisting}')).toEqual([]);
  // An unclosed [ neither hangs nor gives a label.
  expect(keysOf('\\begin{lstlisting}[label=lst:u\nx\n\\end{lstlisting}')).toEqual([]);
  expect(keysOf('\\lstinputlisting[label=lst:u {a.py}')).toEqual([]);
  // Citations are not affected.
  const src = '\\begin{lstlisting}[label={lst:a}]\nx\n\\end{lstlisting} \\cite{k}';
  expect(citeIndex(src).map((c) => c.key)).toEqual(['k']);
});

// CITE-AUX: what natbib's \bibcite says of each key, as text. The .aux of a real pdflatex build
// with natbib and plainnat (four references, one with three authors, one with an umlaut).
test("natbib's labels are read from the .aux as the text they print", () => {
  const aux = [
    '\\relax ',
    '\\citation{knuth1984}',
    '\\bibstyle{plainnat}',
    '\\bibdata{refs}',
    '\\bibcite{knuth1984}{{1}{1984}{{Knuth}}{{}}}',
    '\\bibcite{lamport1978}{{2}{1978}{{Lamport}}{{}}}',
    '\\bibcite{larson2014}{{3}{2014}{{Larson et~al.}}{{Larson, Smith, and Jones}}}',
    '\\bibcite{mueller2001}{{4}{2001}{{M{\\"u}ller}}{{}}}',
    // Two papers of one author in one year: natbib's letter.
    '\\bibcite{knuth1986a}{{5}{1986{\\natexlab{a}}}{{Knuth}}{{}}}',
    '\\gdef \\@abspage@last{1}',
  ].join('\n');
  expect(auxNatbib(aux)).toEqual({
    knuth1984: { number: '1', year: '1984', short: 'Knuth' },
    lamport1978: { number: '2', year: '1978', short: 'Lamport' },
    larson2014: {
      number: '3',
      year: '2014',
      short: 'Larson et al.',
      long: 'Larson, Smith, and Jones',
    },
    mueller2001: { number: '4', year: '2001', short: 'Müller' },
    knuth1986a: { number: '5', year: '1986a', short: 'Knuth' },
  });
  // Plain labels are auxCites's, and natbib's are not plain labels.
  expect(auxCites(aux)).toEqual({});
});

test('odd and missing .aux text: natbib entries', () => {
  expect(auxNatbib('')).toEqual({});
  const aux = [
    // LaTeX's own bibliography: one plain label, not natbib's groups.
    '\\bibcite{plain}{2}',
    // A number that is not plain text is no entry; a part that is not is left out.
    '\\bibcite{macro}{{\\relax 3}{2001}{{A}}{{}}}',
    '\\bibcite{unknown}{{4}{2002}{{\\foo{B}}}{{}}}',
    '\\bibcite{short}{{5}}',
    '\\bibcite{}{{6}{2003}{{C}}{{}}}',
    '\\bibcite{broken}{{7}{2004}{{D}',
  ].join('\n');
  expect(auxNatbib(aux)).toEqual({
    unknown: { number: '4', year: '2002' },
    short: { number: '5' },
  });
});

test('the text of a piece of a reference: ties, accents, letters, dashes; nothing guessed', () => {
  expect(bibText('Larson et~al.')).toBe('Larson et al.');
  expect(bibText('M{\\"u}ller and M\\"uller and M\\"{u}ller')).toBe('Müller and Müller and Müller');
  expect(bibText("Garc{\\'\\i}a and \\v{S}ediv\\'y")).toBe('García and Šedivý');
  expect(bibText('{\\c{C}}elik, Gau\\ss{} and {\\O}stergaard')).toBe('Çelik, Gauß and Østergaard');
  expect(bibText('1984--1986 {\\natexlab{b}}')).toBe('1984–1986 b');
  expect(bibText('Smith \\& Wesson')).toBe('Smith & Wesson');
  expect(bibText('\\textsc{Knuth}')).toBeUndefined();
  expect(bibText('\\emph{x}')).toBeUndefined();
});

// CITE-AUX: the number LaTeX printed before each heading, labelled or not, from the .aux's table
// of contents. The .aux of a real pdflatex build: a section, a starred one (no entry), a
// subsection and an appendix.
test('the numbered headings are read from the .aux in order, labelled or not', () => {
  const aux = [
    '\\relax ',
    '\\bibcite{knuth1984}{1}',
    '\\@writefile{toc}{\\contentsline {section}{\\numberline {1}Intro}{1}{}\\protected@file@percent }',
    '\\@writefile{toc}{\\contentsline {subsection}{\\numberline {1.1}Sub \\emph  {x}}{1}{}\\protected@file@percent }',
    '\\newlabel{sec:app}{{A}{1}}',
    // hyperref's fourth group; a heading of a \thesection in Roman numerals.
    '\\@writefile{toc}{\\contentsline {section}{\\numberline {A}App}{1}{section.1}\\protected@file@percent }',
    '\\@writefile{toc}{\\contentsline {section}{\\numberline {IV}Roman}{2}{section.2}}',
    // A starred heading added by hand has no number; a list of figures is not the toc.
    '\\@writefile{toc}{\\contentsline {section}{Acknowledgments}{2}{}}',
    '\\@writefile{lof}{\\contentsline {figure}{\\numberline {1}{\\ignorespaces A}}{1}{}}',
    '\\gdef \\@abspage@last{1}',
  ].join('\n');
  expect(auxToc(aux)).toEqual([
    { level: 'section', number: '1', title: 'Intro' },
    { level: 'subsection', number: '1.1', title: 'Sub \\emph  {x}' },
    { level: 'section', number: 'A', title: 'App' },
    { level: 'section', number: 'IV', title: 'Roman' },
  ]);
});

test('odd and missing .aux text: the table of contents', () => {
  expect(auxToc('')).toEqual([]);
  // Not plain text, or not closed: no entry.
  expect(
    auxToc(
      [
        '\\@writefile{toc}{\\contentsline {section}{\\numberline {\\relax 2}X}{1}{}}',
        '\\@writefile{toc}{\\contentsline {section}{\\numberline {}Y}{1}{}}',
        '\\@writefile{toc}{\\contentsline {section}{\\numberline {3}Z}{1}{}',
      ].join('\n'),
    ),
  ).toEqual([]);
  // \include: one .aux per file, read in no order the build knows.
  expect(
    auxToc(
      '\\@input{intro.aux}\n\\@writefile{toc}{\\contentsline {section}{\\numberline {1}I}{1}{}}',
    ),
  ).toBeUndefined();
});
