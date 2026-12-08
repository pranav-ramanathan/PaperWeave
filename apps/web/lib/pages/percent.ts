// Pages: a bare `%` in a box's LaTeX (G1-F29). In the text of the page a `%` is a percent sign, and
// the page writes `\%`. In a table's or figure's LaTeX, typed as it is, a `%` starts a comment:
// TeX reads nothing after it on its line. `82% \\` hides the row's end, the next row runs into it,
// and the build fails with errors on the lines after it ("Extra alignment tab", "Misplaced
// \noalign"), none on the line with the `%` (phd-student, third G1 run). The box says so while it
// is typed, and one key writes `\%` in its place. Left with one still there, the box writes `\%` in
// its place as the edit is saved, and says so (F29-PERCENT).
//
// A `%` is taken for a percent sign when it hides something that matters on its line: it comes
// right after a digit (`82%`, `width=50%`), or what it hides has a column (`&`) or a row's end
// (`\\`) in it. A comment of the writer's own is left alone: a line that is only a comment (a
// commented-out row too), a comment after the row's end (`\\ % checked`), and a `%` that ends a
// line to join it to the next (`\fbox{A}%`).
import { commentAt } from './regions';

/** A `%` that would hide the rest of its line from TeX: where it is, and its line (from 1). */
export type StrayPercent = { at: number; line: number };

/** The first bare `%` in `latex` that is taken for a percent sign, or null. */
export function strayPercent(latex: string): StrayPercent | null {
  let start = 0;
  let line = 1;
  for (const text of latex.split('\n')) {
    const i = commentAt(text);
    if (i >= 0 && text.slice(0, i).trim() !== '') {
      const hidden = text.slice(i + 1);
      if (/\d/.test(text[i - 1] ?? '') || /&|\\\\/.test(hidden)) return { at: start + i, line };
    }
    start += text.length + 1;
    line++;
  }
  return null;
}

/** What the box says of it. */
export const percentWords = (p: StrayPercent) =>
  `Write \\% for a percent sign: the % on line ${p.line} hides the rest of that line from LaTeX. Ctrl+. writes \\% there.`;

/** `latex` with each bare `%` taken for a percent sign written `\%`, and the lines they were on. */
export function escapePercents(latex: string): { text: string; lines: number[] } {
  const lines: number[] = [];
  let text = latex;
  for (let p = strayPercent(text); p; p = strayPercent(text)) {
    text = `${text.slice(0, p.at)}\\${text.slice(p.at)}`;
    lines.push(p.line);
  }
  return { text, lines };
}

/** What is said of them once the edit is saved: empty when there were none. */
export function escapedWords(lines: number[]) {
  if (lines.length === 0) return '';
  const at = [...new Set(lines)];
  const where = `${at.length === 1 ? 'line' : 'lines'} ${at.join(', ')}`;
  return ` \\% was written for ${lines.length === 1 ? 'the' : 'each'} percent sign on ${where}.`;
}
