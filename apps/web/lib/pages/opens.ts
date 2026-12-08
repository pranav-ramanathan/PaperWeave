// Pages or Source, as a paper opens (with PAGES on). A paper Pages can't lay out well yet opens in
// Source, with its real PDF beside the code, and the status says why in one line (FileEditor).
// The person can still switch to Pages (Mod+Shift+L), and that choice is kept for the file.
//
// The rule, read from the paper's root file: it reads `\subfile`s. A subfile is a whole document of
// its own (`\documentclass[main.tex]{subfiles}`, `\begin{document}`…`\end{document}`), which the
// paper of several files (lib/pages/paper.ts) does not take apart. A paper whose text is in
// `\input`/`\include` files opens in Pages, which shows it as one document (P36), and two columns
// open in Pages: they edit byte-exactly and build there (tests/e2e/pages-accept.spec.ts).

/** The text without its comments. */
const live = (tex: string) => tex.replace(/(?<!\\)%.*/g, '');

/** Whether `tex` reads a `\subfile`, outside its comments. */
export const readsSubfiles = (tex: string) => /\\subfile(?![a-zA-Z])/.test(live(tex));

/** Why a paper opens in Source, in words that follow "Opened in Source: ", or null: in Pages. */
export function sourceFirst(root: string): string | null {
  if (readsSubfiles(root)) return 'this paper is made of subfiles, which Pages doesn’t handle yet';
  return null;
}
