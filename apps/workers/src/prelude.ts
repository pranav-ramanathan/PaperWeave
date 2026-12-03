// The prelude in the build: how compile() puts the line in front of the root file, when it does
// not, and when it builds again without it. The line itself and its parser are in
// packages/latex/src/prelude.ts; docs/walkthrough/pages-prelude.md explains both.
import { closeSync, constants, openSync, readSync } from 'node:fs';
import { PRELUDE, preludeLines } from '@paperweave/latex';
import type { Compiler } from './compile.ts';

/**
 * TeX's own \input, which LaTeX keeps as \@@input. Without the prelude TeX opens the root file
 * with it, as the file named on its command line; LaTeX's \input{...} would also run LaTeX's file
 * hooks and set \CurrentFile, which a paper can print.
 */
const INPUT = '\\csname @@input\\endcsname';

/**
 * latexmk's options that make TeX's command line "<PRELUDE>\csname @@input\endcsname "<root>""
 * in place of "<root>", for the engine the build uses. latexmk runs that command through a
 * shell, as it runs every command: -pretex is put in double quotes (%U), the root's name in
 * double quotes as always (%S) and, in single quotes around that, the double quotes TeX
 * needs to read a name with spaces as it reads it from its command line. %O is latexmk's own
 * options, the same as without the prelude. Nothing else about the run changes.
 */
export function preludeArgs(compiler: Compiler): string[] {
  return [`-pretex=${PRELUDE}${INPUT}`, `-${compiler}=${compiler} %O %U '"'%S'"'`];
}

/**
 * Whether the prelude can go in front of the root file at `path`. Not when TeX reads the file's
 * first line itself: a first line "%&..." names a format or a character translation, which TeX
 * reads only from a file named on its command line. Not when the file cannot be read here as a
 * plain file (a link, say): then it is built as it would be without the prelude.
 */
export function preludeFits(path: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const head = Buffer.alloc(64);
    const n = readSync(fd, head, 0, head.length, 0);
    let text = head.subarray(0, n).toString('latin1');
    if (text.startsWith('\xef\xbb\xbf')) text = text.slice(3);
    return !text.startsWith('%&');
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Whether a build that ran with the prelude must be made again without it. Any failure (an
 * error, a timeout, no PDF) is: a build with the prelude stands only where it succeeded. So is a
 * build that succeeded with anything other than exactly one prelude line in its log: the line is
 * missing (the hook never ran) or there twice (something ran the hook again), and the build did
 * not do what the prelude says it does.
 *
 * `code` is latexmk's exit status (137 for the sandbox's timeout); `log` is the TeX log it left,
 * undefined when there is none.
 */
export function withoutPrelude(code: number, log: string | undefined): boolean {
  return code !== 0 || log === undefined || preludeLines(log) !== 1;
}
