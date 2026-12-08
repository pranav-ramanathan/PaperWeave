// A figure's parts on the page (float.ts, P29): where the build printed its caption, and the edit
// that places it.
import { expect, test } from 'vitest';
import type { PrintedRun } from '../biblist';
import { isFigure, placementEdit, placementOf, printedCaption } from './float';

/** A run of the PDF's text: words at a baseline, in points from the page's top. */
const run = (s: string, x: number, y: number, size = 10): PrintedRun => ({
  s,
  x,
  y,
  size,
  w: s.length * size * 0.5,
  font: 'f1',
});

test('figures are figure and figure*, not tables', () => {
  expect(isFigure('figure')).toBe(true);
  expect(isFigure('figure*')).toBe(true);
  expect(isFigure('table')).toBe(false);
  expect(isFigure('tikzpicture')).toBe(false);
});

test('the caption the build printed: its head, its first baseline and its lines', () => {
  const rect = { y: 100 };
  // A picture with text of its own (a plot's axis), then a caption of two lines.
  const runs = [
    run('rate', 200, 150),
    run('Figure 1:', 120, 210),
    run('Mean wait against the arrival rate, over every', 170, 210),
    run('morning of the survey.', 120, 222),
  ];
  expect(printedCaption(runs, rect)).toEqual({
    label: 'Figure 1:',
    baseline: 210,
    size: 10,
    lines: 2,
  });
  // IEEEtran's "Fig. 2." and a sub-number.
  expect(printedCaption([run('x', 10, 130), run('Fig. 2. Counts.', 10, 180)], rect)?.label).toBe(
    'Fig. 2.',
  );
  expect(printedCaption([run('x', 10, 130), run('Figure 3.1: A.', 10, 180)], rect)?.label).toBe(
    'Figure 3.1:',
  );
});

test('no caption where none is printed, or where it is over its picture', () => {
  expect(printedCaption([run('rate', 200, 150)], { y: 100 })).toBeNull();
  // "Figure 1 shows" is a sentence, not a caption's head.
  expect(
    printedCaption([run('x', 10, 130), run('Figure 1 shows it.', 10, 180)], { y: 100 }),
  ).toBeNull();
  // At the top of the rectangle: a caption set above its picture stays the PDF's.
  expect(
    printedCaption([run('Figure 1: Above.', 10, 109), run('x', 10, 160)], { y: 100 }),
  ).toBeNull();
});

test('where a float is placed, and the edit that places it elsewhere', () => {
  const src = '\\begin{figure}[t]\n  \\centering\n\\end{figure}';
  expect(placementOf(src)).toEqual({ at: 15, end: 16, value: 't' });
  const apply = (s: string, e: { at: number; end: number; insert: string } | null) =>
    e ? s.slice(0, e.at) + e.insert + s.slice(e.end) : null;
  expect(apply(src, placementEdit(src, 'h'))).toBe(
    '\\begin{figure}[h]\n  \\centering\n\\end{figure}',
  );
  expect(apply(src, placementEdit(src, 'p'))).toBe(
    '\\begin{figure}[p]\n  \\centering\n\\end{figure}',
  );
  // Back to LaTeX's default: the option goes, brackets and all.
  expect(apply(src, placementEdit(src, ''))).toBe('\\begin{figure}\n  \\centering\n\\end{figure}');
  // The same place again changes nothing.
  expect(placementEdit(src, 't')).toBeNull();
  // Several letters are replaced as a whole.
  const many = '\\begin{figure*}[!htbp]\\end{figure*}';
  expect(placementOf(many)?.value).toBe('!htbp');
  expect(apply(many, placementEdit(many, 'b'))).toBe('\\begin{figure*}[b]\\end{figure*}');
});

test('a float with no option gets one; an option after a space or a line break is read', () => {
  const none = '\\begin{figure}\n  \\centering\n\\end{figure}';
  expect(placementOf(none)).toEqual({ at: 14, end: 14, value: null });
  expect(placementEdit(none, '')).toBeNull();
  const e = placementEdit(none, 't')!;
  expect(none.slice(0, e.at) + e.insert + none.slice(e.end)).toBe(
    '\\begin{figure}[t]\n  \\centering\n\\end{figure}',
  );
  expect(placementOf('\\begin{figure} [h]\\end{figure}')?.value).toBe('h');
  expect(placementOf('\\begin{figure}\n[b]\\end{figure}')?.value).toBe('b');
  // A bracket on the line after a blank one is the figure's text, not its option.
  expect(placementOf('\\begin{figure}\n\n[b]\\end{figure}')?.value).toBeNull();
  // Not a float, or an option that is not placement letters.
  expect(placementOf('\\begin{tikzpicture}[t]')).toBeNull();
  expect(placementOf('\\begin{figure}[width=2cm]')).toBeNull();
  expect(placementEdit('\\begin{figure}[t]', 'x')).toBeNull();
});
