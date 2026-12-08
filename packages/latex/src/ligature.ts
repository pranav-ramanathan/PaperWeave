// TeX's ligatures in plain text: what the main loop makes of `--`, `---`, ``` `` ```, `''` and a
// straight `"` before a font's glyphs are chosen, and the curly quotes the text fonts have at
// `` ` `` and `'`. The PDF prints the one character; the parser
// shows that one character too (an `esc` piece, like `\%`), so the page, the caret, the screen
// reader and the breaker's widths all see what the PDF has, while the source keeps what was typed.

/** The ligatures of the Computer Modern text fonts, longest first. */
const LIGATURE = /---|--|``|''|"|`|'/g;

const SHOWN: Record<string, string> = {
  '---': '—',
  '--': '–',
  '``': '“',
  "''": '”',
  // OT1 puts a right double quote at code 34, which is what `"` is in it.
  '"': '”',
  // Not ligatures: the text fonts (OT1 and T1 alike) have curly quotes at these two codes.
  '`': '‘',
  "'": '’',
};

/**
 * Whether the file loads a T1 font encoding (`\usepackage[T1]{fontenc}`), in which code 34 is a
 * straight `"`. Only the preamble can say so; a file without one is read as the default, OT1.
 */
export const straightQuote = (src: string): boolean => src.includes('T1') && T1_FONTENC.test(src);
/** The line that loads T1: `parse.ts` reasons from its shape about which edits can change the answer. */
export const T1_FONTENC = /^[^%\n]*\\usepackage\s*\[[^\]]*\bT1\b[^\]]*\]\s*\{[^}]*\bfontenc\b/m;

/** What `\symbol{34}` and a bare `"` print: a right double quote, or a straight one in T1. */
export const quoteShown = (straight: boolean) => (straight ? '"' : SHOWN['"']);

/**
 * The runs of `src[from, to)`, in order: `[s, e]` plain text, or `[s, e, ch]` a ligature and the
 * one character it prints. `straight` says a bare `"` is straight (T1), so it is plain text.
 */
export function ligatures(
  src: string,
  from: number,
  to: number,
  straight: boolean,
): ([number, number] | [number, number, string])[] {
  const out: ([number, number] | [number, number, string])[] = [];
  const run = src.slice(from, to);
  let at = 0;
  LIGATURE.lastIndex = 0;
  for (let m = LIGATURE.exec(run); m; m = LIGATURE.exec(run)) {
    if (m[0] === '"' && straight) continue;
    if (m.index > at) out.push([from + at, from + m.index]);
    out.push([from + m.index, from + m.index + m[0].length, SHOWN[m[0]]]);
    at = m.index + m[0].length;
  }
  if (at < run.length) out.push([from + at, to]);
  return out;
}

/** The text `s` prints: each ligature as its one character (`straight` as for `ligatures`). */
export const ligatured = (s: string, straight: boolean): string =>
  ligatures(s, 0, s.length, straight)
    .map((r) => r[2] ?? s.slice(r[0], r[1]))
    .join('');
