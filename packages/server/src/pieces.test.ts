import { describe, expect, test } from 'vitest';
import { carrySpan } from './pieces.ts';

const BUILT = [
  '\\documentclass{article}',
  '\\begin{document}',
  'First paragraph, see \\cite{knuth84}.',
  '',
  'The energy is $E = mc^2$ here.',
  '',
  'Last paragraph.',
  '\\end{document}',
  '',
].join('\n');
const PIECE = '$E = mc^2$';
const FROM = BUILT.indexOf(PIECE);
const TO = FROM + PIECE.length;
const at = (now: string) => {
  const from = now.indexOf(PIECE);
  return { from, to: from + PIECE.length };
};

describe('carrySpan', () => {
  test('identical text: the same offsets', () => {
    expect(carrySpan(BUILT, BUILT, FROM, TO)).toEqual({ from: FROM, to: TO });
  });

  test('an edit before the span, on another line, shifts it', () => {
    const now = BUILT.replace('First paragraph', 'The very first paragraph');
    const span = carrySpan(BUILT, now, FROM, TO)!;
    expect(span).toEqual(at(now));
    expect(now.slice(span.from, span.to)).toBe(PIECE);
  });

  test('lines added and removed before the span shift it', () => {
    const now = BUILT.replace('\\begin{document}\n', '\\begin{document}\nNew.\n\nMore.\n').replace(
      'Last paragraph.\n',
      '',
    );
    expect(carrySpan(BUILT, now, FROM, TO)).toEqual(at(now));
  });

  test('an edit after the span leaves it where it was', () => {
    const now = BUILT.replace('Last paragraph.', 'Last paragraph, rewritten.');
    expect(carrySpan(BUILT, now, FROM, TO)).toEqual({ from: FROM, to: TO });
  });

  test('an edit inside the span: null', () => {
    const now = BUILT.replace('mc^2', 'mc^3');
    expect(carrySpan(BUILT, now, FROM, TO)).toBeNull();
  });

  test('the span unchanged but its own line edited elsewhere: null', () => {
    const now = BUILT.replace('here.', 'right here.');
    expect(now.includes(PIECE)).toBe(true);
    expect(carrySpan(BUILT, now, FROM, TO)).toBeNull();
  });

  test('the whole region deleted: null', () => {
    const now = BUILT.replace('The energy is $E = mc^2$ here.\n\n', '');
    expect(carrySpan(BUILT, now, FROM, TO)).toBeNull();
  });

  test('two identical lines, one deleted next to the other: null', () => {
    const built = 'A\n$x$\n$x$\nB\n';
    const now = 'A\n$x$\nB\n';
    expect(carrySpan(built, now, 2, 5)).toBeNull();
    expect(carrySpan(built, now, 6, 9)).toBeNull();
  });

  test('the span duplicated nearby and a line between them removed: null', () => {
    const built = 'x\n$a$\ny\n$a$\nz\n';
    const now = 'x\n$a$\n$a$\nz\n';
    expect(carrySpan(built, now, 2, 5)).toBeNull();
    expect(carrySpan(built, now, 8, 11)).toBeNull();
  });

  test('a duplicated line with unique, unchanged context around it is carried', () => {
    const built = 'intro\nx\n$a$\ny\nmiddle\nu\n$a$\nv\n';
    const now = 'intro, longer\nx\n$a$\ny\nmiddle\nu\n$a$\nv\n';
    const second = built.lastIndexOf('$a$');
    const span = carrySpan(built, now, second, second + 3)!;
    expect(span).toEqual({ from: now.lastIndexOf('$a$'), to: now.lastIndexOf('$a$') + 3 });
  });

  test('a repeated block, one copy deleted: null for both, as either may be the one left', () => {
    const built = 'x\n$a$\ny\nx\n$a$\ny\nend\n';
    const now = 'x\n$a$\ny\nend\n';
    expect(carrySpan(built, now, 2, 5)).toBeNull();
    expect(carrySpan(built, now, 10, 13)).toBeNull();
  });

  test('a repeated block is carried only where unchanged context tells the copies apart', () => {
    const built = 'x\n$a$\ny\nx\n$a$\ny\nend\n';
    const now = 'x\n$a$\ny\nx\n$a$\ny\nthe end\n';
    expect(carrySpan(built, now, 2, 5)).toEqual({ from: 2, to: 5 });
    // The second copy would need the changed last line to tell it apart: refused.
    expect(carrySpan(built, now, 10, 13)).toBeNull();
  });

  test('a span over several lines is carried only if all its lines are kept together', () => {
    const built = 'a\n\\[\nx = 1\n\\]\nb\n';
    const from = built.indexOf('\\[');
    const to = built.indexOf('\\]') + 2;
    const moved = 'a, b and c\n\\[\nx = 1\n\\]\nb\n';
    expect(carrySpan(built, moved, from, to)).toEqual({ from: from + 9, to: to + 9 });
    const split = 'a\n\\[\nx = 1\n% note\n\\]\nb\n';
    expect(carrySpan(built, split, from, to)).toBeNull();
  });

  test('out-of-range offsets: null', () => {
    expect(carrySpan(BUILT, BUILT, -1, 3)).toBeNull();
    expect(carrySpan(BUILT, BUILT, 5, 3)).toBeNull();
    expect(carrySpan(BUILT, BUILT, 0, BUILT.length + 1)).toBeNull();
    expect(carrySpan(BUILT, BUILT, 0.5, 3)).toBeNull();
  });

  // Random edits to a file of unique lines. An edit on any other line must carry the span
  // exactly; an edit on its own line (inside the span or not) must refuse it.
  test('property: random edits away from the span carry it, edits on its line refuse it', () => {
    let seed = 12345;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const word = () => 'w' + rand(1000);
    let carried = 0;
    let refusedOnLine = 0;
    for (let round = 0; round < 400; round++) {
      const n = 8 + rand(20);
      const lines = Array.from({ length: n }, (_, i) => `line ${i}: ${word()} ${word()}`);
      const target = rand(n);
      const piece = `$p_{${round}}$`;
      lines[target] = `before ${piece} after ${target}`;
      const built = lines.join('\n') + '\n';
      const from = built.indexOf(piece);
      const to = from + piece.length;

      const kind = rand(3);
      const now = [...lines];
      let touched: number;
      if (kind === 0) {
        // Replace a word on a line (maybe the span's own, maybe inside the span).
        touched = rand(n);
        now[touched] =
          touched === target && rand(2)
            ? now[touched].replace(piece, `$q_{${round}}$`)
            : now[touched] + ' ' + word();
      } else if (kind === 1) {
        // Insert a fresh line.
        touched = rand(n + 1);
        now.splice(touched, 0, `inserted ${round} ${word()}`);
      } else {
        touched = rand(n);
        now.splice(touched, 1);
      }
      const after = now.join('\n') + '\n';
      const span = carrySpan(built, after, from, to);
      // Never a span whose text differs from the built text.
      if (span) expect(after.slice(span.from, span.to)).toBe(piece);
      if (kind !== 1 && touched === target) {
        expect(span).toBeNull();
        refusedOnLine++;
      } else {
        // Every line is unique, so the span's own line places it with no context needed: an edit
        // on any other line, even the next one, carries it exactly.
        const expectedFrom = after.indexOf(piece);
        expect(span).toEqual({ from: expectedFrom, to: expectedFrom + piece.length });
        carried++;
      }
    }
    // The loop exercised both outcomes.
    expect(carried).toBeGreaterThan(100);
    expect(refusedOnLine).toBeGreaterThan(5);
  });
});
