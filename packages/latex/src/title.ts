// The front matter people edit as words (P20a): the title, the authors and the keywords. This
// finds where each command is and where its words are; the parser (parse.ts) decides whether those
// words are read as running text, or the command stays one raw piece.
import { groupEnds } from './scan.ts';

/** The commands read as front matter, and what each one is. */
const FIELDS: Record<string, 'title' | 'author' | 'keywords'> = {
  title: 'title',
  icmltitle: 'title',
  author: 'author',
  icmlauthor: 'author',
  keywords: 'keywords',
};
/** One of FIELDS' commands, the whole name (`\titlerunning`, `\authors` are others). */
const COMMAND = /\\(title|icmltitle|author|icmlauthor|keywords)(?![a-zA-Z@])/y;

/** A front matter command found in a text: where it is, and where its words are. */
export type FrontCommand = {
  name: 'title' | 'author' | 'keywords';
  /** The command as written, without its backslash: `title`, `icmltitle`, `author`, ... */
  command: string;
  /** The whole command, from its backslash to the end of its last group. */
  s: number;
  e: number;
  /** Inside the braces of the argument read as its words: the first group after any option. */
  at: number;
  end: number;
  /**
   * Written the plain way: no star, no option, one group. A class's own forms (`\author[a]{…}`,
   * `\icmlauthor{name}{affiliation}`) are not, and an author that is not plain is never read.
   */
  plain: boolean;
};

/** Any of FIELDS' commands: a text without one has no front matter, and is not read further. */
const ANY = new RegExp(COMMAND.source);

/**
 * The title, author and keywords commands of a block of the source (the preamble, a command alone
 * on its line, `\twocolumn[…]`), in order. One is found only where LaTeX would run it as written:
 * at the start of its line (so not after `\def`, `\let` or `\renewcommand`, which define it), at
 * the top of the block (not inside a group, such as a definition's body), not in a comment, and
 * with its argument in braces that close. `\icmlauthor` is ICML's author; it is never plain.
 */
export function frontCommands(text: string): FrontCommand[] {
  if (!ANY.test(text)) return [];
  /**
   * Where the group that opens at `at` ends, or -1: comments and escaped braces are passed over.
   * It reads as the walk below counts depth, so one that does not close is the last one asked
   * for: the walk is inside it from there on.
   */
  const brace = (at: number) => {
    let depth = 0;
    for (let j = at; j < text.length; j++) {
      const c = text[j];
      if (c === '\\') j++;
      else if (c === '%') {
        j = text.indexOf('\n', j);
        if (j < 0) return -1;
      } else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return j + 1;
    }
    return -1;
  };
  /** An option's end. Many may not close, each at the top of the block: these ends are memoized. */
  let brackets: ((at: number) => number) | undefined;
  const bracket = (at: number) =>
    (brackets ??= groupEnds(text, { escapes: true, comments: true, open: '[', close: ']' }))(at);
  /** Past the spaces at `j`, and at most one line break: a blank line ends a command. */
  const space = (j: number) => {
    while (text[j] === ' ' || text[j] === '\t') j++;
    if (text[j] === '\n') j++;
    while (text[j] === ' ' || text[j] === '\t') j++;
    return j;
  };
  const lineStart = (k: number) => {
    let j = k - 1;
    while (text[j] === ' ' || text[j] === '\t') j--;
    return j < 0 || text[j] === '\n';
  };
  const out: FrontCommand[] = [];
  /** How deep in groups the walk is: a command inside one (a definition's body) is not run. */
  let depth = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === '%') {
      // A comment, to the end of its line.
      const nl = text.indexOf('\n', k);
      if (nl < 0) break;
      k = nl;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth = Math.max(0, depth - 1);
    if (c !== '\\') continue;
    COMMAND.lastIndex = k;
    const m = COMMAND.exec(text);
    if (!m || depth || !lineStart(k)) {
      // A backslash and the character after it: `\{` opens no group.
      k++;
      continue;
    }
    let j = k + m[0].length;
    let plain = true;
    if (text[j] === '*') {
      plain = false;
      j++;
    }
    j = space(j);
    if (text[j] === '[') {
      const b = bracket(j);
      if (b < 0) continue;
      plain = false;
      j = space(b);
    }
    const g = text[j] === '{' ? brace(j) : -1;
    if (g < 0) continue;
    const at = j + 1;
    const end = g - 1;
    // More groups directly after it are the command's too: `\icmlauthor{name}{affiliation}`.
    let e = g;
    for (;;) {
      let q = e;
      while (text[q] === ' ' || text[q] === '\t') q++;
      const h = text[q] === '{' ? brace(q) : -1;
      if (h < 0) break;
      e = h;
      plain = false;
    }
    const command = m[1];
    if (command === 'icmlauthor') plain = false;
    out.push({ name: FIELDS[command], command, s: k, e, at, end, plain });
    k = e - 1;
  }
  return out;
}
