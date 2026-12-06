// Numbers on the page: what number each section, equation, figure, table and theorem will get.
//
// The build's numbers (`lib/numbers.ts`, read from the .aux) are the truth, but they are one build
// behind the text. A heading, equation or float typed since the build has none, and one the writer
// moved or removed changes the numbers of everything after it. So the page counts the way LaTeX
// does, from the text as it is now: the same counters, the same resets, the same `\label` rule
// (a label takes the number of the last thing that was counted). On a paper whose build is
// current, this gives the build's numbers (the tests check it against real builds); on an edited
// one it gives the numbers the next build will give. `fit` picks, from the build's own numbers,
// the style of numbering the paper's class uses (Roman sections in IEEE, chapters in a book).
//
// Pure: text in, numbers out. No DOM, no Yjs.
import { uncomment } from '@paperweave/latex';

export type Style = 'arabic' | 'Roman' | 'roman' | 'Alpha' | 'alpha';
/**
 * One LaTeX counter. `within` is the counter whose step resets it and whose number is printed
 * before it, joined by `sep` (`\thesection.\arabic{subsection}`).
 */
export type Counter = { style: Style; within?: string; sep: string; prefix?: string };
export type Scheme = {
  /** Deepest sectioning level that is numbered (`secnumdepth`): section is 1, subsection 2. */
  depth: number;
  counters: Record<string, Counter>;
};

const c = (style: Style, within?: string, sep = '.'): Counter => ({ style, within, sep });

/** `article`, `amsart` and most journal classes. */
export const ARTICLE: Scheme = {
  depth: 3,
  counters: {
    part: c('Roman'),
    section: c('arabic'),
    subsection: c('arabic', 'section'),
    subsubsection: c('arabic', 'subsection'),
    paragraph: c('arabic', 'subsubsection'),
    subparagraph: c('arabic', 'paragraph'),
    equation: c('arabic'),
    figure: c('arabic'),
    table: c('arabic'),
  },
};
/** IEEEtran: "II", "II-A", "II-A1"; tables in Roman. */
export const IEEE: Scheme = {
  depth: 3,
  counters: {
    ...ARTICLE.counters,
    section: c('Roman'),
    subsection: c('Alpha', 'section', '-'),
    subsubsection: c('arabic', 'subsection', ''),
    table: c('Roman'),
  },
};
/** `book`, `report`, `amsbook`: chapters; equations, figures and tables restart in each. */
export const BOOK: Scheme = {
  depth: 2,
  counters: {
    ...ARTICLE.counters,
    chapter: c('arabic'),
    section: c('arabic', 'chapter'),
    equation: c('arabic', 'chapter'),
    figure: c('arabic', 'chapter'),
    table: c('arabic', 'chapter'),
  },
};
const PRESETS = [ARTICLE, IEEE, BOOK];

/** The preset for a document class, from its name. */
export function schemeFor(documentClass: string | undefined): Scheme {
  if (!documentClass) return ARTICLE;
  if (/^IEEEtran$/i.test(documentClass)) return IEEE;
  if (/^(book|report|amsbook|memoir|scrbook|scrreprt)$/.test(documentClass)) return BOOK;
  return ARTICLE;
}

const LEVELS: Record<string, number> = {
  part: -1,
  chapter: 0,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5,
};
/** Environments that count a float, and the counter each one counts. */
const FLOAT: Record<string, string> = {
  figure: 'figure',
  'figure*': 'figure',
  teaserfigure: 'figure',
  wrapfigure: 'figure',
  sidewaysfigure: 'figure',
  table: 'table',
  'table*': 'table',
  wraptable: 'table',
  sidewaystable: 'table',
  longtable: 'table',
  algorithm: 'algorithm',
  'algorithm*': 'algorithm',
};
const SUBFLOAT: Record<string, string> = { subfigure: 'figure', subtable: 'table' };
/** Display environments that number each row (`\\`), and those that number the whole. */
const ROWS = new Set(['align', 'gather', 'alignat', 'flalign', 'eqnarray']);
const WHOLE = new Set(['equation', 'multline']);

export type Item = {
  /** `section`, `equation`, `figure`, `table`, `theorem` (any theorem-like), or the counter's name. */
  kind: string;
  /** The counter that was stepped (`subsection`, `figure`, `thm:lemma`). */
  counter: string;
  file: string;
  /** Offset of the command in its file. */
  at: number;
  /** The number as LaTeX prints it: `II-A`, `3.2`, `(not including the parentheses of an equation)`. */
  number: string | null;
  labels: string[];
};
export type Numbered = {
  items: Item[];
  /** The number each label will have. */
  labels: Record<string, string>;
  /** The paper's `\documentclass`, as the text names it. */
  documentClass?: string;
};

const ROMAN: [number, string][] = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];
/** `n` in a counter style; the value 0 or a negative prints as `0` for arabic, nothing else. */
export function styled(n: number, style: Style): string {
  if (style === 'arabic') return String(n);
  if (n <= 0) return '';
  if (style === 'Alpha' || style === 'alpha') {
    const letter = n <= 26 ? String.fromCharCode(96 + n) : '';
    return style === 'Alpha' ? letter.toUpperCase() : letter;
  }
  let out = '';
  for (const [v, s] of ROMAN)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return style === 'Roman' ? out.toUpperCase() : out;
}

type Mode = 'front' | 'main' | 'back';
type Row = { at: number; labels: string[]; skip: boolean; tag?: string };
type Where = { file: string; at: number };
type Event = Where &
  (
    | { t: 'head'; counter: string; star: boolean }
    | { t: 'appendix' }
    | { t: 'matter'; mode: Mode }
    | { t: 'begin' | 'end'; name: string }
    | { t: 'caption'; counter?: string }
    | { t: 'label'; key: string }
    | { t: 'newtheorem'; name: string; star: boolean; shared?: string; within?: string }
    | { t: 'within'; counter: string; parent: string }
    | { t: 'prefix'; counter: string; prefix: string }
    | { t: 'set'; counter: string; value: number; add: boolean }
    | { t: 'display'; rows: Row[] }
  );

// One alternative per kind of command that counts; every group is named so that none depends on
// its position.
const TOKEN = new RegExp(
  [
    String.raw`(?<brk>\\\\)`, // a row break: also keeps `\\section` from being read as `\section`
    String.raw`\\(?<be>begin|end)\s*\{(?<env>[A-Za-z@]+\*?)\}`,
    String.raw`\\(?<head>part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(?<star>\*?)(?![A-Za-z@])`,
    String.raw`\\(?<app>appendices|appendix)(?![A-Za-z@])`,
    String.raw`\\(?<matter>frontmatter|mainmatter|backmatter)(?![A-Za-z@])`,
    String.raw`\\(?<cap>caption|captionof)(?<capstar>\*?)(?:\s*\{(?<capof>[^{}]*)\})?`,
    String.raw`\\label\s*\{(?<key>[^{}]*)\}`,
    String.raw`\\newtheorem(?<thstar>\*?)\s*\{(?<thname>[^{}]*)\}`,
    String.raw`\\numberwithin\s*\{(?<wc>[^{}]*)\}\s*\{(?<wp>[^{}]*)\}`,
    String.raw`\\(?<setter>setcounter|addtocounter)\s*\{(?<sc>[^{}]*)\}\s*\{\s*(?<sv>-?\d+)\s*\}`,
    String.raw`\\(?:re|provide)?(?:new)?command\*?\s*\{\\the(?<tc>equation|figure|table)\}\s*\{\\the(?<tp>section|chapter)\s*\.\s*\\arabic\s*\{\k<tc>\}\}`,
    String.raw`\\(?:re|provide)?(?:new)?command\*?\s*\{\\the(?<pc>equation|figure|table)\}\s*\{(?<pre>[A-Za-z]+)\\arabic\s*\{\k<pc>\}\}`,
    String.raw`\\(?<inc>input|include|subfile)\s*\{(?<incname>[^{}]*)\}`,
    String.raw`\\documentclass(?:\[[^\]]*\])?\s*\{(?<cls>[^{}]*)\}`,
  ].join('|'),
  'g',
);
/** What follows `\newtheorem{name}`: `[shared]`, the title in braces, `[within]`. */
const AFTER_THEOREM = /\s*(?:\[([^\]]*)\])?\s*\{(?:[^{}]|\{[^{}]*\})*\}\s*(?:\[([^\]]*)\])?/y;
const ROW_PARTS =
  /\\(?:(?<flag>notag|nonumber)(?![A-Za-z@])|tag\*?\s*\{(?<tag>[^{}]*)\}|label\s*\{(?<key>[^{}]*)\})/g;

/** Where a display ends: found as these very characters, wherever they stand. */
const CLOSES = new RegExp(String.raw`\\end\{(?:${[...ROWS, ...WHOLE].join('|')})\}`, 'g');
/** Where text that is not read at all begins and ends (`uncomment`), as the characters they are. */
const VERBATIM = /\\(?:begin|end)\{(?:verbatim\*?|Verbatim\*?|lstlisting|minted)\}/g;
/** What a display's rows are cut by: a `\\\\` that is in no environment inside it. */
const NESTING = /\\(begin|end)\s*\{[^{}]*\}|\\\\/g;

/**
 * The rows of a display environment opening at `from` (after its `\begin`): `[rows, end]`, or
 * null for an environment that is not a numbered display. `align`-like ones split at `\\` outside
 * nested environments (`split`, `aligned`, `cases` have rows of their own that are not numbered).
 */
function displayRows(
  text: string,
  name: string,
  from: number,
): { rows: Row[]; end: number } | null {
  const rowwise = ROWS.has(name);
  if (!rowwise && !WHOLE.has(name)) return null;
  const close = `\\end{${name}}`;
  const stop = text.indexOf(close, from);
  if (stop < 0) return null;
  const body = text.slice(from, stop);
  const cuts: number[] = [];
  if (rowwise) {
    let depth = 0;
    for (const m of body.matchAll(NESTING)) {
      if (m[1] === 'begin') depth++;
      else if (m[1] === 'end') depth--;
      else if (depth === 0) cuts.push(m.index);
    }
  }
  const rows: Row[] = [];
  let start = 0;
  for (const cut of [...cuts, body.length]) {
    const part = body.slice(start, cut);
    const row: Row = { at: from + start, labels: [], skip: false };
    for (const m of part.matchAll(ROW_PARTS)) {
      if (m.groups?.flag) row.skip = true;
      else if (m.groups?.tag !== undefined) row.tag = m.groups.tag;
      else if (m.groups?.key !== undefined) row.labels.push(m.groups.key.trim());
    }
    // The empty line after a last `\\` is not a row.
    const empty =
      !part.replace(ROW_PARTS, '').trim() && !row.labels.length && row.tag === undefined;
    if (!(empty && cut === body.length && rows.length)) rows.push(row);
    start = cut + 2;
  }
  return { rows, end: stop + close.length };
}

export type Files = Record<string, string>;

/** Where `\input{name}` finds the file: the name as written, then with `.tex`. */
function find(files: Files, name: string): string | undefined {
  const bare = name.trim().replace(/^\.\//, '');
  return [bare, `${bare}.tex`].find((k) => k in files);
}

/**
 * Everything that counts, in reading order: headings, floats, display maths, theorems, labels and
 * the commands that change counters. `\input`, `\include` and `\subfile` are followed where the
 * file is in `files`, at the place they stand.
 */
export function scan(
  files: Files,
  root: string,
): { events: Event[]; documentClass?: string; reach: number } {
  const events: Event[] = [];
  let documentClass: string | undefined;
  /** How far into the root file what follows a `\\newtheorem` was read (see `unmoved`). */
  let reach = -1;
  const open: string[] = [];
  const walk = (file: string) => {
    if (open.includes(file) || open.length > 24) return;
    open.push(file);
    const text = uncomment(files[file]);
    const re = new RegExp(TOKEN.source, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const g = m.groups ?? {};
      const at = m.index;
      const here = { file, at };
      if (g.brk) continue;
      if (g.be) {
        const rows = g.be === 'begin' ? displayRows(text, g.env, at + m[0].length) : null;
        if (rows) {
          events.push({ ...here, t: 'display', rows: rows.rows });
          re.lastIndex = rows.end;
        } else events.push({ ...here, t: g.be as 'begin' | 'end', name: g.env });
      } else if (g.head) events.push({ ...here, t: 'head', counter: g.head, star: g.star === '*' });
      else if (g.app) events.push({ ...here, t: 'appendix' });
      else if (g.matter)
        events.push({
          ...here,
          t: 'matter',
          mode: g.matter === 'frontmatter' ? 'front' : g.matter === 'mainmatter' ? 'main' : 'back',
        });
      else if (g.cap) {
        if (g.capstar !== '*')
          events.push({
            ...here,
            t: 'caption',
            counter: g.cap === 'captionof' ? g.capof?.trim() || undefined : undefined,
          });
      } else if (g.key !== undefined) events.push({ ...here, t: 'label', key: g.key.trim() });
      else if (g.thname !== undefined) {
        AFTER_THEOREM.lastIndex = at + m[0].length;
        const after = AFTER_THEOREM.exec(text);
        // Read to its end, or to the character that stopped it, past the spaces before that.
        let read = after ? at + m[0].length + after[0].length : at + m[0].length;
        while (/\s/.test(text[read] ?? '')) read++;
        if (file === root) reach = Math.max(reach, read);
        events.push({
          ...here,
          t: 'newtheorem',
          name: g.thname.trim(),
          star: g.thstar === '*',
          shared: after?.[1]?.trim() || undefined,
          within: after?.[2]?.trim() || undefined,
        });
      } else if (g.wc !== undefined)
        events.push({ ...here, t: 'within', counter: g.wc.trim(), parent: g.wp.trim() });
      else if (g.setter)
        events.push({
          ...here,
          t: 'set',
          counter: g.sc.trim(),
          value: Number(g.sv),
          add: g.setter === 'addtocounter',
        });
      else if (g.pc) events.push({ ...here, t: 'prefix', counter: g.pc, prefix: g.pre });
      else if (g.tc) events.push({ ...here, t: 'within', counter: g.tc, parent: g.tp });
      else if (g.inc) {
        const target = find(files, g.incname);
        if (target) walk(target);
      } else if (g.cls !== undefined) documentClass ??= g.cls.trim();
    }
    open.pop();
  };
  if (root in files) walk(root);
  return { events, documentClass, reach };
}

/** What a theorem-like environment counts with, from `\newtheorem`. */
type Theorem = { counter: string | null };

/**
 * Count the way LaTeX does. A counter steps, resets those that count within it, and prints as its
 * own number after its parent's. A `\label` takes `\@currentlabel`: the number of the last thing
 * that was counted, which an environment gives back when it ends.
 */
export function count(events: readonly Event[], scheme: Scheme): Numbered {
  const defs: Record<string, Counter> = { ...scheme.counters };
  const values: Record<string, number> = {};
  const theorems = new Map<string, Theorem>();
  const items: Item[] = [];
  const labels: Record<string, string> = {};
  const stack: { name: string; current: string; stepped?: boolean }[] = [];
  let current = '';
  let mode: Mode = 'main';
  let sub: { base: string; n: number } | null = null;

  const reset = (name: string, depth = 0) => {
    values[name] = 0;
    if (depth < 8)
      for (const [child, d] of Object.entries(defs)) if (d.within === name) reset(child, depth + 1);
  };
  const step = (name: string) => {
    values[name] = (values[name] ?? 0) + 1;
    for (const [child, d] of Object.entries(defs)) if (d.within === name) reset(child);
  };
  const show = (name: string, depth = 0): string => {
    const d = defs[name];
    if (!d) return '';
    const own = (d.prefix ?? '') + styled(values[name] ?? 0, d.style);
    return d.within && defs[d.within] && depth < 8 ? show(d.within, depth + 1) + d.sep + own : own;
  };
  const ensure = (name: string, make: Counter) => (defs[name] ??= make);
  const counterOf = (name: string) =>
    (theorems.has(name) ? theorems.get(name)?.counter : name) ?? name;
  const push = (kind: string, counter: string, where: Where, number: string | null) => {
    const item: Item = { kind, counter, ...where, number, labels: [] };
    items.push(item);
    return item;
  };
  let last: Item | undefined;
  const counted = (kind: string, counter: string, where: Where) => {
    step(counter);
    current = show(counter);
    last = push(kind, counter, where, current);
  };

  for (const e of events) {
    const where = { file: e.file, at: e.at };
    switch (e.t) {
      case 'head': {
        const level = LEVELS[e.counter];
        const numbered =
          !e.star &&
          e.counter in defs &&
          (e.counter === 'part' || (mode === 'main' && level <= scheme.depth));
        if (numbered) counted('section', e.counter, where);
        else last = push('section', e.counter, where, null);
        break;
      }
      case 'appendix': {
        const top = 'chapter' in defs ? 'chapter' : 'section';
        reset(top);
        defs[top] = { ...defs[top], style: 'Alpha' };
        break;
      }
      case 'matter':
        mode = e.mode;
        break;
      case 'newtheorem': {
        if (e.star) theorems.set(e.name, { counter: null });
        else {
          const counter = e.shared ? counterOf(e.shared) : `thm:${e.name}`;
          ensure(counter, c('arabic', e.within && e.within in defs ? e.within : undefined));
          theorems.set(e.name, { counter });
        }
        break;
      }
      case 'within': {
        const key = counterOf(e.counter);
        const parent = counterOf(e.parent);
        if (key in defs && parent in defs) defs[key] = { ...defs[key], within: parent, sep: '.' };
        break;
      }
      case 'prefix':
        if (e.counter in defs) defs[e.counter] = { ...defs[e.counter], prefix: e.prefix };
        break;
      case 'set': {
        const key = counterOf(e.counter);
        if (key in defs) values[key] = e.add ? (values[key] ?? 0) + e.value : e.value;
        break;
      }
      case 'begin': {
        stack.push({ name: e.name, current });
        const theorem = theorems.get(e.name);
        if (theorem?.counter) counted('theorem', theorem.counter, where);
        else if (e.name === 'subequations') {
          counted('equation', 'equation', where);
          sub = { base: current, n: 0 };
        }
        break;
      }
      case 'end': {
        const at = stack.map((s) => s.name).lastIndexOf(e.name);
        if (at < 0) break;
        current = stack[at].current;
        stack.length = at;
        if (e.name === 'subequations') sub = null;
        break;
      }
      case 'caption': {
        // The float a caption belongs to is the nearest one open. A sub-caption counts the figure
        // around it first when that has had no caption yet, so the "Both" caption that follows the
        // two subfigures does not count again.
        let at = stack.length - 1;
        while (at >= 0 && !(stack[at].name in FLOAT) && !(stack[at].name in SUBFLOAT)) at--;
        const entry = stack[at];
        let counter = e.counter;
        if (!counter && entry) {
          if (entry.name in SUBFLOAT) {
            const outer = SUBFLOAT[entry.name];
            let up = at - 1;
            while (up >= 0 && FLOAT[stack[up].name] !== outer) up--;
            if (up >= 0 && !stack[up].stepped) {
              stack[up].stepped = true;
              counted(outer, outer, where);
            }
            counter = `sub${outer}`;
            ensure(counter, c('alpha', outer, ''));
          } else counter = FLOAT[entry.name];
        }
        if (!counter) break;
        ensure(counter, c('arabic'));
        if (entry?.stepped && counter === FLOAT[entry.name]) current = show(counter);
        else {
          counted(counter, counter, where);
          if (entry && counter === FLOAT[entry.name]) entry.stepped = true;
        }
        break;
      }
      case 'display': {
        const saved = current;
        for (const row of e.rows) {
          let number: string | null = null;
          if (row.tag !== undefined) number = row.tag;
          else if (!row.skip) {
            if (sub) number = sub.base + styled(++sub.n, 'alpha');
            else {
              step('equation');
              number = show('equation');
            }
          }
          const item = push('equation', 'equation', { file: e.file, at: row.at }, number);
          for (const key of row.labels) {
            labels[key] = number ?? current;
            item.labels.push(key);
          }
          if (number !== null) current = number;
        }
        current = saved;
        break;
      }
      case 'label':
        labels[e.key] = current;
        if (last?.number === current) last.labels.push(e.key);
        break;
    }
  }
  return { items, labels };
}

/**
 * A number with the digits and letters taken out: `II-A1` is `R-A9`, `2.1` is `9.9`. The build in
 * hand is behind the text, so a label may have moved; what it still says is the style.
 */
const shape = (number: string) =>
  number
    .replace(/\d+/g, '9')
    .replace(/\b[IVXLCDM]{2,}\b|\b[IVXLCDM]\b(?=-|$)/g, 'R')
    .replace(/[a-z]/g, 'a')
    .replace(/[A-Z]/g, 'A');
/** How many of the build's labels `numbered` writes in the build's style. */
const agreement = (numbered: Numbered, built: Record<string, string>) =>
  Object.keys(built).reduce(
    (n, key) =>
      n +
      (numbered.labels[key] !== undefined && shape(numbered.labels[key]) === shape(built[key])
        ? 1
        : 0),
    0,
  );

/**
 * The numbers the next build will give, counted from the text as it is now. `built` is the last
 * build's numbers (`numbers().labels`): they pick the numbering style where the document class is
 * not enough to say (the preset for the class is kept unless another agrees with the build on
 * more labels).
 */
export function provisional(
  files: Files,
  root: string,
  built: Record<string, { number: string }> = {},
): Numbered {
  const { events, documentClass, reach } = scan(files, root);
  const first = schemeFor(documentClass);
  const truth = Object.fromEntries(Object.entries(built).map(([k, v]) => [k, v.number]));
  let best = count(events, first);
  let score = agreement(best, truth);
  for (const scheme of PRESETS) {
    if (scheme === first || (!score && !Object.keys(truth).length)) continue;
    const trial = count(events, scheme);
    const s = agreement(trial, truth);
    if (s > score) [best, score] = [trial, s];
  }
  const out = { ...best, documentClass };
  reaches.set(out, reach);
  return out;
}

/** For each count: how far into the root file a `\\newtheorem` was read (`scan`). */
const reaches = new WeakMap<Numbered, number>();

/** What an edit of plain words never holds: what starts, ends or hides something that counts. */
const STRUCTURAL = /[\\{}%[\]]/;
/** A command that counts reads at most this many braces (`TOKEN`: the longest has six). */
const BRACES = 6;
/** How far from an edit its braces are looked for before giving up (characters). */
const FAR = 1 << 16;
const COMMENT = /((?:^|[^\\])(?:\\\\)*)%.*$/gm;

/**
 * Whether an edit left everything that counts as it was, so that the numbers of the text before
 * are the numbers of the text now (`moved` puts them at their new places). True only where that
 * is certain; false means "count again", which is always right. `known`: how far from each end
 * the two texts are known to be the same (`unchangedOf` in the bridge), `numbered`: the count of
 * the text before, of one file (its root).
 *
 * Counting read the whole paper again a moment after every key (9 ms a key on a 540 kB paper).
 * Most keys are words typed in a paragraph, and those change no number:
 *
 * - What was taken out and put in holds no `\\`, brace, `%` or bracket. So no command, group or
 *   comment begins or ends in it, and every command that counts starts where it did.
 * - A command that counts reads its name, spaces, and at most six braces with what is between
 *   them (`TOKEN`). So one that reads a changed character starts after the sixth brace before the
 *   edit and is read by the sixth brace after it: the lines that hold those braces are scanned
 *   in both texts, and must give the same commands, written the same. (A scan of a stretch finds
 *   what a scan of the whole text finds in it, or more, and what it finds more can only make the
 *   two differ.) What a display's rows read (`\\tag`, `\\nonumber`, `\\label`, and the
 *   environments inside it, by any name, and its `\\end` as the characters they are) is compared
 *   with them, and so is where verbatim text begins and ends.
 * - Three things read further, and each is ruled out: what follows a `\\newtheorem` (the edit must
 *   be after all of it, `reaches`); the last row of a display, which counts only if it is not
 *   blank (no edit just before the `\\end` of one); and a row that starts where the edit is
 *   (after a `\\\\` or a display's `\\begin`), whose place would not move with what follows.
 */
export function unmoved(
  numbered: Numbered,
  old: string,
  now: string,
  known?: { same: number; tail: number },
): { at: number; end: number; delta: number } | null {
  const max = Math.min(old.length, now.length);
  let p = Math.max(0, Math.min(known?.same ?? 0, max));
  while (p < max && old.charCodeAt(p) === now.charCodeAt(p)) p++;
  let s = Math.max(0, Math.min(known?.tail ?? 0, max - p));
  while (s < max - p && old.charCodeAt(old.length - 1 - s) === now.charCodeAt(now.length - 1 - s))
    s++;
  const end = old.length - s;
  const delta = now.length - old.length;
  const edit = { at: p, end, delta };
  if (STRUCTURAL.test(old.slice(p, end)) || STRUCTURAL.test(now.slice(p, end + delta))) return null;
  const reach = reaches.get(numbered);
  if (reach === undefined || p <= reach + 1) return null;
  // A row of a display that starts at the edit.
  if (old.startsWith('\\\\', p - 2) || old[p - 1] === '}') return null;
  const brace = (c: string) => c === '{' || c === '}';
  let from = p;
  for (let n = 0; from > 0 && n < BRACES;) {
    from--;
    if (brace(old[from])) n++;
    if (p - from > FAR) return null;
  }
  from = old.lastIndexOf('\n', from - 1) + 1;
  let to = end;
  for (let n = 0; to < old.length && n < BRACES; to++) {
    if (brace(old[to])) n++;
    if (to - end > FAR) return null;
  }
  const eol = old.indexOf('\n', to);
  to = eol < 0 ? old.length : eol;
  const blank = (text: string) =>
    text.replace(COMMENT, (all, before: string) => before + ' '.repeat(all.length - before.length));
  // The last row of a display: blank or not decides whether it is numbered. So the edit is not
  // in what stands just before the `\\end` of one: the next command after it, comments apart,
  // is found (in whole lines, further on if these have none).
  let live = blank(old.slice(from, to));
  let next = live.indexOf('\\', end - from);
  while (next < 0 && to < old.length) {
    if (to - end > FAR) return null;
    const line = old.indexOf('\n', to + 1024);
    to = line < 0 ? old.length : line;
    live = blank(old.slice(from, to));
    next = live.indexOf('\\', end - from);
  }
  const closes = next < 0 ? null : /^\\end\s*\{([A-Za-z@]+)\}/.exec(live.slice(next, next + 40));
  if (closes && ROWS.has(closes[1]!)) return null;
  const commands = (text: string, place: (at: number) => number) => {
    const out: string[] = [];
    for (const re of [TOKEN, ROW_PARTS, NESTING, CLOSES, VERBATIM])
      for (const m of text.matchAll(re)) out.push(`${place(from + m.index)} ${m[0]}`);
    return out;
  };
  const before = commands(live, (at) => (at >= end ? at + delta : at));
  const after = commands(blank(now.slice(from, to + delta)), (at) => at);
  if (before.length !== after.length || before.some((c, i) => c !== after[i])) return null;
  return edit;
}

/**
 * `numbered` after an edit that changed nothing that counts (`unmoved`): the same numbers, each at
 * its place in the text as it is now. The same object where nothing comes after the edit.
 */
export function moved(
  numbered: Numbered,
  edit: { at: number; end: number; delta: number },
): Numbered {
  if (!edit.delta || !numbered.items.some((i) => i.at >= edit.end)) return numbered;
  const out = {
    ...numbered,
    items: numbered.items.map((i) => (i.at >= edit.end ? { ...i, at: i.at + edit.delta } : i)),
  };
  const reach = reaches.get(numbered);
  if (reach !== undefined) reaches.set(out, reach);
  return out;
}

/** The item a command made, by where it stands. */
export function numberAt(numbered: Numbered, file: string, at: number): string | null {
  return numbered.items.find((i) => i.file === file && i.at === at)?.number ?? null;
}
