import { expect, test } from 'vitest';
import { rng, type Rng } from '../../latex/src/testutil.ts';
import { type Paper, paperOf, route, type Side, toFile, toPaper } from './paper.ts';
import type { Edit } from './translate.ts';

/** `files` with each file's splices made, last first, as the bridge makes them in its text. */
function applied(files: Record<string, string>, edits: Record<string, Edit[]>) {
  const out = { ...files };
  for (const [file, list] of Object.entries(edits))
    for (const e of [...list].reverse())
      out[file] = out[file].slice(0, e.from) + e.insert + out[file].slice(e.to);
  return out;
}

/** The paper's text with one splice made: what the editor shows after the edit. */
const spliced = (text: string, e: Edit) => text.slice(0, e.from) + e.insert + text.slice(e.to);

// Three levels: main.tex reads sections/intro.tex, which reads sections/intro/detail.tex (named
// from the root's folder, as TeX does); method.tex starts with an include and ends with an empty
// one. The text outside the commands has no `\`, `%` or braces, and nothing typed adds one, so no
// edit can change which files are read.
const TREE: Record<string, string> = {
  'main.tex':
    'Root opens.\n\\input{sections/intro}\nRoot middle.\n\\include{sections/method}\nRoot closes.\n',
  'sections/intro.tex': 'Intro starts.\n\\input{sections/intro/detail}\nIntro ends.\n',
  'sections/intro/detail.tex': 'Detail text.\n',
  'sections/method.tex': '\\input{figures/plot}Method body.\n\\input{sections/empty}',
  'figures/plot.tex': 'Plot.\n',
  'sections/empty.tex': '',
};

test('the paper is the root with each included file in place of its command', () => {
  const p = paperOf(TREE, 'main.tex');
  expect(p.text).toBe(
    'Root opens.\nIntro starts.\nDetail text.\n\nIntro ends.\n\nRoot middle.\nPlot.\nMethod body.\n\nRoot closes.\n',
  );
  expect(p.runs.map((r) => r.file)).toEqual([
    'main.tex',
    'sections/intro.tex',
    'sections/intro/detail.tex',
    'sections/intro.tex',
    'main.tex',
    'figures/plot.tex',
    'sections/method.tex',
    'sections/empty.tex',
    'main.tex',
  ]);
  // Every visible character is the file's own, at the position the map gives.
  for (const r of p.runs)
    expect(p.text.slice(r.at, r.at + r.to - r.from)).toBe(TREE[r.file].slice(r.from, r.to));
});

test('includes resolve as TeX resolves them, and the ones that cannot be followed stay text', () => {
  const files = {
    'paper/main.tex': [
      '% \\input{sections/old}',
      'A \\input{sections/a} B',
      '\\include{sections/b.tex}',
      '\\input sections/a',
      '\\input{missing}',
      '\\input{\\dir/x}',
      'C\\% \\input{sections/c}',
      '',
    ].join('\n'),
    'paper/sections/a.tex': '[a \\input{main}]',
    'paper/sections/b.tex': '[b]',
    'paper/sections/c.tex': '[c]',
    'paper/sections/old.tex': '[old]',
  };
  // Commented out: text. Named from the root's folder, `.tex` added or written. Read a second time
  // (here `\input sections/a`), a cycle back to the root, missing or named by a macro: text.
  expect(paperOf(files, 'paper/main.tex').text).toBe(
    [
      '% \\input{sections/old}',
      'A [a \\input{main}] B',
      '[b]',
      '\\input sections/a',
      '\\input{missing}',
      '\\input{\\dir/x}',
      'C\\% [c]',
      '',
    ].join('\n'),
  );
  // The bare form is read up to the name's end.
  expect(paperOf({ 'm.tex': '\\input a x', 'a.tex': 'A' }, 'm.tex').text).toBe('A x');
});

test('an edit at the very start of an included file', () => {
  const p = paperOf(TREE, 'main.tex');
  const start = 'Root opens.\n'.length;
  expect(toFile(p, start, 'after')).toEqual({ file: 'sections/intro.tex', offset: 0 });
  expect(toFile(p, start, 'before')).toEqual({ file: 'main.tex', offset: start });
  // Typed with the caret come from the included file: the text joins it.
  expect(route(p, { from: start, to: start, insert: 'New. ' }, 'after')).toEqual({
    'sections/intro.tex': [{ from: 0, to: 0, insert: 'New. ' }],
  });
  // Come from the root: the root's, before the command.
  expect(route(p, { from: start, to: start, insert: 'New. ' }, 'before')).toEqual({
    'main.tex': [{ from: start, to: start, insert: 'New. ' }],
  });
  // Deleting the file's first characters touches that file only, on either side.
  expect(route(p, { from: start, to: start + 6, insert: '' }, 'before')).toEqual({
    'sections/intro.tex': [{ from: 0, to: 6, insert: '' }],
  });
});

test('an edit at the very end of an included file', () => {
  const p = paperOf(TREE, 'main.tex');
  const end = p.text.indexOf('Intro ends.\n') + 'Intro ends.\n'.length;
  const intro = TREE['sections/intro.tex'].length;
  const after = TREE['main.tex'].indexOf('\nRoot middle');
  expect(toFile(p, end, 'before')).toEqual({ file: 'sections/intro.tex', offset: intro });
  expect(toFile(p, end, 'after')).toEqual({ file: 'main.tex', offset: after });
  expect(route(p, { from: end, to: end, insert: 'More.' }, 'before')).toEqual({
    'sections/intro.tex': [{ from: intro, to: intro, insert: 'More.' }],
  });
  expect(route(p, { from: end - 4, to: end, insert: 'END.' }, 'after')).toEqual({
    'sections/intro.tex': [{ from: intro - 4, to: intro, insert: 'END.' }],
  });
  // An empty file takes what is typed where it sits, whichever side the caret came from.
  const empty = p.runs.find((r) => r.file === 'sections/empty.tex')!.at;
  for (const side of ['before', 'after'] as const)
    expect(route(p, { from: empty, to: empty, insert: 'x' }, side)).toEqual({
      'sections/empty.tex': [{ from: 0, to: 0, insert: 'x' }],
    });
});

// The rule across a boundary: each file loses the part of the range that is its own text, the
// typed text goes to the file at the range's start (the caret's side), and an include command is
// never touched, even when the range covers all of the file it reads.
test('an edit across a boundary is one splice per file, and the include commands stay', () => {
  const p = paperOf(TREE, 'main.tex');
  const from = p.text.indexOf('opens.');
  const to = p.text.indexOf('Detail') + 'Detail'.length;
  const edits = route(p, { from, to, insert: 'joined' }, 'after');
  expect(edits).toEqual({
    'main.tex': [{ from, to: 'Root opens.\n'.length, insert: 'joined' }],
    'sections/intro.tex': [{ from: 0, to: 'Intro starts.\n'.length, insert: '' }],
    'sections/intro/detail.tex': [{ from: 0, to: 'Detail'.length, insert: '' }],
  });
  const files = applied(TREE, edits);
  expect(files['main.tex']).toBe(
    'Root joined\\input{sections/intro}\nRoot middle.\n\\include{sections/method}\nRoot closes.\n',
  );
  expect(paperOf(files, 'main.tex').text).toBe(spliced(p.text, { from, to, insert: 'joined' }));

  // All of method.tex and what it reads: each emptied of its text, every command left.
  const all = { from: p.text.indexOf('middle'), to: p.text.indexOf('closes'), insert: '' };
  const left = applied(TREE, route(p, all));
  expect(left['sections/method.tex']).toBe('\\input{figures/plot}\\input{sections/empty}');
  expect(left['figures/plot.tex']).toBe('');
  expect(left['main.tex']).toBe(
    'Root opens.\n\\input{sections/intro}\nRoot \\include{sections/method}closes.\n',
  );
  expect(paperOf(left, 'main.tex').text).toBe(spliced(p.text, all));
});

test('a file offset and a paper position map to each other', () => {
  const p = paperOf(TREE, 'main.tex');
  for (let pos = 0; pos <= p.text.length; pos++)
    for (const side of ['before', 'after'] as const) {
      const { file, offset } = toFile(p, pos, side);
      expect(toPaper(p, file, offset)).toBe(pos);
    }
  // Inside an include command there is no paper position.
  expect(toPaper(p, 'main.tex', TREE['main.tex'].indexOf('{sections/intro}'))).toBeUndefined();
});

/** A paper edit: often at a boundary between runs, sometimes across several. */
function randomEdit(p: Paper, r: Rng): { edit: Edit; side: Side } {
  const ends = p.runs.flatMap((run) => [run.at, run.at + run.to - run.from]);
  const pos = () => (r.int(3) ? r.int(p.text.length + 1) : r.pick(ends));
  let [from, to] = [pos(), r.int(3) ? pos() : 0];
  if (!r.int(3)) to = from;
  if (to < from) [from, to] = [to, from];
  const insert = r.int(3)
    ? Array.from({ length: r.int(6) }, () => r.pick([...'ab .\n'])).join('')
    : '';
  return { edit: { from, to, insert }, side: r.pick(['before', 'after'] as const) };
}

test('random edits across a three-level include tree land in each file as made there', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed);
    let files = { ...TREE };
    for (let step = 0; step < 40; step++) {
      const p = paperOf(files, 'main.tex');
      const { edit, side } = randomEdit(p, r);
      const at = `seed ${seed} step ${step} ${JSON.stringify(edit)} ${side}`;
      const home = toFile(p, edit.from, side);
      expect(toPaper(p, home.file, home.offset), at).toBe(edit.from);
      // The caret's side: the text typed joins the file of the character on that side of it.
      const k = side === 'after' ? edit.from : edit.from - 1;
      if (files[home.file] !== '' && k >= 0 && k < p.text.length)
        expect(files[home.file][home.offset + k - edit.from], at).toBe(p.text[k]);

      // The same edit made in each file, character by character: a character goes when its paper
      // position is in the range, and the typed text goes in before the home offset.
      const want: Record<string, string> = {};
      for (const [file, src] of Object.entries(files)) {
        let out = '';
        for (let o = 0; o <= src.length; o++) {
          if (file === home.file && o === home.offset) out += edit.insert;
          if (o === src.length) break;
          const pos = toPaper(p, file, o);
          const shown = pos !== undefined && toPaper(p, file, o + 1) === pos + 1;
          if (shown) expect(p.text[pos], at).toBe(src[o]);
          if (!(shown && pos >= edit.from && pos < edit.to)) out += src[o];
        }
        want[file] = out;
      }
      files = applied(files, route(p, edit, side));
      expect(files, at).toEqual(want);
      // And the paper read from the files again is the paper with the edit made.
      expect(paperOf(files, 'main.tex').text, at).toBe(spliced(p.text, edit));
    }
  }
});
