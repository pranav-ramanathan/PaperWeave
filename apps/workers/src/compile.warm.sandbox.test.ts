// Needs Docker and the TeX image (docker build -t paperweave-tex infra/tex). Run: pnpm test:sandbox
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { FIXTURES } from '../../../packages/latex/src/testutil.ts';
import { compile } from './compile.ts';
import { tmp, abbrPaper } from './compile.testkit.ts';

// Warm builds: a paper's last good build leaves what it made, and the next build starts from it.
// Every one of these is "the same as a build from nothing": PDF, SyncTeX, diagnostics, labels, log.
// The folders they make are under the system's temporary folder and are removed when the file ends.
const scratch: string[] = [];

afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

const wtmp = () => {
  const d = tmp();
  scratch.push(d);
  return d;
};

const wpaper = (files: Record<string, string>) => {
  const dir = wtmp();
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

const fixturePaper = (name: string) => {
  const dir = wtmp();
  cpSync(join(FIXTURES, name), dir, { recursive: true });
  return dir;
};

const doc = (body: string, head = '') =>
  `\\documentclass{article}\n${head}\\begin{document}\n${body}\n\\end{document}\n`;

// Forty days apart, so a date carried over from an earlier build would show.
const at = (n: number) => 1_700_000_000 + n * 3_456_000;

type Built = Awaited<ReturnType<typeof compile>> & { out: string };

const built = async (
  project: string,
  n: number,
  warm?: string,
  compiler: 'pdflatex' | 'xelatex' | 'lualatex' = 'pdflatex',
  root = 'main.tex',
): Promise<Built> => {
  const out = wtmp();
  const r = await compile(project, root, out, 120, compiler, at(n), warm);
  return { ...r, out };
};

const same = (a: Built, b: Built) => {
  expect(a.ok).toBe(b.ok);
  expect(a.diagnostics).toEqual(b.diagnostics);
  expect(a.labels).toEqual(b.labels);
  expect(a.log).toBe(b.log);
  if (b.pdf) {
    expect(a.pdf).toBeDefined();
    expect(readFileSync(join(a.out, a.pdf!)).equals(readFileSync(join(b.out, b.pdf)))).toBe(true);
    expect(
      gunzipSync(readFileSync(join(a.out, a.synctex!))).equals(
        gunzipSync(readFileSync(join(b.out, b.synctex!))),
      ),
    ).toBe(true);
  } else expect(a.pdf).toBeUndefined();
};

// The warm build of `project` as the n-th, and the build from nothing of the same text and date.
const both = async (
  project: string,
  n: number,
  warm: string,
  compiler: 'pdflatex' | 'xelatex' | 'lualatex' = 'pdflatex',
) => {
  const w = await built(project, n, warm, compiler);
  same(w, await built(project, n, undefined, compiler));
  return w;
};

const WARM_TIME = 600_000;

test.each(['article-basic', 'ams-multifile', 'real-xelatex'])(
  '%s: the build after an edit runs TeX once and is the build from nothing',
  async (name) => {
    const project = fixturePaper(name);
    const compiler = name === 'real-xelatex' ? 'xelatex' : 'pdflatex';
    const warm = wtmp();
    const first = await built(project, 1, warm, compiler);
    expect(first.ok).toBe(true);
    expect(first.warmed).toBe(false);
    const main = readFileSync(join(project, 'main.tex'), 'utf8');
    const i = main.lastIndexOf('\\end{document}');
    writeFileSync(join(project, 'main.tex'), main.slice(0, i) + 'word\n' + main.slice(i));
    const second = await both(project, 2, warm, compiler);
    expect(second.ok).toBe(true);
    expect(second.warmed).toBe(true);
    expect(second.passes).toBe(1);
  },
  WARM_TIME,
);

// luaotfload's font-name index comes from the image, not made again in the build's fresh /tmp,
// and the font caches it writes there are not sources: DejaVu Serif's are not in the image, so
// the first run writes them, and latexmk used to run TeX again for that, warm or cold.
test(
  'lualatex: a fontspec paper finds the image font index, and the build after an edit runs TeX once',
  async () => {
    const project = tmp();
    const main = (word: string) =>
      `\\documentclass{article}\n\\usepackage{fontspec}\n\\setmainfont{DejaVu Serif}\n\\begin{document}\n${word} \\textbf{bold} \\textit{italic}.\n\\end{document}\n`;
    writeFileSync(join(project, 'main.tex'), main('Stationary'));
    const warm = wtmp();
    const first = await compile(project, 'main.tex', tmp(), 120, 'lualatex', undefined, warm);
    expect(first.ok).toBe(true);
    expect(first.log).not.toMatch(/Font names database not found/);
    expect(first.log).toMatch(/Font names database loaded/);
    writeFileSync(join(project, 'main.tex'), main('Stationarx'));
    const second = await compile(project, 'main.tex', tmp(), 120, 'lualatex', undefined, warm);
    expect(second.ok).toBe(true);
    expect(second.warmed).toBe(true);
    expect(second.passes).toBe(1);
  },
  WARM_TIME,
);

test(
  'a section with a label added, then taken out, is each time the build from nothing',
  async () => {
    const project = wpaper({
      'main.tex': doc('\\section{One}\\label{s:one}\nText, see \\ref{s:one}.'),
    });
    const warm = wtmp();
    await built(project, 1, warm);
    writeFileSync(
      join(project, 'main.tex'),
      doc(
        '\\section{One}\\label{s:one}\nText, see \\ref{s:one} and \\ref{s:two}.\n\\section{Two}\\label{s:two}\nMore.',
      ),
    );
    const added = await both(project, 2, warm);
    expect(added.warmed).toBe(true);
    expect(Object.keys(added.labels!).sort()).toEqual(['s:one', 's:two']);
    writeFileSync(
      join(project, 'main.tex'),
      doc('\\section{One}\\label{s:one}\nText, see \\ref{s:one}.'),
    );
    const removed = await both(project, 3, warm);
    expect(removed.warmed).toBe(true);
    expect(Object.keys(removed.labels!)).toEqual(['s:one']);
  },
  WARM_TIME,
);

test.each(['bibtex', 'biber'] as const)(
  'what %s warned of is still said by a build that did not run it',
  async (engine) => {
    const project = abbrPaper(engine);
    scratch.push(project);
    const warm = wtmp();
    const abbr = (b: Built) =>
      b.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message));
    const first = await built(project, 1, warm);
    expect(abbr(first)).toHaveLength(1);
    const main = readFileSync(join(project, 'main.tex'), 'utf8');
    writeFileSync(join(project, 'main.tex'), main.replace('Cite', 'Now cite'));
    const second = await both(project, 2, warm);
    expect(second.warmed).toBe(true);
    expect(second.passes).toBe(1);
    expect(abbr(second)).toEqual(abbr(first));
    writeFileSync(
      join(project, 'refs.bib'),
      '@article{he16,\n  author = {He, K.},\n  title = {Deep},\n  journal = {CVPR},\n  year = {2016}\n}\n',
    );
    const third = await both(project, 3, warm);
    expect(abbr(third)).toEqual([]);
  },
  WARM_TIME,
);

test(
  'a .bib taken out of the paper is not answered from the .bbl it left',
  async () => {
    const project = wpaper({
      'main.tex': doc('Cite \\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{refs}'),
      'refs.bib':
        '@article{k,\n  author = {A, B.},\n  title = {T},\n  journal = {J},\n  year = {2001}\n}\n',
    });
    const warm = wtmp();
    await built(project, 1, warm);
    unlinkSync(join(project, 'refs.bib'));
    const second = await both(project, 2, warm);
    expect(second.warmed).toBe(false);
    expect(
      second.diagnostics.filter((d) => /^Bibliography not made: /.test(d.message)),
    ).toHaveLength(1);
  },
  WARM_TIME,
);

test(
  "a paper that drops its bibliography drops BibTeX's warnings with it",
  async () => {
    const project = abbrPaper('bibtex');
    scratch.push(project);
    const warm = wtmp();
    const first = await built(project, 1, warm);
    expect(
      first.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message)),
    ).toHaveLength(1);
    writeFileSync(join(project, 'main.tex'), doc('Nothing is cited now.'));
    const second = await both(project, 2, warm);
    expect(second.warmed).toBe(true);
    expect(second.diagnostics.filter((d) => /^Abbreviation not defined: /.test(d.message))).toEqual(
      [],
    );
  },
  WARM_TIME,
);

test(
  'a chapter no longer included leaves no labels behind',
  async () => {
    const project = wpaper({
      'main.tex': doc('\\include{a}\n\\include{b}'),
      'a.tex': '\\section{A}\\label{la}\nText.\n',
      'b.tex': '\\section{B}\\label{lb}\nText.\n',
    });
    const warm = wtmp();
    const first = await built(project, 1, warm);
    expect(Object.keys(first.labels!).sort()).toEqual(['la', 'lb']);
    writeFileSync(join(project, 'main.tex'), doc('\\include{a}'));
    const second = await both(project, 2, warm);
    expect(second.warmed).toBe(true);
    expect(second.labels).not.toHaveProperty('lb');
    expect(second.labels).toHaveProperty('la');
  },
  WARM_TIME,
);

test(
  "a paper's own .bbl replaced is the one read",
  async () => {
    const bbl = (text: string) =>
      `\\begin{thebibliography}{1}\n\\bibitem{k} ${text}\n\\end{thebibliography}\n`;
    const project = wpaper({
      'main.tex': doc('Cite \\cite{k}.\n\\input{main.bbl}'),
      'main.bbl': bbl('First entry text.'),
    });
    const warm = wtmp();
    await built(project, 1, warm);
    writeFileSync(join(project, 'main.bbl'), bbl('A quite different entry text.'));
    expect((await both(project, 2, warm)).warmed).toBe(true);
  },
  WARM_TIME,
);

test(
  "an edit to a file TeX does not read still gets the build's own date",
  async () => {
    const project = wpaper({ 'main.tex': doc('Made \\today.'), 'spare.tex': 'one\n' });
    const warm = wtmp();
    await built(project, 1, warm);
    writeFileSync(join(project, 'spare.tex'), 'two\n');
    const second = await both(project, 2, warm);
    expect(second.passes).toBeGreaterThanOrEqual(1);
  },
  WARM_TIME,
);

test(
  'an error in the paper is reported as by a build from nothing, and the mended paper builds in one run',
  async () => {
    const good = doc('Fine.');
    const project = wpaper({ 'main.tex': good });
    const warm = wtmp();
    await built(project, 1, warm);
    writeFileSync(join(project, 'main.tex'), doc('Fine.\n\\nosuchcommandpw'));
    const bad = await both(project, 2, warm);
    expect(bad.ok).toBe(false);
    expect(bad.warmed).toBe(false);
    writeFileSync(join(project, 'main.tex'), doc('Fine again.'));
    const mended = await both(project, 3, warm);
    expect(mended.ok).toBe(true);
    expect(mended.warmed).toBe(true);
    expect(mended.passes).toBe(1);
  },
  WARM_TIME,
);

test(
  'something broken among the kept files is not held against the paper',
  async () => {
    const project = wpaper({ 'main.tex': doc('Fine.') });
    const warm = wtmp();
    await built(project, 1, warm);
    writeFileSync(join(warm, 'made', 'main.aux'), '\\relax\n\\nosuchcommandinaux\n');
    const second = await built(project, 2, warm);
    expect(second.ok).toBe(true);
    expect(second.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(second.warmed).toBe(false);
    const third = await built(project, 3, warm);
    expect(third.warmed).toBe(true);
  },
  WARM_TIME,
);

test(
  'a changed compiler starts from nothing',
  async () => {
    const project = wpaper({ 'main.tex': doc('Fine.') });
    const warm = wtmp();
    await built(project, 1, warm, 'pdflatex');
    const second = await both(project, 2, warm, 'xelatex');
    expect(second.warmed).toBe(false);
    const third = await both(project, 3, warm, 'xelatex');
    expect(third.warmed).toBe(true);
  },
  WARM_TIME,
);

test(
  "nothing of the paper's own, and no PDF, is among what is kept",
  async () => {
    const project = fixturePaper('ieee-multifile');
    const warm = wtmp();
    const r = await built(project, 1, warm);
    expect(r.ok).toBe(true);
    const kept: string[] = [];
    const walk = (rel: string) => {
      for (const e of readdirSync(join(warm, 'made', rel), { withFileTypes: true })) {
        const p = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(p);
        else kept.push(p);
      }
    };
    walk('');
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.filter((p) => existsSync(join(FIXTURES, 'ieee-multifile', p)))).toEqual([]);
    expect(kept.filter((p) => /\.(pdf|xdv|synctex\.gz)$/.test(p))).toEqual([]);
  },
  WARM_TIME,
);

test(
  'the files a build read are its own TeX run: a warm build does not keep the last one in the .fls',
  async () => {
    const project = wpaper({
      'main.tex': doc('Start. \\input{extra}'),
      'extra.tex': 'Extratext.\n',
      'other.tex': 'Unread.\n',
    });
    const warm = wtmp();
    const first = await built(project, 1, warm);
    expect(first.read).toEqual(expect.arrayContaining(['main.tex', 'extra.tex']));
    expect(first.read).not.toContain('other.tex');
    // The .fls is among what is kept for the next build.
    expect(existsSync(join(warm, 'made', 'main.fls'))).toBe(true);
    writeFileSync(join(project, 'main.tex'), doc('Start.'));
    const second = await built(project, 2, warm);
    expect(second.warmed).toBe(true);
    expect(second.passes).toBeGreaterThan(0);
    expect(second.read).toContain('main.tex');
    expect(second.read).not.toContain('extra.tex');
    expect(second.read).toEqual((await built(project, 2)).read);
  },
  WARM_TIME,
);

// The .bbl a build ends with, for a venue that runs neither BibTeX nor Biber.
const REFS =
  '@article{k,\n  author = {Author, Ann},\n  title = {Weaving},\n  journal = {J},\n  year = {2001}\n}\n';

const bblOf = (r: Awaited<ReturnType<typeof compile>>, out: string) =>
  r.bbl === undefined ? undefined : readFileSync(join(out, r.bbl), 'utf8');

test('a BibTeX paper gives its .bbl, with the \\bibitem of what it cites', async () => {
  const project = wpaper({
    'main.tex': doc('Cite \\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{refs}'),
    'refs.bib': REFS,
  });
  const out = wtmp();
  const r = await compile(project, 'main.tex', out, 120);
  expect(r.ok).toBe(true);
  expect(bblOf(r, out)).toMatch(/\\bibitem\{k\}/);
  expect(r.read).toContain('main.bbl');
}, 180_000);

test('a Biber paper gives its .bbl, with the biblatex format header', async () => {
  const project = wpaper({
    'main.tex': doc(
      'Cite \\cite{k}.\n\\printbibliography',
      '\\usepackage[backend=biber]{biblatex}\n\\addbibresource{refs.bib}\n',
    ),
    'refs.bib': REFS,
  });
  const out = wtmp();
  const r = await compile(project, 'main.tex', out, 120);
  expect(r.ok).toBe(true);
  expect(bblOf(r, out)).toMatch(/^% \$ biblatex bbl format version \d+\.\d+ \$$/m);
  expect(bblOf(r, out)).toContain('\\entry{k}{article}');
  expect(r.read).toContain('main.bbl');
}, 180_000);

test('a paper with no bibliography has no .bbl', async () => {
  const out = wtmp();
  const r = await compile(wpaper({ 'main.tex': doc('Plain.') }), 'main.tex', out, 120);
  expect(r.ok).toBe(true);
  expect(r.bbl).toBeUndefined();
}, 180_000);

test('a .bib that is named and absent, with no .bbl, has no .bbl', async () => {
  const project = wpaper({
    'main.tex': doc('Cite \\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{refs}'),
  });
  const out = wtmp();
  const r = await compile(project, 'main.tex', out, 120);
  expect(r.ok).toBe(true);
  // The empty file the build puts in place of the missing one is not a .bbl to hand on.
  expect(r.bbl).toBeUndefined();
}, 180_000);

test('a ready-made project .bbl with no .bib comes out as the project wrote it', async () => {
  const bbl =
    '\\begin{thebibliography}{1}\n\\bibitem{k} Ann Author. Weaving. J, 2001.\n\\end{thebibliography}\n';
  const project = wpaper({
    'main.tex': doc('Cite \\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{refs}'),
    'main.bbl': bbl,
  });
  const out = wtmp();
  const r = await compile(project, 'main.tex', out, 120);
  expect(r.ok).toBe(true);
  expect(r.read).toContain('main.bbl');
  expect(bblOf(r, out)).toBe(bbl);
}, 180_000);

test('a build with no PDF reads nothing', async () => {
  const project = wpaper({ 'main.tex': doc('\\nosuchmacro') });
  const r = await built(project, 1);
  expect(r.ok).toBe(false);
  expect(r.read).toBeUndefined();
});
