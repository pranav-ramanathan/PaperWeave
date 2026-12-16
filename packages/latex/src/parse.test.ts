import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  coverage,
  decodeFile,
  encodeFile,
  findRoot,
  floatParts,
  CITES,
  citeIndex,
  includeGraph,
  labelIndex,
  type Body,
  parse,
  type Piece,
  REFS,
  reparse,
  textblocks,
} from './index.ts';
import {
  assertLossless,
  assertNoSplitPair,
  FIXTURES,
  fixtureFiles,
  fragment,
  rng,
  soup,
} from './testutil.ts';

const files = fixtureFiles();
const texts = Object.fromEntries(
  Object.entries(files).flatMap(([path, bytes]) => {
    const d = decodeFile(bytes);
    return d.editable ? [[path, d.text]] : [];
  }),
);
const N = Number(process.env.FUZZ ?? 3000);

test('fixtures are byte-for-byte what was committed', () => {
  const want = JSON.parse(readFileSync(join(FIXTURES, 'digests.json'), 'utf8'));
  const got = Object.fromEntries(
    Object.entries(files)
      .filter(([p]) => !['digests.json', 'digest.mjs'].includes(p))
      .map(([p, b]) => [p, createHash('sha256').update(b).digest('hex')]),
  );
  expect(got).toEqual(want);
});

test('every fixture parses losslessly', () => {
  for (const text of Object.values(texts)) assertLossless(parse(text));
});

test('a size group around a verbatim listing leaves the following prose editable', () => {
  const listing = '{\\footnotesize\n\\begin{verbatim}\nprint("{");\n\\end{verbatim}}';
  const parsed = parse(listing + '\nThe next sentence is ordinary text.');
  const content = parsed.blocks.map((b) => b.body).filter((body) => body.kind !== 'ws');
  expect(content.map((body) => [body.kind, body.text])).toEqual([
    ['raw', listing],
    ['para', 'The next sentence is ordinary text.'],
  ]);
  assertLossless(parsed);
});

test('keeps a multiline two-column title together and leaves the body editable', () => {
  const title = String.raw`\twocolumn[
  \icmltitle{A title with ] in it}

  % ] in a comment does not close the title.
  \begin{icmlauthorlist}
    \icmlauthor{A. Writer}{lab}
  \end{icmlauthorlist}
]`;
  const parsed = parse(`${title}\n\nBody text follows.\n`);
  assertLossless(parsed);
  expect(parsed.blocks.map(({ body }) => body.kind)).toEqual(['raw', 'ws', 'para', 'ws']);
  // The block is the one it was; it carries its title and author now (P20a).
  const { front, ...block } = parsed.blocks[0].body as Extract<Body, { kind: 'raw' }>;
  expect(block).toEqual({ kind: 'raw', label: 'twocolumn', text: title });
  expect(front!.map((f) => [title.slice(f.s, f.e), !!f.pieces])).toEqual([
    ['\\icmltitle{A title with ] in it}', true],
    ['\\icmlauthor{A. Writer}{lab}', false],
  ]);
});

test('random input parses losslessly and never throws', () => {
  for (let seed = 0; seed < N; seed++) {
    const r = rng(seed);
    const src = soup(r, 1 + r.int(40));
    try {
      assertLossless(parse(src));
    } catch (err) {
      throw new Error(`seed ${seed}: ${(err as Error).message}\n${JSON.stringify(src)}`, {
        cause: err,
      });
    }
  }
});

test('incremental reparse equals a full parse after every edit', () => {
  const bases = [texts['article-basic/main.tex'], texts['ieee-multifile/sections/method.tex']];
  for (let seed = 0; seed < Math.ceil(N / 100); seed++) {
    const r = rng(seed);
    let src = seed % 3 === 2 ? soup(r, 60) : bases[seed % 2];
    let inc = parse(src);
    for (let step = 0; step < 100; step++) {
      const at = r.int(src.length + 1);
      const del = r.int(4) === 0 ? r.int(30) : r.int(3);
      const ins = r.int(3) === 0 ? '' : r.int(2) ? fragment(r) : soup(r, 1 + r.int(3));
      src = src.slice(0, at) + ins + src.slice(at + del);
      inc = reparse(inc, src);
      const full = parse(src);
      if (JSON.stringify(inc.blocks) !== JSON.stringify(full.blocks)) {
        const i = full.blocks.findIndex(
          (b, j) => JSON.stringify(b) !== JSON.stringify(inc.blocks[j]),
        );
        throw new Error(
          `seed ${seed} step ${step}: block ${i} differs\nfull ${JSON.stringify(full.blocks[i])}\ninc  ${JSON.stringify(inc.blocks[i])}`,
        );
      }
    }
  }
});

test('an edit that closes a `\\twocolumn[` far below it reads the title block again', () => {
  // A `\twocolumn[` whose bracket does not close is a paragraph; the look-ahead that said so ran
  // past blank lines to the next heading, so an edit up to there can close it (ICML, P20a).
  const src =
    '\\twocolumn[\n\\icmltitle{T}\n\n\\icmlsetsymbol{equal}{*}\n\none\n\ntwo\n\nthree\n\n' +
    '\\icmlkeywords{a\n\n\\vskip 1in\n]\n\nBody.\n\n\\section{Next}\nMore.\n';
  const next = src.replace('{a', '{a}');
  expect(parse(src).blocks[0].body.kind).toBe('para');
  const full = parse(next);
  expect(full.blocks[0].body).toMatchObject({ kind: 'raw', label: 'twocolumn' });
  expect(JSON.stringify(reparse(parse(src), next).blocks)).toBe(JSON.stringify(full.blocks));
  // And one that opens it again.
  expect(JSON.stringify(reparse(full, src).blocks)).toBe(JSON.stringify(parse(src).blocks));
});

test('reparse told how far each end is unchanged gives what it gives when not told', () => {
  // `known` only lets the comparison of the two texts start further in (a shared text's change
  // event says where the change is): any lower bound of the truth gives the same blocks.
  const bases = [texts['article-basic/main.tex'], texts['ieee-multifile/sections/method.tex']];
  for (let seed = 0; seed < Math.ceil(N / 100); seed++) {
    const r = rng(1000 + seed);
    let src = seed % 3 === 2 ? soup(r, 60) : bases[seed % 2];
    let told = parse(src);
    for (let step = 0; step < 100; step++) {
      const at = r.int(src.length + 1);
      const del = Math.min(src.length - at, r.int(4) === 0 ? r.int(30) : r.int(3));
      const ins = r.int(3) === 0 ? '' : r.int(2) ? fragment(r) : soup(r, 1 + r.int(3));
      const next = src.slice(0, at) + ins + src.slice(at + del);
      // At most what is known: the edit's own ends, or less.
      const known = { same: r.int(at + 1), tail: r.int(src.length - at - del + 1) };
      const plain = reparse(told, next);
      told = reparse(told, next, known);
      expect(JSON.stringify(told.blocks), `seed ${seed} step ${step}`).toBe(
        JSON.stringify(plain.blocks),
      );
      src = next;
    }
  }
});

test('an edit to one paragraph reuses the blocks around it', () => {
  const src = texts['article-basic/main.tex'];
  const before = parse(src);
  const at = src.indexOf('Latency grows');
  const after = reparse(before, src.slice(0, at) + 'X' + src.slice(at));
  const reused = after.blocks.filter((b) => before.blocks.some((o) => o.body === b.body)).length;
  expect(after.blocks.length).toBe(before.blocks.length);
  expect(reused).toBeGreaterThanOrEqual(before.blocks.length - 4);
});

test('reparse just after the preamble equals a full parse, with and without ligatures (G1-F23)', () => {
  // The first blocks of a paper: a restart there used to give up and parse the whole text. Edits
  // fall in the preamble's last lines, on `\begin{document}` and in the first blocks, and write
  // what decides the preamble's end and how a bare `"` reads (the T1 line), whole and in parts.
  const bits = [
    '\\begin{document}',
    '\\end{document}',
    'document}',
    '\\begin{docu',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[utf8, T1',
    '\\usepackage',
    ']{fontenc}',
    '{fontenc',
    'T1',
    ']',
    '}',
    '[',
    '{',
    '%',
    '"',
    'say "quoted" -- so',
    '\n',
    '\n\n',
    '$',
    '\\section{S}',
    '\\begin{abstract}',
    '\\end{abstract}',
  ];
  const heads = [
    '\\documentclass{article}\n\\usepackage[T1]{fontenc}\n\\title{A "T1" paper}\n',
    '\\documentclass{article}\n\\usepackage{amsmath}\n% T1 is only named here\n',
    '\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n',
    '',
  ];
  const body =
    '\\begin{document}\n\\maketitle\n\\begin{abstract}\nA first "line" -- of the abstract, with $x$ in it.\n' +
    'A second one.\n\\end{abstract}\n\n\\section{Introduction}\n\nThe "first" paragraph of table T1.\n\n' +
    "Another, with \\emph{words} and ``quotes''.\n\n\\section{Method}\n\nMore text.\n\n\\end{document}\n";
  for (let seed = 0; seed < Math.ceil(N / 50); seed++) {
    const r = rng(7000 + seed);
    const ligatures = seed % 2 === 0;
    const head = heads[seed % heads.length];
    let src = head + (seed % 8 === 7 ? body.replace('\\begin{document}\n', '') : body);
    let inc = parse(src, undefined, { ligatures });
    for (let step = 0; step < 50; step++) {
      // Mostly near where the preamble ends; now and then anywhere.
      const centre = Math.max(0, src.indexOf('\\maketitle'));
      const at =
        r.int(5) === 0
          ? r.int(src.length + 1)
          : Math.max(0, Math.min(src.length, centre - 60 + r.int(260)));
      const del = Math.min(src.length - at, r.int(4) === 0 ? r.int(30) : r.int(3));
      const ins = r.int(4) === 0 ? '' : r.int(3) ? r.pick(bits) : fragment(r);
      src = src.slice(0, at) + ins + src.slice(at + del);
      inc = reparse(inc, src);
      const full = parse(src, undefined, { ligatures });
      if (JSON.stringify(inc.blocks) !== JSON.stringify(full.blocks)) {
        const i = full.blocks.findIndex(
          (b, j) => JSON.stringify(b) !== JSON.stringify(inc.blocks[j]),
        );
        throw new Error(
          `seed ${seed} step ${step}: block ${i} differs\nfull ${JSON.stringify(full.blocks[i])}\ninc  ${JSON.stringify(inc.blocks[i])}\n${JSON.stringify(src)}`,
        );
      }
    }
  }
});

test('a key in the abstract of a long paper parses the abstract, not the paper (G1-F23)', () => {
  // The blocks parsed again are the ones whose body is a new object: a handful around the key,
  // whatever the paper's length, where it was every block of the paper.
  const para = (i: number) => `Paragraph ${i} of the paper, with "quotes" and table T1 in it.\n\n`;
  const paper = (n: number) =>
    '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\maketitle\n' +
    '\\begin{abstract}\nThe abstract of the paper.\n\\end{abstract}\n\n\\section{Introduction}\n\n' +
    Array.from({ length: n }, (_, i) => para(i)).join('') +
    '\\end{document}\n';
  const again = (n: number, ligatures: boolean) => {
    const src = paper(n);
    const before = parse(src, undefined, { ligatures });
    const at = src.indexOf('abstract of') + 3;
    const typed = src.slice(0, at) + 'q' + src.slice(at);
    const after = reparse(before, typed);
    expect(JSON.stringify(after.blocks)).toBe(
      JSON.stringify(parse(typed, undefined, { ligatures }).blocks),
    );
    const had = new Set(before.blocks.map((b) => b.body));
    const fresh = after.blocks.filter((b) => !had.has(b.body));
    return { blocks: fresh.length, bytes: fresh.reduce((sum, b) => sum + b.body.text.length, 0) };
  };
  for (const ligatures of [false, true]) {
    const short = again(20, ligatures);
    const long = again(2000, ligatures);
    expect(long).toEqual(short);
    expect(long.blocks).toBeLessThanOrEqual(8);
  }
});

test('a broken brace freezes its region and nothing after the next heading', () => {
  const src = 'One.\n\nTwo {broken.\n\nThree.\n\n\\section{Next}\n\nFour.\n';
  const kinds = (s: string) =>
    parse(s)
      .blocks.filter((b) => b.body.kind !== 'ws')
      .map((b) => b.body.kind);
  expect(kinds(src)).toEqual(['para', 'error', 'heading', 'para']);
  expect(kinds(src.replace('{broken', '{broken}'))).toEqual([
    'para',
    'para',
    'para',
    'heading',
    'para',
  ]);
  // Damage that cannot cross a blank line stays in its paragraph.
  expect(kinds('One.\n\nTwo $broken.\n\nThree.\n')).toEqual(['para', 'error', 'para']);
});

test('the supported subset is recognised', () => {
  const p = parse(texts['article-basic/main.tex']);
  const kinds = p.blocks.map((b) => b.body.kind);
  for (const k of ['para', 'heading', 'list', 'math', 'raw']) expect(kinds).toContain(k);
  const types = p.blocks.flatMap((b) =>
    b.body.kind === 'para' ? b.body.pieces.map((x) => x.type ?? x.k) : [],
  );
  for (const t of ['text', 'ws', 'esc', 'math', 'ref', 'cite', 'open', 'close'])
    expect(types).toContain(t);
});

test('files export with the bytes they came in with', () => {
  for (const [path, bytes] of Object.entries(files)) {
    const d = decodeFile(bytes);
    if (!d.editable) continue;
    expect(d.text.includes('\r'), path).toBe(false);
    // A mixed file is stored as uploaded until edited; that is checked by the import export test.
    if (d.meta.mixed) continue;
    expect(Buffer.from(encodeFile(d.text, d.meta)).equals(Buffer.from(bytes)), path).toBe(true);
  }
  expect(decodeFile(files['encodings/latin1.tex'])).toEqual({
    editable: false,
    reason: 'not-utf8',
  });
  expect(decodeFile(files['encodings/mixed.tex'])).toMatchObject({
    editable: true,
    meta: { eol: 'lf', mixed: true },
  });
  expect(decodeFile(files['encodings/crlf.tex'])).toMatchObject({
    meta: { eol: 'crlf', bom: false },
  });
  expect(decodeFile(files['encodings/bom.tex'])).toMatchObject({ meta: { eol: 'lf', bom: true } });
});

test('the include graph finds the root, nested inputs, missing files, cycles and dynamic paths', () => {
  const ieee = Object.fromEntries(
    Object.entries(texts)
      .filter(([p]) => p.startsWith('ieee-multifile/'))
      .map(([p, t]) => [p.slice('ieee-multifile/'.length), t]),
  );
  expect(findRoot(ieee)).toBe('main.tex');
  const g = includeGraph(ieee, 'main.tex');
  expect(g.order).toEqual([
    ...['main.tex', 'macros.tex', 'sections/intro.tex', 'sections/method.tex'],
    ...['sections/results.tex', 'tables/ablation.tex'],
  ]);
  expect(g.edges).toContainEqual({ from: 'main.tex', to: 'refs.bib', kind: 'bib' });
  expect(g.missing).toEqual([]);
  expect(g.preamble).toEqual(['macros.tex']);

  const bad = includeGraph(
    {
      'a.tex': '\\input{b}\\input{gone}\\input{\\dir/x}\\includegraphics{fig}',
      'b.tex': '\\input{a} % \\input{c}',
    },
    'a.tex',
  );
  expect(bad.missing).toEqual([
    // With where the name stands in the file, so that a check can point at it.
    { from: 'a.tex', target: 'gone', at: 16 },
    { from: 'a.tex', target: 'fig', at: 52 },
  ]);
  expect(bad.dynamic).toEqual([{ from: 'a.tex', target: '\\dir/x' }]);
  expect(bad.cycles).toEqual([['a.tex', 'b.tex', 'a.tex']]);
});

test('coverage report', () => {
  for (const path of ['article-basic/main.tex', 'ieee-multifile/sections/intro.tex']) {
    const c = coverage(parse(texts[path]));
    expect(c.frozen).toBe(0);
    expect(c.editable / (c.editable + c.raw)).toBeGreaterThan(0.7);
  }
});

/** The atoms of the one paragraph `src` parses to, as `type:source`, and the other block kinds. */
const atomsOf = (src: string) => {
  const blocks = parse(src).blocks.filter((b) => b.body.kind !== 'ws');
  const atoms = blocks.flatMap((b) =>
    b.body.kind === 'para'
      ? b.body.pieces
          .filter((p) => p.k === 'atom')
          .map((p) => `${p.type}:${b.body.text.slice(p.s, p.e)}`)
      : [],
  );
  return { atoms, kinds: blocks.map((b) => b.body.kind) };
};

test('a % in the address of a link is part of the address, not a comment', () => {
  for (const cmd of ['\\url{https://ex.org/a%20b}', '\\nolinkurl{a%20b}', '\\path{a%20b/c}']) {
    const { atoms, kinds } = atomsOf(
      `See ${cmd} for data.\n\nNext paragraph.\n\n\\section{Two}\n\nMore.\n`,
    );
    expect(atoms, cmd).toEqual([`raw:${cmd}`]);
    expect(kinds, cmd).toEqual(['para', 'para', 'heading', 'para']);
  }
  // Only the first group of \href is the address; the second is text and may hold a comment.
  const href = '\\href{https://ex.org/a%20b}{the \\emph{data}}';
  expect(atomsOf(`See ${href} for data.\n\nNext.\n`)).toEqual({
    atoms: [`raw:${href}`],
    kinds: ['para', 'para'],
  });
  // Braces inside the address balance as usual.
  expect(atomsOf('A \\url{a{b}%c} d.\n').atoms).toEqual(['raw:\\url{a{b}%c}']);
  // On a line of its own it is a block, not an error; inside another command it is kept whole.
  expect(atomsOf('\\url{a%20b}\n\nNext.\n').kinds).toEqual(['raw', 'para']);
  expect(atomsOf('A\\footnote{see \\url{a%20b}} b.\n\nNext.\n')).toEqual({
    atoms: ['raw:\\footnote{see \\url{a%20b}}'],
    kinds: ['para', 'para'],
  });
});

test('a $ inside a brace group of inline math does not end the formula', () => {
  const f = '$x \\text{ if $y$ holds}$';
  expect(atomsOf(`Let ${f} be so.`).atoms).toEqual([`math:${f}`]);
  const g = '\\(x \\text{ if $y$ holds}\\)';
  expect(atomsOf(`Let ${g} be so.`).atoms).toEqual([`math:${g}`]);
  // Braces that never close are plain characters: the formula ends at the next $, as before.
  expect(atomsOf('Let $a{b$ be $c$.').atoms).toEqual(['math:$a{b$', 'math:$c$']);
  // And a formula cannot reach across a blank line to find its brace.
  expect(atomsOf('Let $a{b$ be.\n\nThen } here $c$.\n').atoms.slice(0, 1)).toEqual(['math:$a{b$']);
});

test('\\lstinline and \\mintinline take their argument as it is, like \\verb', () => {
  for (const code of [
    '\\lstinline|x % y|',
    '\\lstinline[language=C]!a % {b!',
    '\\lstinline{x % y}',
    '\\mintinline{python}|x % y|',
    '\\mintinline[fontsize=\\small]{c}{a % {b} c}',
  ]) {
    const src = `Use ${code} here.\n\nNext.\n`;
    expect(atomsOf(src), code).toEqual({ atoms: [`raw:${code}`], kinds: ['para', 'para'] });
    const p = parse(src).blocks[0].body;
    if (p.kind !== 'para') throw new Error('not a paragraph');
    const last = p.pieces.filter((x) => x.k === 'text').at(-1)!;
    expect(p.text.slice(last.s, last.e), code).toBe('here.');
  }
  // Without a closing delimiter it stops at the end of the line, as \verb does.
  expect(atomsOf('Use \\lstinline|x y\nnext line\n').atoms).toEqual(['raw:\\lstinline|x y']);
  // A command named in prose, with no delimiter after it, takes nothing with it.
  expect(atomsOf('The \\lstinline command.\n').atoms).toEqual(['raw:\\lstinline']);
});

/** A use of the command `name` of the form its package writes, naming the keys `a` (and `b`). */
const use = (name: string) => {
  if (name === 'hyperref') return '\\hyperref[a]{text}';
  const groups = name.endsWith('range') ? '{a}{b}' : '{a,b}';
  return `\\${name}${CITES.has(name) ? '[see][p.~3]' : ''}${groups}`;
};

test('every reference and citation the label index finds is a ref or cite atom', () => {
  for (const name of [...REFS, ...CITES]) {
    const src = `See ${use(name)} for more.\n\nNext.\n`;
    const found = [...labelIndex(src).refs, ...citeIndex(src)].map((u) => u.command);
    expect(found, name).toContain(name);
    const { atoms } = atomsOf(src);
    // \hyperref[key]{text} has prose in its braces, so it stays a raw command.
    const type = name === 'hyperref' ? 'raw' : REFS.has(name) ? 'ref' : 'cite';
    expect(atoms, name).toEqual([`${type}:${use(name)}`]);
  }
});

test('a line break before the braces of a reference is part of the reference', () => {
  expect(atomsOf('See \\ref\n{a} now.\n').atoms).toEqual(['ref:\\ref\n{a}']);
  expect(atomsOf('See \\crefrange{a}\n{b} now.\n').atoms).toEqual(['ref:\\crefrange{a}\n{b}']);
});

test('\\crefrange is one atom with both of its groups', () => {
  expect(atomsOf('From \\crefrange{a}{b} on, \\Cref{c}.').atoms).toEqual([
    'ref:\\crefrange{a}{b}',
    'ref:\\Cref{c}',
  ]);
});

test('\\nameref, \\vref, \\citealp, \\citeyearpar and capitalised forms are references and citations', () => {
  const src =
    'A \\nameref{a} \\vref{b} \\Cref{c} \\citealp{d} \\citealt[p.~2]{e} \\citeyearpar{f} \\Textcite{g}.';
  expect(atomsOf(src).atoms.map((a) => a.split(':')[0])).toEqual([
    ...['ref', 'ref', 'ref', 'cite', 'cite', 'cite', 'cite'],
  ]);
});

test('an edit that balances an earlier $ reaches back to the blank line before it', () => {
  // The brace in \text{b never closes, so $a\text{b$ is first read as ending at the second $. An
  // edit two blocks later that supplies the } changes that, and so the paragraph before it.
  const old = 'Let $a\\text{b$ so\n\\begin{align}\nx\n\\end{align}\nthen c d\n';
  const src = old.replace('c d', 'c} d');
  expect(parse(src).blocks.map((b) => b.body.kind)).toEqual(['error', 'ws']);
  expect(JSON.stringify(reparse(parse(old), src).blocks)).toBe(JSON.stringify(parse(src).blocks));
});

test('rewriting $\\delta$ to $\\d}\\(lta$ after such a formula parses as a full parse does', () => {
  const old = 'Let $a\\text{b$ so\n\\begin{align}\nx\n\\end{align}\nthen $\\delta$ d\n\nNext.\n';
  const src = old.replace('$\\delta$', '$\\d}\\(lta$');
  const full = parse(src);
  assertLossless(full);
  expect(full.blocks.map((b) => b.body.kind)).toEqual(['para', 'ws', 'para', 'ws']);
  expect(JSON.stringify(reparse(parse(old), src).blocks)).toBe(JSON.stringify(full.blocks));
});

test('a backslash before an emoji takes the whole character', () => {
  const src = 'a \\😀 x \\verb😀y😀 z \\\u{1F600}\n\n\\😀\n';
  const p = parse(src);
  assertLossless(p);
  assertNoSplitPair(p);
  expect(p.blocks.map((b) => b.body.text).join('')).toBe(src);
  const para = p.blocks[0].body;
  if (para.kind !== 'para') throw new Error('not a paragraph');
  const atoms = para.pieces.filter((x) => x.k === 'atom').map((x) => para.text.slice(x.s, x.e));
  expect(atoms).toEqual(['\\😀', '\\verb😀y😀', '\\😀']);
  for (const s of ['\\😀 x', 'x\\😀', '\\😀', '$\\😀$', '\\verb😀', '\\(😀\\)']) {
    assertLossless(parse(s));
    expect(
      parse(s)
        .blocks.map((b) => b.body.text)
        .join(''),
    ).toBe(s);
  }
});

test('an empty list item keeps only the spaces on its line in pre; the rest is post', () => {
  const src =
    '\\begin{itemize}\n  \\item One\n  \\item \n  \\item Three\n  \\item \n\\end{itemize}\n';
  const body = parse(src).blocks[0].body;
  if (body.kind !== 'list') throw new Error('not a list');
  const shape = body.items.map((it) =>
    it.pieces.map((p) => `${p.k}:${JSON.stringify(body.text.slice(p.s, p.e))}`),
  );
  expect(shape[1]).toEqual(['pre:"\\\\item "', 'post:"\\n  "']);
  expect(shape[3]).toEqual(['pre:"\\\\item "', 'post:"\\n"', 'post:"\\\\end{itemize}"']);
  expect(body.items.length).toBe(4);
  assertLossless(parse(src));
  // Incremental reparse after typing into the empty items equals a full parse.
  const typed = src.replace('\\item \n  \\item Three', '\\item X\n  \\item Three');
  expect(JSON.stringify(reparse(parse(src), typed).blocks)).toBe(
    JSON.stringify(parse(typed).blocks),
  );
  const tail = typed.replace('\\item \n\\end', '\\item Y\n\\end');
  expect(JSON.stringify(reparse(parse(typed), tail).blocks)).toBe(
    JSON.stringify(parse(tail).blocks),
  );
});

test('a publisher front matter keeps its abstract and keywords as prose around raw title and author lines', () => {
  const src = texts['real-elsevier/main.tex'];
  const blocks = parse(src).blocks.map((b) => b.body);
  const raws = blocks.flatMap((b) => (b.kind === 'raw' ? [b.label] : []));
  // Each metadata command is a block of its own, and the environments' own lines are raw.
  expect(raws).toEqual(expect.arrayContaining(['frontmatter', 'title', 'author', 'affiliation']));
  expect(raws.filter((l) => l === 'author')).toHaveLength(2);
  expect(raws).toContain('abstract');
  expect(raws).toContain('keyword');
  expect(raws.filter((l) => l === 'end')).toHaveLength(3);
  const paras = blocks.flatMap((b) => (b.kind === 'para' ? [b.text] : []));
  expect(paras.some((t) => t.startsWith('River gauges are read'))).toBe(true);
  expect(paras).toContain('hydrology \\sep sampling \\sep sensors');
  expect(paras.some((t) => t.startsWith('We thank the station crews'))).toBe(true);
  // Typing in the abstract: the incremental parse is the full parse.
  const at = src.indexOf('pick the') + 5;
  const typed = src.slice(0, at) + 'carefully ' + src.slice(at);
  expect(JSON.stringify(reparse(parse(src), typed).blocks)).toBe(
    JSON.stringify(parse(typed).blocks),
  );
  // And most of the sample is now text, where it was one raw block.
  const c = coverage(parse(src));
  expect(c.editable / (c.editable + c.raw)).toBeGreaterThan(0.5);
});

test('theorem-like names the common classes predefine hold prose', () => {
  for (const env of ['claim', 'conjecture', 'property', 'question', 'solution', 'case', 'acks']) {
    const blocks = parse(`\\begin{${env}}\nSome words here.\n\\end{${env}}\n`).blocks.map(
      (b) => b.body,
    );
    expect(
      blocks.map((b) => b.kind),
      env,
    ).toEqual(['raw', 'ws', 'para', 'ws', 'raw', 'ws']);
  }
});

test('escape writes < > | as commands that print the same in every font encoding', async () => {
  const { escape } = await import('./escape.ts');
  expect(escape('a < b > c | d')).toBe('a \\textless{} b \\textgreater{} c \\textbar{} d');
});

test('\\textless{}, \\textgreater{} and \\textbar{} are one shown character each', () => {
  for (const [cmd, ch] of [
    ['\\textless{}', '<'],
    ['\\textgreater{}', '>'],
    ['\\textbar{}', '|'],
  ]) {
    const p = parse(`a ${cmd} b\n`);
    const pieces = p.blocks.flatMap((b) => (b.body.kind === 'para' ? b.body.pieces : []));
    expect(pieces.filter((x) => x.k === 'esc').map((x) => x.ch)).toEqual([ch]);
  }
});

test('escape writes " as \\symbol{34}, which babel shorthands cannot change', async () => {
  const { escape } = await import('./escape.ts');
  expect(escape('say "hi"')).toBe('say \\symbol{34}hi\\symbol{34}');
});

test('escape maps unusual spaces and invisible characters, and leaves the safe ones', async () => {
  const { escape } = await import('./escape.ts');
  // thin and narrow spaces -> \,; wide spaces -> one space; zero-width and direction marks -> gone
  expect(escape('10\u2009km\u202f!\u2002a\u200bb\u200e\u2060\ufeff\u2003c\u2028d\u2029e')).toBe(
    '10\\,km\\,! ab c d e',
  );
  // These build in every engine, or mean something in other scripts: untouched.
  expect(escape('a\u00adb\u200cc\u200dd\u3000e')).toBe('a\u00adb\u200cc\u200dd\u3000e');
  expect(escape('\u00a0')).toBe('~');
});

test('\\symbol{34} is one shown character; other \\symbol{N} stay raw', () => {
  const pieces = (s: string) =>
    parse(s).blocks.flatMap((b) => (b.body.kind === 'para' ? b.body.pieces : []));
  for (const src of ['a \\symbol{34} b\n', '\\symbol{34}x\n']) {
    expect(
      pieces(src)
        .filter((x) => x.k === 'esc')
        .map((x) => x.ch),
    ).toEqual(['"']);
  }
  expect(parse('\\symbol{34}x\n').blocks.map((b) => b.body.kind)).toEqual(['para', 'ws']);
  const p = pieces('a \\symbol{35} b\n');
  expect(p.filter((x) => x.k === 'esc')).toEqual([]);
  expect(p.filter((x) => x.k === 'atom').map((x) => x.type)).toEqual(['raw']);
});

const escs = (src: string) => {
  const p = parse(src);
  assertLossless(p);
  return p.blocks.flatMap((b) =>
    b.body.kind === 'para'
      ? b.body.pieces
          .filter((x) => x.k === 'esc')
          .map((x) => ({ ch: x.ch, src: (b.body as { text: string }).text.slice(x.s, x.e) }))
      : [],
  );
};

test('TeX accents and national letters are one shown character each', () => {
  const cases: [string, string, string][] = [
    ["Caf\\'e\n", '\u00e9', "\\'e"],
    ['Sch\\"{o}n\n', '\u00f6', '\\"{o}'],
    ['Erd\\H{o}s\n', '\u0151', '\\H{o}'],
    ['Fran\\c{c}ois\n', '\u00e7', '\\c{c}'],
    ['\\v{S}koda\n', '\u0160', '\\v{S}'],
    ["a\\'{\\i}b\n", '\u00ed', "\\'{\\i}"],
    ['{\\\'e}t{\\"u}de\n', '\u00e9', "{\\'e}"],
    ['{\\c{c}}a\n', '\u00e7', '{\\c{c}}'],
    ['Gro\\ss{}e\n', '\u00df', '\\ss{}'],
    ['Stra{\\ss}e\n', '\u00df', '{\\ss}'],
    ['stra\\ss, x\n', '\u00df', '\\ss'],
    ['{\\o}re\n', '\u00f8', '{\\o}'],
    ['the \\AA{} unit\n', '\u00c5', '\\AA{}'],
    ['Pe\\~na\n', '\u00f1', '\\~n'],
    ['Mar\\^ot\n', '\u00f4', '\\^o'],
    ['Caf\\`a\n', '\u00e0', '\\`a'],
    ['M\\"oss\n', '\u00f6', '\\"o'],
    ['W{\\"u}st\n', '\u00fc', '{\\"u}'],
  ];
  for (const [src, ch, slice] of cases) expect(escs(src)[0], src).toEqual({ ch, src: slice });
  expect(escs('{\\\'e}t{\\"u}de\n')).toEqual([
    { ch: '\u00e9', src: "{\\'e}" },
    { ch: '\u00fc', src: '{\\"u}' },
  ]);
});

test('text commands are one shown character each', () => {
  const cases: [string, string, string, number?][] = [
    ['a, \\ldots, z\n', '\u2026', '\\ldots'],
    ['on \\ldots and\n', '\u2026', '\\ldots '],
    ['on\\ldots{} and\n', '\u2026', '\\ldots{}'],
    ['{\\ldots}\n', '\u2026', '{\\ldots}'],
    ['x \\dots\\ y\n', '\u2026', '\\dots'],
    ['5\\,km\n', '\u2009', '\\,'],
    ['a \\textendash{} b\n', '\u2013', '\\textendash{}'],
    ['\\copyright{} 2026\n', '\u00a9', '\\copyright{}'],
    ['Gro\\ss e\n', '\u00df', '\\ss '],
    ['\\o re\n', '\u00f8', '\\o '],
  ];
  for (const [src, ch, slice] of cases) expect(escs(src)[0], src).toEqual({ ch, src: slice });
  // A newline is not eaten, so it still separates the words.
  const p = parse('end \\ldots\nnext\n');
  assertLossless(p);
  const body = p.blocks[0]!.body as { pieces: { k: string; s: number; e: number }[]; text: string };
  const at = body.pieces.findIndex((x) => x.k === 'esc');
  expect(body.text.slice(body.pieces[at]!.s, body.pieces[at]!.e)).toBe('\\ldots');
  expect(body.pieces[at + 1]!.k).toBe('ws');
});

test('logos, zero-width commands and maths stay atoms', () => {
  for (const src of ['\\LaTeX{}', '\\TeX', '\\-', '\\/', '\\@', '\\ldotsx', '$a,\\ldots,b$'])
    expect(escs(`a ${src} b\n`), src).toEqual([]);
  const p = parse('a \\LaTeX{} b\n');
  const atoms = p.blocks.flatMap((b) =>
    b.body.kind === 'para' ? b.body.pieces.filter((x) => x.k === 'atom') : [],
  );
  expect(atoms.map((x) => x.type)).toEqual(['raw']);
});

test('accents that cannot be one character, or that swallow a space, stay raw', () => {
  for (const src of [
    "\\' e",
    "\\'{}",
    '\\~{}',
    '\\^{}',
    "\\'{ee}",
    '\\t{oo}',
    '\\c c',
    '\\H o',
    'na\\"\\i ve',
    '\\c{x}',
    "\\'{\ud83d\ude00}",
    '\\omega',
    '\\label{x}',
  ])
    expect(escs(`a ${src}\n`), src).toEqual([]);
  // In math the whole formula is one atom, whatever is inside it.
  for (const src of ["$\\'e$", '$\\hat{x}$']) expect(escs(`a ${src} b\n`), src).toEqual([]);
});

test('a list with an option, a comment or a length before its first item is a list', () => {
  const cases: [string, string, number][] = [
    [
      '\\begin{enumerate}[label=(\\alph*), noitemsep]\n  \\item one\n  \\item two\n\\end{enumerate}\n',
      '[label=(\\alph*), noitemsep]',
      2,
    ],
    [
      '\\begin{enumerate}[label={[\\arabic*]}]\n  \\item one\n  \\item two\n\\end{enumerate}\n',
      '[label={[\\arabic*]}]',
      2,
    ],
    ['\\begin{enumerate}[(a)]\n  \\item one\n  \\item two\n\\end{enumerate}\n', '[(a)]', 2],
    ['\\begin{itemize}[noitemsep] \\item a\n\\item b\n\\end{itemize}\n', '[noitemsep]', 2],
    [
      '\\begin{itemize}\n%\\item old\n  \\item one\n  \\item two\n\\end{itemize}\n',
      '%\\item old',
      2,
    ],
    [
      '\\begin{itemize}\n\\setlength\\itemsep{0em}\n  \\item one\n  \\item two\n\\end{itemize}\n',
      '\\setlength\\itemsep{0em}',
      2,
    ],
    [
      '\\begin{itemize}\n\\setlength{\\itemsep}{0pt}\\setlength{\\parskip}{0pt}\n  \\item one\n\\end{itemize}\n',
      '\\setlength{\\parskip}{0pt}',
      1,
    ],
    [
      '\\begin{itemize}\n\\itemsep0em\n  \\item one\n  \\item two\n\\end{itemize}\n',
      '\\itemsep0em',
      2,
    ],
  ];
  for (const [src, head, count] of cases) {
    const body = parse(src).blocks[0].body;
    expect(body.kind, src).toBe('list');
    if (body.kind !== 'list') continue;
    expect(body.items.length, src).toBe(count);
    const first = body.items[0].pieces[0];
    expect(first.k).toBe('pre');
    const text = body.text.slice(first.s, first.e);
    expect(text.endsWith('\\item '), src).toBe(true);
    expect(text, src).toContain(head);
    // The pieces tile the text with no gap.
    let at = 0;
    for (const it of body.items)
      for (const p of it.pieces) {
        expect(p.s, src).toBe(at);
        at = p.e;
      }
    assertLossless(parse(src));
  }
});

test('a list head that is not an option, a comment or a length stays a raw block', () => {
  for (const src of [
    '\\begin{itemize}[\n  \\item a\n\\end{itemize}\n',
    '\\begin{itemize}[a]b\n  \\item a\n\\end{itemize}\n',
    '\\begin{itemize}\n\\small\n  \\item a\n\\end{itemize}\n',
  ])
    expect(parse(src).blocks[0].body.kind, src).toBe('raw');
});

describe('nested lists and item labels (P28)', () => {
  /** Each item as its depth, environment, label and pieces, the pieces as `kind:"text"`. */
  const items = (src: string) => {
    const parsed = parse(src);
    assertLossless(parsed);
    const body = parsed.blocks[0].body;
    if (body.kind !== 'list') throw new Error(`not a list: ${body.kind}`);
    // The pieces tile the list's text with no gap.
    let at = 0;
    for (const it of body.items)
      for (const p of it.pieces) {
        expect(p.s, src).toBe(at);
        at = p.e;
      }
    expect(at).toBe(body.text.length);
    return body.items.map((it) => ({
      depth: it.depth,
      env: it.env,
      label: it.label,
      pieces: it.pieces.map((p) => `${p.k}:${JSON.stringify(body.text.slice(p.s, p.e))}`),
    }));
  };

  test('a list in an item: its items follow, one deeper; its \\begin is pre, its \\end post', () => {
    const src =
      '\\begin{enumerate}\n  \\item One\n  \\begin{itemize}\n    \\item Two\n    \\item Three\n' +
      '  \\end{itemize}\n  \\item Four\n\\end{enumerate}\n';
    expect(items(src)).toEqual([
      {
        depth: 0,
        env: 'enumerate',
        label: undefined,
        pieces: ['pre:"\\\\begin{enumerate}\\n  \\\\item "', 'text:"One"', 'post:"\\n  "'],
      },
      {
        depth: 1,
        env: 'itemize',
        label: undefined,
        pieces: ['pre:"\\\\begin{itemize}\\n    \\\\item "', 'text:"Two"', 'post:"\\n    "'],
      },
      {
        depth: 1,
        env: 'itemize',
        label: undefined,
        pieces: ['pre:"\\\\item "', 'text:"Three"', 'post:"\\n  "', 'post:"\\\\end{itemize}\\n  "'],
      },
      {
        depth: 0,
        env: 'enumerate',
        label: undefined,
        pieces: ['pre:"\\\\item "', 'text:"Four"', 'post:"\\n"', 'post:"\\\\end{enumerate}"'],
      },
    ]);
  });

  test('lists three deep, ending together at the end of the outer one', () => {
    const src =
      '\\begin{itemize}\n\\item a\n\\begin{itemize}[noitemsep]\n\\item b\n\\begin{enumerate}\n' +
      '\\item c\n\\end{enumerate}\n\\end{itemize}\n\\end{itemize}';
    const got = items(src);
    expect(got.map((it) => [it.depth, it.env])).toEqual([
      [0, 'itemize'],
      [1, 'itemize'],
      [2, 'enumerate'],
    ]);
    expect(got[2].pieces.slice(-3)).toEqual([
      'post:"\\\\end{enumerate}\\n"',
      'post:"\\\\end{itemize}\\n"',
      'post:"\\\\end{itemize}"',
    ]);
  });

  test('a custom label is kept in the pre and named; a description list is a list', () => {
    const src =
      '\\begin{description}\n  \\item[North] A pier gauge.\n  \\item [$\\star$ {]} x] Middle.\n' +
      '  \\item\n  [South]\n  A sensor.\n  \\item[] \n\\end{description}\n';
    const got = items(src);
    expect(got.map((it) => [it.depth, it.env, it.label])).toEqual([
      [0, 'description', 'North'],
      [0, 'description', '$\\star$ {]} x'],
      [0, 'description', 'South'],
      [0, 'description', ''],
    ]);
    expect(got[0].pieces[0]).toBe('pre:"\\\\begin{description}\\n  \\\\item[North] "');
    expect(got[1].pieces[0]).toBe('pre:"\\\\item [$\\\\star$ {]} x] "');
    expect(got[2].pieces[0]).toBe('pre:"\\\\item\\n  [South]\\n  "');
    // An empty labelled item keeps the spaces on its line in pre, as any empty item does.
    expect(got[3].pieces).toEqual([
      'pre:"\\\\item[] "',
      'post:"\\n"',
      'post:"\\\\end{description}"',
    ]);
    // An option on the list and a label on an item in a nested list.
    const nested = items(
      '\\begin{itemize}[noitemsep]\n  \\item[x] a\n  \\begin{enumerate}\n    \\item[(i)] b\n  \\end{enumerate}\n\\end{itemize}\n',
    );
    expect(nested.map((it) => [it.depth, it.env, it.label])).toEqual([
      [0, 'itemize', 'x'],
      [1, 'enumerate', '(i)'],
    ]);
  });

  test('an item with only a list in it is an empty item before the list', () => {
    const got = items(
      '\\begin{itemize}\n\\item\n  \\begin{itemize}\n  \\item x\n  \\end{itemize}\n\\end{itemize}',
    );
    expect(got[0].pieces).toEqual(['pre:"\\\\begin{itemize}\\n\\\\item"', 'post:"\\n  "']);
    expect(got[1].depth).toBe(1);
  });

  test('what the flat items cannot hold stays one raw block', () => {
    for (const src of [
      // Text after the list in an item.
      '\\begin{itemize}\n\\item a\n\\begin{itemize}\n\\item b\n\\end{itemize}\nmore\n\\end{itemize}\n',
      // Two lists in one item.
      '\\begin{itemize}\n\\item a\n\\begin{itemize}\n\\item b\n\\end{itemize}\n\\begin{itemize}\n\\item c\n\\end{itemize}\n\\end{itemize}\n',
      // An \\end that is not the nested list's.
      '\\begin{itemize}\n\\item a\n\\begin{enumerate}\n\\item b\n\\end{itemize}\n\\end{enumerate}\n\\end{itemize}\n',
      // A nested list whose head is not an option, a comment or a length.
      '\\begin{itemize}\n\\item a\n\\begin{itemize}\n\\small\n\\item b\n\\end{itemize}\n\\end{itemize}\n',
      // A label that never closes.
      '\\begin{itemize}\n\\item[a b\n\\end{itemize}\n',
      // Another environment in an item.
      '\\begin{itemize}\n\\item a\n\\begin{center}\nb\n\\end{center}\n\\end{itemize}\n',
    ]) {
      const parsed = parse(src);
      assertLossless(parsed);
      expect(parsed.blocks[0].body.kind, src).toBe('raw');
    }
  });

  test('random nested lists parse losslessly, and reparse as a full parse does', () => {
    const envs = ['itemize', 'enumerate', 'description'];
    const bits = [
      ...['\\begin{itemize}', '\\end{itemize}', '\\begin{enumerate}[(a)]', '\\end{enumerate}'],
      ...['\\item ', '\\item[x] ', '\\item [y]', '[', ']', ' word', '\n', '\n  ', '\n\n'],
      ...['%c\n', '{', '}', '\\emph{', '$x$'],
    ];
    /** A list nested up to three deep, with labels, options and indentation of all kinds. */
    const tree = (r: ReturnType<typeof rng>, depth: number): string => {
      const env = r.pick(envs);
      const pad = (k: number) => '\n' + ' '.repeat(r.int(2) * 2 * k);
      let out = `\\begin{${env}}${r.int(4) ? '' : '[noitemsep]'}`;
      for (let k = 1 + r.int(3); k > 0; k--) {
        out += `${pad(depth + 1)}\\item${r.int(3) ? ' ' : '[L] '}${r.int(5) ? 'word two' : ''}`;
        if (depth < 3 && !r.int(3)) out += pad(depth + 1) + tree(r, depth + 1);
      }
      return `${out}${pad(depth)}\\end{${env}}`;
    };
    let deep = 0;
    for (let seed = 0; seed < Math.ceil(N / 10); seed++) {
      const r = rng(5000 + seed);
      let src = `${tree(r, 0)}\n`;
      let inc = parse(src);
      assertLossless(inc);
      if (inc.blocks[0].body.kind === 'list' && inc.blocks[0].body.items.some((it) => it.depth))
        deep++;
      for (let step = 0; step < 10; step++) {
        const at = r.int(src.length + 1);
        src = src.slice(0, at) + r.pick(bits) + src.slice(at + r.int(3));
        inc = reparse(inc, src);
        const full = parse(src);
        assertLossless(full);
        expect(JSON.stringify(inc.blocks), `seed ${seed} step ${step}`).toBe(
          JSON.stringify(full.blocks),
        );
      }
    }
    // The nested lists were read as items, not left raw.
    expect(deep).toBeGreaterThan(N / 50);
  });

  test('typing in a nested item or its label reparses to what a full parse gives', () => {
    const src =
      '\\begin{itemize}\n  \\item[x] One\n  \\begin{itemize}\n    \\item Two\n  \\end{itemize}\n  \\item Three\n\\end{itemize}\n';
    let prev = parse(src);
    let text = src;
    for (const [where, ins] of [
      [(t: string) => t.indexOf('Two') + 3, ' more'],
      [(t: string) => t.indexOf('[x]') + 2, 'y'],
      [(t: string) => t.indexOf('\\item Three'), '\\item \n  '],
      [(t: string) => t.indexOf('\\end{itemize}'), '\\item Z\n  '],
    ] as [(t: string) => number, string][]) {
      const at = where(text);
      text = text.slice(0, at) + ins + text.slice(at);
      prev = reparse(prev, text);
      expect(JSON.stringify(prev.blocks)).toBe(JSON.stringify(parse(text).blocks));
      expect(prev.blocks[0].body.kind, text).toBe('list');
    }
  });
});

describe('footnotes as editable content (P27)', () => {
  /** Every atom of a text block (any block's) as its text, with its note's pieces as `kind:"text"`. */
  const atoms = (src: string) => {
    const parsed = parse(src);
    assertLossless(parsed);
    const out: { atom: string; note?: string[] }[] = [];
    for (const b of parsed.blocks)
      for (const p of textblocks(b.body).flat())
        if (p.k === 'atom') {
          const t = b.body.text;
          out.push({
            atom: t.slice(p.s, p.e),
            ...(p.note && {
              note: p.note.map((q) => `${q.k}:${JSON.stringify(t.slice(q.s, q.e))}`),
            }),
          });
        }
    return out;
  };

  test('a footnote of running text is one atom whose words are pieces: \\footnote{ pre, } post', () => {
    expect(atoms('A mark.\\footnote{The note says \\emph{this}, see $x$.} Done.\n')).toEqual([
      {
        atom: '\\footnote{The note says \\emph{this}, see $x$.}',
        note: [
          'pre:"\\\\footnote{"',
          'text:"The"',
          'text:" "',
          'text:"note"',
          'text:" "',
          'text:"says"',
          'text:" "',
          'open:"\\\\emph{"',
          'text:"this"',
          'close:"}"',
          'text:","',
          'text:" "',
          'text:"see"',
          'text:" "',
          'atom:"$x$"',
          'text:"."',
          'post:"}"',
        ],
      },
    ]);
  });

  test('the note carries no style from around its mark, and a line break in it is a space', () => {
    const parsed = parse('\\emph{a\\footnote{b\n  c}} d.\n');
    assertLossless(parsed);
    const body = parsed.blocks[0].body;
    if (body.kind !== 'para') throw new Error(body.kind);
    const atom = body.pieces.find((p) => p.k === 'atom')!;
    expect(atom.marks).toEqual(['emph']);
    expect(atom.note!.map((q) => [q.k, q.marks])).toEqual([
      ['pre', []],
      ['text', []],
      ['ws', []],
      ['text', []],
      ['post', []],
    ]);
  });

  test('a numbered footnote keeps its number in pre; an empty one is pre and post', () => {
    expect(atoms('a\\footnote[3]{x} b\\footnote{} c\n')).toEqual([
      { atom: '\\footnote[3]{x}', note: ['pre:"\\\\footnote[3]{"', 'text:"x"', 'post:"}"'] },
      { atom: '\\footnote{}', note: ['pre:"\\\\footnote{"', 'post:"}"'] },
    ]);
  });

  test('a footnote in a list item, a nested one and a heading has its note', () => {
    const src =
      '\\begin{itemize}\n  \\item One\\footnote{In one.}\n  \\begin{itemize}\n' +
      '    \\item Two\\footnote{In two.} more\n  \\end{itemize}\n\\end{itemize}\n';
    const parsed = parse(src);
    expect(parsed.blocks[0].body.kind).toBe('list');
    expect(atoms(src).map((a) => a.note)).toEqual([
      ['pre:"\\\\footnote{"', 'text:"In"', 'text:" "', 'text:"one."', 'post:"}"'],
      ['pre:"\\\\footnote{"', 'text:"In"', 'text:" "', 'text:"two."', 'post:"}"'],
    ]);
    expect(atoms('\\section{Intro\\footnote{Why.}}\n')[0].note).toEqual([
      'pre:"\\\\footnote{"',
      'text:"Why."',
      'post:"}"',
    ]);
  });

  test('a footnote in a footnote is an atom of the note, with a note of its own', () => {
    const [outer] = atoms('a\\footnote{b\\footnote{c} d} e\n');
    expect(outer.note).toEqual([
      'pre:"\\\\footnote{"',
      'text:"b"',
      'atom:"\\\\footnote{c}"',
      'text:" "',
      'text:"d"',
      'post:"}"',
    ]);
  });

  test('a footnote that is not running text stays one raw atom, as every footnote was', () => {
    for (const src of [
      // A list in the note: the list path of the parser stops at its \begin.
      'a\\footnote{see \\begin{itemize}\\item x\\end{itemize}} b\n',
      'a\\footnote{see\n\\begin{itemize}\n\\item x\n\\end{itemize}\n} b\n',
      // A display, a blank line, a heading.
      'a\\footnote{see \\[x\\]} b\n',
      'a\\footnote{see $$x$$} b\n',
      'a\\footnote{one\n\ntwo} b\n',
      'a\\footnote{see \\section{x}} b\n',
      // More after the braces than the note's own: the atom takes it, as before.
      'a\\footnote{x}{y} b\n',
      'a\\footnote[1][2]{x} b\n',
      // A space before the braces, and a $ that closes outside them.
      'a\\footnote {x} b\n',
      'a\\footnote{cost $5} and $x$ b\n',
      // An \end of its own.
      'a\\footnote{x \\end{itemize} y} b\n',
    ]) {
      const parsed = parse(src);
      assertLossless(parsed);
      const all = parsed.blocks.flatMap((b) => textblocks(b.body).flat());
      expect(
        all.some((p) => p.note),
        src,
      ).toBe(false);
    }
    // A footnote with a list in a list item: the item still reads, the footnote is raw.
    const item = parse(
      '\\begin{itemize}\n\\item a\\footnote{\\begin{enumerate}\\item b\\end{enumerate}} c\n\\end{itemize}\n',
    );
    assertLossless(item);
    expect(item.blocks[0].body.kind).not.toBe('error');
    expect(JSON.stringify(item.blocks)).not.toContain('"note"');
  });

  test('a footnote takes the same source as before: only the note is new', () => {
    // The atoms with their notes left out are the atoms every footnote was (one raw atom from
    // \footnote to the end of what `unit` takes).
    for (const text of Object.values(texts)) {
      const parsed = parse(text);
      for (const b of parsed.blocks)
        for (const p of textblocks(b.body).flat())
          if (p.note) {
            expect(p.type).toBe('raw');
            expect(p.note[0].s).toBe(p.s);
            expect(p.note[p.note.length - 1].e).toBe(p.e);
          }
    }
  });

  test('random footnotes parse losslessly, and reparse as a full parse does', () => {
    const bits = [
      ...['\\footnote{', '\\footnote[2]{', '}', '{', ' word', '\n', '\n\n', '%c\n', '\\emph{'],
      ...[
        '$x$',
        '$',
        '\\cite{k}',
        '\\begin{itemize}',
        '\\item ',
        '\\end{itemize}',
        '\\\\',
        '[',
        ']',
      ],
      ...['\\url{a%b}', '\\verb|}|', '\\section{', '\\footnote', ' '],
    ];
    // Words, as most of a note is.
    const words = [' word', ' two words', 'x', '.', ',', '\\emph{a}', '\\%', '~', '--', '\\ref{s}'];
    let notes = 0;
    for (let seed = 0; seed < Math.ceil(N / 10); seed++) {
      const r = rng(7000 + seed);
      const some = (from: string[]) =>
        Array.from({ length: r.int(4) }, () => r.pick(from)).join('');
      const mixed = [...bits, ...words];
      let src = `Text ${some(words)}\\footnote{A ${some(mixed)} note.}${some(words)} end.\n`;
      let inc = parse(src);
      assertLossless(inc);
      if (JSON.stringify(inc.blocks).includes('"note"')) notes++;
      for (let step = 0; step < 10; step++) {
        const at = r.int(src.length + 1);
        src = src.slice(0, at) + r.pick(mixed) + src.slice(at + r.int(3));
        inc = reparse(inc, src);
        const full = parse(src);
        assertLossless(full);
        expect(JSON.stringify(inc.blocks), `seed ${seed} step ${step}`).toBe(
          JSON.stringify(full.blocks),
        );
      }
    }
    // Most of the footnotes the edits start from were read as notes, not left raw.
    expect(notes).toBeGreaterThan(N / 20);
  });
});

describe('floats: the caption and the cells of a simple table as pieces (P29a)', () => {
  /** The float block of `src`, checked lossless, with each part as `k:"text"` strings. */
  const float = (src: string) => {
    const parsed = parse(src);
    assertLossless(parsed);
    const block = parsed.blocks.find(
      (b) => b.body.kind === 'raw' && /^(figure|table)/.test(b.body.label),
    );
    if (!block || block.body.kind !== 'raw') throw new Error('no float');
    const body = block.body;
    const show = (part: Piece[]) =>
      part.map((q) => `${q.k}:${JSON.stringify(body.text.slice(q.s, q.e))}`);
    return {
      body,
      caption: body.caption && show(body.caption),
      cells: body.cells?.map((row) => row.map((c) => body.text.slice(c[0].e, c[c.length - 1].s))),
      show,
    };
  };

  test('a caption is its words inside its braces: `{` pre, `}` post; the float stays raw', () => {
    const src =
      '\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{a.png}\n' +
      '  \\caption[Short]{A \\emph{cat}, see $x$.\\label{f}}\n\\end{figure}\n';
    const f = float(src);
    expect(f.body.label).toBe('figure');
    expect(f.body.text).toBe(src.slice(0, -1));
    expect(f.caption).toEqual([
      'pre:"{"',
      'text:"A"',
      'text:" "',
      'open:"\\\\emph{"',
      'text:"cat"',
      'close:"}"',
      'text:","',
      'text:" "',
      'text:"see"',
      'text:" "',
      'atom:"$x$"',
      'text:"."',
      'atom:"\\\\label{f}"',
      'post:"}"',
    ]);
    expect(f.cells).toBeUndefined();
    // figure*, table and table* the same; an empty caption is its two braces.
    expect(float('\\begin{figure*}\\caption{Wide.}\\end{figure*}').caption).toEqual([
      'pre:"{"',
      'text:"Wide."',
      'post:"}"',
    ]);
    expect(float('\\begin{table*}\n\\caption{}\n\\end{table*}').caption).toEqual([
      'pre:"{"',
      'post:"}"',
    ]);
    // A footnote in a caption keeps its note.
    const note = float('\\begin{table}\\caption{a\\footnote{b}}\\end{table}').body.caption!;
    expect(note.find((p) => p.k === 'atom')!.note).toHaveLength(3);
  });

  test('a caption that is not running text, or no caption, leaves the float as it was', () => {
    for (const src of [
      '\\begin{figure}\\includegraphics{a}\\end{figure}',
      '\\begin{figure}\n% \\caption{commented out}\n\\end{figure}',
      '\\begin{figure}\\caption{one\n\ntwo}\\end{figure}',
      '\\begin{figure}\\caption{see \\[x\\]}\\end{figure}',
      '\\begin{figure}\\caption{see $$x$$}\\end{figure}',
      '\\begin{figure}\\caption{a \\begin{itemize}\\item b\\end{itemize}}\\end{figure}',
      '\\begin{figure}\\caption{cost $5} and $x$.\\end{figure}',
      '\\begin{figure}\\caption{a \\section{b}}\\end{figure}',
    ]) {
      const f = float(src);
      expect(f.body.caption, src).toBeUndefined();
      expect(Object.keys(f.body).sort(), src).toEqual(['kind', 'label', 'text']);
    }
  });

  test('a simple table is cells of words; its `&`, `\\\\` and rules are in no cell', () => {
    const src =
      '\\begin{table}[h]\n\\centering\n\\caption{Results.}\n\\begin{tabular}{@{}lr@{}}\n\\toprule\n' +
      'Name & \\textbf{Value} \\\\\n\\midrule\nalpha &  \\\\\n$x$ & 1\\,000 \\\\*\n' +
      '\\emph{b} c&d\\\\ \\hline\n\\bottomrule\n\\end{tabular}\n\\end{table}';
    const f = float(src);
    expect(f.caption).toEqual(['pre:"{"', 'text:"Results."', 'post:"}"']);
    // A cell's words take the spaces after them on their line, as a paragraph's do: an empty
    // cell is the space before its `\\`.
    expect(f.cells).toEqual([
      ['Name ', '\\textbf{Value} '],
      ['alpha ', ' '],
      ['$x$ ', '1\\,000 '],
      ['\\emph{b} c', 'd'],
    ]);
    // Each cell's pre and post take no characters: they are where its words start and end.
    const cells = f.body.cells!.flat();
    for (const c of cells) {
      expect(c[0].s).toBe(c[0].e);
      expect(c[c.length - 1].s).toBe(c[c.length - 1].e);
    }
    // An empty cell starts after the space after its `&`, so text typed in it stays off the `&`.
    const empty = f.body.cells![1][1];
    expect(f.body.text.slice(empty[0].s - 2, empty[0].s + 3)).toBe('&  \\\\');
    expect(f.show(f.body.cells![3][0])).toEqual([
      'pre:""',
      'open:"\\\\emph{"',
      'text:"b"',
      'close:"}"',
      'text:" "',
      'text:"c"',
      'post:""',
    ]);
    // tabular* and tabularx take a width first; a figure with a tabular has cells too.
    expect(
      float('\\begin{table}\\begin{tabularx}{\\linewidth}{lX}a & b\\\\\\end{tabularx}\\end{table}')
        .cells,
    ).toEqual([['a ', 'b']]);
    expect(float('\\begin{figure}\\begin{tabular}{c}x\\end{tabular}\\end{figure}').cells).toEqual([
      ['x'],
    ]);
  });

  test('a table that is not a plain grid has no cells, and keeps its caption', () => {
    const table = (body: string) =>
      `\\begin{table}\n\\caption{T.}\n\\begin{tabular}{ll}\n${body}\n\\end{tabular}\n\\end{table}`;
    for (const body of [
      '\\multicolumn{2}{c}{a} \\\\\nb & c \\\\',
      '\\multirow{2}{*}{a} & b \\\\\n & c \\\\',
      'a & \\begin{tabular}{l}x\\end{tabular} \\\\',
      'a & b \\\\[2pt]\nc & d \\\\',
      'a & b \\\\ [2pt]\nc & d \\\\',
      // A `*` the `\\` before it would read as its star.
      'a & b \\\\\n*c & d \\\\',
      'a & b \\tabularnewline\nc & d \\\\',
      'a & \\verb|&| \\\\',
      // A formula or a group across a cell's `&`.
      '$a & b$ \\\\',
      '\\textbf{a & b} & c \\\\',
      // A comment in a cell, rows of different lengths, a cell right after a `\\`.
      'a % note\n & b \\\\',
      'a & b \\\\\nc \\\\',
      'a & b \\\\c & d \\\\',
      // A brace that closes in the table and not in a cell, a blank line in a cell.
      'a } & b \\\\',
      'a & b\n\nc \\\\',
    ]) {
      const f = float(table(body));
      expect(f.cells, body).toBeUndefined();
      expect(f.caption, body).toEqual(['pre:"{"', 'text:"T."', 'post:"}"']);
    }
    // A tabular outside a float is not read for cells (only floats are, P29a).
    const bare = parse('\\begin{tabular}{l}a\\end{tabular}\n');
    expect(bare.blocks[0].body).toEqual({
      kind: 'raw',
      label: 'tabular',
      text: '\\begin{tabular}{l}a\\end{tabular}',
    });
  });

  test('a float takes the same source as before: only its caption and cells are new', () => {
    let captions = 0;
    let tables = 0;
    for (const text of Object.values(texts)) {
      const parsed = parse(text);
      for (const b of parsed.blocks) {
        const body = b.body;
        if (body.kind !== 'raw' || !/^(figure|table)\*?$/.test(body.label)) continue;
        // The block is the one a float always was: from its \begin to its \end.
        expect(body.text.startsWith(`\\begin{${body.label}}`)).toBe(true);
        expect(body.text.endsWith(`\\end{${body.label}}`)).toBe(true);
        // Every caption of the fixtures' floats is read, at the braces floatParts finds.
        const f = floatParts(body.text)!;
        expect(!!body.caption).toBe(!!f.caption);
        if (body.caption) {
          captions++;
          expect(body.caption[0].e).toBe(f.caption!.at);
          expect(body.caption[body.caption.length - 1].s).toBe(f.caption!.end);
        }
        if (body.cells) {
          tables++;
          // Each cell's words are the cell floatParts reads, with the spaces after them.
          const words = (c: Piece[]) => body.text.slice(c[0].e, c[c.length - 1].s);
          expect(body.cells.map((row) => row.map((c) => [c[0].e, words(c).trimEnd()]))).toEqual(
            f.table!.rows.map((row) => row.map((c) => [c.at, c.text])),
          );
        }
      }
    }
    expect(captions).toBeGreaterThanOrEqual(9);
    expect(tables).toBeGreaterThanOrEqual(5);
  });

  test('random floats parse losslessly, and reparse as a full parse does', () => {
    const bits = [
      ...['\\caption{', '\\caption[s]{', '}', '{', ' & ', '&', ' \\\\\n', '\\\\', '\\hline\n'],
      ...['\\begin{tabular}{ll}\n', '\\end{tabular}', '\\multicolumn{2}{c}{', '$x$', '$', '%c\n'],
      ...['\n', '\n\n', '\\emph{', '\\footnote{', '\\verb|&|', '\\\\[2pt]', '\\end{table}', ' '],
    ];
    const words = [' word', ' two words', 'x', '.', '\\emph{a}', '\\%', '~', '--', '\\ref{s}'];
    let read = 0;
    for (let seed = 0; seed < Math.ceil(N / 10); seed++) {
      const r = rng(9000 + seed);
      const some = (from: string[]) =>
        Array.from({ length: r.int(4) }, () => r.pick(from)).join('');
      const mixed = [...bits, ...words];
      const cell = () => `${some(words)}${r.int(4) ? '' : r.pick(mixed)}`;
      const rows = Array.from({ length: 1 + r.int(3) }, () => `${cell()} & ${cell()} \\\\\n`);
      let src =
        `Text before.\n\n\\begin{table}\n\\caption{A ${some(mixed)} caption.}\n` +
        `\\begin{tabular}{ll}\n\\hline\n${rows.join('')}\\end{tabular}\n\\end{table}\n\nAfter.\n`;
      let inc = parse(src);
      assertLossless(inc);
      if (JSON.stringify(inc.blocks).includes('"cells"')) read++;
      for (let step = 0; step < 10; step++) {
        const at = r.int(src.length + 1);
        src = src.slice(0, at) + r.pick(mixed) + src.slice(at + r.int(3));
        inc = reparse(inc, src);
        const full = parse(src);
        assertLossless(full);
        expect(JSON.stringify(inc.blocks), `seed ${seed} step ${step}`).toBe(
          JSON.stringify(full.blocks),
        );
      }
    }
    // Most of the tables the edits start from were read as cells, not left raw.
    expect(read).toBeGreaterThan(N / 20);
  });
});

/** The ICML 2025 template's front matter (the fixtures have none; #498–#501 drew its title). */
const ICML = String.raw`\documentclass{article}
\usepackage{microtype}
\usepackage{icml2025}

\icmltitlerunning{Instructions for ICML 2025}

\begin{document}

\twocolumn[
\icmltitle{Submission and Formatting Instructions for \\
           International Conference on Machine Learning (ICML 2025)}

\icmlsetsymbol{equal}{*}

\begin{icmlauthorlist}
\icmlauthor{Firstname1 Lastname1}{equal,yyy}
\icmlauthor{Firstname2 Lastname2}{equal,yyy,comp}
\end{icmlauthorlist}

\icmlaffiliation{yyy}{Department of XXX, University of YYY, Location, Country}
\icmlcorrespondingauthor{Firstname1 Lastname1}{first1.last1@xxx.edu}
\icmlkeywords{Machine Learning, ICML}

\vskip 0.3in
]

\printAffiliationsAndNotice{\icmlEqualContribution}

\begin{abstract}
This document provides a basic paper template and submission guidelines.
\end{abstract}

\section{Electronic Submission}
Submission to ICML 2025 will be entirely electronic.
\end{document}
`;

describe('front matter: the title, authors and keywords as pieces (P20a)', () => {
  /**
   * The front matter of the raw block labelled `label` in `src`, checked lossless: each field as
   * `command: words` (the words inside its braces) where it is read, or `command raw: source`
   * (the whole command) where it is one raw piece.
   */
  const front = (src: string, label: string) => {
    const parsed = parse(src);
    assertLossless(parsed);
    const block = parsed.blocks.find((b) => b.body.kind === 'raw' && b.body.label === label);
    if (!block || block.body.kind !== 'raw') throw new Error(`no ${label} block`);
    const { text, front: fields = [] } = block.body;
    return fields.map((f) =>
      f.pieces
        ? `${f.command}: ${text.slice(f.pieces[0].e, f.pieces[f.pieces.length - 1].s)}`
        : `${f.command} raw: ${text.slice(f.s, f.e)}`,
    );
  };
  /** The pieces of field `k` of the block labelled `label`, as `k:"source"`. */
  const pieces = (src: string, label: string, k = 0) => {
    const body = parse(src).blocks.find(
      (b) => b.body.kind === 'raw' && b.body.label === label,
    )!.body;
    if (body.kind !== 'raw') throw new Error('not raw');
    return body.front![k].pieces!.map((q) => `${q.k}:${JSON.stringify(body.text.slice(q.s, q.e))}`);
  };
  /** The kinds and labels of the blocks of `src` after `\maketitle` or the title, without spaces. */
  const shape = (src: string) =>
    parse(src)
      .blocks.filter((b) => b.body.kind !== 'ws')
      .map((b) => (b.body.kind === 'raw' ? `raw ${b.body.label}` : b.body.kind));

  test('article: the title and the authors between `\\and` are words; the preamble stays one block', () => {
    const src = texts['article-basic/main.tex'];
    expect(front(src, 'preamble')).toEqual([
      'title: A Small Study of Merge Latency',
      'author: A. Researcher \\and B. Colleague',
    ]);
    // `\and` is one raw piece between the names; `{` and `}` are the field's pre and post.
    expect(pieces(src, 'preamble', 1)).toEqual([
      'pre:"{"',
      'text:"A."',
      'text:" "',
      'text:"Researcher"',
      'text:" "',
      'atom:"\\\\and"',
      'text:" "',
      'text:"B."',
      'text:" "',
      'text:"Colleague"',
      'post:"}"',
    ]);
    // The preamble is the block it was, over the same text; `\date{}` is no field.
    const p = parse(src);
    expect(p.blocks[0].body.text).toBe(src.slice(0, src.indexOf('\\begin{document}') + 16));
    expect(shape(src).slice(0, 6)).toEqual([
      'raw preamble',
      'raw maketitle',
      'raw abstract',
      'para',
      'raw end',
      'heading',
    ]);
  });

  test('amsart: title, author and keywords in the preamble; address and email are not read', () => {
    const src = texts['ams-multifile/main.tex'];
    expect(front(src, 'preamble')).toEqual([
      'title: Convergence of Splice Sequences',
      'author: A. Mathematician',
      'keywords: splices, convergence',
    ]);
    // The abstract before `\maketitle` is prose, as it was.
    expect(shape(src).slice(0, 5)).toEqual([
      'raw preamble',
      'raw abstract',
      'para',
      'raw end',
      'raw maketitle',
    ]);
  });

  test("IEEEtran: the title is words with its line break; the author's blocks are one raw piece", () => {
    const src = texts['ieee-multifile/main.tex'];
    expect(front(src, 'title')).toEqual([
      'title: Byte-Preserving Visual Editing\\\\of Structured Source',
    ]);
    expect(pieces(src, 'title')).toEqual([
      'pre:"{"',
      'text:"Byte-Preserving"',
      'text:" "',
      'text:"Visual"',
      'text:" "',
      'text:"Editing"',
      'atom:"\\\\\\\\"',
      'text:"of"',
      'text:" "',
      'text:"Structured"',
      'text:" "',
      'text:"Source"',
      'post:"}"',
    ]);
    const author = src.slice(src.indexOf('\\author{'), src.indexOf('\n\n\\maketitle'));
    expect(front(src, 'author')).toEqual([`author raw: ${author}`]);
    // The abstract and the keywords are prose between their `\begin` and `\end` lines.
    expect(shape(src).slice(0, 10)).toEqual([
      'raw preamble',
      'raw title',
      'raw author',
      'raw maketitle',
      'raw abstract',
      'para',
      'raw end',
      'raw IEEEkeywords',
      'para',
      'raw end',
    ]);
  });

  test("ICML: the title in `\\twocolumn[…]` is words; the class's own authors are raw pieces", () => {
    expect(front(ICML, 'twocolumn')).toEqual([
      'icmltitle: Submission and Formatting Instructions for \\\\\n' +
        '           International Conference on Machine Learning (ICML 2025)',
      'icmlauthor raw: \\icmlauthor{Firstname1 Lastname1}{equal,yyy}',
      'icmlauthor raw: \\icmlauthor{Firstname2 Lastname2}{equal,yyy,comp}',
    ]);
    // The running title in the preamble is not the title.
    expect(front(ICML, 'preamble')).toEqual([]);
    const fields = parse(ICML).blocks.find(
      (b) => b.body.kind === 'raw' && b.body.label === 'twocolumn',
    )!.body as Extract<Body, { kind: 'raw' }>;
    expect(fields.front!.map((f) => f.name)).toEqual(['title', 'author', 'author']);
  });

  test('a title, an author or keywords alone on a line of the document are fields of that block', () => {
    // acmart writes them after `\begin{document}`, one command to a line.
    expect(front(texts['real-acm/main.tex'], 'title')).toEqual([
      'title: Reading Receipts for Shared Notebooks',
    ]);
    expect(front(texts['real-acm/main.tex'], 'keywords')).toEqual([
      'keywords: notebooks, awareness, collaboration',
    ]);
    expect(front('\\begin{document}\n\\author{Ines Carvalho}\n', 'author')).toEqual([
      'author: Ines Carvalho',
    ]);
    // A short title is the class's: the long one is the field's words.
    expect(front('\\title[Short]{A \\emph{long} title}\n', 'title')).toEqual([
      'title: A \\emph{long} title',
    ]);
  });

  test('author markup the parser does not understand stays one raw piece', () => {
    for (const author of [
      // A class's own forms.
      '\\author[a]{Maren Olsen}',
      '\\author*{Maren Olsen}',
      '\\author{Maren Olsen}{Example Institute}',
      '\\author{\\IEEEauthorblockN{First Author}\n\\IEEEauthorblockA{Example University}}',
      '\\author{Ilse Brandt\\inst{1} \\and Joao Pires\\inst{2}}',
      // A note, an affiliation on a line of its own, a formula, an address.
      '\\author{A. Writer\\thanks{Funded by nobody.}}',
      '\\author{A. Writer\\\\ Example University}',
      '\\author{A. Writer $^1$}',
      '\\author{A. Writer \\orcid{0000-0000}}',
      '\\author{A. Writer \\and{} B. Writer}',
      // Not running text at all.
      '\\author{A. Writer\n\nB. Writer}',
      '\\author{see \\[x\\]}',
    ]) {
      const src = `\\documentclass{article}\n${author}\n\\begin{document}\nText.\n`;
      expect(front(src, 'preamble'), author).toEqual([`${author.slice(1, 7)} raw: ${author}`]);
    }
  });

  test('a title or keywords that are not running text are one raw piece too', () => {
    for (const cmd of ['\\title{one\n\ntwo}', '\\title{see $$x$$}', '\\keywords{a \\section{b}}']) {
      const src = `${cmd}\n\\begin{document}\n`;
      expect(front(src, 'preamble'), cmd).toEqual([
        `${cmd.slice(1, cmd.indexOf('{'))} raw: ${cmd}`,
      ]);
    }
  });

  test('what only looks like a title is no field', () => {
    for (const pre of [
      '\\newcommand{\\title}[1]{x}',
      '\\renewcommand\\title[1]{x}',
      '\\def\\title#1{x}',
      '\\let\\title\\relax',
      '% \\title{commented out}',
      '{\\title{in a group}}',
      '\\newcommand{\\settitle}{\n\\title{in a definition}\n}',
      '\\makeatletter \\title{not at the start of its line}',
      '\\titlerunning{Running}\n\\authorrunning{A. W.}',
      '\\title',
      '\\title{never closed',
      '\\title\n\n{after a blank line}',
    ]) {
      const src = `${pre}\n\\begin{document}\nText.\n`;
      const p = parse(src);
      assertLossless(p);
      expect(p.blocks[0].body, pre).toEqual({
        kind: 'raw',
        label: 'preamble',
        text: src.slice(0, src.indexOf('\\begin{document}') + 16),
      });
    }
    // In a paragraph a title command is an atom, as before.
    const para = parse('\\begin{document}\n\\title{A}\\author{B}\n');
    expect(para.blocks.filter((b) => b.body.kind !== 'ws').map((b) => b.body.kind)).toEqual([
      'raw',
      'para',
    ]);
  });

  test('every fixture: front matter is found where its commands start their lines, nowhere else', () => {
    let read = 0;
    let raw = 0;
    for (const [path, text] of Object.entries(texts)) {
      const parsed = parse(text);
      for (const b of parsed.blocks) {
        if (b.body.kind !== 'raw' || !b.body.front) continue;
        expect(['preamble', 'title', 'author', 'keywords', 'twocolumn'], path).toContain(
          b.body.label,
        );
        for (const f of b.body.front) {
          const cmd = b.body.text.slice(f.s, f.e);
          expect(cmd.startsWith(`\\${f.command}`), path).toBe(true);
          if (f.pieces) read++;
          else raw++;
        }
      }
    }
    // The fixtures' titles, plain authors and keywords are read (15 papers; pages-faces/boxfit's
    // `\title` and `\author` are the 30th and 31st, pages-feel/twocol's `\icmltitle` the 32nd,
    // pages-bib/far's the 33rd);
    // the IEEE author (`\IEEEauthorblockN`) and the two elsarticle ones (`\author[a]`) are raw,
    // and none else.
    expect({ read, raw }).toEqual({ read: 33, raw: 3 });
  });

  test('random edits of the four templates’ front matter parse losslessly, as a full parse does', () => {
    const bits = [
      ...['\\title{', '\\author{', '\\keywords{', '\\and ', '\\thanks{', '\\\\', '}', '{', '\n'],
      ...['\n\n', '%', '$x$', '$', '\\emph{', '[', ']', '\\author[a]{', '\\icmltitle{', ' ', '~'],
      ...['word', '\\begin{document}', '\\def\\title', '\\IEEEauthorblockN{', '\\inst{1}'],
    ];
    const bases = [
      texts['article-basic/main.tex'],
      texts['ams-multifile/main.tex'],
      texts['ieee-multifile/main.tex'],
      ICML,
    ];
    let fields = 0;
    for (let seed = 0; seed < Math.ceil(N / 10); seed++) {
      const r = rng(15_000 + seed);
      let src = bases[seed % 4];
      // Edits near the front matter: before the first `\section`.
      const head = src.indexOf('\\section');
      let inc = parse(src);
      for (let step = 0; step < 10; step++) {
        const at = r.int(head + 1);
        src = src.slice(0, at) + r.pick(bits) + src.slice(at + r.int(3));
        inc = reparse(inc, src);
        const full = parse(src);
        assertLossless(full);
        expect(JSON.stringify(inc.blocks), `seed ${seed} step ${step}`).toBe(
          JSON.stringify(full.blocks),
        );
        fields += full.blocks.filter((b) => b.body.kind === 'raw' && b.body.front).length;
      }
    }
    // Most texts keep a block with front matter in it.
    expect(fields).toBeGreaterThan(N / 2);
  });
});

test('a group that opens with a font switch is styled text', () => {
  const run = (src: string) => {
    const p = parse(src);
    assertLossless(p);
    const b = p.blocks.find((x) => x.body.kind === 'para' || x.body.kind === 'heading');
    const body = b!.body as { text: string; pieces: import('./index.ts').Piece[] };
    return {
      body,
      pieces: body.pieces,
      cut: (q: { s: number; e: number }) => body.text.slice(q.s, q.e),
    };
  };
  const g = run('A {\\em big} cat.\n');
  const at = g.pieces.findIndex((q) => q.k === 'open');
  expect(g.pieces.slice(at, at + 3).map((q) => q.k)).toEqual(['open', 'text', 'close']);
  expect(g.pieces[at].mark).toBe('emph');
  expect(g.pieces[at + 1].marks).toEqual(['emph']);
  expect(g.cut(g.pieces[at])).toBe('{\\em ');
  expect(g.cut(g.pieces[at + 2])).toBe('}');
  expect(g.pieces.filter((q) => q.k === 'atom')).toEqual([]);
  // Every switch gives its group's style.
  const names: [string, string][] = [
    ['em', 'emph'],
    ['it', 'textit'],
    ['itshape', 'textit'],
    ['bf', 'textbf'],
    ['bfseries', 'textbf'],
    ['tt', 'texttt'],
    ['ttfamily', 'texttt'],
  ];
  for (const [name, mark] of names) {
    const r = run(`A {\\${name} word} b.\n`);
    expect(r.pieces.find((q) => q.k === 'open')?.mark, name).toBe(mark);
    expect(
      r.pieces.filter((q) => q.k === 'atom'),
      name,
    ).toEqual([]);
  }
  // The line break and indentation behind the name belong to the opening.
  const nl = run('A {\\bf\n  two lines} b.\n');
  expect(nl.cut(nl.pieces.find((q) => q.k === 'open')!)).toBe('{\\bf\n  ');
  // The `{}` the bridge writes after the name keeps a typed letter out of it.
  const empty = run('A {\\em{}x} b.\n');
  expect(empty.cut(empty.pieces.find((q) => q.k === 'open')!)).toBe('{\\em{}');
  // Nested groups.
  const nest = run('A {\\bf a {\\it b} c} d.\n');
  const seen = nest.pieces
    .filter((q) => q.k === 'text')
    .map((q) => q.marks.join('+'))
    .filter((m, i, all) => m !== all[i - 1]);
  expect(seen).toEqual(['', 'textbf', 'textbf+textit', 'textbf', '']);
  // In a heading and in a list item.
  expect(
    run('\\section{{\\bf T} x}\n').pieces.some((q) => q.k === 'open' && q.mark === 'textbf'),
  ).toBe(true);
  const item = parse('\\begin{itemize}\n\\item a {\\em b} c\n\\end{itemize}\n');
  assertLossless(item);
  expect(JSON.stringify(item)).toContain('"mark":"emph"');
  // The pieces tile the block.
  for (const src of ['A {\\em big} cat.\n', 'A {\\bf\n  x {\\it y} z} b.\n', 'A {\\em{}x} b.\n']) {
    const r = run(src);
    let at = 0;
    for (const q of r.pieces) {
      expect(q.s, src).toBe(at);
      at = q.e;
    }
    expect(at, src).toBeLessThanOrEqual(r.body.text.length);
  }
});

test('a group with a bare command, an empty one or another command stays one raw atom', () => {
  const atoms = (src: string) => {
    const p = parse(src);
    assertLossless(p);
    const b = p.blocks.find((x) => x.body.kind === 'para')!;
    return (b.body as { pieces: { k: string; type?: string }[] }).pieces.filter(
      (q) => q.k === 'atom' || q.k === 'open',
    );
  };
  for (const src of [
    'a {\\bf \\small x} b.\n',
    'a {\\em} b.\n',
    'a {\\em } b.\n',
    'a { \\em x} b.\n',
    'a {\\sc w} b.\n',
    'a {\\emph x} b.\n',
    'a {\\em x\n\ny} b.\n',
    'a {\\em x \\LaTeX\\ y} b.\n',
  ]) {
    const r = atoms(src);
    expect(
      r.map((q) => q.k),
      src,
    ).toEqual(['atom']);
    expect(r[0].type, src).toBe('raw');
  }
  const cost = parse('a {\\em cost $5} b.\n');
  expect(cost.blocks.map((b) => b.body.kind)).not.toContain('error');
  expect(atoms('a {\\em cost $5} b.\n').map((q) => q.k)).toEqual(['atom']);
  expect(parse('A {\\em x\n').blocks.map((b) => b.body.kind)).toContain('error');
});

test('comment lines that follow one another in a paragraph are one atom', () => {
  const para = (src: string) => {
    const p = parse(src);
    assertLossless(p);
    return p.blocks.filter((b) => b.body.kind === 'para');
  };
  const pieces = (src: string) =>
    (para(src)[0].body as { pieces: { k: string; s: number; e: number; type?: string }[] }).pieces;
  const A = 'We show that\n% old one\n  % old two\nthe result holds.\n';
  const [b] = para(A);
  expect(para(A)).toHaveLength(1);
  const ps = pieces(A);
  const raws = ps.filter((q) => q.k === 'atom' && q.type === 'raw');
  expect(raws).toHaveLength(1);
  expect(A.slice(raws[0].s + b.start, raws[0].e + b.start)).toBe('% old one\n  % old two');
  const at = ps.indexOf(raws[0]);
  expect(A.slice(ps[at - 1].s + b.start, ps[at - 1].e + b.start)).toBe('\n');
  expect(A.slice(ps[at + 1].s + b.start, ps[at + 1].e + b.start)).toBe('\n');
  expect(ps[at - 1].k).toBe('ws');
  expect(ps[at + 1].k).toBe('ws');
  for (let k = 1; k < ps.length; k++) expect(ps[k].s).toBe(ps[k - 1].e);
  const one = pieces('a % x\nb\n').filter((q) => q.k === 'atom');
  expect(one).toHaveLength(1);
  expect('a % x\nb\n'.slice(one[0].s, one[0].e)).toBe('% x');
  const bare = pieces('word%\n next\n').filter((q) => q.k === 'atom');
  expect(bare).toHaveLength(1);
  expect('word%\n next\n'.slice(bare[0].s, bare[0].e)).toBe('%');
  // Guards.
  const apart = parse('% a\n\n% b\n');
  expect(apart.blocks.filter((x) => x.body.kind === 'raw')).toHaveLength(2);
  expect(para('A\n% c\n\nB\n')).toHaveLength(2);
  expect(pieces('50\\% of\n').filter((q) => q.k === 'atom')).toHaveLength(0);
});

test('a command that prints nothing is an atom of its own', () => {
  const pieces = (src: string) => {
    const p = parse(src);
    assertLossless(p);
    const b = p.blocks.find((x) => x.body.kind === 'para')!;
    const ps = (
      b.body as { pieces: { k: string; s: number; e: number; type?: string; ch?: string }[] }
    ).pieces;
    for (let k = 1; k < ps.length; k++) expect(ps[k].s).toBe(ps[k - 1].e);
    return ps.map((q) => [q.k, src.slice(b.start + q.s, b.start + q.e), q.ch ?? '']);
  };
  const a = pieces('\\noindent{\\bf Setup.} We train.\n');
  expect(a.slice(0, 4)).toEqual([
    ['atom', '\\noindent', ''],
    ['open', '{\\bf ', ''],
    ['text', 'Setup.', ''],
    ['close', '}', ''],
  ]);
  expect(pieces('\\noindent{}\\textbf{S}\n')[0]).toEqual(['atom', '\\noindent{}', '']);
  const e = pieces('Smith et al.\\\nshow it.\n');
  expect(e.filter((q) => q[0] === 'esc')).toEqual([['esc', '\\\n', ' ']]);
  expect(e.map((q) => q[0])).not.toContain('ws');
  const two = parse('Smith et al.\\\n\nNext\n');
  assertLossless(two);
  expect(two.blocks.filter((b) => b.body.kind === 'para')).toHaveLength(2);
  const br = pieces('one \\\\[2pt]\ntwo\n');
  const at = br.findIndex((q) => q[1] === '\\\\[2pt]');
  expect(br[at][0]).toBe('atom');
  expect(br[at + 1][0]).toBe('ws');
  expect(pieces('a\\ b\n').filter((q) => q[0] === 'esc')).toEqual([['esc', '\\ ', ' ']]);
});

// TeX's ligatures: shown as the one character the PDF has, kept as typed in the source.
describe('TeX ligatures in plain text, where asked for (Pages)', () => {
  test('not asked for, nothing changes: the text stays as typed, and \\symbol{34} is a straight quote', () => {
    const p = parse('a -- b --- c ``d\'\' "e" \\symbol{34}\n');
    const pieces = (p.blocks[0].body as Extract<Body, { kind: 'para' }>).pieces;
    expect(pieces.filter((x) => x.k === 'esc').map((x) => x.ch)).toEqual(['"']);
    expect(p.ligatures).toBeUndefined();
    expect(reparse(p, 'a -- b\n').ligatures).toBeUndefined();
  });
  test("asked for, it is kept by reparse, and \\symbol{34} is the quote OT1 prints, or T1's", () => {
    const p = parse('a -- b\n', undefined, { ligatures: true });
    expect(reparse(p, 'a -- b ---\n').ligatures).toBe(true);
    const sym = (s: string) =>
      (
        parse(s, undefined, { ligatures: true }).blocks.find((b) => b.body.kind === 'para')!
          .body as Extract<Body, { kind: 'para' }>
      ).pieces
        .filter((x) => x.k === 'esc')
        .map((x) => x.ch);
    expect(sym('\\symbol{34}x\n')).toEqual(['\u201d']);
    expect(sym('\\usepackage[T1]{fontenc}\n\\begin{document}\n\\symbol{34}x\n')).toEqual(['"']);
  });
  const shown = (src: string) => {
    const p = parse(src, undefined, { ligatures: true });
    assertLossless(p);
    const { start, body } = p.blocks.find((x) => x.body.kind === 'para')!;
    return (body as Extract<Body, { kind: 'para' }>).pieces
      .filter((x) => ['text', 'esc', 'atom', 'ws'].includes(x.k))
      .map((x) => (x.k === 'esc' ? x.ch : src.slice(start + x.s, start + x.e)))
      .join('');
  };
  test('-- and --- are an en and an em dash; a lone hyphen is not a ligature', () => {
    expect(shown('one machine -- no hops --- none\n')).toBe(
      'one machine \u2013 no hops \u2014 none',
    );
    expect(shown('pages 3--4, a well-known result\n')).toBe('pages 3\u20134, a well-known result');
    expect(shown('a----b\n')).toBe('a\u2014-b');
  });
  test("`` and '' are curly double quotes; a single quote is curly too (QUOTES)", () => {
    expect(shown("the ``slow path'' it's\n")).toBe('the \u201cslow path\u201d it\u2019s');
  });
  test('a straight " prints as the right double quote, or stays straight in T1', () => {
    expect(shown('say "yes"\n')).toBe('say \u201dyes\u201d');
    const t1 = '\\usepackage[T1]{fontenc}\n\\begin{document}\n\nsay "yes"\n';
    expect(shown(t1)).toBe('say "yes"');
  });
  test('each ligature is one esc piece over exactly its source bytes', () => {
    const src = "a--b---c``d''e\"f\n";
    const p = parse(src, undefined, { ligatures: true });
    const escs = (p.blocks[0].body as Extract<Body, { kind: 'para' }>).pieces.filter(
      (x) => x.k === 'esc',
    );
    expect(escs.map((x) => [src.slice(x.s, x.e), x.ch])).toEqual([
      ['--', '\u2013'],
      ['---', '\u2014'],
      ['``', '\u201c'],
      ["''", '\u201d'],
      ['"', '\u201d'],
    ]);
  });
  test('not in a typewriter face, not across a group, not in an atom', () => {
    expect(shown('\\texttt{a--b} c\n')).toBe('a--b c');
    expect(shown('a-{}-b\n')).toBe('a-{}-b');
    expect(shown('see \\url{http://x.org/a--b} now\n')).toBe('see \\url{http://x.org/a--b} now');
  });
});
