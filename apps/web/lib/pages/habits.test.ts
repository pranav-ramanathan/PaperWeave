import { describe, expect, test } from 'vitest';
import {
  argsOf,
  asTyped,
  ATOM,
  commandBefore,
  commandList,
  dollarOpen,
  formulaBefore,
  groupsTyped,
  keyBefore,
  keyList,
  knownCommand,
  paperCommands,
} from './habits';

describe('formulaBefore: the closing $ just typed', () => {
  test('a formula is what is typed between two dollar signs, exactly', () => {
    expect(formulaBefore('so $x^2$')).toEqual({ at: 3, tex: 'x^2' });
    expect(formulaBefore('every $\\tau$')).toEqual({ at: 6, tex: '\\tau' });
    expect(formulaBefore('$a b$')).toEqual({ at: 0, tex: 'a b' });
  });
  test('prices and lone dollar signs stay text', () => {
    expect(formulaBefore('it costs $5')).toBeNull();
    expect(formulaBefore('$')).toBeNull();
    expect(formulaBefore('$5 and $')).toBeNull();
    expect(formulaBefore('a $ b $')).toBeNull();
    expect(formulaBefore('$$')).toBeNull();
  });
  test('only the last dollar sign opens, and a space inside either edge is not a formula', () => {
    expect(formulaBefore('$a$ and $b$')).toEqual({ at: 8, tex: 'b' });
    expect(formulaBefore('$ x$')).toBeNull();
    expect(formulaBefore('$x $')).toBeNull();
  });
  test('an escaped dollar sign is a dollar sign; an atom between is not typed TeX', () => {
    expect(formulaBefore('\\$x$')).toBeNull();
    expect(formulaBefore('$x\\$')).toBeNull();
    expect(formulaBefore('\\\\$x$')).toEqual({ at: 2, tex: 'x' });
    expect(formulaBefore(`$a${ATOM}b$`)).toBeNull();
  });
});

describe('commandBefore: a backslash and letters', () => {
  test('the letters after the last backslash, at the end', () => {
    expect(commandBefore('see \\alp')).toEqual({ at: 4, letters: 'alp' });
    expect(commandBefore('see \\')).toEqual({ at: 4, letters: '' });
    expect(commandBefore('see \\alpha ')).toBeNull();
    expect(commandBefore('see')).toBeNull();
  });
  test('a doubled backslash is a line break, not a command', () => {
    expect(commandBefore('a\\\\')).toBeNull();
    expect(commandBefore('a\\\\b')).toBeNull();
  });
});

describe('commandList: what the page offers', () => {
  const paper = paperCommands(
    [
      '\\newcommand{\\method}{PaperWeave}',
      '\\newcommand{\\sys}{\\textsc{Weave}}',
      '\\newcommand{\\eps}{\\varepsilon}',
      '\\newcommand{\\RR}{\\mathbb{R}}',
      '\\newcommand{\\code}[1]{\\texttt{#1}}',
      '\\DeclareMathOperator{\\tr}{tr}',
    ].join('\n'),
  );
  const names = (letters: string) => commandList(letters, paper).map((c) => c.name);

  test('the paper’s macros: words are a command in the text, maths are a formula', () => {
    const by = (n: string) => paper.find((c) => c.name === n)!.choice;
    expect(by('method')).toEqual({ kind: 'command', tex: '\\method{}', open: false });
    // Not wrapped in $…$ because its body is a text command (G1-F20); a symbol still is a formula.
    expect(by('sys')).toEqual({ kind: 'command', tex: '\\sys{}', open: false });
    expect(by('eps')).toEqual({ kind: 'formula', tex: '\\eps', open: false });
    expect(by('code')).toEqual({ kind: 'command', tex: '\\code{}', open: true });
    expect(by('RR')).toEqual({ kind: 'formula', tex: '\\RR', open: false });
    expect(by('tr')).toEqual({ kind: 'formula', tex: '\\tr', open: false });
  });
  test('names that start with the letters, the whole one first, then the shortest', () => {
    expect(names('alp')).toEqual(['alpha']);
    expect(names('in')).toEqual(['in', 'includegraphics', 'int', 'infty']);
    expect(names('meth')).toEqual(['method']);
    expect(names('ALP')).toEqual(['alpha']);
  });
  test('a bare backslash lists the first few, and what has no node on the page is not offered', () => {
    expect(names('')).toHaveLength(8);
    for (const none of ['documentclass', 'usepackage', 'maketitle', 'item', 'begin', 'textsc'])
      expect(names(none)).toEqual([]);
  });
  test('in text, text commands come before maths ones, the whole name typed first of all', () => {
    expect(names('te')).toEqual(['textbf', 'textit', 'texttt', 'textasciitilde', 'text']);
    expect(names('m')).toEqual(['method', 'mu', 'mathbb', 'mathrm', 'mathbf', 'mathcal']);
    expect(names('text')).toEqual(['text', 'textbf', 'textit', 'texttt', 'textasciitilde']);
    expect(names('ci')).toEqual(['cite', 'citep', 'citet']);
  });
  test('a whole name is a known command: what a space or a brace after it completes', () => {
    expect(knownCommand('emph', paper)?.choice).toEqual({ kind: 'mark', mark: 'emph' });
    expect(knownCommand('le', paper)?.choice).toEqual({
      kind: 'formula',
      tex: '\\le',
      open: false,
    });
    expect(knownCommand('textasciitilde', paper)?.choice).toEqual({ kind: 'tilde' });
    expect(knownCommand('eqref', paper)?.choice).toEqual({ kind: 'tool', tool: 'reference' });
    expect(knownCommand('alp', paper)).toBeNull();
    expect(knownCommand('foo', paper)).toBeNull();
    expect(knownCommand('begin', paper)).toBeNull();
  });
  test('each command chooses the node the page has for it', () => {
    const one = (l: string) => commandList(l, paper)[0]!.choice;
    expect(one('alpha')).toEqual({ kind: 'formula', tex: '\\alpha', open: false });
    expect(one('frac')).toEqual({ kind: 'formula', tex: '\\frac{}{}', open: true });
    expect(one('cite')).toEqual({ kind: 'tool', tool: 'citation' });
    expect(one('ref')).toEqual({ kind: 'tool', tool: 'reference' });
    expect(one('footnote')).toEqual({ kind: 'tool', tool: 'footnote' });
    expect(one('section')).toEqual({ kind: 'tool', tool: 'heading' });
  });
});

// G1-F24: typed LaTeX is paired on the keys typed.
describe('LaTeX being typed', () => {
  test('a typed $ is open while what follows reads as a formula being typed', () => {
    expect(dollarOpen('$')).toBe(true);
    expect(dollarOpen('$x \\le y')).toBe(true);
    expect(dollarOpen('$\\E_t[\\norm{Z}^2] \\le \\Var(Z)')).toBe(true);
    // A dollar sign and a space is a price, an atom between is no formula, and a second `$` is
    // another one's opening.
    expect(dollarOpen('$ 5')).toBe(false);
    expect(dollarOpen(`$x ${ATOM} y`)).toBe(false);
    expect(dollarOpen('$5 to $8')).toBe(false);
    expect(dollarOpen('x')).toBe(false);
  });

  test('reads the arguments typed after a command', () => {
    expect(groupsTyped('{')).toEqual({ closed: 0, open: true, over: false });
    expect(groupsTyped('{knuth1984')).toEqual({ closed: 0, open: true, over: false });
    expect(groupsTyped('{knuth1984}')).toEqual({ closed: 1, open: false, over: false });
    expect(groupsTyped('{}')).toEqual({ closed: 1, open: false, over: false });
    expect(groupsTyped('{a_{1}}{')).toEqual({ closed: 1, open: true, over: false });
    expect(groupsTyped('{a_{1}}{b}')).toEqual({ closed: 2, open: false, over: false });
    expect(groupsTyped('{a} b')).toEqual({ closed: 1, open: false, over: true });
    // An escaped brace is a character.
    expect(groupsTyped('{a\\}')).toEqual({ closed: 0, open: true, over: false });
    expect(groupsTyped('{a\\{}')).toEqual({ closed: 1, open: false, over: false });
  });

  test('how many arguments a command takes: at least the one a typed { opens', () => {
    const paper = paperCommands(
      '\\newcommand{\\EnKF}{EnKF}\n\\newcommand{\\norm}[1]{\\lVert #1\\rVert}\n\\newcommand{\\E}{\\mathbb{E}}',
    );
    expect(argsOf(knownCommand('EnKF', paper)!)).toBe(1);
    expect(argsOf(knownCommand('norm', paper)!)).toBe(1);
    expect(argsOf(knownCommand('E', paper)!)).toBe(1);
    expect(argsOf(knownCommand('frac', paper)!)).toBe(2);
    expect(argsOf(knownCommand('mathcal', paper)!)).toBe(1);
    expect(argsOf(knownCommand('cite', paper)!)).toBe(1);
  });

  // F24-NORM: `\norm{x}` typed in prose was kept as a command in the text and saved raw, outside
  // `$`, because a body of paired delimiters did not read as maths.
  test('a macro whose body is maths delimiters opens a formula, typed in prose', () => {
    const paper = paperCommands(
      [
        '\\newcommand{\\norm}[1]{\\lVert #1\\rVert}',
        '\\newcommand{\\abs}[1]{\\lvert #1 \\rvert}',
        '\\newcommand{\\ip}[2]{\\langle #1, #2\\rangle}',
        '\\newcommand{\\Norm}[1]{\\Vert #1\\Vert}',
        '\\newcommand{\\ceil}[1]{\\lceil #1\\rceil}',
        '\\newcommand{\\code}[1]{\\texttt{#1}}',
      ].join('\n'),
    );
    const known = (n: string) => knownCommand(n, paper)?.choice;
    expect(known('norm')).toEqual({ kind: 'formula', tex: '\\norm{}', open: true });
    expect(known('abs')).toEqual({ kind: 'formula', tex: '\\abs{}', open: true });
    expect(known('ip')).toEqual({ kind: 'formula', tex: '\\ip{}{}', open: true });
    expect(known('Norm')).toEqual({ kind: 'formula', tex: '\\Norm{}', open: true });
    expect(known('ceil')).toEqual({ kind: 'formula', tex: '\\ceil{}', open: true });
    // A command's argument set in text stays a command in the text.
    expect(known('code')).toEqual({ kind: 'command', tex: '\\code{}', open: true });
  });

  test('typed words are the LaTeX they are: a tie is written ~', () => {
    expect(asTyped('a b \\le c')).toBe('a~b \\le c');
  });

  test('the key being typed, and the keys offered for it', () => {
    expect(keyBefore('')).toEqual({ at: 0, letters: '' });
    expect(keyBefore('kn')).toEqual({ at: 0, letters: 'kn' });
    expect(keyBefore('knuth1984, ch')).toEqual({ at: 11, letters: 'ch' });
    expect(keyBefore('a b')).toBeNull();
    expect(keyBefore('a\\b')).toBeNull();
    const keys = { knuth1984: 'Knuth. The TeXbook', lamport1994: 'Lamport', aknuth: 'x' };
    expect(keyList('kn', keys).map((k) => k.name)).toEqual(['knuth1984', 'aknuth']);
    expect(keyList('', keys).map((k) => k.name)).toEqual(['aknuth', 'knuth1984', 'lamport1994']);
    expect(keyList('zz', keys)).toEqual([]);
    expect(keyList('kn', keys)[0]).toEqual({
      name: 'knuth1984',
      detail: 'Knuth. The TeXbook',
      text: true,
      choice: { kind: 'key' },
    });
  });
});
