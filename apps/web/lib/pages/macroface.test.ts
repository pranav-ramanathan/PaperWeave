// Pages: the face a built command prints in (G1-F27). The testers saw `\sys` = `\textsf{Ward}`
// drawn in roman where the PDF has sans, and `\textsc{Weave}` in roman where it has small caps.
import { describe, expect, test } from 'vitest';
import { faceClasses, macroFace } from './macroface';

const ward = {
  '\\sys': '\\textsf{Ward}\\xspace',
  '\\method': '\\textsc{Weave}',
  '\\model': '\\textsc{CellFormer}',
  '\\todo': '\\textbf{[TODO: #1]}',
  '\\big': '{\\Large Ward}',
  '\\both': '\\textbf{\\textsf{Ward}}',
  '\\deep': '\\sys',
  '\\loop': '\\loop',
};

describe('macroFace', () => {
  test('a paper’s macro is read through its body', () => {
    expect(macroFace('\\sys', ward)).toEqual({ family: 'sans' });
    expect(macroFace('\\sys{}', ward)).toEqual({ family: 'sans' });
    expect(macroFace('\\method{}', ward)).toEqual({ shape: 'caps' });
    expect(macroFace('\\deep', ward)).toEqual({ family: 'sans' });
    // With its arguments put in.
    expect(macroFace('\\todo{write out the hybrids}', ward)).toEqual({ weight: 'bold' });
    expect(macroFace('\\todo', ward)).toBeNull();
  });

  test('font commands written in the text, nested', () => {
    expect(macroFace('\\textsc{Weave}')).toEqual({ shape: 'caps' });
    expect(macroFace('\\textsf{Ward}')).toEqual({ family: 'sans' });
    expect(macroFace('\\both', ward)).toEqual({ family: 'sans', weight: 'bold' });
    expect(macroFace('\\emph{\\textbf{x}}')).toEqual({ shape: 'italic', weight: 'bold' });
    expect(macroFace('\\texttt{x}')).toEqual({ family: 'mono' });
  });

  test('declarations in a group', () => {
    expect(macroFace('{\\sffamily\\bfseries Ward}')).toEqual({ family: 'sans', weight: 'bold' });
    expect(macroFace('{\\scshape Weave}')).toEqual({ shape: 'caps' });
  });

  test('plain words are the text’s own face', () => {
    expect(macroFace('{Ward}')).toEqual({});
    expect(macroFace('\\name{}', { '\\name': 'Ward' })).toEqual({});
  });

  test('what changes the type otherwise, or is not known, is not a face it can say', () => {
    expect(macroFace('\\big', ward)).toBeNull();
    expect(macroFace('{\\fontfamily{pzc}\\selectfont Ward}')).toBeNull();
    expect(macroFace('\\unknown')).toBeNull();
    expect(macroFace('\\loop', ward)).toBeNull();
    expect(macroFace('\\textsf{Ward} and more\\textbf{x}')).toBeNull();
  });

  test('the classes the page draws a face with', () => {
    expect(faceClasses({ family: 'sans' })).toEqual(['pw-c-sf']);
    expect(faceClasses({ shape: 'caps', weight: 'bold' })).toEqual(['pw-c-sc', 'pw-c-bf']);
    expect(faceClasses({})).toEqual([]);
    expect(faceClasses(null)).toEqual([]);
  });

  test('upright small capitals of the serif are drawn in the served ones, where the look has them', () => {
    // F27-SMALLCAPS: Latin Modern's small capitals (`caps`), not its capitals made smaller.
    expect(faceClasses({ shape: 'caps' }, true)).toEqual(['pw-c-sc', 'pw-c-csc']);
    expect(faceClasses({ family: 'serif', shape: 'caps' }, true)).toEqual(['pw-c-sc', 'pw-c-csc']);
    expect(faceClasses({ shape: 'caps' })).toEqual(['pw-c-sc']);
    // Bold or sans small capitals are not served: drawn from the capitals, as before.
    expect(faceClasses({ shape: 'caps', weight: 'bold' }, true)).toEqual(['pw-c-sc', 'pw-c-bf']);
    expect(faceClasses({ family: 'sans', shape: 'caps' }, true)).toEqual(['pw-c-sf', 'pw-c-sc']);
    expect(faceClasses({ family: 'sans' }, true)).toEqual(['pw-c-sf']);
  });
});
