import { type Edit, model, paperOf, projector, route, schema } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { rng } from '../../../../packages/latex/src/testutil.ts';
import { matchRects, type Rect } from './crops';
import type { HardBuild, HardFeed } from './hardfeed';
import { fileStarts, markedBlocks } from './nodes/filemark';
import type { PagesHandle } from './PagesView';
import {
  difference,
  editsOf,
  MAX_FILES,
  openPaper,
  paperFeed,
  paperText,
  type Places,
  placesOf,
  relay,
  runHere,
  sideAt,
  WAIT_MS,
} from './paper';
import type { PagesSource } from './view';

// The sync server, as `openPaper` meets it: each file's connection is made, and its text arrives
// only where a test says it does (`arrives`). Else it never does, as for a second tab of a paper
// whose person has used up their connections (the server turns each one away as "too many").
// `closed` is each connection the page let go of again.
const arrives = new Map<string, string>();
const connected: string[] = [];
const closed: string[] = [];
vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: class {
    configuration = {
      websocketProvider: { connect() {}, disconnect() {}, shouldConnect: true },
    };
    synced = false;
    name: string;
    constructor(c: { name: string; document: Y.Doc; onSynced(): void }) {
      this.name = c.name;
      connected.push(c.name);
      const text = arrives.get(c.name);
      if (text === undefined) return;
      queueMicrotask(() => {
        c.document.getText('source').insert(0, text);
        this.synced = true;
        c.onSynced();
      });
    }
    on() {}
    sendStateless() {}
    destroy() {
      closed.push(this.name);
    }
  },
}));

// A root that reads one file in the middle of a sentence and one between its paragraphs, which
// reads a third. No text outside the commands has a `\`, `%` or brace.
const FILES: Record<string, string> = {
  'main.tex': 'Root opens, \\input{mid} and goes on.\n\n\\input{sec}\n\nRoot closes.\n',
  'mid.tex': 'middle words\n',
  'sec.tex': 'Section text.\n\\input{deep}After deep.\n',
  'deep.tex': 'Deep text.\n',
};

/** Each file in a shared text of its own, as each is on its own connection. */
function opened(files: Record<string, string>) {
  const texts = new Map<string, Y.Text>();
  for (const [path, text] of Object.entries(files)) {
    const t = new Y.Doc().getText('source');
    t.insert(0, text);
    texts.set(path, t);
  }
  return texts;
}
/** `files` with each file's splices made, last first. */
function applied(files: Record<string, string>, edits: Record<string, Edit[]>) {
  const out = { ...files };
  for (const [file, list] of Object.entries(edits))
    for (const e of [...list].reverse())
      out[file] = out[file].slice(0, e.from) + e.insert + out[file].slice(e.to);
  return out;
}
const contents = (texts: Map<string, Y.Text>) =>
  Object.fromEntries([...texts].map(([p, t]) => [p, t.toString()]));
/** A change the page makes in the paper's text (its own transaction, as the bridge's are). */
const PAGE = { name: 'the page' };
const edit = (t: Y.Text, from: number, to: number, insert: string) =>
  t.doc!.transact(() => {
    if (to > from) t.delete(from, to - from);
    if (insert) t.insert(from, insert);
  }, PAGE);

test('the paper is one text, and a word typed in a file goes into that file and no other', () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  expect(paper.ytext.toString()).toBe(paperOf(FILES, 'main.tex').text);
  expect(paper.ytext.toString()).toBe(
    'Root opens, middle words\n and goes on.\n\nSection text.\nDeep text.\nAfter deep.\n\n\nRoot closes.\n',
  );
  const at = paper.ytext.toString().indexOf('Deep text') + 'Deep'.length;
  edit(paper.ytext, at, at, ' blue');
  expect(contents(texts)).toEqual({ ...FILES, 'deep.tex': 'Deep blue text.\n' });
  expect(paper.ytext.toString()).toBe(paperOf(contents(texts), 'main.tex').text);
});

test('an edit across the end of a file follows the rule of paper.ts', () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const text = paper.ytext.toString();
  // From "midd|le" to "an|d": the middle file loses its part, the root its own, and what is typed
  // goes to the file the stretch starts in.
  const from = text.indexOf('le words');
  const to = text.indexOf('d goes on');
  edit(paper.ytext, from, to, 'X');
  expect(contents(texts)).toEqual({
    ...FILES,
    'mid.tex': 'middX',
    'main.tex': 'Root opens, \\input{mid}d goes on.\n\n\\input{sec}\n\nRoot closes.\n',
  });
  expect(paper.ytext.toString()).toBe(paperOf(contents(texts), 'main.tex').text);
});

test("a key typed at the end of an included file's last paragraph goes into that file", () => {
  // The section file has no newline at its end: its last paragraph ends where the root's text
  // after the command begins.
  const files = {
    'main.tex': 'Intro.\n\\input{sec}\n\nRoot closes.\n',
    'sec.tex': 'Section text.',
  };
  const texts = opened(files);
  const paper = paperText('main.tex', texts);
  const end = paper.ytext.toString().indexOf('text.') + 'text.'.length;
  edit(paper.ytext, end, end, ' More');
  edit(paper.ytext, end + 5, end + 5, '.');
  expect(contents(texts)).toEqual({ ...files, 'sec.tex': 'Section text. More.' });
  // At the start of its first paragraph, after the root's newline: the section's too.
  const start = paper.ytext.toString().indexOf('Section');
  edit(paper.ytext, start, start, 'The ');
  expect(contents(texts)).toEqual({ ...files, 'sec.tex': 'The Section text. More.' });
  // And the root's own text after the command is still the root's.
  const root = paper.ytext.toString().indexOf('Root');
  edit(paper.ytext, root, root, 'So ');
  expect(texts.get('main.tex')!.toString()).toBe('Intro.\n\\input{sec}\n\nSo Root closes.\n');
});

test('a change made in a file elsewhere reaches the paper, and an edit after it lands right', () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  // A co-author's change to the section, in its own text.
  const sec = texts.get('sec.tex')!;
  sec.insert(sec.toString().indexOf('text'), 'long ');
  expect(paper.ytext.toString()).toBe(paperOf(contents(texts), 'main.tex').text);
  const at = paper.ytext.toString().indexOf('Root closes');
  edit(paper.ytext, at, at, 'And ');
  expect(contents(texts)).toEqual({
    ...FILES,
    'sec.tex': 'Section long text.\n\\input{deep}After deep.\n',
    'main.tex': FILES['main.tex'].replace('Root closes', 'And Root closes'),
  });
});

test('an edit that changes which files are read leaves the paper as the files now read', () => {
  const files = { ...FILES, 'main.tex': 'Root % \\input{mid}\nends.\n' };
  const texts = opened(files);
  const paper = paperText('main.tex', texts);
  expect(paper.ytext.toString()).toBe('Root % \\input{mid}\nends.\n');
  // The comment sign taken away: the command is read, and the page shows the file it reads.
  const at = paper.ytext.toString().indexOf('%');
  edit(paper.ytext, at, at + 1, '');
  expect(texts.get('main.tex')!.toString()).toBe('Root  \\input{mid}\nends.\n');
  expect(paper.ytext.toString()).toBe('Root  middle words\n\nends.\n');
  // And an edit after it lands in the file it is in.
  const word = paper.ytext.toString().indexOf('words');
  edit(paper.ytext, word, word, 'more ');
  expect(texts.get('mid.tex')!.toString()).toBe('middle more words\n');
});

test("the page's undo takes its edit back out of the files", () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const { undo } = paper;
  undo.addTrackedOrigin(PAGE);
  // Across the end of the middle file: both files lose a part.
  const from = paper.ytext.toString().indexOf('words');
  edit(paper.ytext, from, paper.ytext.toString().indexOf('goes'), 'Y ');
  const done = contents(texts);
  expect(done['mid.tex']).toBe('middle Y ');
  expect(done['main.tex']).toBe(FILES['main.tex'].replace(' and goes', 'goes'));
  // Each file gets its own bytes back: none moves to the other.
  undo.undo();
  expect(contents(texts)).toEqual(FILES);
  expect(paper.ytext.toString()).toBe(paperOf(FILES, 'main.tex').text);
  undo.redo();
  expect(contents(texts)).toEqual(done);
  // Keys typed in a row are one step; a co-author's change in between is not taken back.
  undo.stopCapturing();
  const at = paper.ytext.toString().indexOf('Deep') + 4;
  edit(paper.ytext, at, at, ' a');
  edit(paper.ytext, at + 2, at + 2, 'b');
  texts.get('sec.tex')!.insert(0, 'Their ');
  undo.undo();
  expect(contents(texts)).toEqual({ ...done, 'sec.tex': 'Their ' + FILES['sec.tex'] });
  expect(paper.ytext.toString()).toBe(paperOf(contents(texts), 'main.tex').text);
});

test("the page's undo takes back its own step only: a file a co-author left nothing of does not take an earlier step's", () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const { undo } = paper;
  undo.addTrackedOrigin(PAGE);
  edit(paper.ytext, 0, 0, 'X');
  undo.stopCapturing();
  // One step, in two files: Y in the middle file and Z in the root.
  const y = paper.ytext.toString().indexOf('words');
  edit(paper.ytext, y, y, 'Y');
  const z = paper.ytext.toString().indexOf('Root closes');
  edit(paper.ytext, z, z, 'Z');
  // A co-author takes Z out: the root's part of the step has nothing left to undo.
  const main = texts.get('main.tex')!;
  main.doc!.transact(() => main.delete(main.toString().indexOf('Z'), 1), 'elsewhere');
  undo.undo();
  expect(contents(texts)).toEqual({ ...FILES, 'main.tex': `X${FILES['main.tex']}` });
  expect(paper.ytext.toString()).toBe(paperOf(contents(texts), 'main.tex').text);
  // Redone, it is Y again and nothing else; undone twice, the earlier step goes too.
  undo.redo();
  expect(contents(texts)).toEqual({
    ...FILES,
    'main.tex': `X${FILES['main.tex']}`,
    'mid.tex': 'middle Ywords\n',
  });
  undo.undo();
  undo.undo();
  expect(contents(texts)).toEqual(FILES);
  paper.destroy();
});

test("the page's undo of words typed in an included file takes the letters a co-author grew onto them, as one file's does", () => {
  const files = { 'main.tex': 'Intro.\n\n\\input{sec}\n', 'sec.tex': 'Result. Next.\n' };
  const texts = opened(files);
  const paper = paperText('main.tex', texts);
  paper.undo.addTrackedOrigin(PAGE);
  const at = paper.ytext.toString().indexOf('Result.') + 'Result.'.length;
  [...' One seed.'].forEach((c, i) => edit(paper.ytext, at + i, at + i, c));
  const sec = texts.get('sec.tex')!;
  expect(sec.toString()).toBe('Result. One seed. Next.\n');
  // A co-author makes "seed" "seeds".
  sec.doc!.transact(() => sec.insert(sec.toString().indexOf('seed') + 4, 's'), 'elsewhere');
  paper.undo.undo();
  expect(contents(texts)).toEqual(files);
  expect(paper.ytext.toString()).toBe(paperOf(files, 'main.tex').text);
  paper.undo.redo();
  expect(sec.toString()).toBe('Result. One seeds. Next.\n');
  paper.destroy();
});

test('random edits of the paper, and of the files, keep the paper the files read', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const texts = opened(FILES);
    const paper = paperText('main.tex', texts);
    for (let step = 0; step < 40; step++) {
      const at = `seed ${seed} step ${step}`;
      const insert = Array.from({ length: r.int(5) }, () => r.pick([...'ab .\n'])).join('');
      if (r.int(4)) {
        // On the page: the files are each as if the edit had been made in them (paper.ts's own
        // property test checks `route`), and the page's text is the paper they read.
        const len = paper.ytext.length;
        let [from, to] = [r.int(len + 1), r.int(len + 1)];
        if (to < from) [from, to] = [to, from];
        if (r.int(2)) to = from;
        const before = contents(texts);
        const was = paperOf(before, 'main.tex');
        const routed = route(was, { from, to, insert }, sideAt(was.text, from));
        edit(paper.ytext, from, to, insert);
        expect(contents(texts), at).toEqual(applied(before, routed));
        expect(paper.ytext.toString(), at).toBe(paperOf(contents(texts), 'main.tex').text);
      } else {
        // In a file, from elsewhere.
        const t = r.pick([...texts.values()]);
        const pos = r.int(t.length + 1);
        t.doc!.transact(() => t.insert(pos, insert), 'elsewhere');
        expect(paper.ytext.toString(), at).toBe(paperOf(contents(texts), 'main.tex').text);
      }
    }
    paper.destroy();
  }
});

test("random edits on the page, all undone, give every file back its bytes; redone, the edits'", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const texts = opened(FILES);
    const paper = paperText('main.tex', texts);
    paper.undo.addTrackedOrigin(PAGE);
    for (let step = 0; step < 20; step++) {
      const len = paper.ytext.length;
      let [from, to] = [r.int(len + 1), r.int(len + 1)];
      if (to < from) [from, to] = [to, from];
      const insert = Array.from({ length: r.int(5) }, () => r.pick([...'ab .\n'])).join('');
      edit(paper.ytext, from, to, insert);
      paper.undo.stopCapturing();
    }
    const done = contents(texts);
    for (let step = 0; step < 20; step++) paper.undo.undo();
    expect(contents(texts), `seed ${seed}`).toEqual(FILES);
    expect(paper.ytext.toString(), `seed ${seed}`).toBe(paperOf(FILES, 'main.tex').text);
    for (let step = 0; step < 20; step++) paper.undo.redo();
    expect(contents(texts), `seed ${seed}`).toEqual(done);
    expect(paper.ytext.toString(), `seed ${seed}`).toBe(paperOf(done, 'main.tex').text);
    paper.destroy();
  }
});

test('places of the paper are places of the open file only where they are its text in one piece', () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const text = paper.ytext.toString();
  const places = placesOf(paper, 'main.tex');
  // In the root, before the middle file: the same offset.
  expect(places.toOpen({ anchor: 2, head: 5 })).toEqual({ anchor: 2, head: 5 });
  // In another file: none.
  const mid = text.indexOf('middle');
  expect(places.toOpen({ anchor: mid, head: mid + 3 })).toBeNull();
  // From the root before the middle file to the root after it: none, though both ends are the
  // root's (the command between them is not to be replaced).
  expect(places.toOpen({ anchor: 2, head: text.indexOf('goes') })).toBeNull();
  // The root after the middle file: its offset in the file, past the command.
  const goes = text.indexOf('goes');
  const there = FILES['main.tex'].indexOf('goes');
  expect(places.toOpen({ anchor: goes, head: goes })).toEqual({ anchor: there, head: there });
  expect(places.fromOpen({ anchor: there, head: there + 4 })).toEqual({
    anchor: goes,
    head: goes + 4,
  });
  // Inside an include command: no place on the page.
  expect(places.fromOpen({ anchor: FILES['main.tex'].indexOf('{mid}'), head: 0 })).toBeNull();
  // Open at an included file, its places are its own.
  const deep = placesOf(paper, 'deep.tex');
  const d = text.indexOf('Deep');
  expect(deep.toOpen({ anchor: d, head: d + 4 })).toEqual({ anchor: 0, head: 4 });
  expect(deep.fromOpen({ anchor: 0, head: 4 })).toEqual({ anchor: d, head: d + 4 });
});

test("the editor's handle reads and puts places of the open file; the page's, of the paper", () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const text = paper.ytext.toString();
  const outer: PagesHandle = {
    start: null,
    read: () => null,
    held: () => null,
    land: () => {},
    stretch: () => null,
    select: () => {},
  };
  const { handle, use } = relay(outer);
  // Asked for twice (React's first state, made twice): the one relay.
  expect(relay(outer).handle).toBe(handle);
  const page = handle.current;
  const landed: unknown[] = [];
  Object.assign(page, {
    read: () => ({ anchor: text.indexOf('goes'), head: text.indexOf('goes') }),
    held: () => ({ anchor: text.indexOf('iddle'), head: text.indexOf('iddle') }),
    stretch: () => ({ from: text.indexOf('Deep'), to: text.indexOf('Deep') + 4 }),
    land: (p: unknown) => landed.push(p),
  });
  // A paper of one file: the same places.
  expect(outer.read()).toEqual({ anchor: text.indexOf('goes'), head: text.indexOf('goes') });
  // A place asked for before the paper is known ("Show in the text" as the file arrives) is the
  // file's, and is put in the paper once it is.
  const goes = FILES['main.tex'].indexOf('goes');
  outer.select(goes, goes + 4);
  use(placesOf(paper, 'main.tex'));
  expect(page.start).toEqual({ anchor: text.indexOf('goes'), head: text.indexOf('goes') + 4 });
  expect(outer.read()).toEqual({ anchor: goes, head: goes });
  // The tools' place is in another file: none, so nothing is inserted anywhere.
  expect(outer.held()).toBeNull();
  // A comment on words of another file is refused, with why.
  expect(outer.stretch()).toEqual({
    refused: 'That is in another file of the paper. Open that file to do this there.',
  });
  // The place to put the caret on when the page is drawn: of the paper, read back as the file's.
  outer.start = { anchor: goes, head: goes };
  expect(page.start).toEqual({ anchor: text.indexOf('goes'), head: text.indexOf('goes') });
  expect(outer.start).toEqual({ anchor: goes, head: goes });
  outer.land({ anchor: goes, head: goes + 1 });
  expect(landed).toEqual([{ anchor: text.indexOf('goes'), head: text.indexOf('goes') + 1 }]);
});

test("a command the page asks for is made in the paper's text, and from there in its file", () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  const at = paper.ytext.toString().indexOf('Deep text');
  const pos = (i: number) => Y.createRelativePositionFromTypeIndex(paper.ytext, i);
  const c = { key: 'k', from: pos(at), to: pos(at + 4), expected: 'Deep', replacement: 'Shallow' };
  expect(runHere(paper.ytext, c)).toBe('applied');
  expect(texts.get('deep.tex')!.toString()).toBe('Shallow text.\n');
  // The text it names is not there any more: refused, and nothing changed.
  expect(runHere(paper.ytext, { ...c, expected: 'Deep' })).toBe('conflict');
  expect(texts.get('deep.tex')!.toString()).toBe('Shallow text.\n');
});

test('the splices of a change, in the text as it was', () => {
  const t = new Y.Doc().getText();
  t.insert(0, 'abcdefgh');
  const seen: unknown[] = [];
  t.observe((e) => seen.push(editsOf(e.delta)));
  t.doc!.transact(() => {
    t.delete(1, 2);
    t.insert(1, 'XY');
    t.insert(6, 'Z');
  });
  expect(t.toString()).toBe('aXYdefZgh');
  expect(seen).toEqual([
    [
      { from: 1, to: 3, insert: 'XY' },
      { from: 6, to: 6, insert: 'Z' },
    ],
  ]);
});

test('the one stretch two texts differ by, never through half a character', () => {
  expect(difference('abcdef', 'abXdef')).toEqual({ from: 2, to: 3, insert: 'X' });
  expect(difference('abc', 'abc')).toEqual({ from: 3, to: 3, insert: '' });
  // 😀 and 😃 share their first half: the stretch takes the whole character.
  expect(difference('a😀b', 'a😃b')).toEqual({ from: 1, to: 3, insert: '😃' });
});

test('a mark stands where each included file starts, at its first letter', () => {
  const p = paperOf(FILES, 'main.tex');
  const span = (t: string) => ({ at: p.text.indexOf(t), end: p.text.indexOf(t) + t.length });
  expect(fileStarts(p)).toEqual([
    { file: 'mid.tex', ...span('middle words') },
    { file: 'sec.tex', ...span('Section text.') },
    { file: 'deep.tex', ...span('Deep text.') },
  ]);
  // A file that begins with a blank line: its mark is at its first letter, not before the blank.
  const q = paperOf({ ...FILES, 'mid.tex': '\n  middle words\n' }, 'main.tex');
  const at = q.text.indexOf('middle');
  expect(fileStarts(q)[0]).toEqual({ file: 'mid.tex', at, end: at + 'middle words'.length });
});

test('a file read where nothing prints has no mark there: the first block of it that prints does', () => {
  // A file of table rows read by a command defined in the preamble: TeX sets its rows where the
  // command is used, in a table late in the paper, but its text is the preamble's. Its mark was
  // put on the preamble's block, which is drawn at the head of the first column, over the
  // abstract. A file that opens with a comment has its mark at its first paragraph.
  const files: Record<string, string> = {
    'main.tex': [
      '\\documentclass{article}',
      '\\newcommand{\\rows}{\\input{rows}}',
      '\\begin{document}',
      '\\input{abstract}',
      '',
      '\\input{results}',
      '\\end{document}',
      '',
    ].join('\n'),
    'rows.tex': 'Alpha & 1.0 \\\\\nBeta & 2.0 \\\\\n',
    'abstract.tex': '% The abstract.\n\nAbstracts are indented.\n',
    'results.tex':
      '\\section{Results}\n\nThe table:\n\\begin{tabular}{lr}\n\\rows\n\\end{tabular}\n',
  };
  const paper = paperOf(files, 'main.tex');
  const m = model(parse(paper.text));
  const doc = projector(schema)(m);
  const marked = markedBlocks(paper, m, doc).map(({ file, index }) => [
    file,
    doc.child(index).textContent,
  ]);
  expect(marked).toEqual([
    ['abstract.tex', 'Abstracts are indented.'],
    ['results.tex', 'Results'],
  ]);
});

test('the pictures of the build are matched to the blocks of every file of the paper', () => {
  const texts = opened(FILES);
  const paper = paperText('main.tex', texts);
  // The build names each rectangle by the file it was set from and a place in that file.
  const box = { page: 1, x: 0, w: 1, h: 1 };
  const rect = (file: string, from: number, n: number): Rect => {
    return { file, from, to: from + 4, hash: `h${n}`, env: 'theorem', n, y: n, ...box };
  };
  const rects = [rect('deep.tex', 0, 1), rect('main.tex', FILES['main.tex'].indexOf('Root c'), 2)];
  const build: HardBuild = { build: 'b', pdf: '', log: '', bbl: '', files: '', rects, now: 'done' };
  const feed: HardFeed = { current: () => build, subscribe: () => () => {}, poke() {}, stop() {} };
  // The page names each block by the open file, at its place in the paper.
  const at = (s: string) => paper.ytext.toString().indexOf(s);
  const blocks = [
    { file: 'sec.tex', from: at('Deep text'), env: 'theorem', hash: 'h1' },
    { file: 'sec.tex', from: at('Root closes'), env: 'theorem', hash: 'h2' },
  ];
  expect(matchRects(blocks, rects)).toEqual([null, null]);
  const seen = paperFeed(feed, paper.ytext, 'sec.tex')!;
  const matched = matchRects(blocks, seen.current()!.rects);
  expect(matched.map((g) => g?.map((r) => [r.hash, r.file, r.from]))).toEqual([
    [['h1', 'sec.tex', at('Deep text')]],
    [['h2', 'sec.tex', at('Root closes')]],
  ]);
  // The same build gives the same pictures: the blocks are not matched again at each layout.
  expect(seen.current()).toBe(seen.current());
  // A page that is one file keeps its feed as it is.
  expect(paperFeed(feed, new Y.Doc().getText('source'), 'main.tex')).toBe(feed);
});

test('a real paper with each section and each table in a file of its own is opened whole', () => {
  // corpus2's copied-perturbed: the root reads 18 section files, and those read 15 table files.
  // Over MAX_FILES, Pages showed the root alone, every section a bare `\input` command.
  const dir = join(import.meta.dirname, '../../../../research/pdf-edit/corpus2/copied-perturbed');
  const files: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.tex')) files[relative(dir, p)] = readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  const named = new Set(paperOf(files, 'main.tex').runs.map((r) => r.file));
  expect(named.size).toBe(34);
  expect(named.size).toBeLessThanOrEqual(MAX_FILES);
  // Room under the sync server's 64 connections a person (apps/sync/src/server.ts) for other tabs.
  expect(64 - MAX_FILES).toBeGreaterThanOrEqual(16);
});

// ---- Opening the paper: the page is told what it shows, and why where it is the open file alone.

/** What the page is told: the source it shows, and the places to give the editor where whole. */
type Told = { source: PagesSource; whole: boolean; places: Places | null };
/**
 * `openPaper` at `path` (the root, main.tex, unless said) of `files`, the server listing them all;
 * what the page is told.
 */
function openAt(files: Record<string, string>, path = 'main.tex') {
  const listed = Object.keys(files).map((path) => ({ path, id: `id:${path}`, readonly: null }));
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ files: listed }) }));
  const ytext = opened({ [path]: files[path]! }).get(path)!;
  const own: PagesSource = { ytext, undo: new Y.UndoManager(ytext) };
  const told: Told[] = [];
  const guard = { held() {}, refused() {}, role() {}, files() {} };
  const paper = openPaper(
    {
      projectId: 'p',
      fileId: `id:${path}`,
      path,
      root: 'main.tex',
      ytext,
      arrived: (go) => go(),
      syncUrl: 'ws://sync',
      user: 'u',
      guard,
    },
    own,
    (source, places) => told.push({ source, whole: places !== null, places }),
  );
  return { own, told, stop: () => paper.stop() };
}

/** A root that reads `n - 1` files, one paragraph each. */
function paperOfMany(n: number) {
  const files: Record<string, string> = {};
  const parts = Array.from({ length: n - 1 }, (_, i) => `p${i + 1}`);
  files['main.tex'] = `Root.\n\n${parts.map((p) => `\\input{${p}}\n\n`).join('')}`;
  for (const p of parts) files[`${p}.tex`] = `Part ${p}.\n`;
  return files;
}

/** Every file of `files` arrives once its connection is made. */
const arriveAll = (files: Record<string, string>) => {
  for (const [p, t] of Object.entries(files)) arrives.set(`id:${p}`, t);
};
/** The connections held now: each one made, less each one let go of. */
const live = () => {
  const out = [...connected];
  for (const c of closed) out.splice(out.indexOf(c), 1);
  return out;
};
/** The page is told to show the open file alone, with no note: `own` itself, no `alone` on it. */
const silent = (told: Told[], own: PagesSource) => {
  expect(told).toHaveLength(1);
  expect(told[0]!.whole).toBe(false);
  expect(told[0]!.source).toBe(own);
  expect(told[0]!.source).not.toHaveProperty('alone');
};
const TOO_MANY =
  'Pages shows this file alone: the paper read more than 48 files when it was opened, more than Pages opens at once. Source shows the whole paper.';
const LATE =
  'Pages shows this file alone: the paper’s other files didn’t open in time (it may be open in too many tabs). Source shows the whole paper.';

afterEach(() => {
  arrives.clear();
  connected.length = 0;
  closed.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a paper of more files than Pages opens is the open file alone, and the page is told why', async () => {
  const files = paperOfMany(MAX_FILES + 1);
  arriveAll(files);
  const { own, told, stop } = openAt(files);
  await vi.waitFor(() => expect(told).toHaveLength(1));
  expect(told[0]!.whole).toBe(false);
  expect(told[0]!.source).toEqual({ ...own, alone: TOO_MANY });
  // Not one of its files was opened: the root names too many before any is asked for.
  expect(connected).toEqual([]);
  stop();
});

test('a second tab whose files never arrive shows the open file alone once WAIT_MS is over, and says why', async () => {
  vi.useFakeTimers();
  // The server turns each of the files' connections away (the person's are used up): none arrives.
  const { own, told, stop } = openAt(FILES);
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(connected).toEqual(['id:mid.tex', 'id:sec.tex']);
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(told).toHaveLength(1);
  expect(told[0]!.whole).toBe(false);
  expect(told[0]!.source).toEqual({ ...own, alone: LATE });
  stop();
});

test('a file the root reads, whose root arrives and the others never do, is shown alone with why', async () => {
  vi.useFakeTimers();
  arrives.set('id:main.tex', FILES['main.tex']!);
  const { own, told, stop } = openAt(FILES, 'mid.tex');
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(connected).toEqual(['id:main.tex', 'id:sec.tex']);
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(told).toHaveLength(1);
  expect(told[0]!.whole).toBe(false);
  expect(told[0]!.source).toEqual({ ...own, alone: LATE });
  stop();
});

test('a file whose root never arrives is shown alone once WAIT_MS is over, with no word of why', async () => {
  // Whether the paper reads the open file is not known: it may be a file of no paper.
  vi.useFakeTimers();
  const { own, told, stop } = openAt(FILES, 'mid.tex');
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(connected).toEqual(['id:main.tex']);
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  silent(told, own);
  stop();
});

test('a root of one file is that file alone, with no word of why', async () => {
  const { own, told, stop } = openAt({ 'main.tex': 'A paper of one file.\n' });
  await vi.waitFor(() => expect(told).toHaveLength(1));
  silent(told, own);
  stop();
});

test('a root that reads subfiles is the open file alone, with no word of why', async () => {
  const files = {
    'main.tex': 'Root.\n\n\\input{mid}\n\n\\subfile{ch1}\n',
    'mid.tex': 'middle words\n',
    'ch1.tex': 'A chapter.\n',
  };
  arriveAll(files);
  const { own, told, stop } = openAt(files);
  await vi.waitFor(() => expect(told).toHaveLength(1));
  silent(told, own);
  stop();
});

test('a file the root does not read is shown alone with no word of why, under MAX_FILES', async () => {
  const files = { ...FILES, 'other.tex': 'Read by no file.\n' };
  arriveAll(files);
  const { own, told, stop } = openAt(files, 'other.tex');
  await vi.waitFor(() => expect(told).toHaveLength(1));
  silent(told, own);
  // Every file the paper reads was read to know that none names this one (a file can be named by
  // any of them, deep.tex by sec.tex), and each was let go of before the page was told.
  expect(connected).toEqual(['id:main.tex', 'id:mid.tex', 'id:sec.tex', 'id:deep.tex']);
  expect([...closed].sort()).toEqual([...connected].sort());
  stop();
});

test('a file the root does not read is shown alone with no word of why, over MAX_FILES', async () => {
  // The paper reads too many files, but this one is not among them: that is not why.
  const files = { ...paperOfMany(MAX_FILES + 1), 'other.tex': 'Read by no file.\n' };
  arriveAll(files);
  const { own, told, stop } = openAt(files, 'other.tex');
  await vi.waitFor(() => expect(told).toHaveLength(1));
  silent(told, own);
  expect(connected).toEqual(['id:main.tex']);
  expect(closed).toEqual(['id:main.tex']);
  stop();
});

test('a file read through a file the root reads opens with the whole paper, its places its own', async () => {
  // main.tex reads sec.tex, which reads deep.tex: deep.tex is named only once sec.tex is here.
  arriveAll(FILES);
  const { told, stop } = openAt(FILES, 'deep.tex');
  await vi.waitFor(() => expect(told).toHaveLength(1));
  const paper = paperOf(FILES, 'main.tex').text;
  expect(told[0]!.whole).toBe(true);
  expect(told[0]!.source.ytext.toString()).toBe(paper);
  expect(told[0]!.source).not.toHaveProperty('alone');
  // Places of the open file are deep.tex's, at its place in the paper; the root's are none.
  const places = told[0]!.places!;
  const d = paper.indexOf('Deep text');
  expect(places.fromOpen({ anchor: 0, head: 4 })).toEqual({ anchor: d, head: d + 4 });
  expect(places.toOpen({ anchor: d, head: d + 4 })).toEqual({ anchor: 0, head: 4 });
  const r = paper.indexOf('Root closes');
  expect(places.toOpen({ anchor: r, head: r })).toBeNull();
  // The files read before deep.tex was named were let go of as their texts arrived, and are
  // connected again now that it is: the page edits them, each on one connection.
  const three = ['id:main.tex', 'id:mid.tex', 'id:sec.tex'];
  expect(connected).toEqual([...three, ...three]);
  expect(closed).toEqual(three);
  expect(live()).toEqual(three);
  stop();
});

test('a file the paper does not read holds only the connections still on their way while it finds out', async () => {
  // A paper of 34 files (corpus2's copied-perturbed reads 34), one of which never arrives.
  vi.useFakeTimers();
  const files = { ...paperOfMany(34), 'other.tex': 'Read by no file.\n' };
  arriveAll(files);
  arrives.delete('id:p7.tex');
  const { own, told, stop } = openAt(files, 'other.tex');
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(told).toEqual([]);
  expect(connected).toHaveLength(34);
  // Each file's connection was let go of once its text was here: the one still on its way is held.
  expect(live()).toEqual(['id:p7.tex']);
  await vi.advanceTimersByTimeAsync(1);
  silent(told, own);
  expect(live()).toEqual([]);
  stop();
});

test('a file read through another, one of whose own files never arrives, is shown alone with why', async () => {
  // deep.tex reads deeper.tex, which never arrives. deep.tex is known to be in the paper once
  // sec.tex is here, so the note says why.
  vi.useFakeTimers();
  const files: Record<string, string> = {
    ...FILES,
    'deep.tex': 'Deep text.\n\\input{deeper}\n',
    'deeper.tex': 'Deeper.\n',
  };
  for (const p of ['main.tex', 'mid.tex', 'sec.tex']) arrives.set(`id:${p}`, files[p]!);
  const { own, told, stop } = openAt(files, 'deep.tex');
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(connected).toEqual(['id:main.tex', 'id:mid.tex', 'id:sec.tex', 'id:deeper.tex']);
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(told).toHaveLength(1);
  expect(told[0]!.whole).toBe(false);
  expect(told[0]!.source).toEqual({ ...own, alone: LATE });
  stop();
});

test('a file read through another that never arrives is shown alone once WAIT_MS is over, with no word of why', async () => {
  // Only the root arrives: whether sec.tex reads deep.tex is never known.
  vi.useFakeTimers();
  arrives.set('id:main.tex', FILES['main.tex']!);
  const { own, told, stop } = openAt(FILES, 'deep.tex');
  await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
  expect(connected).toEqual(['id:main.tex', 'id:mid.tex', 'id:sec.tex']);
  expect(told).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  silent(told, own);
  stop();
});

test('a paper of as many files as Pages opens, all arrived, is shown whole with no word of being alone', async () => {
  const files = paperOfMany(MAX_FILES);
  arriveAll(files);
  const { told, stop } = openAt(files);
  await vi.waitFor(() => expect(told).toHaveLength(1));
  expect(told[0]!.whole).toBe(true);
  expect(told[0]!.source.alone).toBeUndefined();
  expect(connected).toHaveLength(MAX_FILES - 1);
  stop();
});

test('a draft the page cannot write is held for a paper of several files, where its text is in the paper', async () => {
  arriveAll(FILES);
  const { told, stop } = openAt(FILES);
  await vi.waitFor(() => expect(told).toHaveLength(1));
  const { ytext, held } = told[0]!.source;
  expect(held).toBeDefined();
  // A formula in deep.tex, refused: its draft is held, by its place in the paper's text.
  const doc = ytext.doc!;
  const a = ytext.toString().indexOf('Deep');
  const from = Y.createRelativePositionFromTypeIndex(ytext, a, 0);
  const to = Y.createRelativePositionFromTypeIndex(ytext, a + 'Deep'.length, -1);
  const key = {};
  held!.hold(key, { what: 'formula', draft: 'Dark', conflict: true, from, to }, null);
  expect(held!.list().map((h) => h.draft)).toEqual(['Dark']);
  expect(held!.stranded()).toHaveLength(1);
  // Text typed before it moves the place with it.
  doc.transact(() => ytext.insert(0, 'So '), { name: 'the page' });
  const now = ytext.toString().indexOf('Deep');
  expect(held!.placeOf(key)).toEqual({ a: now, b: now + 'Deep'.length });
  // "Use mine" with no field on the page writes it into the file the text is in.
  await held!.mine(key);
  expect(held!.list()).toEqual([]);
  expect(ytext.toString()).toContain('Dark text.');
  stop();
});
