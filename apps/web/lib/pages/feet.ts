// Pages: footnotes at the foot of their page (P15c; DESIGN 2.3, "Footnotes"). The paginator puts
// each note at the foot of the page its mark is on (packages/layout paginate.ts, `feet`), and the
// view draws it there in the type of the class's `\footnotesize` (features/feet.ts). This file is
// what that needs and what the other parts that touch a footnote share:
//
// - how the notes are set (`noteRulesOf`, `noteTypeOf`): LaTeX's size files, by the body's size;
// - a note's words as the page has them, from its LaTeX alone (`noteDocOf`), as P27's note editor
//   reads them (footnote.ts);
// - the line ends the PDF printed a note with (`noteEnds`), from the lines of its text that
//   hardview.ts reads where the build set it (`setPrinted`);
// - where each note is drawn, for its editor to open there in place (`setFeet`, `feetOf`);
// - where the notes drawn as the build's pictures are (`setFootPictures`), for the rule above a
//   column's notes to go above them too; and whether the class draws that rule (`ruledFeet`).
import type { Bridge, Model } from '@paperweave/bridge';
import { projector, schema } from '@paperweave/bridge';
import type { NoteRules, SpaceGlue } from '@paperweave/layout';
import { DEFAULT_TRANSPARENT, parse } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { End } from './carry';
import { documentClass } from './classlooks';
import type { Rect } from './crops';
import { type Frame, PX } from './sheets';
import { nominal } from './styles';

/** CSS pixels to TeX's point (72.27 to the inch). */
const PT = 96 / 72.27;

/**
 * LaTeX's footnotes by the body's nominal size (size10.clo, size11.clo, size12.clo): `\skip
 * \footins` (plus 4pt minus 2pt in each), `\footnotesep`, and `\footnotesize` with its leading.
 */
const SIZES: Record<number, { skip: number; sep: number; size: number; leading: number }> = {
  10: { skip: 9, sep: 6.65, size: 8, leading: 9.5 },
  11: { skip: 10, sep: 7.7, size: 9, leading: 11 },
  12: { skip: 10.8, sep: 8.4, size: 10, leading: 12 },
};

/**
 * Computer Modern at the footnote's design size (cmr8.tfm, cmr9.tfm, cmr10.tfm): its quad and
 * interword glue, in ems. The page draws the note in the served 10 point face at the note's size,
 * which is narrower than TeX's 8 and 9 point designs by about their quad over an em: the note's
 * lines are broken as if it were that much wider (`noteTypeOf`, `ratio`).
 */
const CM: Record<number, { quad: number; space: number; stretch: number; shrink: number }> = {
  8: { quad: 1.062515, space: 0.354172, stretch: 0.177086, shrink: 0.118057 },
  9: { quad: 1.027771, space: 0.34259, stretch: 0.171295, shrink: 0.114197 },
  10: { quad: 1.000003, space: 0.333334, stretch: 0.166667, shrink: 0.111112 },
};

const sizesOf = (f: Frame) => SIZES[nominal(f.size / PX)] ?? SIZES[10]!;

/** How the notes are set at the foot, in CSS pixels, for the paginator (`Rules.notes`). */
export function noteRulesOf(f: Frame): NoteRules {
  const s = sizesOf(f);
  return {
    skip: s.skip * PT,
    stretch: 4 * PT,
    shrink: 2 * PT,
    sep: s.sep * PT,
    leading: s.leading * PT,
    // \strutbox is .3\baselineskip deep; \@finalstrut ends each note on it.
    depth: 0.3 * s.leading * PT,
    // \interfootnotelinepenalty
    split: 100,
  };
}

/**
 * Classes whose `\footnoterule` is empty, so that no rule is drawn above their notes: IEEEtran.cls
 * has `\def\footnoterule{}` ("The IEEE does not use footnote rules").
 */
const UNRULED = new Set(['IEEEtran']);

/**
 * Whether a column's notes have `\footnoterule` above them, by the class the paper's
 * `\documentclass` names. Every class but those in `UNRULED` is drawn with article's rule.
 */
export const ruledFeet = (source: string) => !UNRULED.has(documentClass(source)?.name ?? '');

/** The type a note is drawn in, in CSS pixels. */
export type NoteType = {
  /** `\footnotesize`, and its leading. */
  size: number;
  leading: number;
  /** The box the mark is set in before the note's first line (article's `\@makefntext`: 1.8em). */
  indent: number;
  /** TeX's interword glue in the note's font. */
  glue: SpaceGlue;
  /** TeX's design over the face drawn: what a width measured in the face is taken times. */
  ratio: number;
  /** `\footnotesep`: from the top of a note to its first baseline. */
  sep: number;
};

export function noteTypeOf(f: Frame): NoteType {
  const s = sizesOf(f);
  const cm = CM[s.size] ?? CM[10]!;
  const em = s.size * PT;
  return {
    size: em,
    leading: s.leading * PT,
    indent: 1.8 * cm.quad * em,
    glue: {
      width: cm.space * em,
      stretch: cm.stretch * em,
      shrink: cm.shrink * em,
      extra: cm.shrink * em,
    },
    ratio: cm.quad,
    sep: s.sep * PT,
  };
}

// ---------------------------------------------------------------- a note's words

const project = projector(schema);
const docs = new Map<string, PMNode | null>();

/**
 * The note of a `\footnote{…}` as a paragraph of the page's schema, its words as the parser reads
 * them in running text (P27: the atom's `note`): what its editor shows (`Bridge.note`). Null for
 * one whose words are not running text (a list or a display in it): it is drawn otherwise.
 */
export function noteDocOf(
  src: string,
  transparent: ReadonlySet<string> = DEFAULT_TRANSPARENT,
): PMNode | null {
  const had = docs.get(src);
  if (had !== undefined) return had;
  // Read where a footnote is read: after a word of a paragraph.
  const text = `X${src}`;
  const parsed = parse(text, transparent, { ligatures: true });
  const body = parsed.blocks.length === 1 ? parsed.blocks[0]!.body : null;
  const atom = body && 'pieces' in body ? body.pieces[1] : undefined;
  let doc: PMNode | null = null;
  if (atom?.k === 'atom' && atom.note && atom.s === 1 && atom.e === text.length) {
    const m: Model = {
      parsed,
      blocks: [{ start: 0, body: { kind: 'para', text, pieces: atom.note } }],
      phantom: null,
    };
    doc = project(m).firstChild;
  }
  if (docs.size > 2000) docs.delete(docs.keys().next().value!);
  docs.set(src, doc);
  return doc;
}

// ---------------------------------------------------------------- the PDF's line ends

/** The letters and digits of a text, in one spelling: what the PDF and the page both print. */
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/**
 * Where the lines of a note end in its text (`text`, as `readPara` reads it: an atom is one
 * character), as the PDF printed them (`lines`: each line's text, the first beginning with the
 * note's mark). Null where they cannot be told: the letters of the lines are not the note's (after
 * a mark of at most three), or it has an atom (a formula prints letters the text does not have).
 */
export function noteEnds(text: string, lines: readonly string[]): End[] | null {
  if (/￼/.test(text)) return null;
  // The note's letters and digits, each with where it is in the text.
  const at: number[] = [];
  let letters = '';
  for (let i = 0; i < text.length;) {
    const c = String.fromCodePoint(text.codePointAt(i)!);
    const n = norm(c);
    for (const ch of n) {
      letters += ch;
      at.push(i);
    }
    i += c.length;
  }
  const L = lines.map(norm);
  const all = L.join('');
  const mark = all.length - letters.length;
  if (mark < 0 || mark > 3 || all.slice(mark) !== letters || L[0]!.length <= mark) return null;
  const ends: End[] = [];
  let count = -mark;
  for (let j = 0; j < lines.length - 1; j++) {
    count += L[j]!.length;
    const last = at[count - 1]!;
    const next = at[count]!;
    // What the PDF prints after the line's last letter (a comma, a hyphen), and then where in the
    // text the break is: at the spaces after that, or inside a word.
    const raw = lines[j]!.trimEnd();
    let tail = 0;
    while (tail < raw.length && !/[\p{L}\p{N}]/u.test(raw[raw.length - 1 - tail]!)) tail++;
    let to = last + 1;
    for (let t = 0; t < tail && to < next && text[to] !== ' '; t++) to++;
    if (text[to] === ' ') {
      while (to < next && text[to] === ' ') to++;
      ends.push({ to, hyphen: false });
    } else if (to === next || to === last + 1) {
      // Inside a word: TeX's hyphen, or after a hyphen the text has (`well-known`).
      const hyphen = raw.endsWith('-') && text[to - 1] !== '-';
      ends.push({ to: hyphen ? last + 1 : to, hyphen });
    } else return null;
  }
  return ends;
}

// ---------------------------------------------------------------- what the build printed

/** A note as the build printed it: each piece (a page's part of it), its lines top to bottom. */
export type PrintedNote = {
  pieces: { page: number; x: number; lines: { y: number; text: string }[] }[];
  /** The text can be read, but its source does not identify one printed occurrence. */
  sharedSource?: true;
};

type NoteOccurrences = {
  file: string;
  marks: readonly { source: string; hash: string }[];
  rects: readonly Rect[];
};

/** Sources repeated in the editor or the build. Two pieces of one note share their `n`. */
function sharedSources({ file, marks, rects }: NoteOccurrences) {
  const crop = new Map<string, number | null>();
  for (const r of rects) {
    if (r.file !== file || r.env !== 'footnote') continue;
    const first = crop.get(r.hash);
    if (first === undefined) crop.set(r.hash, r.n);
    else if (first !== r.n) crop.set(r.hash, null);
  }
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { source, hash } of marks) {
    if (seen.has(source) || crop.get(hash) === null) shared.add(source);
    seen.add(source);
  }
  return shared;
}

/** The notes a build printed, as it read the text now, by their LaTeX; and which build that is. */
type Printed = { build: string; notes: ReadonlyMap<string, PrintedNote> };
/** Nothing read yet: one map, for each asking (a new one each time would be a change each time). */
const NONE: Printed = { build: '', notes: new Map() };
const printedBy = new WeakMap<Bridge, Printed>();
const printedListeners = new WeakMap<Bridge, Set<() => void>>();

/** The notes the latest build read printed, as it read the text now, by their LaTeX. */
export const printedNotes = (bridge: Bridge): ReadonlyMap<string, PrintedNote> =>
  (printedBy.get(bridge) ?? NONE).notes;

/** The build those notes were read from ('' before one is). */
export const printedBuild = (bridge: Bridge): string => (printedBy.get(bridge) ?? NONE).build;

/**
 * What `build` printed of the notes was read (hardview.ts). The notes are set again only when what
 * it printed or what can be located changes. An identical map is only said to be of the new build.
 */
export function setPrinted(
  bridge: Bridge,
  build: string,
  next: ReadonlyMap<string, PrintedNote>,
  occurrences?: NoteOccurrences,
) {
  const shared = next.size && occurrences ? sharedSources(occurrences) : undefined;
  if (shared?.size) {
    const marked = new Map(next);
    for (const source of shared) {
      const note = marked.get(source);
      if (note) marked.set(source, { ...note, sharedSource: true });
    }
    next = marked;
  }
  const had = printedBy.get(bridge) ?? NONE;
  if (
    had.notes.size === next.size &&
    [...next].every(([k, v]) => JSON.stringify(had.notes.get(k)) === JSON.stringify(v))
  ) {
    if (had.build !== build) printedBy.set(bridge, { build, notes: had.notes });
    return;
  }
  printedBy.set(bridge, { build, notes: next });
  for (const f of [...(printedListeners.get(bridge) ?? [])]) f();
}

export function onPrinted(bridge: Bridge, f: () => void): () => void {
  let set = printedListeners.get(bridge);
  if (!set) printedListeners.set(bridge, (set = new Set()));
  set.add(f);
  return () => void set.delete(f);
}

// ---------------------------------------------------------------- what was last drawn

/**
 * What the notes at the foot were last drawn from (features/feet.ts): the notes the build printed
 * that they were set on (`printedNotes`, as it was then; null before a first drawing), and whether
 * any note was drawn as text. The page has caught up with a build only once its notes are drawn
 * from what that build printed (hardview.ts `caughtUp`): read is not yet drawn.
 */
export type DrawnNotes = { printed: ReadonlyMap<string, PrintedNote> | null; asText: boolean };

const drawnBy = new WeakMap<Bridge, DrawnNotes>();

export const drawnNotes = (bridge: Bridge): DrawnNotes =>
  drawnBy.get(bridge) ?? { printed: null, asText: false };

export function setDrawn(bridge: Bridge, drawn: DrawnNotes) {
  drawnBy.set(bridge, drawn);
}

// ---------------------------------------------------------------- where each note is drawn

/** A note drawn at the foot, for its editor to open over (footnote.ts `openNote`). */
export type FootSpot = {
  /** The layer the notes are drawn in, which the editor goes in. */
  layer: HTMLElement;
  /** The box of the note's text as drawn on its first page: its column, its first row to its last. */
  box: DOMRect;
  /** Its type, in CSS pixels: size, leading, and the room of the mark before its first line. */
  size: number;
  leading: number;
  indent: number;
};

/** What the notes at the foot give a note's editor. */
export type Feet = {
  /** Where the note whose mark is at `pos` is drawn, or null where it is not. */
  spot(pos: number): FootSpot | null;
  /** The note whose mark is at `pos` is open in `editor` (null: closed): its drawing makes way. */
  opened(pos: number, editor: EditorView | null): void;
};

const feetBy = new WeakMap<Bridge, Feet>();

export function setFeet(bridge: Bridge, feet: Feet | null) {
  if (feet) feetBy.set(bridge, feet);
  else feetBy.delete(bridge);
}

export const feetOf = (bridge: Bridge): Feet | null => feetBy.get(bridge) ?? null;

// ---------------------------------------------------------------- the notes drawn as pictures

/**
 * The notes at the foot drawn as the build's pictures of them (hardview.ts): a `\footnotetext`,
 * ICML's affiliation notice (`\printAffiliationsAndNotice`, a `\footnotetext` without a mark), a
 * note that is not running text. By slice, the top of the highest, in pixels from the top of the
 * first sheet. TeX draws `\footnoterule` once a column, above its first note, whether the page
 * draws that note as text or as its picture (features/feet.ts).
 */
const picturedBy = new WeakMap<Bridge, ReadonlyMap<number, number>>();
const picturedListeners = new WeakMap<Bridge, Set<() => void>>();
const NO_PICTURES: ReadonlyMap<number, number> = new Map();

export const footPictures = (bridge: Bridge): ReadonlyMap<number, number> =>
  picturedBy.get(bridge) ?? NO_PICTURES;

/** Where the notes drawn as pictures now are (hardview.ts): said only when it changes. */
export function setFootPictures(bridge: Bridge, tops: ReadonlyMap<number, number>) {
  const had = footPictures(bridge);
  if (had.size === tops.size && [...tops].every(([k, y]) => had.get(k) === y)) return;
  picturedBy.set(bridge, tops);
  for (const f of [...(picturedListeners.get(bridge) ?? [])]) f();
}

export function onFootPictures(bridge: Bridge, f: () => void): () => void {
  let set = picturedListeners.get(bridge);
  if (!set) picturedListeners.set(bridge, (set = new Set()));
  set.add(f);
  return () => void set.delete(f);
}
