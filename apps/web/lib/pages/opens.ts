// Pages or Source, as a paper opens (with PAGES on). A paper Pages can't lay out well yet opens in
// Source, with its real PDF beside the code, and the status says why in one line (FileEditor).
// The person can still switch to Pages (Mod+Shift+L), and that choice is kept for the file.
//
// The rule, read from the paper's root file: its text is in other files. It is one line, to be
// taken out when its milestone lands (P36). Two columns (P15b) open in Pages.

/** Why a paper opens in Source, in words that follow "Opened in Source: ", or null: in Pages. */
export function sourceFirst(root: string): string | null {
  const tex = root.replace(/(?<!\\)%.*/g, '');
  // From \begin{document} on (all of it without one): \input{macros} in the preamble is one file.
  const body = tex.slice(Math.max(0, tex.indexOf('\\begin{document}')));
  if (/\\(?:input|include|subfile)(?![a-zA-Z])/.test(body))
    return 'this paper is split across several files, which Pages doesn’t handle yet'; // P36
  return null;
}
