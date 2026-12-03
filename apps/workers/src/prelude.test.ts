import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRELUDE } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { diagnostics } from './compile.ts';
import { preludeArgs, preludeFits, withoutPrelude } from './prelude.ts';

const LINE = 'PWLOOK1|textwidth=360.0pt|PWEND';

test("latexmk is given the prelude and TeX's own \\input, and the command for the engine", () => {
  for (const compiler of ['pdflatex', 'xelatex', 'lualatex'] as const)
    expect(preludeArgs(compiler)).toEqual([
      `-pretex=${PRELUDE}\\csname @@input\\endcsname`,
      `-${compiler}=${compiler} %O %U '"'%S'"'`,
    ]);
  // Through the shell in double quotes as it is (see packages/latex/src/prelude.test.ts).
  expect(preludeArgs('pdflatex')[0].slice('-pretex='.length)).toMatch(/^[A-Za-z0-9\\{}@=|. ]+$/);
});

test('the prelude goes in front of a root file unless TeX reads its first line, or it is not a file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-prelude-'));
  try {
    const file = (name: string, text: string | Buffer) => {
      writeFileSync(join(dir, name), text);
      return join(dir, name);
    };
    expect(preludeFits(file('a.tex', '\\documentclass{article}\n'))).toBe(true);
    expect(preludeFits(file('b.tex', '% %&latex later on\n\\documentclass{article}\n'))).toBe(true);
    expect(preludeFits(file('c.tex', ''))).toBe(true);
    // A format or a character translation named on the first line.
    expect(preludeFits(file('d.tex', '%&latex\n\\documentclass{article}\n'))).toBe(false);
    expect(preludeFits(file('e.tex', '%&-translate-file=cp1250pl\n'))).toBe(false);
    expect(
      preludeFits(
        file('f.tex', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('%&pdftex\n')])),
      ),
    ).toBe(false);
    // Not a plain file: built as without the prelude.
    symlinkSync(join(dir, 'a.tex'), join(dir, 'link.tex'));
    expect(preludeFits(join(dir, 'link.tex'))).toBe(false);
    expect(preludeFits(join(dir, 'missing.tex'))).toBe(false);
    expect(preludeFits(dir)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a build with the prelude stands only when it succeeded with exactly one line', () => {
  expect(withoutPrelude(0, `x\n${LINE}\ny`)).toBe(false);
  // Any failure: an error (latexmk says 12), anything else, the sandbox's timeout.
  expect(withoutPrelude(12, `x\n${LINE}\ny`)).toBe(true);
  expect(withoutPrelude(1, `x\n${LINE}\ny`)).toBe(true);
  expect(withoutPrelude(137, `x\n${LINE}\ny`)).toBe(true);
  // No log to read.
  expect(withoutPrelude(0, undefined)).toBe(true);
  // Succeeded, but the hook never ran, or ran twice.
  expect(withoutPrelude(0, `**${PRELUDE}\\input{main.tex}\n(./main.tex)`)).toBe(true);
  expect(withoutPrelude(0, `${LINE}\n${LINE}`)).toBe(true);
});

test('the two lines the prelude adds to a log change no diagnostic', () => {
  const body = [
    '(./main.tex',
    'LaTeX2e <2022-11-01> patch level 1',
    '(/usr/share/texlive/texmf-dist/tex/latex/base/article.cls',
    'Document Class: article 2022/07/02 v1.4n Standard LaTeX document class',
    ') (./sections/intro.tex',
    "LaTeX Warning: Citation `early' on page 1 undefined on input line 9.",
    './sections/intro.tex:12: Undefined control sequence.',
    'l.12 \\nosuchmacro',
    ')',
  ];
  const plain = ['**./main.tex', ...body].join('\n');
  const withLine = [
    `**${PRELUDE}\\input{main.tex}`,
    ...body.slice(0, 5),
    'PWLOOK1|paperwidth=614.295pt|font="Latin Modern Roman/OT:script=latn;" at 10.0pt|PWEND',
    ...body.slice(5),
  ].join('\n');
  expect(diagnostics(withLine)).toEqual(diagnostics(plain));
  expect(diagnostics(plain).length).toBe(2);
});
