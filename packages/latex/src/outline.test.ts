import { describe, expect, test } from 'vitest';
import { extractOutline, outlineTitle, type OutlineHeading } from './index.ts';
import { fixtureFiles } from './testutil.ts';

describe('extractOutline', () => {
  test('returns empty array for empty or heading-free input', () => {
    expect(extractOutline('')).toEqual([]);
    expect(
      extractOutline('\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}'),
    ).toEqual([]);
  });

  test('extracts part, chapter, section, subsection, subsubsection with levels, lines, and offsets', () => {
    const src = [
      '\\part{Foundations}',
      '\\chapter{Theory}',
      '\\section{Overview}',
      'Some prose here.',
      '\\subsection{Details}',
      '\\subsubsection{Edge Cases}',
    ].join('\n');

    const headings = extractOutline(src);
    expect(headings).toEqual<OutlineHeading[]>([
      { level: 1, title: 'Foundations', line: 1, from: src.indexOf('\\part') },
      { level: 1, title: 'Theory', line: 2, from: src.indexOf('\\chapter') },
      { level: 1, title: 'Overview', line: 3, from: src.indexOf('\\section') },
      { level: 2, title: 'Details', line: 5, from: src.indexOf('\\subsection') },
      { level: 3, title: 'Edge Cases', line: 6, from: src.indexOf('\\subsubsection') },
    ]);
    for (const h of headings) {
      expect(src.slice(h.from)).toMatch(/^\\(?:part|chapter|(?:sub){0,2}section)/);
    }
  });

  test('handles starred headings and optional short titles', () => {
    const src = [
      '\\section*{Acknowledgments}',
      '\\section[Short Title]{A Much Longer Section Title}',
      '\\subsection*[Brief]{Detailed Subsection}',
      '\\chapter [Ch. 1] {Introduction to Systems}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      { level: 1, title: 'Acknowledgments', line: 1, from: src.indexOf('\\section*') },
      { level: 1, title: 'A Much Longer Section Title', line: 2, from: src.indexOf('\\section[') },
      { level: 2, title: 'Detailed Subsection', line: 3, from: src.indexOf('\\subsection*') },
      { level: 1, title: 'Introduction to Systems', line: 4, from: src.indexOf('\\chapter') },
    ]);
  });

  test('handles nested braces, escaped braces, and bracket expressions in short titles', () => {
    const src = [
      '\\section{On \\emph{Fast} \\LaTeX{}}',
      '\\subsection[See \\cite[p.~1]{knuth} and {[a]}]{Sets $\\{1, 2\\}$}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      { level: 1, title: 'On \\emph{Fast} \\LaTeX{}', line: 1, from: 0 },
      {
        level: 2,
        title: 'Sets $\\{1, 2\\}$',
        line: 2,
        from: src.indexOf('\\subsection'),
      },
    ]);
  });

  test('normalizes whitespace and strips inline comments inside multiline titles', () => {
    const src = [
      '\\section{  First   Line % comment inside title',
      '   Second\tLine  }',
      '\\subsection{Next}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      { level: 1, title: 'First Line Second Line', line: 1, from: 0 },
      { level: 2, title: 'Next', line: 3, from: src.indexOf('\\subsection') },
    ]);
  });

  test('ignores % comments while respecting escaped \\% and line-break \\\\', () => {
    const src = [
      '% \\section{Commented Out}',
      'Prose % \\subsection{Inline Comment}',
      '50\\% \\section{After Escaped Percent}',
      'Line break\\\\% \\section{After Double Backslash Comment}',
      '\\section{100\\% Real}',
      'Line\\\\section{Not A Command}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      {
        level: 1,
        title: 'After Escaped Percent',
        line: 3,
        from: src.indexOf('\\section{After Escaped'),
      },
      { level: 1, title: '100\\% Real', line: 5, from: src.indexOf('\\section{100') },
    ]);
  });

  test('ignores headings inside verbatim environments', () => {
    const src = [
      '\\section{Before}',
      '\\begin{verbatim}',
      '\\section{Ignored Verbatim}',
      '\\end{verbatim}',
      '\\begin{lstlisting}',
      '\\subsection{Ignored Listing}',
      '\\end{lstlisting}',
      '\\begin{minted}',
      '\\subsubsection{Ignored Minted}',
      '\\end{minted}',
      '\\section{After}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      { level: 1, title: 'Before', line: 1, from: src.indexOf('\\section{Before}') },
      { level: 1, title: 'After', line: 11, from: src.indexOf('\\section{After}') },
    ]);
  });

  test('ignores non-heading commands with section prefix, redefinitions, and unclosed braces', () => {
    const src = [
      '\\sectionmark{Running Header}',
      '\\renewcommand{\\section}{custom}',
      '\\section{Unclosed',
      '\\section{Valid Heading}',
    ].join('\n');

    expect(extractOutline(src)).toEqual([
      { level: 1, title: 'Valid Heading', line: 4, from: src.indexOf('\\section{Valid') },
    ]);
  });

  test('extracts outlines from fixtures/ieee-multifile and fixtures/ams-multifile', () => {
    const files = fixtureFiles();
    const read = (path: string) => Buffer.from(files[path]).toString('utf8');

    const ieeeMain = read('ieee-multifile/main.tex');
    expect(extractOutline(ieeeMain)).toEqual([
      { level: 1, title: 'Conclusion', line: 37, from: ieeeMain.indexOf('\\section{Conclusion}') },
    ]);

    const ieeeIntro = read('ieee-multifile/sections/intro.tex');
    expect(extractOutline(ieeeIntro)).toEqual([
      { level: 1, title: 'Introduction', line: 1, from: 0 },
    ]);

    const ieeeMethod = read('ieee-multifile/sections/method.tex');
    expect(extractOutline(ieeeMethod)).toEqual([
      { level: 1, title: 'Design', line: 1, from: 0 },
      {
        level: 2,
        title: 'Lossless parsing',
        line: 4,
        from: ieeeMethod.indexOf('\\subsection{Lossless parsing}'),
      },
      {
        level: 2,
        title: 'Concurrent edits',
        line: 17,
        from: ieeeMethod.indexOf('\\subsection{Concurrent edits}'),
      },
    ]);

    const ieeeResults = read('ieee-multifile/sections/results.tex');
    expect(extractOutline(ieeeResults)).toEqual([
      { level: 1, title: 'Evaluation', line: 1, from: 0 },
    ]);

    const amsMain = read('ams-multifile/main.tex');
    expect(extractOutline(amsMain)).toEqual([]);

    const amsPrelim = read('ams-multifile/sections/prelim.tex');
    expect(extractOutline(amsPrelim)).toEqual([
      { level: 1, title: 'Preliminaries', line: 1, from: 0 },
    ]);

    const amsResult = read('ams-multifile/sections/main-result.tex');
    expect(extractOutline(amsResult)).toEqual([
      { level: 1, title: 'Main result', line: 1, from: 0 },
    ]);
  });
});

describe('outlineTitle', () => {
  test('leaves plain headings alone', () => {
    expect(outlineTitle('Related Work')).toBe('Related Work');
    expect(outlineTitle('')).toBe('');
  });

  test('reads inline formatting commands as their words', () => {
    expect(outlineTitle('You \\emph{can} have an appendix here.')).toBe(
      'You can have an appendix here.',
    );
    expect(outlineTitle('A \\textbf{bold}, \\textit{italic}, \\textsc{small} claim')).toBe(
      'A bold, italic, small claim',
    );
    expect(outlineTitle('The \\texttt{pw} tool, \\text{and} \\mathrm{more}')).toBe(
      'The pw tool, and more',
    );
    expect(outlineTitle('Old {\\it style} and {\\bf bold}')).toBe('Old style and bold');
  });

  test('reads nested commands and unknown commands as their words', () => {
    expect(outlineTitle('\\textbf{Very \\emph{deep \\texttt{nesting}}} here')).toBe(
      'Very deep nesting here',
    );
    expect(outlineTitle('\\foo{Kept} \\protect\\bar words')).toBe('Kept words');
  });

  test('reads TeX punctuation and logos as what they print', () => {
    expect(outlineTitle('On \\LaTeX{} and \\TeX')).toBe('On LaTeX and TeX');
    expect(outlineTitle('Section~3 and pp.~1--2')).toBe('Section 3 and pp. 1–2');
    expect(outlineTitle('Wait --- what')).toBe('Wait — what');
    expect(outlineTitle('100\\% R\\&D, snake\\_case, \\{set\\}')).toBe(
      '100% R&D, snake_case, {set}',
    );
    expect(outlineTitle('Line one \\\\ line two')).toBe('Line one line two');
  });

  test('leaves math as written, with the words round it spaced', () => {
    expect(outlineTitle('Sets $\\{1, 2\\}$ and \\emph{$x_i$} here')).toBe(
      'Sets $\\{1, 2\\}$ and $x_i$ here',
    );
    expect(outlineTitle('Costs \\$5 and $a^2$')).toBe('Costs $5 and $a^2$');
  });

  test('extractOutline keeps the line and offset of a heading whose title is cleaned', () => {
    const src = 'Intro\n\\section{You \\emph{can} have an appendix here.}\n';
    const [h] = extractOutline(src);
    expect({ ...h, title: outlineTitle(h.title) }).toEqual({
      level: 1,
      title: 'You can have an appendix here.',
      line: 2,
      from: src.indexOf('\\section'),
    });
  });
});
