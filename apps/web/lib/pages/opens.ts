// Pages or Source, as a paper opens (with PAGES on). A paper Pages can't lay out well yet opens in
// Source, with its real PDF beside the code, and the status says why in one line (FileEditor).
// The person can still switch to Pages (Mod+Shift+L), and that choice is kept for the file.
//
// The rule, read from the paper's root file: it has two columns. The condition is one line, to be
// taken out when its milestone lands (P15b). A paper in several files opens in Pages, which shows
// it as one document (lib/pages/paper.ts, P36).

/** Two columns: `twocolumn` (an option, or `\twocolumn`), IEEEtran unless `onecolumn`, acmart's sigconf and sigplan. */
const TWO_COLUMNS =
  /\\twocolumn(?![a-zA-Z])|\\documentclass\s*\[[^\]]*\b(?:twocolumn|sigconf|sigplan)\b|\\documentclass\s*(?:\[(?![^\]]*\bonecolumn\b)[^\]]*\])?\s*\{IEEEtran\}/;

/** Why a paper opens in Source, in words that follow "Opened in Source: ", or null: in Pages. */
export function sourceFirst(root: string): string | null {
  const tex = root.replace(/(?<!\\)%.*/g, '');
  if (TWO_COLUMNS.test(tex)) return 'this paper has two columns, which Pages doesn’t lay out yet'; // P15b
  return null;
}
