// Needs Docker and the TeX image (docker build -t paperweave-tex infra/tex). Run: pnpm test:sandbox
// Real pdfLaTeX builds: fixtures, fonts and packages, the sandbox itself, and what a build says.
// XeLaTeX and LuaLaTeX are in compile.engines.sandbox.test.ts, warm builds in
// compile.warm.sandbox.test.ts: three files, so that they run side by side.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import {
  LATEXMK_RULES,
  encodeFile,
  findRoot,
  footnoteBody,
  includeGraph,
  parseSyncTeX,
  texText,
  toPdf,
} from '@paperweave/latex';
import { expect, test } from 'vitest';
import { fixtures, replica, textblocks, visualOp } from '../../../packages/bridge/src/harness.ts';
import { describeImport } from '@paperweave/server';
import { FIXTURES, fixtureFiles, rng } from '../../../packages/latex/src/testutil.ts';
import { LATEXMK_HIRES, compile, sandbox } from './compile.ts';
import {
  tmp,
  pages,
  havePdfinfo,
  buildSource,
  glossaryBuild,
  GLOSSARIES,
  GLOSSARY_ENTRIES,
  BIB_PAPER,
  REFS_COMMA_END,
  GENERIC_BIB,
  inFolder,
  abbrPaper,
  splitProject,
} from './compile.testkit.ts';

test.each(['article-basic', 'ieee-multifile', 'ams-multifile'])(
  '%s compiles to a PDF with SyncTeX',
  async (name) => {
    const out = tmp();
    const r = await compile(join(FIXTURES, name), 'main.tex', out);
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => /^Characters not shown: /.test(d.message))).toEqual([]);
    expect(r.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message))).toEqual([]);
    expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
    expect(existsSync(join(out, r.synctex!))).toBe(true);
    // Whatever was warned about is placed where it can be: in a file there is, on a line it has.
    for (const d of r.diagnostics.filter((d) => d.file && !/\.(aux|bbl|toc|out)$/.test(d.file))) {
      const path = join(FIXTURES, name, d.file!);
      expect(existsSync(path), `${d.file}: ${d.message}`).toBe(true);
      expect(readFileSync(path, 'utf8').split('\n').length).toBeGreaterThanOrEqual(d.line!);
    }
  },
);

// Papers written the way real ones are: the packages they load, the root and compiler found
// from the files alone, and a build with no errors and no citation or reference left undefined.
test.each([
  'real-natbib',
  'real-biblatex-subfiles',
  'real-tikz',
  'real-acm',
  'real-xelatex',
  'real-elsevier',
  'real-llncs',
])('%s builds with the root and compiler an import finds', async (name) => {
  const entries = Object.entries(fixtureFiles(join(FIXTURES, name))).map(([path, bytes]) => ({
    path: path.slice(name.length + 1),
    bytes,
  }));
  const { report } = describeImport(entries);
  const out = tmp();
  const r = await compile(join(FIXTURES, name), report.root!, out, 120, report.compiler);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.diagnostics.filter((d) => /^Characters not shown: /.test(d.message))).toEqual([]);
  expect(r.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message))).toEqual([]);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
  expect(
    r.diagnostics.filter((d) => /(?:Citation|Reference) .* undefined/.test(d.message)),
  ).toEqual([]);
});

test('T1 without lmodern uses outline fonts, not generated bitmaps', async () => {
  const { r } = await buildSource(
    '\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\begin{document}\nCaf\\\'e na\\"ive \\textbf{bold} \\textit{italic}\n\\end{document}\n',
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.log).not.toMatch(/mktexpk|\.\d+pk\b/);
});

test('T1 text symbols with font expansion use outline fonts too', async () => {
  // \textbullet and \texteuro are TS1 text-companion symbols; their fonts exist as outlines only
  // in the full cm-super. microtype expands fonts, which a generated bitmap cannot do.
  const { r } = await buildSource(
    '\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\usepackage{textcomp}\n\\usepackage{microtype}\n\\begin{document}\n\\small \\textbullet{} \\texteuro{} \\textregistered\n\\end{document}\n',
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.log).not.toMatch(/mktexpk|\.\d+pk\b/);
});

test.each([
  ['ngerman', '', 'Gr\\"u\\ss{}e aus M\\"unchen'],
  ['french', '\\usepackage[T1]{fontenc}', "Voil\\`a un \\'et\\'e fran\\c{c}ais~!"],
  ['spanish', '\\usepackage[T1]{fontenc}', 'Ma\\~nana'],
  ['russian', '\\usepackage[T2A]{fontenc}\n\\usepackage[utf8]{inputenc}', 'Привет, мир'],
])('babel %s builds', async (lang, pre, body) => {
  const { r } = await buildSource(
    `\\documentclass{article}\n${pre}\n\\usepackage[${lang}]{babel}\n\\begin{document}\n${body}\n\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.log).not.toMatch(/mktexpk/);
});

test('a [ typed at the start of an item or a theorem body prints as text', async () => {
  const body =
    '\\begin{itemize}\n\\item {}[1] x\n\\end{itemize}\n\\begin{theorem}\n{}[0,1] or more.\n\\end{theorem}\n';
  const { r, out } = await buildSource(
    `\\documentclass{article}\n\\usepackage{amsthm}\n\\newtheorem{theorem}{Theorem}\n\\begin{document}\n${body}\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  const text = execFileSync('pdftotext', [join(out, r.pdf!), '-'], { encoding: 'utf8' });
  expect(text).toContain('[1] x');
  expect(text).toContain('[0,1] or more.');
});

test('what the footnote window accepts builds, and what it refuses would not', async () => {
  const paper = (body: string) =>
    `\\documentclass{article}\n\\usepackage{hyperref}\n\\begin{document}\n\\section{S}\\label{s}\n${body}\n\\begin{thebibliography}{1}\\bibitem{k} K.\\end{thebibliography}\n\\end{document}\n`;
  const good = [
    'See the appendix.',
    'Costs \\$5 and 100\\% of it, R\\&D, item \\#3, a\\_b.',
    'See \\url{https://example.org/a_b?x=1\\&y=2\\#top}.',
    'As in \\cite{k} and Section~\\ref{s}.',
    'With $x^2_i$ and \\(a_1\\) and \\emph{stress}.',
    'A line break \\\\ inside.',
  ];
  for (const t of good) expect(footnoteBody(t)).toEqual({ text: t });
  const { r } = await buildSource(
    paper(good.map((t, i) => `Word${i}\\footnote{${t}} and more.`).join('\n')),
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  // What the window refuses would stop the build if it were written as typed.
  for (const t of [
    '100% sure',
    'R & D',
    'a_b',
    'Item #3',
    'Costs $5',
    'Code \\verb|x_y| here',
    'See \\url{http://a.b/#x}',
  ]) {
    expect([t, 'problem' in footnoteBody(t)]).toEqual([t, true]);
    expect([t, (await buildSource(paper(`Word\\footnote{${t}} and more.`))).r.ok]).toEqual([
      t,
      false,
    ]);
  }
  // A footnote in a heading's title stops the build, which is why the tool refuses there.
  const heading = await buildSource(
    '\\documentclass{article}\n\\begin{document}\n\\section{Title\\footnote{A note.}}\nText.\n\\end{document}\n',
  );
  expect(heading.r.ok).toBe(false);
});

test('a list and a sentence pasted through the command path build and print as written', async () => {
  const r0 = replica('\\begin{itemize}\n\\item Run it.\n\\end{itemize}\n\nThen go.\n');
  const put = (at: number, latex: string) => {
    r0.select(at);
    const c = r0.bridge.fillCommand(r0.bridge.insertCommand(r0.state, '')!, latex);
    expect(r0.bridge.applyCommand(c)).toBe('applied');
    r0.check();
  };
  put(textblocks(r0)[1].start, 'so on\\ldots');
  put(textblocks(r0)[0].start, '[Optional] ');
  const { r, out } = await buildSource(
    `\\documentclass{article}\n\\begin{document}\n${r0.src}\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  const text = execFileSync('pdftotext', [join(out, r.pdf!), '-'], { encoding: 'utf8' });
  expect(text).toContain('[Optional] Run it.');
  expect(text).toContain('so on');
});

test('bold taken off after \noindent and a space typed after a macro build and print as shown', async () => {
  const rep = replica('\\noindent\\textbf{Setup.} We use \\sys. Done.\n');
  let t = textblocks(rep)[0];
  rep.select(t.start + 1, t.start + 7);
  expect(rep.bridge.applyCommand(rep.bridge.markCommand(rep.state, 'textbf')!)).toBe('applied');
  t = textblocks(rep)[0];
  expect(rep.dispatch(rep.state.tr.insertText(' today', t.start + 16))).toBe(true);
  rep.check();
  const { r, out } = await buildSource(
    `\\documentclass{article}\n\\newcommand{\\sys}{Sys}\n\\begin{document}\n${rep.src}\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  const text = execFileSync('pdftotext', [join(out, r.pdf!), '-'], { encoding: 'utf8' });
  expect(text).toContain('Setup.');
  expect(text).toContain('Sys today.');
});

test('a " typed in the visual view stays a quote under German babel', async () => {
  const rep = replica('Er sagte x und y.\n');
  const tb = textblocks(rep)[0];
  expect(rep.dispatch(rep.state.tr.insertText('"aber" ', tb.start + 9))).toBe(true);
  expect(rep.src).toContain('\\symbol{34}aber\\symbol{34}');
  const { r, out } = await buildSource(
    `\\documentclass{article}\n\\usepackage[ngerman]{babel}\n\\begin{document}\n${rep.src}\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  const text = execFileSync('pdftotext', [join(out, r.pdf!), '-'], { encoding: 'utf8' });
  expect(text).toContain('aber');
  expect(text).not.toContain('\u00e4ber');
});

test('a raw zero-width character in the source fails pdflatex with a plain message', async () => {
  const { r } = await buildSource(
    '\\documentclass{article}\n\\begin{document}\nfine\nab\u200bcd\n\\end{document}\n',
  );
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'main.tex',
    line: 4,
    message:
      'An invisible character (U+200B) is in the text here, and pdfLaTeX stops at it. Delete it: the source view shows it as a red dot.',
  });
});

// Packages that live in texlive-plain-generic, which texlive-latex-extra only recommends.
test.each([
  ['ulem', '\\usepackage[normalem]{ulem}', '\\sout{x}'],
  ['soul', '\\usepackage{soul}', '\\hl{x}'],
  ['changes', '\\usepackage{changes}', '\\added{x}'],
  ['datetime2', '\\usepackage{datetime2}', '\\today'],
])('%s builds', async (_name, pre, body) => {
  const { r, out } = await buildSource(
    `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

// Packages and fonts that live in texlive-fonts-extra.
test.each([
  ['inconsolata', '\\usepackage{inconsolata}', '\\texttt{x}'],
  ['bbm', '\\usepackage{bbm}', '$\\mathbbm{1}$'],
  ['dsfont', '\\usepackage{dsfont}', '$\\mathds{1}$'],
  ['newtxtext and newtxmath', '\\usepackage{newtxtext,newtxmath}', 'x $x^2$'],
  ['libertine', '\\usepackage{libertine}', 'x'],
  ['fontawesome5', '\\usepackage{fontawesome5}', '\\faGithub'],
  ['mathabx', '\\usepackage{mathabx}', '$x \\leq y$'],
  ['bbold', '\\usepackage{bbold}', '$\\mathbb{1}$'],
])('%s builds', async (_name, pre, body) => {
  const { r, out } = await buildSource(
    `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

// Packages that live in tex-gyre (only recommended by texlive-fonts-recommended) and texlive-humanities.
test.each([
  ['tgpagella', '\\usepackage[T1]{fontenc}\\usepackage{tgpagella}', 'x'],
  ['tgtermes', '\\usepackage[T1]{fontenc}\\usepackage{tgtermes}', 'x'],
  ['tgheros', '\\usepackage[T1]{fontenc}\\usepackage{tgheros}', '\\textsf{x}'],
  ['qtree', '\\usepackage{qtree}', '\\Tree [.S NP VP ]'],
  ['dramatist', '\\usepackage{dramatist}', 'x'],
  ['gb4e', '\\usepackage{gb4e}', '\\begin{exe}\\ex x\\end{exe}'],
])('%s builds', async (_name, pre, body) => {
  const { r, out } = await buildSource(
    `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`,
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

test.runIf(havePdfinfo)('tgtermes sets the text in TeX Gyre Termes', async () => {
  const { r, out } = await buildSource(
    '\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\usepackage{tgtermes}\n\\begin{document}\nx\n\\end{document}\n',
  );
  expect(r.ok).toBe(true);
  const fonts = execFileSync('pdffonts', [join(out, r.pdf!)], { encoding: 'utf8' });
  expect(fonts).toMatch(/TeXGyreTermes/);
});

test.runIf(havePdfinfo)('acmart sigconf sets text in Libertine, not Computer Modern', async () => {
  const { r, out } = await buildSource(
    '\\documentclass[sigconf,nonacm]{acmart}\n\\begin{document}\n\\title{T}\n\\maketitle\nSome text.\n\\end{document}\n',
  );
  expect(r.ok).toBe(true);
  const fonts = execFileSync('pdffonts', [join(out, r.pdf!)], { encoding: 'utf8' });
  expect(fonts).toMatch(/Libertine/i);
});

test('aastex631 builds', async () => {
  const { r, out } = await buildSource(
    '\\documentclass{aastex631}\n\\begin{document}\n\\title{T}\nx\n\\end{document}\n',
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
});

test('a glossaries paper with a root in a folder gets its glossary and acronyms', async () => {
  const { r, text } = await glossaryBuild(GLOSSARIES('acronym', GLOSSARY_ENTRIES));
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(text).toContain('a two-level quantum system');
  expect(text).toContain('nuclear magnetic resonance');
});

test('a nomencl paper gets its nomenclature', async () => {
  const { r, text } = await glossaryBuild(
    `\\documentclass{article}\n\\usepackage{nomencl}\n\\makenomenclature\n\\begin{document}\n$c$ \\nomenclature{$c$}{speed of light in vacuum}\n\\printnomenclature\n\\end{document}\n`,
  );
  expect(r.ok).toBe(true);
  expect(text).toContain('speed of light in vacuum');
});

test('glossaries with the numbers option gets the numbers glossary', async () => {
  const { r, text } = await glossaryBuild(
    GLOSSARIES(
      'numbers',
      `\\newglossaryentry{pi}{type=numbers,sort={3.14},name={3.14},description={ratio of a circle to its diameter}}
\\begin{document}\n\\glsadd{pi}\n\\printglossaries\n\\end{document}`,
    ),
  );
  expect(r.ok).toBe(true);
  expect(text).toContain('ratio of a circle to its diameter');
});

test('glossaries with xindy fails with the glossary diagnostic (xindy is not in the image)', async () => {
  const { r } = await glossaryBuild(GLOSSARIES('xindy', GLOSSARY_ENTRIES));
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    message: 'The glossary could not be made. The build log has the details.',
  });
});

test('shell escape is off', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'probes/shell-escape.tex'), join(project, 'main.tex'));
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  expect(r.log).toMatch(/runsystem\(touch pwned\.txt\)\.\.\.disabled/);
});

test('a project latexmkrc is never run', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'article-basic'), project, { recursive: true });
  writeFileSync(
    join(project, 'latexmkrc'),
    'system("touch /work/pwned.txt"); die "rc was read";\n',
  );
  writeFileSync(join(project, '.latexmkrc'), 'die "rc was read";\n');
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
});

test('a file rewritten in the same second, to the same size, is still seen as changed', async () => {
  // The paper writes 0 to its .aux on the first run and 1 on every run after, and prints what it
  // read: a build that stops once the .aux is the same as the run before prints [1], after three
  // runs. After each TeX run, a hook (this test's own) sets the .aux's time to the same second,
  // a tenth of a second later each run, as two fast runs in a row would leave it. latexmk's own
  // whole-second times then see the same time and size after the second run and stop there,
  // printing [0], the run before's value; LATEXMK_HIRES sees the later time and runs again.
  const tex = String.raw`\documentclass{article}
\providecommand*\pwseen{}
\begin{document}
\makeatletter
\ifx\pwseen\@empty\def\pwnext{0}\else\def\pwnext{1}\fi
\immediate\write\@auxout{\string\gdef\string\pwseen{\pwnext}}
\makeatother
Seen: [\pwseen].
\end{document}
`;
  const SAME_SECOND = String.raw`our $pw_n=0;sub pw_same{$pw_n++;my $t=1000000000+$pw_n/10;Time::HiRes::utime($t,$t,qq($aux_dir1$root_filename.aux));}add_hook(q(after_xlatex),q(pw_same));`;
  const build = async (hires: boolean) => {
    const work = tmp();
    try {
      writeFileSync(join(work, 'main.tex'), tex);
      const run = await sandbox(work, [
        ...['latexmk', '-norc', '-cd', '-pdf', '-no-shell-escape', '-interaction=nonstopmode'],
        ...['-e', LATEXMK_RULES, ...(hires ? ['-e', LATEXMK_HIRES] : []), '-e', SAME_SECOND],
        './main.tex',
      ]);
      expect(run.code).toBe(0);
      const passes = run.output.match(/^Latexmk: applying rule 'pdflatex'/gm)?.length;
      const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = getDocument({ data: new Uint8Array(readFileSync(join(work, 'main.pdf'))) });
      const doc = await task.promise;
      const text = (await (await doc.getPage(1)).getTextContent()).items
        .map((item) => ('str' in item ? item.str : ''))
        .join('');
      await task.destroy();
      return { passes, seen: /Seen: \[(\d*)\]/.exec(text)?.[1] };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  };
  // What latexmk does on its own: the third run is missed, and the PDF is a run behind.
  expect(await build(false)).toEqual({ passes: 2, seen: '0' });
  expect(await build(true)).toEqual({ passes: 3, seen: '1' });
});

test('the sandbox has no network, a read-only root and no way to gain privileges', async () => {
  const work = tmp();
  const dial =
    'use IO::Socket::INET; exit(IO::Socket::INET->new(PeerAddr => "1.1.1.1:80", Timeout => 3) ? 0 : 7)';
  expect((await sandbox(work, ['perl', '-e', dial])).code).toBe(7);
  expect((await sandbox(work, ['sh', '-c', 'touch /etc/pwned || touch /usr/pwned'])).code).not.toBe(
    0,
  );
  expect((await sandbox(work, ['sh', '-c', 'test "$(id -u)" != 0 && touch /work/ok'])).code).toBe(
    0,
  );
});

test('a build reads no absolute path outside the project and no /proc, but reads ../', async () => {
  const work = tmp();
  for (const path of ['/etc/passwd', '/proc/self/environ'])
    expect((await sandbox(work, ['cat', path])).code, path).not.toBe(0);
  for (const path of ['/etc/passwd', '/proc/self/environ']) {
    const project = tmp();
    writeFileSync(
      join(project, 'main.tex'),
      `\\documentclass{article}\\usepackage{verbatim}\\begin{document}\\verbatiminput{${path}}\\end{document}\n`,
    );
    const out = tmp();
    const r = await compile(project, 'main.tex', out);
    expect(r.ok, path).toBe(false);
    expect(r.log).not.toMatch(/root:x:0|TEXMFVAR=/);
    if (r.pdf)
      expect(execFileSync('pdftotext', [join(out, r.pdf), '-'], { encoding: 'utf8' })).not.toMatch(
        /root:x:0|TEXMFVAR=/,
      );
  }
  // A root file in a folder still reads ../ inside the project, and a normal build is unchanged.
  const r = await compile(inFolder(), 'paper/main.tex', tmp());
  expect(r.ok).toBe(true);
  expect(r.log).toMatch(/\(\.\.\/shared\/macros\.tex\)/);
  expect((await compile(join(FIXTURES, 'article-basic'), 'main.tex', tmp())).ok).toBe(true);
});

test('a runaway build is stopped', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\\begin{document}\\loop\\iftrue\\repeat\\end{document}\n',
  );
  const r = await compile(project, 'main.tex', tmp(), 5);
  expect(r.ok).toBe(false);
  expect(r.timedOut).toBe(true);
});

test('errors are reported with file and line', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'ieee-multifile'), project, { recursive: true });
  const intro = join(project, 'sections/intro.tex');
  writeFileSync(
    intro,
    readFileSync(intro, 'utf8').replace('Reviewers then', '\\nosuchmacro Reviewers then'),
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'sections/intro.tex',
    line: 8,
    message: 'Undefined control sequence. LaTeX does not know \\nosuchmacro.',
  });
});

test('an unclosed brace in an \\input-ed file is blamed on that file, not the root', async () => {
  const project = tmp();
  mkdirSync(join(project, 'sections'));
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello.\n\n\\input{sections/method}\n\\end{document}\n',
  );
  writeFileSync(
    join(project, 'sections/method.tex'),
    'Some words.\n\nMore words.\n\nA \\textbf{never closed\n\nText after.\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  const d = r.diagnostics.find((x) => x.message.startsWith('File ended while scanning'));
  expect(d).toMatchObject({ severity: 'error', file: 'sections/method.tex' });
});

test('an environment left open in an \\input-ed file is blamed on that file and its line', async () => {
  const project = tmp();
  mkdirSync(join(project, 'sections'));
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello.\n\n\\input{sections/method}\n\\end{document}\n',
  );
  writeFileSync(
    join(project, 'sections/method.tex'),
    'Some words.\n\n\\begin{itemize}\n\\item a\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'sections/method.tex',
    line: 3,
    message: expect.stringMatching(/never closed/),
  });
});

test('a group left open builds, with a warning on the line that opened it', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello {\\bfseries world.\n\nMore text.\n\\end{document}\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  const open = r.diagnostics.filter((d) => d.message.startsWith('Never closed'));
  expect(open).toEqual([
    {
      severity: 'warning',
      file: 'main.tex',
      line: 3,
      message: expect.stringMatching(/^Never closed: the \{ opened on line 3 has no \}\./),
    },
  ]);
});

test('a conditional a style file leaves open is not held against the paper', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'venue.sty'),
    // The faulty line is the style's line 5, and its line 3 opens nothing; TeX reports the kernel's \ifx at the main file's line 3.
    '\\ProvidesPackage{venue}\n% A venue style.\n\\def\\venue{x}\n\\newif\\ifvenuefinal\n\\ifvenuefinal\\else\\pagenumbering{arabic}\n',
  );
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\usepackage{venue}\n\n\\begin{document}\nHello.\n\\end{document}\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  expect(r.diagnostics.filter((d) => d.message.startsWith('Never closed'))).toEqual([]);
});

test('a group left open in a file read in is placed in that file', async () => {
  const project = tmp();
  mkdirSync(join(project, 'sections'));
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\n\n\\input{sections/body}\n\\end{document}\n',
  );
  writeFileSync(join(project, 'sections/body.tex'), 'Intro.\n\nHello {\\bfseries world.\n');
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  const open = r.diagnostics.filter((d) => d.message.startsWith('Never closed'));
  expect(open).toEqual([
    {
      severity: 'warning',
      file: 'sections/body.tex',
      line: 3,
      message: expect.stringMatching(/^Never closed: the \{ opened on line 3 has no \}\./),
    },
  ]);
  expect(open[0].message).not.toContain('in the main file');
});

test('a brace left open in the root file names no line it does not have', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello\\footnote{a note\n\nMore text.\n\\end{document}\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics.map((d) => d.message).join('\n')).not.toMatch(/undefined line/);
  expect(r.diagnostics.some((d) => d.message.includes('The paper ends without'))).toBe(false);
  expect(r.diagnostics).toContainEqual(
    expect.objectContaining({ severity: 'error', file: 'main.tex' }),
  );
});

test('a paper that uses includegraphics without graphicx is told to add the package', async () => {
  const project = tmp();
  writeFileSync(
    join(project, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello.\n\n\\includegraphics{x}\n\\end{document}\n',
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'main.tex',
    line: 5,
    message:
      'Undefined control sequence. LaTeX does not know \\includegraphics: the paper does not load the graphicx package. Add \\usepackage{graphicx} before \\begin{document}.',
  });
});

test('a .bib with a missing comma fails the build and names the .bib and its line', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'ieee-multifile'), project, { recursive: true });
  const bib = join(project, 'refs.bib');
  writeFileSync(
    bib,
    readFileSync(bib, 'utf8').replace(
      'author    = {Donald E. Knuth},',
      'author    = {Donald E. Knuth}',
    ),
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual(
    expect.objectContaining({ severity: 'error', file: 'refs.bib', line: 3 }),
  );
});

test('a .bib that biber cannot read fails the build and names the .bib and its line', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'real-biblatex-subfiles'), project, { recursive: true });
  const bib = join(project, 'refs.bib');
  writeFileSync(
    bib,
    readFileSync(bib, 'utf8').replace(
      'title     = {Water and the Protected Crop},',
      'title     = {Water and the Protected Crop}',
    ),
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  // The line is the .bib's own: biber's copy of it has the same lines.
  expect(r.diagnostics).toContainEqual(
    expect.objectContaining({ severity: 'error', file: 'refs.bib', line: 12 }),
  );
  expect(r.diagnostics.map((d) => d.message)).not.toContain(
    'The bibliography could not be made. The build log has the details.',
  );
});

test("a comma before and in a .bib fails the build at that reference's author line", async () => {
  const project = tmp();
  const files = BIB_PAPER(
    'a,b,c',
    '\\bibliographystyle{plain}\n\\bibliography{refs}\n',
    REFS_COMMA_END,
  );
  for (const [name, text] of Object.entries(files)) writeFileSync(join(project, name), text);
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  expect(r.diagnostics).toContainEqual({
    severity: 'error',
    file: 'refs.bib',
    line: 4,
    message:
      'In the reference b, name 2 of the author field ends with a comma. Put only "and" between names, with no comma before it.',
  });
  expect(r.diagnostics.map((d) => d.message)).not.toContain(GENERIC_BIB);
});

test("two \\bibliography commands are said in the paper's terms", async () => {
  const project = tmp();
  const files = BIB_PAPER(
    'a,b,c',
    '\\bibliographystyle{plain}\n\\bibliography{refs}\n\\bibliography{refs}\n',
    REFS_COMMA_END.replace('Di Wu, and', 'Di Wu and'),
  );
  for (const [name, text] of Object.entries(files)) writeFileSync(join(project, name), text);
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  const messages = r.diagnostics.map((d) => d.message);
  expect(messages).toContain(
    'The paper has more than one \\bibliography{\u2026}, and BibTeX reads only one. Name every .bib file in one \\bibliography, with commas between them.',
  );
  expect(messages).not.toContain(GENERIC_BIB);
});

test('a bare & in a .bib title is not reported in the .bbl', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'ieee-multifile'), project, { recursive: true });
  const bib = join(project, 'refs.bib');
  writeFileSync(
    bib,
    readFileSync(bib, 'utf8').replace('title     = {The {\\TeX}book}', 'title     = {Tom & jerry}'),
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(false);
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  expect(errors.length).toBeGreaterThan(0);
  expect(errors.map((d) => d.file ?? '')).not.toContain('main.bbl');
  // The error is in the .bib, at the title's line, and names the reference and the field.
  expect(errors).toContainEqual(
    expect.objectContaining({
      file: 'refs.bib',
      line: 3,
      message: expect.stringMatching(/knuth1984.*title.*bare &/),
    }),
  );
});

test('a warning is reported with the file it is in, not only the line', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'ieee-multifile'), project, { recursive: true });
  const intro = join(project, 'sections/intro.tex');
  const before = readFileSync(intro, 'utf8');
  writeFileSync(intro, `${before}\nSee Section~\\ref{sec:nowhere}.\n`);
  const r = await compile(project, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  expect(r.diagnostics).toContainEqual({
    severity: 'warning',
    file: 'sections/intro.tex',
    line: before.split('\n').length + 1,
    message: "Reference `sec:nowhere' on page 1 undefined",
  });
});

/** ieee-multifile with its root in paper/, and its macros in shared/ beside it. */

test('a paper whose root is in a folder builds, with the paths of the project', async () => {
  const project = inFolder();
  const out = tmp();
  const ok = await compile(project, 'paper/main.tex', out);
  expect(ok.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(ok.ok).toBe(true);
  expect(readFileSync(join(out, ok.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
  const sync = parseSyncTeX(texText(gunzipSync(readFileSync(join(out, ok.synctex!)))));
  expect(sync.inputs).toContain('paper/sections/intro.tex');
  expect(sync.inputs).toContain('shared/macros.tex');
  expect(toPdf(sync, 'paper/sections/intro.tex', 8)).toMatchObject({ page: 1 });

  const intro = join(project, 'paper/sections/intro.tex');
  writeFileSync(
    intro,
    readFileSync(intro, 'utf8').replace('Reviewers then', '\\nosuchmacro Reviewers then'),
  );
  const bad = await compile(project, 'paper/main.tex', tmp());
  expect(bad.ok).toBe(false);
  expect(bad.diagnostics).toContainEqual({
    severity: 'error',
    file: 'paper/sections/intro.tex',
    line: 8,
    message: 'Undefined control sequence. LaTeX does not know \\nosuchmacro.',
  });
});

test('paths outside the project are refused', async () => {
  await expect(compile(tmp(), '../main.tex', tmp())).rejects.toThrow();
});

test.each(['article-basic', 'ieee-multifile', 'ams-multifile'])(
  '%s still compiles after 150 generated visual edits',
  async (name) => {
    const project = tmp();
    cpSync(join(FIXTURES, name), project, { recursive: true });
    const local = (p: string) => p.slice(name.length + 1);
    const all = Object.keys(fixtures).filter((p) => p.startsWith(name + '/'));
    const texts = Object.fromEntries(all.map((p) => [local(p), fixtures[p]]));
    const root = findRoot(texts)!;
    expect(root).toBe('main.tex');
    // Files of definitions are source-only: the visual editor never writes to them.
    const { preamble } = includeGraph(texts, root);
    const files = all.filter((p) => !preamble.includes(local(p)));
    const r = rng(7);
    let accepted = 0;
    for (const path of files) {
      const rep = replica(fixtures[path]);
      for (let i = 0; i < Math.ceil(150 / files.length); i++)
        if (visualOp(r, rep)?.accepted) accepted++;
      const to = join(project, local(path));
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, encodeFile(rep.src, { eol: 'lf', bom: false }));
    }
    expect(accepted).toBeGreaterThan(60);
    const out = tmp();
    const result = await compile(project, 'main.tex', out);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(result.ok).toBe(true);
    if (havePdfinfo) expect(pages(join(out, result.pdf!))).toBeGreaterThan(0);
  },
);

// A new paper before its first \\cite, or a draft whose citations were all deleted.
test('a paper with \\bibliography that cites nothing builds, with a warning', async () => {
  const project = tmp();
  cpSync(join(FIXTURES, 'article-basic'), project, { recursive: true });
  writeFileSync(
    join(project, 'main.tex'),
    [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\section{One}\\label{s:one}',
      'See Section~\\ref{s:two}.',
      '\\section{Two}\\label{s:two}',
      '\\bibliographystyle{plain}',
      '\\bibliography{refs}',
      '\\end{document}',
      '',
    ].join('\n'),
  );
  const r = await compile(project, 'main.tex', tmp());
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.diagnostics).toContainEqual({
    severity: 'warning',
    message:
      'Bibliography empty: the paper cites nothing, so its reference list has no entries. Cite a reference, or list them all with \\nocite{*}.',
  });
  // The build went on after BibTeX: the cross-references are resolved.
  expect(r.labels).toEqual({
    's:one': { number: '1', page: '1' },
    's:two': { number: '2', page: '1' },
  });
  expect(r.diagnostics.filter((d) => /undefined/i.test(d.message))).toEqual([]);
});

// The `import` package: a file read through \import reads its own \subimport, \input and
// pictures from the import folder first, as TeX does.
test('\\import then \\subimport, \\input and a picture resolve from the import folder', async () => {
  const files: Record<string, string> = {
    'main.tex':
      '\\documentclass{article}\n\\usepackage{import}\n\\usepackage{graphicx}\n\\begin{document}\n\\import{sections/}{intro}\n\\end{document}\n',
    'sections/intro.tex':
      'Intro words. \\subimport{figs/}{plot}\n\\input{detail}\n\\input{rootonly}\n\\includegraphics[width=1cm]{pic}\n',
    'sections/figs/plot.tex': 'Nestedplottext.\n',
    'sections/detail.tex': 'Detailtext.\n',
    // The import folder is tried first; the folder TeX started in is the fallback.
    'detail.tex': 'Rootdetailtext.\n',
    'rootonly.tex': 'Rootonlytext.\n',
  };
  const project = tmp();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), text);
  }
  // A one-page PDF to use as the picture, made by TeX itself.
  const pic = tmp();
  writeFileSync(
    join(pic, 'main.tex'),
    '\\documentclass{article}\\begin{document}x\\end{document}\n',
  );
  const made = await compile(pic, 'main.tex', pic);
  expect(made.ok).toBe(true);
  copyFileSync(join(pic, made.pdf!), join(project, 'sections/pic.pdf'));

  const out = tmp();
  const r = await compile(project, 'main.tex', out);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  if (havePdfinfo) {
    const text = execFileSync('pdftotext', [join(out, r.pdf!), '-'], { encoding: 'utf8' });
    expect(text).toContain('Nestedplottext');
    expect(text).toContain('Detailtext');
    expect(text).not.toContain('Rootdetailtext');
    expect(text).toContain('Rootonlytext');
  }

  const g = includeGraph(files, 'main.tex', [...Object.keys(files), 'sections/pic.pdf']);
  expect(g.missing).toEqual([]);
  expect(g.order).toContain('sections/figs/plot.tex');
});

test.each(['bibtex', 'biber'] as const)(
  'a %s paper with an abbreviation nothing defines builds, and says so once',
  async (engine) => {
    const r = await compile(abbrPaper(engine), 'main.tex', tmp(), 120);
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message))).toEqual([
      {
        severity: 'warning',
        file: 'refs.bib',
        line: 4,
        message:
          'Abbreviation not defined: "cvpr" is used in refs.bib but no @string defines it; the reference is printed without that field.',
      },
    ]);
  },
  180_000,
);

test.each(['bibtex', 'biber'] as const)(
  'a %s paper whose abbreviation is defined in a second .bib has no such warning',
  async (engine) => {
    const r = await compile(abbrPaper(engine, 'second'), 'main.tex', tmp(), 120);
    expect(r.ok).toBe(true);
    expect(r.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message))).toEqual([]);
  },
  180_000,
);

test.each(['bibtex', 'biber'] as const)(
  'a bare _ in a %s .bib title is one error at its .bib line, not at the end of the paper',
  async (engine) => {
    const project = abbrPaper(engine);
    writeFileSync(
      join(project, 'refs.bib'),
      '@article{he16,\n  author = {He, K.},\n  title = {A study of max_pool layers},\n  journal = {J},\n  year = {2016}\n}\n',
    );
    const r = await compile(project, 'main.tex', tmp(), 120);
    expect(r.ok).toBe(false);
    const errors = r.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toEqual([
      expect.objectContaining({
        file: 'refs.bib',
        line: 3,
        message: expect.stringMatching(/he16.*title.*bare _/),
      }),
    ]);
  },
  180_000,
);

test('an error in the file that holds the \\documentclass is reported against that file', async () => {
  const r = await compile(
    splitProject('\\documentclass{article}\n\\nosuchcommandxyz\n'),
    'main.tex',
    tmp(),
    120,
  );
  expect(r.ok).toBe(false);
  expect(r.diagnostics.some((d) => d.severity === 'error' && d.file === 'setup.tex')).toBe(true);
});

test('a paper whose root is .ltx builds, with SyncTeX that maps back to it', async () => {
  const dir = tmp();
  writeFileSync(
    join(dir, 'main.ltx'),
    '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n',
  );
  const out = tmp();
  const r = await compile(dir, 'main.ltx', out);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(r.ok).toBe(true);
  expect(readFileSync(join(out, r.pdf!)).subarray(0, 5).toString()).toBe('%PDF-');
  expect(existsSync(join(out, r.synctex!))).toBe(true);
  expect(texText(gunzipSync(readFileSync(join(out, r.synctex!))))).toContain('main.ltx');
});

test('headings with maths and tiny fonts are one warning each', async () => {
  const dir = tmp();
  writeFileSync(
    join(dir, 'main.tex'),
    [
      '\\documentclass{article}',
      '\\usepackage{hyperref}',
      '\\begin{document}',
      '\\section{Bound $-D_{KL}(q_\\phi \\| p_\\theta)$}',
      '{\\fontsize{3.8}{4}\\selectfont x}',
      '\\end{document}',
      '',
    ].join('\n'),
  );
  const r = await compile(dir, 'main.tex', tmp());
  expect(r.ok).toBe(true);
  const said = r.diagnostics.filter((d) => d.severity === 'warning');
  const marks = said.filter((d) => /^PDF bookmark: /.test(d.message));
  expect(marks).toHaveLength(1);
  expect(marks[0]).toMatchObject({ file: 'main.tex', line: 4 });
  expect(said.filter((d) => /^Font sizes not available: /.test(d.message))).toHaveLength(1);
  expect(said.filter((d) => /Token not allowed|Font shape/.test(d.message))).toEqual([]);
});
