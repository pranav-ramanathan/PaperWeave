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

/** `src` with comments blanked, so that offsets still hold and commented-out text is not found. */
const live = (src: string) =>
  src.replace(
    /((?:^|[^\\])(?:\\\\)*)%.*$/gm,
    (all, before: string) => before + ' '.repeat(all.length - before.length),
  );

/**
 * The title, author and keywords commands of a block of the source (the preamble, a command alone
 * on its line, `\twocolumn[…]`), in order. One is found only where LaTeX would run it as written:
 * at the start of its line (so not after `\def`, `\let` or `\renewcommand`, which define it), at
 * the top of the block (not inside a group, such as a definition's body), not in a comment, and
 * with its argument in braces that close. `\icmlauthor` is ICML's author; it is never plain.
 */
export function frontCommands(src: string): FrontCommand[] {
  const text = live(src);
  const brace = groupEnds(text, { escapes: true, comments: true });
  const bracket = groupEnds(text, { escapes: true, comments: true, open: '[', close: ']' });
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
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === '{') {
      // A group's inside is not the top of the block.
      const g = brace(k);
      if (g > 0) k = g - 1;
      continue;
    }
    if (c !== '\\') continue;
    COMMAND.lastIndex = k;
    const m = COMMAND.exec(text);
    if (!m || !lineStart(k)) {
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
