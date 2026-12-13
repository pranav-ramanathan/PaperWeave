// Pages: the face a built command prints in, read from its LaTeX (G1-F27). The PDF's text layer
// says only whether a run is serif, sans or fixed-pitch (pdf.js), so the page drew every built
// macro in the body's roman: `\sys` = `\textsf{Ward}` in Latin Modern Roman where the PDF has
// sans, `\method` = `\textsc{Weave}` in roman where the PDF has small capitals. The command's own
// definition says which face TeX set it in, and that is what this reads.
//
// What is read: a font command around the whole of what is printed (`\textsf{..}`, `\textsc{..}`,
// `\textbf{..}`, `\emph{..}`, ...), nested to any depth, or a group whose declarations come first
// (`{\sffamily ..}`, `{\scshape ..}`); a paper's own macro is read through its body. `\xspace`,
// `\@` and an empty group after it print nothing. Anything else that changes the type (a size,
// `\fontfamily`, `\usefont`, a command this does not know) and the face is not known: `null`.
// The page then draws it in the body's face and says it is not drawn as in the PDF.
//
// Pure: no DOM.

/** A face, by its three axes; an axis that is not said is the text's around it. */
export type MacroFace = {
  family?: 'serif' | 'sans' | 'mono';
  shape?: 'upright' | 'italic' | 'slanted' | 'caps';
  weight?: 'normal' | 'bold';
};

/** The `\textXX{..}` commands, and what each sets. */
const TEXT: Record<string, MacroFace> = {
  textrm: { family: 'serif' },
  textsf: { family: 'sans' },
  texttt: { family: 'mono' },
  textup: { shape: 'upright' },
  textit: { shape: 'italic' },
  emph: { shape: 'italic' },
  textsl: { shape: 'slanted' },
  textsc: { shape: 'caps' },
  textmd: { weight: 'normal' },
  textbf: { weight: 'bold' },
  textnormal: { family: 'serif', shape: 'upright', weight: 'normal' },
  // Boxes and text in maths: the text's own face.
  mbox: {},
  text: {},
};

/** The face a built-in text command sets before reading its argument. */
export const textFace = (name: string): MacroFace | undefined =>
  Object.hasOwn(TEXT, name) ? TEXT[name] : undefined;

/** The declarations (`{\sffamily ..}`), and what each sets. */
const DECLARED: Record<string, MacroFace> = {
  rmfamily: { family: 'serif' },
  sffamily: { family: 'sans' },
  ttfamily: { family: 'mono' },
  upshape: { shape: 'upright' },
  itshape: { shape: 'italic' },
  em: { shape: 'italic' },
  slshape: { shape: 'slanted' },
  scshape: { shape: 'caps' },
  mdseries: { weight: 'normal' },
  bfseries: { weight: 'bold' },
  normalfont: { family: 'serif', shape: 'upright', weight: 'normal' },
};

/** Commands that print nothing after a macro's text. */
const NOTHING = /\\xspace\b|\\@|\\\/|\{\}/g;

/** How deep macros are read through one another before the face is said not to be known. */
const DEPTH = 8;

const merge = (outer: MacroFace, inner: MacroFace): MacroFace => ({ ...outer, ...inner });

/** The end of the group that opens at `at` (just after its `}`), or -1. */
function groupEnd(tex: string, at: number): number {
  let depth = 0;
  for (let i = at; i < tex.length; i++) {
    const c = tex[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * The face what `tex` prints is set in, against the text around it, or null where that cannot be
 * told. `macros` are the paper's definitions, by name with its backslash (`\sys`: its body).
 */
export function macroFace(
  tex: string,
  macros: Readonly<Record<string, string>> = {},
  depth = 0,
  opaqueMacros?: ReadonlySet<string>,
): MacroFace | null {
  if (depth > DEPTH) return null;
  const t = tex.replace(NOTHING, '').trim();
  if (!t) return {};
  if (t.startsWith('{')) {
    const end = groupEnd(t, 0);
    if (end !== t.length) return null;
    // Declarations first, then what they set.
    let inner = t.slice(1, -1).trim();
    let face: MacroFace = {};
    for (let m = /^\\([a-zA-Z]+)\s*/.exec(inner); m && DECLARED[m[1]!];) {
      face = merge(face, DECLARED[m[1]!]!);
      inner = inner.slice(m[0].length);
      m = /^\\([a-zA-Z]+)\s*/.exec(inner);
    }
    const rest = macroFace(inner, macros, depth + 1, opaqueMacros);
    return rest && merge(face, rest);
  }
  if (!t.includes('\\')) return /[{}$^_&#%]/.test(t) ? null : {};
  const m = /^\\([a-zA-Z]+)\s*/.exec(t);
  if (!m) return null;
  const name = m[1]!;
  const command = `\\${name}`;
  if (opaqueMacros?.has(command)) return null;
  const after = t.slice(m[0].length);
  const body = macros[command];
  const set = body === undefined ? textFace(name) : undefined;
  if (set) {
    if (!after.startsWith('{')) return null;
    const end = groupEnd(after, 0);
    if (end !== after.length) return null;
    const inner = macroFace(after.slice(1, -1), macros, depth + 1, opaqueMacros);
    return inner && merge(set, inner);
  }
  if (body === undefined) return null;
  // A paper's macro, written alone with its arguments in braces: its body with them put in,
  // read the same way.
  const params = Math.max(0, ...[...body.matchAll(/#(\d)/g)].map((p) => Number(p[1])));
  const args: string[] = [];
  let rest = after;
  for (let i = 0; i < params; i++) {
    rest = rest.trimStart();
    const end = rest.startsWith('{') ? groupEnd(rest, 0) : -1;
    if (end < 0) return null;
    args.push(rest.slice(1, end - 1));
    rest = rest.slice(end);
  }
  if (rest.replace(/^\{\}/, '').trim()) return null;
  return macroFace(
    body.replace(/#(\d)/g, (_, k: string) => args[Number(k) - 1] ?? ''),
    macros,
    depth + 1,
    opaqueMacros,
  );
}

/**
 * The classes a face is drawn with on the page (nodes/command.ts's style sheet). `caps`: the look
 * serves its small capitals (Latin Modern's, styles.ts `--pg-caps`), and the text around is in
 * the body's roman. Then upright small capitals of the serif are drawn in them (`pw-c-csc`,
 * F27-SMALLCAPS): the PDF's glyphs, at TeX's widths. Others are drawn from the face's capitals.
 */
export function faceClasses(face: MacroFace | null | undefined, caps = false): string[] {
  if (!face) return [];
  const out: string[] = [];
  if (face.family === 'sans') out.push('pw-c-sf');
  if (face.family === 'mono') out.push('pw-c-tt');
  if (face.shape === 'caps') out.push('pw-c-sc');
  if (
    caps &&
    face.shape === 'caps' &&
    (face.family ?? 'serif') === 'serif' &&
    face.weight !== 'bold'
  )
    out.push('pw-c-csc');
  if (face.shape === 'italic') out.push('pw-c-it');
  if (face.shape === 'slanted') out.push('pw-c-sl');
  if (face.weight === 'bold') out.push('pw-c-bf');
  return out;
}

/**
 * The face a command written in the text prints in (`\sys`, `\textsc{Weave}`), as `macroFace`
 * says, or undefined where its LaTeX says nothing of one: a command of LaTeX or a package that is
 * not a font command (`\LaTeX`, `\url{..}`), which is drawn in the text's face as it always was.
 */
export function commandFace(
  src: string,
  macros: Readonly<Record<string, string>> = {},
  opaqueMacros?: ReadonlySet<string>,
): MacroFace | null | undefined {
  const name = /^\\([a-zA-Z]+)/.exec(src)?.[1];
  if (!name || (!textFace(name) && macros[`\\${name}`] === undefined)) return undefined;
  return macroFace(src, macros, 0, opaqueMacros);
}
