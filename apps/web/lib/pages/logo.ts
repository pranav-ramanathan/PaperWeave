// Pages: TeX's logos drawn as the LaTeX kernel sets them (latex.ltx), so that `\LaTeX` is as wide
// on the page as in the PDF and its line keeps TeX's word spaces (ICML-TEXT):
//
//   \TeX    T\kern-.1667em\lower.5ex\hbox{E}\kern-.125emX
//   \LaTeX  L\kern-.36em A (at \sf@size, its top at the T's height) \kern-.15em\TeX
//   \LaTeXe \LaTeX\kern.15em 2$_{\textstyle\varepsilon}$
//
// in the face around it (bold in `\textbf`). Each kern is in the text's em. The A is at the
// script size of the text's (7pt beside 10pt: `SCRIPT`), raised so that its top is the T's. The
// subscript ε is at the text's size (`\textstyle`), in maths italic, lowered by TeX's sub1.
//
// The letters are drawn by the style sheet (`::before`, from `data-g`) in a part hidden from
// screen readers; beside it, the logo's spelling ("LaTeX") is the text that is read out, found
// and copied, and takes no room.

/** One glyph of a logo: the kern before it (text ems), and how it is set. */
export type LogoGlyph = {
  g: string;
  kern: number;
  small?: boolean;
  lower?: boolean;
  sub?: boolean;
};

/** `\sf@size` over the text's size at 10pt (size10.clo: 7 beside 10). */
export const SCRIPT = 0.7;

const TEX: LogoGlyph[] = [
  { g: 'T', kern: 0 },
  { g: 'E', kern: -0.1667, lower: true },
  { g: 'X', kern: -0.125 },
];
const LATEX: LogoGlyph[] = [
  { g: 'L', kern: 0 },
  { g: 'A', kern: -0.36, small: true },
  { ...TEX[0]!, kern: -0.15 },
  ...TEX.slice(1),
];

/** The logos by their spelling (`logoOf`, with `\LaTeXe`'s ε). */
export const LOGOS: Readonly<Record<string, readonly LogoGlyph[]>> = {
  TeX: TEX,
  LaTeX: LATEX,
  LaTeX2ε: [...LATEX, { g: '2', kern: 0.15 }, { g: 'ε', kern: 0, sub: true }],
};

/**
 * How wide a logo is set, in ems of its text: its kerns, and each glyph's advance (`advance`, in
 * ems of the size it is drawn at), the A at the script size.
 */
export function logoEm(spelling: string, advance: (glyph: string) => number): number | undefined {
  const parts = LOGOS[spelling];
  if (!parts) return undefined;
  return parts.reduce((w, p) => w + p.kern + advance(p.g) * (p.small ? SCRIPT : 1), 0);
}

/** The logo's nodes: its letters as TeX sets them, hidden from readers, and its spelling. */
export function logoNodes(spelling: string): Node[] | null {
  const parts = LOGOS[spelling];
  if (!parts) return null;
  const drawn = document.createElement('span');
  drawn.className = 'pw-logo';
  drawn.setAttribute('aria-hidden', 'true');
  for (const p of parts) {
    const g = document.createElement('span');
    g.className = `pw-lg${p.small ? ' pw-lg-a' : ''}${p.lower ? ' pw-lg-e' : ''}${p.sub ? ' pw-lg-sub' : ''}`;
    g.dataset.g = p.g;
    // A kern is in the text's em; the A's own em is the script size's.
    if (p.kern) g.style.marginLeft = `${+(p.kern / (p.small ? SCRIPT : 1)).toFixed(4)}em`;
    drawn.append(g);
  }
  const said = document.createElement('span');
  said.className = 'pw-logo-say';
  said.textContent = spelling;
  return [drawn, said];
}

/** The style of a logo (command.ts's sheet). */
export const LOGO_CSS = `
.pw-lg::before{content:attr(data-g)}
.pw-lg-a{font-size:${SCRIPT}em;position:relative;top:calc(-1cap * ${+(1 / SCRIPT - 1).toFixed(4)})}
.pw-lg-e{position:relative;top:.5ex}
.pw-lg-sub{position:relative;top:.15em;font-style:italic}
.pw-logo-say{position:absolute;left:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
`;
