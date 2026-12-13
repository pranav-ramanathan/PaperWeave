// Pages: LaTeX habits on the page (G1-F10), the parts that need no editor. A person who writes
// LaTeX types it: `$…$` for a formula, `\` and a command's name for a command. The page makes
// the node of it (features/habits.ts); what is decided from the text alone is decided here.
//
// - `formulaBefore`: the text before the caret ends in a formula that a closing `$` just made.
//   The rule is the one Markdown processors use for `$` maths: the opening `$` is followed by
//   something that is not a space, and the closing one is not preceded by a space. So that
//   "$5 and $10" is a price list, not a formula, and "$5" alone stays what it is.
// - `commandBefore`: the text before the caret ends in a backslash and some letters.
// - `commandList`: the commands the page offers for those letters. The Source editor's own list
//   (cm-latex.ts `LATEX_COMMANDS`, the one its completion offers) and the paper's own
//   `\newcommand`s, each with what choosing it does on the page: a formula, one of the editor's
//   tools, a mark (`\emph`), or a command as the page shows unknown commands (a raw inline atom).
//   Text commands come before maths ones: the list is for running text (G1-F20).
// - `knownCommand`: the command a whole word names, which a space or a brace after it completes.
//
// G1-F24: typed LaTeX is paired on the keys typed. From a typed `$` to its closing one, and from
// a command's `{` to the `}` that ends its last argument, nothing is made of what is typed
// between: it is that one formula's, or that one command's, source.
//
// - `dollarOpen`: the text from a typed `$` on still reads as a formula being typed.
// - `groupsTyped`: the arguments typed after a command's name, and whether one is still open.
// - `asTyped`: typed words as the LaTeX they are (a tie is drawn as a no-break space).
// - `keyBefore`: the key being typed in `\cite{…`, for the list of the paper's keys.
import { definitions, textOf } from '@paperweave/latex';
import { LATEX_COMMANDS } from '../cm-latex';
import type { PagesTool } from './tools';

/** The character a text block's atoms are read as, in the text before the caret. */
export const ATOM = '￼';

/**
 * The formula whose closing `$` was just typed at the end of `before` (the text of the block up to
 * and with that `$`, atoms as `ATOM`): where its opening `$` is, and the TeX typed between. Null
 * if there is none that reads as one: nothing between, a space inside either edge, an atom
 * between, an escaped `$` (`\$`) at either end, or no opening `$`.
 */
export function formulaBefore(before: string): { at: number; tex: string } | null {
  if (!before.endsWith('$')) return null;
  const closing = before.length - 1;
  const at = before.lastIndexOf('$', closing - 1);
  if (at < 0) return null;
  const tex = before.slice(at + 1, closing);
  if (!tex || /^\s|\s$/.test(tex) || tex.includes(ATOM)) return null;
  // `\$` is a dollar sign, not an edge. An odd run of backslashes before `$` escapes it.
  const odd = (end: number) => /(?:^|[^\\])(?:\\\\)*\\$/.test(before.slice(0, end));
  if (odd(at) || odd(closing)) return null;
  return { at, tex };
}

/** Typed words as LaTeX: a `~` typed is drawn (and held) as a no-break space, and written `~`. */
export const asTyped = (words: string) => words.replaceAll('\u00a0', '~');

/**
 * Whether `rest`, the text from a typed `$` to the caret, is a formula still being typed: the `$`
 * has something that is not a space after it (or nothing yet), and no atom and no other `$`
 * stands between. `$ ` is a dollar sign and a space, as `formulaBefore` reads it.
 */
export function dollarOpen(rest: string): boolean {
  if (rest[0] !== '$') return false;
  const tex = rest.slice(1);
  return !/^\s/.test(tex) && !tex.includes(ATOM) && !tex.includes('$');
}

/**
 * The brace groups typed straight after a command's name (`rest` starts at the first `{`): how
 * many are closed, whether one is still open, and whether something else follows the last closed
 * one. A brace after a backslash (`\{`) is a character, not a group's edge.
 */
export function groupsTyped(
  rest: string,
  literalFirst = false,
): { closed: number; open: boolean; over: boolean } {
  let closed = 0;
  let i = 0;
  while (rest[i] === '{') {
    let depth = 0;
    for (; i < rest.length; i++) {
      const c = rest[i];
      if (c === '\\' && !(literalFirst && !closed)) i++;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    if (i >= rest.length) return { closed, open: true, over: false };
    closed++;
    i++;
  }
  return { closed, open: false, over: i < rest.length };
}

/**
 * The key being typed at the end of an open argument (`inside`: the text after its `{`): the
 * letters after the last comma. Null where it is no key (a space in it, a brace, a backslash).
 */
export function keyBefore(inside: string): { at: number; letters: string } | null {
  const at = inside.lastIndexOf(',') + 1;
  const lead = /^\s*/.exec(inside.slice(at))![0].length;
  const letters = inside.slice(at + lead);
  return /^[^\s{}\\$%~#&^,]*$/.test(letters) ? { at: at + lead, letters } : null;
}

/** The backslash and letters at the end of `before`: where the backslash is and the letters. */
export function commandBefore(before: string): { at: number; letters: string } | null {
  const m = /\\([A-Za-z@]*)$/.exec(before);
  if (!m) return null;
  // `\\` is a line break and `\\\\a` a break and a backslash: only a lone backslash starts one.
  if (before[m.index - 1] === '\\') return null;
  return { at: m.index, letters: m[1]! };
}

/** What choosing a command does. */
export type Choice =
  /** An inline formula of the LaTeX (`$\alpha$`); `open`: its field opens, for the arguments. */
  | { kind: 'formula'; tex: string; open: boolean }
  /** A command in the running text, as the page shows an unknown command; `open`: its field opens. */
  | { kind: 'command'; tex: string; open: boolean }
  /** One of the editor's tools, in the place the typed letters were. */
  | { kind: 'tool'; tool: PagesTool }
  /** Emphasis, bold, italic or typewriter text: a mark that starts where the letters were. */
  | { kind: 'mark'; mark: MarkName }
  /** A tilde as a character (`~` typed is a tie, a non-breaking space). */
  | { kind: 'tilde' }
  /** A key of the paper (a bibliography entry, a label), for the argument being typed. */
  | { kind: 'key' };

/** The marks a command starts (the schema's, packages/bridge/src/schema.ts). */
export type MarkName = 'emph' | 'textbf' | 'textit' | 'texttt';
const MARKS: Record<string, MarkName> = {
  emph: 'emph',
  textbf: 'textbf',
  textit: 'textit',
  texttt: 'texttt',
};

export type Command = {
  /** The name, without its backslash. */
  name: string;
  detail: string;
  choice: Choice;
  /** Defined by the paper itself. */
  own?: boolean;
  /** Set in running text, not in maths: the list puts these first (a formula's is false). */
  text: boolean;
};

/** Maths commands the Source list has no entry for, and what the page says of each. */
const MORE_MATH: readonly [name: string, detail: string][] = [
  ['le', 'Less than or equal'],
  ['ge', 'Greater than or equal'],
  ['ne', 'Not equal'],
  ['tau', 'Greek tau'],
  ['phi', 'Greek phi'],
  ['rho', 'Greek rho'],
  ['eta', 'Greek eta'],
  ['xi', 'Greek xi'],
  ['chi', 'Greek chi'],
  ['pm', 'Plus or minus'],
  ['times', 'Multiplication cross'],
  ['cdot', 'Centred dot'],
  ['ldots', 'Dots on the line'],
  ['to', 'Right arrow'],
];

/**
 * The commands of a macro body that are set in text: a body of words and these is a command in the
 * text (`\newcommand{\sys}{\textsc{Weave}}`), not a formula.
 */
const TEXT_COMMANDS = new Set(
  'textsc textbf textit emph textrm textsf texttt textnormal xspace mbox ldots dots'.split(' '),
);

/** Source commands that are maths: written in a formula, so offered as one. */
const MATH = new Set(
  (
    'frac sqrt sum prod int lim infty partial nabla mathbb mathcal mathrm mathbf text ' +
    'alpha beta gamma delta epsilon theta lambda mu pi sigma omega leq geq neq approx equiv in ' +
    'notin subset subseteq cup cap forall exists rightarrow Rightarrow leftrightarrow'
  ).split(' '),
);

/** Source commands the editor has a tool for: choosing opens it where the letters were. */
const TOOLS: Record<string, PagesTool> = {
  cite: 'citation',
  citep: 'citation',
  citet: 'citation',
  ref: 'reference',
  eqref: 'reference',
  pageref: 'reference',
  autoref: 'reference',
  cref: 'reference',
  footnote: 'footnote',
  section: 'heading',
  subsection: 'heading',
  subsubsection: 'heading',
  includegraphics: 'figure',
};

/**
 * Words that mark a macro's body as maths: it is set in a formula, not in running text. The rest
 * (a body of words, or one of a command's arguments set in text) is a command in the text. The
 * paired delimiters (`\lVert`, `\langle`, …) are maths only, so `\norm{x}` is a formula (F24-NORM).
 */
const MATHY =
  /\\(?:math|frac|sqrt|sum|prod|int|lim|operatorname|left|right|partial|nabla|infty|(?:[lr]?[Vv]ert|[lr]angle|[lr]floor|[lr]ceil)(?![a-zA-Z@]))|[\^_]/;

/** The commands of the Source editor's list that the page can make a node of, and their choices. */
const OWN_LIST: readonly Command[] = (() => {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const c of LATEX_COMMANDS) {
    const name = /^\\([a-zA-Z@]+)/.exec(c.label)?.[1];
    if (!name || seen.has(name)) continue;
    const empty = /\{\}/.test(c.label);
    const tool = TOOLS[name];
    if (tool) out.push({ name, detail: c.detail, text: true, choice: { kind: 'tool', tool } });
    else if (MARKS[name])
      out.push({ name, detail: c.detail, text: true, choice: { kind: 'mark', mark: MARKS[name] } });
    else if (MATH.has(name))
      out.push({
        name,
        detail: c.detail,
        text: false,
        choice: { kind: 'formula', tex: c.label, open: empty },
      });
    else continue;
    seen.add(name);
  }
  for (const [name, detail] of MORE_MATH)
    if (!seen.has(name)) {
      seen.add(name);
      out.push({
        name,
        detail,
        text: false,
        choice: { kind: 'formula', tex: `\\${name}`, open: false },
      });
    }
  out.push({
    name: 'textasciitilde',
    detail: 'A tilde character (~ is a tie)',
    text: true,
    choice: { kind: 'tilde' },
  });
  return out;
})();

/** The paper's own macros (`\newcommand` and its relatives), as commands to offer. */
export function paperCommands(src: string): Command[] {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const d of definitions(src)) {
    if (d.params < 0 || seen.has(d.name)) continue;
    seen.add(d.name);
    const words =
      !/[\^_$]/.test(d.body) &&
      (d.body.match(/\\[a-zA-Z@]+/g) ?? []).every((c) => TEXT_COMMANDS.has(c.slice(1)));
    const asText =
      d.kind !== 'operator' &&
      (textOf(d.body, {}) !== null || words || (d.params > 0 && !MATHY.test(d.body)));
    const args = '{}'.repeat(d.params);
    out.push({
      name: d.name.slice(1),
      detail: 'Defined in this paper',
      own: true,
      text: asText,
      choice: asText
        ? { kind: 'command', tex: `${d.name}${args || '{}'}`, open: d.params > 0 }
        : { kind: 'formula', tex: `${d.name}${args}`, open: d.params > 0 },
    });
  }
  return out;
}

/**
 * How many arguments a command takes, as its choice writes them (`\\frac{}{}`: two). A `{` typed
 * after one that takes none is still a group of its own (`\\EnKF{}`), so at least one is read.
 */
export function argsOf(c: Command): number {
  const tex = c.choice.kind === 'formula' || c.choice.kind === 'command' ? c.choice.tex : '';
  return Math.max(1, tex.match(/\{\}/g)?.length ?? 0);
}

/**
 * The keys to offer for the letters typed in `\\cite{…`: those that start with them first, then
 * those that hold them, at most `LIST_MAX`. `keys` is each key and what it stands for.
 */
export function keyList(letters: string, keys: Readonly<Record<string, string>>): Command[] {
  const q = letters.toLowerCase();
  return Object.entries(keys)
    .map(([name, detail]) => ({ name, detail, at: name.toLowerCase().indexOf(q) }))
    .filter((k) => k.at >= 0)
    .sort((x, y) => Number(x.at > 0) - Number(y.at > 0) || x.name.localeCompare(y.name))
    .slice(0, LIST_MAX)
    .map(({ name, detail }) => ({ name, detail, text: true, choice: { kind: 'key' } }));
}

/** How many commands the list shows at most. */
export const LIST_MAX = 8;

/**
 * The commands to offer for the letters typed after a backslash: those whose names start with
 * them, the one typed whole first, then text commands before maths ones (the list is for running
 * text), the shortest first, the paper's own before the editor's where they are as long, at most
 * `LIST_MAX`.
 */
export function commandList(letters: string, paper: readonly Command[]): Command[] {
  const have = new Set(paper.map((c) => c.name));
  const all = [...paper, ...OWN_LIST.filter((c) => !have.has(c.name))];
  const q = letters.toLowerCase();
  return all
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.name.toLowerCase().startsWith(q))
    .sort(
      (x, y) =>
        Number(y.c.name === letters) - Number(x.c.name === letters) ||
        Number(y.c.text) - Number(x.c.text) ||
        x.c.name.length - y.c.name.length ||
        x.i - y.i,
    )
    .slice(0, LIST_MAX)
    .map(({ c }) => c);
}

/** The command a whole word names (`alpha`, not `alp`): what a space or a brace after it completes. */
export function knownCommand(word: string, paper: readonly Command[]): Command | null {
  const first = commandList(word, paper)[0];
  return first && first.name === word ? first : null;
}
