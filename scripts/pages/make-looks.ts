// Pages P59: the checked-in looks of the four classes Pages knows before a paper's first build
// (DESIGN.md 4.4): article (at its default 10pt, 11pt and 12pt), IEEEtran, acmart and amsart.
//
//   node --experimental-strip-types scripts/pages/make-looks.ts          write the six files
//   node --experimental-strip-types scripts/pages/make-looks.ts --check  fail if they differ
//
// Each look is made the way the worker makes one (apps/workers/src/pagesjobs.ts makeLook): a
// small sample paper of that class is built in the TeX image with the prelude (compile() with
// its default, the same as a Pages build), its PDF is read with pdf.js (lookPdf), and learnLook()
// of @paperweave/latex reads the page, the prelude's line and the source's headings. No number is
// typed in; the files are what the code says the sample paper looks like.
//
// The sample papers are generated prose with fixed seeds, so the same image gives the same bytes.
// They are long enough for the look to measure the text block from the PDF as well (three or more
// pages), and they use the headings a paper of the class would use. The image must be the one the
// worker uses (PAPERWEAVE_TEX_IMAGE, the same default as apps/workers/src/compile.ts); Docker must
// run. Output is formatted with prettier so that `prettier --check` passes on it.
//
// Reproduce: `make-looks --check` must print nothing and exit 0 on a clean tree.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import { compile } from '../../apps/workers/src/compile.ts';
import { makeLook } from '../../apps/workers/src/pagesjobs.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '../../packages/layout/src/looks');
/** Every sample is stamped with one date, so the same build gives the same bytes. */
const EPOCH = 1_764_720_000;

// ---------------------------------------------------------------- sample text

// Generated prose: a fixed word list and a fixed seed, so every build of a sample has the same
// words in the same order. It is not anyone's manuscript.
const WORDS = (
  'system model data method result value time network layer signal graph state error ' +
  'paper figure table section equation point set form case step input output bound term ' +
  'theory proof lemma sample design test measure rate order space process class limit ' +
  'function group block region train search cost image trace parameter matrix vector'
).split(' ');

/** A small deterministic generator (32-bit LCG). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function paragraphs(seed: number, count: number): string {
  const next = rng(seed);
  const sentence = () => {
    const n = 8 + Math.floor(next() * 12);
    const ws = Array.from({ length: n }, () => WORDS[Math.floor(next() * WORDS.length)]);
    return ws[0][0].toUpperCase() + ws[0].slice(1) + ' ' + ws.slice(1).join(' ') + '.';
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: 4 + Math.floor(next() * 3) }, sentence).join(' '),
  ).join('\n\n');
}

/** The body every sample shares: sections and a subsection, about four pages in one column. */
const BODY = [
  '\\section{Introduction}',
  paragraphs(11, 5),
  '\\section{Background}',
  paragraphs(12, 4),
  '\\subsection{Notation}',
  paragraphs(13, 3),
  '\\section{Method}',
  paragraphs(14, 5),
  '\\subsection{Analysis}',
  paragraphs(15, 4),
  '\\section{Results}',
  paragraphs(16, 5),
  '\\section{Conclusion}',
  paragraphs(17, 3),
].join('\n\n');

const ABSTRACT = paragraphs(10, 1);

// ---------------------------------------------------------------- samples

/** The `article` sample, with the class options given: each of LaTeX's sizes (size10/11/12.clo). */
const article = (options: string) => `\\documentclass${options}{article}
\\title{A sample paper}
\\author{A. Author}
\\date{}
\\begin{document}
\\maketitle
\\begin{abstract}
${ABSTRACT}
\\end{abstract}

${BODY}

\\end{document}
`;

/**
 * One paper per class, as the class's own front matter is written. A look is the look of its
 * sample's `\\documentclass` line, options and all (apps/web/lib/pages/classlooks.ts picks one
 * only for a paper with the same options): `article` is made at each of its sizes, 11pt being
 * the size of the app's article template (packages/server/src/templates.ts).
 */
const SAMPLES: { name: string; source: string }[] = [
  { name: 'article', source: article('') },
  { name: 'article-11pt', source: article('[11pt]') },
  { name: 'article-12pt', source: article('[12pt]') },
  {
    name: 'ieeetran',
    source: `\\documentclass[conference]{IEEEtran}
\\title{A sample paper}
\\author{\\IEEEauthorblockN{A. Author}
\\IEEEauthorblockA{Example Institute\\\\ author@example.org}}
\\begin{document}
\\maketitle
\\begin{abstract}
${ABSTRACT}
\\end{abstract}
\\begin{IEEEkeywords}sample, layout\\end{IEEEkeywords}

${BODY}

\\end{document}
`,
  },
  {
    name: 'acmart',
    source: `\\documentclass[sigconf]{acmart}
\\title{A sample paper}
\\author{A. Author}
\\affiliation{\\institution{Example Institute}\\country{Nowhere}}
\\begin{document}
\\begin{abstract}
${ABSTRACT}
\\end{abstract}
\\maketitle

${BODY}

\\end{document}
`,
  },
  {
    name: 'amsart',
    source: `\\documentclass{amsart}
\\title{A sample paper}
\\author{A. Author}
\\address{Example Institute}
\\email{author@example.org}
\\begin{document}
\\maketitle
\\begin{abstract}
${ABSTRACT}
\\end{abstract}

${BODY}

\\end{document}
`,
  },
];

// ---------------------------------------------------------------- make

/** The look of one sample, from its own build (the worker's path: compile, then makeLook). */
async function lookOf(name: string, source: string) {
  const dir = mkdtempSync(join(tmpdir(), `pw-look-${name}-`));
  const out = join(dir, 'out');
  mkdirSync(out);
  try {
    writeFileSync(join(dir, 'main.tex'), source);
    const result = await compile(dir, 'main.tex', out, 300, 'pdflatex', EPOCH);
    if (!result.ok || !result.pdf) {
      const errors = result.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
      throw new Error(`${name} did not build: ${errors.join('; ')}`);
    }
    const pdf = readFileSync(join(out, result.pdf));
    const bytes = new Uint8Array(pdf);
    const look = await makeLook(`${name}.pdf`, bytes, result.log, {
      'main.tex': new Uint8Array(Buffer.from(source)),
    });
    // Each heading's own gaps are the sample's, not those of a paper set in the class: a paper's
    // "Introduction" is not the sample's.
    for (const h of Object.values(look.headings)) delete h.each;
    return look;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The file's text: the look as JSON, formatted as prettier formats the repository's JSON. */
async function fileText(look: unknown, path: string): Promise<string> {
  const config = await prettier.resolveConfig(path);
  return prettier.format(JSON.stringify(look), { ...config, parser: 'json' });
}

async function main() {
  const check = process.argv.includes('--check');
  const stale: string[] = [];
  for (const { name, source } of SAMPLES) {
    const look = await lookOf(name, source);
    const path = join(OUT, `${name}.json`);
    const text = await fileText(look, path);
    if (check) {
      let kept: string | undefined;
      try {
        kept = readFileSync(path, 'utf8');
      } catch {
        // A missing file is stale too.
      }
      if (kept !== text) stale.push(path);
    } else {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(path, text);
      console.log(`wrote ${path}`);
    }
  }
  if (stale.length) {
    console.error(`stale looks (run make-looks to write them):\n${stale.join('\n')}`);
    process.exitCode = 1;
  }
}

await main();
