// A paper of several files as one document: the root with each `\input`/`\include` replaced by the
// text of the file it reads. Positions in that document map to (file, offset) and back, and an
// edit of the document is routed to splices of the files it lands in.
import {
  importBase,
  type Include,
  includes,
  resolveInclude,
  rootDir,
  uncomment,
} from '@paperweave/latex';
import type { Edit } from './translate.ts';

/** `file`'s text [from, to) is shown at paper position `at`. */
export type Run = { file: string; from: number; to: number; at: number };
export type Paper = { text: string; runs: Run[] };
/** At a boundary between two files, the file whose text is before the position or after it. */
export type Side = 'before' | 'after';

/**
 * The paper `root` reads, from `files` (path to text). An include is expanded where it names a
 * project file not already in the paper; one that is missing, named by a macro, read a second time
 * or read in a cycle stays text of the file it is in. A run of a file's text is kept only when it
 * has text, or when the file is empty: an empty file still has a place to type into.
 */
export function paperOf(files: Record<string, string>, root: string): Paper {
  const all = new Set(Object.keys(files));
  const dir = rootDir(root);
  const seen = new Set<string>();
  const runs: Run[] = [];
  let text = '';
  const keep = (file: string, from: number, to: number) => {
    if (to === from && files[file] !== '') return;
    runs.push({ file, from, to, at: text.length });
    text += files[file].slice(from, to);
  };
  // As includeGraph reads them: from the import folder in force, then from the root's folder.
  const read = (file: string, base: string) => {
    seen.add(file);
    const src = files[file] ?? '';
    const live = uncomment(src);
    let from = 0;
    for (const inc of includes(src)) {
      if (inc.kind !== 'input' || inc.dynamic || inc.at < from) continue;
      const to =
        (base ? resolveInclude(inc, dir + base, all) : undefined) ?? resolveInclude(inc, dir, all);
      if (!to || seen.has(to)) continue;
      keep(file, from, inc.at);
      read(to, importBase(inc, base));
      from = commandEnd(live, inc);
    }
    keep(file, from, src.length);
  };
  read(root, '');
  return { text, runs };
}

/** Where an include command ends: after the brace that closes its target, or `\input name`'s name. */
function commandEnd(live: string, inc: Include): number {
  if (live.lastIndexOf('{', inc.targetAt) > inc.at) return live.indexOf('}', inc.targetAt) + 1;
  const name = /[^\s{}%\\#]*/y;
  name.lastIndex = inc.targetAt;
  return inc.targetAt + name.exec(live)![0].length;
}

const end = (r: Run) => r.at + r.to - r.from;

/**
 * The run a caret at `pos` is in: an empty file's if one is there, else the one on `side`. Runs
 * with text do not overlap, so at most two touch `pos`: one ending there, then one starting.
 */
function runAt(paper: Paper, pos: number, side: Side): Run {
  const touching = paper.runs.filter((r) => r.at <= pos && pos <= end(r));
  const run =
    touching.find((r) => r.from === r.to) ?? (side === 'after' ? touching.at(-1) : touching[0]);
  if (!run) throw new Error(`no file at paper position ${pos}`);
  return run;
}

/** The file and offset of paper position `pos`; at a boundary, the file on `side` of it. */
export function toFile(paper: Paper, pos: number, side: Side = 'after') {
  const r = runAt(paper, pos, side);
  return { file: r.file, offset: r.from + pos - r.at };
}

/** The paper position of `file`'s `offset`, or undefined inside an include command or an unread file. */
export function toPaper(paper: Paper, file: string, offset: number): number | undefined {
  const r = paper.runs.find((r) => r.file === file && r.from <= offset && offset <= r.to);
  return r && r.at + offset - r.from;
}

/**
 * A splice of the paper's text as splices of its files, each file's sorted and apart, as the
 * bridge makes them. Across files, each file loses the part of [from, to) that is its own text and
 * the inserted text goes to the file at `from` on `side` (where the caret came from); an include
 * command is never touched, even by an edit that covers all of the file it reads.
 */
export function route(paper: Paper, e: Edit, side: Side = 'after'): Record<string, Edit[]> {
  const home = e.insert ? runAt(paper, e.from, side) : undefined;
  const out: Record<string, Edit[]> = {};
  for (const r of paper.runs) {
    const a = Math.max(e.from, r.at);
    const b = Math.min(e.to, end(r));
    const insert = r === home ? e.insert : '';
    if (b > a || insert)
      (out[r.file] ??= []).push({ from: r.from + a - r.at, to: r.from + b - r.at, insert });
  }
  return out;
}
