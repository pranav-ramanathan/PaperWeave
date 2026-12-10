## What the owner will notice

On the ICML paper there is no LaTeX on the pages any more. On sheet 3 the author note `\textsuperscript{*}Equal contribution` is a small raised star, as the PDF prints it. Before, it was drawn as nineteen characters of its LaTeX in a typewriter face. That made its line wider than TeX's: at rest the line ran past its column, and while the paragraph was typed in, the page broke it into 12 rows where TeX has 11, and the last row was drawn over the block below.

The same goes for the other commands and citations the page draws:

- `\url{..}`, `\verb|..|` and `\texttt` are drawn in the typewriter face, as wide as the PDF sets them.
- `\textsuperscript` and `\textsubscript` are raised or lowered and small.
- TeX's logos and the common text symbols (`\dag`, `\S`, `\ldots`, ...) are drawn as printed.
- Commands that print nothing where they stand (`\newpage`, `\appendix`, `\onecolumn`, ...) take no room.
- A paper's own macro is set through its definition.
- A citation is drawn as the PDF prints it. That holds also while typing next to it, and for a citation typed whole: it is drawn from the latest build's labels in the form the PDF's other citations show. This covers natbib's `\citet`/`\citep`/`\citeyearpar` and a style's shorthand such as `\yrcite`.
- A citation no build has labels for yet is a neutral "…" in the text's colour. Where the PDF prints other citations of its command, it is as wide as one of them. Where it prints none, nothing says how wide it will be, and it is the mark alone. Before, it was its key, muted.

## The cause

- `apps/web/lib/pages/nodes/rawcmd.ts:47` (main): a command whose print the line map could not prove was drawn as its LaTeX (`how: 'source'`), in the galley's typewriter face for LaTeX (`apps/web/app/next/pages-view.css:202`). The line map can never prove a raised mark, because the PDF's line does not hold it. It also cannot prove an address with a full stop in it, which matches in two places. So the sheet-3 star and the `\url` lines were always LaTeX.
- `apps/web/lib/pages/nodes/cite.ts:34` (main): a citation that no build had printed where it stands was its key, muted (`how: 'key'`). This covered a citation typed since the last build, and one in a paragraph the map could not prove.
- Such a line is wider than TeX's. A paragraph pinned on TeX's lines does not wrap (`pages-view.css:247-248`), so the line ran past its column. While typed in, the page's own breaker measured the LaTeX, gave the paragraph a row more than TeX's, and that row lay over the next block.

## The fix

- `nodes/macro.ts` (new): the inline commands the page sets itself, from their LaTeX alone (pure, no DOM). Anything it does not know gives null, and then the build's print stands in where the map has the line, as before. `citationOf` reads a paper's macro that stands for one citation command.
- `nodes/rawcmd.ts`: what the build printed comes first. Otherwise the command is drawn as the page sets it, then as a citation for a citation macro, and only then as its LaTeX. A raised or lowered mark stays raised or lowered even where the build printed it. A typewriter command is given the width the paper's typewriter face sets: the build proves that for `\verb` and the like, and a fixed-pitch face sets every character equally wide.
- `citeform.ts` / `printed.ts` / `printedfeed.ts` / `features/cites.ts`: `citeTyper` says what any citation prints, from the latest build's labels and the forms its PDF proved. natbib's rules fill in a form the PDF did not show (`withNatbib`). The feed redraws the atoms when the labels change.
- `nodes/cite.ts` / `nodes/command.ts`: a citation with no labels yet is a placeholder (`how: 'pending'`): "…" between the brackets its kind prints, padded to the width of a printed one of its kind, in the text's colour. With no printed one to measure by, it is the mark alone. A first version made it as wide as its keys. In a paragraph the page broke itself, that made a row wider than the column, and the browser wrapped the citation onto the row below. The page had not counted that row, so a press on the citation went to the row below ("Earlie\|r"), and Enter split the paragraph instead of opening the citation. `pages-cite.spec.ts` ("a co-author's concurrent change") caught that. The test of the placeholder now also presses on it and opens it.

## Evidence

New tests that fail on main and pass here:

{{TESTS}}

Feel check, ICML kit included (`FEEL_ICML_KIT`), at 2x. Main is fa9984e, the branch is {{HEAD}}. Each cell is baseline / main / branch:

{{FEEL}}

{{BASELINE}}

Specs run on {{HEAD}} (slot A, `--retries=0 --workers=1`): {{SPECS}}

`pnpm lint`, `pnpm typecheck`, and the unit tests of `apps/web` ({{WEBUNIT}}) and `packages/latex` ({{LATEXUNIT}}) are clean.

## The far paper with citations in its text (left over from #574)

{{FAR}}

## What I did not check

{{NOTCHECKED}}

## Left open

{{OPEN}}

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01HtDHS7V1DAi51eUioSkWG3
