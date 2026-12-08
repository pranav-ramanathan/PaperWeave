// A bare `%` in a box's LaTeX (percent.ts, G1-F29): flagged where it hides what matters on its line,
// never where it is a comment of the writer's own.
import { describe, expect, test } from 'vitest';
import { escapedWords, escapePercents, percentWords, strayPercent } from './percent';

const TABLE = String.raw`\begin{table}[h]
  \centering
  \begin{tabular}{lrr}
    1 & 4 & 9 \\
  \end{tabular}
\end{table}`;

const row = (r: string) => TABLE.replace('    1 & 4 & 9 \\', r);

describe('strayPercent', () => {
  test('a percent sign in a cell, written bare, is flagged at its place and line', () => {
    const latex = row(String.raw`    5 & 82% \\`);
    expect(strayPercent(latex)).toEqual({ at: latex.indexOf('%'), line: 4 });
    // As it is typed: the digit and the % alone, before the row's end.
    expect(strayPercent(row('    5 & 82%'))?.line).toBe(4);
    // A % before the next column hides it.
    expect(strayPercent(row(String.raw`    5 % & 19 \\`))?.line).toBe(4);
    // In a figure's option.
    expect(strayPercent(String.raw`\includegraphics[width=50%]{plot}`)?.line).toBe(1);
  });

  test("a comment of the writer's own is left alone", () => {
    expect(strayPercent(TABLE)).toBeNull();
    expect(strayPercent(row(String.raw`    5 & 82\% \\`))).toBeNull();
    expect(strayPercent(row(String.raw`    % 5 & 82 & 61 \\`))).toBeNull();
    expect(strayPercent(row(String.raw`%5 & 82 & 61 \\`))).toBeNull();
    expect(strayPercent(row(String.raw`    5 & 82 \\ % checked`))).toBeNull();
    expect(strayPercent(row(String.raw`    5 & 82 \\% checked`))).toBeNull();
    expect(strayPercent(String.raw`\fbox{A}%` + '\n' + String.raw`\fbox{B}`)).toBeNull();
    expect(strayPercent(String.raw`\end{proof} % edited in pages`)).toBeNull();
  });

  test('the words say what to write, where, and the key', () => {
    expect(percentWords({ at: 0, line: 4 })).toBe(
      'Write \\% for a percent sign: the % on line 4 hides the rest of that line from LaTeX. Ctrl+. writes \\% there.',
    );
  });
});

describe('escapePercents', () => {
  test('each bare % taken for a percent sign is written \\%, and its line kept', () => {
    const latex = row(String.raw`    5 & 82% & 61% \\`);
    expect(escapePercents(latex)).toEqual({
      text: row(String.raw`    5 & 82\% & 61\% \\`),
      lines: [4, 4],
    });
    expect(escapePercents(String.raw`\includegraphics[width=50%]{plot}`).text).toBe(
      String.raw`\includegraphics[width=50\%]{plot}`,
    );
    expect(escapedWords([4, 4, 6])).toBe(' \\% was written for each percent sign on lines 4, 6.');
    expect(escapedWords([4])).toBe(' \\% was written for the percent sign on line 4.');
  });

  test("a comment of the writer's own is left as it is, and nothing is said", () => {
    const latex = row(String.raw`    5 & 82 \\ % checked`);
    expect(escapePercents(latex)).toEqual({ text: latex, lines: [] });
    expect(escapedWords([])).toBe('');
  });
});
