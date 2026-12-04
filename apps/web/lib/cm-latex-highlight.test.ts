import { describe, expect, it } from 'vitest';
import { tokenizeLine } from './cm-latex-highlight';

const kinds = (line: string) =>
  tokenizeLine(line).map((t) => `${t.kind}:${line.slice(t.from, t.to)}`);

describe('tokenizeLine', () => {
  it('colours commands, environments, keys, maths and comments', () => {
    expect(kinds('\\begin{figure} % note')).toEqual([
      'command:\\begin',
      'brace:{',
      'env:figure',
      'brace:}',
      'comment:% note',
    ]);
    expect(kinds('see~\\cite{knuth84} $x^2$')).toEqual([
      'command:\\cite',
      'brace:{',
      'key:knuth84',
      'brace:}',
      'math:$x^2$',
    ]);
    expect(kinds('\\section{Intro}')[0]).toBe('heading:\\section');
  });
  it('does not take an escaped percent for a comment', () => {
    expect(kinds('50\\% of it')).toEqual(['command:\\%']);
  });
});
