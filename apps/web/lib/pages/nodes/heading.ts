// Section numbers drawn before headings (G1-F4). P19 (numbers.ts) counts the way LaTeX does; this
// says which number a heading is drawn with, and where it comes from. Pure: no DOM, no Yjs.
//
// A heading is drawn with its number when the paper is an `article` and the command is
// `\section`, `\subsection` or `\subsubsection` without a star. The number is not text of the
// paper: the feature that draws it (features/headings.ts) puts it in a widget, never in the
// document, so it cannot be edited, selected as source or written into the file.
//
// Where the number comes from, in this order:
//
// 1. The build's own, while it is the build of this very text: the number LaTeX gave the heading's
//    `\label` (the .aux, `numbers().labels`). A heading without a label has none from the build.
//    The build's label is trusted only while the paper's sectioning is as it was when the build
//    arrived (`structureOf`): add or remove a heading and every number is counted again at once.
// 2. P19's count from the text as it is now (`provisional`): the numbers the next build gives.
// The PDF look's samples say whether the style adds a period after either number.
import type { Item, Numbered } from '../numbers';

export type HeadingPiece = { readonly kind: 'heading' };

/** The level the editor gives each sectioning command (a heading node's `level`). */
const LEVEL: Record<string, number> = {
  part: 1,
  chapter: 1,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5,
};

/** The commands drawn with a number: `\section`, `\subsection` and `\subsubsection`. */
const DRAWN = new Set(['section', 'subsection', 'subsubsection']);

/**
 * The room after the number, in ems of the heading's own face, where the look did not measure it:
 * `article` sets `\thesection\quad` (`\@seccntformat`), and a `\quad` is one em.
 */
export const GAP_EM = 1;

/**
 * Printed prefixes sampled by the look for each sectioning command, and the room the PDF left
 * after the number (PDF points; null where no heading of the command showed it).
 */
export type HeadingSamples = Partial<
  Record<string, { numberSample: readonly string[]; numberGap?: number | null }>
>;

/** The command each drawn level is made by. */
const COMMAND: Record<number, string> = { 1: 'section', 2: 'subsection', 3: 'subsubsection' };

/** The room after a level's number as the PDF printed it, in points; null where it did not say. */
export const numberGapOf = (look: HeadingSamples | undefined, level: number): number | null =>
  look?.[COMMAND[level]]?.numberGap ?? null;

/** A terminal period is part of the printed style where every sample has it. */
export const printedNumberSuffix = (samples?: readonly string[]) =>
  samples?.length && samples.every((sample) => sample.endsWith('.')) ? '.' : '';

/** What the build gave: the number of each label. */
export type Built = { labels: Record<string, { number: string }> };

export type HeadingNumber = {
  /** The heading node's `level` the command makes. */
  level: number;
  /** What is drawn before the heading, or null for none (starred, or not drawn at all). */
  number: string | null;
  /** The build's, or P19's count. */
  from: 'build' | 'count';
};

/** The sectioning commands of the text, in order: starred ones and those not drawn included. */
export const sectionsOf = (numbered: Numbered): Item[] =>
  numbered.items.filter((i) => i.kind === 'section');

/**
 * The paper's sectioning as the numbers see it: each command, and whether it is counted. Equal
 * while no heading is added, removed, starred or moved to another level.
 */
export const structureOf = (numbered: Numbered): string =>
  sectionsOf(numbered)
    .map((i) => `${i.counter}${i.number === null ? '*' : ''}`)
    .join(' ');

/**
 * The sectioning a set of the build's numbers arrived to, for one text: read once, when they
 * arrive, and the same answer for as long as those numbers are the ones there are. A view made
 * again later (the paper's look arriving) asks for numbers that arrived before it was made: read
 * then, the text as it had become since was taken for the build's, and until the builds were next
 * heard a section added in between had the number of the one after it ("3 Inserted", "3 Results").
 *
 * Numbers that arrived while no view was there to read the text (the person in Source) are read
 * by the first view made after them, which passes `changed`: whether the text has changed here
 * since the builds were last heard (F18-NUMBERS). If it has, the text they arrived to is not
 * known, and they are of none (null: every number is counted).
 */
export function arrivals<N extends object, T extends object>() {
  const seen = new WeakMap<N, WeakMap<T, string | null>>();
  return (
    numbers: N,
    text: T,
    read: () => string | null,
    changed?: () => boolean,
  ): string | null => {
    let of = seen.get(numbers);
    if (!of) seen.set(numbers, (of = new WeakMap()));
    if (!of.has(text)) of.set(text, changed?.() ? null : read());
    return of.get(text) ?? null;
  };
}

/**
 * The number to draw for each sectioning command, in the order of the text. `built` is the build
 * of this text, or null where there is none or it is of other text (then every number is counted).
 */
export function headingNumbers(
  numbered: Numbered,
  built: Built | null,
  look?: HeadingSamples,
): HeadingNumber[] {
  const article = numbered.documentClass === 'article';
  return sectionsOf(numbered).map((item) => {
    const level = LEVEL[item.counter] ?? 0;
    if (!article || !DRAWN.has(item.counter) || item.number === null)
      return { level, number: null, from: 'count' };
    let given: string | undefined;
    for (const key of item.labels) {
      given = built?.labels[key]?.number;
      if (given) break;
    }
    const number = given || item.number;
    const suffix = printedNumberSuffix(look?.[item.counter]?.numberSample);
    return {
      level,
      number: number && !number.endsWith(suffix) ? number + suffix : number,
      from: given ? 'build' : 'count',
    };
  });
}

/**
 * Whether the headings of the document (their levels, in order) are those of the text: as many,
 * each at the level its command makes. Only then does the n-th heading of one stand for the n-th
 * of the other; a text a moment behind the document (or ahead of it) is not read as it is.
 */
export function agrees(levels: readonly number[], numbers: readonly HeadingNumber[]): boolean {
  return levels.length === numbers.length && numbers.every((n, i) => n.level === levels[i]);
}
