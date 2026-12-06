// An equation on a line of its own, as the Equation window wraps it (Tools.tsx, G1-F25). One
// line goes in as `equation`. LaTeX with a line break (`\\`) or an alignment (`&`) of its own
// does not build in `equation`: it goes in as `align`, which numbers each line and needs amsmath.

/**
 * Whether a display's LaTeX has a line break (`\\`) or an alignment (`&`) at its top level:
 * not inside braces, not inside an environment of its own (a matrix, `cases`, `aligned`), and
 * not `\&` or one in a comment.
 */
export function manyLines(latex: string): boolean {
  let braces = 0;
  let envs = 0;
  for (let i = 0; i < latex.length; i++) {
    const c = latex[i];
    if (c === '%') {
      const end = latex.indexOf('\n', i);
      if (end < 0) break;
      i = end;
    } else if (c === '{') braces++;
    else if (c === '}') braces = Math.max(0, braces - 1);
    else if (c === '&') {
      if (!braces && !envs) return true;
    } else if (c === '\\') {
      if (latex.startsWith('\\begin{', i)) envs++;
      else if (latex.startsWith('\\end{', i)) envs = Math.max(0, envs - 1);
      else if (latex[i + 1] === '\\' && !braces && !envs) return true;
      // The character after a backslash is the command's: `\&`, `\%`, `\{`, `\\`.
      if (!/[a-zA-Z]/.test(latex[i + 1] ?? '')) i++;
    }
  }
  return false;
}

/**
 * Whether a file's preamble loads amsmath: true or false where the file has a preamble (a
 * `\documentclass`), null where it has none (a file that is `\input`: the preamble is elsewhere).
 */
export function loadsAmsmath(file: string): boolean | null {
  if (!/\\documentclass\b/.test(file)) return null;
  const body = file.indexOf('\\begin{document}');
  const preamble = (body < 0 ? file : file.slice(0, body)).replace(/(^|[^\\])%.*$/gm, '$1');
  return (
    /\\documentclass(\[[^\]]*\])?\{\s*ams(art|book|proc)\s*\}/.test(preamble) ||
    /\\(usepackage|RequirePackage)(\[[^\]]*\])?\{[^}]*\b(amsmath|mathtools)\b[^}]*\}/.test(preamble)
  );
}

/** A display's LaTeX in the environment it goes in as. */
export function displayed(latex: string): string {
  const env = manyLines(latex) ? 'align' : 'equation';
  return `\\begin{${env}}\n  ${latex.trim()}\n\\end{${env}}`;
}
