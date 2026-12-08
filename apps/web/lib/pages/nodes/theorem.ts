// Pages: theorems and proofs (P32; DESIGN 3.2, "Theorems and proofs"). To the parser a theorem is
// prose: its `\begin` line is a raw block, its body is paragraphs (and displays, lists), its `\end`
// line another raw block (regions.ts). Until P32 the page showed the whole environment as the
// build's picture of it (G1-F8). Now it is drawn as the paper prints it (features/theorems.ts):
//
// - the `\begin` and `\end` blocks print nothing of their own: no room, no glue;
// - the head ("Lemma 2 (Zorn).") is drawn at the start of the body's first paragraph, whose first
//   line is that much narrower (its indent), as a heading's number is; when the body starts with
//   something else (a display, a list), the `\begin` block is one line of its own with the head;
// - the body is the page's own paragraphs, set in the body's printed face (italic where the class
//   says), typed in as any paragraph is;
// - a proof's end mark is at the right end of its last line, as amsthm's `\qed` sets it.
//
// What the head is made of is the build's (the look, P32 in packages/latex/src/look.ts): its words
// ("Theorem", "Proof"), whether it is numbered, what it ends with, the faces of the head, of its
// optional name and of the body. The number is counted from the text (numbers.ts), as a heading's
// is. Where the build printed no theorem of an environment yet, the faces are amsthm's defaults
// for its kind (`defaultKind`), and the words its `\newtheorem` title.
//
// This file is the pure part: which blocks a theorem has, its head's words, its parts' faces. The
// drawing and the keys are features/theorems.ts.
import { theoremNote } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { type Region, theoremRegions } from '../regions';
import type { Face, TheoremType } from '../styles';

/** A theorem of the document as drawn: its blocks, its head's parts, its look. */
export type TheoremPiece = {
  readonly kind: 'theorem';
  env: string;
  /** The indexes of its `\begin` and `\end` blocks in the document. */
  first: number;
  last: number;
  /** The optional name, at offsets of the `\begin` block's text; null where it has none. */
  note: { s: number; e: number; text: string } | null;
};

/** The theorems of a document, nested ones too, in document order of their `\begin`. */
export function theoremsIn(doc: PMNode, names: ReadonlySet<string>): TheoremPiece[] {
  return theoremRegions(doc, names)
    .sort((a, b) => a.first - b.first)
    .map((r: Region) => ({
      kind: 'theorem',
      env: r.env,
      first: r.first,
      last: r.last,
      note: theoremNote(String(doc.child(r.first).attrs.src ?? '')),
    }));
}

/** amsthm's three styles and its proof: what a head and a body look like before a build says. */
export type Kind = 'plain' | 'definition' | 'remark' | 'proof';

const DEFINITION = new Set([
  'definition',
  'example',
  'problem',
  'exercise',
  'question',
  'solution',
]);
const REMARK = new Set(['remark', 'note', 'case']);

/** The kind an environment is of, by its name, where the build has not printed one yet. */
export function defaultKind(env: string): Kind {
  if (env === 'proof' || env === 'IEEEproof') return 'proof';
  if (DEFINITION.has(env)) return 'definition';
  if (REMARK.has(env)) return 'remark';
  return 'plain';
}

/** `\newtheorem{name}[shared]{Title}`, `\newtheorem*{name}{Title}`: each name's title. */
export function theoremTitles(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const at = src.indexOf('\\begin{document}');
  const head = at < 0 ? src : src.slice(0, at);
  for (const m of head.matchAll(/\\newtheorem\*?\s*\{([^{}]+)\}\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g))
    out.set(m[1]!.trim(), m[2]!.trim());
  return out;
}

/** The faces of a theorem's head, its name and its body, as CSS reads them. */
export type ThmFaces = { head: Face; note: Face; body: Face };

/**
 * How a theorem of `env` is drawn: the build's look for it, or amsthm's defaults for its kind in
 * the body's face (`body`).
 */
export function facesOf(env: string, learned: TheoremType | undefined, body: Face): ThmFaces {
  if (learned) return { head: learned.head, note: learned.note, body: learned.body };
  const kind = defaultKind(env);
  const upright: Face = { ...body, weight: 400, style: 'normal', smallCaps: false };
  const bold: Face = { ...upright, weight: 700 };
  const italic: Face = { ...upright, style: 'italic' };
  return {
    head: kind === 'remark' || kind === 'proof' ? italic : bold,
    note: upright,
    body: kind === 'plain' ? italic : upright,
  };
}

/** A head's parts as drawn: "Lemma 2", "(Zorn)", ".". */
export type Head = { label: string; note: string | null; punct: string };

/**
 * A theorem's head: its words (the look's, else its `\newtheorem` title, else "Proof" or its
 * name), its number where it has one, its optional name, and its punctuation. A proof with a name
 * prints the name in place of "Proof" (amsthm: `\begin{proof}[Proof of Lemma 2]`).
 */
export function headOf(
  t: Pick<TheoremPiece, 'env' | 'note'>,
  number: string | null,
  learned: TheoremType | undefined,
  title: string | undefined,
): Head {
  const punct = learned?.punct ?? '.';
  if (defaultKind(t.env) === 'proof') {
    const word = learned?.word || 'Proof';
    return { label: t.note?.text.trim() || word, note: null, punct };
  }
  const word = learned?.word || title || t.env.charAt(0).toUpperCase() + t.env.slice(1);
  return {
    label: number ? `${word} ${number}` : word,
    note: t.note ? `(${t.note.text})` : null,
    punct,
  };
}

/** The head as a screen reader names its group: its words and its name, without punctuation. */
export const headName = (h: Head) => (h.note ? `${h.label} ${h.note}` : h.label);

/** A face as CSS declarations. */
export const faceCss = (f: Face) =>
  `font-family:${f.family};font-weight:${f.weight};font-style:${f.style};font-variant:${f.smallCaps ? 'small-caps' : 'normal'}`;

/** The class of a head drawn at the start of a theorem's first line. */
export const HEAD_CLASS = 'pg-thm-head';

export const THEOREM_CSS = `
.pg-galley p.pg-thm-it{font-style:italic}
.pg-galley p.pg-thm-it em{font-style:normal}
.pg-galley p.pg-thm-first{text-indent:0}
.pg-galley p.pg-thm-ni{text-indent:0}
.pg-galley .${HEAD_CLASS}{display:inline-block;position:relative;white-space:pre;text-indent:0;font-style:normal;font-weight:400;user-select:none;-webkit-user-select:none;cursor:pointer}
.pg-galley .${HEAD_CLASS} .pg-thm-note{cursor:text}
.pg-galley .${HEAD_CLASS} .pg-thm-note:hover,.pg-galley .${HEAD_CLASS} .pg-thm-label:hover{background:rgb(20 110 220 / 8%)}
.pg-galley .pg-thm-qed{position:absolute;right:0;display:inline-block;box-sizing:border-box;width:.6em;height:.65em;margin-top:.08em;border:.5px solid currentColor;text-indent:0}
.pg-galley div.pw-atom.pg-thm-nil{height:0;overflow:visible;text-indent:0;white-space:pre}
.pg-galley div.pw-atom.pg-thm-line{overflow:visible;text-indent:0;white-space:pre;color:inherit}
.pg-galley .pg-thm-field{position:absolute;z-index:3;box-sizing:border-box;margin:0;padding:0 4px;border:0;border-radius:2px;resize:none;overflow:hidden;white-space:pre;color:#14325c;background:#e8effa;box-shadow:0 0 0 1.5px #2f6fd0;font:400 var(--pg-size)/var(--pg-line) var(--pw-font-mono),monospace;text-indent:0;cursor:text}
`;
