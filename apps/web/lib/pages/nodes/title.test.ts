// The title block's fields (title.ts, P20): which fields a title block prints, their words as
// shown, where page 1 printed them, and how each is set there. The printed lines are those
// pdf.js reads from the fixtures' PDFs (article-basic, ams-multifile, ieee-multifile).
import { model } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { linesOf, type PrintedRun } from '../biblist';
import { type FrontField, foundIn, frontOf, lettersOf, matchFront, placeOf } from './title';
import { schema } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';

const run = (s: string, x: number, y: number, size: number, w: number): PrintedRun => ({
  s,
  x,
  y,
  size,
  w,
  font: 'f1',
});

/** A visual document of raw blocks with the model's texts: enough for `frontOf`. */
const docOf = (src: string): { doc: PMNode; m: ReturnType<typeof model> } => {
  const m = model(parse(src));
  const doc = schema.node(
    'doc',
    null,
    m.blocks.map((b) =>
      b.body.kind === 'raw'
        ? schema.node('raw_block', { src: b.body.text, label: b.body.label })
        : schema.node('paragraph', null, b.body.text ? schema.text(b.body.text) : undefined),
    ),
  );
  return { doc, m };
};

const ARTICLE = [
  '\\documentclass[11pt]{article}',
  '\\title{A Small Study of Merge Latency}',
  '\\author{A. Researcher \\and B. Colleague}',
  '\\date{}',
  '',
  '\\begin{document}',
  '\\maketitle',
  '',
  'Some text.',
  '\\end{document}',
  '',
].join('\n');

const IEEE = [
  '\\documentclass[conference]{IEEEtran}',
  '\\begin{document}',
  '',
  '\\title{Byte-Preserving Visual Editing\\\\of Structured Source}',
  '',
  '\\author{\\IEEEauthorblockN{First Author}',
  '\\IEEEauthorblockA{Example University}}',
  '',
  '\\maketitle',
  '',
  'Some text.',
  '\\end{document}',
  '',
].join('\n');

const at = (doc: PMNode, label: string) => {
  let i = -1;
  doc.forEach((n, _p, k) => {
    if (i < 0 && n.attrs.label === label) i = k;
  });
  return i;
};

test("a title block's fields are those written before its \\maketitle, with their words", () => {
  const { doc, m } = docOf(ARTICLE);
  const fields = frontOf(m, doc, at(doc, 'maketitle'));
  expect(fields.map((f) => [f.name, f.source, f.words])).toEqual([
    ['title', '\\title{A Small Study of Merge Latency}', 'A Small Study of Merge Latency'],
    ['author', '\\author{A. Researcher \\and B. Colleague}', 'A. Researcher   B. Colleague'],
  ]);
  // In the preamble, at its offsets.
  expect(fields[0]!.index).toBe(0);
  expect(ARTICLE.slice(fields[0]!.s, fields[0]!.e)).toBe(fields[0]!.source);
});

test('a title line break is a new line; an author in markup has no words', () => {
  const { doc, m } = docOf(IEEE);
  const fields = frontOf(m, doc, at(doc, 'maketitle'));
  expect(fields.map((f) => [f.name, f.words])).toEqual([
    ['title', 'Byte-Preserving Visual Editing\nof Structured Source'],
    ['author', null],
  ]);
});

test('a title with a macro in it has no words to match: what the PDF prints is not its source', () => {
  const { doc, m } = docOf(ARTICLE.replace('Merge', '\\method{}'));
  const [title] = frontOf(m, doc, at(doc, 'maketitle'));
  expect(title!.name).toBe('title');
  expect(title!.words).toBeNull();
});

test('only the last title counts, as LaTeX keeps it', () => {
  const { doc, m } = docOf(ARTICLE.replace('\\date{}', '\\title{Another}'));
  const fields = frontOf(m, doc, at(doc, 'maketitle'));
  expect(fields.filter((f) => f.name === 'title').map((f) => f.words)).toEqual(['Another']);
});

const field = (name: FrontField['name'], words: string | null): FrontField => ({
  index: 0,
  field: 0,
  name,
  s: 0,
  e: 0,
  source: '',
  words,
});

test('article: the title and both authors found on their lines, centred', () => {
  const lines = linesOf([
    run('A Small Study of Merge Latency', 191.3, 184.5, 17.22, 227.6),
    run('A. Researcher', 218.0, 214.8, 11.96, 71.1),
    run('B. Colleague', 327.4, 214.8, 11.96, 64.9),
  ]);
  const title = field('title', 'A Small Study of Merge Latency');
  const authors = field('author', 'A. Researcher   B. Colleague');
  const found = matchFront(lines, [title, authors]);
  expect(found.get(title)).toEqual({ from: 0, to: 0, run: 0 });
  expect(found.get(authors)).toEqual({ from: 1, to: 1, run: 0 });
  const rect = { x: 125.8, w: 358.66 };
  const t = placeOf(lines, found.get(title)!, rect, title.words!);
  expect(t).toMatchObject({
    baseline: 184.5,
    size: 17.22,
    rows: 1,
    centred: true,
    capitals: false,
  });
  expect(t.step).toBeCloseTo(1.2 * 17.22);
  expect(t.left).toBeCloseTo(125.8, 0);
  expect(t.width).toBeCloseTo(358.66, 0);
  expect(placeOf(lines, found.get(authors)!, rect, authors.words!).centred).toBe(true);
});

test('a title typed into since its build is still found where that build printed it', () => {
  // The view drawn again while the title is ahead of the build (the paper's look arriving, a field
  // gone and back): its words are no longer the printed ones, and it was shown as the picture.
  const lines = linesOf([
    run('The original paper title', 220.4, 184.5, 17.22, 170.2),
    run('Ada Example', 268.1, 214.8, 11.96, 60.3),
  ]);
  const before = [field('title', 'The original paper title'), field('author', 'Ada Example')];
  const at = foundIn('build-1|1:0,0,10,10', lines, before);
  expect([...at.values()]).toEqual([
    { from: 0, to: 0, run: 0 },
    { from: 1, to: 1, run: 0 },
  ]);
  const typed = [field('title', 'A & B in pra'), field('author', 'Ada Example')];
  expect(matchFront(lines, typed).has(typed[0]!)).toBe(false);
  const again = foundIn('build-1|1:0,0,10,10', lines, typed);
  expect(again.get(typed[0]!)).toEqual({ from: 0, to: 0, run: 0 });
  expect(again.get(typed[1]!)).toEqual({ from: 1, to: 1, run: 0 });
  // Another print (another build) is matched by the words alone: it never held the title.
  expect(foundIn('build-2|1:0,0,10,10', lines, typed).has(typed[0]!)).toBe(false);
});

test('IEEEtran: a title on two lines steps as they do; the author in markup is not looked for', () => {
  const lines = linesOf([
    run('Byte-Preserving Visual Editing', 154.2, 71.2, 23.91, 303.5),
    run('of Structured Source', 204.7, 99.1, 23.91, 202.7),
    run('First Author', 181.1, 130.5, 10.96, 55.0),
  ]);
  const title = field('title', 'Byte-Preserving Visual Editing\nof Structured Source');
  const author = field('author', null);
  const found = matchFront(lines, [title, author]);
  expect([...found.values()]).toEqual([{ from: 0, to: 1, run: 0 }]);
  const p = placeOf(lines, found.get(title)!, { x: 48.96, w: 516.0 }, title.words!);
  expect(p.rows).toBe(2);
  expect(p.step).toBeCloseTo(27.9);
});

test('amsart: the title in capitals, and the keywords after the class’s label at the foot', () => {
  const lines = linesOf([
    run('CONVERGENCE OF SPLICE SEQUENCES', 189.2, 157.9, 9.96, 233.5),
    run('A. MATHEMATICIAN', 262.2, 187.8, 7.97, 87.5),
    run('2020', 138.6, 687.9, 7.97, 16.9),
    run('Mathematics Subject Classification.', 158.6, 687.9, 7.97, 132.1),
    run('68W32.', 294.9, 687.9, 7.97, 28.0),
    run('Key words and phrases.', 138.6, 697.9, 7.97, 88.3),
    run('splices, convergence.', 231.2, 697.9, 7.97, 75.1),
  ]);
  const title = field('title', 'Convergence of Splice Sequences');
  const author = field('author', 'A. Mathematician');
  const keywords = field('keywords', 'splices, convergence');
  const found = matchFront(lines, [title, author, keywords]);
  expect(found.get(title)).toEqual({ from: 0, to: 0, run: 0 });
  expect(found.get(author)).toEqual({ from: 1, to: 1, run: 0 });
  expect(found.get(keywords)).toEqual({ from: 3, to: 3, run: 1 });
  const rect = { x: 126.67, w: 358.66 };
  expect(placeOf(lines, found.get(title)!, rect, title.words!).capitals).toBe(true);
  const k = placeOf(lines, found.get(keywords)!, rect, keywords.words!);
  // Set from where its words start, after the label, not centred.
  expect(k).toMatchObject({ centred: false, left: 231.2, capitals: false });
  expect(k.width).toBeCloseTo(126.67 + 358.66 - 231.2);
});

test('a title or an author is not found inside a line, nor out of order', () => {
  const lines = linesOf([
    run('A. MATHEMATICIAN AND B. OTHER', 200, 187.8, 7.97, 150),
    run('ON SPLICES', 250, 200, 9.96, 60),
  ]);
  const first = field('author', 'B. Other');
  const title = field('title', 'On Splices');
  const found = matchFront(lines, [first, title]);
  expect(found.has(first)).toBe(false);
  expect(found.get(title)).toEqual({ from: 1, to: 1, run: 0 });
});

test('letters and digits in one spelling: capitals, accents, punctuation and ligatures', () => {
  expect(lettersOf('Byte-Preserving  Editing')).toBe(lettersOf('BYTE-PRESERVING EDITING'));
  expect(lettersOf('ﬁrst')).toBe('first');
});
