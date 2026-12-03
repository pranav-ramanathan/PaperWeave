// The generated paper of the Pages performance budget (DESIGN 5, docs/benchmarks.md): about 30
// pages of IEEEtran's two-column shape, about 600 blocks and 15 hard ones (display maths, tables,
// figures drawn in TikZ). Made from a fixed seed, so every run, and CI, reads the same text. Used
// by tests/e2e/pages.perf.spec.ts; `node --experimental-strip-types tests/e2e/pages-fixture.ts` prints its shape.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WORDS = (
  'the measured signal improves when estimation of noise is robust and the proposed method ' +
  'regularisation holds for sparse networks in general cases where convergence remains linear ' +
  'and bounded by a finite value of rate while each sample is drawn from a stationary source ' +
  'under mild assumptions about the kernel width and the decay of correlations across layers ' +
  'we observe that gradient variance falls as batch size grows although memory cost rises ' +
  'so a compromise between accuracy and throughput is chosen empirically for every dataset'
).split(' ');

/** A small deterministic generator (mulberry32): the same seed gives the same paper. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Shape = {
  /** Sections; each holds the same number of prose paragraphs and takes its share of hard blocks. */
  sections: number;
  /** Prose paragraphs in all. */
  paragraphs: number;
  /** Hard blocks in all: display equations, tables and TikZ figures in turn. */
  hard: number;
  /** Words in a paragraph, from and to. */
  words: [number, number];
  seed: number;
};

/** The paper of the budget table: tuned (see `docs/benchmarks.md`) to fill 30 two-column pages. */
export const PAPER: Shape = {
  sections: 30,
  paragraphs: 570,
  hard: 15,
  words: [31, 61],
  seed: 20261019,
};

export type Generated = {
  main: string;
  /** Blocks of the source: headings, paragraphs and hard blocks. */
  blocks: number;
  paragraphs: number;
  hard: number;
};

const HARD = [
  (n: number) =>
    `\\begin{equation}\\label{eq:${n}}\n  \\hat{\\theta}_{${n}} = \\arg\\min_{\\theta} \\sum_{i=1}^{N} \\bigl\\| y_i - f(x_i;\\theta) \\bigr\\|^2 + \\lambda \\| \\theta \\|_1\n\\end{equation}`,
  (n: number) =>
    `\\begin{table}[t]\n  \\caption{Results of run ${n}.}\\label{tab:${n}}\n  \\centering\n  \\begin{tabular}{lrr}\n    Method & Error & Time \\\\\n    \\hline\n    Baseline & 0.${n}1 & 12 \\\\\n    Proposed & 0.0${n % 9} & 9 \\\\\n  \\end{tabular}\n\\end{table}`,
  (n: number) =>
    `\\begin{figure}[t]\n  \\centering\n  \\begin{tikzpicture}[scale=0.8]\n    \\draw[->] (0,0) -- (3,0) node[right] {$x$};\n    \\draw[->] (0,0) -- (0,2) node[above] {$y$};\n    \\draw[thick] (0,0) .. controls (1,${1 + (n % 3)}) and (2,0.${n % 9}) .. (3,1.5);\n  \\end{tikzpicture}\n  \\caption{Curve ${n}.}\\label{fig:${n}}\n\\end{figure}`,
];

/** The paper's main file, from a shape. Pure and deterministic. */
export function generatePaper(shape: Shape = PAPER): Generated {
  const next = random(shape.seed);
  const pick = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const paragraph = () => {
    const out: string[] = [];
    const n = pick(...shape.words);
    for (let i = 0; i < n; i++) out.push(WORDS[pick(0, WORDS.length - 1)]);
    out[0] = out[0][0].toUpperCase() + out[0].slice(1);
    return out.join(' ') + '.';
  };
  const perSection = Math.ceil(shape.paragraphs / shape.sections);
  const hardEvery = Math.max(1, Math.floor(shape.paragraphs / shape.hard));
  const body: string[] = [];
  let made = 0;
  let hard = 0;
  for (let s = 0; s < shape.sections; s++) {
    body.push(`\\section{Part ${s + 1}}`);
    for (let p = 0; p < perSection && made < shape.paragraphs; p++, made++) {
      body.push(paragraph());
      if (hard < shape.hard && made % hardEvery === hardEvery - 1)
        body.push(HARD[hard % 3](++hard));
    }
  }
  const main = [
    '\\documentclass[conference]{IEEEtran}',
    '\\usepackage{amsmath}',
    '\\usepackage{tikz}',
    '\\begin{document}',
    '\\title{A Generated Paper for the Performance Budget}',
    '\\author{\\IEEEauthorblockN{Perf Harness}\\IEEEauthorblockA{PaperWeave}}',
    '\\maketitle',
    '\\begin{abstract}',
    paragraph(),
    '\\end{abstract}',
    ...body,
    '\\end{document}',
    '',
  ].join('\n\n');
  return {
    main,
    blocks: shape.sections + made + hard + 1,
    paragraphs: made,
    hard,
  };
}

/** The paper as a ZIP on disk, ready for `importZip`. */
export async function fixtureZip(shape: Shape = PAPER): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-pages-perf-'));
  const zip = join(dir, 'pages-perf.zip');
  // Loaded here so that the generator alone can be run by node without the server's sources.
  const { writeZip } = await import('../../packages/server/src/archive');
  writeFileSync(
    zip,
    await writeZip([{ path: 'main.tex', bytes: Buffer.from(generatePaper(shape).main) }]),
  );
  return zip;
}

if (process.argv[1]?.endsWith('pages-fixture.ts')) {
  const { main, ...shape } = generatePaper();
  console.log(JSON.stringify({ ...shape, bytes: main.length }));
}
