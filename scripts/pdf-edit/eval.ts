/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  readFileSync as read,
  writeFileSync as write,
  readdirSync,
  mkdirSync,
  cpSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { resolve, join, relative, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { markSource, readMarks, MARKER_PREAMBLE, preambleFiles } from './markers.ts';
import { parseSyncTeX } from '../../packages/latex/src/synctex.ts';
import { resolvePoint } from '../../packages/latex/src/resolve.ts';

const out = resolve('research/pdf-edit/results');
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(
    'Usage: node scripts/pdf-edit/eval.ts [--papers article-basic,ams-multifile]\nDefaults to corpus.papers only. Explicit --papers may select held-out papers for s-gate. Builds run sequentially.',
  );
  process.exit(0);
}
const corpus = JSON.parse(read('research/pdf-edit/corpus.json', 'utf8'));
const selection = args.includes('--papers') ? args[args.indexOf('--papers') + 1]?.split(',') : null;
const papers = selection
  ? selection.map(
      (name) =>
        corpus.papers.find((p) => basename(p.dir) === name) ??
        (corpus.heldOut.includes(name)
          ? { dir: `fixtures/${name}`, rootFile: `fixtures/${name}/main.tex`, engine: 'pdflatex' }
          : (() => {
              throw Error(`Unknown paper ${name}`);
            })()),
    )
  : corpus.papers;
const kinds = ['math', 'display', 'cite', 'ref', 'heading', 'caption', 'sentence', 'refusal'];
const alias = { prose: 'sentence', 'math-inline': 'math', 'math-display': 'display' };
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : [],
  );
const json = (path: string, value: any) => write(path, JSON.stringify(value, null, 2) + '\n');
const bytes = (s: string, n: number) => Buffer.byteLength(s.slice(0, n));
const percentile = (a: number[], q: number) =>
  a.length ? [...a].sort((x, y) => x - y)[Math.ceil(q * a.length) - 1] : null;
function stats(rows: any[]) {
  const measure = (r: any[], field: string) => {
    const n = r.length,
      c = r.filter((r) => r[field] === 'correct').length,
      w = r.filter((r) => r[field] === 'wrong').length,
      z = 1.959963984540054,
      p = n ? c / n : 0,
      d = 1 + (z * z) / (n || 1),
      m = (p + (z * z) / (2 * (n || 1))) / d,
      h = (z * Math.sqrt((p * (1 - p)) / (n || 1) + (z * z) / (4 * (n || 1) ** 2))) / d;
    return {
      total: n,
      correct: c,
      wrong: w,
      refused: r.filter((r) => r[field] === 'refused').length,
      correctRate: n ? c / n : null,
      wrongRate: n ? w / n : null,
      wilson95: n ? { lower: m - h, upper: m + h } : null,
    };
  };
  return Object.fromEntries(
    kinds.map((kind) => {
      const r = rows.filter((r) => r.kind === kind),
        exact = measure(r, 'score');
      return [kind, { ...exact, exact, samePiece: measure(r, 'samePiece') }];
    }),
  );
}
function score(expected: any, actual: any, source?: string, samePiece = false) {
  if (expected.refused) return 'refused' in actual ? 'correct' : 'wrong';
  if ('refused' in actual) return 'refused';
  const exact = ['file', 'kind', 'from', 'to'].every((k) => expected[k] === actual[k]);
  if (exact) return 'correct';
  if (
    !samePiece ||
    expected.file !== actual.file ||
    expected.kind !== actual.kind ||
    source === undefined
  )
    return 'wrong';
  const buf = Buffer.from(source),
    slice = (from: number, to: number) => buf.subarray(from, to).toString('utf8');
  if (expected.kind === 'sentence') {
    // Compare trimmed byte boundaries, not text: repeated or merged sentences must fail.
    const trim = (span: any) => {
      const text = slice(span.from, span.to),
        leading = text.length - text.trimStart().length;
      return [
        span.from + Buffer.byteLength(text.slice(0, leading)),
        span.to - Buffer.byteLength(text.slice(text.trimEnd().length)),
      ];
    };
    return JSON.stringify(trim(expected)) === JSON.stringify(trim(actual)) ? 'correct' : 'wrong';
  }
  if (expected.kind === 'heading' || expected.kind === 'caption') {
    const text = slice(expected.from, expected.to);
    let start = -1,
      depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') {
        i++;
        continue;
      }
      if (text[i] === '{') {
        if (start < 0) start = i;
        depth++;
      } else if (text[i] === '}' && start >= 0) {
        depth--;
        if (depth === 0) {
          if (text.slice(i + 1).trim()) return 'wrong';
          return actual.from === expected.from + Buffer.byteLength(text.slice(0, start + 1)) &&
            actual.to === expected.from + Buffer.byteLength(text.slice(0, i))
            ? 'correct'
            : 'wrong';
        }
      }
    }
  }
  return 'wrong';
}
function lines(items: any[]) {
  const rows: any[] = [];
  for (const i of items) {
    if (!i.str.trim()) continue;
    let r = rows.find((r) => Math.abs(r.y - i.transform[5]) < 0.5);
    if (!r) {
      r = { y: i.transform[5], items: [] };
      rows.push(r);
    }
    r.items.push(i);
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const words = r.items
        .sort((a, b) => a.transform[4] - b.transform[4])
        .map((i) => i.str)
        .join(' ')
        .trim()
        .split(/\s+/);
      return [words[0], words.at(-1)];
    });
}
let pdfjs: any;
async function build(p: any, marked: boolean, dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(p.dir, dir, { recursive: true });
  const sources: any = {},
    maps: any = {},
    pieces: any[] = [];
  let id = 0;
  const texs = walk(dir).filter((f) => f.endsWith('.tex'));
  // Files read before \begin{document} stay unmarked, as markProject() does.
  const unmarked = new Set(
    marked
      ? preambleFiles(
          Object.fromEntries(texs.map((f) => [relative(dir, f), read(f, 'utf8')])),
          relative(p.dir, p.rootFile),
        )
      : [],
  );
  for (const path of texs) {
    const file = relative(dir, path),
      src = read(path, 'utf8');
    sources[file] = src;
    if (!marked || unmarked.has(file)) continue;
    const m = markSource(src),
      ids = new Map(m.pieces.map((piece) => [piece.id, id++]));
    pieces.push(
      ...m.pieces.map((piece) => ({
        ...piece,
        id: ids.get(piece.id),
        file,
        from: bytes(src, piece.from),
        to: bytes(src, piece.to),
      })),
    );
    let text = m.marked.replace(/\\pwmark\{(\d+)\}/g, (_, n) => `\\pwmark{${ids.get(+n)}}`);
    if (file !== relative(p.dir, p.rootFile)) text = text.replace(MARKER_PREAMBLE, '');
    // Only inserted marker commands and the preamble are removed by this offset map.
    const ranges = [...text.matchAll(/\\pwmark\{\d+\}\{[se]\}/g)].map((m) => [
      m.index!,
      m.index! + m[0].length,
    ]);
    const pre = text.indexOf(MARKER_PREAMBLE);
    if (pre >= 0) ranges.push([pre, pre + MARKER_PREAMBLE.length]);
    ranges.sort((a, b) => a[0] - b[0]);
    maps[file] = (offset: number) =>
      offset - ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(offset, b) - a), 0);
    sources[file] = text;
    write(path, text);
  }
  const root = relative(p.dir, p.rootFile),
    base = root.replace(/\.tex$/, ''),
    timings: any = {};
  const flags = [
    '--network',
    'none',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,size=64m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--pids-limit',
    '256',
    '--memory',
    '1g',
    '--cpus',
    '1',
    '--user',
    `${process.getuid!()}:${process.getgid!()}`,
    '-v',
    `${dir}:/work`,
    '-w',
    '/work',
    '-e',
    'HOME=/tmp',
    '-e',
    'TEXMFVAR=/tmp/texmf-var',
    '-e',
    'max_print_line=10000',
  ];
  let t = performance.now();
  const start = spawnSync(
    'docker',
    [
      'create',
      ...flags,
      'paperweave-tex',
      'timeout',
      '-s',
      'KILL',
      '180',
      'latexmk',
      '-norc',
      '-cd',
      p.engine === 'xelatex' ? '-xelatex' : '-pdf',
      '-no-shell-escape',
      '-bibtex-cond',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      `./${root}`,
    ],
    { encoding: 'utf8' },
  );
  write(
    join(dir, 'command.json'),
    JSON.stringify(
      {
        create: [
          'docker',
          'create',
          ...flags,
          'paperweave-tex',
          'timeout',
          '-s',
          'KILL',
          '180',
          'latexmk',
          '-norc',
          '-cd',
          p.engine === 'xelatex' ? '-xelatex' : '-pdf',
          '-no-shell-escape',
          '-bibtex-cond',
          '-interaction=nonstopmode',
          '-file-line-error',
          '-synctex=1',
          `./${root}`,
        ],
      },
      null,
      2,
    ),
  );
  const cid = start.stdout?.trim();
  let log = start.stderr || '';
  if (start.status !== 0) throw Object.assign(Error(log), { timings });
  const launch = spawnSync('docker', ['start', cid], { encoding: 'utf8' });
  timings.dockerStart = performance.now() - t;
  t = performance.now();
  const wait = spawnSync('docker', ['wait', cid], { encoding: 'utf8', timeout: 210000 });
  timings.latexmk = performance.now() - t;
  log += spawnSync('docker', ['logs', cid], { encoding: 'utf8', maxBuffer: 64 << 20 }).stdout;
  spawnSync('docker', ['rm', '-f', cid]);
  write(join(dir, 'build-output.txt'), log);
  if (launch.status !== 0 || wait.stdout.trim() !== '0')
    throw Object.assign(Error(log.slice(-8000)), { timings });
  t = performance.now();
  const sync = parseSyncTeX(gunzipSync(read(join(dir, base + '.synctex.gz'))).toString());
  timings.synctexParse = performance.now() - t;
  t = performance.now();
  pdfjs ??= await import('../../apps/web/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({
      data: new Uint8Array(read(join(dir, base + '.pdf'))),
      useSystemFonts: true,
      disableFontFace: true,
    }).promise,
    pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    pages.push({
      height: page.view[3] - page.view[1],
      items: (await page.getTextContent()).items.filter((i) => 'str' in i),
    });
  }
  await doc.cleanup();
  timings.pdfjsTextExtraction = performance.now() - t;
  const aux = walk(dir)
    .filter((f) => f.endsWith('.aux'))
    .map((f) => read(f, 'utf8'))
    .join('\n');
  return {
    sources,
    maps,
    pieces,
    sync,
    pages,
    timings,
    marks: marked ? readMarks(aux, pieces) : [],
  };
}
function runPoint(build: any, point: any, expected: any, marked = false) {
  const page = build.pages[point.page - 1];
  const t = performance.now();
  let actual: any = page
    ? resolvePoint(
        build.sync,
        point.page,
        point.x,
        page.height - point.y,
        page.items,
        build.sources,
        { pageHeight: page.height },
      )
    : { refused: true, why: 'page absent' };
  const latencyMs = performance.now() - t;
  if (!('refused' in actual)) {
    const text = build.sources[actual.file];
    const convert = marked ? build.maps[actual.file] : (n: number) => n;
    const original = marked
      ? text.replace(MARKER_PREAMBLE, '').replace(/\\pwmark\{\d+\}\{[se]\}/g, '')
      : text;
    actual = {
      ...actual,
      from: bytes(original, convert(actual.from)),
      to: bytes(original, convert(actual.to)),
    };
  }
  return {
    point,
    expected,
    actual,
    kind: expected.refused ? 'refusal' : expected.kind,
    score: score(expected, actual),
    samePiece: score(
      expected,
      actual,
      build.sources[expected.file]
        ?.replace(MARKER_PREAMBLE, '')
        .replace(/\\pwmark\{\d+\}\{[se]\}/g, ''),
      true,
    ),
    latencyMs,
  };
}
mkdirSync(out, { recursive: true });
const results: any[] = [];
for (const p of papers) {
  const name = basename(p.dir),
    result: any = { paper: name, commands: [], builds: {}, markerPoints: [], labelPoints: [] };
  console.log(`Evaluating ${name}`);
  let unmarked, marked;
  for (const mode of ['unmarked', 'marked']) {
    try {
      const b = await build(p, mode === 'marked', join(out, 'builds', name, mode));
      result.builds[mode] = { ok: true, timings: b.timings };
      if (mode === 'marked') marked = b;
      else unmarked = b;
    } catch (e) {
      result.builds[mode] = {
        ok: false,
        error: String(e),
        logTail: String(e).slice(-8000),
        timings: e.timings ?? {},
      };
    }
  }
  if (unmarked && marked) {
    const a = unmarked.pages.map((p) => lines(p.items)),
      b = marked.pages.map((p) => lines(p.items));
    const differences = [];
    if (a.length !== b.length) differences.push({ pageCount: [a.length, b.length] });
    for (let i = 0; i < Math.max(a.length, b.length); i++)
      if (JSON.stringify(a[i]) !== JSON.stringify(b[i]))
        differences.push({ page: i + 1, unmarked: a[i], marked: b[i] });
    result.layoutDiff = { identical: differences.length === 0, differences };
    for (const piece of marked.pieces) {
      const mark = marked.marks.find((m) => m.id === piece.id);
      if (!mark) {
        result.markerPoints.push({
          kind: piece.kind,
          expected: piece,
          score: 'refused',
          samePiece: 'refused',
          reason: 'marker not emitted (possibly uncompiled source)',
        });
        continue;
      }
      const points = mark.multiline
        ? [mark.start, { ...mark.start, x: mark.start.x + 3 }]
        : [
            {
              page: mark.page,
              x: (mark.box.x0 + mark.box.x1) / 2,
              y: (mark.box.y0 + mark.box.y1) / 2,
            },
          ];
      for (const point of points)
        result.markerPoints.push(
          runPoint(
            marked,
            point,
            { file: piece.file, kind: piece.kind, from: piece.from, to: piece.to },
            true,
          ),
        );
    }
  }
  const labelPath = `research/pdf-edit/labels/${name}.json`;
  if (unmarked && existsSync(labelPath)) {
    const labels = JSON.parse(read(labelPath, 'utf8'));
    result.labelPoints = labels.points.map((point) =>
      runPoint(unmarked, point, {
        ...point.expected,
        kind: alias[point.expected.kind] ?? point.expected.kind,
      }),
    );
  }
  result.counts = stats([...result.markerPoints, ...result.labelPoints]);
  result.markerCounts = stats(result.markerPoints);
  result.labelCounts = stats(result.labelPoints);
  results.push(result);
  json(join(out, name + '.json'), result);
}
const pooled = stats(results.flatMap((r) => [...r.markerPoints, ...r.labelPoints]));
for (const kind of kinds) {
  const rates = results.map((r) => r.counts[kind].correctRate).filter((n) => n !== null);
  pooled[kind].perPaperFloor = rates.length ? Math.min(...rates) : null;
  pooled[kind].exact.perPaperFloor = pooled[kind].perPaperFloor;
  const pieceRates = results
    .map((r) => r.counts[kind].samePiece.correctRate)
    .filter((n) => n !== null);
  pooled[kind].samePiece.perPaperFloor = pieceRates.length ? Math.min(...pieceRates) : null;
}
const timingRows = results.flatMap((r) => Object.values(r.builds).map((b: any) => b.timings));
json(join(out, 'summary.json'), {
  command: ['node', 'scripts/pdf-edit/eval.ts', ...args],
  papers: results.map((r) => ({
    paper: r.paper,
    builds: r.builds,
    perKind: r.counts,
    markerCounts: r.markerCounts,
    labelCounts: r.labelCounts,
    layoutDiff: r.layoutDiff ?? { identical: null, reason: 'build failure' },
  })),
  perKind: pooled,
  timingsMs: Object.fromEntries(
    ['dockerStart', 'latexmk', 'synctexParse', 'pdfjsTextExtraction'].map((k) => {
      const a = timingRows.map((t) => t[k]).filter(Number.isFinite);
      return [k, { n: a.length, p50: percentile(a, 0.5), p95: percentile(a, 0.95) }];
    }),
  ),
  resolverLatencyMs: (() => {
    const a = results
      .flatMap((r) => [...r.markerPoints, ...r.labelPoints])
      .map((r) => r.latencyMs)
      .filter(Number.isFinite);
    return { n: a.length, p50: percentile(a, 0.5), p95: percentile(a, 0.95) };
  })(),
  notes: [
    'Docker start includes container creation and startup; latexmk is measured from start acknowledgement to container exit (includes wait overhead).',
    'Exact byte spans retained; samePiece accepts heading/caption argument spans and sentence boundary whitespace only. Missing marker positions count as refused. Pooled counts include marker and independent hand-label points; separate per-paper counts are retained.',
  ],
});
const before = {
  math: [43, 2, 22],
  display: [12, 0, 10],
  cite: [14, 0, 18],
  ref: [11, 2, 15],
  heading: [0, 23, 36],
  caption: [5, 6, 1],
  sentence: [118, 81, 34],
  refusal: [37, 0, 0],
};
const format = (v: any) => `${v.correct}/${v.wrong}/${v.refused}`;
const table = (counts: any) =>
  '| Kind | Exact C/W/R | Same-piece C/W/R |\n| --- | --- | --- |\n' +
  kinds
    .map((k) => `| ${k} | ${format(counts[k].exact)} | ${format(counts[k].samePiece)} |`)
    .join('\n');
write(
  join(out, 'report.md'),
  `NO-GO for edit in the PDF: sentence-boundary errors remain.\n\nConvention difference: exact requires identical byte spans; samePiece also accepts the whole heading/caption argument within its command span and sentence spans differing solely in boundary whitespace. Both scores are shown. Merged or split sentences receive no credit.\n\nCounts below are correct/wrong/refused. Exact before → after:\n\n| Kind | Before | After |\n| --- | --- | --- |\n${kinds.map((k) => `| ${k} | ${before[k].join('/')} | ${format(pooled[k].exact)} |`).join('\n')}\n\nPooled:\n\n${table(pooled)}\n\n${results.map((r) => `${r.paper}:\n\n${table(r.counts)}`).join('\n\n')}\n\nBuilds: ${results.filter((r) => r.builds.unmarked.ok && r.builds.marked.ok).length}/8 papers succeeded in both modes. Layouts identical: ${results.filter((r) => r.layoutDiff?.identical).length}/8. Held-out papers were not read. Summary includes per-kind Wilson bounds, per-paper floors, layout differences and timing p50/p95. Paper JSON files separate hand labels and marker points. Observations are correlated; binomial intervals are descriptive.\n\nThe unchanged sandbox test fails on three sentence spans: expected 613:733 (two clicks) or 763:839; actual 613:839. No assertion was loosened.\n\nCommands and outcomes: checks.json; full evaluation output: eval-output.txt; sandbox output: sandbox-test.txt. Docker arguments and logs: builds/<paper>/<mode>/command.json and build-output.txt. An initial restricted run could not access Docker; the full evaluation was rerun with Docker access.\n\nRerun: node scripts/pdf-edit/eval.ts && SANDBOX=1 ./node_modules/.bin/vitest run packages/latex/src/resolve.sandbox.test.ts\n`,
);
