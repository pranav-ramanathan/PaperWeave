// Needs Docker and the TeX image. Run: SANDBOX=1 vitest run apps/workers/src/prelude.sandbox.test.ts
//
// The prelude (packages/latex/src/prelude.ts) is a line in every build. This holds, on every
// fixture paper and every paper of the corpus, that a build with it and a build without it give
// the same pages (every text item of every page, pageMatches), the same diagnostics, labels and
// files read; that its values are TeX's own (the feasibility probe's truth.txt and params.txt,
// made with a separate pdfLaTeX run); and that a paper the prelude would break is built without it.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { comparePage, parsePrelude, type MarkTextItem, type Prelude } from '@paperweave/latex';
import { afterAll, describe, expect, test } from 'vitest';
import { FIXTURES } from '../../../packages/latex/src/testutil.ts';
import { compile, sandbox, type CompileResult, type Compiler } from './compile.ts';
import { preludeArgs } from './prelude.ts';

const RUN = process.env.SANDBOX === '1';
const CORPUS = join(FIXTURES, '../research/pdf-edit/corpus2');
/** Every build is stamped with one date, so the two builds of a paper can be compared byte for byte. */
const EPOCH = 1_764_720_000;
const tmp = () => mkdtempSync(join(tmpdir(), 'paperweave-prelude-'));
/** Folders this file made for papers of its own, removed at the end. */
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

type Paper = { name: string; dir: string; root: string; compiler: Compiler };
const fixture = (name: string, root = 'main.tex', compiler: Compiler = 'pdflatex'): Paper => ({
  name: `${name}/${root} (${compiler})`,
  dir: join(FIXTURES, name),
  root,
  compiler,
});
const corpus = (dir: string, root: string): Paper => ({
  name: `corpus2/${dir}`,
  dir: join(CORPUS, dir),
  root,
  compiler: 'pdflatex',
});

/** Every paper fixture, the odd ones (fragments that do not build, the shell-escape probe), the corpus. */
const PAPERS: Paper[] = [
  ...[
    'article-basic',
    'ams-multifile',
    'ieee-multifile',
    'real-acm',
    'real-biblatex-subfiles',
    'real-elsevier',
    'real-llncs',
    'real-natbib',
    'real-tikz',
  ].map((name) => fixture(name)),
  fixture('real-xelatex', 'main.tex', 'xelatex'),
  // The three engines: the same paper through LuaLaTeX as well.
  fixture('article-basic', 'main.tex', 'lualatex'),
  fixture('ieee-multifile', 'main.tex', 'xelatex'),
  fixture('probes', 'shell-escape.tex'),
  ...readdirSync(join(FIXTURES, 'encodings'))
    .filter((f) => f.endsWith('.tex'))
    .sort()
    .map((f) => fixture('encodings', f)),
  corpus('iclr-main', 'main.tex'),
  corpus('amortized-evidence', 'manuscript.tex'),
  corpus('copied-perturbed', 'main.tex'),
  corpus('lind-jepa', 'arxiv.tex'),
  corpus('heldout/dawn-thermal', 'main.tex'),
  corpus('heldout/adenkf', 'main.tex'),
  ...classes(),
];

/**
 * Classes and packages no fixture uses, each in a short paper of its own: classes that define
 * fewer of the lengths the line reads (minimal, letter, standalone), that change the hooks or the
 * page (beamer, memoir, KOMA, REVTeX, amsbook), and packages that change fonts and spacing.
 */
function classes(): Paper[] {
  const docs: Record<string, string> = {
    minimal: '\\documentclass{minimal}\\begin{document}Hello.\\end{document}',
    letter:
      '\\documentclass{letter}\\begin{document}\\begin{letter}{Ann}\\opening{Dear Ann,}Hello.\\closing{Bye}\\end{letter}\\end{document}',
    beamer:
      '\\documentclass{beamer}\\begin{document}\\begin{frame}{T}Hello $x^2$.\\end{frame}\\end{document}',
    memoir: '\\documentclass{memoir}\\begin{document}\\chapter{A}Hello.\\end{document}',
    scrartcl: '\\documentclass{scrartcl}\\begin{document}\\section{A}Hello.\\end{document}',
    revtex:
      '\\documentclass[aps,prl,twocolumn]{revtex4-2}\\begin{document}\\title{T}\\author{A}\\maketitle Hello.\\end{document}',
    standalone:
      '\\documentclass[tikz]{standalone}\\begin{document}\\begin{tikzpicture}\\draw (0,0)--(1,1);\\end{tikzpicture}\\end{document}',
    amsbook: '\\documentclass{amsbook}\\begin{document}\\chapter{A}Hello.\\end{document}',
    report:
      '\\documentclass[twocolumn,twoside]{report}\\flushbottom\\begin{document}Hello.\\end{document}',
    babel:
      '\\documentclass{article}\\usepackage[T1]{fontenc}\\usepackage[ngerman]{babel}\\begin{document}Gr\\"u\\ss e.\\end{document}',
    microtype:
      '\\documentclass{article}\\usepackage{microtype}\\usepackage{lipsum}\\begin{document}\\lipsum[1-3]\\end{document}',
    geometry:
      '\\documentclass{article}\\usepackage[a5paper,margin=1cm]{geometry}\\usepackage{fancyhdr}\\pagestyle{fancy}\\begin{document}Hello.\\end{document}',
  };
  if (!RUN) return [];
  return Object.entries(docs).map(([name, text]) => {
    const dir = tmp();
    made.push(dir);
    writeFileSync(join(dir, 'main.tex'), text + '\n');
    return { name: `class ${name}`, dir, root: 'main.tex', compiler: 'pdflatex' };
  });
}

/**
 * What the feasibility probe printed with its own pdfLaTeX run and prelude, on its copies of these
 * papers (docs/pages/probe/README.md: truth.sh and params.sh; build/<paper>/truth.txt and
 * params.txt), verbatim. Not in the probe's numbers: real-tikz's params (its copy had
 * \usepackage{lmodern} taken out, which changes the font) and ieee-typed (a copy of
 * ieee-multifile with one more sentence, not a paper of the repository).
 *
 * `image`: where the probe's machine (TeX Live 2023) and the TeX image differ in what is
 * installed, what the probe's own params.sh prints when run in the image. acmart sets its body
 * in Linux Libertine, which the probe's machine did not have ("Class acmart Warning: You do not
 * have the libertine package installed"), so its body font there was cmr9.
 */
const TRUTH: Record<string, { truth: string; params?: string; image?: string }> = {
  'ams-multifile/main.tex (pdflatex)': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=360.0pt, textheight=584.0pt, columnsep=10.0pt, columnwidth=360.0pt, oddsidemargin=54.8775pt, topmargin=22.215pt, headheight=8.0pt, headsep=14.0pt, topskip=10.0pt, footskip=12.0pt, baselineskip=12.0pt, parindent=12.0pt, fsize=10, twocolumn=0, pdfpagewidth=597.50787pt, pdfpageheight=845.04684pt, hoffset=0.0pt, voffset=0.0pt',
  },
  'article-basic/main.tex (pdflatex)': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=360.0pt, textheight=541.40024pt, columnsep=10.0pt, columnwidth=360.0pt, oddsidemargin=54.0pt, topmargin=21.0pt, headheight=12.0pt, headsep=25.0pt, topskip=11.0pt, footskip=30.0pt, baselineskip=13.6pt, parindent=17.0pt, fsize=10.95, twocolumn=0, pdfpagewidth=597.50787pt, pdfpageheight=845.04684pt, hoffset=0.0pt, voffset=0.0pt',
    params:
      'tolerance=200, pretolerance=100, hyphenpenalty=50, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=0.0pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=150, widowpenalty=150, hsize=360.0pt, space=3.65pt, stretch=1.825pt, shrink=1.21666pt, xheight=4.71457pt, quad=10.95003pt, extraspace=1.21666pt, font=cmr10 at 10.95pt, hyphenwidth=3.65pt, sfcode=3000',
  },
  'corpus2/copied-perturbed': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=506.295pt, textheight=626.0pt, columnsep=24.0pt, columnwidth=506.295pt, oddsidemargin=-18.26999pt, topmargin=-15.26999pt, headheight=13.0pt, headsep=14.0pt, topskip=10.0pt, footskip=12.0pt, baselineskip=11.0pt, parindent=10.0pt, fsize=9, twocolumn=0, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
    params:
      'tolerance=200, pretolerance=100, hyphenpenalty=50, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=0.0pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=10000, widowpenalty=10000, hsize=506.295pt, space=3.08331pt, stretch=1.54166pt, shrink=1.02777pt, xheight=3.87498pt, quad=9.24994pt, extraspace=1.02777pt, font=cmr9, hyphenwidth=3.08331pt, sfcode=1006',
    image:
      'space=2.25pt, stretch=1.125pt, shrink=0.7497pt, xheight=3.861pt, quad=9.0pt, extraspace=0.37529pt, font=LinLibertineT-tlf-t1 at 9.0pt, hyphenwidth=3.04199pt',
  },
  'ieee-multifile/main.tex (pdflatex)': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=516.0pt, textheight=672.0pt, columnsep=12.0pt, columnwidth=252.0pt, oddsidemargin=-23.1225pt, topmargin=-55.70636pt, headheight=12.0pt, headsep=18.56761pt, topskip=12.0pt, footskip=40.5821pt, baselineskip=12.0pt, parindent=10.0pt, fsize=10, twocolumn=1, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
    params:
      'tolerance=9999, pretolerance=100, hyphenpenalty=750, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=30.0pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=1000, widowpenalty=1000, hsize=252.0pt, space=3.50006pt, stretch=1.49994pt, shrink=1.2001pt, xheight=4.49998pt, quad=10.0pt, extraspace=0.59998pt, font=ptmr7t, hyphenwidth=3.32996pt, sfcode=1000',
  },
  'corpus2/lind-jepa': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=496.85625pt, textheight=641.39624pt, columnsep=22.58437pt, columnwidth=237.13594pt, oddsidemargin=-13.55061pt, topmargin=0.0pt, headheight=0.0pt, headsep=0.0pt, topskip=10.0pt, footskip=30.0pt, baselineskip=12.0pt, parindent=12.0pt, fsize=10, twocolumn=1, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
    params:
      'tolerance=9999, pretolerance=100, hyphenpenalty=50, exhyphenpenalty=50, linepenalty=10, adjdemerits=10000, doublehyphendemerits=10000, finalhyphendemerits=5000, emergencystretch=30.00005pt, lefthyphenmin=2, righthyphenmin=3, clubpenalty=150, widowpenalty=150, hsize=237.13594pt, space=2.5pt, stretch=1.49998pt, shrink=0.59998pt, xheight=4.49998pt, quad=10.0pt, extraspace=0.59998pt, font=ptmr7t, hyphenwidth=3.32996pt, sfcode=3000',
  },
  'real-tikz/main.tex (pdflatex)': {
    truth:
      'paperwidth=614.295pt, paperheight=794.96999pt, textwidth=345.0pt, textheight=550.0pt, columnsep=10.0pt, columnwidth=345.0pt, oddsidemargin=62.0pt, topmargin=16.0pt, headheight=12.0pt, headsep=25.0pt, topskip=10.0pt, footskip=30.0pt, baselineskip=12.0pt, parindent=15.0pt, fsize=10, twocolumn=0, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
  },
};

/** The probe's "name=value, name=value" text, read by the same parser as a build's line. */
function probe(text: string): Prelude {
  const parts = text.split(', ');
  const read = parsePrelude(`PWLOOK1|${parts.join('|')}|PWEND`)!;
  // Every value the probe printed is one the prelude prints and reads.
  expect(Object.keys(read).sort()).toEqual(parts.map((p) => p.slice(0, p.indexOf('='))).sort());
  return read;
}

async function pages(pdf: Buffer): Promise<MarkTextItem[][]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(pdf),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await task.promise;
  try {
    const out: MarkTextItem[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      out.push(
        (await page.getTextContent()).items
          .filter((item) => 'str' in item)
          .map(({ str, transform, width, height }) => ({ str, transform, width, height })),
      );
    }
    return out;
  } finally {
    await task.destroy();
  }
}

/** One line per paper for the summary at the end. */
const summary: string[] = [];
const totals = { papers: 0, built: 0, pages: 0, items: 0, samePdf: 0, sameSynctex: 0, valued: 0 };
afterAll(() => {
  if (!RUN) return;
  console.log(
    [
      ...summary,
      `${totals.papers} papers, ${totals.built} built; ${totals.pages} pages and ${totals.items} text items identical with and without the prelude; ${totals.samePdf} PDFs and ${totals.sameSynctex} SyncTeX files byte for byte the same; ${totals.valued} with TeX's numbers`,
    ].join('\n'),
  );
});

describe.skipIf(!RUN)('the prelude changes nothing a build makes', () => {
  test.each(PAPERS)('$name', async (paper) => {
    const outA = tmp();
    const outB = tmp();
    try {
      const [withIt, without] = await Promise.all([
        compile(paper.dir, paper.root, outA, 300, paper.compiler, EPOCH, undefined, true),
        compile(paper.dir, paper.root, outB, 300, paper.compiler, EPOCH, undefined, false),
      ]);
      totals.papers++;
      const same = (r: CompileResult) => ({
        ok: r.ok,
        timedOut: r.timedOut,
        diagnostics: r.diagnostics,
        labels: r.labels,
        read: r.read,
        passes: r.passes,
        bbl: r.bbl && readFileSync(join(r === withIt ? outA : outB, r.bbl), 'utf8'),
      });
      expect(same(withIt)).toEqual(same(without));
      expect(without.prelude).toBeUndefined();
      if (!without.ok) {
        // A paper that does not build is reported as it is without the prelude.
        expect(withIt.prelude).toBeUndefined();
        summary.push(`${paper.name}: does not build, either way`);
        return;
      }
      totals.built++;
      // A paper that builds has TeX's numbers.
      expect(withIt.prelude).toBeDefined();
      expect(withIt.prelude!.textwidth).toBeGreaterThan(0);
      expect(withIt.prelude!.engine).toBe(
        { pdflatex: 'pdftex', xelatex: 'xetex', lualatex: 'luatex' }[paper.compiler],
      );
      totals.valued++;
      const pdfA = readFileSync(join(outA, withIt.pdf!));
      const pdfB = readFileSync(join(outB, without.pdf!));
      const a = await pages(pdfA);
      const b = await pages(pdfB);
      expect(a.length).toBe(b.length);
      let items = 0;
      for (let i = 0; i < a.length; i++) {
        const c = comparePage(b[i], a[i]);
        expect(c.why, `page ${i + 1}`).toBeUndefined();
        expect(c.matches).toBe(true);
        items += c.items;
      }
      totals.pages += a.length;
      totals.items += items;
      const samePdf = pdfA.equals(pdfB);
      const syncA = gunzipSync(readFileSync(join(outA, withIt.synctex!))).toString('utf8');
      const syncB = gunzipSync(readFileSync(join(outB, without.synctex!))).toString('utf8');
      // SyncTeX names the same files and puts every record in the same place.
      expect(syncA).toBe(syncB);
      totals.sameSynctex++;
      if (samePdf) totals.samePdf++;
      summary.push(
        `${paper.name}: ${a.length} pages, ${items} text items identical; PDF ${samePdf ? 'byte for byte the same' : 'bytes differ'}`,
      );
      // The values are TeX's own: what the probe's separate run printed.
      const truth = TRUTH[paper.name];
      if (truth) {
        const want = {
          ...probe(truth.truth),
          ...(truth.params ? probe(truth.params) : {}),
          ...(truth.image ? probe(truth.image) : {}),
        };
        const got = Object.fromEntries(
          Object.keys(want).map((k) => [k, withIt.prelude![k as keyof Prelude]]),
        );
        expect(got).toEqual(want);
      }
    } finally {
      rmSync(outA, { recursive: true, force: true });
      rmSync(outB, { recursive: true, force: true });
    }
  });

  test('every paper the probe measured is among them', () => {
    for (const name of Object.keys(TRUTH)) expect(PAPERS.map((p) => p.name)).toContain(name);
  });
});

/** latexmk as compile() runs it, with or without the prelude, on its own: to see what TeX does. */
async function raw(files: Record<string, string>, root: string, pre: boolean) {
  const work = tmp();
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(work, name), text);
    const run = await sandbox(work, [
      ...['latexmk', '-norc', '-cd', '-pdf', '-no-shell-escape', '-interaction=nonstopmode'],
      ...(pre ? preludeArgs('pdflatex') : []),
      `./${root}`,
    ]);
    return run.code;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Both builds of a paper made of `files`, the first with the prelude asked for. */
async function both(files: Record<string, string>, root: string) {
  const dir = tmp();
  const outs = [tmp(), tmp()];
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    const [withIt, without] = await Promise.all([
      compile(dir, root, outs[0], 120, 'pdflatex', EPOCH, undefined, true),
      compile(dir, root, outs[1], 120, 'pdflatex', EPOCH, undefined, false),
    ]);
    const pdf = (r: CompileResult, out: string) =>
      r.pdf ? readFileSync(join(out, r.pdf)) : undefined;
    return { withIt, without, pdfs: [pdf(withIt, outs[0]), pdf(without, outs[1])] };
  } finally {
    for (const d of [dir, ...outs]) rmSync(d, { recursive: true, force: true });
  }
}

const HELLO = (preamble = '') =>
  `\\documentclass{article}\n${preamble}\\begin{document}\nHello, world. [\\jobname]\n\\end{document}\n`;

describe.skipIf(!RUN)('a paper the prelude breaks is built without it', () => {
  test('a paper that takes away a command the line reads: the build with it fails, so it is built without', async () => {
    // \fontname is a TeX primitive the line uses; this paper never does.
    const files = { 'main.tex': HELLO('\\let\\fontname\\undefined\n') };
    expect(await raw(files, 'main.tex', true)).not.toBe(0);
    expect(await raw(files, 'main.tex', false)).toBe(0);
    const { withIt, without, pdfs } = await both(files, 'main.tex');
    expect(without.ok).toBe(true);
    expect(withIt.ok).toBe(true);
    expect(withIt.prelude).toBeUndefined();
    expect(withIt.diagnostics).toEqual(without.diagnostics);
    // The log is the build's without the prelude: not even the command line has it.
    expect(withIt.log).not.toContain('PWLOOK');
    expect(pdfs[0]!.equals(pdfs[1]!)).toBe(true);
  });

  test('a class that takes the hook away: built, but no line, so it is built again without', async () => {
    const files = { 'main.tex': HELLO('\\RemoveFromHook{begindocument}[top-level]\n') };
    expect(await raw(files, 'main.tex', true)).toBe(0);
    const { withIt, without, pdfs } = await both(files, 'main.tex');
    expect(withIt.ok).toBe(true);
    expect(withIt.prelude).toBeUndefined();
    expect(withIt.log).not.toContain('PWLOOK');
    expect(withIt.diagnostics).toEqual(without.diagnostics);
    expect(pdfs[0]!.equals(pdfs[1]!)).toBe(true);
  });

  test('a root file whose first line TeX reads itself (%&) is built without the prelude', async () => {
    // "%&pdftex" asks for the plain TeX format: the LaTeX paper then fails, as it should. With the
    // prelude in front, TeX would not read that line and the paper would build: a difference.
    const files = { 'main.tex': `%&pdftex\n${HELLO()}` };
    expect(await raw(files, 'main.tex', false)).not.toBe(0);
    expect(await raw(files, 'main.tex', true)).toBe(0);
    const { withIt, without } = await both(files, 'main.tex');
    expect(without.ok).toBe(false);
    expect(withIt.ok).toBe(false);
    expect(withIt.prelude).toBeUndefined();
    expect(withIt.log).not.toContain('PWLOOK');
    expect(withIt.diagnostics).toEqual(without.diagnostics);
  });

  test.each(['my paper.tex', "it's.tex", 'a{b}.tex', '-dash.tex', 'sub dir/main.tex'])(
    'a root file named %s: TeX opens it as it would from its command line',
    async (root) => {
      const dir = tmp();
      const outs = [tmp(), tmp()];
      try {
        const sub = root.includes('/') ? root.slice(0, root.lastIndexOf('/')) : '';
        if (sub) mkdirSync(join(dir, sub));
        // \jobname is printed: with quotes for a name with a space, as TeX names it.
        writeFileSync(
          join(dir, root),
          HELLO('\\usepackage{currfile}\n').replace('[', '[\\currfilename][\\CurrentFile]['),
        );
        const [withIt, without] = await Promise.all([
          compile(dir, root, outs[0], 120, 'pdflatex', EPOCH, undefined, true),
          compile(dir, root, outs[1], 120, 'pdflatex', EPOCH, undefined, false),
        ]);
        expect(without.ok).toBe(true);
        expect(withIt.ok).toBe(true);
        expect(withIt.prelude?.engine).toBe('pdftex');
        expect(withIt.diagnostics).toEqual(without.diagnostics);
        expect(withIt.read).toEqual(without.read);
        expect(
          readFileSync(join(outs[0], withIt.pdf!)).equals(
            readFileSync(join(outs[1], without.pdf!)),
          ),
        ).toBe(true);
      } finally {
        for (const d of [dir, ...outs]) rmSync(d, { recursive: true, force: true });
      }
    },
  );

  test('a warm build keeps the prelude, and its values', async () => {
    const warm = tmp();
    const outs = [tmp(), tmp()];
    try {
      const dir = join(FIXTURES, 'article-basic');
      const first = await compile(dir, 'main.tex', outs[0], 120, 'pdflatex', EPOCH, warm);
      const second = await compile(dir, 'main.tex', outs[1], 120, 'pdflatex', EPOCH, warm);
      expect(second.warmed).toBe(true);
      expect(first.prelude).toBeDefined();
      expect(second.prelude).toEqual(first.prelude);
    } finally {
      for (const d of [warm, ...outs]) rmSync(d, { recursive: true, force: true });
    }
  });
});
