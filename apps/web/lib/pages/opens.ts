// Pages or Source, as a paper opens (with PAGES on). A paper Pages can't lay out well yet opens in
// Source, with its real PDF beside the code, and the status says why in one line (FileEditor).
// The person can still switch to Pages (Mod+Shift+L), and that choice is kept for the file.
//
// The rule, read from the paper's root file: it has two columns, or its text is in other files.
// Each condition is one line, to be taken out when its milestone lands (P15b, P36).

/** Two columns: `twocolumn` (an option, or `\twocolumn`), IEEEtran unless `onecolumn`, acmart's sigconf and sigplan. */
const TWO_COLUMNS =
  /\\twocolumn(?![a-zA-Z])|\\documentclass\s*\[[^\]]*\b(?:twocolumn|sigconf|sigplan)\b|\\documentclass\s*(?:\[(?![^\]]*\bonecolumn\b)[^\]]*\])?\s*\{IEEEtran\}/;

/** Why a paper opens in Source, in words that follow "Opened in Source: ", or null: in Pages. */
export function sourceFirst(root: string): string | null {
  const tex = root.replace(/(?<!\\)%.*/g, '');
  if (TWO_COLUMNS.test(tex)) return 'this paper has two columns, which Pages doesn’t lay out yet'; // P15b
  // From \begin{document} on (all of it without one): \input{macros} in the preamble is one file.
  const body = tex.slice(Math.max(0, tex.indexOf('\\begin{document}')));
  if (/\\(?:input|include|subfile)(?![a-zA-Z])/.test(body))
    return 'this paper is split across several files, which Pages doesn’t handle yet'; // P36
  return null;
}
