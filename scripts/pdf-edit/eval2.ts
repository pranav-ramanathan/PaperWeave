/* eslint-disable @typescript-eslint/no-explicit-any */
// Tuning-only evaluation. No directory discovery outside explicitly selected papers.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { spawnSync } from 'node:child_process';
import { comparePage, pageMatches, lookup } from './markmap.ts';

const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw Error('--out requires a directory');
const output = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : 'research/pdf-edit/results3');
const rerun = `node --experimental-strip-types scripts/pdf-edit/eval2.ts --out ${output} --check`;
const kinds = ['cite', 'math', 'display', 'refusal'];
const aliases: Record<string, string> = {
  'math-inline': 'math',
  'math-display': 'display',
  prose: 'sentence',
};
const fixtures = [
  'article-basic',
  'ams-multifile',
  'ieee-multifile',
  'real-biblatex-subfiles',
  'real-elsevier',
  'real-llncs',
  'real-tikz',
  'real-xelatex',
];
const json = (path: string, value: unknown) =>
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

/** eval.ts predates library exports and runs its driver on import. Import its helper
 * declarations as an in-memory ES module, with absolute imports. This reuses build,
 * pdf.js extraction, byte conversion, and same-piece scoring verbatim; no copied helper.
 * Fail closed if its declaration/driver boundaries change. No spike-1 outputs are touched.
 */
async function helpers() {
  const file = resolve('scripts/pdf-edit/eval.ts');
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf('const kinds =');
  const end = source.indexOf('mkdirSync(out, { recursive: true });');
  if (start < 0 || end < start) throw Error('eval.ts helper boundaries changed');
  const imports = source.slice(0, source.indexOf('const out ='));
  let library = imports + source.slice(start, end) + '\nexport { build, runPoint, score };';
  library = library.replace(
    /from ['"](\.[^'"]+)['"]/g,
    (_, specifier: string) => `from '${pathToFileURL(resolve(dirname(file), specifier)).href}'`,
  );
  library = library.replace(
    /import\(['"](\.[^'"]+)['"]\)/g,
    (_, specifier: string) => `import('${pathToFileURL(resolve(dirname(file), specifier)).href}')`,
  );
  return import(
    'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(library)).toString('base64')
  );
}
function wilson(successes: number, n: number) {
  if (!n) return null;
  const z = 1.959963984540054,
    p = successes / n,
    d = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) };
}
function stats(rows: any[], selectedKinds = kinds) {
  return Object.fromEntries(
    selectedKinds.map((kind) => {
      const r = rows.filter((r) => r.kind === kind),
        n = r.length;
      const correct = r.filter((r) => r.score === 'correct').length;
      const wrong = r.filter((r) => r.score === 'wrong').length;
      const refused = r.filter((r) => r.score === 'refused').length;
      const key = (e: any) => JSON.stringify([e.file, e.kind, e.from, e.to]);
      const pieces = new Set(r.filter((r) => !r.expected.refused).map((r) => key(r.expected)));
      const covered = new Set(
        r.filter((r) => r.score === 'correct' && !r.expected.refused).map((r) => key(r.expected)),
      );
      const correctInterval = wilson(correct, n),
        wrongInterval = wilson(wrong, n);
      return [
        kind,
        {
          n,
          correct,
          wrong,
          refused,
          refusalReasons: {
            pageNotMatched: r.filter((r) => r.score === 'refused' && r.pageMatched === false)
              .length,
            lookupRefused: r.filter((r) => r.score === 'refused' && r.pageMatched !== false).length,
          },
          wilson95: { correct: correctInterval, wrong: wrongInterval },
          correctLower95: correctInterval?.lower ?? null,
          wrongUpper95: wrongInterval?.upper ?? null,
          pieces: pieces.size,
          piecesCovered: covered.size,
          gate: kind !== 'refusal' && n >= 381 && wrong === 0 && (wrongInterval?.upper ?? 1) < 0.01,
        },
      ];
    }),
  );
}
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}
function prune(dir: string) {
  // Kept build artifacts are exactly PDFs and compressed SyncTeX; metadata lives in paper JSON.
  for (const path of walk(dir)) if (!/\.(pdf|synctex\.gz)$/.test(path)) rmSync(path);
  const empty = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true }))
      if (e.isDirectory()) empty(join(dir, e.name));
    if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true });
  };
  empty(dir);
}
function compact(summary: any) {
  for (const paper of summary.papers)
    for (const build of Object.values(paper.builds) as any[]) delete build.log;
  return summary;
}
function check(summary: any) {
  const checks: any[] = [];
  const record = (name: string, pass: boolean, details?: unknown) =>
    checks.push({ name, pass, details });
  record(
    '12 paper results; 4 tuning corpus2 papers',
    summary.papers.length === 12 && summary.papers.filter((p: any) => p.corpus2).length === 4,
  );
  record(
    'both builds succeeded on all papers',
    summary.papers.every((p: any) => p.builds.plain.ok && p.builds.marked.ok),
  );
  record(
    'page comparisons cover every plain/marked page',
    summary.papers.every(
      (p: any) =>
        p.pageMatch?.pages.length ===
        Math.max(p.builds.plain.pages ?? 0, p.builds.marked.pages ?? 0),
    ),
  );
  record(
    'four tuning label files scored',
    summary.papers.filter((p: any) => p.corpus2).every((p: any) => p.labelCount > 0),
  );
  record(
    'counts partition n',
    summary.papers.every((p: any) =>
      Object.values(p.perKind).every((s: any) => s.n === s.correct + s.wrong + s.refused),
    ),
  );
  record(
    'sentence before/after hand-label counts recorded',
    summary.resolver.before.sentence.n === 98 && summary.resolver.after.sentence.n === 98,
  );
  record(
    'build artifacts contain only PDF and SyncTeX',
    walk(join(output, 'builds')).every((f) => /\.(pdf|synctex\.gz)$/.test(f)),
  );
  for (const [name, args] of [
    ['prettier', ['--check', 'scripts/pdf-edit/eval2.ts']],
    ['eslint', ['scripts/pdf-edit/eval2.ts']],
    [
      'tsc',
      [
        '--ignoreConfig',
        '--noEmit',
        '--skipLibCheck',
        '--allowImportingTsExtensions',
        '--module',
        'nodenext',
        '--target',
        'es2022',
        '--types',
        'node',
        'scripts/pdf-edit/eval2.ts',
      ],
    ],
  ] as [string, string[]][]) {
    const run = spawnSync(`./node_modules/.bin/${name}`, args, {
      encoding: 'utf8',
      maxBuffer: 8 << 20,
    });
    record(name, run.status === 0, {
      command: [`./node_modules/.bin/${name}`, ...args],
      exit: run.status,
      output: run.stdout + run.stderr,
    });
  }
  return checks;
}
function report(summary: any) {
  const baseline = JSON.parse(readFileSync('research/pdf-edit/results2/summary.json', 'utf8'));
  const comparison =
    '| Kind | results2 n/correct/wrong/refused | results3 n/correct/wrong/refused | Page not matched | Lookup refused |\n| --- | --- | --- | ---: | ---: |\n' +
    kinds
      .map((k) => {
        const a = baseline.perKind[k],
          b = summary.perKind[k];
        const counts = (s: any) => [s.n, s.correct, s.wrong, s.refused].join('/');
        return `| ${k} | ${counts(a)} | ${counts(b)} | ${b.refusalReasons.pageNotMatched} | ${b.refusalReasons.lookupRefused} |`;
      })
      .join('\n');
  const table = (counts: any) =>
    '| Kind | n | Correct | Wrong | Refused | Correct LB95 | Wrong UB95 | Pieces covered | Gate |\n| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |\n' +
    kinds
      .map((k) => {
        const s = counts[k],
          pct = (n: number | null) => (n === null ? '—' : `${(n * 100).toFixed(2)}%`);
        return `| ${k} | ${s.n} | ${s.correct} | ${s.wrong} | ${s.refused} | ${pct(s.correctLower95)} | ${pct(s.wrongUpper95)} | ${s.piecesCovered}/${s.pieces} | ${s.gate ? 'pass' : 'no'} |`;
      })
      .join('\n');
  writeFileSync(
    join(output, 'report.md'),
    `# Spike-3 tuning evaluation\n\nTuning gate passed kinds: ${['cite', 'math', 'display'].filter((k) => summary.perKind[k].gate).join(', ') || 'none'}. This is tuning evidence only; the sealed gate belongs to v-gate.\n\n${table(summary.perKind)}\n\n## Comparison with results2\n\n${comparison}\n\nThe gate requires zero wrong in at least 381 clicks per kind and a Wilson 95% wrong upper bound below 1%. Refusals count in n. Refusal clicks are scored correct when refused, wrong when answered. Counts are corpus2 tuning labels only; the eight fixtures are separate layout and resolver regressions. Clicks are correlated and intervals are descriptive. No held-out paper source or label was read.\n\n${summary.papers.map((p: any) => `## ${p.paper}\n\n${table(p.perKind)}\n\nPage matches: ${p.pageMatch?.matched ?? 0}/${p.pageMatch?.pages.length ?? 0}; largest paired-item shift on unmatched pages: ${p.pageMatch?.largestUnmatchedShift ?? 'unavailable'} pt.\n\nBuilds: ${JSON.stringify(p.builds)}\n`).join('\n')}\n## Resolver hand labels\n\nSentence same-piece wrong: **${summary.resolver.before.sentence.wrong} before → ${summary.resolver.after.sentence.wrong} after** (${summary.resolver.after.sentence.n} tuning hand clicks). Before is the published spike-1 tuning hand-label baseline, docs/pdf-edit-spike.md table (b), not a fresh execution of the old resolver; that uncommitted implementation has no HEAD version. After is resolvePoint on the plain build using eval.ts runPoint and same-piece score, without marker-truth clicks.\n\n${JSON.stringify(summary.resolver, null, 2)}\n\n## Commands and checks\n\nEvaluation: ${rerun}\n\nThe imported eval.ts build helper records exact Docker argv per build in the paper JSON. It uses docker create/start/wait/logs/rm with the same network-none, read-only, resource-limited sandbox flags as compile.ts; its latexmk wall time runs from start acknowledgement through docker wait (includes wait overhead). Pass counts count latexmk applying the pdf/xe/lualatex rule. PDF extraction and SyncTeX parsing are reused verbatim. Build logs and command metadata are captured in papers/*.json, then build directories are pruned to PDFs and .synctex.gz. Largest shift compares equal-string items at corresponding indices; text/count differences also invalidate a page.\n\n${summary.checks.map((c: any) => `- ${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.details ? `: ${JSON.stringify(c.details)}` : ''}`).join('\n')}\n\nOutputs: summary.json, report.md, papers/<paper>.json, builds/<paper>/{plain,marked}/.\n\nRerun checks and evaluation: \`${rerun}\`\n`,
  );
}
mkdirSync(join(output, 'papers'), { recursive: true });
mkdirSync(join(output, 'builds'), { recursive: true });
if (process.argv.includes('--checks-only')) {
  const summary = compact(JSON.parse(readFileSync(join(output, 'summary.json'), 'utf8')));
  summary.checkCommand = rerun.replace('--check', '--checks-only');
  summary.checks = check(summary);
  json(join(output, 'summary.json'), summary);
  report(summary);
  console.log(summary.checks);
  if (summary.checks.some((c: any) => !c.pass)) process.exitCode = 1;
} else {
  const { build, runPoint, score } = await helpers();
  const corpus = JSON.parse(readFileSync('research/pdf-edit/corpus2.json', 'utf8'));
  const selected = corpus.papers.filter((p: any) => p.heldOut === false);
  if (selected.length !== 4) throw Error('Expected exactly four tuning corpus2 papers');
  const papers = [
    ...selected.map((p: any) => ({ ...p, corpus2: true })),
    ...fixtures.map((name) => ({
      dir: `fixtures/${name}`,
      rootFile: `fixtures/${name}/main.tex`,
      engine: name === 'real-xelatex' ? 'xelatex' : 'pdflatex',
      corpus2: false,
    })),
  ];
  const results: any[] = [];
  for (const p of papers) {
    // Defense in depth before any copy/read of a paper or its labels.
    if (p.heldOut || p.dir.split('/').includes('heldout') || /real-(acm|natbib)$/.test(p.dir))
      throw Error('Sealed paper rejected');
    const name = basename(p.dir),
      result: any = { paper: name, corpus2: p.corpus2, builds: {}, clicks: [], resolverClicks: [] };
    console.log(`Evaluating ${name}`);
    const builds: Record<string, any> = {};
    for (const mode of ['plain', 'marked']) {
      const dir = join(output, 'builds', name, mode);
      try {
        builds[mode] = await build(p, mode === 'marked', dir);
        result.builds[mode] = {
          ok: true,
          pages: builds[mode].pages.length,
          timingsMs: builds[mode].timings,
        };
      } catch (e) {
        result.builds[mode] = { ok: false, error: String(e) };
      }
      const logPath = join(dir, 'build-output.txt');
      try {
        const log = readFileSync(logPath, 'utf8');
        result.builds[mode].passes = (
          log.match(/^Latexmk: applying rule '(?:pdf|xe|lua)latex'/gm) ?? []
        ).length;
        result.builds[mode].log = log;
        result.builds[mode].command = JSON.parse(readFileSync(join(dir, 'command.json'), 'utf8'));
      } catch {
        /* A Docker failure may occur before either diagnostic file is written. */
      }
      prune(dir);
    }
    const plain = builds.plain,
      marked = builds.marked;
    if (plain && marked) {
      const pages = Array.from(
        { length: Math.max(plain.pages.length, marked.pages.length) },
        (_, i) => {
          const a = plain.pages[i],
            b = marked.pages[i];
          return {
            page: i + 1,
            ...(a && b
              ? { ...comparePage(a.items, b.items), matches: pageMatches(a.items, b.items) }
              : { matches: false, maxShift: null, why: 'page absent in one build' }),
          };
        },
      );
      result.pageMatch = {
        pages,
        matched: pages.filter((p) => p.matches).length,
        largestUnmatchedShift: Math.max(
          0,
          ...pages.filter((p) => !p.matches).map((p) => p.maxShift ?? 0),
        ),
      };
    }
    const labelPath = `research/pdf-edit/${p.corpus2 ? 'labels2' : 'labels'}/${name}.json`;
    const labels = JSON.parse(readFileSync(labelPath, 'utf8'));
    result.labelCount = labels.points.length;
    if (p.corpus2) {
      const marks =
        marked?.marks.map((m: any) => ({
          ...m,
          ...marked.pieces.find((piece: any) => piece.id === m.id),
        })) ?? [];
      result.markerPieces = marked?.pieces.length ?? 0;
      result.emittedMarkers = marks.length;
      result.clicks = labels.points.map((point: any) => {
        const expected = {
          ...point.expected,
          kind: aliases[point.expected.kind] ?? point.expected.kind,
        };
        const matched = result.pageMatch?.pages[point.page - 1]?.matches;
        const actual = matched
          ? lookup(marks, point.page, point.x, point.y, marked.pages[point.page - 1].items)
          : { refused: true, why: 'plain/marked page did not match or build unavailable' };
        return {
          ...point,
          expected,
          actual,
          kind: expected.refused ? 'refusal' : expected.kind,
          pageMatched: Boolean(matched),
          score: score(expected, actual),
        };
      });
    } else if (plain) {
      result.resolverClicks = labels.points.map((point: any) => {
        const row = runPoint(plain, point, {
          ...point.expected,
          kind: aliases[point.expected.kind] ?? point.expected.kind,
        });
        return { ...row, score: row.samePiece };
      });
    }
    result.perKind = stats(result.clicks);
    result.resolverPerKind = stats(result.resolverClicks, [
      'cite',
      'math',
      'display',
      'ref',
      'heading',
      'caption',
      'sentence',
      'refusal',
    ]);
    results.push(result);
    json(join(output, 'papers', name + '.json'), result);
    console.log(
      `${name}: ${result.pageMatch?.matched ?? 0}/${result.pageMatch?.pages.length ?? 0} pages matched`,
    );
  }
  // Prefix piece identities with paper when pooling: main.tex byte spans repeat between papers.
  const pooled = results
    .filter((r) => r.corpus2)
    .flatMap((r) =>
      r.clicks.map((c: any) => ({
        ...c,
        expected: { ...c.expected, file: `${r.paper}/${c.expected.file}` },
      })),
    );
  const summary: any = {
    command: rerun,
    tolerancePt: 0.05,
    papers: results.map(({ clicks: _clicks, resolverClicks: _resolverClicks, ...r }) => r),
    perKind: stats(pooled),
    resolver: {
      before: {
        provenance: 'docs/pdf-edit-spike.md table (b), tuning hand labels, same piece',
        sentence: { n: 98, correct: 86, wrong: 11, refused: 1 },
      },
      after: stats(
        results.flatMap((r) => r.resolverClicks),
        ['cite', 'math', 'display', 'ref', 'heading', 'caption', 'sentence', 'refusal'],
      ),
    },
    checks: [],
  };
  compact(summary);
  if (process.argv.includes('--check')) summary.checks = check(summary);
  json(join(output, 'summary.json'), summary);
  report(summary);
  if (summary.checks.some((c: any) => !c.pass)) process.exitCode = 1;
}
