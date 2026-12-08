// Turn an uploaded ZIP into one paper, or several if the archive holds several.
// shortcut: runs inside the request. A paper of 2,000 files, the most allowed, takes a few
// seconds (docs/benchmarks.md). Move it onto a job queue if a deployment cuts requests off
// sooner than imports take there.
import {
  coverage,
  DEFAULT_TRANSPARENT,
  decodeFile,
  type Graph,
  includeGraph,
  parse,
  proseEnvs,
  reachesClass,
  readyMadeBbls,
  type Spelling,
  spellingOf,
  uncomment,
} from '@paperweave/latex';
import type pg from 'pg';
import { type Entry, type Limits, LIMITS, readZip, type Skipped, texName } from './archive.ts';
import { authorize } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import { type Db, transaction } from './db.ts';
import { AppError } from './errors.ts';
import { setRootFile, TEXT_FILE } from './files.ts';
import { id, mayStartPapers, oneLine, type Project } from './projects.ts';
import {
  carriedRoot,
  exportReview,
  importReview,
  REVIEW_FILE,
  type ReviewImport,
} from './reviewdata.ts';
import { cutRevision, exportRevision, exportRevisionStream } from './revisions.ts';

const MAX_PROJECTS = 50;

export type Compiler = 'pdflatex' | 'xelatex' | 'lualatex';
export type FileReport = {
  path: string;
  /** Why the file cannot be opened as text, if it cannot. */
  readonly?: 'binary' | 'not-utf8' | 'mixed-newlines';
  /** For .tex files the visual editor opens: how many source characters are editable text. */
  visual?: { editable: number; raw: number };
  /** A file of definitions, read before the document body: shown, edited in source only. */
  sourceOnly?: boolean;
};
export type ImportReport = {
  root: string;
  otherRoots: string[];
  compiler: Compiler;
  files: FileReport[];
  skipped: Skipped[];
  /** `near`: a file of the paper the name matches but for letter case. Absent in reports stored before it existed. */
  missing: { from: string; target: string; near?: string }[];
  dynamic: { from: string; target: string }[];
  cycles: string[][];
  notes: string[];
  /** Files LaTeX cannot name (% # " { or } in the path), sorted. Absent in reports stored before it existed. */
  unnamable?: string[];
  /** How many more files were left out than `skipped` lists (it holds `SKIPPED_SHOWN`). Absent when none, and in reports stored before it existed. */
  skippedMore?: number;
  /** What was brought in of the review data the archive held, if it held any. */
  review?: ReviewImport;
  /**
   * The spelling the paper is checked in from the start, when the paper itself shows which: by
   * its words, or by what its preamble asks babel or polyglossia for. Absent when it shows
   * neither (the paper starts as every new paper does), and in reports stored before it existed.
   */
  spelling?: { language: Spelling; by: 'words' | 'preamble' };
};
export type ProjectFile = {
  id: string;
  path: string;
  size: number;
  digest: string;
  readonly: string | null;
};

const isRoot = (text: string) =>
  text.includes('\\documentclass') && text.includes('\\begin{document}');
const dirOf = (path: string) =>
  path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';

const ENGINE_OF: Record<string, Compiler> = {
  luacode: 'lualatex',
  luatexja: 'lualatex',
  luatextra: 'lualatex',
  fontspec: 'xelatex',
  xeCJK: 'xelatex',
  'unicode-math': 'xelatex',
  polyglossia: 'xelatex',
  ctex: 'xelatex',
  ctexart: 'xelatex',
  ctexrep: 'xelatex',
  ctexbook: 'xelatex',
  ctexbeamer: 'xelatex',
};
const LOADS =
  /\\(?:usepackage|RequirePackage|documentclass|LoadClass)\*?(?:\[[^\]]*\])?\s*\{([^{}]*)\}/g;
// A test of which engine runs, as classes and styles write it: iftex's switches, or \ifx and
// \ifdefined on a primitive only one engine has.
const ENGINE_TEST =
  /^\\(?:if(?:xetex|luatex|tutex|XeTeX|LuaTeX|PDFTeX|pdftex|xetexorluatex)|if(?:x|defined)\s*\\(?:XeTeXversion|XeTeXrevision|directlua|luatexversion|pdftexversion))(?![A-Za-z@])/;
// A conditional, or \fi. Not a name being declared or defined (`\newif\iffoo`, `\let\ifa\ifb`,
// `\def\iffoo`, `{\iffoo}`), nor a macro whose branches are braced (`\ifthenelse{`, `\ifbool{`).
const CONDITIONAL =
  /(?<!\\(?:newif|[gex]?def|let(?:\s*\\[A-Za-z@]+\s*=?)?)\s*)\\(?:fi(?![A-Za-z@])|if[A-Za-z@]*(?![A-Za-z@{}[*]))/g;
const ERROR =
  /\\(?:PackageError|ClassError|GenericError|@latex@error|errmessage|msg_(?:error|fatal|critical):)/;

/**
 * A class or style without its engine tests, each cut from the test to the \fi that ends it:
 * what it loads there, it loads under one engine only (acmart.cls loads unicode-math under
 * XeTeX and LuaTeX, and builds with pdfLaTeX). A test whose \fi is not found is kept, and a file
 * whose engine tests stop with an error under some engine is kept whole: it does not build on
 * every engine, so what it loads under the others chooses.
 */
function outsideEngineTests(text: string): string {
  let kept = '';
  let from = 0; // where the text not yet kept or cut starts
  let open = 0; // where the engine test being read starts
  let depth = 0; // conditionals open since it, itself included
  for (const m of text.matchAll(CONDITIONAL)) {
    if (m[0] !== '\\fi') {
      if (depth) depth++;
      else if (ENGINE_TEST.test(text.slice(m.index, m.index + 40))) [open, depth] = [m.index, 1];
    } else if (depth && --depth === 0) {
      if (ERROR.test(text.slice(open, m.index))) return text;
      kept += text.slice(from, open);
      from = m.index + m[0].length;
    }
  }
  return kept + text.slice(from);
}

/**
 * `% !TEX program = xelatex`, or else packages that only work on one engine, loaded in the
 * preamble: the root's, the files it reads before \begin{document}, and the paper's own
 * styles and classes those load. Comments do not count, nor what a style or class loads only
 * under one engine.
 */
function compilerFor(texts: Record<string, string>, root: string, graph: Graph): Compiler {
  const magic = /^%\s*!TEX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(texts[root])?.[1].toLowerCase();
  if (magic === 'xelatex' || magic === 'lualatex' || magic === 'pdflatex') return magic;
  const rootText = uncomment(texts[root]);
  const body = rootText.indexOf('\\begin{document}');
  const scanned = new Set<string>(graph.preamble);
  // Support files (styles, classes) the preamble files load, and those they load in turn.
  const queue = [root, ...graph.preamble];
  for (let from = queue.shift(); from !== undefined; from = queue.shift())
    for (const e of graph.edges)
      if (
        e.from === from &&
        e.kind === 'support' &&
        /\.(sty|cls)$/.test(e.to) &&
        !scanned.has(e.to)
      ) {
        scanned.add(e.to);
        queue.push(e.to);
      }
  const found = new Set<Compiler>();
  const scan = (text: string) => {
    for (const m of text.matchAll(LOADS))
      for (const name of m[1].split(',')) {
        const engine = ENGINE_OF[name.trim()];
        if (engine) found.add(engine);
      }
  };
  scan(body < 0 ? rootText : rootText.slice(0, body));
  for (const p of scanned)
    if (p !== root) {
      const text = uncomment(texts[p] ?? '');
      scan(/\.(sty|cls)$/.test(p) ? outsideEngineTests(text) : text);
    }
  return found.has('lualatex') ? 'lualatex' : found.has('xelatex') ? 'xelatex' : 'pdflatex';
}

const NO_ROOT =
  'No file here has \\begin{document} with a \\documentclass before it, in that file or in a file it \\inputs.';

type ArchivePaper = {
  dir: string;
  name: string;
  entries: Entry[];
  skipped: Skipped[];
  note?: string;
};

/** Every file that could be a paper's root: with \\begin{document} and a \\documentclass, or reaching one. */
function rootCandidates(texts: Record<string, string>, paths: ReadonlySet<string>): string[] {
  const tex = Object.keys(texts).filter((p) => /\.(tex|ltx)$/i.test(p));
  const direct = tex.filter((p) => isRoot(texts[p]));
  return direct.length ? direct : tex.filter((p) => reachesClass(texts, p, paths));
}

/**
 * The .bbl files `readZip` set aside because the archive has a .bib, put back where a paper needs
 * them: it reads one by name, or names a .bib that is not in the archive (so the .bbl cannot be
 * made again). See `readyMadeBbls`. The rows for them leave `skipped`.
 */
export function keepBbls(
  entries: Entry[],
  bbl: Entry[],
  skipped: Skipped[],
): { entries: Entry[]; skipped: Skipped[] } {
  if (!bbl.length) return { entries, skipped };
  const all = [...entries, ...bbl];
  const texts: Record<string, string> = {};
  for (const e of entries) {
    if (!TEXT_FILE.test(e.path)) continue;
    const d = decodeFile(e.bytes);
    if (d.editable) texts[e.path] = d.text;
  }
  const paths = all.map((e) => e.path);
  const need = new Set<string>();
  for (const r of rootCandidates(texts, new Set(paths)))
    for (const b of readyMadeBbls(texts, r, paths)) need.add(b.path);
  const keep = bbl.filter((e) => need.has(e.path));
  if (!keep.length) return { entries, skipped };
  return {
    entries: [...entries, ...keep],
    skipped: skipped.filter((s) => !keep.some((e) => e.path === s.path)),
  };
}

/**
 * Split an archive into the papers it holds. One wrapping folder is removed. If root files sit in
 * different top-level folders (an "export all projects" archive), each folder is a paper. If one
 * folder holds the root but the archive has usable files outside it (`src/main.tex` reaching for
 * `../figures`), the whole archive is the paper, so that what the root reaches for is there.
 * Among several papers, one that reads files outside its folder (`../figures/a`, `\graphicspath`,
 * a `.sty`, `\bibliography`) keeps the archive's layout and gets its own copy of those shared
 * files, with a note saying so; a paper that reads none of them is its folder alone, as before.
 */
export function papers(entries: Entry[], skipped: Skipped[]): ArchivePaper[] {
  const text = new Map<string, string>();
  const unreadable: string[] = [];
  for (const e of entries) {
    if (!TEXT_FILE.test(e.path)) continue;
    const d = decodeFile(e.bytes);
    if (d.editable) text.set(e.path, d.text);
    else if (d.reason === 'not-utf8' && /\.(tex|ltx)$/i.test(e.path)) unreadable.push(e.path);
  }
  const asObject = Object.fromEntries(text);
  const everything = new Set(entries.map((e) => e.path));
  const roots = rootCandidates(asObject, everything);
  if (!roots.length) {
    // A main file saved as Latin-1 is not text the editors can open. Look at it as Latin-1 for
    // this one question, so that the refusal can say what is wrong with it.
    const latin = unreadable
      .filter((p) =>
        isRoot(Buffer.from(entries.find((e) => e.path === p)!.bytes).toString('latin1')),
      )
      .sort()[0];
    throw new AppError(
      'invalid_input',
      latin
        ? `This ZIP cannot be imported: ${latin} is the paper's main file, but it is not UTF-8 text (it may be Latin-1). Save it as UTF-8, change \\usepackage[latin1]{inputenc} to utf8, and import again.`
        : NO_ROOT,
    );
  }
  // The folders that hold a root file and are not inside another such folder.
  const tops = [...new Set(roots.map(dirOf))].filter(
    (d, _, all) => !all.some((o) => o !== d && d.startsWith(o)),
  );
  if (tops.length > MAX_PROJECTS)
    throw new AppError('invalid_input', `This ZIP holds more than ${MAX_PROJECTS} papers.`);
  if (tops.length === 1 && tops[0] !== '' && entries.some((e) => !e.path.startsWith(tops[0]))) {
    const wrapper = wrapperOf(entries);
    return [
      {
        dir: wrapper,
        name: wrapper.replace(/\/$/, ''),
        entries: entries.map((e) => ({ path: e.path.slice(wrapper.length), bytes: e.bytes })),
        skipped: skipped.map((s) =>
          s.path.startsWith(wrapper) ? { ...s, path: s.path.slice(wrapper.length) } : s,
        ),
      },
    ];
  }
  const outside = entries.filter((e) => !tops.some((t) => e.path.startsWith(t)));
  for (const e of outside) skipped.push({ path: e.path, reason: SHARED });
  const outsidePaths = new Set(outside.map((e) => e.path));
  const wrapper = wrapperOf(entries);
  const unwrap = <T extends { path: string }>(x: T): T =>
    x.path.startsWith(wrapper) ? { ...x, path: x.path.slice(wrapper.length) } : x;
  return tops.map((dir) => {
    const name = dir.replace(/\/$/, '').split('/').pop() ?? '';
    // Does a root of this paper read a file that sits outside every paper?
    const reads =
      outside.length > 0 &&
      roots
        .filter((r) => r.startsWith(dir))
        .some((r) =>
          includeGraph(asObject, r, [...everything]).edges.some((e) => outsidePaths.has(e.to)),
        );
    if (!reads)
      return {
        dir,
        name,
        entries: entries
          .filter((e) => e.path.startsWith(dir))
          .map((e) => ({ path: e.path.slice(dir.length), bytes: e.bytes })),
        // Each paper's report lists what was left out of it, and what sat outside every paper.
        skipped: skipped.filter(
          (s) => s.path.startsWith(dir) || !tops.some((t) => s.path.startsWith(t)),
        ),
      };
    return {
      dir,
      name,
      entries: entries
        .filter((e) => e.path.startsWith(dir) || outsidePaths.has(e.path))
        .map((e) => unwrap({ path: e.path, bytes: e.bytes })),
      // What it was given is not "shared" for it; what was dropped for another reason still is.
      skipped: skipped
        .filter(
          (s) =>
            s.path.startsWith(dir) ||
            (!tops.some((t) => s.path.startsWith(t)) && s.reason !== SHARED),
        )
        .map(unwrap),
      note: `This archive holds several papers that share files. This paper reads some of them, so it has its own copy of them and keeps its folder (${dir.slice(wrapper.length)}), so that paths such as ../ still lead to them. A change to a shared file here does not change the other papers.`,
    };
  });
}

const SHARED = 'shared between the papers in this archive: add it to each paper that needs it';

/** The folder every file shares, if there is one: that is the wrapper, and only that goes. */
function wrapperOf(entries: Entry[]): string {
  const first = entries[0].path.split('/')[0] + '/';
  return entries.every((e) => e.path.startsWith(first)) ? first : '';
}

/** The one line that opens the import report, from facts the report already holds. */
export function summarizeImport(r: ImportReport): string {
  let editable = 0;
  let raw = 0;
  for (const f of r.files)
    if (f.visual) {
      editable += f.visual.editable;
      raw += f.visual.raw;
    }
  const share = editable + raw ? Math.round((100 * editable) / (editable + raw)) : 0;
  const sourceOnly = r.files.filter((f) => f.sourceOnly).length;
  return `Imported ${r.files.length} ${r.files.length === 1 ? 'file' : 'files'}: root ${r.root}, compiler ${r.compiler}, ${share}% of body prose editable visually, ${sourceOnly} source-only ${sourceOnly === 1 ? 'file' : 'files'}.`;
}

/** The most rows of left-out files a report lists; the rest are only counted. */
export const SKIPPED_SHOWN = 200;
const GENERIC_REASON = 'not a file type a paper uses';

/** What an archive's files amount to as a paper: its root, compiler, and what can be edited how. */
export function describeImport(
  entries: Entry[],
  skipped: Skipped[] = [],
): { report: ImportReport; meta: Map<string, ReturnType<typeof decodeFile>> } {
  const meta = new Map<string, ReturnType<typeof decodeFile>>();
  const texts: Record<string, string> = {};
  for (const e of entries) {
    if (!TEXT_FILE.test(e.path)) continue;
    const d = decodeFile(e.bytes);
    meta.set(e.path, d);
    if (d.editable) texts[e.path] = d.text;
  }
  const paths = entries.map((e) => e.path);
  const tex = Object.keys(texts).filter((p) => /\.(tex|ltx)$/i.test(p));
  const direct = tex.filter((p) => isRoot(texts[p]));
  const found = direct.length ? direct : tex.filter((p) => reachesClass(texts, p, new Set(paths)));
  // Of two files that could be the paper, the one that brings in more of the others is it.
  const reach = new Map(found.map((p) => [p, includeGraph(texts, p, paths).edges.length]));
  const candidates = found.sort(
    (a, b) =>
      a.split('/').length - b.split('/').length ||
      +!/main\./.test(a) - +!/main\./.test(b) ||
      reach.get(b)! - reach.get(a)! ||
      a.localeCompare(b),
  );
  const root = candidates[0];
  const graph = includeGraph(texts, root, paths);
  const notes: string[] = [
    'A ZIP holds files only. Comments, history and sharing settings from where it came from are not in it.',
  ];
  const bbls = entries.map((e) => e.path).filter((p) => /\.bbl$/i.test(p));
  if (bbls.length && !entries.some((e) => /\.bib$/i.test(e.path)))
    notes.push(
      `The bibliography came ready-made (${bbls.map((p) => p.split('/').pop()).join(', ')}), with no .bib file: its entries can be cited. To change it, upload a new copy with "Replace the file of this name" ticked.`,
    );
  if (bbls.length && entries.some((e) => /\.bib$/i.test(e.path)))
    for (const b of readyMadeBbls(texts, root, paths)) {
      const name = b.path.split('/').pop();
      notes.push(
        b.lacks.length
          ? `${name} was kept as the bibliography: the paper names a .bib file that is not in this ZIP (${b.lacks.join(', ')}), so it cannot be made again here. Its entries can be cited. To change it, add that .bib file, or upload a new copy with "Replace the file of this name" ticked.`
          : `${name} was kept: the paper reads it by name.`,
      );
    }
  // Read from the full list, before it is cut for the report.
  const hasLatexmkrc = skipped.some((s) => s.reason.startsWith('build script'));
  let shown = skipped;
  let skippedMore = 0;
  if (skipped.length > SKIPPED_SHOWN) {
    // Rows with a reason worth reading come first; the stable sort keeps archive order otherwise.
    const rank = (s: Skipped) => (s.reason === GENERIC_REASON ? 1 : 0);
    shown = skipped
      .map((s, i) => ({ s, i }))
      .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
      .slice(0, SKIPPED_SHOWN)
      .map((x) => x.s);
    skippedMore = skipped.length - SKIPPED_SHOWN;
  }
  if (hasLatexmkrc)
    notes.push(
      'The project has a latexmkrc. PaperWeave never runs it, so anything it sets up is not applied.',
    );
  const packages = (names: string) =>
    new RegExp(`\\\\usepackage(\\[[^\\]]*\\])?\\{[^}]*\\b(${names})\\b`).test(
      Object.values(texts).join('\n'),
    );
  if (packages('minted'))
    notes.push(
      'The paper loads minted, which runs a program during the build. PaperWeave never runs one, so the paper will not build until the code is set another way, for example with the listings package.',
    );
  if (packages('pythontex|shellesc'))
    notes.push(
      'The project uses a package that runs external programs (shell escape). That is turned off, so those parts will not build.',
    );
  // EPS needs Ghostscript (XeLaTeX) or shell escape (pdfLaTeX, LuaLaTeX); the build has neither.
  // A paper that ships the PDF epstopdf makes, "fig-eps-converted-to.pdf", is fine.
  const compiler = compilerFor(texts, root, graph);
  const eps = [...new Set(graph.edges.map((e) => e.to))].filter(
    (p) => /\.eps$/i.test(p) && !paths.includes(p.replace(/\.eps$/i, '') + '-eps-converted-to.pdf'),
  );
  if (eps.length)
    notes.push(
      `${eps.length === 1 ? `The picture ${eps[0]} is an EPS file` : `${eps.length} pictures are EPS files (${eps.slice(0, 3).join(', ')}${eps.length > 3 ? ', ...' : ''})`}, which ${compiler === 'xelatex' ? 'XeLaTeX cannot convert here: the build fails' : `${compiler === 'lualatex' ? 'LuaLaTeX' : 'pdfLaTeX'} cannot place here: the PDF has a box with the name instead`}. Convert ${eps.length === 1 ? 'it' : 'them'} to PDF.`,
    );
  const mixed = [...meta]
    .filter(([, d]) => d.editable && d.meta.mixed)
    .map(([p]) => p)
    .sort();
  if (mixed.length)
    notes.push(
      `Line endings are mixed in ${mixed.slice(0, 10).join(', ')}${mixed.length > 10 ? `, and ${mixed.length - 10} more` : ''}: each is kept as it is until it is edited here, then written with one style.`,
    );
  // The paper's own theorem environments are prose in the editor too: count them the same way.
  const set = new Set([...DEFAULT_TRANSPARENT, ...proseEnvs(texts, root)]);
  // British or American: by the prose of the files the body reads, or else by the preamble (the
  // root's, and the files it reads before \\begin{document}).
  const start = uncomment(texts[root]);
  const spelling = spellingOf(
    graph.order
      .filter((p) => /\.(tex|ltx)$/i.test(p) && !graph.preamble.includes(p))
      .map((p) => texts[p] ?? ''),
    [
      start.slice(0, Math.max(0, start.indexOf('\\begin{document}'))),
      ...graph.preamble.map((p) => uncomment(texts[p] ?? '')),
    ].join('\n'),
    set,
  );
  if (spelling)
    notes.push(
      `Spelling was set to ${spelling.language === 'en-US' ? 'American' : 'British'} English: ${spelling.by === 'words' ? 'that is how most of the words that differ between the two are spelt in the paper' : 'that is what the preamble asks for'}. Language, further down this page, changes it.`,
    );
  const files = entries
    .map((e): FileReport => {
      const d = meta.get(e.path);
      if (!d) return { path: e.path, readonly: 'binary' };
      if (!d.editable) return { path: e.path, readonly: d.reason };
      if (!/\.(tex|ltx)$/i.test(e.path) || !graph.order.includes(e.path)) return { path: e.path };
      if (graph.preamble.includes(e.path)) return { path: e.path, sourceOnly: true };
      const c = coverage(parse(d.text, set));
      return { path: e.path, visual: { editable: c.editable, raw: c.raw + c.frozen } };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  return {
    meta,
    report: {
      root,
      otherRoots: candidates.slice(1),
      compiler,
      files,
      skipped: shown,
      ...(skippedMore ? { skippedMore } : {}),
      missing: graph.missing,
      dynamic: graph.dynamic,
      cycles: graph.cycles,
      notes,
      unnamable: paths.filter((p) => texName(p)).sort(),
      ...(spelling ? { spelling } : {}),
    },
  };
}

/** Import a ZIP as new papers owned by the user. Nothing is created unless the whole archive is sound. */
export async function importZip(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  zip: Uint8Array,
  fallbackName: string,
  limits: Limits = LIMITS,
): Promise<Project[]> {
  const read = await readZip(zip, limits);
  const { review } = read;
  const { entries, skipped } = keepBbls(read.entries, read.bbl, read.skipped);
  const found = papers(entries, skipped).map((p) => ({
    ...p,
    ...describeImport(p.entries, p.skipped),
  }));
  for (const p of found) if (p.note) p.report.notes.push(p.note);
  await mayStartPapers(pool, userId, found.length, limits.papersPerHour);
  // Blobs first: they are content-addressed, so a failure later leaves nothing that matters behind.
  // Sixteen at a time. One after another, a paper of two thousand files took eight and a half
  // seconds to import; this way, three and a half.
  const digests = new Map<Uint8Array, string>();
  const all = found.flatMap((p) => p.entries);
  for (let i = 0; i < all.length; i += 16)
    await Promise.all(
      all.slice(i, i + 16).map(async (e) => digests.set(e.bytes, await store.put(e.bytes))),
    );
  const made = await transaction(pool, async (db) => {
    const created: Project[] = [];
    for (const p of found) {
      // One paper is named after the ZIP it came in. Several keep the names of their folders.
      // A name taken from a file or folder is put on one line rather than refused.
      const name = (
        oneLine((found.length === 1 ? fallbackName || p.name : p.name || fallbackName) ?? '') ||
        'Imported paper'
      ).slice(0, 200);
      const project = (
        await db.query(
          'insert into projects (name, compiler, language) values ($1, $2, $3) returning id, name',
          // No sign of either spelling in the paper: what every new paper starts with.
          [name, p.report.compiler, p.report.spelling?.language ?? 'en-GB'],
        )
      ).rows[0];
      await db.query(
        "insert into project_members (project_id, user_id, role) values ($1, $2, 'owner')",
        [project.id, userId],
      );
      for (const e of p.entries) {
        const d = p.meta.get(e.path);
        const text = d?.editable ? d.meta : null;
        const { rows } = await db.query(
          `insert into files (project_id, path, digest, size, eol, bom, readonly_reason)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [
            project.id,
            e.path,
            digests.get(e.bytes),
            e.bytes.length,
            text?.eol ?? null,
            text?.bom ?? null,
            text ? null : d ? (d as { reason: string }).reason : 'binary',
          ],
        );
        if (e.path === p.report.root)
          await db.query('update projects set root_file_id = $2 where id = $1', [
            project.id,
            rows[0].id,
          ]);
      }
      await db.query('insert into import_reports (project_id, report) values ($1, $2)', [
        project.id,
        JSON.stringify(p.report),
      ]);
      created.push({ ...project, role: 'owner' });
    }
    return created;
  });
  // Review data that came with a paper is brought in once the paper is there to place it in.
  for (const [i, p] of found.entries()) {
    const data = review.find((r) => r.path === `${p.dir}${REVIEW_FILE}`);
    if (!data) continue;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(Buffer.from(data.bytes).toString('utf8'));
    } catch {
      // Reported by importReview as unreadable.
    }
    // All or nothing for this paper's review: one that cannot be written in full leaves none of
    // it, and the paper, which is already there, still comes in. The error is not logged: it can
    // carry words from the manuscript.
    let brought: ReviewImport;
    try {
      brought = await transaction(pool, (db) => importReview(db, store, made[i].id, parsed));
    } catch {
      console.error('review data could not be brought in');
      brought = {
        threads: 0,
        proposals: 0,
        detached: 0,
        missing: ['The review data could not be brought in, so none was.'],
      };
    }
    const report: ImportReport = { ...p.report, review: brought };
    // The paper's root where it came from, if the archive says: a plain ZIP leaves that to the
    // importer's guess, which can be another file.
    const carried = carriedRoot(parsed)?.normalize('NFC') ?? null;
    if (carried && carried !== report.root) {
      const target = (
        await pool.query(
          `select id from files where project_id = $1 and path = $2 and eol is not null
             and path ~* '\\.(tex|ltx)$'`,
          [made[i].id, carried],
        )
      ).rows[0];
      if (target) {
        await setRootFile(pool, userId, made[i].id, target.id);
        report.otherRoots = [report.root, ...report.otherRoots.filter((r) => r !== carried)];
        report.root = carried;
        report.notes = [
          ...report.notes,
          `The root file is ${carried}, as it was where this came from.`,
        ];
      } else
        report.notes = [
          ...report.notes,
          `Where this came from, the root file was ${carried}, but the paper has no such .tex file. ${report.root} is the root instead.`,
        ];
    }
    await pool.query('update import_reports set report = $2::jsonb where project_id = $1', [
      made[i].id,
      JSON.stringify(report),
    ]);
  }
  return made;
}

export async function listFiles(db: Db, userId: string, projectId: string): Promise<ProjectFile[]> {
  await authorize(db, userId, id(projectId), 'project.read');
  const { rows } = await db.query(
    'select id, path, size, digest, readonly_reason as readonly from files where project_id = $1 order by path',
    [projectId],
  );
  return rows;
}

export async function importReport(
  db: Db,
  userId: string,
  projectId: string,
): Promise<ImportReport | null> {
  await authorize(db, userId, id(projectId), 'project.read');
  const { rows } = await db.query('select report from import_reports where project_id = $1', [
    projectId,
  ]);
  return rows[0]?.report ?? null;
}

/**
 * The paper as it is now, as a ZIP. It is cut as a revision first, so what is downloaded is one
 * consistent moment. A file nobody has edited comes out with the bytes it came in with; an edited
 * one comes out as its text in its original encoding and newline style.
 */
export async function exportZip(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  /** Also put the paper's threads and proposed changes in, as a file of their own. */
  opts: { review?: boolean } = {},
): Promise<Uint8Array> {
  const { revisionId, extra } = await cutForExport(pool, store, userId, projectId, opts);
  return (await exportRevision(pool, store, userId, projectId, revisionId, false, extra)).zip;
}

/** The same ZIP as a stream, for a response that may be larger than a function may send whole. */
export async function exportZipStream(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  opts: { review?: boolean } = {},
): Promise<ReadableStream<Uint8Array>> {
  const { revisionId, extra } = await cutForExport(pool, store, userId, projectId, opts);
  return (await exportRevisionStream(pool, store, userId, projectId, revisionId, false, extra)).zip;
}

async function cutForExport(
  pool: pg.Pool,
  store: BlobStore,
  userId: string,
  projectId: string,
  opts: { review?: boolean },
) {
  await authorize(pool, userId, id(projectId), 'project.export');
  // The review is read in the cut's own transaction, with every file held, so it describes the
  // text the revision (and so the ZIP's files) has: typing between the two would otherwise move
  // the words a thread or proposal is placed by. Only the database is read while they are held.
  let review: Buffer | undefined;
  const revision = await cutRevision(pool, store, userId, projectId, {
    within: opts.review
      ? async (db) => {
          review = Buffer.from(
            JSON.stringify(await exportReview(db, store, userId, projectId), null, 2) + '\n',
          );
        }
      : undefined,
  });
  const extra = review ? [{ path: REVIEW_FILE, bytes: review }] : [];
  return { revisionId: revision.id as string, extra };
}
