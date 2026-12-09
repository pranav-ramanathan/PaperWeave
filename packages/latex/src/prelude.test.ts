import { describe, expect, test } from 'vitest';
import { PRELUDE, PRELUDE_FIELDS, parsePrelude, preludeLines } from './prelude.ts';

// What pdfLaTeX printed for fixtures/ieee-multifile in the TeX image (one line in the log).
const IEEE =
  'PWLOOK1|paperwidth=614.295pt|paperheight=794.96999pt|pdfpagewidth=614.295pt|pdfpageheight=794.96999pt|hoffset=0.0pt|voffset=0.0pt|textwidth=516.0pt|textheight=672.0pt|columnsep=12.0pt|columnwidth=252.0pt|twocolumn=1|oddsidemargin=-23.1225pt|evensidemargin=-23.1225pt|twoside=0|topmargin=-55.70636pt|headheight=12.0pt|headsep=18.56761pt|footskip=40.5821pt|topskip=12.0pt|flushbottom=1|fsize=10|baselineskip=12.0pt|parindent=10.0pt|parskip=0.0pt plus 0.89998pt minus 0.45001pt|hsize=252.0pt|abovedisplayskip=6.74997pt plus 4.0pt minus 2.0pt|belowdisplayskip=6.74997pt plus 4.0pt minus 2.0pt|textfloatsep=18.60004pt plus 2.39996pt minus 4.79993pt|floatsep=10.20007pt plus 2.39996pt minus 2.39996pt|intextsep=10.20007pt plus 2.39996pt minus 2.39996pt|footnotesep=7.20003pt|topsep=6.0pt|itemsep=0.0pt|parsep=0.0pt|leftmargini=20.0pt|tolerance=9999|pretolerance=100|hyphenpenalty=750|exhyphenpenalty=50|linepenalty=10|adjdemerits=10000|doublehyphendemerits=10000|finalhyphendemerits=5000|emergencystretch=30.0pt|lefthyphenmin=2|righthyphenmin=3|clubpenalty=1000|widowpenalty=1000|brokenpenalty=100|interlinepenalty=0|parfillskip=0.0pt plus 1.0fil|font=ptmr7t|space=3.50006pt|stretch=1.49994pt|shrink=1.2001pt|xheight=4.49998pt|quad=10.0pt|extraspace=0.59998pt|hyphenwidth=3.32996pt|sfcode=1000|language=0|languagename=english|engine=pdftex|PWEND';

/** A log as TeX writes it: the command line echoed after "**", then the run. */
const log = (...lines: string[]) =>
  [
    'This is pdfTeX, Version 3.141592653-2.6-1.40.24 (TeX Live 2022/Debian) (preloaded format=pdflatex 2024.1.1)  3 DEC 2026 12:00',
    'entering extended mode',
    ` restricted \\write18 enabled.`,
    `**${PRELUDE}\\input{main.tex}`,
    '(./main.tex',
    'LaTeX2e <2022-11-01> patch level 1',
    ...lines,
    '[1{/var/lib/texmf/fonts/map/pdftex/updmap/pdftex.map}] (./main.aux) )',
    'Output written on main.pdf (1 page, 34567 bytes).',
  ].join('\n');

describe('parsePrelude', () => {
  test('reads every value of a real line, typed', () => {
    const p = parsePrelude(log('(./main.aux)', IEEE, 'Some other line'))!;
    expect(Object.keys(p).sort()).toEqual([...PRELUDE_FIELDS].sort());
    expect(p.paperwidth).toBe(614.295);
    expect(p.textwidth).toBe(516);
    expect(p.columnwidth).toBe(252);
    expect(p.oddsidemargin).toBe(-23.1225);
    expect(p.twocolumn).toBe(true);
    expect(p.twoside).toBe(false);
    expect(p.flushbottom).toBe(true);
    expect(p.fsize).toBe(10);
    expect(p.baselineskip).toEqual({
      width: 12,
      stretch: 0,
      stretchUnit: 'pt',
      shrink: 0,
      shrinkUnit: 'pt',
    });
    expect(p.parskip).toEqual({
      width: 0,
      stretch: 0.89998,
      stretchUnit: 'pt',
      shrink: 0.45001,
      shrinkUnit: 'pt',
    });
    expect(p.parfillskip).toEqual({
      width: 0,
      stretch: 1,
      stretchUnit: 'fil',
      shrink: 0,
      shrinkUnit: 'pt',
    });
    expect(p.tolerance).toBe(9999);
    expect(p.hyphenpenalty).toBe(750);
    expect(p.emergencystretch).toBe(30);
    expect(p.font).toBe('ptmr7t');
    expect(p.space).toBe(3.50006);
    expect(p.hyphenwidth).toBe(3.32996);
    expect(p.sfcode).toBe(1000);
    // IEEEtran's list lengths outside a list (its \@listi sets \topsep to 2pt as a list starts).
    expect(p.topsep).toEqual({
      width: 6,
      stretch: 0,
      stretchUnit: 'pt',
      shrink: 0,
      shrinkUnit: 'pt',
    });
    expect(p.itemsep?.width).toBe(0);
    expect(p.parsep?.width).toBe(0);
    expect(p.leftmargini).toBe(20);
    expect(p.language).toBe(0);
    expect(p.languagename).toBe('english');
    expect(p.engine).toBe('pdftex');
  });

  test('the command line echoed at the top of the log is not a value line', () => {
    expect(preludeLines(log())).toBe(0);
    expect(parsePrelude(log())).toBeUndefined();
    expect(preludeLines(log(IEEE))).toBe(1);
  });

  test('a line TeX wrapped at max_print_line reads the same', () => {
    // TeX's default wrap is at 79 characters: a newline put into the line, nothing else.
    const wrapped = IEEE.match(/.{1,79}/g)!.join('\n');
    expect(wrapped.split('\n').length).toBeGreaterThan(10);
    expect(parsePrelude(log(wrapped))).toEqual(parsePrelude(log(IEEE)));
    expect(parsePrelude(log(IEEE).replace(/\n/g, '\r\n'))).toEqual(parsePrelude(log(IEEE)));
  });

  test('none, or more than one, gives no values', () => {
    expect(parsePrelude('')).toBeUndefined();
    expect(parsePrelude(log(IEEE, IEEE))).toBeUndefined();
    expect(preludeLines(log(IEEE, '(./sec.tex)', IEEE))).toBe(2);
    // Not at the start of a line: quoted in an error's context, say.
    expect(parsePrelude(log(`l.12 ${IEEE}`))).toBeUndefined();
    // Never ended.
    expect(parsePrelude(log(IEEE.replace('|PWEND', '')))).toBeUndefined();
  });

  test('a value that does not parse, or that this engine does not have, is left out', () => {
    const p = parsePrelude(
      log(
        'PWLOOK1|textwidth=360.0pt|pdfpagewidth=|tolerance=2x00|fsize=10.95|twocolumn=maybe|font=|unknown=3|noequals|PWEND',
      ),
    )!;
    expect(p).toEqual({ textwidth: 360, fsize: 10.95 });
  });

  test('glue in every form TeX prints it', () => {
    const glue = (text: string) => parsePrelude(log(`PWLOOK1|parskip=${text}|PWEND`))!.parskip;
    expect(glue('-1.5pt')).toEqual({
      width: -1.5,
      stretch: 0,
      stretchUnit: 'pt',
      shrink: 0,
      shrinkUnit: 'pt',
    });
    expect(glue('12.0pt minus 1.0pt')).toEqual({
      width: 12,
      stretch: 0,
      stretchUnit: 'pt',
      shrink: 1,
      shrinkUnit: 'pt',
    });
    expect(glue('0.0pt plus 1.0fill minus 2.0filll')).toEqual({
      width: 0,
      stretch: 1,
      stretchUnit: 'fill',
      shrink: 2,
      shrinkUnit: 'filll',
    });
    expect(glue('12.0pt plus')).toBeUndefined();
  });

  test('font names with spaces, quotes and brackets (XeTeX, LuaTeX) are kept as printed', () => {
    const xe =
      '"Latin Modern Roman 10 Regular/OT:script=latn;language=dflt;mapping=tex-text;" at 10.95pt';
    expect(parsePrelude(log(`PWLOOK1|font=${xe}|engine=xetex|PWEND`))).toEqual({
      font: xe,
      engine: 'xetex',
    });
    expect(parsePrelude(log('PWLOOK1|font=[lmroman10-regular]:+tlig; at 10.95pt|PWEND'))).toEqual({
      font: '[lmroman10-regular]:+tlig; at 10.95pt',
    });
  });
});

describe('PRELUDE', () => {
  test('is one \\AtBeginDocument with one \\typeout', () => {
    expect(PRELUDE.startsWith('\\AtBeginDocument{\\typeout{PWLOOK1|')).toBe(true);
    expect(PRELUDE.endsWith('|PWEND}}')).toBe(true);
    expect(PRELUDE.split('\\typeout').length - 1).toBe(1);
    expect(PRELUDE.split('\\AtBeginDocument').length - 1).toBe(1);
  });

  test('assigns, defines and selects nothing and makes nothing that could reach a page', () => {
    for (const word of [
      'begingroup',
      'normalfont',
      'normalsize',
      'selectfont',
      'fontsize',
      'def',
      'edef',
      'gdef',
      'xdef',
      'let',
      'global',
      'setlength',
      'hbox',
      'vbox',
      'kern',
      'hskip',
      'vskip',
      'special',
      'write',
      'immediate',
      'mark',
      'penalty',
      'par',
      'catcode',
      'input',
    ])
      expect(PRELUDE, word).not.toMatch(new RegExp(`\\\\${word}(?![A-Za-z])`));
  });

  test('passes through a shell in double quotes unchanged, and has no brackets for the log reader', () => {
    // latexmk runs: pdflatex ... "<PRELUDE>\input{main.tex}" through /bin/sh. Inside double
    // quotes $, backtick, " and \ before $ ` " \ or a newline are special; % is latexmk's own
    // placeholder character. ( and ) would be taken as files opening and closing by the code
    // that finds which file a warning is in.
    expect(PRELUDE).toMatch(/^[A-Za-z0-9\\{}@=|. ]+$/);
    expect(PRELUDE).not.toMatch(/\\(?![A-Za-z])/);
  });

  test('braces balance and every value is printed once, in order', () => {
    let depth = 0;
    for (const c of PRELUDE) {
      depth += c === '{' ? 1 : c === '}' ? -1 : 0;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    const typed = /\\typeout\{(.*)\}\}$/.exec(PRELUDE)![1];
    const names = typed
      .split('|')
      .slice(1, -1)
      .map((part) => part.slice(0, part.indexOf('=')));
    expect(names).toEqual(PRELUDE_FIELDS);
    expect(new Set(names).size).toBe(names.length);
  });
});
