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
//   tools, or a command as the page shows unknown commands (a raw inline atom).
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
  | { kind: 'tool'; tool: PagesTool };

export type Command = {
  /** The name, without its backslash. */
  name: string;
  detail: string;
  choice: Choice;
  /** Defined by the paper itself. */
  own?: boolean;
};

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
 * (a body of words, or one of a command's arguments set in text) is a command in the text.
 */
const MATHY =
  /\\(?:math|frac|sqrt|sum|prod|int|lim|operatorname|left|right|partial|nabla|infty)|[\^_]/;

/** The commands of the Source editor's list that the page can make a node of, and their choices. */
const OWN_LIST: readonly Command[] = (() => {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const c of LATEX_COMMANDS) {
    const name = /^\\([a-zA-Z@]+)/.exec(c.label)?.[1];
    if (!name || seen.has(name)) continue;
    const empty = /\{\}/.test(c.label);
    const tool = TOOLS[name];
    if (tool) out.push({ name, detail: c.detail, choice: { kind: 'tool', tool } });
    else if (MATH.has(name))
      out.push({
        name,
        detail: c.detail,
        choice: { kind: 'formula', tex: c.label, open: empty },
      });
    else continue;
    seen.add(name);
  }
  return out;
})();

/** The paper's own macros (`\newcommand` and its relatives), as commands to offer. */
export function paperCommands(src: string): Command[] {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const d of definitions(src)) {
    if (d.params < 0 || seen.has(d.name)) continue;
    seen.add(d.name);
    const asText =
      d.kind !== 'operator' &&
      (textOf(d.body, {}) !== null || (d.params > 0 && !MATHY.test(d.body)));
    const args = '{}'.repeat(d.params);
    out.push({
      name: d.name.slice(1),
      detail: 'Defined in this paper',
      own: true,
      choice: asText
        ? { kind: 'command', tex: `${d.name}${args || '{}'}`, open: d.params > 0 }
        : { kind: 'formula', tex: `${d.name}${args}`, open: d.params > 0 },
    });
  }
  return out;
}

/** How many commands the list shows at most. */
export const LIST_MAX = 8;

/**
 * The commands to offer for the letters typed after a backslash: those whose names start with
 * them, the shortest first (the one typed whole comes first), the paper's own before the
 * editor's where they are as long, at most `LIST_MAX`.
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
        x.c.name.length - y.c.name.length ||
        x.i - y.i,
    )
    .slice(0, LIST_MAX)
    .map(({ c }) => c);
}
