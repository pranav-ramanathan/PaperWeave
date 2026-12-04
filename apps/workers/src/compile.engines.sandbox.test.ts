// Needs Docker and the TeX image (docker build -t paperweave-tex infra/tex). Run: pnpm test:sandbox
// Real builds under XeLaTeX and LuaLaTeX, and the tests that build under every engine.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { replica, textblocks } from '../../../packages/bridge/src/harness.ts';
import { compile } from './compile.ts';
import {
  tmp,
  havePdfinfo,
  glossaryBuild,
  GLOSSARIES,
  GLOSSARY_ENTRIES,
  epsPaper,
  glyphPaper,
  splitProject,
} from './compile.testkit.ts';

test.each(['pdflatex', 'xelatex', 'lualatex'] as const)(
  'unusual spaces and invisible characters typed in the visual view build under %s',
  async (engine) => {
    const rep = replica('Sizes go here.\n');
    const tb = textblocks(rep)[0];
    expect(
      rep.dispatch(rep.state.tr.insertText('10\u2009km\u202f! a\u200bb\u200ec', tb.start + 6)),
    ).toBe(true);
    const project = tmp();
    writeFileSync(
      join(project, 'main.tex'),
      `\\documentclass{article}\n\\begin{document}\n${rep.src}\\end{document}\n`,
    );
    const out = tmp();
    const r = await compile(project, 'main.tex', out, 60, engine);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.diagnostics.filter((d) => /Characters not shown/.test(d.message))).toEqual([]);
    expect(r.ok).toBe(true);
  },
);

test.each(['pdflatex', 'xelatex', 'lualatex'] as const)(
  'a stray ; in a TikZ picture is a stray character, not a missing glyph, under %s',
  async (engine) => {
    const project = tmp();
    writeFileSync(
      join(project, 'main.tex'),
      '\\documentclass{article}\\usepackage{tikz}\\begin{document}\\begin{tikzpicture}\\draw (0,0) -- (1,1);;\\end{tikzpicture}\\end{document}\n',
    );
    const r = await compile(project, 'main.tex', tmp(), 60, engine);
    expect(r.ok).toBe(true);
    const messages = r.diagnostics.map((d) => d.message);
    expect(messages.filter((m) => /^Characters not shown: /.test(m))).toEqual([]);
    expect(messages.filter((m) => /^Stray character in a picture: ; /.test(m))).toHaveLength(1);
  },
);

test.each(['xelatex', 'lualatex'] as const)('%s loads TeX Gyre Termes by name', async (engine) => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\usepackage{fontspec}\n\\setmainfont{TeX Gyre Termes}\n\\begin{document}\nx\n\\end{document}\n',
  );
  const out = tmp();
  const t0 = Date.now();
  const r = await compile(project, 'main.tex', out, 60, engine);
  console.log(`${engine} build took ${Date.now() - t0} ms`);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.timedOut).toBeFalsy();
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

test.runIf(havePdfinfo)('xelatex sets maths in TeX Gyre Pagella Math', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\usepackage{unicode-math}\n\\setmainfont{TeX Gyre Pagella}\n\\setmathfont{TeX Gyre Pagella Math}\n\\begin{document}\nHello $x^2$.\n\\end{document}\n',
  );
  const out = tmp();
  const r = await compile(project, 'main.tex', out, 60, 'xelatex');
  expect(r.ok).toBe(true);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const fonts = execFileSync('pdffonts', [join(out, r.pdf!)], { encoding: 'utf8' });
  expect(fonts).toMatch(/TeXGyrePagellaMath/);
});

// Fonts loaded by name, which XeLaTeX finds through fontconfig and LuaLaTeX through its own
// font-name database, built in a temporary texmf-var on every build.
test.each(['xelatex', 'lualatex'] as const)('%s loads Libertinus Serif by name', async (engine) => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\usepackage{fontspec}\n\\setmainfont{Libertinus Serif}\n\\begin{document}\nx\n\\end{document}\n',
  );
  const out = tmp();
  const t0 = Date.now();
  const r = await compile(project, 'main.tex', out, 60, engine);
  console.log(`${engine} build took ${Date.now() - t0} ms`);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.timedOut).toBeFalsy();
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

test.each(['xelatex', 'lualatex'] as const)(
  'a %s glossaries paper gets its glossary',
  async (e) => {
    const { r, text } = await glossaryBuild(GLOSSARIES('acronym', GLOSSARY_ENTRIES), e);
    expect(r.ok).toBe(true);
    expect(text).toContain('a two-level quantum system');
    expect(text).toContain('nuclear magnetic resonance');
  },
);

test.each(['pdflatex', 'lualatex'] as const)(
  'a paper that loads minted fails with one error that says what to do, under %s',
  async (engine) => {
    const project = tmp();
    writeFileSync(
      join(project, 'main.tex'),
      '\\documentclass{article}\n\\usepackage{minted}\n\\begin{document}\n\\begin{minted}{python}\nx=1\n\\end{minted}\n\\end{document}\n',
    );
    const r = await compile(project, 'main.tex', tmp(), 60, engine);
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(false);
    const errors = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ file: 'main.tex', line: 2 });
    expect(errors[0].message).toMatch(/minted/);
    // Still because shell escape is off, not because it was turned on and failed (LuaTeX does
    // not log the refused command).
    if (engine === 'pdflatex') expect(r.log).toMatch(/runsystem\(.*\)\.\.\.disabled/);
  },
);

test.each([
  ['pdflatex', 'pdfLaTeX'],
  ['lualatex', 'LuaLaTeX'],
] as const)(
  '%s builds an EPS paper and says the pictures are not in the PDF',
  async (engine, name) => {
    const r = await compile(epsPaper(), 'paper/main.tex', tmp(), 60, engine);
    expect(r.ok).toBe(true);
    for (const f of ['paper/figs/a.eps', 'paper/figs/my fig.eps'])
      expect(r.diagnostics).toContainEqual({
        severity: 'warning',
        file: f,
        message: `Picture not shown: ${f} is an EPS file, which ${name} cannot place here; the PDF has a box with its name. Convert it to PDF.`,
      });
  },
  120_000,
);

test('xelatex fails on an EPS paper and names the file', async () => {
  const r = await compile(epsPaper(), 'paper/main.tex', tmp(), 60, 'xelatex');
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'paper/figs/a.eps',
    message:
      'paper/figs/a.eps is an EPS file, which XeLaTeX cannot convert here. Convert it to PDF.',
  });
}, 120_000);

test.each(['xelatex', 'lualatex'] as const)(
  '%s builds, and says which characters the font left out and where',
  async (engine) => {
    const r = await compile(glyphPaper(), 'main.tex', tmp(), 60, engine);
    expect(r.ok).toBe(true);
    const not = r.diagnostics.filter((d) => /^Characters not shown: /.test(d.message));
    // XeTeX writes it as it sets the text, in the file it is reading. LuaTeX writes it when a
    // page is shipped out, where no file can be told: one warning, for the paper.
    if (engine === 'xelatex')
      expect(not).toEqual([
        expect.objectContaining({
          severity: 'warning',
          file: 'main.tex',
          message: expect.stringMatching(/^Characters not shown: 王 小 明 are not in the font \(/),
        }),
        expect.objectContaining({
          severity: 'warning',
          file: 'sec.tex',
          message: expect.stringMatching(/^Characters not shown: μ ≤ ≠ ✓ are not in the font \(/),
        }),
      ]);
    else {
      expect(not).toHaveLength(1);
      expect(not[0].file).toBeUndefined();
      expect(not[0].message).toMatch(
        /^Characters not shown: 王 小 明 μ ≤ ≠ ✓ are not in the font \(/,
      );
    }
  },
  120_000,
);

test.each(['pdflatex', 'xelatex', 'lualatex'] as const)(
  '%s takes \\today from the epoch',
  async (compiler) => {
    const src = tmp();
    writeFileSync(
      join(src, 'main.tex'),
      '\\documentclass{article}\n\\begin{document}\n\\typeout{TODAY=\\today=}Text.\n\\end{document}\n',
    );
    const r = await compile(src, 'main.tex', tmp(), 60, compiler, 1700000000);
    expect(r.ok, r.log.slice(-600)).toBe(true);
    expect(r.log).toContain('TODAY=November 14, 2023=');
  },
);

test.each(['pdflatex', 'xelatex', 'lualatex'] as const)(
  'a \\documentclass in an \\input-ed file builds with %s',
  async (engine) => {
    const out = tmp();
    const r = await compile(
      splitProject('\\documentclass{article}\n'),
      'main.tex',
      out,
      120,
      engine,
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.ok).toBe(true);
    expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
  },
);
